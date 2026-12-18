package com.gpower.pos.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ReceiptLong
import androidx.compose.material.icons.filled.AccountBalanceWallet
import androidx.compose.material.icons.filled.Analytics
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.filled.PointOfSale
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.RequestQuote
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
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

    LaunchedEffect(Unit) {
        controller.loadDashboardStats()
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
                        }
                    }
                    IconButton(onClick = { controller.refreshAllData() }) {
                        Icon(Icons.Default.Refresh, contentDescription = "Refresh", tint = Color.White)
                    }
                }
            }
        }

        // Today KPI Cards (2x2 Grid)
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            KpiCard(
                title = "Today's Sales",
                value = formatNaira(stats.todayRevenue),
                subtitle = "${stats.todayReceiptCount} receipt(s)",
                accent = GpowerEmerald,
                modifier = Modifier.weight(1f),
                onClick = { onNavigate("history") },
            )
            KpiCard(
                title = "Today's Net",
                value = formatNaira(netToday),
                subtitle = "Expenses: ${formatNaira(stats.todayExpenses)}",
                accent = GpowerBlue,
                modifier = Modifier.weight(1f),
                onClick = { onNavigate("expenses") },
            )
        }

        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            KpiCard(
                title = "Credits Owed",
                value = formatNaira(stats.totalCreditOwed),
                subtitle = "${stats.pendingCreditsCount} unpaid account(s)",
                accent = GpowerAmber,
                modifier = Modifier.weight(1f),
                onClick = { onNavigate("credits") },
            )
            KpiCard(
                title = "Carton Stock",
                value = formatQty(stats.totalCartonUnits),
                subtitle = "${stats.lowStockItems.size} low • ${stats.totalCustomers} customers",
                accent = Color(0xFF7C3AED),
                modifier = Modifier.weight(1f),
                onClick = { onNavigate("inventory") },
            )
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

        // Quick Actions Grid (Desktop Parity)
        Text("Quick Actions", fontWeight = FontWeight.Bold, fontSize = 14.sp, color = GpowerNavy)
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (session?.hasPermission("canSell") == true) {
                QuickActionTile("Sell POS", Icons.Default.PointOfSale, GpowerEmerald, Modifier.weight(1f)) { onNavigate("sell") }
            }
            if (session?.hasPermission("canViewInventory") == true || session?.hasPermission("canManageInventory") == true) {
                QuickActionTile("Stock", Icons.Default.Inventory2, GpowerBlue, Modifier.weight(1f)) { onNavigate("inventory") }
            }
            if (session?.hasPermission("canViewCustomers") == true || session?.hasPermission("canManageCustomers") == true) {
                QuickActionTile("Customers", Icons.Default.People, Color(0xFF0EA5E9), Modifier.weight(1f)) { onNavigate("customers") }
            }
        }
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (session?.hasPermission("canViewFinance") == true || session?.hasPermission("canManageFinance") == true) {
                QuickActionTile("Credits", Icons.Default.RequestQuote, GpowerAmber, Modifier.weight(1f)) { onNavigate("credits") }
                QuickActionTile("Expenses", Icons.Default.AccountBalanceWallet, GpowerRed, Modifier.weight(1f)) { onNavigate("expenses") }
            }
            if (session?.hasPermission("canViewAnalytics") == true) {
                QuickActionTile("Analytics", Icons.Default.Analytics, Color(0xFF7C3AED), Modifier.weight(1f)) { onNavigate("analytics") }
            } else if (session?.hasPermission("canViewSales") == true) {
                QuickActionTile("Receipts", Icons.AutoMirrored.Filled.ReceiptLong, GpowerNavy, Modifier.weight(1f)) { onNavigate("history") }
            }
        }

        // Low Stock Alerts Card
        if (stats.lowStockItems.isNotEmpty()) {
            Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = Color.White),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Default.Warning, contentDescription = null, tint = GpowerRed, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(
                            text = "Low Stock Alerts (<= ${settings.lowStockThreshold} cartons)",
                            fontWeight = FontWeight.Bold,
                            fontSize = 14.sp,
                            color = GpowerRed,
                        )
                    }
                    HorizontalDivider()
                    stats.lowStockItems.take(8).forEach { item ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text(item.name, fontSize = 13.sp, color = GpowerNavy, modifier = Modifier.weight(1f))
                            Text(
                                text = "${formatQty(item.availableQuantity ?: 0.0)} left",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold,
                                color = if ((item.availableQuantity ?: 0.0) <= 0.0) GpowerRed else GpowerAmber,
                            )
                        }
                    }
                }
            }
        }

        Spacer(Modifier.height(8.dp))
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
            Text(title, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = Color(0xFF64748B))
            Text(value, fontSize = 17.sp, fontWeight = FontWeight.ExtraBold, color = accent, maxLines = 1)
            Text(subtitle, fontSize = 11.sp, color = Color(0xFF94A3B8), maxLines = 1)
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
