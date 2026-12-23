package com.gpower.pos.ui.screens

import android.app.Activity
import android.bluetooth.BluetoothAdapter
import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AdminPanelSettings
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.BluetoothDisabled
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Contactless
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Print
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material.icons.filled.WifiOff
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
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gpower.pos.data.model.CartItem
import com.gpower.pos.data.model.CatalogItem
import com.gpower.pos.data.model.Customer
import com.gpower.pos.data.model.PaymentEntry
import com.gpower.pos.data.model.ReceiptData
import com.gpower.pos.data.model.formatNaira
import com.gpower.pos.data.model.formatQty
import com.gpower.pos.data.model.roundCurrency
import com.gpower.pos.ui.PosController
import com.gpower.pos.ui.theme.GpowerAmber
import com.gpower.pos.ui.theme.GpowerBlue
import com.gpower.pos.ui.theme.GpowerEmerald
import com.gpower.pos.ui.theme.GpowerNavy
import com.gpower.pos.ui.theme.GpowerRed

@Composable
fun PosScreen(
    controller: PosController,
    onOpenCameraScanner: () -> Unit,
    onRequestBluetoothPermission: () -> Unit = {},
) {
    val context = LocalContext.current
    val catalog by controller.catalog.collectAsState()
    val customers by controller.customers.collectAsState()
    val cart by controller.cart.collectAsState()
    val discount by controller.discount.collectAsState()
    val selectedCustomer by controller.selectedCustomer.collectAsState()
    val busy by controller.busy.collectAsState()
    val isPrinting by controller.isPrinting.collectAsState()
    val bluetoothEnabled by controller.bluetoothEnabled.collectAsState()
    val bluetoothGranted by controller.bluetoothGranted.collectAsState()
    val bluetoothReady = bluetoothEnabled && bluetoothGranted
    val activeServer by controller.activeServer.collectAsState()
    val session by controller.session.collectAsState()
    val effectiveRestrictions by controller.effectiveCatalogRestrictions.collectAsState()
    val canReprint = session?.hasPermission("canReprint") == true
    val offlineApproval by controller.offlineApproval.collectAsState()
    val pendingOfflineApproval by controller.pendingOfflineApproval.collectAsState()

    fun openEnableBluetooth() {
        if (!bluetoothGranted) {
            onRequestBluetoothPermission()
            return
        }
        val launched = runCatching {
            context.startActivity(
                Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
            true
        }.getOrDefault(false)
        if (!launched) {
            runCatching {
                context.startActivity(
                    Intent(Settings.ACTION_BLUETOOTH_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            }
        }
    }

    var searchQuery by remember { mutableStateOf("") }
    var typeFilter by remember { mutableStateOf("All") } // All | Cartons | Kilos
    var categoryFilter by remember { mutableStateOf("All") } // All | <category>
    var showCheckoutDialog by remember { mutableStateOf(false) }
    var completedReceipt by remember { mutableStateOf<ReceiptData?>(null) }

    // Close CheckoutModal cleanly if all items are removed so it never ghost-reopens on next tap
    LaunchedEffect(cart.isEmpty()) {
        if (cart.isEmpty()) showCheckoutDialog = false
    }

    val visibleCatalog = remember(catalog, effectiveRestrictions) {
        catalog.filterNot { effectiveRestrictions.isHidden(it) }
    }

    val availableTypeTabs = remember(effectiveRestrictions.hiddenSaleTypes) {
        buildList {
            add("All")
            if ("Cartons" !in effectiveRestrictions.hiddenSaleTypes) add("Cartons")
            if ("Kilos" !in effectiveRestrictions.hiddenSaleTypes) add("Kilos")
        }
    }

    LaunchedEffect(availableTypeTabs) {
        if (typeFilter !in availableTypeTabs) {
            typeFilter = if (availableTypeTabs.size == 2) availableTypeTabs[1] else "All"
        }
    }

    val availableCategories = remember(visibleCatalog, typeFilter) {
        visibleCatalog
            .filter { typeFilter == "All" || it.type == typeFilter }
            .map { it.category.trim() }
            .filter { it.isNotEmpty() }
            .distinctBy { it.lowercase() }
            .sortedBy { it.lowercase() }
    }

    LaunchedEffect(availableCategories) {
        if (categoryFilter != "All" && availableCategories.none { it.equals(categoryFilter, ignoreCase = true) }) {
            categoryFilter = "All"
        }
    }

    val filteredCatalog = remember(visibleCatalog, searchQuery, typeFilter, categoryFilter) {
        val q = searchQuery.trim().lowercase()
        visibleCatalog.filter { item ->
            val typeOk = typeFilter == "All" || item.type == typeFilter
            val catOk = categoryFilter == "All" || item.category.equals(categoryFilter, ignoreCase = true)
            val searchOk = q.isEmpty() ||
                item.name.lowercase().contains(q) ||
                item.category.lowercase().contains(q) ||
                item.barcode.lowercase().contains(q)
            typeOk && catOk && searchOk
        }
    }

    val subtotal = controller.cartSubtotal()
    val total = controller.cartTotal()

    Column(modifier = Modifier.fillMaxSize()) {
        // Hard Bluetooth Printer Guard Strip (selling is blocked while Bluetooth is OFF)
        if (!bluetoothReady) {
            Surface(
                color = Color(0xFFDC2626),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(
                        modifier = Modifier.weight(1f),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(
                            Icons.Default.BluetoothDisabled,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.size(18.dp),
                        )
                        Spacer(Modifier.width(8.dp))
                        Text(
                            text = if (!bluetoothGranted) {
                                "Bluetooth permission OFF — selling blocked until allowed"
                            } else {
                                "Bluetooth is OFF — turn ON Bluetooth to print & sell"
                            },
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                            color = Color.White,
                            maxLines = 2,
                        )
                    }
                    Button(
                        onClick = { openEnableBluetooth() },
                        colors = ButtonDefaults.buttonColors(containerColor = Color.White, contentColor = GpowerRed),
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 2.dp),
                        modifier = Modifier.height(30.dp),
                    ) {
                        Text(
                            text = if (!bluetoothGranted) "Allow" else "Turn On",
                            fontSize = 11.sp,
                            fontWeight = FontWeight.ExtraBold,
                        )
                    }
                }
            }
        }

        // Offline Mode Approval Status Strip (shown whenever server/DB is unreachable or offline mode approved)
        if (!activeServer.isOnline || offlineApproval.approved) {
            Surface(
                color = if (offlineApproval.approved) Color(0xFFFEF3C7) else Color(0xFFFEE2E2),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(
                        modifier = Modifier.weight(1f),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(
                            imageVector = if (offlineApproval.approved) Icons.Default.AdminPanelSettings else Icons.Default.WifiOff,
                            contentDescription = null,
                            tint = if (offlineApproval.approved) GpowerAmber else GpowerRed,
                            modifier = Modifier.size(16.dp),
                        )
                        Spacer(Modifier.width(6.dp))
                        Text(
                            text = if (offlineApproval.approved) {
                                "Offline Approved (${offlineApproval.approvedBy}) • Auto-syncs when online"
                            } else {
                                "Offline — Super Admin approval required to sell offline"
                            },
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                            color = if (offlineApproval.approved) Color(0xFF92400E) else Color(0xFF991B1B),
                            maxLines = 2,
                        )
                    }
                    if (offlineApproval.approved && session?.isSuperAdmin == true) {
                        TextButton(
                            onClick = { controller.revokeOfflineApproval() },
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                        ) {
                            Text("Lock", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = GpowerRed)
                        }
                    } else if (!offlineApproval.approved) {
                        TextButton(
                            onClick = { controller.requestOfflineApprovalStandalone() },
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                        ) {
                            Text("Approve", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = GpowerBlue)
                        }
                    }
                }
            }
        }

        // Search + Camera Scan + Filter Bar
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(Color.White)
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OutlinedTextField(
                    value = searchQuery,
                    onValueChange = { searchQuery = it },
                    placeholder = { Text("Search product or barcode...") },
                    leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                    trailingIcon = {
                        if (searchQuery.isNotEmpty()) {
                            IconButton(onClick = { searchQuery = "" }) {
                                Icon(Icons.Default.Close, contentDescription = "Clear")
                            }
                        }
                    },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(12.dp),
                )
                Button(
                    onClick = onOpenCameraScanner,
                    modifier = Modifier.height(54.dp),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = GpowerNavy),
                    contentPadding = PaddingValues(horizontal = 14.dp),
                ) {
                    Icon(Icons.Default.QrCodeScanner, contentDescription = "Scan")
                }
                IconButton(onClick = { controller.refreshAllData() }) {
                    Icon(Icons.Default.Refresh, contentDescription = "Sync Catalog")
                }
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                availableTypeTabs.forEach { tab ->
                    FilterChip(
                        selected = typeFilter == tab,
                        onClick = { typeFilter = tab },
                        label = { Text(tab) },
                    )
                }
            }

            if (availableCategories.isNotEmpty()) {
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
                    availableCategories.forEach { cat ->
                        FilterChip(
                            selected = categoryFilter.equals(cat, ignoreCase = true),
                            onClick = { categoryFilter = cat },
                            label = { Text(cat, fontSize = 11.sp) },
                        )
                    }
                }
            }
        }

        // Catalog Grid
        Box(modifier = Modifier.weight(1f)) {
            if (filteredCatalog.isEmpty()) {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(24.dp),
                    verticalArrangement = Arrangement.Center,
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(
                        text = if (catalog.isNotEmpty() && visibleCatalog.isEmpty()) {
                            "All products are hidden on this device or account"
                        } else {
                            "No products found"
                        },
                        color = Color.Gray,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Spacer(Modifier.height(8.dp))
                    OutlinedButton(onClick = { controller.refreshAllData() }) {
                        Text("Refresh Catalog")
                    }
                }
            } else {
                LazyVerticalGrid(
                    columns = GridCells.Fixed(2),
                    contentPadding = PaddingValues(12.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    items(filteredCatalog, key = { it.uniqueKey }) { item ->
                        val inCartQty = cart.firstOrNull { it.item.uniqueKey == item.uniqueKey }?.quantity ?: 0.0
                        CatalogItemCard(
                            item = item,
                            inCartQty = inCartQty,
                            onTap = { controller.addToCart(item, 1.0) },
                        )
                    }
                }
            }
        }

        // Sticky Bottom Checkout Bar
        Surface(
            shadowElevation = 10.dp,
            color = GpowerNavy,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column {
                    Text(
                        text = "${cart.size} line(s) • Subtotal ${formatNaira(subtotal)}",
                        color = Color(0xFF94A3B8),
                        fontSize = 12.sp,
                    )
                    Text(
                        text = formatNaira(total),
                        color = Color(0xFF34D399),
                        fontSize = 22.sp,
                        fontWeight = FontWeight.ExtraBold,
                    )
                }

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (cart.isNotEmpty()) {
                        IconButton(onClick = { controller.clearCart() }) {
                            Icon(Icons.Default.Delete, contentDescription = "Clear cart", tint = Color(0xFFF87171))
                        }
                    }
                    Button(
                        onClick = {
                            if (!bluetoothReady) {
                                controller.showToast(
                                    if (!bluetoothGranted) {
                                        "Allow Bluetooth permission before selling"
                                    } else {
                                        "Bluetooth is OFF — turn ON Bluetooth to make a sale"
                                    }
                                )
                                openEnableBluetooth()
                            } else {
                                showCheckoutDialog = true
                            }
                        },
                        enabled = cart.isNotEmpty() && !busy,
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (bluetoothReady) GpowerEmerald else GpowerRed
                        ),
                        modifier = Modifier.height(48.dp),
                    ) {
                        Icon(
                            imageVector = if (bluetoothReady) Icons.Default.ShoppingCart else Icons.Default.BluetoothDisabled,
                            contentDescription = null,
                        )
                        Spacer(Modifier.width(6.dp))
                        Text(
                            text = if (bluetoothReady) "Checkout (${cart.size})" else "Bluetooth OFF",
                            fontWeight = FontWeight.Bold,
                        )
                    }
                }
            }
        }
    }

    if (showCheckoutDialog && cart.isNotEmpty()) {
        CheckoutModal(
            controller = controller,
            cart = cart,
            customers = customers,
            subtotal = subtotal,
            discount = discount,
            total = total,
            selectedCustomer = selectedCustomer,
            busy = busy,
            bluetoothReady = bluetoothReady,
            bluetoothGranted = bluetoothGranted,
            onEnableBluetooth = { openEnableBluetooth() },
            onDismiss = { showCheckoutDialog = false },
            onComplete = { payments ->
                controller.completeSale(payments) { receipt ->
                    showCheckoutDialog = false
                    completedReceipt = receipt
                }
            },
        )
    }

    if (pendingOfflineApproval != null) {
        val req = pendingOfflineApproval!!
        val isCurrentSuperAdmin = session?.isSuperAdmin == true
        var adminEmail by remember(req) { mutableStateOf("") }
        var adminPassword by remember(req) { mutableStateOf("") }
        var showAdminPass by remember(req) { mutableStateOf(false) }
        var approvalError by remember(req) { mutableStateOf<String?>(null) }
        var verifying by remember(req) { mutableStateOf(false) }

        AlertDialog(
            onDismissRequest = { if (!verifying) controller.dismissOfflineApprovalDialog() },
            title = {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.AdminPanelSettings, contentDescription = null, tint = GpowerAmber)
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = "Super Admin Offline Approval",
                        fontWeight = FontWeight.Bold,
                        fontSize = 17.sp,
                    )
                }
            },
            text = {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Text(
                        text = if (req.payments.isNotEmpty()) {
                            "Server / internet is currently unreachable. Super Admin approval is required to complete this ${formatNaira(req.total)} sale (${req.itemCount} item(s)) offline. Once network returns, all offline sales sync automatically."
                        } else {
                            "Server / internet is currently unreachable. Approve Offline Selling so cashiers can continue selling until network returns (all sales will resync online immediately)."
                        },
                        fontSize = 12.sp,
                        color = Color(0xFF475569),
                    )

                    if (!isCurrentSuperAdmin) {
                        OutlinedTextField(
                            value = adminEmail,
                            onValueChange = { adminEmail = it; approvalError = null },
                            label = { Text("Super Admin Email") },
                            leadingIcon = { Icon(Icons.Default.Person, contentDescription = null) },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = adminPassword,
                            onValueChange = { adminPassword = it; approvalError = null },
                            label = { Text("Super Admin Password") },
                            leadingIcon = { Icon(Icons.Default.Lock, contentDescription = null) },
                            trailingIcon = {
                                IconButton(onClick = { showAdminPass = !showAdminPass }) {
                                    Icon(
                                        imageVector = if (showAdminPass) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                                        contentDescription = null,
                                    )
                                }
                            },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                            visualTransformation = if (showAdminPass) VisualTransformation.None else PasswordVisualTransformation(),
                            modifier = Modifier.fillMaxWidth(),
                        )
                    } else {
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = Color(0xFFECFDF5),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(
                                text = "Signed in as Super Admin (${session?.displayName ?: ""}). Tap Approve below to authorize offline selling for this outage.",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium,
                                color = GpowerEmerald,
                                modifier = Modifier.padding(10.dp),
                            )
                        }
                    }

                    if (approvalError != null) {
                        Text(
                            text = approvalError!!,
                            color = GpowerRed,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
            },
            confirmButton = {
                Button(
                    enabled = !verifying,
                    colors = ButtonDefaults.buttonColors(containerColor = GpowerEmerald),
                    onClick = {
                        if (isCurrentSuperAdmin) {
                            controller.approveOfflineAsCurrentSuperAdmin()
                        } else {
                            verifying = true
                            approvalError = null
                            controller.verifyAndApproveOfflineSelling(adminEmail, adminPassword) { ok, err ->
                                verifying = false
                                if (!ok) approvalError = err
                            }
                        }
                    },
                ) {
                    Text(
                        if (verifying) "Verifying..."
                        else if (req.payments.isNotEmpty()) "Approve & Save Offline"
                        else "Approve Offline Mode"
                    )
                }
            },
            dismissButton = {
                TextButton(
                    enabled = !verifying,
                    onClick = { controller.dismissOfflineApprovalDialog() },
                ) {
                    Text("Cancel")
                }
            },
        )
    }

    if (completedReceipt != null) {
        val r = completedReceipt!!
        AlertDialog(
            onDismissRequest = { completedReceipt = null },
            title = {
                Text(
                    text = if (r.isOfflineQueued) "Saved Offline (Queued)" else "Sale #${r.saleNo ?: ""} Complete!",
                    fontWeight = FontWeight.Bold,
                    color = if (r.isOfflineQueued) GpowerAmber else GpowerEmerald,
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Total Paid: ${formatNaira(r.total)}", fontWeight = FontWeight.Bold, fontSize = 18.sp)
                    Text("Items: ${r.items.size}")
                    if (r.customerName.isNotBlank()) Text("Customer: ${r.customerName}")
                    Text("Payments: ${r.payments.joinToString { "${it.method.uppercase()} ${formatNaira(it.amount)}" }}")
                    if (r.isOfflineQueued) {
                        Text(
                            "Stored safely on Z108. Will auto-sync to your server as soon as LAN or internet reconnects.",
                            fontSize = 12.sp,
                            color = GpowerAmber,
                        )
                    }
                }
            },
            confirmButton = {
                if (canReprint) {
                    Button(
                        enabled = !isPrinting,
                        onClick = { controller.reprintReceipt(r) },
                    ) {
                        Icon(Icons.Default.Print, contentDescription = null)
                        Spacer(Modifier.width(6.dp))
                        Text(if (isPrinting) "Printing..." else "Reprint")
                    }
                } else {
                    Button(onClick = { completedReceipt = null }) {
                        Text("Done")
                    }
                }
            },
            dismissButton = {
                if (canReprint) {
                    TextButton(onClick = { completedReceipt = null }) {
                        Text("New Sale")
                    }
                }
            },
        )
    }
}

@Composable
private fun CatalogItemCard(
    item: CatalogItem,
    inCartQty: Double,
    onTap: () -> Unit,
) {
    val outOfStock = item.isCarton && (item.availableQuantity ?: 0.0) <= 0.0
    val borderColor = if (inCartQty > 0) GpowerBlue else Color(0xFFE2E8F0)

    Card(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(enabled = !outOfStock, onClick = onTap),
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(if (inCartQty > 0) 2.dp else 1.dp, borderColor),
        colors = CardDefaults.cardColors(
            containerColor = if (outOfStock) Color(0xFFF1F5F9) else Color.White
        ),
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Surface(
                    shape = RoundedCornerShape(6.dp),
                    color = if (item.isCarton) Color(0xFFDBEAFE) else Color(0xFFFEF3C7),
                ) {
                    Text(
                        text = if (item.isCarton) "CARTON" else "KILO",
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Bold,
                        color = if (item.isCarton) GpowerBlue else GpowerAmber,
                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                    )
                }

                if (inCartQty > 0) {
                    Box(
                        modifier = Modifier
                            .clip(CircleShape)
                            .background(GpowerBlue)
                            .padding(horizontal = 7.dp, vertical = 2.dp),
                    ) {
                        Text(
                            text = formatQty(inCartQty),
                            color = Color.White,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                }
            }

            Text(
                text = item.name,
                fontWeight = FontWeight.Bold,
                fontSize = 14.sp,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                color = GpowerNavy,
            )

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
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                    )
                }
            }

            Text(
                text = formatNaira(item.price),
                fontWeight = FontWeight.ExtraBold,
                fontSize = 16.sp,
                color = GpowerEmerald,
            )

            val stockLabel = if (item.isCarton) {
                val qty = item.availableQuantity ?: 0.0
                if (qty <= 0.0) "Out of stock" else "${formatQty(qty)} in stock"
            } else {
                "Per KG"
            }
            Text(
                text = stockLabel,
                fontSize = 11.sp,
                color = if (outOfStock) GpowerRed else Color(0xFF64748B),
            )
        }
    }
}

@Composable
private fun CheckoutModal(
    controller: PosController,
    cart: List<CartItem>,
    customers: List<Customer>,
    subtotal: Double,
    discount: Double,
    total: Double,
    selectedCustomer: String,
    busy: Boolean,
    bluetoothReady: Boolean,
    bluetoothGranted: Boolean,
    onEnableBluetooth: () -> Unit,
    onDismiss: () -> Unit,
    onComplete: (List<PaymentEntry>) -> Unit,
) {
    val activity = LocalContext.current as? Activity
    val nfcState by controller.nfcStatus.collectAsState()
    val moniepointState by controller.moniepointState.collectAsState()
    val moniepointTerminalId by controller.moniepointTerminalId.collectAsState()

    var discountText by remember {
        mutableStateOf(if (discount > 0) formatQty(discount) else "")
    }
    LaunchedEffect(discount) {
        val currentVal = discountText.toDoubleOrNull() ?: 0.0
        if (kotlin.math.abs(currentVal - discount) > 0.005) {
            discountText = if (discount > 0) formatQty(discount) else ""
        }
    }
    var customerDropdownOpen by remember { mutableStateOf(false) }
    var customerFilterQuery by remember { mutableStateOf("") }
    var splitMode by remember { mutableStateOf(false) }
    var primaryMethod by remember { mutableStateOf("cash") }
    val splitEntries = remember {
        mutableStateListOf(
            "cash" to formatQty(total),
            "transfer" to "0",
        )
    }
    var nfcTapPromptOpen by remember { mutableStateOf(false) }
    var tappedCardSummary by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(splitMode, primaryMethod) {
        if (splitMode || primaryMethod != "card") {
            nfcTapPromptOpen = false
            controller.cancelMoniepointCardCharge()
        }
    }

    val creditSelected = (!splitMode && primaryMethod == "credit") ||
        (splitMode && splitEntries.any { it.first == "credit" && (it.second.toDoubleOrNull() ?: 0.0) > 0.0 })

    val filteredCustomers = remember(customers, customerFilterQuery) {
        val q = customerFilterQuery.trim().lowercase()
        if (q.isEmpty()) {
            customers
        } else {
            customers.filter { c ->
                c.name.lowercase().contains(q) || c.phone.lowercase().contains(q)
            }
        }
    }
    val trimmedQuery = customerFilterQuery.trim()
    val exactCustomerMatch = remember(customers, trimmedQuery) {
        trimmedQuery.isNotEmpty() && customers.any { it.name.equals(trimmedQuery, ignoreCase = true) }
    }

    DisposableEffect(nfcTapPromptOpen) {
        if (nfcTapPromptOpen && activity != null) {
            controller.startNfcTap(activity) { uid, tech ->
                tappedCardSummary = "$tech detected (UID: $uid)"
            }
        }
        onDispose {
            if (activity != null) controller.stopNfcTap(activity)
            controller.cancelMoniepointCardCharge()
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Checkout & Payment", fontWeight = FontWeight.Bold) },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (!bluetoothReady) {
                    Surface(
                        shape = RoundedCornerShape(10.dp),
                        color = Color(0xFFFEE2E2),
                        border = BorderStroke(1.dp, GpowerRed),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Row(
                            modifier = Modifier.padding(10.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = if (!bluetoothGranted) {
                                    "Bluetooth permission required to sell & print."
                                } else {
                                    "Bluetooth is OFF. Turn ON Bluetooth to complete this sale."
                                },
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                                color = GpowerRed,
                                modifier = Modifier.weight(1f),
                            )
                            Spacer(Modifier.width(6.dp))
                            Button(
                                onClick = onEnableBluetooth,
                                colors = ButtonDefaults.buttonColors(containerColor = GpowerRed),
                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 2.dp),
                                modifier = Modifier.height(30.dp),
                            ) {
                                Text(if (!bluetoothGranted) "Allow" else "Turn On", fontSize = 11.sp)
                            }
                        }
                    }
                }

                // Cart items editor (supports decimal quantities + 1-tap Delete if customer changes mind)
                cart.forEach { ci ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(ci.item.name, fontWeight = FontWeight.SemiBold, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(
                                "${formatNaira(ci.item.price)} × ${formatQty(ci.quantity)} = ${formatNaira(ci.lineTotal)}",
                                fontSize = 11.sp,
                                color = Color(0xFF475569),
                            )
                        }
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            IconButton(
                                onClick = { controller.updateCartQuantity(ci.item.uniqueKey, ci.quantity - 0.5) },
                                modifier = Modifier.size(28.dp),
                            ) {
                                Icon(Icons.Default.Remove, contentDescription = "-0.5", modifier = Modifier.size(15.dp))
                            }
                            Text(
                                text = formatQty(ci.quantity),
                                fontWeight = FontWeight.Bold,
                                fontSize = 13.sp,
                                modifier = Modifier.padding(horizontal = 3.dp),
                            )
                            IconButton(
                                onClick = { controller.updateCartQuantity(ci.item.uniqueKey, ci.quantity + 0.5) },
                                modifier = Modifier.size(28.dp),
                            ) {
                                Icon(Icons.Default.Add, contentDescription = "+0.5", modifier = Modifier.size(15.dp))
                            }
                            IconButton(
                                onClick = {
                                    controller.updateCartQuantity(ci.item.uniqueKey, 0.0)
                                    controller.showToast("Removed ${ci.item.name}")
                                },
                                modifier = Modifier.size(30.dp),
                            ) {
                                Icon(
                                    Icons.Default.Delete,
                                    contentDescription = "Remove item",
                                    tint = GpowerRed,
                                    modifier = Modifier.size(18.dp),
                                )
                            }
                        }
                    }
                }

                HorizontalDivider()

                OutlinedTextField(
                    value = discountText,
                    onValueChange = { txt ->
                        discountText = txt
                        controller.setDiscount(txt.toDoubleOrNull() ?: 0.0)
                    },
                    label = { Text("Discount (₦)") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )

                // Searchable Customer Dropdown (matches Desktop SearchableSelect + phone search + custom new customer)
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        text = if (creditSelected) "Customer Name (Required for Credit)" else "Customer Name (Optional)",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = if (creditSelected && selectedCustomer.isBlank()) GpowerRed else Color(0xFF475569),
                    )
                    Surface(
                        shape = RoundedCornerShape(10.dp),
                        color = Color.White,
                        border = BorderStroke(
                            width = if (customerDropdownOpen || (creditSelected && selectedCustomer.isBlank())) 1.5.dp else 1.dp,
                            color = when {
                                creditSelected && selectedCustomer.isBlank() -> GpowerRed
                                customerDropdownOpen -> GpowerBlue
                                else -> Color(0xFFCBD5E1)
                            },
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { customerDropdownOpen = !customerDropdownOpen },
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 12.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Row(
                                modifier = Modifier.weight(1f),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Icon(
                                    Icons.Default.Person,
                                    contentDescription = null,
                                    tint = if (selectedCustomer.isNotBlank()) GpowerBlue else Color(0xFF64748B),
                                    modifier = Modifier.size(18.dp),
                                )
                                Spacer(Modifier.width(8.dp))
                                Text(
                                    text = selectedCustomer.ifBlank { "Walk-in Customer" },
                                    fontSize = 14.sp,
                                    fontWeight = if (selectedCustomer.isNotBlank()) FontWeight.SemiBold else FontWeight.Normal,
                                    color = if (selectedCustomer.isNotBlank()) GpowerNavy else Color(0xFF64748B),
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                if (selectedCustomer.isNotBlank()) {
                                    IconButton(
                                        onClick = {
                                            controller.setSelectedCustomer("")
                                            customerFilterQuery = ""
                                        },
                                        modifier = Modifier.size(28.dp),
                                    ) {
                                        Icon(
                                            Icons.Default.Close,
                                            contentDescription = "Clear customer",
                                            tint = Color(0xFF64748B),
                                            modifier = Modifier.size(16.dp),
                                        )
                                    }
                                }
                                Icon(
                                    imageVector = if (customerDropdownOpen) Icons.Default.KeyboardArrowUp else Icons.Default.ArrowDropDown,
                                    contentDescription = "Toggle customer dropdown",
                                    tint = Color(0xFF475569),
                                )
                            }
                        }
                    }

                    if (customerDropdownOpen) {
                        AlertDialog(
                            onDismissRequest = { customerDropdownOpen = false },
                            title = { Text("Select Customer", fontWeight = FontWeight.Bold) },
                            text = {
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    OutlinedTextField(
                                        value = customerFilterQuery,
                                        onValueChange = { customerFilterQuery = it },
                                        placeholder = { Text("Search name, phone, or type new...", fontSize = 12.sp) },
                                        leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, modifier = Modifier.size(18.dp)) },
                                        trailingIcon = {
                                            if (customerFilterQuery.isNotEmpty()) {
                                                IconButton(
                                                    onClick = { customerFilterQuery = "" },
                                                    modifier = Modifier.size(28.dp),
                                                ) {
                                                    Icon(Icons.Default.Close, contentDescription = "Clear search", modifier = Modifier.size(16.dp))
                                                }
                                            }
                                        },
                                        singleLine = true,
                                        modifier = Modifier.fillMaxWidth(),
                                        shape = RoundedCornerShape(10.dp),
                                    )

                                    LazyColumn(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .heightIn(max = 260.dp),
                                        verticalArrangement = Arrangement.spacedBy(4.dp),
                                    ) {
                                        item(key = "__walk_in__") {
                                            Surface(
                                                shape = RoundedCornerShape(8.dp),
                                                color = if (selectedCustomer.isBlank()) Color(0xFFDBEAFE) else Color(0xFFF8FAFC),
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .clickable {
                                                        controller.setSelectedCustomer("")
                                                        customerFilterQuery = ""
                                                        customerDropdownOpen = false
                                                    },
                                            ) {
                                                Text(
                                                    text = "Walk-in Customer",
                                                    fontSize = 13.sp,
                                                    fontWeight = if (selectedCustomer.isBlank()) FontWeight.Bold else FontWeight.Medium,
                                                    color = if (selectedCustomer.isBlank()) GpowerBlue else GpowerNavy,
                                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 10.dp),
                                                )
                                            }
                                        }

                                        if (trimmedQuery.isNotEmpty() && !exactCustomerMatch) {
                                            item(key = "__custom__") {
                                                Surface(
                                                    shape = RoundedCornerShape(8.dp),
                                                    color = Color(0xFFECFDF5),
                                                    border = BorderStroke(1.dp, Color(0xFF6EE7B7)),
                                                    modifier = Modifier
                                                        .fillMaxWidth()
                                                        .clickable {
                                                            controller.setSelectedCustomer(trimmedQuery)
                                                            customerFilterQuery = ""
                                                            customerDropdownOpen = false
                                                        },
                                                ) {
                                                    Text(
                                                        text = "+ Use \"$trimmedQuery\" (New Customer)",
                                                        fontSize = 13.sp,
                                                        fontWeight = FontWeight.Bold,
                                                        color = GpowerEmerald,
                                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 10.dp),
                                                    )
                                                }
                                            }
                                        }

                                        if (filteredCustomers.isEmpty()) {
                                            item(key = "__empty__") {
                                                Text(
                                                    text = if (customers.isEmpty()) "No saved customers yet" else "No matching customers",
                                                    fontSize = 12.sp,
                                                    color = Color(0xFF64748B),
                                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                                                )
                                            }
                                        } else {
                                            items(filteredCustomers, key = { it.id.ifBlank { it.name } }) { cust ->
                                                val isSelected = selectedCustomer.equals(cust.name, ignoreCase = true)
                                                Surface(
                                                    shape = RoundedCornerShape(8.dp),
                                                    color = if (isSelected) Color(0xFFDBEAFE) else Color(0xFFF8FAFC),
                                                    modifier = Modifier
                                                        .fillMaxWidth()
                                                        .clickable {
                                                            controller.setSelectedCustomer(cust.name)
                                                            customerFilterQuery = ""
                                                            customerDropdownOpen = false
                                                        },
                                                ) {
                                                    Column(modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp)) {
                                                        Text(
                                                            text = cust.name,
                                                            fontSize = 13.sp,
                                                            fontWeight = if (isSelected) FontWeight.Bold else FontWeight.SemiBold,
                                                            color = if (isSelected) GpowerBlue else GpowerNavy,
                                                            maxLines = 1,
                                                            overflow = TextOverflow.Ellipsis,
                                                        )
                                                        if (cust.phone.isNotBlank()) {
                                                            Text(
                                                                text = cust.phone,
                                                                fontSize = 11.sp,
                                                                color = Color(0xFF64748B),
                                                                maxLines = 1,
                                                            )
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            },
                            confirmButton = {
                                TextButton(onClick = { customerDropdownOpen = false }) { Text("Close") }
                            },
                        )
                    }
                }

                HorizontalDivider()

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("TOTAL DUE", fontWeight = FontWeight.Bold, color = Color.Gray)
                    Text(formatNaira(total), fontWeight = FontWeight.ExtraBold, fontSize = 20.sp, color = GpowerEmerald)
                }

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(
                        selected = !splitMode,
                        onClick = { splitMode = false },
                        label = { Text("Single Payment") },
                    )
                    FilterChip(
                        selected = splitMode,
                        onClick = {
                            splitMode = true
                            splitEntries.clear()
                            splitEntries.add("cash" to formatQty(total))
                            splitEntries.add("transfer" to "0")
                        },
                        label = { Text("Split Payment") },
                    )
                }

                if (!splitMode) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        listOf("cash", "transfer", "card", "credit").forEach { m ->
                            FilterChip(
                                selected = primaryMethod == m,
                                onClick = { primaryMethod = m },
                                label = { Text(m.uppercase(), fontSize = 11.sp) },
                            )
                        }
                    }
                    if (primaryMethod == "card") {
                        if (moniepointTerminalId.isNotBlank()) {
                            Button(
                                onClick = {
                                    if (moniepointState.active) {
                                        controller.cancelMoniepointCardCharge()
                                    } else {
                                        controller.startMoniepointCardCharge(total) {
                                            onComplete(listOf(PaymentEntry("card", total)))
                                        }
                                    }
                                },
                                enabled = !busy && total > 0.0 && bluetoothReady,
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = if (moniepointState.active) GpowerAmber else GpowerBlue
                                ),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Icon(Icons.Default.Contactless, contentDescription = null)
                                Spacer(Modifier.width(6.dp))
                                Text(
                                    if (moniepointState.active) "Cancel Moniepoint Wait"
                                    else "Charge via Moniepoint Terminal"
                                )
                            }
                            if (moniepointState.message.isNotBlank()) {
                                Text(
                                    text = moniepointState.message,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = when (moniepointState.status) {
                                        "SUCCESS" -> GpowerEmerald
                                        "FAILED", "CANCELLED" -> GpowerRed
                                        else -> GpowerBlue
                                    },
                                )
                            }
                        }
                        OutlinedButton(
                            onClick = { nfcTapPromptOpen = !nfcTapPromptOpen },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Icon(Icons.Default.Contactless, contentDescription = null)
                            Spacer(Modifier.width(6.dp))
                            Text(if (nfcTapPromptOpen) "Listening for Card Presence..." else "Card Presence Check (NFC)")
                        }
                        Text(
                            text = if (moniepointTerminalId.isNotBlank()) {
                                "Push to Moniepoint to auto-verify, or complete manually after debiting on your terminal."
                            } else {
                                "Confirm card debit on your bank terminal, then tap Complete & Print."
                            },
                            fontSize = 11.sp,
                            color = Color(0xFF64748B),
                        )
                        if (tappedCardSummary != null) {
                            Text(tappedCardSummary!!, color = GpowerEmerald, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        } else if (nfcTapPromptOpen && !nfcState.enabled) {
                            Text("Enable NFC in Z108 Android Settings to detect contactless cards.", color = GpowerAmber, fontSize = 12.sp)
                        }
                    }
                } else {
                    val splitSum = roundCurrency(splitEntries.sumOf { it.second.toDoubleOrNull() ?: 0.0 })
                    val splitDiff = roundCurrency(total - splitSum)
                    Text(
                        text = when {
                            kotlin.math.abs(splitDiff) <= 0.01 -> "Split payments balanced (${formatNaira(splitSum)})"
                            splitDiff > 0 -> "Remaining to allocate: ${formatNaira(splitDiff)}"
                            else -> "Over-allocated by: ${formatNaira(-splitDiff)}"
                        },
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        color = if (kotlin.math.abs(splitDiff) <= 0.01) GpowerEmerald else GpowerRed,
                    )
                    splitEntries.forEachIndexed { idx, (method, amtStr) ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            OutlinedButton(
                                onClick = {
                                    val cycle = listOf("cash", "transfer", "card", "credit")
                                    val next = cycle[(cycle.indexOf(method) + 1) % cycle.size]
                                    splitEntries[idx] = next to amtStr
                                },
                                modifier = Modifier.width(108.dp),
                            ) {
                                Text(method.uppercase(), fontSize = 11.sp)
                            }
                            OutlinedTextField(
                                value = amtStr,
                                onValueChange = { splitEntries[idx] = method to it },
                                label = { Text("Amount") },
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                                singleLine = true,
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    val payments = if (!splitMode) {
                        listOf(PaymentEntry(primaryMethod, total))
                    } else {
                        val nonZero = splitEntries.mapNotNull { (m, str) ->
                            val v = roundCurrency(str.toDoubleOrNull() ?: 0.0)
                            if (v > 0) PaymentEntry(m, v) else null
                        }
                        if (nonZero.isEmpty() && total == 0.0) {
                            listOf(PaymentEntry("cash", 0.0))
                        } else {
                            nonZero
                        }
                    }
                    onComplete(payments)
                },
                enabled = !busy && total >= 0.0 && cart.isNotEmpty() && bluetoothReady,
                colors = ButtonDefaults.buttonColors(containerColor = GpowerEmerald),
            ) {
                Text(
                    if (bluetoothReady) "Complete & Print" else "Bluetooth OFF",
                    fontWeight = FontWeight.Bold,
                )
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        },
    )
}
