package com.gpower.pos.ui

import android.app.Activity
import android.content.Context
import com.gpower.pos.data.local.PosDatabase
import com.gpower.pos.data.local.SessionStore
import com.gpower.pos.data.model.ActiveServerStatus
import com.gpower.pos.data.model.CartItem
import com.gpower.pos.data.model.CatalogItem
import com.gpower.pos.data.model.Customer
import com.gpower.pos.data.model.PaymentEntry
import com.gpower.pos.data.model.PendingSale
import com.gpower.pos.data.model.ReceiptData
import com.gpower.pos.data.model.ReceiptItem
import com.gpower.pos.data.model.SaleHistoryRow
import com.gpower.pos.data.model.ServerEndpoint
import com.gpower.pos.data.model.StoreSettings
import com.gpower.pos.data.model.SyncStatus
import com.gpower.pos.data.model.UserSession
import com.gpower.pos.data.model.currentDateTimeDisplay
import com.gpower.pos.data.model.formatNaira
import com.gpower.pos.data.model.roundCurrency
import com.gpower.pos.data.model.todayDMY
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
import java.util.UUID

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
        syncManager.start()
        refreshPairedPrinters()
        customerDisplay.updateState(CustomerScreenState.Welcome(_storeSettings.value.storeName))

        if (_session.value != null) {
            scope.launch {
                api.selectBestServer()
                _servers.value = db.getServerEndpoints()
                refreshAllData()
                syncManager.syncPendingSales()
            }
        } else {
            // Silently discover local shop PC or reach configured server in background before login
            scope.launch {
                api.selectBestServer()
                _servers.value = db.getServerEndpoints()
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

    fun testAllServers() {
        scope.launch {
            val updated = _servers.value.map { ep ->
                val (online, latency) = api.probeServer(ep.url)
                ep.copy(isOnline = online, lastLatencyMs = latency)
            }
            _servers.value = updated
            api.selectBestServer()
            showToast("Server health check complete")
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
                        refreshAllData()
                        onDone(true, "Welcome, ${res.data.displayName}")
                    }
                    is ApiResult.HttpError -> onDone(false, res.message)
                    is ApiResult.NetworkError -> onDone(
                        false,
                        "Unable to reach Gpower server. Make sure the shop PC or Wi-Fi is on, or contact a Super Admin."
                    )
                }
            } finally {
                _busy.value = false
            }
        }
    }

    fun logout() {
        sessionStore.clearSession()
        _session.value = null
        clearCart()
        customerDisplay.updateState(CustomerScreenState.Welcome(_storeSettings.value.storeName))
    }

    // ---- Data Refresh ----

    fun refreshAllData() {
        scope.launch {
            _busy.value = true
            try {
                api.selectBestServer()
                when (val sRes = api.fetchSettingsAndSyncServers()) {
                    is ApiResult.Success -> {
                        _storeSettings.value = sRes.data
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
                loadSalesHistory(_salesDateDMY.value, "")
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
                        showToast("Assigned barcode ${res.data} to ${item.name}")
                    }
                    is ApiResult.HttpError -> showToast(res.message)
                    is ApiResult.NetworkError -> showToast("Need server connection to generate unique barcode")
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
        val payloadJson = api.buildSalePayloadJson(items, payments, disc, customer, clientRequestId)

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
                        finalizeSaleLocally(items, receipt)
                        val hostLabel = res.servedBy?.name ?: "Server"
                        showToast("Sale #${r.saleNo} saved via $hostLabel")
                        onSuccess(receipt)
                    }

                    is ApiResult.HttpError -> {
                        showToast(res.message)
                        syncCustomerDisplayFromCart()
                    }

                    is ApiResult.NetworkError -> {
                        // All failover servers unreachable -> save durably to SQLite queue for auto-sync!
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
                        showToast("Offline: Sale queued locally & will auto-sync when online")
                        onSuccess(receipt)
                    }
                }
            } finally {
                _busy.value = false
            }
        }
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

        if (sessionStore.autoPrintReceipts) {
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

    // ---- Sales History ----

    fun loadSalesHistory(dateDMY: String = _salesDateDMY.value, search: String = "") {
        _salesDateDMY.value = dateDMY
        scope.launch {
            when (val res = api.fetchSales(dateDMY, search)) {
                is ApiResult.Success -> {
                    _salesHistory.value = res.data.first
                    _salesHistoryTotal.value = res.data.second
                }
                else -> {}
            }
        }
    }

    fun reprintHistoryReceipt(sharedId: String) {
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
            saleNo = first.saleNo,
            sharedId = first.sharedId,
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

    fun checkAppUpdate() {
        scope.launch {
            val res = updater.checkForUpdates()
            if (res.message.isNotBlank()) showToast(res.message)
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
        scope.cancel()
    }
}
