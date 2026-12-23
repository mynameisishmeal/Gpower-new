package com.gpower.pos

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.KeyEvent
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.AccountBalanceWallet
import androidx.compose.material.icons.filled.Analytics
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.ManageAccounts
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.filled.PointOfSale
import androidx.compose.material.icons.filled.RequestQuote
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.SystemUpdate
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.NavigationDrawerItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gpower.pos.data.model.UserSession
import com.gpower.pos.hardware.BarcodeScannerActivity
import com.gpower.pos.hardware.CustomerDisplayManager
import com.gpower.pos.ui.PosController
import com.gpower.pos.ui.screens.AnalyticsScreen
import com.gpower.pos.ui.screens.CreditsScreen
import com.gpower.pos.ui.screens.CustomersScreen
import com.gpower.pos.ui.screens.DashboardScreen
import com.gpower.pos.ui.screens.ExpensesScreen
import com.gpower.pos.ui.screens.InventoryScreen
import com.gpower.pos.ui.screens.LoginScreen
import com.gpower.pos.ui.screens.PosScreen
import com.gpower.pos.ui.screens.SalesHistoryScreen
import com.gpower.pos.ui.screens.SettingsScreen
import com.gpower.pos.ui.screens.UsersScreen
import com.gpower.pos.ui.theme.GpowerAmber
import com.gpower.pos.ui.theme.GpowerBlue
import com.gpower.pos.ui.theme.GpowerEmerald
import com.gpower.pos.ui.theme.GpowerNavy
import com.gpower.pos.ui.theme.GpowerPosTheme
import com.gpower.pos.ui.theme.GpowerRed
import kotlinx.coroutines.launch
import java.util.Locale

class MainActivity : ComponentActivity() {
    private lateinit var customerDisplay: CustomerDisplayManager
    private lateinit var controller: PosController

    // USB/HID hardware barcode scanner buffer (captures rapid keystrokes ending with Enter)
    private val hidBuffer = StringBuilder()
    private var lastHidKeyAt = 0L
    @Volatile
    private var activeRoute: String = "settings"

    private val bluetoothPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        controller.refreshPairedPrinters()
        val granted = grants.values.any { it } || controller.printer.hasBluetoothPermission()
        if (!granted && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            !shouldShowRequestPermissionRationale(Manifest.permission.BLUETOOTH_CONNECT)
        ) {
            // Permanently denied: guide straight to App Permissions so user can enable Nearby Devices
            val intent = Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", packageName, null)
            )
            startActivity(intent)
        }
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

    private fun requestBluetoothPermissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            bluetoothPermissionLauncher.launch(
                arrayOf(
                    Manifest.permission.BLUETOOTH_CONNECT,
                    Manifest.permission.BLUETOOTH_SCAN,
                )
            )
        } else {
            controller.refreshPairedPrinters()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        customerDisplay = CustomerDisplayManager(this)
        controller = PosController(this, customerDisplay)

        // Request Android 12+/14 Bluetooth permissions once so silent Z108 printing works immediately
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !controller.printer.hasBluetoothPermission()) {
            requestBluetoothPermissions()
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
                    onRequestBluetoothPermission = {
                        requestBluetoothPermissions()
                    },
                    onRouteChanged = { route ->
                        activeRoute = route
                    },
                )
            }
        }
    }

    override fun onResume() {
        super.onResume()
        customerDisplay.start()
        controller.nfc.refreshHardwareState()
        controller.refreshPairedPrinters()
        controller.checkAppUpdate(silent = true)
    }

    override fun onPause() {
        super.onPause()
        customerDisplay.stop()
        controller.nfc.stopCardTapListener(this)
    }

    override fun onDestroy() {
        super.onDestroy()
        controller.destroy()
    }

    /**
     * Captures external USB/Bluetooth HID laser barcode scanners when no text field is focused
     * (rapid burst of digits/letters ending in Enter). Only active on the Sell POS screen
     * for users permitted to sell.
     */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val canScanToCart = controller.session.value?.hasPermission("canSell") == true && activeRoute == "sell"
        if (canScanToCart && event.action == KeyEvent.ACTION_DOWN && currentFocus == null) {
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

private data class DrawerNavItem(
    val route: String,
    val label: String,
    val icon: ImageVector,
    val allowed: (UserSession) -> Boolean,
)

private val ALL_NAV_ITEMS = listOf(
    DrawerNavItem("dashboard", "Dashboard", Icons.Default.Dashboard) { it.hasPermission("canViewDashboard") },
    DrawerNavItem("sell", "Sell POS", Icons.Default.PointOfSale) { it.hasPermission("canSell") },
    DrawerNavItem("history", "Sales & Receipts", Icons.Default.History) { it.hasPermission("canViewSales") || it.hasPermission("canManageReceipts") },
    DrawerNavItem("inventory", "Stock & Products", Icons.Default.Inventory2) { it.hasPermission("canViewInventory") || it.hasPermission("canManageInventory") },
    DrawerNavItem("customers", "Customers", Icons.Default.People) { it.hasPermission("canViewCustomers") || it.hasPermission("canManageCustomers") },
    DrawerNavItem("credits", "Credits (Debtors)", Icons.Default.RequestQuote) { it.hasPermission("canViewFinance") || it.hasPermission("canManageFinance") },
    DrawerNavItem("expenses", "Expenses", Icons.Default.AccountBalanceWallet) { it.hasPermission("canViewFinance") || it.hasPermission("canManageFinance") },
    DrawerNavItem("analytics", "Analytics & Reports", Icons.Default.Analytics) { it.hasPermission("canViewAnalytics") },
    DrawerNavItem("users", "Users & Permissions", Icons.Default.ManageAccounts) { it.hasPermission("canManageUsers") },
    DrawerNavItem("settings", "Settings & Hardware", Icons.Default.Settings) { true },
)

private fun defaultRouteFor(user: UserSession): String {
    return when {
        user.hasPermission("canViewDashboard") -> "dashboard"
        user.hasPermission("canSell") -> "sell"
        else -> ALL_NAV_ITEMS.firstOrNull { it.allowed(user) }?.route ?: "settings"
    }
}

private fun routeTitle(route: String): String = when (route) {
    "dashboard" -> "Dashboard"
    "sell" -> "Sell POS"
    "history" -> "Sales & Receipts"
    "inventory" -> "Stock & Products"
    "customers" -> "Customers"
    "credits" -> "Credits"
    "expenses" -> "Expenses"
    "analytics" -> "Analytics"
    "users" -> "Staff & Roles"
    "settings" -> "Settings"
    else -> "Gpower CRM"
}

@Composable
private fun GpowerPosApp(
    controller: PosController,
    onShowToast: (String) -> Unit,
    onOpenCameraScanner: () -> Unit,
    onRequestBluetoothPermission: () -> Unit,
    onRouteChanged: (String) -> Unit,
) {
    val session by controller.session.collectAsState()
    val storeSettings by controller.storeSettings.collectAsState()
    val activeServer by controller.activeServer.collectAsState()
    val syncStatus by controller.syncStatus.collectAsState()
    val displayInfo by controller.secondaryDisplayInfo.collectAsState()
    val toastMsg by controller.toastMessage.collectAsState()
    val updateState by controller.updateState.collectAsState()
    val updateDismissed by controller.updateBannerDismissed.collectAsState()

    val drawerState = rememberDrawerState(initialValue = DrawerValue.Closed)
    val drawerScope = rememberCoroutineScope()

    var currentRoute by rememberSaveable { mutableStateOf(session?.let { defaultRouteFor(it) } ?: "settings") }
    var lastUserId by rememberSaveable { mutableStateOf(session?.id ?: "") }

    LaunchedEffect(session) {
        val user = session
        if (user == null) {
            lastUserId = ""
            onRouteChanged("login")
            return@LaunchedEffect
        }
        if (user.id != lastUserId) {
            lastUserId = user.id
            currentRoute = defaultRouteFor(user)
        } else {
            val allowedCurrent = ALL_NAV_ITEMS.firstOrNull { it.route == currentRoute }?.allowed?.invoke(user) == true
            if (!allowedCurrent) {
                currentRoute = defaultRouteFor(user)
            }
        }
    }

    LaunchedEffect(currentRoute, session != null) {
        onRouteChanged(if (session != null) currentRoute else "login")
    }

    LaunchedEffect(toastMsg) {
        if (toastMsg != null) {
            onShowToast(toastMsg!!)
            controller.clearToast()
        }
    }

    val currentUser = session
    if (currentUser == null) {
        LoginScreen(controller)
        return
    }

    val permittedItems = remember(currentUser) {
        ALL_NAV_ITEMS.filter { it.allowed(currentUser) }
    }

    fun navigateTo(route: String) {
        val target = ALL_NAV_ITEMS.firstOrNull { it.route == route }
        if (target == null || !target.allowed(currentUser)) {
            controller.showToast("You do not have permission to open ${routeTitle(route)}")
            return
        }
        currentRoute = route
    }

    val roleBadge = when (currentUser.role.trim().lowercase(Locale.US)) {
        "sadmin", "super admin" -> "SUPER ADMIN"
        "admin" -> "ADMIN"
        else -> "WORKER"
    }

    val showUpdateBanner = !updateDismissed &&
        updateState.status in setOf("available", "downloading", "ready")

    ModalNavigationDrawer(
        drawerState = drawerState,
        drawerContent = {
            ModalDrawerSheet(
                drawerContainerColor = Color.White,
                modifier = Modifier.width(292.dp),
            ) {
                // Branded Header with Real Desktop Gpower Logo
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(
                            Brush.horizontalGradient(
                                colors = listOf(Color(0xFF0F172A), Color(0xFF1E3A8A))
                            )
                        )
                        .padding(16.dp),
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Surface(
                                modifier = Modifier.size(48.dp),
                                shape = RoundedCornerShape(12.dp),
                                color = Color.White,
                            ) {
                                Image(
                                    painter = painterResource(id = R.drawable.gpower_logo),
                                    contentDescription = "Gpower Logo",
                                    contentScale = ContentScale.Fit,
                                    modifier = Modifier.padding(4.dp),
                                )
                            }
                            Spacer(Modifier.width(12.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = storeSettings.storeName.ifBlank { "Gpower CRM" },
                                    color = Color.White,
                                    fontWeight = FontWeight.ExtraBold,
                                    fontSize = 15.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    text = "Standalone POS • v${BuildConfig.VERSION_NAME}",
                                    color = Color(0xFF93C5FD),
                                    fontSize = 11.sp,
                                )
                            }
                        }

                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = currentUser.displayName,
                                    color = Color.White,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 13.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    text = currentUser.email,
                                    color = Color(0xFFCBD5E1),
                                    fontSize = 11.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            Surface(
                                shape = RoundedCornerShape(999.dp),
                                color = Color(0xFF1E40AF),
                            ) {
                                Text(
                                    text = roleBadge,
                                    color = Color.White,
                                    fontSize = 9.sp,
                                    fontWeight = FontWeight.Bold,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                                )
                            }
                        }
                    }
                }

                Column(
                    modifier = Modifier
                        .weight(1f)
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    permittedItems.forEach { item ->
                        val selected = currentRoute == item.route
                        NavigationDrawerItem(
                            selected = selected,
                            onClick = {
                                navigateTo(item.route)
                                drawerScope.launch { drawerState.close() }
                            },
                            icon = { Icon(item.icon, contentDescription = null) },
                            label = {
                                Text(
                                    text = item.label,
                                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                                    fontSize = 14.sp,
                                )
                            },
                            colors = NavigationDrawerItemDefaults.colors(
                                selectedContainerColor = Color(0xFFEFF6FF),
                                selectedIconColor = GpowerBlue,
                                selectedTextColor = GpowerBlue,
                                unselectedContainerColor = Color.Transparent,
                                unselectedIconColor = Color(0xFF475569),
                                unselectedTextColor = GpowerNavy,
                            ),
                            shape = RoundedCornerShape(12.dp),
                        )
                    }
                }

                HorizontalDivider(color = Color(0xFFE2E8F0))

                NavigationDrawerItem(
                    selected = false,
                    onClick = {
                        drawerScope.launch { drawerState.close() }
                        controller.logout()
                    },
                    icon = { Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = null, tint = GpowerRed) },
                    label = { Text("Sign Out", color = GpowerRed, fontWeight = FontWeight.Bold, fontSize = 14.sp) },
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                    shape = RoundedCornerShape(12.dp),
                )
            }
        },
    ) {
        Scaffold(
            topBar = {
                Column(modifier = Modifier.fillMaxWidth()) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(GpowerNavy)
                            .statusBarsPadding()
                            .padding(horizontal = 6.dp, vertical = 6.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.weight(1f),
                        ) {
                            IconButton(
                                onClick = { drawerScope.launch { drawerState.open() } },
                                modifier = Modifier.size(38.dp),
                            ) {
                                Icon(Icons.Default.Menu, contentDescription = "Open Menu", tint = Color.White)
                            }
                            Surface(
                                modifier = Modifier.size(28.dp),
                                shape = RoundedCornerShape(7.dp),
                                color = Color.White,
                            ) {
                                Image(
                                    painter = painterResource(id = R.drawable.gpower_logo),
                                    contentDescription = "Gpower Logo",
                                    contentScale = ContentScale.Fit,
                                    modifier = Modifier.padding(2.dp),
                                )
                            }
                            Spacer(Modifier.width(8.dp))
                            Text(
                                text = routeTitle(currentRoute),
                                color = Color.White,
                                fontWeight = FontWeight.ExtraBold,
                                fontSize = 15.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }

                        Row(
                            horizontalArrangement = Arrangement.spacedBy(5.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.padding(end = 6.dp),
                        ) {
                            Surface(
                                shape = RoundedCornerShape(999.dp),
                                color = if (activeServer.isOnline) Color(0xFF064E3B) else Color(0xFF78350F),
                            ) {
                                val label = if (activeServer.isOnline) {
                                    if (currentUser.isSuperAdmin) {
                                        "${activeServer.endpoint?.name?.take(10) ?: "Live"} ${activeServer.latencyMs}ms"
                                    } else {
                                        "Online"
                                    }
                                } else {
                                    "Offline"
                                }
                                Text(
                                    text = label,
                                    color = if (activeServer.isOnline) Color(0xFF6EE7B7) else Color(0xFFFDE68A),
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.Bold,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                                )
                            }

                            if (syncStatus.pendingCount > 0 || syncStatus.failedCount > 0) {
                                Surface(
                                    shape = RoundedCornerShape(999.dp),
                                    color = GpowerAmber,
                                ) {
                                    Text(
                                        text = "Q:${syncStatus.pendingCount + syncStatus.failedCount}",
                                        color = Color.White,
                                        fontSize = 10.sp,
                                        fontWeight = FontWeight.Bold,
                                        modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp),
                                    )
                                }
                            }

                            if (displayInfo.detected) {
                                Surface(
                                    shape = RoundedCornerShape(999.dp),
                                    color = Color(0xFF1E3A8A),
                                ) {
                                    Text(
                                        text = "2nd",
                                        color = Color(0xFF93C5FD),
                                        fontSize = 10.sp,
                                        fontWeight = FontWeight.Bold,
                                        modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp),
                                    )
                                }
                            }
                        }
                    }

                    // Automatic Startup Update Banner (matches Desktop auto-update experience)
                    if (showUpdateBanner) {
                        Surface(
                            color = Color(0xFF1D4ED8),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        modifier = Modifier.weight(1f),
                                    ) {
                                        Icon(
                                            Icons.Default.SystemUpdate,
                                            contentDescription = null,
                                            tint = Color.White,
                                            modifier = Modifier.size(16.dp),
                                        )
                                        Spacer(Modifier.width(6.dp))
                                        Text(
                                            text = if (updateState.status == "downloading") {
                                                "Downloading v${updateState.latestVersion}... ${updateState.progressPercent}%"
                                            } else {
                                                "Update v${updateState.latestVersion} available!"
                                            },
                                            color = Color.White,
                                            fontSize = 12.sp,
                                            fontWeight = FontWeight.Bold,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        if (updateState.status != "downloading") {
                                            Button(
                                                onClick = { controller.installAppUpdate() },
                                                colors = ButtonDefaults.buttonColors(containerColor = GpowerEmerald),
                                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 2.dp),
                                                modifier = Modifier.size(width = 86.dp, height = 30.dp),
                                            ) {
                                                Text("Install", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                            }
                                            IconButton(
                                                onClick = { controller.dismissUpdateBanner() },
                                                modifier = Modifier.size(28.dp),
                                            ) {
                                                Icon(Icons.Default.Close, contentDescription = "Dismiss", tint = Color.White, modifier = Modifier.size(16.dp))
                                            }
                                        }
                                    }
                                }
                                if (updateState.status == "downloading") {
                                    LinearProgressIndicator(
                                        progress = { updateState.progressPercent / 100f },
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(top = 4.dp),
                                        color = Color(0xFF34D399),
                                        trackColor = Color(0xFF1E3A8A),
                                    )
                                }
                            }
                        }
                    }
                }
            },
            bottomBar = {
                NavigationBar(containerColor = Color.White) {
                    if (currentUser.hasPermission("canViewDashboard")) {
                        NavigationBarItem(
                            selected = currentRoute == "dashboard",
                            onClick = { navigateTo("dashboard") },
                            icon = { Icon(Icons.Default.Dashboard, contentDescription = null) },
                            label = { Text("Home", fontSize = 11.sp) },
                        )
                    }
                    if (currentUser.hasPermission("canSell")) {
                        NavigationBarItem(
                            selected = currentRoute == "sell",
                            onClick = { navigateTo("sell") },
                            icon = { Icon(Icons.Default.PointOfSale, contentDescription = null) },
                            label = { Text("Sell", fontSize = 11.sp) },
                        )
                    }
                    if (currentUser.hasPermission("canViewInventory") || currentUser.hasPermission("canManageInventory")) {
                        NavigationBarItem(
                            selected = currentRoute == "inventory",
                            onClick = { navigateTo("inventory") },
                            icon = { Icon(Icons.Default.Inventory2, contentDescription = null) },
                            label = { Text("Stock", fontSize = 11.sp) },
                        )
                    }
                    if (currentUser.hasPermission("canViewSales") || currentUser.hasPermission("canManageReceipts")) {
                        NavigationBarItem(
                            selected = currentRoute == "history",
                            onClick = { navigateTo("history") },
                            icon = { Icon(Icons.Default.History, contentDescription = null) },
                            label = { Text("Sales", fontSize = 11.sp) },
                        )
                    }
                    val isMoreSelected = currentRoute !in setOf("dashboard", "sell", "inventory", "history")
                    NavigationBarItem(
                        selected = isMoreSelected,
                        onClick = { drawerScope.launch { drawerState.open() } },
                        icon = { Icon(Icons.Default.Menu, contentDescription = null) },
                        label = { Text("Menu", fontSize = 11.sp) },
                    )
                }
            },
        ) { innerPadding ->
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
            ) {
                when (currentRoute) {
                    "dashboard" -> DashboardScreen(controller, onNavigate = { navigateTo(it) })
                    "sell" -> PosScreen(controller, onOpenCameraScanner, onRequestBluetoothPermission)
                    "inventory" -> InventoryScreen(controller)
                    "history" -> SalesHistoryScreen(controller)
                    "customers" -> CustomersScreen(controller)
                    "credits" -> CreditsScreen(controller)
                    "expenses" -> ExpensesScreen(controller)
                    "analytics" -> AnalyticsScreen(controller)
                    "users" -> UsersScreen(controller)
                    "settings" -> SettingsScreen(controller, onRequestBluetoothPermission = onRequestBluetoothPermission)
                    else -> SettingsScreen(controller, onRequestBluetoothPermission = onRequestBluetoothPermission)
                }
            }
        }
    }
}
