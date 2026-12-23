package com.gpower.pos.ui.screens

import android.app.DatePickerDialog
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.BarChart
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Devices
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.FilterList
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.RestartAlt
import androidx.compose.material.icons.filled.ShowChart
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gpower.pos.data.model.TrendPointStat
import com.gpower.pos.data.model.dateOffsetDMY
import com.gpower.pos.data.model.formatNaira
import com.gpower.pos.data.model.formatQty
import com.gpower.pos.data.model.getActiveStoreTimeZone
import com.gpower.pos.data.model.parseDateDMYToMillis
import com.gpower.pos.data.model.todayDMY
import com.gpower.pos.ui.PosController
import com.gpower.pos.ui.theme.GpowerAmber
import com.gpower.pos.ui.theme.GpowerBlue
import com.gpower.pos.ui.theme.GpowerEmerald
import com.gpower.pos.ui.theme.GpowerNavy
import com.gpower.pos.ui.theme.GpowerRed
import com.gpower.pos.util.ShareExportHelper
import java.util.Calendar
import java.util.Locale

@Composable
fun AnalyticsScreen(controller: PosController) {
    val context = LocalContext.current
    val summary by controller.analyticsSummary.collectAsState()
    val catalog by controller.catalog.collectAsState()
    val customers by controller.customers.collectAsState()
    val session by controller.session.collectAsState()
    val effectiveRestrictions by controller.effectiveCatalogRestrictions.collectAsState()
    val devices by controller.devices.collectAsState()
    val currentDeviceName by controller.currentDeviceName.collectAsState()
    val busy by controller.busy.collectAsState()

    var period by remember { mutableStateOf("today") }
    var customStartDMY by remember { mutableStateOf(dateOffsetDMY(6)) }
    var customEndDMY by remember { mutableStateOf(todayDMY()) }
    var paymentFilter by remember { mutableStateOf("all") }
    var saleTypeFilter by remember { mutableStateOf("all") }
    var sellerFilter by remember { mutableStateOf("all") }
    var productFilter by remember { mutableStateOf("all") }
    var customerFilter by remember { mutableStateOf("all") }
    var deviceFilter by remember { mutableStateOf("") } // "" default | "all" | "current" | <deviceId>
    var sellerScope by remember { mutableStateOf("") } // "" all sellers | "mine"
    var chartMode by remember { mutableStateOf("bar") } // bar | line

    // Picker modal state: null | "seller" | "product" | "customer"
    var activePicker by remember { mutableStateOf<String?>(null) }
    var showDevicePicker by remember { mutableStateOf(false) }

    val canViewAllDevices = session?.canViewAllDevices == true
    val canViewOthers = session?.canViewOthersSales != false
    val sellerLockedToSelf = !canViewOthers || sellerScope == "mine"
    val activeDeviceChipLabel = when (deviceFilter) {
        "" -> if (canViewAllDevices) "All Devices" else "This Device"
        "all" -> if (canViewAllDevices) "All Devices" else "All Permitted"
        "current" -> "This Device"
        else -> devices.firstOrNull { it.deviceId == deviceFilter }?.name ?: "Selected Device"
    }

    val visibleSaleTypeFilters = remember(effectiveRestrictions.hiddenSaleTypes) {
        buildList {
            add("all" to "All Types")
            if ("Cartons" !in effectiveRestrictions.hiddenSaleTypes) add("Cartons" to "Cartons")
            if ("Kilos" !in effectiveRestrictions.hiddenSaleTypes) add("Kilos" to "Kilos")
        }
    }

    LaunchedEffect(effectiveRestrictions.hiddenSaleTypes) {
        if (saleTypeFilter != "all" && saleTypeFilter in effectiveRestrictions.hiddenSaleTypes) {
            saleTypeFilter = "all"
        }
    }

    LaunchedEffect(Unit) {
        controller.loadDevices()
    }

    fun reload() {
        controller.loadAnalytics(
            period = period,
            paymentFilter = paymentFilter,
            saleTypeFilter = saleTypeFilter,
            sellerFilter = sellerFilter,
            productFilter = productFilter,
            customerFilter = customerFilter,
            customStartDMY = customStartDMY,
            customEndDMY = customEndDMY,
            deviceFilter = deviceFilter,
            sellerScope = sellerScope,
        )
    }

    LaunchedEffect(period, customStartDMY, customEndDMY, paymentFilter, saleTypeFilter, sellerFilter, productFilter, customerFilter, deviceFilter, sellerScope) {
        reload()
    }

    fun pickDate(currentDMY: String, onPicked: (String) -> Unit) {
        val cal = Calendar.getInstance(getActiveStoreTimeZone())
        parseDateDMYToMillis(currentDMY)?.let { cal.timeInMillis = it }
        DatePickerDialog(
            context,
            { _, year, month, dayOfMonth ->
                onPicked("$dayOfMonth-${month + 1}-$year")
            },
            cal.get(Calendar.YEAR),
            cal.get(Calendar.MONTH),
            cal.get(Calendar.DAY_OF_MONTH),
        ).show()
    }

    val hasExtraFilters = paymentFilter != "all" || saleTypeFilter != "all" ||
        sellerFilter != "all" || productFilter != "all" || customerFilter != "all" ||
        deviceFilter.isNotEmpty() || sellerScope.isNotEmpty()

    val revDeltaPct: Double? = remember(summary.revenue, summary.previousRevenue) {
        val prev = summary.previousRevenue
        if (prev == null || prev <= 0.0) null else ((summary.revenue - prev) / prev) * 100.0
    }
    val receiptDeltaPct: Double? = remember(summary.receiptCount, summary.previousReceiptCount) {
        val prev = summary.previousReceiptCount
        if (prev == null || prev <= 0) null else ((summary.receiptCount - prev).toDouble() / prev.toDouble()) * 100.0
    }

    Column(modifier = Modifier.fillMaxSize()) {
        // Filter Header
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
                Text("Business Analytics", fontWeight = FontWeight.ExtraBold, fontSize = 17.sp, color = GpowerNavy)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (hasExtraFilters) {
                        IconButton(onClick = {
                            paymentFilter = "all"
                            saleTypeFilter = "all"
                            sellerFilter = "all"
                            productFilter = "all"
                            customerFilter = "all"
                            deviceFilter = ""
                            sellerScope = ""
                        }) {
                            Icon(Icons.Default.RestartAlt, contentDescription = "Reset Filters", tint = GpowerRed)
                        }
                    }
                    IconButton(onClick = {
                        val ok = ShareExportHelper.exportAnalyticsCsv(context, summary)
                        if (!ok) controller.showToast("Could not export analytics CSV")
                    }) {
                        Icon(Icons.Default.Download, contentDescription = "Export CSV", tint = GpowerEmerald)
                    }
                    IconButton(onClick = { reload() }) {
                        Icon(Icons.Default.Refresh, contentDescription = "Refresh")
                    }
                }
            }

            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                listOf(
                    "today" to "Today",
                    "yesterday" to "Yesterday",
                    "7d" to "7d",
                    "30d" to "30d",
                    "90d" to "90d",
                    "month" to "This Month",
                    "last_month" to "Last Month",
                    "year" to "This Year",
                    "all" to "All Time",
                    "custom" to "Custom",
                ).forEach { (key, label) ->
                    FilterChip(
                        selected = period == key,
                        onClick = { period = key },
                        label = { Text(label, fontSize = 11.sp) },
                    )
                }
            }

            if (period == "custom") {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OutlinedButton(
                        onClick = { pickDate(customStartDMY) { customStartDMY = it } },
                        modifier = Modifier.weight(1f),
                    ) {
                        Icon(Icons.Default.CalendarMonth, contentDescription = null, modifier = Modifier.size(15.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("From: $customStartDMY", fontSize = 11.sp)
                    }
                    OutlinedButton(
                        onClick = { pickDate(customEndDMY) { customEndDMY = it } },
                        modifier = Modifier.weight(1f),
                    ) {
                        Icon(Icons.Default.CalendarMonth, contentDescription = null, modifier = Modifier.size(15.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("To: $customEndDMY", fontSize = 11.sp)
                    }
                }
            }

            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                listOf("all" to "All Pay", "cash" to "Cash", "transfer" to "Transfer", "card" to "Card", "credit" to "Credit").forEach { (k, lbl) ->
                    FilterChip(
                        selected = paymentFilter == k,
                        onClick = { paymentFilter = k },
                        label = { Text(lbl, fontSize = 11.sp) },
                    )
                }
                visibleSaleTypeFilters.forEach { (k, lbl) ->
                    FilterChip(
                        selected = saleTypeFilter == k,
                        onClick = { saleTypeFilter = k },
                        label = { Text(lbl, fontSize = 11.sp) },
                    )
                }
            }

            // Device & Seller Scope Chips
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

            // Granular Entity Filters: Seller / Product / Customer
            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                FilterChip(
                    selected = !sellerLockedToSelf && sellerFilter != "all",
                    enabled = !sellerLockedToSelf,
                    onClick = { activePicker = "seller" },
                    leadingIcon = { Icon(Icons.Default.FilterList, contentDescription = null, modifier = Modifier.size(14.dp)) },
                    label = {
                        Text(
                            when {
                                sellerLockedToSelf -> "Seller: Mine"
                                sellerFilter == "all" -> "Seller: All"
                                else -> "Seller: ${sellerFilter.substringBefore("@")}"
                            },
                            fontSize = 11.sp,
                        )
                    },
                )
                FilterChip(
                    selected = productFilter != "all",
                    onClick = { activePicker = "product" },
                    label = {
                        Text(
                            if (productFilter == "all") "Product: All" else "Item: ${productFilter.take(14)}",
                            fontSize = 11.sp,
                        )
                    },
                )
                FilterChip(
                    selected = customerFilter != "all",
                    onClick = { activePicker = "customer" },
                    label = {
                        Text(
                            if (customerFilter == "all") "Customer: All" else "Cust: ${customerFilter.take(14)}",
                            fontSize = 11.sp,
                        )
                    },
                )
            }

            if (busy) {
                LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
            }
        }

        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                text = buildString {
                    append("Showing: ")
                    append(summary.periodLabel)
                    if (summary.scopeLabel.isNotBlank()) {
                        append(" • ")
                        append(summary.scopeLabel)
                    }
                },
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = Color(0xFF4338CA),
            )

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                val receiptSub = if (receiptDeltaPct != null) {
                    val sign = if (receiptDeltaPct >= 0.0) "+" else ""
                    "${summary.receiptCount} receipts ($sign${String.format(Locale.US, "%.0f", receiptDeltaPct)}%)"
                } else {
                    "${summary.receiptCount} receipts"
                }
                MetricBox(
                    title = "Revenue",
                    value = formatNaira(summary.revenue),
                    sub = receiptSub,
                    accent = GpowerEmerald,
                    deltaPct = revDeltaPct,
                    modifier = Modifier.weight(1f),
                )
                MetricBox(
                    title = "Expenses",
                    value = formatNaira(summary.expenses),
                    sub = "Discounts: ${formatNaira(summary.totalDiscount)}",
                    accent = GpowerRed,
                    deltaPct = null,
                    modifier = Modifier.weight(1f),
                )
            }
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                MetricBox(
                    title = "Net Profit",
                    value = formatNaira(summary.netProfit),
                    sub = "Avg: ${formatNaira(summary.avgOrderValue)}",
                    accent = GpowerBlue,
                    deltaPct = null,
                    modifier = Modifier.weight(1f),
                )
                MetricBox(
                    title = "Open Credit",
                    value = formatNaira(summary.creditOwed),
                    sub = "All unpaid balances",
                    accent = GpowerAmber,
                    deltaPct = null,
                    modifier = Modifier.weight(1f),
                )
            }

            // Sales Trend Bar / Line Chart
            if (summary.trend.size >= 2) {
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(16.dp),
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text("Sales Trend", fontWeight = FontWeight.Bold, fontSize = 14.sp, color = GpowerNavy)
                            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                FilterChip(
                                    selected = chartMode == "bar",
                                    onClick = { chartMode = "bar" },
                                    leadingIcon = { Icon(Icons.Default.BarChart, contentDescription = null, modifier = Modifier.size(14.dp)) },
                                    label = { Text("Bar", fontSize = 11.sp) },
                                )
                                FilterChip(
                                    selected = chartMode == "line",
                                    onClick = { chartMode = "line" },
                                    leadingIcon = { Icon(Icons.Default.ShowChart, contentDescription = null, modifier = Modifier.size(14.dp)) },
                                    label = { Text("Line", fontSize = 11.sp) },
                                )
                            }
                        }
                        SalesTrendChart(points = summary.trend, mode = chartMode)
                    }
                }
            }

            // Payment Breakdown Visual Bars
            Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = Color.White),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Payment Method Breakdown", fontWeight = FontWeight.Bold, fontSize = 14.sp, color = GpowerNavy)
                    HorizontalDivider()
                    if (summary.paymentBreakdown.isEmpty()) {
                        Text("No sales in this period.", fontSize = 12.sp, color = Color.Gray)
                    } else {
                        val maxVal = summary.paymentBreakdown.values.maxOrNull()?.coerceAtLeast(1.0) ?: 1.0
                        summary.paymentBreakdown.entries.sortedByDescending { it.value }.forEach { (method, amt) ->
                            val frac = (amt / maxVal).toFloat().coerceIn(0.05f, 1f)
                            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text(method.uppercase(), fontSize = 12.sp, fontWeight = FontWeight.Bold, color = GpowerNavy)
                                    Text(formatNaira(amt), fontSize = 12.sp, fontWeight = FontWeight.Bold, color = GpowerEmerald)
                                }
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(8.dp)
                                        .clip(RoundedCornerShape(4.dp))
                                        .background(Color(0xFFE2E8F0))
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .fillMaxWidth(frac)
                                            .height(8.dp)
                                            .clip(RoundedCornerShape(4.dp))
                                            .background(
                                                when (method) {
                                                    "cash" -> GpowerEmerald
                                                    "transfer" -> GpowerBlue
                                                    "card" -> Color(0xFF7C3AED)
                                                    else -> GpowerAmber
                                                }
                                            )
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // Top Products
            Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = Color.White),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Top Selling Products", fontWeight = FontWeight.Bold, fontSize = 14.sp, color = GpowerNavy)
                    HorizontalDivider()
                    if (summary.topProducts.isEmpty()) {
                        Text("No product data yet.", fontSize = 12.sp, color = Color.Gray)
                    } else {
                        summary.topProducts.forEachIndexed { idx, prod ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text("${idx + 1}. ${prod.name}", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = GpowerNavy)
                                    Text("${formatQty(prod.quantity)} ${prod.saleType}", fontSize = 11.sp, color = Color(0xFF64748B))
                                }
                                Text(formatNaira(prod.revenue), fontSize = 13.sp, fontWeight = FontWeight.Bold, color = GpowerEmerald)
                            }
                        }
                    }
                }
            }

            // Top Customers
            Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = Color.White),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Top Customers", fontWeight = FontWeight.Bold, fontSize = 14.sp, color = GpowerNavy)
                    HorizontalDivider()
                    if (summary.topCustomers.isEmpty()) {
                        Text("No named customer sales in this period.", fontSize = 12.sp, color = Color.Gray)
                    } else {
                        summary.topCustomers.forEachIndexed { idx, c ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text("${idx + 1}. ${c.customerName}", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = GpowerNavy)
                                    Text("${c.receiptCount} receipt(s)", fontSize = 11.sp, color = Color(0xFF64748B))
                                }
                                Text(formatNaira(c.revenue), fontSize = 13.sp, fontWeight = FontWeight.Bold, color = Color(0xFF7C3AED))
                            }
                        }
                    }
                }
            }

            // Seller Performance
            Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = Color.White),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Sales By Staff", fontWeight = FontWeight.Bold, fontSize = 14.sp, color = GpowerNavy)
                    HorizontalDivider()
                    if (summary.sellerLeaderboard.isEmpty()) {
                        Text("No staff sales recorded.", fontSize = 12.sp, color = Color.Gray)
                    } else {
                        summary.sellerLeaderboard.forEach { s ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(s.seller, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = GpowerNavy)
                                    Text("${s.receiptCount} receipt(s)", fontSize = 11.sp, color = Color(0xFF64748B))
                                }
                                Text(formatNaira(s.revenue), fontSize = 13.sp, fontWeight = FontWeight.Bold, color = GpowerBlue)
                            }
                        }
                    }
                }
            }

            Spacer(Modifier.height(8.dp))
        }
    }

    // ---- Device Picker Dialog ----
    if (showDevicePicker) {
        AlertDialog(
            onDismissRequest = { showDevicePicker = false },
            title = { Text("Filter Analytics by Device", fontWeight = FontWeight.Bold) },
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

    // ---- Searchable Entity Filter Dialog (Seller / Product / Customer) ----
    if (activePicker != null) {
        val kind = activePicker!!
        var pickerQuery by remember(kind) { mutableStateOf("") }
        val options: List<String> = remember(kind, summary.availableSellers, catalog, effectiveRestrictions, customers) {
            when (kind) {
                "seller" -> summary.availableSellers
                "product" -> catalog
                    .filterNot { effectiveRestrictions.isHidden(it) }
                    .map { it.name }
                    .distinct()
                    .sorted()
                else -> customers.map { it.name }.distinct().sorted()
            }
        }
        val filteredOptions = remember(options, pickerQuery) {
            val q = pickerQuery.trim().lowercase(Locale.US)
            if (q.isEmpty()) options else options.filter { it.lowercase(Locale.US).contains(q) }
        }
        val title = when (kind) {
            "seller" -> "Filter by Seller"
            "product" -> "Filter by Product"
            else -> "Filter by Customer"
        }

        AlertDialog(
            onDismissRequest = { activePicker = null },
            title = { Text(title, fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = pickerQuery,
                        onValueChange = { pickerQuery = it },
                        placeholder = { Text("Search...") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    LazyColumn(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 280.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        item {
                            Surface(
                                shape = RoundedCornerShape(8.dp),
                                color = Color(0xFFEFF6FF),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        when (kind) {
                                            "seller" -> sellerFilter = "all"
                                            "product" -> productFilter = "all"
                                            else -> customerFilter = "all"
                                        }
                                        activePicker = null
                                    },
                            ) {
                                Text(
                                    text = "All (Clear Filter)",
                                    fontWeight = FontWeight.Bold,
                                    color = GpowerBlue,
                                    fontSize = 13.sp,
                                    modifier = Modifier.padding(10.dp),
                                )
                            }
                        }
                        items(filteredOptions) { opt ->
                            Surface(
                                shape = RoundedCornerShape(8.dp),
                                color = Color(0xFFF8FAFC),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        when (kind) {
                                            "seller" -> sellerFilter = opt
                                            "product" -> productFilter = opt
                                            else -> customerFilter = opt
                                        }
                                        activePicker = null
                                    },
                            ) {
                                Text(
                                    text = opt,
                                    fontSize = 13.sp,
                                    color = GpowerNavy,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.padding(10.dp),
                                )
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { activePicker = null }) { Text("Close") }
            },
        )
    }
}

@Composable
private fun SalesTrendChart(points: List<TrendPointStat>, mode: String) {
    val maxVal = points.maxOfOrNull { it.revenue }?.coerceAtLeast(1.0) ?: 1.0
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            text = "Peak: ${formatNaira(maxVal)}",
            fontSize = 11.sp,
            color = Color(0xFF64748B),
        )
        Canvas(
            modifier = Modifier
                .fillMaxWidth()
                .height(140.dp)
                .background(Color(0xFFF8FAFC), RoundedCornerShape(10.dp))
                .padding(horizontal = 8.dp, vertical = 12.dp),
        ) {
            val w = size.width
            val h = size.height
            val n = points.size
            if (n == 0) return@Canvas

            // Subtle horizontal guide lines
            for (i in 0..2) {
                val y = h * (i / 2f)
                drawLine(Color(0xFFE2E8F0), Offset(0f, y), Offset(w, y), strokeWidth = 1f)
            }

            if (mode == "bar") {
                val slotW = w / n.toFloat()
                val barW = (slotW * 0.62f).coerceIn(4f, 36f)
                points.forEachIndexed { idx, pt ->
                    val frac = (pt.revenue / maxVal).toFloat().coerceIn(0.02f, 1f)
                    val barH = h * frac
                    val left = idx * slotW + (slotW - barW) / 2f
                    drawRoundRect(
                        color = GpowerBlue,
                        topLeft = Offset(left, h - barH),
                        size = Size(barW, barH),
                        cornerRadius = CornerRadius(6f, 6f),
                    )
                }
            } else {
                val stepX = if (n > 1) w / (n - 1).toFloat() else w / 2f
                val path = Path()
                points.forEachIndexed { idx, pt ->
                    val x = idx * stepX
                    val y = h - (h * (pt.revenue / maxVal).toFloat().coerceIn(0f, 1f))
                    if (idx == 0) path.moveTo(x, y) else path.lineTo(x, y)
                }
                drawPath(path, color = GpowerEmerald, style = Stroke(width = 5f, cap = StrokeCap.Round))
                points.forEachIndexed { idx, pt ->
                    val x = idx * stepX
                    val y = h - (h * (pt.revenue / maxVal).toFloat().coerceIn(0f, 1f))
                    drawCircle(color = GpowerBlue, radius = 6f, center = Offset(x, y))
                }
            }
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(points.first().label, fontSize = 10.sp, color = Color(0xFF64748B))
            if (points.size >= 3) {
                Text(points[points.size / 2].label, fontSize = 10.sp, color = Color(0xFF64748B))
            }
            Text(points.last().label, fontSize = 10.sp, color = Color(0xFF64748B))
        }
    }
}

@Composable
private fun MetricBox(
    title: String,
    value: String,
    sub: String,
    accent: Color,
    deltaPct: Double?,
    deltaLabel: String = "vs prev",
    modifier: Modifier = Modifier,
) {
    Card(
        modifier = modifier,
        shape = RoundedCornerShape(14.dp),
        colors = CardDefaults.cardColors(containerColor = Color.White),
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    title,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Color(0xFF64748B),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                if (deltaPct != null) {
                    val isUp = deltaPct >= 0.0
                    val pctText = String.format(Locale.US, "%s%.1f%%", if (isUp) "+" else "", deltaPct)
                    Surface(
                        shape = RoundedCornerShape(6.dp),
                        color = if (isUp) Color(0xFFDCFCE7) else Color(0xFFFEE2E2),
                    ) {
                        Text(
                            text = pctText,
                            fontSize = 9.sp,
                            fontWeight = FontWeight.Bold,
                            color = if (isUp) GpowerEmerald else GpowerRed,
                            modifier = Modifier.padding(horizontal = 5.dp, vertical = 2.dp),
                        )
                    }
                }
            }
            Text(
                value,
                fontSize = 16.sp,
                fontWeight = FontWeight.ExtraBold,
                color = accent,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = if (deltaPct != null && deltaLabel != "vs prev") "$sub ($deltaLabel)" else sub,
                fontSize = 10.sp,
                color = Color(0xFF94A3B8),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}
