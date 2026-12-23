package com.gpower.pos.ui.screens

import android.app.DatePickerDialog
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Payments
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gpower.pos.data.model.CreditRecord
import com.gpower.pos.data.model.formatNaira
import com.gpower.pos.data.model.getActiveStoreTimeZone
import com.gpower.pos.data.model.isDateBeforeToday
import com.gpower.pos.data.model.parseDateDMYToMillis
import com.gpower.pos.data.model.roundCurrency
import com.gpower.pos.ui.PosController
import com.gpower.pos.ui.theme.GpowerAmber
import com.gpower.pos.ui.theme.GpowerBlue
import com.gpower.pos.ui.theme.GpowerEmerald
import com.gpower.pos.ui.theme.GpowerNavy
import com.gpower.pos.ui.theme.GpowerRed
import java.util.Calendar
import java.util.Locale

@Composable
fun CreditsScreen(controller: PosController) {
    val context = LocalContext.current
    val credits by controller.credits.collectAsState()
    val session by controller.session.collectAsState()
    val busy by controller.busy.collectAsState()

    var statusFilter by remember { mutableStateOf("all") } // all | pending | partial | overdue | paid
    var search by remember { mutableStateOf("") }

    var payTarget by remember { mutableStateOf<CreditRecord?>(null) }
    var payAmount by remember { mutableStateOf("") }
    var payMethod by remember { mutableStateOf("cash") }
    var payError by remember { mutableStateOf("") }

    val canManageFinance = session?.hasPermission("canManageFinance") == true
    val serverQueryFilter = if (statusFilter == "overdue") "all" else statusFilter

    LaunchedEffect(serverQueryFilter) {
        controller.loadCredits(serverQueryFilter)
    }

    fun pickDueDate(credit: CreditRecord) {
        val cal = Calendar.getInstance(getActiveStoreTimeZone())
        parseDateDMYToMillis(credit.dueDate)?.let { cal.timeInMillis = it }
        DatePickerDialog(
            context,
            { _, y, m, d ->
                val dmy = "$d-${m + 1}-$y"
                controller.updateCreditDueDate(credit.id, dmy, serverQueryFilter) { _, err ->
                    if (err.isNotBlank()) controller.showToast(err)
                }
            },
            cal.get(Calendar.YEAR),
            cal.get(Calendar.MONTH),
            cal.get(Calendar.DAY_OF_MONTH),
        ).show()
    }

    val filtered = remember(credits, search, statusFilter) {
        val q = search.trim().lowercase(Locale.US)
        credits.filter { c ->
            val overdueMatch = if (statusFilter == "overdue") {
                c.amountRemaining > 0.01 && isDateBeforeToday(c.dueDate)
            } else true
            val searchMatch = q.isEmpty() ||
                c.customerName.lowercase(Locale.US).contains(q) ||
                c.saleDate.lowercase(Locale.US).contains(q) ||
                c.dueDate.lowercase(Locale.US).contains(q) ||
                c.status.lowercase(Locale.US).contains(q)
            overdueMatch && searchMatch
        }
    }

    val totalRemaining = remember(filtered) { roundCurrency(filtered.sumOf { it.amountRemaining }) }
    val totalCollected = remember(filtered) { roundCurrency(filtered.sumOf { it.amountPaid }) }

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
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OutlinedTextField(
                    value = search,
                    onValueChange = { search = it },
                    placeholder = { Text("Search debtor name or date...") },
                    leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(12.dp),
                )
                IconButton(onClick = { controller.loadCredits(serverQueryFilter) }) {
                    Icon(Icons.Default.Refresh, contentDescription = "Refresh")
                }
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                listOf(
                    "all" to "All",
                    "pending" to "Pending",
                    "partial" to "Partial",
                    "overdue" to "Overdue",
                    "paid" to "Paid",
                ).forEach { (key, label) ->
                    FilterChip(
                        selected = statusFilter == key,
                        onClick = { statusFilter = key },
                        label = { Text(label, fontSize = 12.sp) },
                    )
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Surface(
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(10.dp),
                    color = Color(0xFFFEF2F2),
                ) {
                    Column(modifier = Modifier.padding(10.dp)) {
                        Text("Total Owed", fontSize = 11.sp, color = Color(0xFF991B1B))
                        Text(
                            text = formatNaira(totalRemaining),
                            fontWeight = FontWeight.ExtraBold,
                            fontSize = 15.sp,
                            color = GpowerRed,
                        )
                    }
                }
                Surface(
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(10.dp),
                    color = Color(0xFFECFDF5),
                ) {
                    Column(modifier = Modifier.padding(10.dp)) {
                        Text("Collected (${filtered.size})", fontSize = 11.sp, color = Color(0xFF065F46))
                        Text(
                            text = formatNaira(totalCollected),
                            fontWeight = FontWeight.ExtraBold,
                            fontSize = 15.sp,
                            color = GpowerEmerald,
                        )
                    }
                }
            }
        }

        if (filtered.isEmpty()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text("No credit records found", color = Color(0xFF64748B), fontSize = 14.sp)
            }
        } else {
            LazyColumn(
                modifier = Modifier.weight(1f),
                contentPadding = PaddingValues(12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                items(filtered, key = { it.id }) { credit ->
                    val isOverdue = credit.amountRemaining > 0.01 && isDateBeforeToday(credit.dueDate)
                    val statusColor = when (credit.status.lowercase(Locale.US)) {
                        "paid" -> GpowerEmerald
                        "partial" -> GpowerAmber
                        else -> GpowerRed
                    }
                    val statusBg = when (credit.status.lowercase(Locale.US)) {
                        "paid" -> Color(0xFFDCFCE7)
                        "partial" -> Color(0xFFFEF3C7)
                        else -> Color(0xFFFEE2E2)
                    }
                    val progress = if (credit.amount > 0.0) {
                        (credit.amountPaid / credit.amount).toFloat().coerceIn(0f, 1f)
                    } else 0f

                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(14.dp),
                        colors = CardDefaults.cardColors(containerColor = Color.White),
                    ) {
                        Column(
                            modifier = Modifier.padding(14.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.Top,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = credit.customerName.ifBlank { "Unnamed Customer" },
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 15.sp,
                                        color = GpowerNavy,
                                    )
                                    Text(
                                        text = "Sale: ${credit.saleDate.ifBlank { "N/A" }}" +
                                            if (credit.dueDate.isNotBlank()) " • Due: ${credit.dueDate}" else "",
                                        fontSize = 11.sp,
                                        color = if (isOverdue) GpowerRed else Color(0xFF64748B),
                                        fontWeight = if (isOverdue) FontWeight.Bold else FontWeight.Normal,
                                    )
                                }
                                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    if (isOverdue) {
                                        Surface(shape = RoundedCornerShape(6.dp), color = GpowerRed) {
                                            Text(
                                                text = "OVERDUE",
                                                fontSize = 9.sp,
                                                fontWeight = FontWeight.Bold,
                                                color = Color.White,
                                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 3.dp),
                                            )
                                        }
                                    }
                                    Surface(shape = RoundedCornerShape(6.dp), color = statusBg) {
                                        Text(
                                            text = credit.status.uppercase(Locale.US),
                                            fontSize = 10.sp,
                                            fontWeight = FontWeight.Bold,
                                            color = statusColor,
                                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                                        )
                                    }
                                }
                            }

                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Column {
                                    Text("Original", fontSize = 11.sp, color = Color(0xFF64748B))
                                    Text(formatNaira(credit.amount), fontWeight = FontWeight.Bold, fontSize = 13.sp)
                                }
                                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                    Text("Paid", fontSize = 11.sp, color = Color(0xFF64748B))
                                    Text(formatNaira(credit.amountPaid), fontWeight = FontWeight.Bold, fontSize = 13.sp, color = GpowerEmerald)
                                }
                                Column(horizontalAlignment = Alignment.End) {
                                    Text("Remaining", fontSize = 11.sp, color = Color(0xFF64748B))
                                    Text(
                                        formatNaira(credit.amountRemaining),
                                        fontWeight = FontWeight.ExtraBold,
                                        fontSize = 14.sp,
                                        color = if (credit.amountRemaining > 0.01) GpowerRed else GpowerEmerald,
                                    )
                                }
                            }

                            LinearProgressIndicator(
                                progress = { progress },
                                modifier = Modifier.fillMaxWidth(),
                                color = GpowerEmerald,
                                trackColor = Color(0xFFE2E8F0),
                            )

                            if (credit.payments.isNotEmpty()) {
                                HorizontalDivider(color = Color(0xFFF1F5F9))
                                Text("Payment History:", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = Color(0xFF475569))
                                if (credit.payments.size > 4) {
                                    Text(
                                        text = "+${credit.payments.size - 4} earlier payment(s)",
                                        fontSize = 10.sp,
                                        color = Color(0xFF94A3B8),
                                    )
                                }
                                credit.payments.takeLast(4).forEach { p ->
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                    ) {
                                        Text(
                                            text = "• ${p.paymentDate} (${p.paymentMethod.uppercase(Locale.US)})",
                                            fontSize = 11.sp,
                                            color = Color(0xFF64748B),
                                        )
                                        Text(
                                            text = formatNaira(p.amount),
                                            fontSize = 11.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            color = GpowerEmerald,
                                        )
                                    }
                                }
                            }

                            if (canManageFinance && credit.amountRemaining > 0.01) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    OutlinedButton(
                                        onClick = { pickDueDate(credit) },
                                        enabled = !busy,
                                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 8.dp),
                                    ) {
                                        Icon(Icons.Default.CalendarMonth, contentDescription = null, modifier = Modifier.size(16.dp))
                                        Spacer(Modifier.width(4.dp))
                                        Text(if (credit.dueDate.isBlank()) "Due Date" else "Edit Due", fontSize = 12.sp)
                                    }
                                    Button(
                                        onClick = {
                                            payTarget = credit
                                            payAmount = if (credit.amountRemaining % 1.0 == 0.0) {
                                                credit.amountRemaining.toLong().toString()
                                            } else {
                                                credit.amountRemaining.toString()
                                            }
                                            payMethod = "cash"
                                            payError = ""
                                        },
                                        enabled = !busy,
                                        modifier = Modifier.weight(1f),
                                        colors = ButtonDefaults.buttonColors(containerColor = GpowerBlue),
                                    ) {
                                        Icon(Icons.Default.Payments, contentDescription = null, modifier = Modifier.size(16.dp))
                                        Spacer(Modifier.width(6.dp))
                                        Text("Record Payment", fontSize = 13.sp)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // ---- Record Credit Payment Dialog ----
    if (payTarget != null) {
        val target = payTarget!!
        AlertDialog(
            onDismissRequest = { if (!busy) payTarget = null },
            title = { Text("Record Credit Payment", fontWeight = FontWeight.Bold) },
            text = {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Text(
                        text = "${target.customerName} — Balance: ${formatNaira(target.amountRemaining)}",
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 13.sp,
                        color = GpowerNavy,
                    )

                    OutlinedTextField(
                        value = payAmount,
                        onValueChange = { payAmount = it; payError = "" },
                        label = { Text("Payment Amount (₦)") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )

                    Text("Payment Method", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf("cash" to "Cash", "transfer" to "Transfer", "card" to "Card").forEach { (m, label) ->
                            FilterChip(
                                selected = payMethod == m,
                                onClick = { payMethod = m },
                                label = { Text(label, fontSize = 12.sp) },
                            )
                        }
                    }

                    if (payError.isNotBlank()) {
                        Text(payError, color = GpowerRed, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            },
            confirmButton = {
                Button(
                    enabled = !busy,
                    colors = ButtonDefaults.buttonColors(containerColor = GpowerEmerald),
                    onClick = {
                        val amt = payAmount.trim().toDoubleOrNull()
                        when {
                            amt == null || !amt.isFinite() || amt <= 0.0 -> payError = "Enter a valid amount greater than 0"
                            amt > target.amountRemaining + 0.01 -> payError = "Amount cannot exceed ${formatNaira(target.amountRemaining)}"
                            else -> {
                                controller.recordCreditPayment(target.id, amt, payMethod, serverQueryFilter) { ok, err ->
                                    if (ok) payTarget = null else payError = err
                                }
                            }
                        }
                    },
                ) {
                    Text(if (busy) "Saving..." else "Confirm Payment")
                }
            },
            dismissButton = {
                TextButton(enabled = !busy, onClick = { payTarget = null }) { Text("Cancel") }
            },
        )
    }
}
