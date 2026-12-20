package com.gpower.pos.ui

import android.app.Activity
import android.content.Context
import com.gpower.pos.data.local.PosDatabase
import com.gpower.pos.data.local.SessionStore
import com.gpower.pos.data.model.ActiveServerStatus
import com.gpower.pos.data.model.AnalyticsSummary
import com.gpower.pos.data.model.CartItem
import com.gpower.pos.data.model.CatalogItem
import com.gpower.pos.data.model.CreditRecord
import com.gpower.pos.data.model.Customer
import com.gpower.pos.data.model.DashboardStats
import com.gpower.pos.data.model.DeviceRecord
import com.gpower.pos.data.model.ExpenseRecord
import com.gpower.pos.data.model.PaymentEntry
import com.gpower.pos.data.model.PendingSale
import com.gpower.pos.data.model.ReceiptData
import com.gpower.pos.data.model.ReceiptItem
import com.gpower.pos.data.model.SaleHistoryRow
import com.gpower.pos.data.model.ServerEndpoint
import com.gpower.pos.data.model.StaffUser
import com.gpower.pos.data.model.StoreSettings
import com.gpower.pos.data.model.SyncStatus
import com.gpower.pos.data.model.UserSession
import com.gpower.pos.data.model.currentDateTimeDisplay
import com.gpower.pos.data.model.formatNaira
import com.gpower.pos.data.model.roundCurrency
import com.gpower.pos.data.model.todayDMY
import com.gpower.pos.data.mongo.DirectMongoRepository
import com.gpower.pos.data.network.ApiResult
import com.gpower.pos.data.network.FailoverApiClient
import com.gpower.pos.data.sync.OfflineSyncManager
import com.gpower.pos.hardware.CustomerDisplayManager
import com.gpower.pos.hardware.CustomerScreenState
import com.gpower.pos.hardware.NfcHardwareStatus
import com.gpower.pos.hardware.NfcPaymentManager
import com.gpower.pos.hardware.PairedPrinterInfo
import com.gpower.pos.hardware.PrintResult
import com.gpower.pos.hardware.SecondaryDisplayInfo
import com.gpower.pos.hardware.Z108PrinterManager
import com.gpower.pos.updater.AppUpdateState
import com.gpower.pos.updater.GitHubAppUpdater
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

data class OfflineApprovalState(
    val approved: Boolean = false,
    val approvedBy: String = "",
    val approvedAt: Long = 0L,
)

data class PendingOfflineApprovalRequest(
    val payments: List<PaymentEntry>,
    val total: Double,
    val itemCount: Int,
    val onSuccess: (ReceiptData) -> Unit,
)

class PosController(
    context: Context,
    val customerDisplay: CustomerDisplayManager,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    val db = PosDatabase(context.applicationContext)
    val sessionStore = SessionStore(context.applicationContext)
    val api = FailoverApiClient(db, sessionStore)
    val syncManager = OfflineSyncManager(context.applicationContext, db, api)
    val printer = Z108PrinterManager(context.applicationContext, sessionStore)
    val nfc = NfcPaymentManager(context.applicationContext)
    val updater = GitHubAppUpdater(context.applicationContext)

    val activeServer: StateFlow<ActiveServerStatus> = api.activeServer
    val syncStatus: StateFlow<SyncStatus> = syncManager.status
    val pendingSales: StateFlow<List<PendingSale>> = syncManager.pendingSales
    val secondaryDisplayInfo: StateFlow<SecondaryDisplayInfo> = customerDisplay.displayInfo
    val nfcStatus: StateFlow<NfcHardwareStatus> = nfc.status
    val updateState: StateFlow<AppUpdateState> = updater.state
    val isPrinting: StateFlow<Boolean> = printer.isPrinting
    val bluetoothEnabled: StateFlow<Boolean> = printer.bluetoothEnabled

    private val _session = MutableStateFlow<UserSession?>(sessionStore.getSession())
    val session: StateFlow<UserSession?> = _session.asStateFlow()

    private val _servers = MutableStateFlow<List<ServerEndpoint>>(db.getServerEndpoints())
    val servers: StateFlow<List<ServerEndpoint>> = _servers.asStateFlow()

    private val _catalog = MutableStateFlow<List<CatalogItem>>(db.getCatalog())
    val catalog: StateFlow<List<CatalogItem>> = _catalog.asStateFlow()

    private val _customers = MutableStateFlow<List<Customer>>(db.getCustomers())
    val customers: StateFlow<List<Customer>> = _customers.asStateFlow()

    private val _cart = MutableStateFlow<List<CartItem>>(emptyList())
    val cart: StateFlow<List<CartItem>> = _cart.asStateFlow()

    private val _discount = MutableStateFlow(0.0)
    val discount: StateFlow<Double> = _discount.asStateFlow()

    private val _selectedCustomer = MutableStateFlow("")
    val selectedCustomer: StateFlow<String> = _selectedCustomer.asStateFlow()

    private val _storeSettings = MutableStateFlow(sessionStore.getStoreSettings())
    val storeSettings: StateFlow<StoreSettings> = _storeSettings.asStateFlow()

    private val _salesHistory = MutableStateFlow<List<SaleHistoryRow>>(emptyList())
    val salesHistory: StateFlow<List<SaleHistoryRow>> = _salesHistory.asStateFlow()

    private val _salesHistoryTotal = MutableStateFlow(0.0)
    val salesHistoryTotal: StateFlow<Double> = _salesHistoryTotal.asStateFlow()

    private val _salesDateDMY = MutableStateFlow(todayDMY())
    val salesDateDMY: StateFlow<String> = _salesDateDMY.asStateFlow()

    private val _busy = MutableStateFlow(false)
    val busy: StateFlow<Boolean> = _busy.asStateFlow()

    private val _toastMessage = MutableStateFlow<String?>(null)
    val toastMessage: StateFlow<String?> = _toastMessage.asStateFlow()

    private val _lastReceipt = MutableStateFlow<ReceiptData?>(null)
    val lastReceipt: StateFlow<ReceiptData?> = _lastReceipt.asStateFlow()

    private val _pairedPrinters = MutableStateFlow<List<PairedPrinterInfo>>(emptyList())
    val pairedPrinters: StateFlow<List<PairedPrinterInfo>> = _pairedPrinters.asStateFlow()

    private val _offlineApproval = MutableStateFlow(OfflineApprovalState())
    val offlineApproval: StateFlow<OfflineApprovalState> = _offlineApproval.asStateFlow()

    private val _pendingOfflineApproval = MutableStateFlow<PendingOfflineApprovalRequest?>(null)
    val pendingOfflineApproval: StateFlow<PendingOfflineApprovalRequest?> = _pendingOfflineApproval.asStateFlow()

    // ---- Device Identity & Sales Scoping ----
    val currentDeviceId: String = sessionStore.getOrCreateDeviceId()

    private val _currentDeviceName = MutableStateFlow(sessionStore.deviceName)
    val currentDeviceName: StateFlow<String> = _currentDeviceName.asStateFlow()

    private val _devices = MutableStateFlow<List<DeviceRecord>>(emptyList())
    val devices: StateFlow<List<DeviceRecord>> = _devices.asStateFlow()

    private val _salesScopeLabel = MutableStateFlow("")
    val salesScopeLabel: StateFlow<String> = _salesScopeLabel.asStateFlow()

    private val _dashboardDeviceFilter = MutableStateFlow("")
    val dashboardDeviceFilter: StateFlow<String> = _dashboardDeviceFilter.asStateFlow()

    private val _dashboardSellerScope = MutableStateFlow("")
    val dashboardSellerScope: StateFlow<String> = _dashboardSellerScope.asStateFlow()

    // ---- Full CRM Feature State Flows ----
    private val _dashboardStats = MutableStateFlow(DashboardStats())
    val dashboardStats: StateFlow<DashboardStats> = _dashboardStats.asStateFlow()

    private val _analyticsSummary = MutableStateFlow(AnalyticsSummary())
    val analyticsSummary: StateFlow<AnalyticsSummary> = _analyticsSummary.asStateFlow()

    private val _credits = MutableStateFlow<List<CreditRecord>>(emptyList())
    val credits: StateFlow<List<CreditRecord>> = _credits.asStateFlow()

    private val _expenses = MutableStateFlow<List<ExpenseRecord>>(emptyList())
    val expenses: StateFlow<List<ExpenseRecord>> = _expenses.asStateFlow()

    private val _staffUsers = MutableStateFlow<List<StaffUser>>(emptyList())
    val staffUsers: StateFlow<List<StaffUser>> = _staffUsers.asStateFlow()

    private val _customerSales = MutableStateFlow<List<SaleHistoryRow>>(emptyList())
    val customerSales: StateFlow<List<SaleHistoryRow>> = _customerSales.asStateFlow()

    private val _updateBannerDismissed = MutableStateFlow(false)
    val updateBannerDismissed: StateFlow<Boolean> = _updateBannerDismissed.asStateFlow()

    private val _bluetoothGranted = MutableStateFlow(printer.hasBluetoothPermission())
    val bluetoothGranted: StateFlow<Boolean> = _bluetoothGranted.asStateFlow()

    fun dismissUpdateBanner() {
        _updateBannerDismissed.value = true
    }

    init {
        // Seed initial default servers on first launch if empty
        if (_servers.value.isEmpty() && sessionStore.activeServerUrl.isNotBlank()) {
            val seed = listOf(
                ServerEndpoint(
                    id = "primary-1",
                    name = "Primary Server",
                    url = sessionStore.activeServerUrl,
                    type = if (FailoverApiClient.isLanUrl(sessionStore.activeServerUrl)) "local-pc" else "vercel",
                    priority = 1,
                    enabled = true,
                )
            )
            db.saveServerEndpoints(seed)
            _servers.value = seed
        }
        syncManager.onBackOnlineSynced = { syncedCount ->
            scope.launch {
                val hadApproval = _offlineApproval.value.approved
                if (hadApproval) {
                    _offlineApproval.value = OfflineApprovalState()
                }
                if (syncedCount > 0) {
                    _catalog.value = db.getCatalog()
                    loadSalesHistory(_salesDateDMY.value, "")
                    showToast("Network restored! Synced $syncedCount offline sale(s) online.")
                } else if (hadApproval) {
                    refreshAllData()
                    showToast("Back online — switched from Offline Mode to live database.")
                }
            }
        }
        syncManager.start()
        refreshPairedPrinters()
        customerDisplay.updateState(CustomerScreenState.Welcome(_storeSettings.value.storeName))

        if (_session.value != null) {
            scope.launch {
                api.selectBestServer()
                _servers.value = db.getServerEndpoints()
                refreshAllData()
                syncManager.syncPendingSales()
                checkAppUpdate(silent = true)
            }
        } else {
            // Silently discover local shop PC or reach configured server in background before login
            scope.launch {
                api.selectBestServer()
                _servers.value = db.getServerEndpoints()
                checkAppUpdate(silent = true)
            }
        }
    }

    fun clearToast() {
        _toastMessage.value = null
    }

    fun showToast(msg: String) {
        _toastMessage.value = msg
    }

    fun refreshPairedPrinters() {
        printer.refreshBluetoothState()
        _bluetoothGranted.value = printer.hasBluetoothPermission()
        _pairedPrinters.value = printer.listPairedPrinters()
    }

    // ---- Server Management ----

    fun saveServers(list: List<ServerEndpoint>) {
        val cleaned = list
            .filter { it.url.isNotBlank() }
            .sortedBy { it.priority }
            .mapIndexed { idx, ep -> ep.copy(priority = idx + 1, url = ep.url.trim().trimEnd('/')) }
        db.saveServerEndpoints(cleaned)
        _servers.value = cleaned
        cleaned.firstOrNull { it.enabled }?.let { sessionStore.activeServerUrl = it.url }
        scope.launch {
            api.selectBestServer()
        }
    }

    fun addOrUpdateQuickServer(url: String, label: String = "") {
        val clean = url.trim().trimEnd('/')
        if (clean.isBlank()) return
        val existing = _servers.value.toMutableList()
        val matchIdx = existing.indexOfFirst { it.url.equals(clean, ignoreCase = true) }
        val type = if (FailoverApiClient.isLanUrl(clean)) "local-pc" else if (clean.contains("vercel.app")) "vercel" else "custom"
        val defaultName = label.ifBlank {
            when (type) {
                "local-pc" -> "Shop PC (LAN)"
                "vercel" -> "Vercel Cloud Fallback"
                else -> "Backup Server"
            }
        }
        if (matchIdx >= 0) {
            existing[matchIdx] = existing[matchIdx].copy(enabled = true)
        } else {
            existing.add(
                0,
                ServerEndpoint(
                    id = "srv-${UUID.randomUUID().toString().take(6)}",
                    name = defaultName,
                    url = clean,
                    type = type,
                    priority = 1,
                    enabled = true,
                )
            )
        }
        saveServers(existing)
    }

    fun hasOfflineCredentials(): Boolean = db.hasCachedUsers()

    fun isDirectDbConfigured(): Boolean = api.isDirectDbConfigured()

    fun testDirectDb() {
        scope.launch {
            _busy.value = true
            try {
                val (ok, latency) = api.probeDirectDb()
                if (ok) {
                    showToast("Direct Database connected (${latency}ms) — works even if all servers are off!")
                } else {
                    showToast("Could not reach Direct Database right now — check internet or DB address")
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun setDirectDbEnabled(enabled: Boolean) {
        sessionStore.directDbEnabled = enabled
        api.closeDirectConnection()
        scope.launch {
            api.selectBestServer()
            showToast(if (enabled) "Direct Standalone Database turned ON" else "Direct Standalone Database turned OFF")
        }
    }

    fun saveDirectMongoUriOverride(uri: String) {
        sessionStore.mongoUriOverride = uri.trim()
        api.closeDirectConnection()
        scope.launch {
            val status = api.selectBestServer()
            if (status.isOnline) {
                showToast("Database connection saved & verified (${status.latencyMs}ms)")
            } else {
                showToast("Database connection saved — will connect when online")
            }
        }
    }

    fun testAllServers() {
        scope.launch {
            val (dbOk, dbMs) = if (api.isDirectDbConfigured()) api.probeDirectDb() else (false to 0L)
            val updated = _servers.value.map { ep ->
                val (online, latency) = api.probeServer(ep.url)
                ep.copy(isOnline = online, lastLatencyMs = latency)
            }
            _servers.value = updated
            api.selectBestServer()
            val msg = if (dbOk) "Direct DB online (${dbMs}ms) & backup check complete" else "Connection check complete"
            showToast(msg)
        }
    }

    fun pushServersToCloud() {
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.pushServerEndpointsToCloud(_servers.value)) {
                    is ApiResult.Success -> showToast("Server failover list synced to cloud for all devices!")
                    is ApiResult.HttpError -> showToast(res.message)
                    is ApiResult.NetworkError -> showToast("Saved locally — will sync when server is reachable")
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun syncServersFromCloud() {
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.fetchSettingsAndSyncServers()) {
                    is ApiResult.Success -> {
                        _servers.value = db.getServerEndpoints()
                        api.selectBestServer()
                        showToast("Synced latest servers & Cloudflare tunnel URL from cloud")
                    }
                    is ApiResult.HttpError -> showToast(res.message)
                    is ApiResult.NetworkError -> showToast("Unable to reach server right now")
                }
            } finally {
                _busy.value = false
            }
        }
    }

    // ---- Auth ----

    fun login(email: String, password: String, onDone: (Boolean, String) -> Unit) {
        scope.launch {
            _busy.value = true
            try {
                // Ensure we have discovered a reachable LAN/cloud server silently if none active yet
                if (!activeServer.value.isOnline) {
                    api.selectBestServer()
                    _servers.value = db.getServerEndpoints()
                }
                when (val res = api.login(email, password)) {
                    is ApiResult.Success -> {
                        _session.value = res.data
                        val isOfflineLogin = res.servedBy?.type == "offline"
                        if (isOfflineLogin) {
                            _catalog.value = db.getCatalog()
                            _customers.value = db.getCustomers()
                            loadSalesHistory(_salesDateDMY.value, "")
                            syncCustomerDisplayFromCart()
                            onDone(true, "Welcome, ${res.data.displayName} (Offline Mode)")
                        } else {
                            refreshAllData()
                            syncManager.triggerSyncNow()
                            onDone(true, "Welcome, ${res.data.displayName}")
                        }
                    }
                    is ApiResult.HttpError -> onDone(false, res.message)
                    is ApiResult.NetworkError -> onDone(false, res.message)
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun logout() {
        sessionStore.clearSession()
        _session.value = null
        _devices.value = emptyList()
        _salesScopeLabel.value = ""
        _dashboardDeviceFilter.value = ""
        _dashboardSellerScope.value = ""
        _offlineApproval.value = OfflineApprovalState()
        _pendingOfflineApproval.value = null
        clearCart()
        customerDisplay.updateState(CustomerScreenState.Welcome(_storeSettings.value.storeName))
    }

    // ---- Super Admin Offline Selling Approval ----

    fun requestOfflineApprovalStandalone() {
        _pendingOfflineApproval.value = PendingOfflineApprovalRequest(
            payments = emptyList(),
            total = cartTotal(),
            itemCount = _cart.value.size,
            onSuccess = {},
        )
    }

    fun dismissOfflineApprovalDialog() {
        _pendingOfflineApproval.value = null
    }

    fun revokeOfflineApproval() {
        _offlineApproval.value = OfflineApprovalState()
        showToast("Offline selling locked — Super Admin approval required when offline")
    }

    /**
     * Approves offline selling when the currently signed-in user is already a Super Admin.
     * Immediately completes the waiting offline sale if one triggered the prompt.
     */
    fun approveOfflineAsCurrentSuperAdmin() {
        val current = _session.value
        if (current == null || !current.isSuperAdmin) {
            showToast("Super Admin approval required")
            return
        }
        val req = _pendingOfflineApproval.value
        _offlineApproval.value = OfflineApprovalState(
            approved = true,
            approvedBy = current.displayName.ifBlank { current.email },
            approvedAt = System.currentTimeMillis(),
        )
        _pendingOfflineApproval.value = null
        if (req != null && req.payments.isNotEmpty()) {
            saveCurrentCartAsOfflineSale(req.payments, req.onSuccess)
        } else {
            showToast("Offline selling approved. Sales will auto-sync as soon as network returns.")
        }
    }

    /**
     * Verifies a Super Admin's email + password offline (against bcrypt-cached Super Admin hashes)
     * to authorize offline selling on a cashier's terminal during an outage.
     */
    fun verifyAndApproveOfflineSelling(
        adminEmail: String,
        adminPassword: String,
        onResult: (ok: Boolean, error: String) -> Unit,
    ) {
        val cleanEmail = adminEmail.trim().lowercase(Locale.US)
        if (cleanEmail.isBlank() || adminPassword.isEmpty()) {
            onResult(false, "Enter Super Admin email and password")
            return
        }
        scope.launch(Dispatchers.Default) {
            val cached = db.findCachedUser(cleanEmail)
            if (cached == null) {
                scope.launch {
                    onResult(
                        false,
                        "Super Admin account not found in offline cache. Sign in online once to sync Super Admin accounts."
                    )
                }
                return@launch
            }
            val roleNorm = cached.role.trim().lowercase(Locale.US)
            if (roleNorm != "sadmin" && roleNorm != "super admin") {
                scope.launch {
                    onResult(false, "Only a Super Admin account can approve offline selling")
                }
                return@launch
            }
            val valid = DirectMongoRepository.verifyPassword(adminPassword, cached.passwordHash).first
            scope.launch {
                if (!valid) {
                    onResult(false, "Incorrect Super Admin password")
                    return@launch
                }
                val approverName = "${cached.firstname} ${cached.lastname}".trim().ifBlank { cached.email }
                val req = _pendingOfflineApproval.value
                _offlineApproval.value = OfflineApprovalState(
                    approved = true,
                    approvedBy = approverName,
                    approvedAt = System.currentTimeMillis(),
                )
                _pendingOfflineApproval.value = null
                onResult(true, "")
                if (req != null && req.payments.isNotEmpty()) {
                    saveCurrentCartAsOfflineSale(req.payments, req.onSuccess)
                } else {
                    showToast("Offline selling approved by $approverName. Will auto-sync when network returns.")
                }
            }
        }
    }

    // ---- Data Refresh ----

    fun refreshAllData() {
        scope.launch {
            _busy.value = true
            try {
                api.selectBestServer()
                when (val sRes = api.fetchSettingsAndSyncServers()) {
                    is ApiResult.Success -> {
                        val safeSettings = if (_session.value?.isSuperAdmin == true) {
                            sRes.data
                        } else {
                            // Never expose alertEmail/alertTelegram to non-Super Admins (AGENTS.md §3)
                            sRes.data.copy(alertEmail = "", alertTelegram = "")
                        }
                        _storeSettings.value = safeSettings
                        if (sRes.data.serverEndpoints.isNotEmpty()) {
                            val previousUrls = _servers.value.map { it.url }.toSet()
                            val refreshed = db.getServerEndpoints()
                            _servers.value = refreshed
                            // If a fresh Cloudflare Tunnel URL rotated in MongoDB, re-select highest-priority server
                            if (refreshed.any { it.type == "cloudflare" && it.url !in previousUrls }) {
                                api.selectBestServer()
                            }
                        }
                    }
                    else -> {}
                }
                when (val cRes = api.syncCatalog()) {
                    is ApiResult.Success -> _catalog.value = cRes.data
                    else -> _catalog.value = db.getCatalog()
                }
                when (val custRes = api.syncCustomers()) {
                    is ApiResult.Success -> _customers.value = custRes.data
                    else -> _customers.value = db.getCustomers()
                }
                // Refresh latest permissions & allowedDeviceIds from MongoDB + sync device name
                api.refreshCurrentSession()?.let { refreshedSession ->
                    _session.value = refreshedSession
                }
                val resolvedDevName = api.registerCurrentDevice(_session.value?.email ?: "")
                _currentDeviceName.value = resolvedDevName
                loadDevices()
                // Pre-cache Super Admin bcrypt hashes so any Super Admin can approve offline sales during an outage
                api.syncSuperAdminsForOfflineApproval()
                if (activeServer.value.isOnline && _offlineApproval.value.approved) {
                    _offlineApproval.value = OfflineApprovalState()
                }
                loadSalesHistory(_salesDateDMY.value, "")
                loadDashboardStats()
                syncCustomerDisplayFromCart()
            } finally {
                _busy.value = false
            }
        }
    }

    // ---- Cart & Customer Display ----

    fun addToCart(item: CatalogItem, qtyDelta: Double = 1.0) {
        val current = _cart.value.toMutableList()
        val idx = current.indexOfFirst { it.item.uniqueKey == item.uniqueKey }
        if (idx >= 0) {
            val nextQty = roundCurrency(current[idx].quantity + qtyDelta)
            if (item.isCarton && item.availableQuantity != null && nextQty > item.availableQuantity) {
                showToast("Only ${item.availableQuantity} cartons left for ${item.name}")
                return
            }
            current[idx] = current[idx].copy(quantity = nextQty)
        } else {
            if (item.isCarton && item.availableQuantity != null && item.availableQuantity < qtyDelta) {
                showToast("Insufficient stock for ${item.name}")
                return
            }
            current.add(CartItem(item, roundCurrency(qtyDelta)))
        }
        _cart.value = current
        syncCustomerDisplayFromCart()
    }

    fun updateCartQuantity(uniqueKey: String, newQty: Double) {
        val rounded = roundCurrency(newQty)
        val current = _cart.value.toMutableList()
        val idx = current.indexOfFirst { it.item.uniqueKey == uniqueKey }
        if (idx < 0) return
        if (rounded <= 0.0) {
            current.removeAt(idx)
        } else {
            val item = current[idx].item
            if (item.isCarton && item.availableQuantity != null && rounded > item.availableQuantity) {
                showToast("Max available: ${item.availableQuantity} cartons")
                return
            }
            current[idx] = current[idx].copy(quantity = rounded)
        }
        _cart.value = current
        syncCustomerDisplayFromCart()
    }

    fun setDiscount(amount: Double) {
        val sub = cartSubtotal()
        _discount.value = roundCurrency(amount.coerceIn(0.0, sub))
        syncCustomerDisplayFromCart()
    }

    fun setSelectedCustomer(name: String) {
        _selectedCustomer.value = name.trim()
    }

    fun clearCart() {
        _cart.value = emptyList()
        _discount.value = 0.0
        _selectedCustomer.value = ""
        syncCustomerDisplayFromCart()
    }

    fun cartSubtotal(): Double = roundCurrency(_cart.value.sumOf { it.lineTotal })
    fun cartTotal(): Double = roundCurrency((cartSubtotal() - _discount.value).coerceAtLeast(0.0))

    private fun syncCustomerDisplayFromCart() {
        val storeName = _storeSettings.value.storeName
        val items = _cart.value
        if (items.isEmpty()) {
            customerDisplay.updateState(CustomerScreenState.Welcome(storeName))
        } else {
            customerDisplay.updateState(
                CustomerScreenState.ActiveCart(
                    storeName = storeName,
                    items = items,
                    subtotal = cartSubtotal(),
                    discount = _discount.value,
                    total = cartTotal(),
                )
            )
        }
    }

    fun showPaymentPromptOnCustomerDisplay(prompt: String) {
        customerDisplay.updateState(
            CustomerScreenState.AwaitingPayment(
                storeName = _storeSettings.value.storeName,
                total = cartTotal(),
                prompt = prompt,
            )
        )
    }

    // ---- Barcode Scan & Generate ----

    fun handleBarcodeScanned(code: String) {
        val clean = code.trim()
        if (clean.isBlank()) return
        scope.launch {
            when (val res = api.lookupBarcode(clean)) {
                is ApiResult.Success -> {
                    addToCart(res.data, 1.0)
                    showToast("Added: ${res.data.name} (${formatNaira(res.data.price)})")
                }
                is ApiResult.HttpError -> showToast("Barcode not found: $clean")
                is ApiResult.NetworkError -> showToast("Offline & barcode $clean not in local cache")
            }
        }
    }

    fun generateBarcodeForItem(item: CatalogItem) {
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.generateBarcodeForItem(item.id, item.type)) {
                    is ApiResult.Success -> {
                        _catalog.value = db.getCatalog()
                        val suffix = if (res.servedBy?.type == "offline") " (saved offline — will sync)" else ""
                        showToast("Assigned barcode ${res.data} to ${item.name}$suffix")
                    }
                    is ApiResult.HttpError -> showToast(res.message)
                    is ApiResult.NetworkError -> showToast("Could not generate barcode right now")
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun printBarcodeLabel(item: CatalogItem) {
        scope.launch {
            when (val res = printer.printBarcodeLabel(item, _storeSettings.value)) {
                is PrintResult.Success -> showToast("Printed barcode label for ${item.name}")
                is PrintResult.Error -> showToast(res.message)
            }
        }
    }

    // ---- Checkout (Online with Automatic Failover -> Offline SQLite Queue Fallback) ----

    fun completeSale(
        payments: List<PaymentEntry>,
        onSuccess: (ReceiptData) -> Unit,
    ) {
        val btBlockError = printer.checkPrinterReadyForSale()
        if (btBlockError != null) {
            _bluetoothGranted.value = printer.hasBluetoothPermission()
            showToast(btBlockError)
            return
        }
        val items = _cart.value
        if (items.isEmpty()) {
            showToast("Cart is empty")
            return
        }
        val subtotal = cartSubtotal()
        val disc = _discount.value
        val total = cartTotal()
        val customer = _selectedCustomer.value.trim()
        val seller = _session.value?.email ?: "cashier"

        if (payments.any { it.method == "credit" } && customer.isBlank()) {
            showToast("Select a customer for Credit sales")
            return
        }

        val paymentSum = roundCurrency(payments.sumOf { it.amount })
        if (kotlin.math.abs(paymentSum - total) > 0.01) {
            showToast("Payments (${formatNaira(paymentSum)}) must match total (${formatNaira(total)})")
            return
        }

        val clientRequestId = "z108-${UUID.randomUUID()}"
        val payloadJson = api.buildSalePayloadJson(items, payments, disc, customer, clientRequestId, offlineSeller = seller)

        scope.launch {
            _busy.value = true
            try {
                when (val res = api.submitRawSalePayload(payloadJson, clientRequestId)) {
                    is ApiResult.Success -> {
                        val r = res.data
                        val receipt = ReceiptData(
                            saleNo = r.saleNo,
                            sharedId = r.sharedId,
                            clientRequestId = clientRequestId,
                            isOfflineQueued = false,
                            dateTime = r.dateTime.ifBlank { currentDateTimeDisplay() },
                            seller = seller,
                            customerName = customer,
                            items = items.map {
                                ReceiptItem(it.item.name, it.item.type, it.item.price, it.quantity, it.lineTotal)
                            },
                            subtotal = subtotal,
                            discount = disc,
                            total = total,
                            payments = payments,
                        )
                        if (_offlineApproval.value.approved) {
                            _offlineApproval.value = OfflineApprovalState()
                        }
                        finalizeSaleLocally(items, receipt)
                        if (db.getAllPendingSales().isNotEmpty()) {
                            syncManager.triggerSyncNow()
                        }
                        val hostLabel = res.servedBy?.name ?: "Server"
                        showToast("Sale #${r.saleNo} saved via $hostLabel")
                        onSuccess(receipt)
                    }

                    is ApiResult.HttpError -> {
                        showToast(res.message)
                        syncCustomerDisplayFromCart()
                    }

                    is ApiResult.NetworkError -> {
                        // Database & servers are unreachable -> require Super Admin approval before offline selling!
                        if (_offlineApproval.value.approved) {
                            saveCurrentCartAsOfflineSale(payments, onSuccess)
                        } else {
                            _pendingOfflineApproval.value = PendingOfflineApprovalRequest(
                                payments = payments,
                                total = total,
                                itemCount = items.size,
                                onSuccess = onSuccess,
                            )
                            showToast("Server/database unreachable — Super Admin approval required to sell offline")
                        }
                    }
                }
            } finally {
                _busy.value = false
            }
        }
    }

    private fun saveCurrentCartAsOfflineSale(
        payments: List<PaymentEntry>,
        onSuccess: (ReceiptData) -> Unit,
    ) {
        val btBlockError = printer.checkPrinterReadyForSale()
        if (btBlockError != null) {
            _bluetoothGranted.value = printer.hasBluetoothPermission()
            showToast(btBlockError)
            return
        }
        val items = _cart.value
        if (items.isEmpty()) return
        val subtotal = cartSubtotal()
        val disc = _discount.value
        val total = cartTotal()
        val customer = _selectedCustomer.value.trim()
        val seller = _session.value?.email ?: "cashier"
        val clientRequestId = "z108-${UUID.randomUUID()}"
        val payloadJson = api.buildSalePayloadJson(items, payments, disc, customer, clientRequestId, offlineSeller = seller)

        val receipt = ReceiptData(
            saleNo = null,
            sharedId = "",
            clientRequestId = clientRequestId,
            isOfflineQueued = true,
            dateTime = currentDateTimeDisplay(),
            seller = seller,
            customerName = customer,
            items = items.map {
                ReceiptItem(it.item.name, it.item.type, it.item.price, it.quantity, it.lineTotal)
            },
            subtotal = subtotal,
            discount = disc,
            total = total,
            payments = payments,
        )
        val summaryJson = JSONObject().apply {
            put("total", total)
            put("customer", customer)
            put("items", items.size)
            put("time", receipt.dateTime)
        }.toString()
        db.enqueuePendingSale(
            PendingSale(
                clientRequestId = clientRequestId,
                payloadJson = payloadJson,
                receiptSummaryJson = summaryJson,
                totalAmount = total,
                itemCount = items.size,
                customerName = customer,
                createdAt = System.currentTimeMillis(),
            )
        )
        syncManager.refreshQueueCounts()
        finalizeSaleLocally(items, receipt)
        loadSalesHistory(_salesDateDMY.value, "")
        showToast("Offline sale saved — will sync automatically as soon as network returns")
        onSuccess(receipt)
    }

    private fun finalizeSaleLocally(items: List<CartItem>, receipt: ReceiptData) {
        // Update local stock counts immediately so offline/rapid checkouts stay accurate
        for (ci in items) {
            if (ci.item.isCarton) {
                db.decrementLocalCartonStock(ci.item.id, ci.item.name, ci.quantity)
            }
        }
        _catalog.value = db.getCatalog()
        _lastReceipt.value = receipt
        _cart.value = emptyList()
        _discount.value = 0.0
        _selectedCustomer.value = ""

        val label = if (receipt.saleNo != null) "Receipt #${receipt.saleNo}" else "Offline Copy (Pending Sync)"
        customerDisplay.updateState(
            state = CustomerScreenState.ThankYou(
                storeName = _storeSettings.value.storeName,
                totalPaid = receipt.total,
                receiptLabel = label,
            ),
            autoResetToWelcomeStore = _storeSettings.value.storeName,
        )

        val mustPrint = _session.value?.isSuperAdmin != true || sessionStore.autoPrintReceipts
        if (mustPrint) {
            scope.launch {
                val printRes = printer.printReceipt(receipt, _storeSettings.value)
                if (printRes is PrintResult.Error) {
                    showToast("Sale saved, printer issue: ${printRes.message}")
                }
            }
        }

        if (!receipt.isOfflineQueued) {
            // Refresh stock & today's history in background
            scope.launch {
                api.syncCatalog().let { if (it is ApiResult.Success) _catalog.value = it.data }
                loadSalesHistory(_salesDateDMY.value, "")
            }
        }
    }

    fun printReceipt(receipt: ReceiptData) {
        scope.launch {
            when (val res = printer.printReceipt(receipt, _storeSettings.value)) {
                is PrintResult.Success -> showToast("Receipt printed")
                is PrintResult.Error -> showToast(res.message)
            }
        }
    }

    fun reprintReceipt(receipt: ReceiptData) {
        if (_session.value?.hasPermission("canReprint") != true) {
            showToast("Reprinting receipts requires Super Admin permission")
            return
        }
        printReceipt(receipt)
    }

    fun printTestReceipt() {
        scope.launch {
            when (val res = printer.printTestReceipt(_storeSettings.value)) {
                is PrintResult.Success -> showToast("Z108 test receipt printed!")
                is PrintResult.Error -> showToast(res.message)
            }
        }
    }

    fun testCustomerDisplay() {
        customerDisplay.attachIfAvailable()
        customerDisplay.updateState(
            state = CustomerScreenState.ThankYou(
                storeName = _storeSettings.value.storeName,
                totalPaid = 12500.0,
                receiptLabel = "Dual Screen Test OK!",
            ),
            autoResetToWelcomeStore = _storeSettings.value.storeName,
        )
        showToast("Sent test screen to Z108 secondary display")
    }

    // ---- Device Registry & Scope Helpers ----

    private fun resolveScope(deviceFilter: String = "", sellerScope: String = "") =
        api.crmOps.resolveSalesScope(
            user = _session.value,
            currentDeviceId = currentDeviceId,
            requestedDeviceId = deviceFilter,
            requestedSellerScope = sellerScope,
            deviceNamesById = _devices.value.associate { it.deviceId to it.name },
        )

    fun loadDevices() {
        val current = _session.value ?: return
        scope.launch {
            when (val res = api.crmOps.fetchDevices(current, currentDeviceId)) {
                is ApiResult.Success -> {
                    _devices.value = res.data
                    res.data.firstOrNull { it.isCurrent }?.let { mine ->
                        sessionStore.deviceName = mine.name
                        _currentDeviceName.value = mine.name
                    }
                }
                else -> {}
            }
        }
    }

    fun renameDevice(deviceId: String, newName: String, onDone: (Boolean, String) -> Unit = { _, _ -> }) {
        if (_session.value?.isSuperAdmin != true) {
            showToast("Only Super Admins can rename devices")
            onDone(false, "Super Admin access required")
            return
        }
        val clean = newName.trim().replace(Regex("\\s+"), " ").take(60)
        if (clean.isEmpty()) {
            onDone(false, "Enter a device name")
            return
        }
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.crmOps.renameDevice(deviceId, clean)) {
                    is ApiResult.Success -> {
                        if (deviceId == currentDeviceId) {
                            sessionStore.deviceName = res.data
                            _currentDeviceName.value = res.data
                        }
                        loadDevices()
                        showToast("Device renamed to \"${res.data}\"")
                        onDone(true, "")
                    }
                    is ApiResult.HttpError -> {
                        showToast(res.message)
                        onDone(false, res.message)
                    }
                    is ApiResult.NetworkError -> {
                        showToast("Offline — renaming devices requires database connection")
                        onDone(false, res.message)
                    }
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun setDashboardScope(deviceFilter: String, sellerScope: String) {
        _dashboardDeviceFilter.value = deviceFilter
        _dashboardSellerScope.value = sellerScope
        loadDashboardStats(deviceFilter, sellerScope)
    }

    // ---- Sales History ----

    fun loadSalesHistory(
        dateDMY: String = _salesDateDMY.value,
        search: String = "",
        deviceFilter: String = "",
        sellerScope: String = "",
    ) {
        _salesDateDMY.value = dateDMY
        val salesScope = resolveScope(deviceFilter, sellerScope)
        _salesScopeLabel.value = salesScope.label
        scope.launch {
            val remoteOrCached: List<SaleHistoryRow> = when (
                val res = api.fetchSales(dateDMY, search, deviceFilter, sellerScope)
            ) {
                is ApiResult.Success -> res.data.first
                else -> db.getCachedSalesForDate(dateDMY, search).filter { salesScope.matchesRow(it) }
            }
            val offlineRows = if (dateDMY == todayDMY()) {
                buildTodayPendingSaleRows(search).filter { salesScope.matchesRow(it) }
            } else {
                emptyList()
            }
            val merged = offlineRows + remoteOrCached
            _salesHistory.value = merged
            _salesHistoryTotal.value = roundCurrency(merged.sumOf { it.productTotal })
        }
    }

    fun loadSalesHistoryFiltered(
        dateList: List<String>?,
        paymentFilter: String = "all",
        saleTypeFilter: String = "all",
        sellerFilter: String = "all",
        search: String = "",
        deviceFilter: String = "",
        sellerScope: String = "",
    ) {
        if (!dateList.isNullOrEmpty()) {
            _salesDateDMY.value = dateList.first()
        }
        val salesScope = resolveScope(deviceFilter, sellerScope)
        _salesScopeLabel.value = salesScope.label
        scope.launch {
            _busy.value = true
            try {
                val remoteOrCached: List<SaleHistoryRow> = when (
                    val res = api.crmOps.fetchSalesRange(
                        dateList = dateList,
                        paymentFilter = paymentFilter,
                        saleTypeFilter = saleTypeFilter,
                        sellerFilter = sellerFilter,
                        search = search,
                        scope = salesScope,
                    )
                ) {
                    is ApiResult.Success -> res.data
                    is ApiResult.HttpError -> {
                        showToast(res.message)
                        emptyList()
                    }
                    is ApiResult.NetworkError -> {
                        val fallbackDate = dateList?.firstOrNull() ?: todayDMY()
                        db.getCachedSalesForDate(fallbackDate, search).filter { salesScope.matchesRow(it) }
                    }
                }
                val includesToday = dateList == null || dateList.contains(todayDMY())
                val offlineRows = if (includesToday) {
                    buildTodayPendingSaleRows(search).filter { row ->
                        salesScope.matchesRow(row) &&
                            (paymentFilter == "all" || row.paymentMethod.equals(paymentFilter, ignoreCase = true)) &&
                            (saleTypeFilter == "all" || row.saleType.equals(saleTypeFilter, ignoreCase = true)) &&
                            (sellerFilter == "all" || row.seller.equals(sellerFilter, ignoreCase = true))
                    }
                } else {
                    emptyList()
                }
                val merged = offlineRows + remoteOrCached
                _salesHistory.value = merged
                _salesHistoryTotal.value = roundCurrency(merged.sumOf { it.productTotal })
            } finally {
                _busy.value = false
            }
        }
    }

    private fun buildTodayPendingSaleRows(search: String): List<SaleHistoryRow> {
        val q = search.trim().lowercase(Locale.US)
        val today = todayDMY()
        val rows = mutableListOf<SaleHistoryRow>()
        val timeFmt = SimpleDateFormat("h:mm:ss a", Locale.US)
        val seller = _session.value?.email ?: "cashier"

        for (ps in db.getAllPendingSales().sortedByDescending { it.createdAt }) {
            val payload = runCatching { JSONObject(ps.payloadJson) }.getOrNull() ?: continue
            val dataArr = payload.optJSONArray("data") ?: continue
            val payArr = payload.optJSONArray("paymentDetails")
            val primaryMethod = payArr?.optJSONObject(0)?.optString("method", "cash") ?: "cash"
            val discountVal = payload.optDouble("discount", 0.0)
            val customer = payload.optString("customerName", ps.customerName)
            val saleTime = timeFmt.format(Date(ps.createdAt))

            val itemCount = dataArr.length()
            if (itemCount == 0) continue

            // Allocate sale total across items for display consistency
            val rawLineTotals = (0 until itemCount).map { idx ->
                dataArr.optJSONObject(idx)?.optDouble("Column3", 0.0) ?: 0.0
            }
            val rawSum = rawLineTotals.sum().coerceAtLeast(0.01)

            for (i in 0 until itemCount) {
                val obj = dataArr.optJSONObject(i) ?: continue
                val name = obj.optString("Column0", "Item")
                val price = obj.optDouble("Column1", 0.0)
                val qty = obj.optDouble("Column2", 1.0)
                val scaledTotal = if (i == itemCount - 1) {
                    roundCurrency((ps.totalAmount - (0 until i).sumOf { roundCurrency(ps.totalAmount * rawLineTotals[it] / rawSum) }).coerceAtLeast(0.0))
                } else {
                    roundCurrency(ps.totalAmount * rawLineTotals[i] / rawSum)
                }
                val queuedSeller = payload.optString("offlineSeller", "").trim().lowercase(Locale.US).ifBlank { seller }
                val row = SaleHistoryRow(
                    id = "offline-${ps.clientRequestId}-$i",
                    saleNo = 0,
                    sharedId = "offline:${ps.clientRequestId}",
                    productName = name,
                    productPrice = price,
                    productQuantity = qty,
                    productTotal = scaledTotal,
                    paymentMethod = primaryMethod,
                    saleType = obj.optString("saletype", "Cartons"),
                    seller = queuedSeller,
                    saleDate = today,
                    saleTime = "$saleTime (Pending Sync)",
                    customerName = customer,
                    discount = if (i == 0) discountVal else 0.0,
                    deviceId = currentDeviceId,
                    deviceName = _currentDeviceName.value,
                    deviceType = "android",
                )
                if (q.isEmpty() ||
                    row.productName.lowercase(Locale.US).contains(q) ||
                    row.customerName.lowercase(Locale.US).contains(q) ||
                    row.paymentMethod.lowercase(Locale.US).contains(q) ||
                    "offline".contains(q)
                ) {
                    rows.add(row)
                }
            }
        }
        return rows
    }

    fun reprintHistoryReceipt(sharedId: String) {
        if (_session.value?.hasPermission("canReprint") != true) {
            showToast("Reprinting receipts requires Super Admin permission")
            return
        }
        val rows = _salesHistory.value.filter { it.sharedId == sharedId }
        if (rows.isEmpty()) return
        val first = rows.first()
        val items = rows.groupBy { "${it.saleType}::${it.productName}" }.map { (_, group) ->
            val rep = group.first()
            val lineTotal = roundCurrency(group.sumOf { it.productTotal })
            ReceiptItem(rep.productName, rep.saleType, rep.productPrice, rep.productQuantity, lineTotal)
        }
        val payments = rows.groupBy { it.paymentMethod }.map { (method, group) ->
            PaymentEntry(method, roundCurrency(group.sumOf { it.productTotal }))
        }
        val total = roundCurrency(rows.sumOf { it.productTotal })
        val discount = first.discount
        val receipt = ReceiptData(
            saleNo = if (first.saleNo > 0) first.saleNo else null,
            sharedId = first.sharedId,
            isOfflineQueued = first.sharedId.startsWith("offline:"),
            dateTime = "${first.saleDate} ${first.saleTime}".trim(),
            seller = first.seller,
            customerName = first.customerName,
            items = items,
            subtotal = roundCurrency(total + discount),
            discount = discount,
            total = total,
            payments = payments,
        )
        printReceipt(receipt)
    }

    // ---- Full CRM Modules (Direct Standalone MongoDB Atlas) ----

    fun loadDashboardStats(
        deviceFilter: String = _dashboardDeviceFilter.value,
        sellerScope: String = _dashboardSellerScope.value,
    ) {
        scope.launch {
            val threshold = _storeSettings.value.lowStockThreshold.coerceAtLeast(1)
            val salesScope = resolveScope(deviceFilter, sellerScope)
            when (val res = api.crmOps.fetchDashboardStats(threshold, salesScope)) {
                is ApiResult.Success -> _dashboardStats.value = res.data
                is ApiResult.HttpError -> showToast(res.message)
                is ApiResult.NetworkError -> {
                    // Build lightweight local dashboard fallback from SQLite cache when offline
                    val localCat = db.getCatalog()
                    val todayRows = (buildTodayPendingSaleRows("") + db.getCachedSalesForDate(todayDMY()))
                        .filter { salesScope.matchesRow(it) }
                    val payMap = mutableMapOf<String, Double>()
                    todayRows.forEach { r ->
                        val pm = r.paymentMethod.lowercase(Locale.US)
                        payMap[pm] = roundCurrency((payMap[pm] ?: 0.0) + r.productTotal)
                    }
                    _dashboardStats.value = DashboardStats(
                        scopeLabel = salesScope.label,
                        todayRevenue = roundCurrency(todayRows.sumOf { it.productTotal }),
                        todayReceiptCount = todayRows.map { it.sharedId }.distinct().size,
                        todayExpenses = 0.0,
                        totalCartonUnits = roundCurrency(localCat.filter { it.isCarton }.sumOf { it.availableQuantity ?: 0.0 }),
                        lowStockItems = localCat.filter { it.isCarton && (it.availableQuantity ?: 0.0) <= threshold }.take(12),
                        totalCustomers = db.getCustomers().size,
                        paymentBreakdown = payMap,
                    )
                }
            }
        }
    }

    fun loadAnalytics(
        period: String = "today",
        paymentFilter: String = "all",
        saleTypeFilter: String = "all",
        sellerFilter: String = "all",
        productFilter: String = "all",
        customerFilter: String = "all",
        customStartDMY: String = "",
        customEndDMY: String = "",
        deviceFilter: String = "",
        sellerScope: String = "",
    ) {
        val salesScope = resolveScope(deviceFilter, sellerScope)
        scope.launch {
            _busy.value = true
            try {
                when (
                    val res = api.crmOps.fetchAnalytics(
                        period = period,
                        paymentFilter = paymentFilter,
                        saleTypeFilter = saleTypeFilter,
                        sellerFilter = sellerFilter,
                        productFilter = productFilter,
                        customerFilter = customerFilter,
                        customStartDMY = customStartDMY,
                        customEndDMY = customEndDMY,
                        scope = salesScope,
                    )
                ) {
                    is ApiResult.Success -> _analyticsSummary.value = res.data
                    is ApiResult.HttpError -> showToast(res.message)
                    is ApiResult.NetworkError -> showToast("Offline — analytics requires database connection")
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun deleteAndReverseReceipt(sharedId: String) {
        if (session.value?.hasPermission("canManageReceipts") != true) {
            showToast("You do not have permission to delete receipts")
            return
        }
        val deleteScope = resolveScope(deviceFilter = "all", sellerScope = "")
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.crmOps.reverseAndDeleteReceipt(sharedId, deleteScope)) {
                    is ApiResult.Success -> {
                        showToast("Receipt deleted & stock/customer balances safely reversed")
                        api.syncCatalog().let { if (it is ApiResult.Success) _catalog.value = it.data }
                        api.syncCustomers().let { if (it is ApiResult.Success) _customers.value = it.data }
                        loadSalesHistory(_salesDateDMY.value, "")
                        loadDashboardStats()
                    }
                    is ApiResult.HttpError -> showToast(res.message)
                    is ApiResult.NetworkError -> showToast("Need database connection to delete & reverse receipts")
                }
            } finally {
                _busy.value = false
            }
        }
    }

    // Stock (Cartons) & Product (Kilos) CRUD
    fun createCatalogItem(
        isCarton: Boolean,
        name: String,
        price: Double,
        quantity: Double,
        weight: Double,
        barcode: String,
        onDone: (Boolean, String) -> Unit,
    ) {
        scope.launch {
            _busy.value = true
            try {
                val actor = _session.value?.email ?: "admin"
                val res = if (isCarton) {
                    api.crmOps.createStock(name, price, quantity, weight, barcode, actor)
                } else {
                    api.crmOps.createProduct(name, price, weight, barcode, actor)
                }
                when (res) {
                    is ApiResult.Success -> {
                        api.syncCatalog().let { if (it is ApiResult.Success) _catalog.value = it.data }
                        showToast(if (isCarton) "Stock added successfully" else "Kilo product added successfully")
                        onDone(true, "")
                    }
                    is ApiResult.HttpError -> onDone(false, res.message)
                    is ApiResult.NetworkError -> onDone(false, res.message)
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun updateCatalogItem(
        item: CatalogItem,
        name: String,
        price: Double,
        quantity: Double,
        weight: Double,
        barcode: String,
        onDone: (Boolean, String) -> Unit,
    ) {
        scope.launch {
            _busy.value = true
            try {
                val res = if (item.isCarton) {
                    api.crmOps.updateStock(item.id, name, price, quantity, weight, barcode)
                } else {
                    api.crmOps.updateProduct(item.id, name, price, weight, barcode)
                }
                when (res) {
                    is ApiResult.Success -> {
                        api.syncCatalog().let { if (it is ApiResult.Success) _catalog.value = it.data }
                        showToast("Updated ${name.trim()}")
                        onDone(true, "")
                    }
                    is ApiResult.HttpError -> onDone(false, res.message)
                    is ApiResult.NetworkError -> onDone(false, res.message)
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun deleteCatalogItem(item: CatalogItem) {
        scope.launch {
            _busy.value = true
            try {
                val res = if (item.isCarton) api.crmOps.deleteStock(item.id) else api.crmOps.deleteProduct(item.id)
                when (res) {
                    is ApiResult.Success -> {
                        api.syncCatalog().let { if (it is ApiResult.Success) _catalog.value = it.data }
                        showToast("Deleted ${item.name}")
                    }
                    is ApiResult.HttpError -> showToast(res.message)
                    is ApiResult.NetworkError -> showToast(res.message)
                }
            } finally {
                _busy.value = false
            }
        }
    }

    // Customers CRUD & History
    fun createCustomer(name: String, phone: String, email: String, address: String, onDone: (Boolean, String) -> Unit) {
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.crmOps.createCustomer(name, phone, email, address)) {
                    is ApiResult.Success -> {
                        api.syncCustomers().let { if (it is ApiResult.Success) _customers.value = it.data }
                        showToast("Customer added")
                        onDone(true, "")
                    }
                    is ApiResult.HttpError -> onDone(false, res.message)
                    is ApiResult.NetworkError -> onDone(false, res.message)
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun updateCustomer(id: String, name: String, phone: String, email: String, address: String, onDone: (Boolean, String) -> Unit) {
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.crmOps.updateCustomer(id, name, phone, email, address)) {
                    is ApiResult.Success -> {
                        api.syncCustomers().let { if (it is ApiResult.Success) _customers.value = it.data }
                        showToast("Customer updated")
                        onDone(true, "")
                    }
                    is ApiResult.HttpError -> onDone(false, res.message)
                    is ApiResult.NetworkError -> onDone(false, res.message)
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun deleteCustomer(id: String, name: String) {
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.crmOps.deleteCustomer(id)) {
                    is ApiResult.Success -> {
                        api.syncCustomers().let { if (it is ApiResult.Success) _customers.value = it.data }
                        showToast("Deleted customer $name")
                    }
                    is ApiResult.HttpError -> showToast(res.message)
                    is ApiResult.NetworkError -> showToast(res.message)
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun loadCustomerSales(customerId: String, customerName: String) {
        _customerSales.value = emptyList()
        val viewScope = resolveScope(deviceFilter = "all", sellerScope = "")
        scope.launch {
            when (val res = api.crmOps.fetchCustomerSales(customerId, customerName, viewScope)) {
                is ApiResult.Success -> _customerSales.value = res.data
                is ApiResult.HttpError -> showToast(res.message)
                is ApiResult.NetworkError -> showToast(res.message)
            }
        }
    }

    // Credits & Debt Collection
    fun loadCredits(statusFilter: String = "all") {
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.crmOps.fetchCredits(statusFilter)) {
                    is ApiResult.Success -> _credits.value = res.data
                    is ApiResult.HttpError -> showToast(res.message)
                    is ApiResult.NetworkError -> showToast("Offline — credits require database connection")
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun recordCreditPayment(creditId: String, amount: Double, method: String, statusFilter: String, onDone: (Boolean, String) -> Unit) {
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.crmOps.recordCreditPayment(creditId, amount, method)) {
                    is ApiResult.Success -> {
                        showToast("Recorded ${formatNaira(amount)} payment")
                        loadCredits(statusFilter)
                        loadDashboardStats()
                        onDone(true, "")
                    }
                    is ApiResult.HttpError -> onDone(false, res.message)
                    is ApiResult.NetworkError -> onDone(false, res.message)
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun updateCreditDueDate(creditId: String, dueDate: String, statusFilter: String, onDone: (Boolean, String) -> Unit) {
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.crmOps.updateCreditDueDate(creditId, dueDate)) {
                    is ApiResult.Success -> {
                        showToast("Due date updated")
                        loadCredits(statusFilter)
                        onDone(true, "")
                    }
                    is ApiResult.HttpError -> onDone(false, res.message)
                    is ApiResult.NetworkError -> onDone(false, res.message)
                }
            } finally {
                _busy.value = false
            }
        }
    }

    // Expenses CRUD
    fun loadExpenses(dateDMY: String = "", category: String = "All", dateList: List<String>? = null) {
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.crmOps.fetchExpenses(dateDMY, category, dateList)) {
                    is ApiResult.Success -> _expenses.value = res.data
                    is ApiResult.HttpError -> showToast(res.message)
                    is ApiResult.NetworkError -> showToast("Offline — expenses require database connection")
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun updateExpense(
        id: String,
        description: String,
        amount: Double,
        category: String,
        expenseDate: String,
        paymentMethod: String,
        notes: String,
        onDone: (Boolean, String) -> Unit,
    ) {
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.crmOps.updateExpense(id, description, amount, category, expenseDate, paymentMethod, notes)) {
                    is ApiResult.Success -> {
                        showToast("Expense updated")
                        loadExpenses()
                        loadDashboardStats()
                        onDone(true, "")
                    }
                    is ApiResult.HttpError -> onDone(false, res.message)
                    is ApiResult.NetworkError -> onDone(false, res.message)
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun createExpense(
        description: String,
        amount: Double,
        category: String,
        expenseDate: String,
        paymentMethod: String,
        notes: String,
        onDone: (Boolean, String) -> Unit,
    ) {
        scope.launch {
            _busy.value = true
            try {
                val addedBy = _session.value?.email ?: "admin"
                when (val res = api.crmOps.createExpense(description, amount, category, expenseDate, paymentMethod, addedBy, notes)) {
                    is ApiResult.Success -> {
                        showToast("Expense saved")
                        loadExpenses()
                        loadDashboardStats()
                        onDone(true, "")
                    }
                    is ApiResult.HttpError -> onDone(false, res.message)
                    is ApiResult.NetworkError -> onDone(false, res.message)
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun deleteExpense(id: String) {
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.crmOps.deleteExpense(id)) {
                    is ApiResult.Success -> {
                        showToast("Expense deleted")
                        loadExpenses()
                        loadDashboardStats()
                    }
                    is ApiResult.HttpError -> showToast(res.message)
                    is ApiResult.NetworkError -> showToast(res.message)
                }
            } finally {
                _busy.value = false
            }
        }
    }

    // Users & Permissions
    fun loadUsers() {
        if (_session.value?.hasPermission("canManageUsers") != true) {
            showToast("Permission required to view staff")
            return
        }
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.crmOps.fetchUsers()) {
                    is ApiResult.Success -> _staffUsers.value = res.data
                    is ApiResult.HttpError -> showToast(res.message)
                    is ApiResult.NetworkError -> showToast("Offline — user management requires database connection")
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun createStaffUser(
        email: String,
        password: String,
        firstname: String,
        lastname: String,
        phone: String,
        role: String,
        permissions: Map<String, Boolean>,
        onDone: (Boolean, String) -> Unit,
    ) {
        val actor = _session.value
        if (actor?.hasPermission("canManageUsers") != true) {
            onDone(false, "Permission required to create staff")
            return
        }
        val normRole = role.trim().lowercase(Locale.US)
        if (!actor.isSuperAdmin && (normRole == "sadmin" || normRole == "super admin")) {
            onDone(false, "Only a Super Admin can create Super Admin accounts")
            return
        }
        val safePerms = if (actor.isSuperAdmin) {
            permissions
        } else {
            permissions.toMutableMap().apply {
                put("canReprint", false)
                put("canViewAllDevices", false)
                put("canViewOthersSales", true)
            }
        }
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.crmOps.createUser(email, password, firstname, lastname, phone, role, safePerms)) {
                    is ApiResult.Success -> {
                        showToast("User created")
                        loadUsers()
                        api.syncSuperAdminsForOfflineApproval()
                        onDone(true, "")
                    }
                    is ApiResult.HttpError -> onDone(false, res.message)
                    is ApiResult.NetworkError -> onDone(false, res.message)
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun updateStaffUser(
        id: String,
        firstname: String,
        lastname: String,
        phone: String,
        role: String,
        newPassword: String,
        onDone: (Boolean, String) -> Unit,
    ) {
        val actor = _session.value
        if (actor?.hasPermission("canManageUsers") != true) {
            onDone(false, "Permission required to edit staff")
            return
        }
        val normRole = role.trim().lowercase(Locale.US)
        if (!actor.isSuperAdmin && (normRole == "sadmin" || normRole == "super admin")) {
            onDone(false, "Only a Super Admin can assign Super Admin role")
            return
        }
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.crmOps.updateUser(id, firstname, lastname, phone, role, newPassword)) {
                    is ApiResult.Success -> {
                        showToast("User updated")
                        loadUsers()
                        api.syncSuperAdminsForOfflineApproval()
                        onDone(true, "")
                    }
                    is ApiResult.HttpError -> onDone(false, res.message)
                    is ApiResult.NetworkError -> onDone(false, res.message)
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun saveStaffPermissions(
        userId: String,
        permissions: Map<String, Boolean>,
        allowedDeviceIds: List<String>? = null,
        onDone: (Boolean) -> Unit,
    ) {
        val actor = _session.value
        if (actor?.hasPermission("canManageUsers") != true) {
            showToast("Permission required to update permissions")
            onDone(false)
            return
        }
        val existingUser = _staffUsers.value.firstOrNull { it.id == userId }
        val safePerms = if (actor.isSuperAdmin) {
            permissions
        } else {
            // Only Super Admins can modify Reprint or cross-device visibility permissions
            permissions.toMutableMap().apply {
                put("canReprint", existingUser?.permissions?.get("canReprint") == true)
                put("canViewAllDevices", existingUser?.permissions?.get("canViewAllDevices") == true)
                put("canViewOthersSales", existingUser?.permissions?.get("canViewOthersSales") != false)
            }
        }
        val safeDevices = if (actor.isSuperAdmin) allowedDeviceIds else null
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.crmOps.updateUserPermissions(userId, safePerms, safeDevices)) {
                    is ApiResult.Success -> {
                        showToast("Permissions & device access saved")
                        loadUsers()
                        onDone(true)
                    }
                    is ApiResult.HttpError -> { showToast(res.message); onDone(false) }
                    is ApiResult.NetworkError -> { showToast(res.message); onDone(false) }
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun deleteStaffUser(user: StaffUser) {
        val actor = _session.value
        if (actor?.hasPermission("canManageUsers") != true) {
            showToast("Permission required to delete staff")
            return
        }
        if (user.id == actor.id) {
            showToast("You cannot delete your own active account")
            return
        }
        if (!actor.isSuperAdmin && user.normalizedRole == "sadmin") {
            showToast("Only a Super Admin can delete a Super Admin account")
            return
        }
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.crmOps.deleteUser(user.id)) {
                    is ApiResult.Success -> {
                        showToast("Deleted user ${user.displayName}")
                        loadUsers()
                    }
                    is ApiResult.HttpError -> showToast(res.message)
                    is ApiResult.NetworkError -> showToast(res.message)
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun updateOwnProfile(
        firstname: String,
        lastname: String,
        phone: String,
        currentPassword: String,
        newPassword: String,
        onDone: (Boolean, String) -> Unit,
    ) {
        val current = _session.value
        if (current == null) {
            onDone(false, "Please sign in first")
            return
        }
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.crmOps.updateOwnProfile(current.id, firstname, lastname, phone, currentPassword, newPassword)) {
                    is ApiResult.Success -> {
                        val updatedSession = current.copy(
                            firstname = firstname.trim(),
                            lastname = lastname.trim(),
                        )
                        sessionStore.saveSession(updatedSession)
                        _session.value = updatedSession
                        if (newPassword.isNotEmpty() && current.isSuperAdmin) {
                            api.syncSuperAdminsForOfflineApproval()
                        }
                        showToast(if (newPassword.isNotEmpty()) "Profile & password updated!" else "Profile updated!")
                        onDone(true, "")
                    }
                    is ApiResult.HttpError -> onDone(false, res.message)
                    is ApiResult.NetworkError -> onDone(false, res.message)
                }
            } finally {
                _busy.value = false
            }
        }
    }

    // Store & Receipt Settings (Super Admin)
    fun saveStoreSettings(updated: StoreSettings) {
        if (_session.value?.isSuperAdmin != true) {
            showToast("Only Super Admins can update store settings")
            return
        }
        scope.launch {
            _busy.value = true
            try {
                when (val res = api.crmOps.updateStoreSettings(updated)) {
                    is ApiResult.Success -> {
                        sessionStore.saveStoreSettings(updated)
                        _storeSettings.value = updated
                        syncCustomerDisplayFromCart()
                        showToast("Store & receipt settings saved to database!")
                    }
                    is ApiResult.HttpError -> showToast(res.message)
                    is ApiResult.NetworkError -> showToast("Offline — settings require database connection")
                }
            } finally {
                _busy.value = false
            }
        }
    }

    // ---- NFC & Updates ----

    fun startNfcTap(activity: Activity, onCardTapped: (uid: String, tech: String) -> Unit) {
        showPaymentPromptOnCustomerDisplay("Tap Contactless Card Now")
        nfc.startCardTapListener(activity) { uid, tech ->
            scope.launch {
                onCardTapped(uid, tech)
            }
        }
    }

    fun stopNfcTap(activity: Activity) {
        nfc.stopCardTapListener(activity)
    }

    fun checkAppUpdate(silent: Boolean = false) {
        scope.launch {
            val res = updater.checkForUpdates()
            if (res.status == "available") {
                _updateBannerDismissed.value = false
                if (!silent) showToast(res.message)
            } else if (!silent && res.message.isNotBlank()) {
                showToast(res.message)
            }
        }
    }

    fun installAppUpdate() {
        scope.launch {
            updater.downloadAndInstall()
        }
    }

    fun destroy() {
        syncManager.stop()
        customerDisplay.stop()
        printer.stop()
        api.closeDirectConnection()
        scope.cancel()
    }
}
