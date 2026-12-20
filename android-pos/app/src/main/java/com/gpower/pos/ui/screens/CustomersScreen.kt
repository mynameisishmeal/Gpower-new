package com.gpower.pos.ui.screens

import androidx.compose.foundation.background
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
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Phone
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gpower.pos.data.model.Customer
import com.gpower.pos.data.model.formatNaira
import com.gpower.pos.data.model.formatQty
import com.gpower.pos.data.model.normalizeName
import com.gpower.pos.data.model.roundCurrency
import com.gpower.pos.ui.PosController
import com.gpower.pos.ui.theme.GpowerBlue
import com.gpower.pos.ui.theme.GpowerEmerald
import com.gpower.pos.ui.theme.GpowerNavy
import com.gpower.pos.ui.theme.GpowerRed

@Composable
fun CustomersScreen(controller: PosController) {
    val customers by controller.customers.collectAsState()
    val customerSales by controller.customerSales.collectAsState()
    val session by controller.session.collectAsState()
    val busy by controller.busy.collectAsState()

    var search by remember { mutableStateOf("") }
    var showFormDialog by remember { mutableStateOf(false) }
    var editingCustomer by remember { mutableStateOf<Customer?>(null) }
    var formName by remember { mutableStateOf("") }
    var formPhone by remember { mutableStateOf("") }
    var formEmail by remember { mutableStateOf("") }
    var formAddress by remember { mutableStateOf("") }
    var formError by remember { mutableStateOf("") }

    var deleteCandidate by remember { mutableStateOf<Customer?>(null) }
    var historyCustomer by remember { mutableStateOf<Customer?>(null) }

    val canManage = session?.hasPermission("canManageCustomers") == true

    val filtered = remember(customers, search) {
        val q = search.trim().lowercase()
        if (q.isEmpty()) customers
        else customers.filter { c ->
            c.name.lowercase().contains(q) ||
                c.phone.lowercase().contains(q) ||
                c.email.lowercase().contains(q) ||
                c.address.lowercase().contains(q)
        }
    }

    val totalVolume = remember(filtered) { roundCurrency(filtered.sumOf { it.totalPurchases }) }

    fun openAdd() {
        editingCustomer = null
        formName = ""
        formPhone = ""
        formEmail = ""
        formAddress = ""
        formError = ""
        showFormDialog = true
    }

    fun openEdit(c: Customer) {
        editingCustomer = c
        formName = c.name
        formPhone = c.phone
        formEmail = c.email
        formAddress = c.address
        formError = ""
        showFormDialog = true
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
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OutlinedTextField(
                    value = search,
                    onValueChange = { search = it },
                    placeholder = { Text("Search name, phone, email...") },
                    leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(12.dp),
                )
                IconButton(onClick = { controller.refreshAllData() }) {
                    Icon(Icons.Default.Refresh, contentDescription = "Refresh")
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column {
                    Text(
                        text = "${filtered.size} Customer(s)",
                        fontWeight = FontWeight.Bold,
                        fontSize = 13.sp,
                        color = GpowerNavy,
                    )
                    Text(
                        text = "Total Lifetime Sales: ${formatNaira(totalVolume)}",
                        fontSize = 12.sp,
                        color = GpowerEmerald,
                        fontWeight = FontWeight.SemiBold,
                    )
                }

                if (canManage) {
                    Button(
                        onClick = { openAdd() },
                        colors = ButtonDefaults.buttonColors(containerColor = GpowerBlue),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                    ) {
                        Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Add Customer", fontSize = 12.sp)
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
                Text("No customers found", color = Color(0xFF64748B), fontSize = 14.sp)
            }
        } else {
            LazyColumn(
                modifier = Modifier.weight(1f),
                contentPadding = PaddingValues(12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                items(filtered, key = { it.id.ifBlank { it.name } }) { customer ->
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
                                    text = customer.name,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 15.sp,
                                    color = GpowerNavy,
                                    modifier = Modifier.weight(1f),
                                )
                                Surface(
                                    shape = RoundedCornerShape(8.dp),
                                    color = Color(0xFFECFDF5),
                                ) {
                                    Text(
                                        text = formatNaira(customer.totalPurchases),
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = GpowerEmerald,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                                    )
                                }
                            }

                            if (customer.phone.isNotBlank()) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Icon(Icons.Default.Phone, contentDescription = null, tint = Color(0xFF64748B), modifier = Modifier.size(14.dp))
                                    Spacer(Modifier.width(6.dp))
                                    Text(customer.phone, fontSize = 12.sp, color = Color(0xFF475569))
                                }
                            }
                            if (customer.email.isNotBlank()) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Icon(Icons.Default.Email, contentDescription = null, tint = Color(0xFF64748B), modifier = Modifier.size(14.dp))
                                    Spacer(Modifier.width(6.dp))
                                    Text(customer.email, fontSize = 12.sp, color = Color(0xFF475569))
                                }
                            }
                            if (customer.address.isNotBlank()) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Icon(Icons.Default.LocationOn, contentDescription = null, tint = Color(0xFF64748B), modifier = Modifier.size(14.dp))
                                    Spacer(Modifier.width(6.dp))
                                    Text(customer.address, fontSize = 12.sp, color = Color(0xFF475569))
                                }
                            }

                            HorizontalDivider(color = Color(0xFFF1F5F9))

                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                OutlinedButton(
                                    onClick = {
                                        historyCustomer = customer
                                        controller.loadCustomerSales(customer.id, customer.name)
                                    },
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                ) {
                                    Icon(Icons.Default.History, contentDescription = null, modifier = Modifier.size(15.dp))
                                    Spacer(Modifier.width(4.dp))
                                    Text("Purchase History", fontSize = 12.sp)
                                }

                                if (canManage) {
                                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                        IconButton(
                                            onClick = { openEdit(customer) },
                                            modifier = Modifier.size(34.dp),
                                        ) {
                                            Icon(Icons.Default.Edit, contentDescription = "Edit", tint = GpowerBlue, modifier = Modifier.size(18.dp))
                                        }
                                        IconButton(
                                            onClick = { deleteCandidate = customer },
                                            modifier = Modifier.size(34.dp),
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

    // ---- Add / Edit Customer Dialog ----
    if (showFormDialog) {
        val isEdit = editingCustomer != null
        AlertDialog(
            onDismissRequest = { if (!busy) showFormDialog = false },
            title = { Text(if (isEdit) "Edit Customer" else "Add Customer", fontWeight = FontWeight.Bold) },
            text = {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    OutlinedTextField(
                        value = formName,
                        onValueChange = { formName = it; formError = "" },
                        label = { Text("Full Name *") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = formPhone,
                        onValueChange = { formPhone = it; formError = "" },
                        label = { Text("Phone Number (optional)") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = formEmail,
                        onValueChange = { formEmail = it; formError = "" },
                        label = { Text("Email (optional)") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = formAddress,
                        onValueChange = { formAddress = it; formError = "" },
                        label = { Text("Address (optional)") },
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
                        val cleanName = normalizeName(formName)
                        val cleanEmail = formEmail.trim()
                        if (cleanName.isBlank()) {
                            formError = "Customer name is required"
                            return@Button
                        }
                        if (cleanEmail.isNotEmpty() && !Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$").matches(cleanEmail)) {
                            formError = "Enter a valid email address"
                            return@Button
                        }
                        val target = editingCustomer
                        if (target == null) {
                            controller.createCustomer(cleanName, formPhone.trim(), cleanEmail, formAddress.trim()) { ok, err ->
                                if (ok) showFormDialog = false else formError = err
                            }
                        } else {
                            controller.updateCustomer(target.id, cleanName, formPhone.trim(), cleanEmail, formAddress.trim()) { ok, err ->
                                if (ok) showFormDialog = false else formError = err
                            }
                        }
                    },
                ) {
                    Text(if (busy) "Saving..." else if (isEdit) "Save Changes" else "Add Customer")
                }
            },
            dismissButton = {
                TextButton(enabled = !busy, onClick = { showFormDialog = false }) { Text("Cancel") }
            },
        )
    }

    // ---- Delete Customer Confirmation ----
    if (deleteCandidate != null) {
        val target = deleteCandidate!!
        AlertDialog(
            onDismissRequest = { if (!busy) deleteCandidate = null },
            title = { Text("Delete Customer?", fontWeight = FontWeight.Bold, color = GpowerRed) },
            text = { Text("Remove \"${target.name}\" from the customer directory?", fontSize = 13.sp) },
            confirmButton = {
                Button(
                    enabled = !busy,
                    colors = ButtonDefaults.buttonColors(containerColor = GpowerRed),
                    onClick = {
                        controller.deleteCustomer(target.id, target.name)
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

    // ---- Customer Purchase History Modal ----
    if (historyCustomer != null) {
        val c = historyCustomer!!
        val grouped = remember(customerSales) { customerSales.groupBy { it.sharedId }.entries.toList() }
        AlertDialog(
            onDismissRequest = { historyCustomer = null },
            title = {
                Column {
                    Text(c.name, fontWeight = FontWeight.Bold)
                    Text(
                        text = "Lifetime Total: ${formatNaira(c.totalPurchases)}",
                        fontSize = 12.sp,
                        color = GpowerEmerald,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            },
            text = {
                if (busy && grouped.isEmpty()) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 16.dp),
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        CircularProgressIndicator(modifier = Modifier.size(22.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.width(10.dp))
                        Text("Loading purchase history...", fontSize = 13.sp, color = Color(0xFF64748B))
                    }
                } else if (grouped.isEmpty()) {
                    Text("No recorded sales found for this customer yet.", fontSize = 13.sp, color = Color(0xFF64748B))
                } else {
                    LazyColumn(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 360.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        items(grouped, key = { it.key }) { (_, rows) ->
                            val first = rows.first()
                            val receiptTotal = roundCurrency(rows.sumOf { it.productTotal })
                            Surface(
                                shape = RoundedCornerShape(10.dp),
                                color = Color(0xFFF8FAFC),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(
                                    modifier = Modifier.padding(10.dp),
                                    verticalArrangement = Arrangement.spacedBy(3.dp),
                                ) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                    ) {
                                        Text(
                                            text = if (first.saleNo > 0) "Receipt #${first.saleNo}" else "Sale",
                                            fontWeight = FontWeight.Bold,
                                            fontSize = 13.sp,
                                            color = GpowerNavy,
                                        )
                                        Text(
                                            text = formatNaira(receiptTotal),
                                            fontWeight = FontWeight.Bold,
                                            fontSize = 13.sp,
                                            color = GpowerEmerald,
                                        )
                                    }
                                    Text(
                                        text = "${first.saleDate} ${first.saleTime} • ${rows.map { it.paymentMethod.uppercase() }.distinct().joinToString(" + ")}",
                                        fontSize = 11.sp,
                                        color = Color(0xFF64748B),
                                    )
                                    rows.groupBy { "${it.saleType}::${it.productName}" }.values.forEach { grp ->
                                        val r = grp.first()
                                        Text(
                                            text = "• ${r.productName} × ${formatQty(r.productQuantity)} (${r.saleType})",
                                            fontSize = 12.sp,
                                            color = Color(0xFF334155),
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { historyCustomer = null }) { Text("Close") }
            },
        )
    }
}
