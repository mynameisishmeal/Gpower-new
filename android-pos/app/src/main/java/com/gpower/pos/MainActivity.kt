package com.gpower.pos

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.PointOfSale
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gpower.pos.hardware.BarcodeScannerActivity
import com.gpower.pos.hardware.CustomerDisplayManager
import com.gpower.pos.ui.PosController
import com.gpower.pos.ui.screens.InventoryScreen
import com.gpower.pos.ui.screens.LoginScreen
import com.gpower.pos.ui.screens.PosScreen
import com.gpower.pos.ui.screens.SalesHistoryScreen
import com.gpower.pos.ui.screens.SettingsScreen
import com.gpower.pos.ui.theme.GpowerAmber
import com.gpower.pos.ui.theme.GpowerEmerald
import com.gpower.pos.ui.theme.GpowerNavy
import com.gpower.pos.ui.theme.GpowerPosTheme

class MainActivity : ComponentActivity() {
    private lateinit var customerDisplay: CustomerDisplayManager
    private lateinit var controller: PosController

    // USB/HID hardware barcode scanner buffer (captures rapid keystrokes ending with Enter)
    private val hidBuffer = StringBuilder()
    private var lastHidKeyAt = 0L

    private val bluetoothPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) {
        controller.refreshPairedPrinters()
    }

    private val barcodeScannerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            val scanned = result.data?.getStringExtra(BarcodeScannerActivity.EXTRA_BARCODE)
            if (!scanned.isNullOrBlank()) {
                controller.handleBarcodeScanned(scanned)
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        customerDisplay = CustomerDisplayManager(this)
        controller = PosController(this, customerDisplay)

        // Request Android 12+/14 Bluetooth permissions once so silent Z108 printing works immediately
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            bluetoothPermissionLauncher.launch(
                arrayOf(
                    Manifest.permission.BLUETOOTH_CONNECT,
                    Manifest.permission.BLUETOOTH_SCAN,
                )
            )
        }

        setContent {
            GpowerPosTheme {
                GpowerPosApp(
                    controller = controller,
                    onShowToast = { msg ->
                        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
                    },
                    onOpenCameraScanner = {
                        barcodeScannerLauncher.launch(Intent(this, BarcodeScannerActivity::class.java))
                    },
                )
            }
        }
    }

    override fun onResume() {
        super.onResume()
        customerDisplay.start()
        controller.nfc.refreshHardwareState()
    }

    override fun onDestroy() {
        super.onDestroy()
        controller.destroy()
    }

    /**
     * Captures external USB/Bluetooth HID laser barcode scanners when no text field is focused
     * (rapid burst of digits/letters ending in Enter).
     */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN && currentFocus == null) {
            val now = System.currentTimeMillis()
            if (now - lastHidKeyAt > 250L) {
                hidBuffer.setLength(0)
            }
            lastHidKeyAt = now

            if (event.keyCode == KeyEvent.KEYCODE_ENTER && hidBuffer.length >= 6) {
                val scanned = hidBuffer.toString().trim()
                hidBuffer.setLength(0)
                controller.handleBarcodeScanned(scanned)
                return true
            }
            val ch = event.unicodeChar
            if (ch in 32..126) {
                hidBuffer.append(ch.toChar())
            }
        }
        return super.dispatchKeyEvent(event)
    }
}

@Composable
private fun GpowerPosApp(
    controller: PosController,
    onShowToast: (String) -> Unit,
    onOpenCameraScanner: () -> Unit,
) {
    val session by controller.session.collectAsState()
    val activeServer by controller.activeServer.collectAsState()
    val syncStatus by controller.syncStatus.collectAsState()
    val displayInfo by controller.secondaryDisplayInfo.collectAsState()
    val toastMsg by controller.toastMessage.collectAsState()

    var currentTab by remember { mutableStateOf("sell") }

    LaunchedEffect(toastMsg) {
        if (toastMsg != null) {
            onShowToast(toastMsg!!)
            controller.clearToast()
        }
    }

    if (session == null) {
        LoginScreen(controller)
        return
    }

    Scaffold(
        topBar = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(GpowerNavy)
                    .padding(horizontal = 12.dp, vertical = 8.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "GPOWER POS",
                        color = Color.White,
                        fontWeight = FontWeight.ExtraBold,
                        fontSize = 15.sp,
                    )

                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        // Clean status badge: Super Admins see server label + latency; regular staff see Online / Offline
                        Surface(
                            shape = RoundedCornerShape(999.dp),
                            color = if (activeServer.isOnline) Color(0xFF064E3B) else Color(0xFF78350F),
                        ) {
                            val label = if (activeServer.isOnline) {
                                if (session?.isSuperAdmin == true) {
                                    "${activeServer.endpoint?.name ?: "Online"} (${activeServer.latencyMs}ms)"
                                } else {
                                    "Online"
                                }
                            } else {
                                "Offline"
                            }
                            Text(
                                text = label,
                                color = if (activeServer.isOnline) Color(0xFF6EE7B7) else Color(0xFFFDE68A),
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp),
                            )
                        }

                        if (syncStatus.pendingCount > 0 || syncStatus.failedCount > 0) {
                            Surface(
                                shape = RoundedCornerShape(999.dp),
                                color = GpowerAmber,
                            ) {
                                Text(
                                    text = "Queue: ${syncStatus.pendingCount + syncStatus.failedCount}",
                                    color = Color.White,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Bold,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                                )
                            }
                        }

                        if (displayInfo.detected) {
                            Surface(
                                shape = RoundedCornerShape(999.dp),
                                color = Color(0xFF1E3A8A),
                            ) {
                                Text(
                                    text = "2nd Screen",
                                    color = Color(0xFF93C5FD),
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.Bold,
                                    modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp),
                                )
                            }
                        }
                    }
                }
            }
        },
        bottomBar = {
            NavigationBar(containerColor = Color.White) {
                NavigationBarItem(
                    selected = currentTab == "sell",
                    onClick = { currentTab = "sell" },
                    icon = { Icon(Icons.Default.PointOfSale, contentDescription = null) },
                    label = { Text("Sell") },
                )
                NavigationBarItem(
                    selected = currentTab == "inventory",
                    onClick = { currentTab = "inventory" },
                    icon = { Icon(Icons.Default.Inventory2, contentDescription = null) },
                    label = { Text("Barcodes") },
                )
                NavigationBarItem(
                    selected = currentTab == "history",
                    onClick = {
                        currentTab = "history"
                        controller.loadSalesHistory()
                    },
                    icon = { Icon(Icons.Default.History, contentDescription = null) },
                    label = { Text("History") },
                )
                NavigationBarItem(
                    selected = currentTab == "settings",
                    onClick = { currentTab = "settings" },
                    icon = { Icon(Icons.Default.Settings, contentDescription = null) },
                    label = { Text("Settings") },
                )
            }
        },
    ) { innerPadding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
        ) {
            when (currentTab) {
                "sell" -> PosScreen(controller, onOpenCameraScanner)
                "inventory" -> InventoryScreen(controller)
                "history" -> SalesHistoryScreen(controller)
                "settings" -> SettingsScreen(controller)
            }
        }
    }
}
