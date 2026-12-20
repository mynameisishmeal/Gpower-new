package com.gpower.pos.ui.screens

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Storefront
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gpower.pos.BuildConfig
import com.gpower.pos.R
import com.gpower.pos.data.network.FailoverApiClient
import com.gpower.pos.ui.PosController
import com.gpower.pos.ui.theme.GpowerAmber
import com.gpower.pos.ui.theme.GpowerBlue
import com.gpower.pos.ui.theme.GpowerEmerald
import com.gpower.pos.ui.theme.GpowerNavy
import com.gpower.pos.ui.theme.GpowerRed
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun LoginScreen(controller: PosController) {
    val activeServer by controller.activeServer.collectAsState()
    val servers by controller.servers.collectAsState()
    val busy by controller.busy.collectAsState()
    val scope = rememberCoroutineScope()

    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var passwordVisible by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var offlineCredsReady by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        offlineCredsReady = withContext(Dispatchers.IO) { controller.hasOfflineCredentials() }
    }

    // Hidden Super Admin setup dialog (only opened by long-pressing the footer version number)
    var showAdminSetup by remember { mutableStateOf(false) }
    var adminServerUrl by remember(servers) {
        mutableStateOf(servers.firstOrNull()?.url ?: "")
    }
    var adminMongoUri by remember { mutableStateOf("") }
    var adminSetupError by remember { mutableStateOf("") }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(GpowerNavy)
            .safeDrawingPadding()
            .verticalScroll(rememberScrollState())
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Surface(
            modifier = Modifier.size(84.dp),
            shape = RoundedCornerShape(22.dp),
            color = Color.White,
            shadowElevation = 8.dp,
        ) {
            Image(
                painter = painterResource(id = R.drawable.gpower_logo),
                contentDescription = "Gpower CRM Logo",
                contentScale = ContentScale.Fit,
                modifier = Modifier
                    .fillMaxSize()
                    .padding(8.dp),
            )
        }

        Spacer(Modifier.height(14.dp))

        Text(
            text = "Gpower CRM",
            color = Color.White,
            fontSize = 26.sp,
            fontWeight = FontWeight.ExtraBold,
            letterSpacing = 0.5.sp,
        )
        Text(
            text = "Sign in to your account",
            color = Color(0xFF94A3B8),
            fontSize = 14.sp,
        )

        Spacer(Modifier.height(26.dp))

        Card(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(22.dp),
            colors = CardDefaults.cardColors(containerColor = Color.White),
            elevation = CardDefaults.cardElevation(defaultElevation = 8.dp),
        ) {
            Column(
                modifier = Modifier.padding(22.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                OutlinedTextField(
                    value = email,
                    onValueChange = { email = it },
                    label = { Text("Email Address") },
                    leadingIcon = { Icon(Icons.Default.Person, contentDescription = null) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                )

                OutlinedTextField(
                    value = password,
                    onValueChange = { password = it },
                    label = { Text("Password") },
                    leadingIcon = { Icon(Icons.Default.Lock, contentDescription = null) },
                    trailingIcon = {
                        IconButton(onClick = { passwordVisible = !passwordVisible }) {
                            Icon(
                                imageVector = if (passwordVisible) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                                contentDescription = if (passwordVisible) "Hide password" else "Show password",
                            )
                        }
                    },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    visualTransformation = if (passwordVisible) VisualTransformation.None else PasswordVisualTransformation(),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                )

                if (errorMsg != null) {
                    Text(
                        text = errorMsg!!,
                        color = GpowerRed,
                        style = MaterialTheme.typography.bodySmall,
                        fontWeight = FontWeight.Medium,
                    )
                }

                Button(
                    onClick = {
                        errorMsg = null
                        if (email.isBlank() || password.isBlank()) {
                            errorMsg = "Please enter your email and password"
                            return@Button
                        }
                        controller.login(email, password) { ok, msg ->
                            if (!ok) errorMsg = msg else controller.showToast(msg)
                        }
                    },
                    enabled = !busy,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(54.dp),
                    shape = RoundedCornerShape(14.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = GpowerBlue),
                ) {
                    if (busy) {
                        CircularProgressIndicator(
                            color = Color.White,
                            strokeWidth = 2.5.dp,
                            modifier = Modifier.size(22.dp),
                        )
                    } else {
                        Text("Sign In", fontSize = 16.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }

        Spacer(Modifier.height(22.dp))

        // Quiet connection indicator — no URLs, IPs, or technical server controls exposed to staff
        Surface(
            shape = RoundedCornerShape(999.dp),
            color = Color(0xFF1E293B),
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .clip(CircleShape)
                        .background(if (activeServer.isOnline) GpowerEmerald else GpowerAmber)
                )
                Spacer(Modifier.width(8.dp))
                Text(
                    text = when {
                        activeServer.isOnline -> "Terminal Ready"
                        offlineCredsReady -> "Offline Mode Ready"
                        else -> "Connecting..."
                    },
                    color = Color(0xFFCBD5E1),
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                )
            }
        }

        Spacer(Modifier.height(14.dp))

        Text(
            text = "v${BuildConfig.VERSION_NAME}",
            color = Color(0xFF475569),
            fontSize = 11.sp,
            modifier = Modifier
                .combinedClickable(
                    onClick = {},
                    onLongClick = { showAdminSetup = true },
                )
                .padding(8.dp),
        )
    }

    if (showAdminSetup) {
        AlertDialog(
            onDismissRequest = { showAdminSetup = false; adminSetupError = "" },
            title = { Text("Super Admin Server Override", fontWeight = FontWeight.Bold) },
            text = {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Text(
                        "Direct Cloud Database is ${if (controller.isDirectDbConfigured()) "configured (works even if all servers are off)" else "not configured yet"}.",
                        fontSize = 12.sp,
                        color = Color(0xFF64748B),
                    )
                    OutlinedTextField(
                        value = adminMongoUri,
                        onValueChange = { adminMongoUri = it; adminSetupError = "" },
                        label = { Text("Direct MongoDB URI (optional override)") },
                        placeholder = { Text("mongodb://... or mongodb+srv://...") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = adminServerUrl,
                        onValueChange = { adminServerUrl = it; adminSetupError = "" },
                        label = { Text("Backup Server URL (optional)") },
                        placeholder = { Text("https://your-store.vercel.app") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    if (adminSetupError.isNotBlank()) {
                        Text(adminSetupError, color = GpowerRed, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        val cleanMongo = adminMongoUri.trim()
                        val cleanServer = adminServerUrl.trim().trimEnd('/')
                        if (cleanMongo.isNotEmpty() && !cleanMongo.startsWith("mongodb://") && !cleanMongo.startsWith("mongodb+srv://")) {
                            adminSetupError = "MongoDB URI must start with mongodb:// or mongodb+srv://"
                            return@Button
                        }
                        if (cleanServer.isNotEmpty() && !FailoverApiClient.isValidHttpUrl(cleanServer)) {
                            adminSetupError = "Backup Server URL must start with http:// or https://"
                            return@Button
                        }
                        if (cleanMongo.isNotEmpty()) {
                            controller.saveDirectMongoUriOverride(cleanMongo)
                            adminMongoUri = ""
                        }
                        if (cleanServer.isNotEmpty()) {
                            controller.addOrUpdateQuickServer(cleanServer)
                        }
                        scope.launch { controller.api.selectBestServer() }
                        adminSetupError = ""
                        showAdminSetup = false
                        controller.showToast("Connection settings updated")
                    }
                ) {
                    Text("Save & Reconnect")
                }
            },
            dismissButton = {
                TextButton(onClick = { showAdminSetup = false; adminSetupError = "" }) { Text("Cancel") }
            },
        )
    }
}
