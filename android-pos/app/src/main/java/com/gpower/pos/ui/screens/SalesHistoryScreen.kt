package com.gpower.pos.ui.screens

import android.app.DatePickerDialog
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.CloudUpload
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Devices
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Print
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gpower.pos.data.model.SaleHistoryRow
import com.gpower.pos.data.model.dateOffsetDMY
import com.gpower.pos.data.model.dateRangeDMYList
import com.gpower.pos.data.model.formatNaira
import com.gpower.pos.data.model.formatQty
import com.gpower.pos.data.model.getActiveStoreTimeZone
import com.gpower.pos.data.model.parseDateDMYToMillis
import com.gpower.pos.data.model.roundCurrency
import com.gpower.pos.data.model.todayDMY
import com.gpower.pos.ui.PosController
import com.gpower.pos.ui.theme.GpowerAmber
import com.gpower.pos.ui.theme.GpowerBlue
import com.gpower.pos.ui.theme.GpowerEmerald
import com.gpower.pos.ui.theme.GpowerNavy
import com.gpower.pos.ui.theme.GpowerRed
import com.gpower.pos.util.ShareExportHelper
import kotlinx.coroutines.delay
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

@Composable
fun SalesHistoryScreen(controller: PosController) {
    val context = LocalContext.current
    val history by controller.salesHistory.collectAsState()
    val pendingSales by controller.pendingSales.collectAsState()
    val syncStatus by controller.syncStatus.collectAsState()
    val session by controller.session.collectAsState()
    val storeSettings by controller.storeSettings.collectAsState()
    val isPrinting by controller.isPrinting.collectAsState()
    val busy by controller.busy.collectAsState()
    val devices by controller.devices.collectAsState()
    val currentDeviceName by controller.currentDeviceName.collectAsState()
    val salesScopeLabel by controller.salesScopeLabel.collectAsState()

    var activeTab by remember { mutableStateOf("sales") } // sales | offline
    var datePreset by remember { mutableStateOf("today") } // today | yesterday | 7d | 30d | month | custom
    var customStart by remember { mutableStateOf(dateOffsetDMY(6)) }
    var customEnd by remember { mutableStateOf(todayDMY()) }
    var search by remember { mutableStateOf("") }
    var paymentFilter by remember { mutableStateOf("all") }
    var saleTypeFilter by remember { mutableStateOf("all") }
    var sellerFilter by remember { mutableStateOf("all") }
    var deviceFilter by remember { mutableStateOf("") } // "" default | "all" | "current" | <deviceId>
    var sellerScope by remember { mutableStateOf("") } // "" all sellers | "mine"
    var showSellerPicker by remember { mutableStateOf(false) }
    var showDevicePicker by remember { mutableStateOf(false) }

    var previewReceiptRows by remember { mutableStateOf<List<SaleHistoryRow>?>(null) }
    var deleteConfirmSharedId by remember { mutableStateOf<Pair<String, Int>?>(null) }
    var discardPendingConfirmId by remember { mutableStateOf<String?>(null) }
    var knownSellers by remember { mutableStateOf<Set<String>>(emptySet()) }

    val canManageReceipts = session?.hasPermission("canManageReceipts") == true
    val canReprint = session?.hasPermission("canReprint") == true
    val canViewAllDevices = session?.canViewAllDevices == true
    val canViewOthers = session?.canViewOthersSales != false
    val sellerLockedToSelf = !canViewOthers || sellerScope == "mine"

    val activeDeviceChipLabel = when (deviceFilter) {
        "" -> if (canViewAllDevices) "All Devices" else "This Device"
        "all" -> if (canViewAllDevices) "All Devices" else "All Permitted"
        "current" -> "This Device"
        else -> devices.firstOrNull { it.deviceId == deviceFilter }?.name ?: "Selected Device"
    }

    LaunchedEffect(Unit) {
        controller.loadDevices()
    }

    fun buildDateList(): List<String> {
        val cal = Calendar.getInstance(getActiveStoreTimeZone())
        return when (datePreset) {
            "today" -> listOf(todayDMY())
            "yesterday" -> listOf(dateOffsetDMY(1))
            "7d" -> (0 until 7).map { dateOffsetDMY(it) }
            "30d" -> (0 until 30).map { dateOffsetDMY(it) }
            "month" -> {
                val m = cal.get(Calendar.MONTH) + 1
                val y = cal.get(Calendar.YEAR)
                (1..cal.get(Calendar.DAY_OF_MONTH)).map { "$it-$m-$y" }
            }
            "custom" -> dateRangeDMYList(customStart, customEnd)
            else -> listOf(todayDMY())
        }
    }

    fun reload() {
        controller.loadSalesHistoryFiltered(
            dateList = buildDateList(),
            paymentFilter = paymentFilter,
            saleTypeFilter = saleTypeFilter,
            sellerFilter = sellerFilter,
            search = search,
            deviceFilter = deviceFilter,
            sellerScope = sellerScope,
        )
    }

    LaunchedEffect(datePreset, customStart, customEnd, paymentFilter, saleTypeFilter, sellerFilter, deviceFilter, sellerScope) {
        if (activeTab == "sales") reload()
    }

    LaunchedEffect(search) {
        delay(350)
        if (activeTab == "sales") reload()
    }

    LaunchedEffect(datePreset, deviceFilter, sellerScope) {
        knownSellers = emptySet()
    }

    LaunchedEffect(history) {
        val discovered = history.mapNotNull { it.seller.trim().takeIf { s -> s.isNotBlank() } }
        if (discovered.isNotEmpty()) {
            knownSellers = knownSellers + discovered
        }
    }

    fun pickDate(currentDMY: String, onPicked: (String) -> Unit) {
        val cal = Calendar.getInstance(getActiveStoreTimeZone())
        parseDateDMYToMillis(currentDMY)?.let { cal.timeInMillis = it }
        DatePickerDialog(
            context,
            { _, y, m, d -> onPicked("$d-${m + 1}-$y") },
            cal.get(Calendar.YEAR),
            cal.get(Calendar.MONTH),
            cal.get(Calendar.DAY_OF_MONTH),
        ).show()
    }

    val distinctSellers = remember(knownSellers, history) {
        (knownSellers + history.mapNotNull { it.seller.trim().takeIf { s -> s.isNotBlank() } }).sorted()
    }

    val groupedReceipts = remember(history) {
        history.groupBy { it.sharedId }.entries.toList()
    }
    val filteredTotal = remember(history) {
        roundCurrency(history.sumOf { it.productTotal })
    }

    Column(modifier = Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(Color.White)
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(
                        selected = activeTab == "sales",
                        onClick = { activeTab = "sales" },
                        label = { Text("Receipts (${groupedReceipts.size})") },
                    )
                    FilterChip(
                        selected = activeTab == "offline",
                        onClick = { activeTab = "offline" },
                        label = { Text("Offline Queue (${pendingSales.size})") },
                    )
                }
                if (activeTab == "sales" && history.isNotEmpty()) {
                    IconButton(onClick = {
                        val ok = ShareExportHelper.exportSalesCsv(context, history, datePreset)
                        if (!ok) controller.showToast("Could not export CSV")
                    }) {
                        Icon(Icons.Default.Download, contentDescription = "Export CSV", tint = GpowerEmerald)
                    }
                }
            }

            if (activeTab == "sales") {
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    listOf(
                        "today" to "Today",
                        "yesterday" to "Yesterday",
                        "7d" to "7 Days",
                        "30d" to "30 Days",
                        "month" to "This Month",
                        "custom" to "Custom",
                    ).forEach { (key, label) ->
                        FilterChip(
                            selected = datePreset == key,
                            onClick = { datePreset = key },
                            label = { Text(label, fontSize = 11.sp) },
                        )
                    }
                }

                if (datePreset == "custom") {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        OutlinedButton(
                            onClick = { pickDate(customStart) { customStart = it } },
                            modifier = Modifier.weight(1f),
                        ) {
                            Icon(Icons.Default.CalendarMonth, contentDescription = null, modifier = Modifier.size(14.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("From: $customStart", fontSize = 11.sp)
                        }
                        OutlinedButton(
                            onClick = { pickDate(customEnd) { customEnd = it } },
                            modifier = Modifier.weight(1f),
                        ) {
                            Icon(Icons.Default.CalendarMonth, contentDescription = null, modifier = Modifier.size(14.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("To: $customEnd", fontSize = 11.sp)
                        }
                    }
                }

                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    FilterChip(
                        selected = deviceFilter.isNotEmpty(),
                        onClick = { showDevicePicker = true },
                        leadingIcon = { Icon(Icons.Default.Devices, contentDescription = null, modifier = Modifier.size(14.dp)) },
                        label = { Text(activeDeviceChipLabel, fontSize = 11.sp) },
                    )
                    FilterChip(
                        selected = canViewOthers && sellerScope != "mine",
                        enabled = canViewOthers,
                        onClick = { sellerScope = "" },
                        label = { Text("All Sellers", fontSize = 11.sp) },
                    )
                    FilterChip(
                        selected = !canViewOthers || sellerScope == "mine",
                        onClick = {
                            sellerScope = "mine"
                            sellerFilter = "all"
                        },
                        label = { Text("My Sales", fontSize = 11.sp) },
                    )
                }

                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    listOf("all" to "All Pay", "cash" to "Cash", "transfer" to "Transfer", "card" to "Card", "credit" to "Credit").forEach { (k, label) ->
                        FilterChip(
                            selected = paymentFilter == k,
                            onClick = { paymentFilter = k },
                            label = { Text(label, fontSize = 11.sp) },
                        )
                    }
                    listOf("all" to "All Types", "Cartons" to "Cartons", "Kilos" to "Kilos").forEach { (k, label) ->
                        FilterChip(
                            selected = saleTypeFilter == k,
                            onClick = { saleTypeFilter = k },
                            label = { Text(label, fontSize = 11.sp) },
                        )
                    }
                    FilterChip(
                        selected = !sellerLockedToSelf && sellerFilter != "all",
                        enabled = !sellerLockedToSelf,
                        onClick = { showSellerPicker = true },
                        leadingIcon = { Icon(Icons.Default.Person, contentDescription = null, modifier = Modifier.size(14.dp)) },
                        label = {
                            Text(
                                when {
                                    sellerLockedToSelf -> "Seller: Mine"
                                    sellerFilter == "all" -> "Seller: All"
                                    else -> sellerFilter.substringBefore("@")
                                },
                                fontSize = 11.sp,
                            )
                        },
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OutlinedTextField(
                        value = search,
                        onValueChange = { search = it },
                        placeholder = { Text("Search receipt #, item, customer...") },
                        leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                        keyboardActions = KeyboardActions(onSearch = { reload() }),
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp),
                    )
                    IconButton(onClick = { reload() }) {
                        Icon(Icons.Default.Refresh, contentDescription = "Refresh")
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = if (datePreset == "custom") "$customStart – $customEnd" else "Filter: ${datePreset.uppercase()}",
                            fontSize = 12.sp,
                            color = Color(0xFF64748B),
                            fontWeight = FontWeight.SemiBold,
                        )
                        if (salesScopeLabel.isNotBlank()) {
                            Text(
                                text = "Showing: $salesScopeLabel",
                                fontSize = 11.sp,
                                color = Color(0xFF4338CA),
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                    Text(
                        text = "Total: ${formatNaira(filteredTotal)}",
                        fontWeight = FontWeight.ExtraBold,
                        fontSize = 16.sp,
                        color = GpowerEmerald,
                    )
                }
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = if (syncStatus.isSyncing) "Syncing now..." else syncStatus.lastMessage.ifBlank { "Auto-syncs when online" },
                            fontSize = 12.sp,
                            color = Color(0xFF64748B),
                            modifier = Modifier.weight(1f),
                        )
                        Button(
                            onClick = { controller.syncManager.triggerSyncNow() },
                            enabled = !syncStatus.isSyncing && pendingSales.isNotEmpty(),
                        ) {
                            Icon(Icons.Default.CloudUpload, contentDescription = null)
                            Spacer(Modifier.width(6.dp))
                            Text("Sync Now")
                        }
                    }
                    if (syncStatus.failedCount > 0) {
                        OutlinedButton(
                            onClick = { controller.retryFailedOfflineSales() },
                            enabled = !syncStatus.isSyncing,
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Icon(Icons.Default.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Retry ${syncStatus.failedCount} Failed Sale(s)", color = GpowerAmber, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
        }

        if (activeTab == "sales") {
            if (groupedReceipts.isEmpty()) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(32.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text("No sales recorded for these filters", color = Color(0xFF64748B), fontSize = 14.sp)
                }
            } else {
                LazyColumn(
                    modifier = Modifier.weight(1f),
                    contentPadding = PaddingValues(12.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    items(groupedReceipts, key = { it.key }) { (sharedId, rows) ->
                        val first = rows.first()
                        val receiptTotal = roundCurrency(rows.sumOf { it.productTotal })
                        val methods = rows.map { it.paymentMethod.uppercase() }.distinct().joinToString(" + ")
                        val isOfflineRow = sharedId.startsWith("offline:")

                        Card(
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(14.dp),
                            colors = CardDefaults.cardColors(containerColor = Color.White),
                        ) {
                            Column(
                                modifier = Modifier.padding(14.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = if (first.saleNo > 0) "Receipt #${first.saleNo}" else "Offline Pending Sale",
                                            fontWeight = FontWeight.Bold,
                                            fontSize = 15.sp,
                                            color = if (isOfflineRow) GpowerAmber else GpowerNavy,
                                        )
                                        Text(
                                            text = "${first.saleDate} ${first.saleTime} • $methods",
                                            fontSize = 11.sp,
                                            color = Color(0xFF64748B),
                                        )
                                        if (first.seller.isNotBlank()) {
                                            Text("Cashier: ${first.seller}", fontSize = 11.sp, color = Color(0xFF94A3B8))
                                        }
                                        if (first.deviceName.isNotBlank()) {
                                            Text("Device: ${first.deviceName}", fontSize = 11.sp, color = Color(0xFF6366F1))
                                        }
                                        if (first.customerName.isNotBlank()) {
                                            Text("Customer: ${first.customerName}", fontSize = 12.sp, color = GpowerBlue)
                                        }
                                    }
                                    Text(
                                        text = formatNaira(receiptTotal),
                                        fontWeight = FontWeight.ExtraBold,
                                        fontSize = 16.sp,
                                        color = GpowerEmerald,
                                    )
                                }

                                rows.groupBy { "${it.saleType}::${it.productName}" }.values.forEach { grp ->
                                    val rep = grp.first()
                                    val sum = grp.sumOf { it.productTotal }
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                    ) {
                                        Text(
                                            text = "• ${rep.productName} × ${formatQty(rep.productQuantity)} (${rep.saleType})",
                                            fontSize = 12.sp,
                                            color = Color(0xFF334155),
                                            modifier = Modifier.weight(1f),
                                        )
                                        Text(formatNaira(sum), fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                                    }
                                }

                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.End,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    OutlinedButton(
                                        onClick = { previewReceiptRows = rows },
                                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                    ) {
                                        Icon(Icons.Default.Visibility, contentDescription = null, modifier = Modifier.size(15.dp))
                                        Spacer(Modifier.width(4.dp))
                                        Text("Preview", fontSize = 12.sp)
                                    }
                                    if (canReprint) {
                                        Spacer(Modifier.width(6.dp))
                                        OutlinedButton(
                                            enabled = !isPrinting,
                                            onClick = { controller.reprintHistoryReceipt(sharedId) },
                                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                        ) {
                                            Icon(Icons.Default.Print, contentDescription = null, modifier = Modifier.size(15.dp))
                                            Spacer(Modifier.width(4.dp))
                                            Text(if (isPrinting) "Printing..." else "Reprint", fontSize = 12.sp)
                                        }
                                    }
                                    if (canManageReceipts && !isOfflineRow) {
                                        Spacer(Modifier.width(6.dp))
                                        IconButton(
                                            onClick = { deleteConfirmSharedId = sharedId to first.saleNo },
                                            modifier = Modifier.size(34.dp),
                                        ) {
                                            Icon(Icons.Default.Delete, contentDescription = "Delete Receipt", tint = GpowerRed, modifier = Modifier.size(18.dp))
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        } else {
            val activeTz = getActiveStoreTimeZone()
            val fmt = remember(activeTz.id) {
                SimpleDateFormat("MMM d, h:mm a", Locale.US).apply { timeZone = activeTz }
            }
            if (pendingSales.isEmpty()) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(32.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text("No pending offline sales — all synced!", color = Color(0xFF64748B), fontSize = 14.sp)
                }
            } else {
                LazyColumn(
                    modifier = Modifier.weight(1f),
                    contentPadding = PaddingValues(12.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    items(pendingSales, key = { it.clientRequestId }) { ps ->
                        Card(
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(14.dp),
                            colors = CardDefaults.cardColors(containerColor = Color.White),
                        ) {
                            Column(
                                modifier = Modifier.padding(14.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text(
                                        text = formatNaira(ps.totalAmount),
                                        fontWeight = FontWeight.ExtraBold,
                                        fontSize = 16.sp,
                                        color = GpowerNavy,
                                    )
                                    Surface(
                                        shape = RoundedCornerShape(6.dp),
                                        color = if (ps.status == "failed") Color(0xFFFEE2E2) else Color(0xFFFEF3C7),
                                    ) {
                                        Text(
                                            text = ps.status.uppercase(),
                                            fontSize = 10.sp,
                                            fontWeight = FontWeight.Bold,
                                            color = if (ps.status == "failed") GpowerRed else GpowerAmber,
                                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                                        )
                                    }
                                }
                                Text(
                                    text = "${ps.itemCount} item(s) • ${fmt.format(Date(ps.createdAt))} • Attempts: ${ps.attempts}",
                                    fontSize = 12.sp,
                                    color = Color(0xFF64748B),
                                )
                                if (ps.customerName.isNotBlank()) {
                                    Text("Customer: ${ps.customerName}", fontSize = 12.sp)
                                }
                                if (ps.lastError.isNotBlank()) {
                                    Text("Error: ${ps.lastError}", fontSize = 12.sp, color = GpowerRed)
                                }
                                if (session?.isSuperAdmin == true) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.End,
                                    ) {
                                        TextButton(
                                            enabled = !syncStatus.isSyncing,
                                            onClick = { discardPendingConfirmId = ps.clientRequestId },
                                        ) {
                                            Icon(Icons.Default.Delete, contentDescription = null, tint = GpowerRed, modifier = Modifier.size(16.dp))
                                            Spacer(Modifier.width(4.dp))
                                            Text("Discard", color = GpowerRed, fontSize = 12.sp)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // ---- Visual Receipt Preview & Share Dialog ----
    if (previewReceiptRows != null) {
        val rows = previewReceiptRows!!
        val sharedId = rows.firstOrNull()?.sharedId.orEmpty()
        val receiptText = remember(rows, storeSettings) {
            ShareExportHelper.buildReceiptPlainText(rows, storeSettings)
        }
        AlertDialog(
            onDismissRequest = { previewReceiptRows = null },
            title = { Text("Receipt Preview", fontWeight = FontWeight.Bold) },
            text = {
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = Color(0xFFF8FAFC),
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 380.dp),
                ) {
                    Text(
                        text = receiptText,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 12.sp,
                        color = GpowerNavy,
                        modifier = Modifier
                            .verticalScroll(rememberScrollState())
                            .padding(12.dp),
                    )
                }
            },
            confirmButton = {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    OutlinedButton(onClick = {
                        ShareExportHelper.sharePlainText(context, "Gpower Receipt", receiptText)
                    }) {
                        Icon(Icons.Default.Share, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Share")
                    }
                    if (canReprint) {
                        Button(
                            enabled = !isPrinting,
                            onClick = { controller.reprintHistoryReceipt(sharedId) },
                        ) {
                            Icon(Icons.Default.Print, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(4.dp))
                            Text(if (isPrinting) "Printing..." else "Reprint")
                        }
                    }
                }
            },
            dismissButton = {
                TextButton(onClick = { previewReceiptRows = null }) { Text("Close") }
            },
        )
    }

    // ---- Device Picker Dialog ----
    if (showDevicePicker) {
        AlertDialog(
            onDismissRequest = { showDevicePicker = false },
            title = { Text("Filter by Device", fontWeight = FontWeight.Bold) },
            text = {
                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 260.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    if (canViewAllDevices) {
                        item {
                            Surface(
                                shape = RoundedCornerShape(8.dp),
                                color = if (deviceFilter == "" || deviceFilter == "all") Color(0xFFDBEAFE) else Color(0xFFF8FAFC),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        deviceFilter = ""
                                        showDevicePicker = false
                                    },
                            ) {
                                Text("All Devices", fontWeight = FontWeight.Bold, color = GpowerBlue, modifier = Modifier.padding(10.dp))
                            }
                        }
                        item {
                            Surface(
                                shape = RoundedCornerShape(8.dp),
                                color = if (deviceFilter == "current") Color(0xFFDBEAFE) else Color(0xFFF8FAFC),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        deviceFilter = "current"
                                        showDevicePicker = false
                                    },
                            ) {
                                Text("This Device Only ($currentDeviceName)", fontSize = 13.sp, color = GpowerNavy, modifier = Modifier.padding(10.dp))
                            }
                        }
                    } else {
                        item {
                            Surface(
                                shape = RoundedCornerShape(8.dp),
                                color = if (deviceFilter == "" || deviceFilter == "current") Color(0xFFDBEAFE) else Color(0xFFF8FAFC),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        deviceFilter = ""
                                        showDevicePicker = false
                                    },
                            ) {
                                Text("This Device ($currentDeviceName)", fontWeight = FontWeight.Bold, color = GpowerBlue, modifier = Modifier.padding(10.dp))
                            }
                        }
                        if (devices.size > 1) {
                            item {
                                Surface(
                                    shape = RoundedCornerShape(8.dp),
                                    color = if (deviceFilter == "all") Color(0xFFDBEAFE) else Color(0xFFF8FAFC),
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable {
                                            deviceFilter = "all"
                                            showDevicePicker = false
                                        },
                                ) {
                                    Text("All My Permitted Devices (${devices.size})", fontSize = 13.sp, color = GpowerNavy, modifier = Modifier.padding(10.dp))
                                }
                            }
                        }
                    }
                    items(devices, key = { it.deviceId }) { d ->
                        Surface(
                            shape = RoundedCornerShape(8.dp),
                            color = if (deviceFilter == d.deviceId) Color(0xFFDBEAFE) else Color(0xFFF8FAFC),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    deviceFilter = d.deviceId
                                    showDevicePicker = false
                                },
                        ) {
                            Column(modifier = Modifier.padding(10.dp)) {
                                Text(
                                    text = d.name + if (d.isCurrent) " (This Device)" else "",
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = GpowerNavy,
                                )
                                Text(
                                    text = "${d.type.uppercase()} • ${d.lastSellerEmail.ifBlank { d.deviceId }}",
                                    fontSize = 11.sp,
                                    color = Color(0xFF64748B),
                                )
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showDevicePicker = false }) { Text("Close") }
            },
        )
    }

    // ---- Seller Picker Dialog ----
    if (showSellerPicker) {
        AlertDialog(
            onDismissRequest = { showSellerPicker = false },
            title = { Text("Filter by Cashier / Seller", fontWeight = FontWeight.Bold) },
            text = {
                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 260.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    item {
                        Surface(
                            shape = RoundedCornerShape(8.dp),
                            color = Color(0xFFEFF6FF),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    sellerFilter = "all"
                                    showSellerPicker = false
                                },
                        ) {
                            Text("All Staff", fontWeight = FontWeight.Bold, color = GpowerBlue, modifier = Modifier.padding(10.dp))
                        }
                    }
                    items(distinctSellers) { s ->
                        Surface(
                            shape = RoundedCornerShape(8.dp),
                            color = Color(0xFFF8FAFC),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    sellerFilter = s
                                    showSellerPicker = false
                                },
                        ) {
                            Text(s, fontSize = 13.sp, color = GpowerNavy, modifier = Modifier.padding(10.dp))
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showSellerPicker = false }) { Text("Close") }
            },
        )
    }

    // ---- Safe Receipt Delete & Stock Reversal Confirmation Dialog ----
    if (deleteConfirmSharedId != null) {
        val (sid, saleNo) = deleteConfirmSharedId!!
        AlertDialog(
            onDismissRequest = { deleteConfirmSharedId = null },
            title = {
                Text(
                    text = "Delete Receipt ${if (saleNo > 0) "#$saleNo" else ""}?",
                    fontWeight = FontWeight.Bold,
                    color = GpowerRed,
                )
            },
            text = {
                Text(
                    text = "This will safely delete the receipt, restore all Carton quantities back to Stock, reverse Customer purchase totals, and remove any unpaid Credit record. Receipts with paid Credits are automatically protected.",
                    fontSize = 13.sp,
                )
            },
            confirmButton = {
                Button(
                    enabled = !busy,
                    colors = ButtonDefaults.buttonColors(containerColor = GpowerRed),
                    onClick = {
                        controller.deleteAndReverseReceipt(sid)
                        deleteConfirmSharedId = null
                    },
                ) {
                    Text(if (busy) "Deleting..." else "Delete & Reverse")
                }
            },
            dismissButton = {
                TextButton(enabled = !busy, onClick = { deleteConfirmSharedId = null }) { Text("Cancel") }
            },
        )
    }

    // ---- Super Admin Discard Queued Offline Sale Confirmation ----
    if (discardPendingConfirmId != null) {
        val reqId = discardPendingConfirmId!!
        AlertDialog(
            onDismissRequest = { discardPendingConfirmId = null },
            title = { Text("Discard Offline Sale?", fontWeight = FontWeight.Bold, color = GpowerRed) },
            text = {
                Text(
                    "This permanently removes the queued sale from this device without syncing it to the server. Only discard if you have already resolved or re-entered it manually.",
                    fontSize = 13.sp,
                )
            },
            confirmButton = {
                Button(
                    colors = ButtonDefaults.buttonColors(containerColor = GpowerRed),
                    onClick = {
                        controller.discardPendingOfflineSale(reqId)
                        discardPendingConfirmId = null
                    },
                ) {
                    Text("Discard")
                }
            },
            dismissButton = {
                TextButton(onClick = { discardPendingConfirmId = null }) { Text("Cancel") }
            },
        )
    }
}
