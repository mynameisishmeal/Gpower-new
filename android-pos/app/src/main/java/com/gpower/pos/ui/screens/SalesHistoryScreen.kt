package com.gpower.pos.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CloudUpload
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Print
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gpower.pos.data.model.dateOffsetDMY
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
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun SalesHistoryScreen(controller: PosController) {
    val history by controller.salesHistory.collectAsState()
    val historyTotal by controller.salesHistoryTotal.collectAsState()
    val dateDMY by controller.salesDateDMY.collectAsState()
    val pendingSales by controller.pendingSales.collectAsState()
    val syncStatus by controller.syncStatus.collectAsState()
    val session by controller.session.collectAsState()

    var activeTab by remember { mutableStateOf("today") } // today | offline
    var search by remember { mutableStateOf("") }
    var paymentFilter by remember { mutableStateOf("all") }
    var deleteConfirmSharedId by remember { mutableStateOf<Pair<String, Int>?>(null) }

    val canManageReceipts = session?.hasPermission("canManageReceipts") == true

    val filteredHistory = remember(history, paymentFilter) {
        if (paymentFilter == "all") history
        else history.filter { it.paymentMethod.equals(paymentFilter, ignoreCase = true) }
    }

    val groupedReceipts = remember(filteredHistory) {
        filteredHistory.groupBy { it.sharedId }.entries.toList()
    }
    val filteredTotal = remember(filteredHistory) {
        roundCurrency(filteredHistory.sumOf { it.productTotal })
    }

    Column(modifier = Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(Color.White)
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(
                    selected = activeTab == "today",
                    onClick = { activeTab = "today" },
                    label = { Text("Today's Receipts (${groupedReceipts.size})") },
                )
                FilterChip(
                    selected = activeTab == "offline",
                    onClick = { activeTab = "offline" },
                    label = { Text("Offline Queue (${pendingSales.size})") },
                )
            }

            if (activeTab == "today") {
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    listOf(
                        todayDMY() to "Today",
                        dateOffsetDMY(1) to "Yesterday",
                        dateOffsetDMY(2) to "2 Days Ago",
                    ).forEach { (d, lbl) ->
                        FilterChip(
                            selected = dateDMY == d,
                            onClick = { controller.loadSalesHistory(d, search) },
                            label = { Text(lbl, fontSize = 11.sp) },
                        )
                    }
                    listOf("all" to "All Pay", "cash" to "Cash", "transfer" to "Transfer", "card" to "Card", "credit" to "Credit").forEach { (m, lbl) ->
                        FilterChip(
                            selected = paymentFilter == m,
                            onClick = { paymentFilter = m },
                            label = { Text(lbl, fontSize = 11.sp) },
                        )
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OutlinedTextField(
                        value = search,
                        onValueChange = { search = it },
                        placeholder = { Text("Search receipt #, product, customer...") },
                        leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp),
                    )
                    Button(onClick = { controller.loadSalesHistory(dateDMY, search) }) {
                        Text("Go")
                    }
                    IconButton(onClick = {
                        search = ""
                        paymentFilter = "all"
                        controller.loadSalesHistory(todayDMY(), "")
                    }) {
                        Icon(Icons.Default.Refresh, contentDescription = "Reset Today")
                    }
                }

                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = Color(0xFFECFDF5),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Row(
                        modifier = Modifier.padding(12.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("Date: $dateDMY", fontWeight = FontWeight.SemiBold, color = GpowerNavy)
                        Text(
                            text = "Total: ${formatNaira(if (paymentFilter == "all") historyTotal else filteredTotal)}",
                            fontWeight = FontWeight.ExtraBold,
                            fontSize = 16.sp,
                            color = GpowerEmerald,
                        )
                    }
                }
            } else {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Button(
                        onClick = { controller.syncManager.triggerSyncNow() },
                        enabled = !syncStatus.isSyncing && pendingSales.isNotEmpty(),
                        colors = ButtonDefaults.buttonColors(containerColor = GpowerBlue),
                    ) {
                        Icon(Icons.Default.CloudUpload, contentDescription = null)
                        Spacer(Modifier.width(6.dp))
                        Text(if (syncStatus.isSyncing) "Syncing..." else "Sync Now")
                    }
                    if (syncStatus.failedCount > 0) {
                        OutlinedButton(onClick = { controller.syncManager.retryFailedSales() }) {
                            Text("Retry Failed (${syncStatus.failedCount})")
                        }
                    }
                }
            }
        }

        if (activeTab == "today") {
            LazyColumn(
                modifier = Modifier.weight(1f),
                contentPadding = PaddingValues(12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (groupedReceipts.isEmpty()) {
                    item {
                        Text(
                            text = "No sales recorded for $dateDMY yet.",
                            color = Color.Gray,
                            modifier = Modifier.padding(24.dp),
                        )
                    }
                }
                items(groupedReceipts, key = { it.key }) { (sharedId, rows) ->
                    val first = rows.first()
                    val receiptTotal = roundCurrency(rows.sumOf { it.productTotal })
                    val methods = rows.map { it.paymentMethod.uppercase() }.distinct().joinToString(" + ")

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
                                    text = if (first.saleNo > 0) "Receipt #${first.saleNo}" else "Offline Receipt (Pending Sync)",
                                    fontWeight = FontWeight.ExtraBold,
                                    fontSize = 15.sp,
                                    color = if (first.saleNo > 0) GpowerNavy else GpowerAmber,
                                )
                                Text(
                                    text = formatNaira(receiptTotal),
                                    fontWeight = FontWeight.ExtraBold,
                                    fontSize = 16.sp,
                                    color = GpowerEmerald,
                                )
                            }
                            Text(
                                text = "${first.saleTime} • $methods • ${first.seller}",
                                fontSize = 12.sp,
                                color = Color(0xFF64748B),
                            )
                            if (first.customerName.isNotBlank()) {
                                Text("Customer: ${first.customerName}", fontSize = 12.sp, color = GpowerBlue)
                            }
                            rows.take(4).forEach { r ->
                                Text(
                                    text = "• ${r.productName} (${formatQty(r.productQuantity)} ${r.saleType}) — ${formatNaira(r.productTotal)}",
                                    fontSize = 12.sp,
                                    color = GpowerNavy,
                                )
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                            ) {
                                if (canManageReceipts && !sharedId.startsWith("offline:")) {
                                    OutlinedButton(
                                        onClick = { deleteConfirmSharedId = sharedId to first.saleNo },
                                        colors = ButtonDefaults.outlinedButtonColors(contentColor = GpowerRed),
                                    ) {
                                        Icon(Icons.Default.Delete, contentDescription = null)
                                        Spacer(Modifier.width(4.dp))
                                        Text("Delete")
                                    }
                                }
                                OutlinedButton(onClick = { controller.reprintHistoryReceipt(sharedId) }) {
                                    Icon(Icons.Default.Print, contentDescription = null)
                                    Spacer(Modifier.width(6.dp))
                                    Text("Reprint")
                                }
                            }
                        }
                    }
                }
            }
        } else {
            LazyColumn(
                modifier = Modifier.weight(1f),
                contentPadding = PaddingValues(12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (pendingSales.isEmpty()) {
                    item {
                        Text(
                            text = "All offline sales are synced! Queue is empty.",
                            color = GpowerEmerald,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(24.dp),
                        )
                    }
                }
                items(pendingSales, key = { it.clientRequestId }) { sale ->
                    val timeStr = remember(sale.createdAt) {
                        SimpleDateFormat("MMM d, h:mm:ss a", Locale.US).format(Date(sale.createdAt))
                    }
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
                            ) {
                                Text(
                                    text = sale.status.uppercase(),
                                    fontWeight = FontWeight.Bold,
                                    color = if (sale.status == "failed") GpowerRed else GpowerAmber,
                                )
                                Text(
                                    text = formatNaira(sale.totalAmount),
                                    fontWeight = FontWeight.ExtraBold,
                                    color = GpowerNavy,
                                )
                            }
                            Text("${sale.itemCount} item(s) • Queued $timeStr • Attempts: ${sale.attempts}", fontSize = 12.sp, color = Color.Gray)
                            if (sale.customerName.isNotBlank()) {
                                Text("Customer: ${sale.customerName}", fontSize = 12.sp)
                            }
                            if (sale.lastError.isNotBlank()) {
                                Text("Error: ${sale.lastError}", fontSize = 12.sp, color = GpowerRed)
                            }
                            if (sale.status == "failed") {
                                Row(horizontalArrangement = Arrangement.End, modifier = Modifier.fillMaxWidth()) {
                                    OutlinedButton(
                                        onClick = { controller.syncManager.discardPendingSale(sale.clientRequestId) },
                                        colors = ButtonDefaults.outlinedButtonColors(contentColor = GpowerRed),
                                    ) {
                                        Icon(Icons.Default.Delete, contentDescription = null)
                                        Spacer(Modifier.width(4.dp))
                                        Text("Discard")
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (deleteConfirmSharedId != null) {
        val (sid, sNo) = deleteConfirmSharedId!!
        AlertDialog(
            onDismissRequest = { deleteConfirmSharedId = null },
            title = { Text("Delete & Reverse Receipt #$sNo?", fontWeight = FontWeight.Bold, color = GpowerRed) },
            text = {
                Text(
                    "This will permanently delete Receipt #$sNo, restore deducted stock quantities, reverse customer purchase totals, and remove any unpaid linked credit. Receipts with recorded credit payments are protected.",
                    fontSize = 13.sp,
                )
            },
            confirmButton = {
                Button(
                    colors = ButtonDefaults.buttonColors(containerColor = GpowerRed),
                    onClick = {
                        deleteConfirmSharedId = null
                        controller.deleteAndReverseReceipt(sid)
                    },
                ) {
                    Text("Delete & Reverse")
                }
            },
            dismissButton = {
                TextButton(onClick = { deleteConfirmSharedId = null }) { Text("Cancel") }
            },
        )
    }
}
