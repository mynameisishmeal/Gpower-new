package com.gpower.pos.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.Image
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
import androidx.compose.material.icons.automirrored.filled.ReceiptLong
import androidx.compose.material.icons.filled.AccountBalanceWallet
import androidx.compose.material.icons.filled.Analytics
import androidx.compose.material.icons.filled.Devices
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.filled.PointOfSale
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.RequestQuote
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gpower.pos.R
import com.gpower.pos.data.model.formatNaira
import com.gpower.pos.data.model.formatQty
import com.gpower.pos.data.model.roundCurrency
import com.gpower.pos.data.model.todayDMY
import com.gpower.pos.ui.PosController
import com.gpower.pos.ui.theme.GpowerAmber
import com.gpower.pos.ui.theme.GpowerBlue
import com.gpower.pos.ui.theme.GpowerEmerald
import com.gpower.pos.ui.theme.GpowerNavy
import com.gpower.pos.ui.theme.GpowerRed

@Composable
fun DashboardScreen(
    controller: PosController,
    onNavigate: (String) -> Unit,
) {
    val stats by controller.dashboardStats.collectAsState()
    val session by controller.session.collectAsState()
    val settings by controller.storeSettings.collectAsState()
    val syncStatus by controller.syncStatus.collectAsState()
    val devices by controller.devices.collectAsState()
    val currentDeviceName by controller.currentDeviceName.collectAsState()
    val selectedDeviceFilter by controller.dashboardDeviceFilter.collectAsState()
    val selectedSellerScope by controller.dashboardSellerScope.collectAsState()

    var showDevicePicker by remember { mutableStateOf(false) }
    var lowStockExpanded by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        controller.loadDevices()
        controller.loadDashboardStats()
    }

    val canViewAllDevices = session?.canViewAllDevices == true
    val canViewOthers = session?.canViewOthersSales != false
    val canViewSales = session?.hasPermission("canViewSales") == true || session?.hasPermission("canManageReceipts") == true
    val canViewFinance = session?.hasPermission("canViewFinance") == true || session?.hasPermission("canManageFinance") == true
    val canViewInventory = session?.hasPermission("canViewInventory") == true || session?.hasPermission("canManageInventory") == true
    val canViewCustomers = session?.hasPermission("canViewCustomers") == true || session?.hasPermission("canManageCustomers") == true
    val activeDeviceChipLabel = when (selectedDeviceFilter) {
        "" -> if (canViewAllDevices) "All Devices" else "This Device"
        "all" -> if (canViewAllDevices) "All Devices" else "All Permitted"
        "current" -> "This Device"
        else -> devices.firstOrNull { it.deviceId == selectedDeviceFilter }?.name ?: "Selected Device"
    }

    val netToday = roundCurrency(stats.todayRevenue - stats.todayExpenses)

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // Branded Header Hero Card (matches Desktop Dashboard)
        Card(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(18.dp),
            elevation = CardDefaults.cardElevation(defaultElevation = 4.dp),
        ) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(
                        Brush.horizontalGradient(
                            colors = listOf(Color(0xFF0F172A), Color(0xFF1E3A8A))
                        )
                    )
                    .padding(16.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                        Surface(
                            modifier = Modifier.size(48.dp),
                            shape = RoundedCornerShape(12.dp),
                            color = Color.White,
                        ) {
                            Image(
                                painter = painterResource(id = R.drawable.gpower_logo),
                                contentDescription = "Gpower Logo",
                                contentScale = ContentScale.Fit,
                                modifier = Modifier.padding(4.dp),
                            )
                        }
                        Spacer(Modifier.width(12.dp))
                        Column {
                            Text(
                                text = settings.storeName.ifBlank { "Gpower CRM" },
                                color = Color.White,
                                fontWeight = FontWeight.ExtraBold,
                                fontSize = 16.sp,
                            )
                            Text(
                                text = "Welcome, ${session?.displayName ?: ""} • ${todayDMY()}",
                                color = Color(0xFFCBD5E1),
                                fontSize = 12.sp,
                            )
                            Text(
                                text = "Terminal: $currentDeviceName",
                                color = Color(0xFF93C5FD),
                                fontSize = 11.sp,
                            )
                        }
                    }
                    IconButton(onClick = { controller.refreshAllData() }) {
                        Icon(Icons.Default.Refresh, contentDescription = "Refresh", tint = Color.White)
                    }
                }
            }
        }

        // Collapsible Low Stock Alerts Container (all low-stock items at top of Dashboard)
        if (canViewInventory && stats.lowStockItems.isNotEmpty()) {
            Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = Color(0xFFFFF7ED)),
            ) {
                Column(modifier = Modifier.fillMaxWidth()) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { lowStockExpanded = !lowStockExpanded }
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(
                            Icons.Default.Warning,
                            contentDescription = null,
                            tint = GpowerRed,
                            modifier = Modifier.size(18.dp),
                        )
                        Spacer(Modifier.width(8.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Low Stock Alerts",
                                fontWeight = FontWeight.Bold,
                                fontSize = 14.sp,
                                color = GpowerRed,
                            )
                            Text(
                                text = "${stats.lowStockItems.size} item(s) below ${settings.lowStockThreshold} cartons",
                                fontSize = 11.sp,
                                color = Color(0xFF9A3412),
                            )
                        }
                        Surface(
                            shape = RoundedCornerShape(999.dp),
                            color = GpowerRed,
                        ) {
                            Text(
                                text = "${stats.lowStockItems.size}",
                                color = Color.White,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                            )
                        }
                        Spacer(Modifier.width(6.dp))
                        Icon(
                            imageVector = if (lowStockExpanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                            contentDescription = if (lowStockExpanded) "Collapse low stock" else "Expand low stock",
                            tint = Color(0xFF9A3412),
                        )
                    }
                    AnimatedVisibility(visible = lowStockExpanded) {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(Color.White)
                                .padding(horizontal = 14.dp, vertical = 10.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            HorizontalDivider()
                            stats.lowStockItems.forEach { item ->
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text(
                                        text = item.name,
                                        fontSize = 13.sp,
                                        color = GpowerNavy,
                                        modifier = Modifier.weight(1f),
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    Spacer(Modifier.width(8.dp))
                                    Text(
                                        text = "${formatQty(item.availableQuantity ?: 0.0)} left",
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = if ((item.availableQuantity ?: 0.0) <= 0.0) GpowerRed else GpowerAmber,
                                    )
                                }
                            }
                            HorizontalDivider()
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.End,
                            ) {
                                TextButton(onClick = { onNavigate("inventory") }) {
                                    Text("Open Inventory →", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                        }
                    }
                }
            }
        }

        // Device & Seller Scope Filter Bar
        Card(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(14.dp),
            colors = CardDefaults.cardColors(containerColor = Color.White),
            elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
        ) {
            Column(
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Sales Scope", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = GpowerNavy)
                    if (stats.scopeLabel.isNotBlank()) {
                        Surface(shape = RoundedCornerShape(8.dp), color = Color(0xFFEEF2FF)) {
                            Text(
                                text = stats.scopeLabel,
                                fontSize = 10.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = Color(0xFF4338CA),
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                            )
                        }
                    }
                }
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    FilterChip(
                        selected = selectedDeviceFilter.isNotEmpty(),
                        onClick = { showDevicePicker = true },
                        leadingIcon = {
                            Icon(Icons.Default.Devices, contentDescription = null, modifier = Modifier.size(14.dp))
                        },
                        label = { Text(activeDeviceChipLabel, fontSize = 11.sp) },
                    )
                    FilterChip(
                        selected = canViewOthers && selectedSellerScope != "mine",
                        enabled = canViewOthers,
                        onClick = { controller.setDashboardScope(selectedDeviceFilter, "") },
                        label = { Text("All Sellers", fontSize = 11.sp) },
                    )
                    FilterChip(
                        selected = !canViewOthers || selectedSellerScope == "mine",
                        onClick = { controller.setDashboardScope(selectedDeviceFilter, "mine") },
                        label = { Text("My Sales", fontSize = 11.sp) },
                    )
                }
            }
        }

        // Today KPI Cards (permission-gated)
        if (canViewSales || canViewFinance) {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                KpiCard(
                    title = "Today's Sales",
                    value = formatNaira(stats.todayRevenue),
                    subtitle = "${stats.todayReceiptCount} receipt(s)",
                    accent = GpowerEmerald,
                    modifier = Modifier.weight(1f),
                    onClick = { if (canViewSales) onNavigate("history") },
                )
                if (canViewFinance) {
                    KpiCard(
                        title = "Today's Net",
                        value = formatNaira(netToday),
                        subtitle = "Expenses: ${formatNaira(stats.todayExpenses)}",
                        accent = GpowerBlue,
                        modifier = Modifier.weight(1f),
                        onClick = { onNavigate("expenses") },
                    )
                }
            }
        }

        if (canViewFinance || canViewInventory) {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (canViewFinance) {
                    KpiCard(
                        title = "Credits Owed",
                        value = formatNaira(stats.totalCreditOwed),
                        subtitle = "${stats.pendingCreditsCount} unpaid account(s)",
                        accent = GpowerAmber,
                        modifier = Modifier.weight(1f),
                        onClick = { onNavigate("credits") },
                    )
                }
                if (canViewInventory) {
                    KpiCard(
                        title = "Carton Stock",
                        value = formatQty(stats.totalCartonUnits),
                        subtitle = "${stats.lowStockItems.size} low • ${stats.totalCustomers} customers",
                        accent = Color(0xFF7C3AED),
                        modifier = Modifier.weight(1f),
                        onClick = { onNavigate("inventory") },
                    )
                }
            }
        }

        // Offline Queue Notice if any pending
        if (syncStatus.pendingCount > 0 || syncStatus.failedCount > 0) {
            Card(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { onNavigate("history") },
                shape = RoundedCornerShape(14.dp),
                colors = CardDefaults.cardColors(containerColor = Color(0xFFFEF3C7)),
            ) {
                Row(
                    modifier = Modifier.padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Default.Warning, contentDescription = null, tint = GpowerAmber)
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = "${syncStatus.pendingCount + syncStatus.failedCount} offline sale(s) waiting to sync. Tap to view queue.",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        color = Color(0xFF92400E),
                    )
                }
            }
        }

        // Today's Payment Breakdown
        if (stats.paymentBreakdown.isNotEmpty()) {
            Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = Color.White),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Today's Payment Breakdown", fontWeight = FontWeight.Bold, fontSize = 14.sp, color = GpowerNavy)
                    HorizontalDivider()
                    stats.paymentBreakdown.entries.sortedByDescending { it.value }.forEach { (method, amt) ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text(method.uppercase(), fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Color(0xFF475569))
                            Text(formatNaira(amt), fontSize = 13.sp, fontWeight = FontWeight.Bold, color = GpowerNavy)
                        }
                    }
                }
            }
        }

        // Quick Actions Grid (Desktop Parity — hidden if user has no permitted quick actions)
        val hasRow1Actions = session?.hasPermission("canSell") == true || canViewInventory || canViewCustomers
        val hasRow2Actions = canViewFinance || session?.hasPermission("canViewAnalytics") == true || session?.hasPermission("canViewSales") == true
        if (hasRow1Actions || hasRow2Actions) {
            Text("Quick Actions", fontWeight = FontWeight.Bold, fontSize = 14.sp, color = GpowerNavy)
            if (hasRow1Actions) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (session?.hasPermission("canSell") == true) {
                        QuickActionTile("Sell POS", Icons.Default.PointOfSale, GpowerEmerald, Modifier.weight(1f)) { onNavigate("sell") }
                    }
                    if (canViewInventory) {
                        QuickActionTile("Stock", Icons.Default.Inventory2, GpowerBlue, Modifier.weight(1f)) { onNavigate("inventory") }
                    }
                    if (canViewCustomers) {
                        QuickActionTile("Customers", Icons.Default.People, Color(0xFF0EA5E9), Modifier.weight(1f)) { onNavigate("customers") }
                    }
                }
            }
            if (hasRow2Actions) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (canViewFinance) {
                        QuickActionTile("Credits", Icons.Default.RequestQuote, GpowerAmber, Modifier.weight(1f)) { onNavigate("credits") }
                        QuickActionTile("Expenses", Icons.Default.AccountBalanceWallet, GpowerRed, Modifier.weight(1f)) { onNavigate("expenses") }
                    }
                    if (session?.hasPermission("canViewAnalytics") == true) {
                        QuickActionTile("Analytics", Icons.Default.Analytics, Color(0xFF7C3AED), Modifier.weight(1f)) { onNavigate("analytics") }
                    } else if (session?.hasPermission("canViewSales") == true) {
                        QuickActionTile("Receipts", Icons.AutoMirrored.Filled.ReceiptLong, GpowerNavy, Modifier.weight(1f)) { onNavigate("history") }
                    }
                }
            }
        }

        Spacer(Modifier.height(8.dp))
    }

    if (showDevicePicker) {
        AlertDialog(
            onDismissRequest = { showDevicePicker = false },
            title = { Text("Select Device Scope", fontWeight = FontWeight.Bold) },
            text = {
                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 280.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    if (canViewAllDevices) {
                        item {
                            DevicePickerOption(
                                title = "All Devices (Bird's-Eye View)",
                                subtitle = "Combine sales from every desktop, web & POS terminal",
                                selected = selectedDeviceFilter == "" || selectedDeviceFilter == "all",
                                onClick = {
                                    controller.setDashboardScope("", selectedSellerScope)
                                    showDevicePicker = false
                                },
                            )
                        }
                        item {
                            DevicePickerOption(
                                title = "This Device Only",
                                subtitle = currentDeviceName,
                                selected = selectedDeviceFilter == "current",
                                onClick = {
                                    controller.setDashboardScope("current", selectedSellerScope)
                                    showDevicePicker = false
                                },
                            )
                        }
                    } else {
                        item {
                            DevicePickerOption(
                                title = "This Device",
                                subtitle = currentDeviceName,
                                selected = selectedDeviceFilter == "" || selectedDeviceFilter == "current",
                                onClick = {
                                    controller.setDashboardScope("", selectedSellerScope)
                                    showDevicePicker = false
                                },
                            )
                        }
                        if (devices.size > 1) {
                            item {
                                DevicePickerOption(
                                    title = "All My Permitted Devices",
                                    subtitle = "${devices.size} devices assigned by Super Admin",
                                    selected = selectedDeviceFilter == "all",
                                    onClick = {
                                        controller.setDashboardScope("all", selectedSellerScope)
                                        showDevicePicker = false
                                    },
                                )
                            }
                        }
                    }
                    items(devices, key = { it.deviceId }) { dev ->
                        DevicePickerOption(
                            title = dev.name + if (dev.isCurrent) " (This Device)" else "",
                            subtitle = "${dev.type.uppercase()} • ${dev.lastSellerEmail.ifBlank { dev.deviceId }}",
                            selected = selectedDeviceFilter == dev.deviceId,
                            onClick = {
                                controller.setDashboardScope(dev.deviceId, selectedSellerScope)
                                showDevicePicker = false
                            },
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showDevicePicker = false }) { Text("Close") }
            },
        )
    }
}

@Composable
private fun DevicePickerOption(
    title: String,
    subtitle: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(10.dp),
        color = if (selected) Color(0xFFDBEAFE) else Color(0xFFF8FAFC),
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick),
    ) {
        Column(modifier = Modifier.padding(10.dp)) {
            Text(
                text = title,
                fontSize = 13.sp,
                fontWeight = if (selected) FontWeight.Bold else FontWeight.SemiBold,
                color = if (selected) GpowerBlue else GpowerNavy,
            )
            if (subtitle.isNotBlank()) {
                Text(text = subtitle, fontSize = 11.sp, color = Color(0xFF64748B))
            }
        }
    }
}

@Composable
private fun KpiCard(
    title: String,
    value: String,
    subtitle: String,
    accent: Color,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    Card(
        modifier = modifier.clickable(onClick = onClick),
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.cardColors(containerColor = Color.White),
        elevation = CardDefaults.cardElevation(defaultElevation = 2.dp),
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = Color(0xFF64748B), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(value, fontSize = 17.sp, fontWeight = FontWeight.ExtraBold, color = accent, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(subtitle, fontSize = 11.sp, color = Color(0xFF94A3B8), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun QuickActionTile(
    label: String,
    icon: ImageVector,
    tint: Color,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    Card(
        modifier = modifier.clickable(onClick = onClick),
        shape = RoundedCornerShape(14.dp),
        colors = CardDefaults.cardColors(containerColor = Color.White),
        elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(vertical = 14.dp, horizontal = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(24.dp))
            Text(label, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = GpowerNavy)
        }
    }
}
