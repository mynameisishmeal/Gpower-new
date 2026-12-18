package com.gpower.pos.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gpower.pos.data.model.formatNaira
import com.gpower.pos.data.model.formatQty
import com.gpower.pos.ui.PosController
import com.gpower.pos.ui.theme.GpowerAmber
import com.gpower.pos.ui.theme.GpowerBlue
import com.gpower.pos.ui.theme.GpowerEmerald
import com.gpower.pos.ui.theme.GpowerNavy
import com.gpower.pos.ui.theme.GpowerRed

@Composable
fun AnalyticsScreen(controller: PosController) {
    val summary by controller.analyticsSummary.collectAsState()
    val busy by controller.busy.collectAsState()

    var period by remember { mutableStateOf("today") }
    var paymentFilter by remember { mutableStateOf("all") }
    var saleTypeFilter by remember { mutableStateOf("all") }

    LaunchedEffect(period, paymentFilter, saleTypeFilter) {
        controller.loadAnalytics(period, paymentFilter, saleTypeFilter)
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
                IconButton(onClick = { controller.loadAnalytics(period, paymentFilter, saleTypeFilter) }) {
                    Icon(Icons.Default.Refresh, contentDescription = "Refresh")
                }
            }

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
                    "all" to "All Time",
                ).forEach { (key, label) ->
                    FilterChip(
                        selected = period == key,
                        onClick = { period = key },
                        label = { Text(label, fontSize = 12.sp) },
                    )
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
                listOf("all" to "All Types", "Cartons" to "Cartons", "Kilos" to "Kilos").forEach { (k, lbl) ->
                    FilterChip(
                        selected = saleTypeFilter == k,
                        onClick = { saleTypeFilter = k },
                        label = { Text(lbl, fontSize = 11.sp) },
                    )
                }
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
                text = "Showing: ${summary.periodLabel}",
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = Color(0xFF64748B),
            )

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                MetricBox("Revenue", formatNaira(summary.revenue), "${summary.receiptCount} receipts", GpowerEmerald, Modifier.weight(1f))
                MetricBox("Expenses", formatNaira(summary.expenses), "Discounts: ${formatNaira(summary.totalDiscount)}", GpowerRed, Modifier.weight(1f))
            }
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                MetricBox("Net Profit", formatNaira(summary.netProfit), "Avg order: ${formatNaira(summary.avgOrderValue)}", GpowerBlue, Modifier.weight(1f))
                MetricBox("Open Credit", formatNaira(summary.creditOwed), "All unpaid balances", GpowerAmber, Modifier.weight(1f))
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
}

@Composable
private fun MetricBox(
    title: String,
    value: String,
    sub: String,
    accent: Color,
    modifier: Modifier = Modifier,
) {
    Card(
        modifier = modifier,
        shape = RoundedCornerShape(14.dp),
        colors = CardDefaults.cardColors(containerColor = Color.White),
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = Color(0xFF64748B))
            Text(value, fontSize = 16.sp, fontWeight = FontWeight.ExtraBold, color = accent, maxLines = 1)
            Text(sub, fontSize = 10.sp, color = Color(0xFF94A3B8), maxLines = 1)
        }
    }
}
