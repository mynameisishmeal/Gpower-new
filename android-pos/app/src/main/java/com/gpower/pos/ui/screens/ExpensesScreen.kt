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
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Refresh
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
import com.gpower.pos.data.model.EXPENSE_CATEGORIES
import com.gpower.pos.data.model.ExpenseRecord
import com.gpower.pos.data.model.dateOffsetDMY
import com.gpower.pos.data.model.dateRangeDMYList
import com.gpower.pos.data.model.formatNaira
import com.gpower.pos.data.model.getActiveStoreTimeZone
import com.gpower.pos.data.model.normalizeDateToDMY
import com.gpower.pos.data.model.parseDateDMYToMillis
import com.gpower.pos.data.model.roundCurrency
import com.gpower.pos.data.model.todayDMY
import com.gpower.pos.ui.PosController
import com.gpower.pos.ui.theme.GpowerAmber
import com.gpower.pos.ui.theme.GpowerBlue
import com.gpower.pos.ui.theme.GpowerNavy
import com.gpower.pos.ui.theme.GpowerRed
import java.util.Calendar
import java.util.Locale

@Composable
fun ExpensesScreen(controller: PosController) {
    val context = LocalContext.current
    val expenses by controller.expenses.collectAsState()
    val session by controller.session.collectAsState()
    val busy by controller.busy.collectAsState()

    var datePreset by remember { mutableStateOf("all") } // all | today | yesterday | 7d | 30d | custom
    var customStart by remember { mutableStateOf(dateOffsetDMY(6)) }
    var customEnd by remember { mutableStateOf(todayDMY()) }
    var categoryFilter by remember { mutableStateOf("All") }

    var showFormDialog by remember { mutableStateOf(false) }
    var editingExpense by remember { mutableStateOf<ExpenseRecord?>(null) }
    var formDesc by remember { mutableStateOf("") }
    var formAmount by remember { mutableStateOf("") }
    var formCategory by remember { mutableStateOf(EXPENSE_CATEGORIES.first()) }
    var formMethod by remember { mutableStateOf("cash") }
    var formDate by remember { mutableStateOf(todayDMY()) }
    var formNotes by remember { mutableStateOf("") }
    var formError by remember { mutableStateOf("") }

    var deleteCandidate by remember { mutableStateOf<ExpenseRecord?>(null) }

    val canManageFinance = session?.hasPermission("canManageFinance") == true

    fun reload() {
        val list: List<String>? = when (datePreset) {
            "today" -> listOf(todayDMY())
            "yesterday" -> listOf(dateOffsetDMY(1))
            "7d" -> (0 until 7).map { dateOffsetDMY(it) }
            "30d" -> (0 until 30).map { dateOffsetDMY(it) }
            "custom" -> dateRangeDMYList(customStart, customEnd)
            else -> null
        }
        controller.loadExpenses(dateDMY = "", category = categoryFilter, dateList = list)
    }

    LaunchedEffect(datePreset, customStart, customEnd, categoryFilter) {
        reload()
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

    fun openAdd() {
        editingExpense = null
        formDesc = ""
        formAmount = ""
        formCategory = EXPENSE_CATEGORIES.first()
        formMethod = "cash"
        formDate = todayDMY()
        formNotes = ""
        formError = ""
        showFormDialog = true
    }

    fun openEdit(exp: ExpenseRecord) {
        editingExpense = exp
        formDesc = exp.description
        formAmount = if (exp.amount % 1.0 == 0.0) exp.amount.toLong().toString() else exp.amount.toString()
        formCategory = exp.category.ifBlank { EXPENSE_CATEGORIES.first() }
        formMethod = exp.paymentMethod.lowercase(Locale.US).ifBlank { "cash" }
        formDate = exp.expenseDate.ifBlank { todayDMY() }
        formNotes = exp.notes
        formError = ""
        showFormDialog = true
    }

    val totalAmount = remember(expenses) { roundCurrency(expenses.sumOf { it.amount }) }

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
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    listOf(
                        "all" to "All",
                        "today" to "Today",
                        "yesterday" to "Yesterday",
                        "7d" to "7d",
                        "30d" to "30d",
                        "custom" to "Custom",
                    ).forEach { (key, label) ->
                        FilterChip(
                            selected = datePreset == key,
                            onClick = { datePreset = key },
                            label = { Text(label, fontSize = 11.sp) },
                        )
                    }
                }
                IconButton(onClick = { reload() }) {
                    Icon(Icons.Default.Refresh, contentDescription = "Refresh")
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
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                FilterChip(
                    selected = categoryFilter == "All",
                    onClick = { categoryFilter = "All" },
                    label = { Text("All Categories", fontSize = 11.sp) },
                )
                EXPENSE_CATEGORIES.forEach { cat ->
                    FilterChip(
                        selected = categoryFilter == cat,
                        onClick = { categoryFilter = cat },
                        label = { Text(cat, fontSize = 11.sp) },
                    )
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = Color(0xFFFFFBEB),
                ) {
                    Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                        Text("Total Expenses (${expenses.size})", fontSize = 11.sp, color = Color(0xFF92400E))
                        Text(
                            text = formatNaira(totalAmount),
                            fontWeight = FontWeight.ExtraBold,
                            fontSize = 16.sp,
                            color = GpowerAmber,
                        )
                    }
                }

                if (canManageFinance) {
                    Button(
                        onClick = { openAdd() },
                        colors = ButtonDefaults.buttonColors(containerColor = GpowerBlue),
                    ) {
                        Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Add Expense", fontSize = 12.sp)
                    }
                }
            }
        }

        if (expenses.isEmpty()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text("No expenses recorded for this filter", color = Color(0xFF64748B), fontSize = 14.sp)
            }
        } else {
            LazyColumn(
                modifier = Modifier.weight(1f),
                contentPadding = PaddingValues(12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                items(expenses, key = { it.id }) { exp ->
                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(14.dp),
                        colors = CardDefaults.cardColors(containerColor = Color.White),
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(14.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(
                                modifier = Modifier.weight(1f),
                                verticalArrangement = Arrangement.spacedBy(3.dp),
                            ) {
                                Text(
                                    text = exp.description,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 14.sp,
                                    color = GpowerNavy,
                                )
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Surface(shape = RoundedCornerShape(6.dp), color = Color(0xFFF1F5F9)) {
                                        Text(
                                            text = exp.category,
                                            fontSize = 10.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            color = Color(0xFF334155),
                                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                                        )
                                    }
                                    Text(
                                        text = "${exp.expenseDate} • ${exp.paymentMethod.uppercase(Locale.US)}",
                                        fontSize = 11.sp,
                                        color = Color(0xFF64748B),
                                    )
                                }
                                if (exp.addedBy.isNotBlank()) {
                                    Text("By: ${exp.addedBy}", fontSize = 11.sp, color = Color(0xFF94A3B8))
                                }
                                if (exp.notes.isNotBlank()) {
                                    Text(exp.notes, fontSize = 12.sp, color = Color(0xFF475569))
                                }
                            }

                            Column(horizontalAlignment = Alignment.End) {
                                Text(
                                    text = formatNaira(exp.amount),
                                    fontWeight = FontWeight.ExtraBold,
                                    fontSize = 15.sp,
                                    color = GpowerRed,
                                )
                                if (canManageFinance) {
                                    Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                        IconButton(
                                            onClick = { openEdit(exp) },
                                            modifier = Modifier.size(32.dp),
                                        ) {
                                            Icon(Icons.Default.Edit, contentDescription = "Edit", tint = GpowerBlue, modifier = Modifier.size(18.dp))
                                        }
                                        IconButton(
                                            onClick = { deleteCandidate = exp },
                                            modifier = Modifier.size(32.dp),
                                        ) {
                                            Icon(Icons.Default.Delete, contentDescription = "Delete", tint = GpowerRed, modifier = Modifier.size(18.dp))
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

    // ---- Add / Edit Expense Dialog ----
    if (showFormDialog) {
        val isEdit = editingExpense != null
        AlertDialog(
            onDismissRequest = { if (!busy) showFormDialog = false },
            title = { Text(if (isEdit) "Edit Expense" else "Record New Expense", fontWeight = FontWeight.Bold) },
            text = {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    OutlinedTextField(
                        value = formDesc,
                        onValueChange = { formDesc = it; formError = "" },
                        label = { Text("Description *") },
                        placeholder = { Text("e.g. Generator diesel fuel") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = formAmount,
                        onValueChange = { formAmount = it; formError = "" },
                        label = { Text("Amount (₦) *") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )

                    Text("Category", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        EXPENSE_CATEGORIES.forEach { cat ->
                            FilterChip(
                                selected = formCategory == cat,
                                onClick = { formCategory = cat },
                                label = { Text(cat, fontSize = 11.sp) },
                            )
                        }
                    }

                    Text("Payment Method", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf("cash" to "Cash", "transfer" to "Transfer", "card" to "Card").forEach { (m, label) ->
                            FilterChip(
                                selected = formMethod == m,
                                onClick = { formMethod = m },
                                label = { Text(label, fontSize = 11.sp) },
                            )
                        }
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        OutlinedTextField(
                            value = formDate,
                            onValueChange = {},
                            readOnly = true,
                            label = { Text("Date (D-M-YYYY)") },
                            singleLine = true,
                            modifier = Modifier.weight(1f),
                        )
                        IconButton(onClick = { pickDate(formDate) { formDate = it; formError = "" } }) {
                            Icon(Icons.Default.CalendarMonth, contentDescription = "Pick Date", tint = GpowerBlue)
                        }
                    }

                    OutlinedTextField(
                        value = formNotes,
                        onValueChange = { formNotes = it },
                        label = { Text("Notes (optional)") },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    if (formError.isNotBlank()) {
                        Text(formError, color = GpowerRed, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            },
            confirmButton = {
                Button(
                    enabled = !busy,
                    onClick = {
                        val desc = formDesc.trim()
                        val amt = formAmount.trim().toDoubleOrNull()
                        val cleanDate = normalizeDateToDMY(formDate.trim().ifBlank { todayDMY() })
                        when {
                            desc.isBlank() -> formError = "Description is required"
                            amt == null || !amt.isFinite() || amt <= 0.0 -> formError = "Enter a valid amount > 0"
                            cleanDate == null -> formError = "Select a valid date (D-M-YYYY)"
                            else -> {
                                val target = editingExpense
                                if (target == null) {
                                    controller.createExpense(
                                        description = desc,
                                        amount = amt,
                                        category = formCategory,
                                        expenseDate = cleanDate,
                                        paymentMethod = formMethod,
                                        notes = formNotes.trim(),
                                    ) { ok, err ->
                                        if (ok) showFormDialog = false else formError = err
                                    }
                                } else {
                                    controller.updateExpense(
                                        id = target.id,
                                        description = desc,
                                        amount = amt,
                                        category = formCategory,
                                        expenseDate = cleanDate,
                                        paymentMethod = formMethod,
                                        notes = formNotes.trim(),
                                    ) { ok, err ->
                                        if (ok) showFormDialog = false else formError = err
                                    }
                                }
                            }
                        }
                    },
                ) {
                    Text(if (busy) "Saving..." else if (isEdit) "Save Changes" else "Save Expense")
                }
            },
            dismissButton = {
                TextButton(enabled = !busy, onClick = { showFormDialog = false }) { Text("Cancel") }
            },
        )
    }

    // ---- Delete Expense Confirmation ----
    if (deleteCandidate != null) {
        val target = deleteCandidate!!
        AlertDialog(
            onDismissRequest = { if (!busy) deleteCandidate = null },
            title = { Text("Delete Expense?", fontWeight = FontWeight.Bold, color = GpowerRed) },
            text = { Text("Delete \"${target.description}\" (${formatNaira(target.amount)})?", fontSize = 13.sp) },
            confirmButton = {
                Button(
                    enabled = !busy,
                    colors = ButtonDefaults.buttonColors(containerColor = GpowerRed),
                    onClick = {
                        controller.deleteExpense(target.id)
                        deleteCandidate = null
                    },
                ) {
                    Text("Delete")
                }
            },
            dismissButton = {
                TextButton(enabled = !busy, onClick = { deleteCandidate = null }) { Text("Cancel") }
            },
        )
    }
}
