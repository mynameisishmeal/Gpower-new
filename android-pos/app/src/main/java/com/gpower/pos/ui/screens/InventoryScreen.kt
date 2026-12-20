package com.gpower.pos.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import androidx.compose.material.icons.automirrored.filled.Label
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Checklist
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Print
import androidx.compose.material.icons.filled.QrCode2
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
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
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gpower.pos.data.model.CatalogItem
import com.gpower.pos.data.model.formatNaira
import com.gpower.pos.data.model.formatQty
import com.gpower.pos.data.model.normalizeName
import com.gpower.pos.hardware.BarcodeGenerator
import com.gpower.pos.ui.PosController
import com.gpower.pos.ui.theme.GpowerAmber
import com.gpower.pos.ui.theme.GpowerBlue
import com.gpower.pos.ui.theme.GpowerEmerald
import com.gpower.pos.ui.theme.GpowerNavy
import com.gpower.pos.ui.theme.GpowerRed

@Composable
fun InventoryScreen(controller: PosController) {
    val catalog by controller.catalog.collectAsState()
    val session by controller.session.collectAsState()
    val settings by controller.storeSettings.collectAsState()
    val effectiveRestrictions by controller.effectiveCatalogRestrictions.collectAsState()
    val busy by controller.busy.collectAsState()
    val isPrinting by controller.isPrinting.collectAsState()

    var search by remember { mutableStateOf("") }
    var filterTab by remember { mutableStateOf("all") } // all | cartons | kilos | low
    var categoryFilter by remember { mutableStateOf("all") } // all | __uncategorized__ | <cat>
    var previewItem by remember { mutableStateOf<CatalogItem?>(null) }

    // Create / Edit modal state
    var showFormDialog by remember { mutableStateOf(false) }
    var editingItem by remember { mutableStateOf<CatalogItem?>(null) }
    var formIsCarton by remember { mutableStateOf(true) }
    var formName by remember { mutableStateOf("") }
    var formCategory by remember { mutableStateOf("") }
    var formPrice by remember { mutableStateOf("") }
    var formQuantity by remember { mutableStateOf("") }
    var formWeight by remember { mutableStateOf("") }
    var formBarcode by remember { mutableStateOf("") }
    var formError by remember { mutableStateOf("") }

    // Bulk category assign state
    var bulkMode by remember { mutableStateOf(false) }
    var selectedKeys by remember { mutableStateOf<Set<String>>(emptySet()) }
    var showBulkCategoryDialog by remember { mutableStateOf(false) }
    var bulkCategoryInput by remember { mutableStateOf("") }

    // Delete confirm state
    var deleteCandidate by remember { mutableStateOf<CatalogItem?>(null) }

    val canManage = session?.hasPermission("canManageInventory") == true
    val lowThreshold = settings.lowStockThreshold.coerceAtLeast(1).toDouble()

    val cartonCount = remember(catalog) { catalog.count { it.isCarton } }
    val kiloCount = remember(catalog) { catalog.count { !it.isCarton } }
    val lowCount = remember(catalog, lowThreshold) {
        catalog.count { it.isCarton && (it.availableQuantity ?: 0.0) < lowThreshold }
    }
    val existingCategories = remember(catalog) {
        catalog.map { it.category.trim() }
            .filter { it.isNotEmpty() }
            .distinctBy { it.lowercase() }
            .sortedBy { it.lowercase() }
    }
    val hasUncategorized = remember(catalog) { catalog.any { it.category.isBlank() } }

    val filtered = remember(catalog, search, filterTab, categoryFilter, lowThreshold) {
        val q = search.trim().lowercase()
        catalog.filter { item ->
            val matchesTab = when (filterTab) {
                "cartons" -> item.isCarton
                "kilos" -> !item.isCarton
                "low" -> item.isCarton && (item.availableQuantity ?: 0.0) < lowThreshold
                else -> true
            }
            val matchesCat = when (categoryFilter) {
                "all" -> true
                "__uncategorized__" -> item.category.isBlank()
                else -> item.category.equals(categoryFilter, ignoreCase = true)
            }
            val matchesSearch = q.isEmpty() ||
                item.name.lowercase().contains(q) ||
                item.category.lowercase().contains(q) ||
                item.barcode.lowercase().contains(q)
            matchesTab && matchesCat && matchesSearch
        }
    }

    fun openCreateDialog(isCarton: Boolean) {
        editingItem = null
        formIsCarton = isCarton
        formName = ""
        formCategory = if (categoryFilter != "all" && categoryFilter != "__uncategorized__") categoryFilter else ""
        formPrice = ""
        formQuantity = if (isCarton) "0" else ""
        formWeight = "0"
        formBarcode = ""
        formError = ""
        showFormDialog = true
    }

    fun openEditDialog(item: CatalogItem) {
        editingItem = item
        formIsCarton = item.isCarton
        formName = item.name
        formCategory = item.category
        formPrice = if (item.price % 1.0 == 0.0) item.price.toLong().toString() else item.price.toString()
        formQuantity = formatQty(item.availableQuantity ?: 0.0)
        formWeight = formatQty(item.weight)
        formBarcode = item.barcode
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
                    placeholder = { Text("Search stock, category, or barcode...") },
                    leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(12.dp),
                )
                if (canManage) {
                    IconButton(onClick = {
                        bulkMode = !bulkMode
                        if (!bulkMode) selectedKeys = emptySet()
                    }) {
                        Icon(
                            Icons.Default.Checklist,
                            contentDescription = "Bulk Assign Category",
                            tint = if (bulkMode) GpowerBlue else Color(0xFF475569),
                        )
                    }
                }
                IconButton(onClick = { controller.refreshAllData() }) {
                    Icon(Icons.Default.Refresh, contentDescription = "Refresh")
                }
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                FilterChip(
                    selected = filterTab == "all",
                    onClick = { filterTab = "all" },
                    label = { Text("All (${catalog.size})", fontSize = 12.sp) },
                )
                FilterChip(
                    selected = filterTab == "cartons",
                    onClick = { filterTab = "cartons" },
                    label = { Text("Cartons ($cartonCount)", fontSize = 12.sp) },
                )
                FilterChip(
                    selected = filterTab == "kilos",
                    onClick = { filterTab = "kilos" },
                    label = { Text("Kilos ($kiloCount)", fontSize = 12.sp) },
                )
                FilterChip(
                    selected = filterTab == "low",
                    onClick = { filterTab = "low" },
                    label = {
                        Text(
                            "Low Stock ($lowCount)",
                            fontSize = 12.sp,
                            color = if (lowCount > 0 && filterTab != "low") GpowerRed else Color.Unspecified,
                        )
                    },
                )
            }

            if (existingCategories.isNotEmpty()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    FilterChip(
                        selected = categoryFilter == "all",
                        onClick = { categoryFilter = "all" },
                        label = { Text("All Categories", fontSize = 11.sp) },
                    )
                    existingCategories.forEach { cat ->
                        FilterChip(
                            selected = categoryFilter.equals(cat, ignoreCase = true),
                            onClick = { categoryFilter = cat },
                            label = { Text(cat, fontSize = 11.sp) },
                        )
                    }
                    if (hasUncategorized) {
                        FilterChip(
                            selected = categoryFilter == "__uncategorized__",
                            onClick = { categoryFilter = "__uncategorized__" },
                            label = { Text("Uncategorized", fontSize = 11.sp) },
                        )
                    }
                }
            }

            if (canManage && bulkMode) {
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = Color(0xFFEFF6FF),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = "${selectedKeys.size} selected",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                            color = GpowerBlue,
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                            TextButton(
                                onClick = {
                                    val visibleKeys = filtered.map { it.uniqueKey }.toSet()
                                    selectedKeys = if (visibleKeys.isNotEmpty() && visibleKeys.all { it in selectedKeys }) {
                                        selectedKeys - visibleKeys
                                    } else {
                                        selectedKeys + visibleKeys
                                    }
                                },
                                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                            ) {
                                Text("Toggle All", fontSize = 11.sp)
                            }
                            Button(
                                enabled = selectedKeys.isNotEmpty() && !busy,
                                onClick = {
                                    bulkCategoryInput = ""
                                    showBulkCategoryDialog = true
                                },
                                colors = ButtonDefaults.buttonColors(containerColor = GpowerBlue),
                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                            ) {
                                Icon(Icons.AutoMirrored.Filled.Label, contentDescription = null, modifier = Modifier.size(14.dp))
                                Spacer(Modifier.width(4.dp))
                                Text("Set Category", fontSize = 11.sp)
                            }
                        }
                    }
                }
            }

            if (canManage) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Button(
                        onClick = { openCreateDialog(isCarton = true) },
                        modifier = Modifier.weight(1f),
                        colors = ButtonDefaults.buttonColors(containerColor = GpowerBlue),
                        contentPadding = PaddingValues(vertical = 8.dp),
                    ) {
                        Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Add Stock (Carton)", fontSize = 12.sp)
                    }
                    Button(
                        onClick = { openCreateDialog(isCarton = false) },
                        modifier = Modifier.weight(1f),
                        colors = ButtonDefaults.buttonColors(containerColor = GpowerAmber),
                        contentPadding = PaddingValues(vertical = 8.dp),
                    ) {
                        Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Add Product (Kilo)", fontSize = 12.sp)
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
                Text("No inventory items match your filter", color = Color(0xFF64748B), fontSize = 14.sp)
            }
        } else {
            LazyColumn(
                modifier = Modifier.weight(1f),
                contentPadding = PaddingValues(12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                items(filtered, key = { it.uniqueKey }) { item ->
                    val isLowStock = item.isCarton && (item.availableQuantity ?: 0.0) < lowThreshold
                    val isHiddenOnPos = effectiveRestrictions.isHidden(item)
                    val isSelected = item.uniqueKey in selectedKeys
                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(14.dp),
                        colors = CardDefaults.cardColors(
                            containerColor = if (bulkMode && isSelected) Color(0xFFEFF6FF) else Color.White
                        ),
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
                                if (canManage && bulkMode) {
                                    Checkbox(
                                        checked = isSelected,
                                        onCheckedChange = { checked ->
                                            selectedKeys = if (checked) {
                                                selectedKeys + item.uniqueKey
                                            } else {
                                                selectedKeys - item.uniqueKey
                                            }
                                        },
                                    )
                                }
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = item.name,
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 15.sp,
                                        color = GpowerNavy,
                                    )
                                    Text(
                                        text = if (item.isCarton) {
                                            val weightPart = if (item.weight > 0.0) " • ${formatQty(item.weight)}kg" else ""
                                            "Qty: ${formatQty(item.availableQuantity ?: 0.0)} ctns • ${formatNaira(item.price)}$weightPart"
                                        } else {
                                            val weightPart = if (item.weight > 0.0) " • Stock: ${formatQty(item.weight)}kg" else ""
                                            "${formatNaira(item.price)} / kg$weightPart"
                                        },
                                        fontSize = 12.sp,
                                        color = Color(0xFF475569),
                                    )
                                    if (item.category.isNotBlank() || isHiddenOnPos) {
                                        Row(
                                            modifier = Modifier.padding(top = 4.dp),
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                        ) {
                                            if (item.category.isNotBlank()) {
                                                Surface(
                                                    shape = RoundedCornerShape(5.dp),
                                                    color = Color(0xFFF1F5F9),
                                                ) {
                                                    Text(
                                                        text = item.category,
                                                        fontSize = 10.sp,
                                                        fontWeight = FontWeight.SemiBold,
                                                        color = Color(0xFF475569),
                                                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                                                    )
                                                }
                                            }
                                            if (isHiddenOnPos) {
                                                Surface(
                                                    shape = RoundedCornerShape(5.dp),
                                                    color = Color(0xFFFEE2E2),
                                                ) {
                                                    Row(
                                                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                                                        verticalAlignment = Alignment.CenterVertically,
                                                    ) {
                                                        Icon(
                                                            Icons.Default.VisibilityOff,
                                                            contentDescription = null,
                                                            tint = GpowerRed,
                                                            modifier = Modifier.size(10.dp),
                                                        )
                                                        Spacer(Modifier.width(3.dp))
                                                        Text(
                                                            text = "Hidden on POS",
                                                            fontSize = 9.sp,
                                                            fontWeight = FontWeight.Bold,
                                                            color = GpowerRed,
                                                        )
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }

                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    if (isLowStock) {
                                        Surface(
                                            shape = RoundedCornerShape(6.dp),
                                            color = Color(0xFFFEE2E2),
                                        ) {
                                            Row(
                                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 3.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                            ) {
                                                Icon(
                                                    Icons.Default.Warning,
                                                    contentDescription = null,
                                                    tint = GpowerRed,
                                                    modifier = Modifier.size(11.dp),
                                                )
                                                Spacer(Modifier.width(3.dp))
                                                Text(
                                                    text = "LOW",
                                                    fontSize = 10.sp,
                                                    fontWeight = FontWeight.Bold,
                                                    color = GpowerRed,
                                                )
                                            }
                                        }
                                    }
                                    Surface(
                                        shape = RoundedCornerShape(6.dp),
                                        color = if (item.isCarton) Color(0xFFDBEAFE) else Color(0xFFFEF3C7),
                                    ) {
                                        Text(
                                            text = item.type.uppercase(),
                                            fontSize = 10.sp,
                                            fontWeight = FontWeight.Bold,
                                            color = if (item.isCarton) GpowerBlue else GpowerAmber,
                                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                                        )
                                    }
                                }
                            }

                            HorizontalDivider(color = Color(0xFFF1F5F9))

                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                if (item.barcode.isNotBlank()) {
                                    Text(
                                        text = "EAN: ${item.barcode}",
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 11.sp,
                                        color = GpowerEmerald,
                                        fontWeight = FontWeight.SemiBold,
                                    )
                                } else {
                                    Text("No barcode assigned", fontSize = 11.sp, color = Color.Gray)
                                }

                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .horizontalScroll(rememberScrollState()),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    if (item.barcode.isNotBlank()) {
                                        OutlinedButton(
                                            onClick = { previewItem = item },
                                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                                        ) {
                                            Icon(Icons.Default.QrCode2, contentDescription = null, modifier = Modifier.size(15.dp))
                                            Spacer(Modifier.width(3.dp))
                                            Text("View", fontSize = 11.sp)
                                        }
                                        Button(
                                            enabled = !isPrinting,
                                            onClick = { controller.printBarcodeLabel(item) },
                                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                                        ) {
                                            Icon(Icons.Default.Print, contentDescription = null, modifier = Modifier.size(15.dp))
                                            Spacer(Modifier.width(3.dp))
                                            Text(if (isPrinting) "Printing..." else "Label", fontSize = 11.sp)
                                        }
                                    } else if (canManage) {
                                        OutlinedButton(
                                            onClick = { controller.generateBarcodeForItem(item) },
                                            enabled = !busy,
                                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                                        ) {
                                            Icon(Icons.Default.AutoAwesome, contentDescription = null, modifier = Modifier.size(15.dp))
                                            Spacer(Modifier.width(3.dp))
                                            Text("EAN-13", fontSize = 11.sp)
                                        }
                                    }

                                    if (canManage) {
                                        IconButton(
                                            onClick = { openEditDialog(item) },
                                            modifier = Modifier.size(34.dp),
                                        ) {
                                            Icon(Icons.Default.Edit, contentDescription = "Edit", tint = GpowerBlue, modifier = Modifier.size(18.dp))
                                        }
                                        IconButton(
                                            onClick = { deleteCandidate = item },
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

    // ---- Create / Edit Stock or Kilo Product Dialog ----
    if (showFormDialog) {
        val isEdit = editingItem != null
        val typeLabel = if (formIsCarton) "Carton Stock" else "Kilo Product"
        AlertDialog(
            onDismissRequest = { if (!busy) showFormDialog = false },
            title = {
                Text(
                    text = if (isEdit) "Edit $typeLabel" else "Add New $typeLabel",
                    fontWeight = FontWeight.Bold,
                )
            },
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
                        label = { Text("Item Name") },
                        placeholder = { Text(if (formIsCarton) "e.g. Turkey Medium" else "e.g. Titus Fish") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    val normalizedPreview = normalizeName(formName)
                    if (formName.isNotEmpty() && formName != normalizedPreview) {
                        Text(
                            text = "Extra spaces will be saved cleanly as: \"$normalizedPreview\"",
                            fontSize = 11.sp,
                            color = GpowerAmber,
                        )
                    }

                    OutlinedTextField(
                        value = formCategory,
                        onValueChange = { formCategory = it; formError = "" },
                        label = { Text("Category (optional, e.g. Fish, Turkey, Chicken)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    if (existingCategories.isNotEmpty()) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            existingCategories.forEach { cat ->
                                FilterChip(
                                    selected = formCategory.trim().equals(cat, ignoreCase = true),
                                    onClick = { formCategory = cat },
                                    label = { Text(cat, fontSize = 11.sp) },
                                )
                            }
                        }
                    }

                    OutlinedTextField(
                        value = formPrice,
                        onValueChange = { formPrice = it; formError = "" },
                        label = { Text(if (formIsCarton) "Price per Carton (₦)" else "Price per KG (₦)") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )

                    if (formIsCarton) {
                        OutlinedTextField(
                            value = formQuantity,
                            onValueChange = { formQuantity = it; formError = "" },
                            label = { Text("Available Cartons (decimals OK, e.g. 12.5)") },
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }

                    OutlinedTextField(
                        value = formWeight,
                        onValueChange = { formWeight = it; formError = "" },
                        label = { Text(if (formIsCarton) "Carton Weight in KG (optional)" else "Available Kilo Weight (optional)") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )

                    OutlinedTextField(
                        value = formBarcode,
                        onValueChange = { formBarcode = it; formError = "" },
                        label = { Text("Barcode / EAN-13 (optional)") },
                        singleLine = true,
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
                        val priceVal = formPrice.trim().toDoubleOrNull()
                        val qtyVal = if (formIsCarton) formQuantity.trim().toDoubleOrNull() else 0.0
                        val weightVal = formWeight.trim().ifBlank { "0" }.toDoubleOrNull()

                        when {
                            cleanName.isBlank() -> formError = "Item name is required"
                            priceVal == null || !priceVal.isFinite() || priceVal < 0.0 -> formError = "Enter a valid price (>= 0)"
                            formIsCarton && (qtyVal == null || !qtyVal.isFinite() || qtyVal < 0.0) -> formError = "Enter a valid carton quantity (>= 0)"
                            weightVal == null || !weightVal.isFinite() || weightVal < 0.0 -> formError = "Enter a valid weight (>= 0)"
                            else -> {
                                val target = editingItem
                                val cleanCategory = normalizeName(formCategory).take(60)
                                if (target == null) {
                                    controller.createCatalogItem(
                                        isCarton = formIsCarton,
                                        name = cleanName,
                                        price = priceVal,
                                        quantity = qtyVal ?: 0.0,
                                        weight = weightVal,
                                        barcode = formBarcode.trim(),
                                        category = cleanCategory,
                                    ) { ok, err ->
                                        if (ok) showFormDialog = false else formError = err
                                    }
                                } else {
                                    controller.updateCatalogItem(
                                        item = target,
                                        name = cleanName,
                                        price = priceVal,
                                        quantity = qtyVal ?: 0.0,
                                        weight = weightVal,
                                        barcode = formBarcode.trim(),
                                        category = cleanCategory,
                                    ) { ok, err ->
                                        if (ok) showFormDialog = false else formError = err
                                    }
                                }
                            }
                        }
                    },
                ) {
                    Text(if (busy) "Saving..." else if (isEdit) "Save Changes" else "Add Item")
                }
            },
            dismissButton = {
                TextButton(enabled = !busy, onClick = { showFormDialog = false }) {
                    Text("Cancel")
                }
            },
        )
    }

    // ---- Bulk Category Assignment Dialog ----
    if (showBulkCategoryDialog) {
        val selectedItems = remember(catalog, selectedKeys) {
            catalog.filter { it.uniqueKey in selectedKeys }
        }
        AlertDialog(
            onDismissRequest = { if (!busy) showBulkCategoryDialog = false },
            title = {
                Text(
                    "Assign Category (${selectedItems.size} item${if (selectedItems.size == 1) "" else "s"})",
                    fontWeight = FontWeight.Bold,
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        "Type a category name, tap an existing one below, or leave blank and tap Clear Category.",
                        fontSize = 12.sp,
                        color = Color(0xFF64748B),
                    )
                    OutlinedTextField(
                        value = bulkCategoryInput,
                        onValueChange = { bulkCategoryInput = it },
                        label = { Text("Category Name (e.g. Fish, Chicken, Turkey)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    if (existingCategories.isNotEmpty()) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            existingCategories.forEach { cat ->
                                FilterChip(
                                    selected = bulkCategoryInput.trim().equals(cat, ignoreCase = true),
                                    onClick = { bulkCategoryInput = cat },
                                    label = { Text(cat, fontSize = 11.sp) },
                                )
                            }
                        }
                    }
                }
            },
            confirmButton = {
                Button(
                    enabled = !busy && selectedItems.isNotEmpty() && bulkCategoryInput.trim().isNotEmpty(),
                    onClick = {
                        controller.bulkAssignCategory(selectedItems, bulkCategoryInput) { ok, _ ->
                            if (ok) {
                                showBulkCategoryDialog = false
                                bulkMode = false
                                selectedKeys = emptySet()
                            }
                        }
                    },
                ) {
                    Text(if (busy) "Saving..." else "Assign")
                }
            },
            dismissButton = {
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    TextButton(
                        enabled = !busy && selectedItems.isNotEmpty(),
                        onClick = {
                            controller.bulkAssignCategory(selectedItems, "") { ok, _ ->
                                if (ok) {
                                    showBulkCategoryDialog = false
                                    bulkMode = false
                                    selectedKeys = emptySet()
                                }
                            }
                        },
                    ) {
                        Text("Clear Category", color = GpowerRed)
                    }
                    TextButton(enabled = !busy, onClick = { showBulkCategoryDialog = false }) {
                        Text("Cancel")
                    }
                }
            },
        )
    }

    // ---- Delete Confirmation Dialog ----
    if (deleteCandidate != null) {
        val target = deleteCandidate!!
        AlertDialog(
            onDismissRequest = { if (!busy) deleteCandidate = null },
            title = { Text("Delete ${target.name}?", fontWeight = FontWeight.Bold, color = GpowerRed) },
            text = {
                Text(
                    text = "This removes \"${target.name}\" (${target.type}) from the shared live database. Existing past receipts will not be deleted.",
                    fontSize = 13.sp,
                )
            },
            confirmButton = {
                Button(
                    enabled = !busy,
                    colors = ButtonDefaults.buttonColors(containerColor = GpowerRed),
                    onClick = {
                        controller.deleteCatalogItem(target)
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

    // ---- Barcode Preview Dialog ----
    if (previewItem != null) {
        val item = previewItem!!
        val bmp = remember(item.barcode) { BarcodeGenerator.generateBitmap(item.barcode) }
        AlertDialog(
            onDismissRequest = { previewItem = null },
            title = { Text(item.name, fontWeight = FontWeight.Bold) },
            text = {
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    if (bmp != null) {
                        Image(
                            bitmap = bmp.asImageBitmap(),
                            contentDescription = item.barcode,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(110.dp)
                                .background(Color.White)
                                .padding(8.dp),
                        )
                    }
                    Text(item.barcode, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                    Text("${formatNaira(item.price)} (${item.type})", color = GpowerEmerald, fontWeight = FontWeight.Bold)
                }
            },
            confirmButton = {
                Button(
                    enabled = !isPrinting,
                    onClick = { controller.printBarcodeLabel(item) },
                ) {
                    Icon(Icons.Default.Print, contentDescription = null)
                    Spacer(Modifier.width(6.dp))
                    Text(if (isPrinting) "Printing..." else "Print Label on Z108")
                }
            },
            dismissButton = {
                TextButton(onClick = { previewItem = null }) { Text("Close") }
            },
        )
    }
}
