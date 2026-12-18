package com.gpower.pos.ui.screens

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
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Contactless
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Dns
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.Print
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.SystemUpdate
import androidx.compose.material.icons.filled.Tv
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
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gpower.pos.BuildConfig
import com.gpower.pos.data.model.ServerEndpoint
import com.gpower.pos.ui.PosController
import com.gpower.pos.ui.theme.GpowerAmber
import com.gpower.pos.ui.theme.GpowerBlue
import com.gpower.pos.ui.theme.GpowerEmerald
import com.gpower.pos.ui.theme.GpowerNavy
import com.gpower.pos.ui.theme.GpowerRed
import java.util.UUID

@Composable
fun SettingsScreen(controller: PosController) {
    val session by controller.session.collectAsState()
    val servers by controller.servers.collectAsState()
    val activeServer by controller.activeServer.collectAsState()
    val displayInfo by controller.secondaryDisplayInfo.collectAsState()
    val nfcStatus by controller.nfcStatus.collectAsState()
    val pairedPrinters by controller.pairedPrinters.collectAsState()
    val updateState by controller.updateState.collectAsState()

    var newServerName by remember { mutableStateOf("") }
    var newServerUrl by remember { mutableStateOf("") }
    var newServerType by remember { mutableStateOf("local-pc") }

    var directDbEnabled by remember { mutableStateOf(controller.sessionStore.directDbEnabled) }
    var directDbUriInput by remember { mutableStateOf("") }

    var printerMac by remember { mutableStateOf(controller.sessionStore.printerMac) }
    var autoPrint by remember { mutableStateOf(controller.sessionStore.autoPrintReceipts) }
    var paperWidth by remember { mutableStateOf(controller.sessionStore.paperWidthMm) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // ---- Standalone Direct Database & Backup Servers (SUPER ADMIN ONLY) ----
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
                            "Connected directly to your shared MongoDB database — works even when your Shop PC and web server are completely off."
                        } else {
                            "Not configured yet. Paste your MongoDB connection string below to run fully standalone."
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
                                    "Replace DB Connection String (leave blank to keep current)"
                                } else {
                                    "MongoDB Connection String"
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
                            Text("Optional Backup Servers", fontWeight = FontWeight.Bold, fontSize = 15.sp)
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
                                    text = "#${idx + 1} ${ep.name} [${ep.type}]",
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

                    Text("Add Failover Server", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf(
                            "local-pc" to "PC LAN",
                            "cloudflare" to "Cloudflare",
                            "vps" to "VPS",
                            "vercel" to "Vercel",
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
                        label = { Text("Label (e.g. Cloudflare Tunnel or Vercel Cloud)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = newServerUrl,
                        onValueChange = { newServerUrl = it },
                        label = { Text("URL (e.g. https://pos.yourdomain.com or https://...vercel.app)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Button(
                        onClick = {
                            if (newServerUrl.isNotBlank()) {
                                val nextList = servers + ServerEndpoint(
                                    id = "srv-${UUID.randomUUID().toString().take(6)}",
                                    name = newServerName.ifBlank { newServerType.uppercase() },
                                    url = newServerUrl.trim().trimEnd('/'),
                                    type = newServerType,
                                    priority = servers.size + 1,
                                    enabled = true,
                                )
                                controller.saveServers(nextList)
                                newServerName = ""
                                newServerUrl = ""
                                controller.showToast("Failover server added — tap Sync to All Devices to publish")
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Icon(Icons.Default.Add, contentDescription = null)
                        Spacer(Modifier.width(6.dp))
                        Text("Add Server to Failover Chain")
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        OutlinedButton(
                            onClick = { controller.syncServersFromCloud() },
                            modifier = Modifier.weight(1f),
                        ) {
                            Text("Pull Latest URLs", fontSize = 12.sp)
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

                OutlinedTextField(
                    value = printerMac,
                    onValueChange = {
                        printerMac = it
                        controller.sessionStore.printerMac = it
                    },
                    label = { Text("Bluetooth Printer MAC (Z108 default: 66:11:22:33:44:55)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )

                if (pairedPrinters.isNotEmpty()) {
                    Text("Paired Bluetooth Devices:", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        pairedPrinters.take(3).forEach { p ->
                            FilterChip(
                                selected = printerMac.equals(p.address, ignoreCase = true),
                                onClick = {
                                    printerMac = p.address
                                    controller.sessionStore.printerMac = p.address
                                    controller.sessionStore.printerName = p.name
                                    controller.showToast("Selected printer: ${p.name}")
                                },
                                label = { Text(p.name, fontSize = 11.sp) },
                            )
                        }
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Auto-Print After Checkout", fontSize = 14.sp)
                    Switch(
                        checked = autoPrint,
                        onCheckedChange = {
                            autoPrint = it
                            controller.sessionStore.autoPrintReceipts = it
                        },
                    )
                }

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Paper Width:", fontSize = 13.sp)
                    FilterChip(
                        selected = paperWidth == 58,
                        onClick = {
                            paperWidth = 58
                            controller.sessionStore.paperWidthMm = 58
                        },
                        label = { Text("58mm (Z108)") },
                    )
                    FilterChip(
                        selected = paperWidth == 80,
                        onClick = {
                            paperWidth = 80
                            controller.sessionStore.paperWidthMm = 80
                        },
                        label = { Text("80mm") },
                    )
                }

                Button(
                    onClick = { controller.printTestReceipt() },
                    modifier = Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.buttonColors(containerColor = GpowerEmerald),
                ) {
                    Icon(Icons.Default.Print, contentDescription = null)
                    Spacer(Modifier.width(6.dp))
                    Text("Print Z108 Test Receipt")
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
                            nfcStatus.enabled -> "NFC Hardware: Enabled & Ready for Tap-to-Pay"
                            else -> "NFC Hardware: Supported (enable in Android Settings)"
                        },
                        fontSize = 13.sp,
                        color = if (nfcStatus.enabled) GpowerEmerald else GpowerAmber,
                    )
                }
            }
        }

        // ---- GitHub Releases APK Auto-Updater & Account ----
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

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        onClick = { controller.checkAppUpdate() },
                        modifier = Modifier.weight(1f),
                    ) {
                        Text("Check Updates")
                    }
                    if (updateState.status == "available") {
                        Button(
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
