package com.gpower.pos.ui.screens

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.automirrored.filled.ReceiptLong
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Bluetooth
import androidx.compose.material.icons.filled.Contactless
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Devices
import androidx.compose.material.icons.filled.Dns
import androidx.compose.material.icons.filled.NotificationsActive
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Print
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Save
import androidx.compose.material.icons.filled.SystemUpdate
import androidx.compose.material.icons.filled.Tv
import androidx.compose.material.icons.filled.VisibilityOff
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
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gpower.pos.BuildConfig
import com.gpower.pos.data.model.DEFAULT_STORE_TIMEZONE
import com.gpower.pos.data.model.STORE_TIMEZONE_PRESETS
import com.gpower.pos.data.model.ServerEndpoint
import com.gpower.pos.data.model.StoreSettings
import com.gpower.pos.data.model.currentDateTimeDisplay
import com.gpower.pos.data.network.FailoverApiClient
import com.gpower.pos.ui.PosController
import com.gpower.pos.ui.components.CatalogVisibilityPickerDialog
import com.gpower.pos.ui.theme.GpowerAmber
import com.gpower.pos.ui.theme.GpowerBlue
import com.gpower.pos.ui.theme.GpowerEmerald
import com.gpower.pos.ui.theme.GpowerNavy
import com.gpower.pos.ui.theme.GpowerRed
import java.util.UUID

@Composable
fun SettingsScreen(
    controller: PosController,
    onRequestBluetoothPermission: () -> Unit = {},
) {
    val session by controller.session.collectAsState()
    val storeSettings by controller.storeSettings.collectAsState()
    val servers by controller.servers.collectAsState()
    val activeServer by controller.activeServer.collectAsState()
    val displayInfo by controller.secondaryDisplayInfo.collectAsState()
    val nfcStatus by controller.nfcStatus.collectAsState()
    val pairedPrinters by controller.pairedPrinters.collectAsState()
    val bluetoothGranted by controller.bluetoothGranted.collectAsState()
    val updateState by controller.updateState.collectAsState()
    val currentDeviceName by controller.currentDeviceName.collectAsState()
    val moniepointTerminalId by controller.moniepointTerminalId.collectAsState()
    val catalog by controller.catalog.collectAsState()
    val deviceCatalogRestrictions by controller.deviceCatalogRestrictions.collectAsState()
    val busy by controller.busy.collectAsState()
    val isPrinting by controller.isPrinting.collectAsState()
    val canManagePrinters = session?.hasPermission("canManagePrinters") == true || session?.isSuperAdmin == true

    var terminalNameDraft by remember(currentDeviceName) { mutableStateOf(currentDeviceName) }
    var moniepointTerminalDraft by remember(moniepointTerminalId) { mutableStateOf(moniepointTerminalId) }
    var showTerminalVisibilityPicker by remember { mutableStateOf(false) }

    // Self-service Profile & Password states (All signed-in users)
    var pFirstName by remember { mutableStateOf(session?.firstname ?: "") }
    var pLastName by remember { mutableStateOf(session?.lastname ?: "") }
    var pPhone by remember { mutableStateOf(session?.phonenumber ?: "") }
    var pCurrentPass by remember { mutableStateOf("") }
    var pNewPass by remember { mutableStateOf("") }
    var pError by remember { mutableStateOf("") }

    LaunchedEffect(session?.id, session?.firstname, session?.lastname, session?.phonenumber) {
        pFirstName = session?.firstname ?: ""
        pLastName = session?.lastname ?: ""
        pPhone = session?.phonenumber ?: ""
    }

    // Store, Receipt & Alert editor states (Super Admin)
    var sStoreName by remember { mutableStateOf(storeSettings.storeName) }
    var sTimezone by remember { mutableStateOf(storeSettings.timezone.ifBlank { DEFAULT_STORE_TIMEZONE }) }
    var sStoreAddress by remember { mutableStateOf(storeSettings.storeAddress) }
    var sReceiptFooter by remember { mutableStateOf(storeSettings.receiptFooter) }
    var sReceiptDisclaimer by remember { mutableStateOf(storeSettings.receiptDisclaimer) }
    var sLowStockThreshold by remember { mutableStateOf(storeSettings.lowStockThreshold.toString()) }
    var sInvAlerts by remember { mutableStateOf(storeSettings.inventoryAlertsEnabled) }
    var sSaleAlerts by remember { mutableStateOf(storeSettings.saleAlertsEnabled) }
    var sAlertEmail by remember { mutableStateOf(storeSettings.alertEmail) }
    var sAlertTelegram by remember { mutableStateOf(storeSettings.alertTelegram) }
    var sPaperWidth by remember { mutableIntStateOf(storeSettings.paperWidth) }
    var sStoreNameSize by remember { mutableIntStateOf(storeSettings.storeNameSize) }
    var sTotalSize by remember { mutableIntStateOf(storeSettings.totalSize) }
    var sShowDateTime by remember { mutableStateOf(storeSettings.showDateTime) }
    var sShowSeller by remember { mutableStateOf(storeSettings.showSeller) }
    var sShowCustomer by remember { mutableStateOf(storeSettings.showCustomer) }
    var sShowDiscount by remember { mutableStateOf(storeSettings.showDiscount) }
    var sShowPaymentMethod by remember { mutableStateOf(storeSettings.showPaymentMethod) }
    var sAutoCut by remember { mutableStateOf(storeSettings.autoCut) }

    LaunchedEffect(storeSettings) {
        sStoreName = storeSettings.storeName
        sTimezone = storeSettings.timezone.ifBlank { DEFAULT_STORE_TIMEZONE }
        sStoreAddress = storeSettings.storeAddress
        sReceiptFooter = storeSettings.receiptFooter
        sReceiptDisclaimer = storeSettings.receiptDisclaimer
        sLowStockThreshold = storeSettings.lowStockThreshold.toString()
        sInvAlerts = storeSettings.inventoryAlertsEnabled
        sSaleAlerts = storeSettings.saleAlertsEnabled
        sAlertEmail = storeSettings.alertEmail
        sAlertTelegram = storeSettings.alertTelegram
        sPaperWidth = storeSettings.paperWidth
        sStoreNameSize = storeSettings.storeNameSize
        sTotalSize = storeSettings.totalSize
        sShowDateTime = storeSettings.showDateTime
        sShowSeller = storeSettings.showSeller
        sShowCustomer = storeSettings.showCustomer
        sShowDiscount = storeSettings.showDiscount
        sShowPaymentMethod = storeSettings.showPaymentMethod
        sAutoCut = storeSettings.autoCut
    }

    var newServerName by remember { mutableStateOf("") }
    var newServerUrl by remember { mutableStateOf("") }
    var newServerType by remember { mutableStateOf("local-pc") }

    var directDbEnabled by remember { mutableStateOf(controller.sessionStore.directDbEnabled) }
    var directDbUriInput by remember { mutableStateOf("") }

    var printerMac by remember { mutableStateOf(controller.sessionStore.printerMac) }
    var autoPrint by remember { mutableStateOf(controller.sessionStore.autoPrintReceipts) }
    var paperWidth by remember { mutableIntStateOf(controller.sessionStore.paperWidthMm) }

    fun buildMergedStoreSettings(): StoreSettings {
        val threshold = sLowStockThreshold.trim().toIntOrNull()?.coerceAtLeast(1) ?: 10
        return storeSettings.copy(
            storeName = sStoreName.trim().ifBlank { "GPOWER CRM" },
            timezone = sTimezone.trim().ifBlank { DEFAULT_STORE_TIMEZONE },
            storeAddress = sStoreAddress.trim(),
            receiptFooter = sReceiptFooter.trim(),
            receiptDisclaimer = sReceiptDisclaimer.trim(),
            lowStockThreshold = threshold,
            inventoryAlertsEnabled = sInvAlerts,
            saleAlertsEnabled = sSaleAlerts,
            alertEmail = sAlertEmail.trim(),
            alertTelegram = sAlertTelegram.trim(),
            paperWidth = sPaperWidth,
            storeNameSize = sStoreNameSize,
            totalSize = sTotalSize,
            showDateTime = sShowDateTime,
            showSeller = sShowSeller,
            showCustomer = sShowCustomer,
            showDiscount = sShowDiscount,
            showPaymentMethod = sShowPaymentMethod,
            autoCut = sAutoCut,
        )
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // ---- My Profile & Password (All Staff) ----
        Card(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            colors = CardDefaults.cardColors(containerColor = Color.White),
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.Person, contentDescription = null, tint = GpowerBlue)
                    Spacer(Modifier.width(8.dp))
                    Text("My Profile & Password", fontWeight = FontWeight.Bold, fontSize = 15.sp, color = GpowerNavy)
                }
                Text(
                    text = "${session?.email ?: ""} (${session?.role?.uppercase() ?: ""})",
                    fontSize = 12.sp,
                    color = Color(0xFF64748B),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = pFirstName,
                        onValueChange = { pFirstName = it; pError = "" },
                        label = { Text("First Name") },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                    )
                    OutlinedTextField(
                        value = pLastName,
                        onValueChange = { pLastName = it; pError = "" },
                        label = { Text("Last Name") },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                    )
                }
                OutlinedTextField(
                    value = pPhone,
                    onValueChange = { pPhone = it; pError = "" },
                    label = { Text("Phone Number (optional)") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = pCurrentPass,
                    onValueChange = { pCurrentPass = it; pError = "" },
                    label = { Text("Current Password (only if changing)") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    visualTransformation = PasswordVisualTransformation(),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = pNewPass,
                    onValueChange = { pNewPass = it; pError = "" },
                    label = { Text("New Password (leave blank to keep)") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    visualTransformation = PasswordVisualTransformation(),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                if (pError.isNotBlank()) {
                    Text(pError, color = GpowerRed, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
                Button(
                    enabled = !busy,
                    onClick = {
                        controller.updateOwnProfile(
                            firstname = pFirstName,
                            lastname = pLastName,
                            phone = pPhone,
                            currentPassword = pCurrentPass,
                            newPassword = pNewPass,
                        ) { ok, err ->
                            if (ok) {
                                pCurrentPass = ""
                                pNewPass = ""
                                pError = ""
                            } else {
                                pError = err
                            }
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.buttonColors(containerColor = GpowerBlue),
                ) {
                    Icon(Icons.Default.Save, contentDescription = null)
                    Spacer(Modifier.width(6.dp))
                    Text(if (busy) "Saving..." else "Update My Profile")
                }
            }
        }

        // ---- This POS Terminal Identity ----
        Card(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            colors = CardDefaults.cardColors(containerColor = Color.White),
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.Devices, contentDescription = null, tint = GpowerBlue)
                    Spacer(Modifier.width(8.dp))
                    Text("This Terminal / Device", fontWeight = FontWeight.Bold, fontSize = 15.sp, color = GpowerNavy)
                }
                Text(
                    text = "Every sale completed on this device is tagged with its name & ID for device-level tracking.",
                    fontSize = 12.sp,
                    color = Color(0xFF64748B),
                )
                Text(
                    text = "Name: $currentDeviceName • Type: Android POS",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = GpowerNavy,
                )
                Text(
                    text = "Device ID: ${controller.currentDeviceId}",
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp,
                    color = Color(0xFF64748B),
                )
                if (session?.isSuperAdmin == true) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        OutlinedTextField(
                            value = terminalNameDraft,
                            onValueChange = { terminalNameDraft = it },
                            label = { Text("Rename This Terminal (e.g. Counter 1 Z108)") },
                            singleLine = true,
                            modifier = Modifier.weight(1f),
                        )
                        Button(
                            enabled = !busy && terminalNameDraft.trim().isNotEmpty() && terminalNameDraft.trim() != currentDeviceName,
                            onClick = {
                                controller.renameDevice(controller.currentDeviceId, terminalNameDraft)
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = GpowerBlue),
                        ) {
                            Text("Save")
                        }
                    }
                    val hiddenRuleCount = deviceCatalogRestrictions.totalRuleCount
                    OutlinedButton(
                        enabled = !busy,
                        onClick = { showTerminalVisibilityPicker = true },
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Icon(Icons.Default.VisibilityOff, contentDescription = null, tint = GpowerRed)
                        Spacer(Modifier.width(6.dp))
                        Text(
                            text = if (hiddenRuleCount > 0) {
                                "Hidden Items on This Terminal ($hiddenRuleCount rule${if (hiddenRuleCount == 1) "" else "s"})"
                            } else {
                                "Hide Categories / Products on This Terminal"
                            },
                            color = if (hiddenRuleCount > 0) GpowerRed else GpowerNavy,
                        )
                    }
                }
            }
        }

        if (showTerminalVisibilityPicker && session?.isSuperAdmin == true) {
            CatalogVisibilityPickerDialog(
                targetLabel = "$currentDeviceName (This Terminal)",
                initialValue = deviceCatalogRestrictions,
                catalog = catalog,
                busy = busy,
                confirmLabel = "Save Terminal Visibility",
                onDismiss = { showTerminalVisibilityPicker = false },
                onConfirm = { next ->
                    controller.saveDeviceCatalogRestrictions(controller.currentDeviceId, next) { ok, _ ->
                        if (ok) showTerminalVisibilityPicker = false
                    }
                },
            )
        }

        // ---- Store & Receipt Settings (SUPER ADMIN ONLY) ----
        if (session?.isSuperAdmin == true) {
            Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = Color.White),
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.AutoMirrored.Filled.ReceiptLong, contentDescription = null, tint = GpowerBlue)
                        Spacer(Modifier.width(8.dp))
                        Text("Store & Receipt Settings", fontWeight = FontWeight.Bold, fontSize = 15.sp, color = GpowerNavy)
                    }
                    Text(
                        text = "Synced across Desktop, Web, and this Android terminal.",
                        fontSize = 12.sp,
                        color = Color(0xFF64748B),
                    )

                    OutlinedTextField(
                        value = sStoreName,
                        onValueChange = { sStoreName = it },
                        label = { Text("Store Name") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = sStoreAddress,
                        onValueChange = { sStoreAddress = it },
                        label = { Text("Store Address / Phone") },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = sReceiptFooter,
                        onValueChange = { sReceiptFooter = it },
                        label = { Text("Receipt Footer Message") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = sReceiptDisclaimer,
                        onValueChange = { sReceiptDisclaimer = it },
                        label = { Text("Receipt Disclaimer (optional)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )

                    Text("Store Name Size (Receipt)", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    SizeChipRow(selected = sStoreNameSize, onSelect = { sStoreNameSize = it })

                    Text("Grand Total Size (Receipt)", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    SizeChipRow(selected = sTotalSize, onSelect = { sTotalSize = it })

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("Receipt Paper:", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        FilterChip(selected = sPaperWidth == 58, onClick = { sPaperWidth = 58 }, label = { Text("58mm") })
                        FilterChip(selected = sPaperWidth == 80, onClick = { sPaperWidth = 80 }, label = { Text("80mm") })
                    }

                    HorizontalDivider(color = Color(0xFFF1F5F9))

                    ToggleRow("Show Date & Time", sShowDateTime) { sShowDateTime = it }
                    ToggleRow("Show Cashier / Seller", sShowSeller) { sShowSeller = it }
                    ToggleRow("Show Customer Name", sShowCustomer) { sShowCustomer = it }
                    ToggleRow("Show Discount Line", sShowDiscount) { sShowDiscount = it }
                    ToggleRow("Show Payment Breakdown", sShowPaymentMethod) { sShowPaymentMethod = it }
                    ToggleRow("Auto-Cut Paper After Print", sAutoCut) { sAutoCut = it }

                    Button(
                        enabled = !busy,
                        onClick = {
                            controller.saveStoreSettings(buildMergedStoreSettings())
                        },
                        modifier = Modifier.fillMaxWidth(),
                        colors = ButtonDefaults.buttonColors(containerColor = GpowerBlue),
                    ) {
                        Icon(Icons.Default.Save, contentDescription = null)
                        Spacer(Modifier.width(6.dp))
                        Text(if (busy) "Saving..." else "Save Store & Receipt Settings")
                    }
                }
            }

            // ---- Alert Settings (SUPER ADMIN ONLY) ----
            Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = Color.White),
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Default.NotificationsActive, contentDescription = null, tint = GpowerAmber)
                        Spacer(Modifier.width(8.dp))
                        Text("Alert Settings", fontWeight = FontWeight.Bold, fontSize = 15.sp, color = GpowerNavy)
                    }
                    Text(
                        text = "Store Timezone & Low Stock Threshold apply across Web, Desktop, and Z108 handhelds right away.",
                        fontSize = 11.sp,
                        color = Color(0xFF64748B),
                    )

                    Text("Store Timezone", fontWeight = FontWeight.SemiBold, fontSize = 13.sp, color = GpowerNavy)
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        STORE_TIMEZONE_PRESETS.forEach { (tzId, label) ->
                            FilterChip(
                                selected = sTimezone == tzId,
                                onClick = { sTimezone = tzId },
                                label = { Text(label, fontSize = 11.sp) },
                            )
                        }
                    }
                    Text(
                        text = "Store clock preview: ${currentDateTimeDisplay(sTimezone)} ($sTimezone)",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = GpowerBlue,
                    )

                    OutlinedTextField(
                        value = sLowStockThreshold,
                        onValueChange = { sLowStockThreshold = it },
                        label = { Text("Low Stock Alert Threshold (cartons)") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    ToggleRow("Low Stock Inventory Alerts", sInvAlerts) { sInvAlerts = it }
                    ToggleRow("New Sale Notification Alerts", sSaleAlerts) { sSaleAlerts = it }

                    OutlinedTextField(
                        value = sAlertEmail,
                        onValueChange = { sAlertEmail = it },
                        label = { Text("Alert Email Address") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = sAlertTelegram,
                        onValueChange = { sAlertTelegram = it },
                        label = { Text("Alert Telegram Chat ID / Handle") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )

                    Button(
                        enabled = !busy,
                        onClick = {
                            controller.saveStoreSettings(buildMergedStoreSettings())
                        },
                        modifier = Modifier.fillMaxWidth(),
                        colors = ButtonDefaults.buttonColors(containerColor = GpowerAmber),
                    ) {
                        Icon(Icons.Default.Save, contentDescription = null)
                        Spacer(Modifier.width(6.dp))
                        Text(if (busy) "Saving..." else "Save Alert Settings")
                    }
                }
            }

            // ---- Standalone Direct Database ----
            Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = Color.White),
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Default.Dns, contentDescription = null, tint = GpowerEmerald)
                            Spacer(Modifier.width(8.dp))
                            Text("Standalone Direct Database", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                        }
                        Switch(
                            checked = directDbEnabled,
                            onCheckedChange = {
                                directDbEnabled = it
                                controller.setDirectDbEnabled(it)
                            },
                        )
                    }

                    Text(
                        text = if (controller.isDirectDbConfigured()) {
                            "Connected directly to your shared database — works even when your Shop PC and web server are completely off."
                        } else {
                            "Not configured yet. Paste your database link below to run fully standalone."
                        },
                        fontSize = 12.sp,
                        color = Color(0xFF475569),
                    )

                    Text(
                        text = "Active Mode: ${activeServer.endpoint?.name ?: "Offline Mode"} (${if (activeServer.isOnline) "${activeServer.latencyMs}ms" else "Working Offline"})",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        color = if (activeServer.isOnline) GpowerEmerald else GpowerAmber,
                    )

                    OutlinedTextField(
                        value = directDbUriInput,
                        onValueChange = { directDbUriInput = it },
                        label = {
                            Text(
                                if (controller.isDirectDbConfigured()) {
                                    "Replace DB Link (leave blank to keep current)"
                                } else {
                                    "Database Connection Link"
                                }
                            )
                        },
                        placeholder = { Text("mongodb://... or mongodb+srv://...") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        OutlinedButton(
                            onClick = { controller.testDirectDb() },
                            modifier = Modifier.weight(1f),
                        ) {
                            Icon(Icons.Default.Refresh, contentDescription = null)
                            Spacer(Modifier.width(4.dp))
                            Text("Test Direct DB", fontSize = 12.sp)
                        }
                        Button(
                            onClick = {
                                if (directDbUriInput.isNotBlank()) {
                                    controller.saveDirectMongoUriOverride(directDbUriInput)
                                    directDbUriInput = ""
                                } else {
                                    controller.testDirectDb()
                                }
                            },
                            modifier = Modifier.weight(1f),
                            colors = ButtonDefaults.buttonColors(containerColor = GpowerEmerald),
                        ) {
                            Text("Save DB Link", fontSize = 12.sp)
                        }
                    }
                }
            }

            // ---- Optional Backup Connections ----
            Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = Color.White),
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Default.Dns, contentDescription = null, tint = GpowerBlue)
                            Spacer(Modifier.width(8.dp))
                            Text("Optional Backup Connections", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                        }
                        OutlinedButton(onClick = { controller.testAllServers() }) {
                            Icon(Icons.Default.Refresh, contentDescription = null)
                            Spacer(Modifier.width(4.dp))
                            Text("Test All", fontSize = 12.sp)
                        }
                    }

                    Text(
                        text = "Used automatically if Direct Database is turned off or internet drops while Shop PC Wi-Fi is active.",
                        fontSize = 12.sp,
                        color = Color(0xFF64748B),
                    )

                    servers.forEachIndexed { idx, ep ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = "#${idx + 1} ${ep.name}",
                                    fontWeight = FontWeight.SemiBold,
                                    fontSize = 13.sp,
                                )
                                Text(
                                    text = ep.url,
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 11.sp,
                                    color = Color(0xFF64748B),
                                )
                                if (ep.isOnline != null) {
                                    Text(
                                        text = if (ep.isOnline) "Online (${ep.lastLatencyMs ?: 0}ms)" else "Offline",
                                        fontSize = 11.sp,
                                        color = if (ep.isOnline) GpowerEmerald else GpowerRed,
                                        fontWeight = FontWeight.Bold,
                                    )
                                }
                            }
                            IconButton(onClick = {
                                controller.saveServers(servers.filterNot { it.id == ep.id })
                            }) {
                                Icon(Icons.Default.Delete, contentDescription = "Remove", tint = GpowerRed)
                            }
                        }
                        HorizontalDivider()
                    }

                    Text("Add Backup Connection", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        listOf(
                            "local-pc" to "Shop PC",
                            "cloudflare" to "Remote PC",
                            "vps" to "Cloud Server",
                            "vercel" to "Web Backup",
                        ).forEach { (k, label) ->
                            FilterChip(
                                selected = newServerType == k,
                                onClick = { newServerType = k },
                                label = { Text(label, fontSize = 11.sp) },
                            )
                        }
                    }
                    OutlinedTextField(
                        value = newServerName,
                        onValueChange = { newServerName = it },
                        label = { Text("Label (e.g. Shop PC or Web Backup)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = newServerUrl,
                        onValueChange = { newServerUrl = it },
                        label = { Text("Web Address (https://... or http://192.168...)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Button(
                        onClick = {
                            val cleanUrl = newServerUrl.trim().trimEnd('/')
                            if (cleanUrl.isBlank()) return@Button
                            if (!FailoverApiClient.isValidHttpUrl(cleanUrl)) {
                                controller.showToast("Enter a valid http:// or https:// server address")
                                return@Button
                            }
                            val nextList = servers + ServerEndpoint(
                                id = "srv-${UUID.randomUUID().toString().take(6)}",
                                name = newServerName.trim().ifBlank { newServerType.uppercase() },
                                url = cleanUrl,
                                type = newServerType,
                                priority = servers.size + 1,
                                enabled = true,
                            )
                            controller.saveServers(nextList)
                            newServerName = ""
                            newServerUrl = ""
                            controller.showToast("Backup connection added")
                        },
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Icon(Icons.Default.Add, contentDescription = null)
                        Spacer(Modifier.width(6.dp))
                        Text("Add Backup Connection")
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        OutlinedButton(
                            onClick = { controller.syncServersFromCloud() },
                            modifier = Modifier.weight(1f),
                        ) {
                            Text("Pull Saved List", fontSize = 12.sp)
                        }
                        Button(
                            onClick = { controller.pushServersToCloud() },
                            modifier = Modifier.weight(1f),
                            colors = ButtonDefaults.buttonColors(containerColor = GpowerEmerald),
                        ) {
                            Text("Sync to All Devices", fontSize = 12.sp)
                        }
                    }
                }
            }
        }

        // ---- Z108 Built-in Thermal Printer ----
        Card(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            colors = CardDefaults.cardColors(containerColor = Color.White),
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.Print, contentDescription = null, tint = GpowerBlue)
                    Spacer(Modifier.width(8.dp))
                    Text("Z108 Built-in Thermal Printer", fontWeight = FontWeight.Bold, fontSize = 16.sp)
                }

                if (!bluetoothGranted) {
                    Surface(
                        shape = RoundedCornerShape(10.dp),
                        color = Color(0xFFFEE2E2),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(
                            modifier = Modifier.padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text(
                                text = "Nearby Devices permission is OFF — Android blocks the Z108 built-in printer until this is allowed.",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = GpowerRed,
                            )
                            Button(
                                onClick = onRequestBluetoothPermission,
                                colors = ButtonDefaults.buttonColors(containerColor = GpowerRed),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Icon(Icons.Default.Bluetooth, contentDescription = null)
                                Spacer(Modifier.width(6.dp))
                                Text("Grant Printer Bluetooth Permission")
                            }
                        }
                    }
                }

                if (canManagePrinters) {
                    OutlinedTextField(
                        value = printerMac,
                        onValueChange = {
                            printerMac = it
                            controller.updatePrinterConfig(controller.sessionStore.printerName, it)
                        },
                        label = { Text("Bluetooth Printer MAC (Z108 default: 66:11:22:33:44:55)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )

                    if (pairedPrinters.isNotEmpty()) {
                        Text("Paired Bluetooth Devices:", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            pairedPrinters.forEach { p ->
                                FilterChip(
                                    selected = printerMac.equals(p.address, ignoreCase = true),
                                    onClick = {
                                        if (controller.updatePrinterConfig(p.name, p.address)) {
                                            printerMac = p.address
                                            controller.showToast("Selected printer: ${p.name}")
                                        }
                                    },
                                    label = { Text(p.name, fontSize = 11.sp) },
                                )
                            }
                        }
                    }

                    if (session?.isSuperAdmin == true) {
                        ToggleRow("Auto-Print After Checkout", autoPrint) {
                            autoPrint = it
                            controller.sessionStore.autoPrintReceipts = it
                        }
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("Paper Width:", fontSize = 13.sp)
                        FilterChip(
                            selected = paperWidth == 58,
                            onClick = {
                                paperWidth = 58
                                controller.updateLocalPaperWidth(58)
                            },
                            label = { Text("58mm (Z108)") },
                        )
                        FilterChip(
                            selected = paperWidth == 80,
                            onClick = {
                                paperWidth = 80
                                controller.updateLocalPaperWidth(80)
                            },
                            label = { Text("80mm") },
                        )
                    }
                } else {
                    Text(
                        text = "Printer: ${controller.sessionStore.printerName} (${paperWidth}mm). Contact a Super Admin to change printer settings.",
                        fontSize = 12.sp,
                        color = Color(0xFF64748B),
                    )
                }

                Button(
                    enabled = !isPrinting,
                    onClick = {
                        if (!bluetoothGranted) {
                            onRequestBluetoothPermission()
                        } else {
                            controller.printTestReceipt()
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.buttonColors(containerColor = GpowerEmerald),
                ) {
                    Icon(Icons.Default.Print, contentDescription = null)
                    Spacer(Modifier.width(6.dp))
                    Text(if (isPrinting) "Printing..." else "Print Z108 Test Receipt")
                }
            }
        }

        // ---- Z108 Dual Screen (480x480) & NFC Hardware ----
        Card(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            colors = CardDefaults.cardColors(containerColor = Color.White),
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.Tv, contentDescription = null, tint = GpowerBlue)
                    Spacer(Modifier.width(8.dp))
                    Text("Dual Screen & NFC Hardware", fontWeight = FontWeight.Bold, fontSize = 16.sp)
                }

                Text(
                    text = if (displayInfo.detected) {
                        "Customer Screen: ${displayInfo.name} (${displayInfo.width}x${displayInfo.height}, id=${displayInfo.displayId}) — ${if (displayInfo.active) "ACTIVE" else "Standby"}"
                    } else {
                        "Customer Screen: No secondary display detected on this device"
                    },
                    fontSize = 13.sp,
                    color = if (displayInfo.detected) GpowerEmerald else Color.Gray,
                )

                OutlinedButton(
                    onClick = { controller.testCustomerDisplay() },
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("Test 480x480 Customer Screen")
                }

                HorizontalDivider()

                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.Contactless, contentDescription = null, tint = GpowerBlue)
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = when {
                            !nfcStatus.supported -> "NFC Hardware: Not present"
                            nfcStatus.enabled -> "NFC Hardware: Enabled (card presence check only)"
                            else -> "NFC Hardware: Supported (enable in Android Settings)"
                        },
                        fontSize = 13.sp,
                        color = if (nfcStatus.enabled) GpowerEmerald else GpowerAmber,
                    )
                }

                HorizontalDivider()

                Text("Moniepoint Card Terminal", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                Text(
                    text = "Enter the Terminal ID of the Moniepoint POS sitting next to this Z108 to push card charges directly from checkout.",
                    fontSize = 12.sp,
                    color = Color(0xFF64748B),
                )
                OutlinedTextField(
                    value = moniepointTerminalDraft,
                    onValueChange = { moniepointTerminalDraft = it },
                    label = { Text("Moniepoint Terminal ID (e.g. 2003XDS9)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                Button(
                    onClick = { controller.saveMoniepointTerminalId(moniepointTerminalDraft) },
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("Save Moniepoint Terminal ID")
                }
            }
        }

        // ---- App Updates & Account ----
        Card(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            colors = CardDefaults.cardColors(containerColor = Color.White),
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.SystemUpdate, contentDescription = null, tint = GpowerBlue)
                    Spacer(Modifier.width(8.dp))
                    Text("App Updates & Account", fontWeight = FontWeight.Bold, fontSize = 16.sp)
                }

                Text("Signed in: ${session?.displayName ?: ""} (${session?.role ?: ""})", fontSize = 13.sp)
                Text("Android POS Version: v${BuildConfig.VERSION_NAME}", fontSize = 12.sp, color = Color.Gray)

                if (updateState.message.isNotBlank()) {
                    Text(updateState.message, fontSize = 12.sp, color = GpowerBlue, fontWeight = FontWeight.SemiBold)
                }
                if (updateState.status == "downloading") {
                    LinearProgressIndicator(
                        progress = { updateState.progressPercent / 100f },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }

                val isUpdateBusy = updateState.status == "checking" || updateState.status == "downloading"
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        enabled = !isUpdateBusy,
                        onClick = { controller.checkAppUpdate(silent = false) },
                        modifier = Modifier.weight(1f),
                    ) {
                        Text(if (updateState.status == "checking") "Checking..." else "Check Updates")
                    }
                    if (updateState.status == "available" || updateState.status == "ready") {
                        Button(
                            enabled = !isUpdateBusy,
                            onClick = { controller.installAppUpdate() },
                            modifier = Modifier.weight(1f),
                            colors = ButtonDefaults.buttonColors(containerColor = GpowerEmerald),
                        ) {
                            Text("Install v${updateState.latestVersion}")
                        }
                    }
                }

                Spacer(Modifier.height(4.dp))
                Button(
                    onClick = { controller.logout() },
                    modifier = Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.buttonColors(containerColor = GpowerRed),
                ) {
                    Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = null)
                    Spacer(Modifier.width(6.dp))
                    Text("Sign Out")
                }
            }
        }
    }
}

@Composable
private fun ToggleRow(label: String, checked: Boolean, onToggle: (Boolean) -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, fontSize = 13.sp, color = GpowerNavy)
        Switch(checked = checked, onCheckedChange = onToggle)
    }
}

@Composable
private fun SizeChipRow(selected: Int, onSelect: (Int) -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        listOf(0 to "Normal", 1 to "Tall", 2 to "Wide", 3 to "Large").forEach { (code, label) ->
            FilterChip(
                selected = selected == code,
                onClick = { onSelect(code) },
                label = { Text(label, fontSize = 11.sp) },
            )
        }
    }
}
