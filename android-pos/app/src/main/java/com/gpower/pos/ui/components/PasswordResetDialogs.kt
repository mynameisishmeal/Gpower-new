package com.gpower.pos.ui.components

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Key
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gpower.pos.data.model.StaffUser
import com.gpower.pos.ui.theme.GpowerAmber
import com.gpower.pos.ui.theme.GpowerBlue
import com.gpower.pos.ui.theme.GpowerEmerald
import com.gpower.pos.ui.theme.GpowerNavy
import com.gpower.pos.ui.theme.GpowerRed
import java.security.SecureRandom
import java.util.Locale

private const val PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789"
private val secureRandom = SecureRandom()

fun generateReadablePassword(): String {
    val chars = CharArray(9) {
        PASSWORD_ALPHABET[secureRandom.nextInt(PASSWORD_ALPHABET.length)]
    }
    return "${chars.concatToString(0, 3)}-${chars.concatToString(3, 6)}-${chars.concatToString(6, 9)}"
}

private fun copyToClipboard(context: Context, label: String, text: String): Boolean {
    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return false
    cm.setPrimaryClip(ClipData.newPlainText(label, text))
    return true
}

private fun shareCredentialsText(context: Context, subject: String, text: String) {
    val intent = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_SUBJECT, subject)
        putExtra(Intent.EXTRA_TEXT, text)
    }
    runCatching {
        context.startActivity(Intent.createChooser(intent, "Share New Login Credentials"))
    }
}

private data class ResetCredentialResult(
    val user: StaffUser,
    val newPassword: String,
)

@Composable
fun SinglePasswordResetDialog(
    user: StaffUser,
    busy: Boolean,
    onDismiss: () -> Unit,
    onToast: (String) -> Unit,
    onSubmit: (newPassword: String, onResult: (ok: Boolean, err: String) -> Unit) -> Unit,
) {
    val context = LocalContext.current
    var newPassword by remember(user.id) { mutableStateOf(generateReadablePassword()) }
    var showPassword by remember(user.id) { mutableStateOf(true) }
    var errorMsg by remember(user.id) { mutableStateOf("") }
    var completedPassword by remember(user.id) { mutableStateOf<String?>(null) }

    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.Key, contentDescription = null, tint = GpowerAmber, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(8.dp))
                Column {
                    Text(
                        text = if (completedPassword != null) "Password Updated" else "Reset User Password",
                        fontWeight = FontWeight.Bold,
                        fontSize = 16.sp,
                        color = GpowerNavy,
                    )
                    Text(
                        text = user.email,
                        fontSize = 11.sp,
                        color = Color(0xFF64748B),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (completedPassword != null) {
                    val finalPw = completedPassword!!
                    val fullCreds = "Gpower Login — ${user.displayName}\nEmail: ${user.email}\nNew Password: $finalPw"
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = Color(0xFFECFDF5),
                        border = BorderStroke(1.dp, Color(0xFFA7F3D0)),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(
                            modifier = Modifier.padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Default.Check, contentDescription = null, tint = GpowerEmerald, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(4.dp))
                                Text("Saved (bcrypt encrypted)", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = GpowerEmerald)
                            }
                            Text(user.displayName, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = GpowerNavy)
                            Text(user.email, fontSize = 11.sp, color = Color(0xFF475569))
                            Surface(
                                shape = RoundedCornerShape(8.dp),
                                color = Color.White,
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 10.dp, vertical = 8.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text(
                                        text = finalPw,
                                        fontFamily = FontFamily.Monospace,
                                        fontWeight = FontWeight.ExtraBold,
                                        fontSize = 16.sp,
                                        color = GpowerNavy,
                                    )
                                    IconButton(
                                        onClick = {
                                            if (copyToClipboard(context, "New Password", finalPw)) {
                                                onToast("Password copied")
                                            }
                                        },
                                        modifier = Modifier.size(32.dp),
                                    ) {
                                        Icon(Icons.Default.ContentCopy, contentDescription = "Copy", tint = GpowerBlue, modifier = Modifier.size(18.dp))
                                    }
                                }
                            }
                        }
                    }

                    Text(
                        text = "Copy or share this password now. Only the encrypted bcrypt hash is saved in MongoDB — it will not be shown again once closed.",
                        fontSize = 11.sp,
                        color = Color(0xFF92400E),
                    )

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        OutlinedButton(
                            onClick = {
                                if (copyToClipboard(context, "Login Details", fullCreds)) {
                                    onToast("Login credentials copied")
                                }
                            },
                            modifier = Modifier.weight(1f),
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                        ) {
                            Icon(Icons.Default.ContentCopy, contentDescription = null, modifier = Modifier.size(15.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Copy Login", fontSize = 11.sp)
                        }
                        Button(
                            onClick = { shareCredentialsText(context, "Gpower POS Login", fullCreds) },
                            modifier = Modifier.weight(1f),
                            colors = ButtonDefaults.buttonColors(containerColor = GpowerBlue),
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                        ) {
                            Icon(Icons.Default.Share, contentDescription = null, modifier = Modifier.size(15.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Share", fontSize = 11.sp)
                        }
                    }
                } else {
                    Text(
                        text = "Existing passwords are encrypted one-way (bcrypt). Set or generate a new password for ${user.displayName} below:",
                        fontSize = 12.sp,
                        color = Color(0xFF475569),
                    )
                    OutlinedTextField(
                        value = newPassword,
                        onValueChange = { newPassword = it; errorMsg = "" },
                        label = { Text("New Password (min 6 chars)") },
                        singleLine = true,
                        visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
                        trailingIcon = {
                            IconButton(onClick = { showPassword = !showPassword }) {
                                Icon(
                                    imageVector = if (showPassword) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                                    contentDescription = if (showPassword) "Hide" else "Show",
                                )
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        OutlinedButton(
                            onClick = {
                                newPassword = generateReadablePassword()
                                showPassword = true
                                errorMsg = ""
                            },
                            modifier = Modifier.weight(1f),
                        ) {
                            Icon(Icons.Default.Refresh, contentDescription = null, modifier = Modifier.size(15.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Generate", fontSize = 11.sp)
                        }
                        OutlinedButton(
                            enabled = newPassword.isNotBlank(),
                            onClick = {
                                if (copyToClipboard(context, "New Password", newPassword)) {
                                    onToast("Password copied")
                                }
                            },
                            modifier = Modifier.weight(1f),
                        ) {
                            Icon(Icons.Default.ContentCopy, contentDescription = null, modifier = Modifier.size(15.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Copy", fontSize = 11.sp)
                        }
                    }
                    if (errorMsg.isNotBlank()) {
                        Text(errorMsg, color = GpowerRed, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        },
        confirmButton = {
            if (completedPassword != null) {
                Button(onClick = onDismiss) { Text("Done") }
            } else {
                Button(
                    enabled = !busy && newPassword.length >= 6 && newPassword.isNotBlank(),
                    colors = ButtonDefaults.buttonColors(containerColor = GpowerAmber),
                    onClick = {
                        onSubmit(newPassword) { ok, err ->
                            if (ok) completedPassword = newPassword else errorMsg = err
                        }
                    },
                ) {
                    Text(if (busy) "Resetting..." else "Reset Password")
                }
            }
        },
        dismissButton = {
            if (completedPassword == null) {
                TextButton(enabled = !busy, onClick = onDismiss) { Text("Cancel") }
            }
        },
    )
}

@Composable
fun BulkPasswordResetDialog(
    users: List<StaffUser>,
    currentUserId: String,
    busy: Boolean,
    onDismiss: () -> Unit,
    onToast: (String) -> Unit,
    onSubmit: (
        entries: List<Pair<StaffUser, String>>,
        onResult: (ok: Boolean, updatedIds: Set<String>, err: String) -> Unit,
    ) -> Unit,
) {
    val context = LocalContext.current
    val eligibleUsers = remember(users, currentUserId) {
        users.filter { it.id != currentUserId }
    }

    var selectedIds by remember(eligibleUsers) {
        mutableStateOf(eligibleUsers.filter { it.normalizedRole != "sadmin" }.map { it.id }.toSet())
    }
    var search by remember { mutableStateOf("") }
    var mode by remember { mutableStateOf("unique") } // "unique" | "shared"
    var sharedPassword by remember { mutableStateOf(generateReadablePassword()) }
    var showSharedPassword by remember { mutableStateOf(true) }
    var errorMsg by remember { mutableStateOf("") }
    var results by remember { mutableStateOf<List<ResetCredentialResult>?>(null) }

    val filteredEligible = remember(eligibleUsers, search) {
        val q = search.trim().lowercase(Locale.US)
        if (q.isEmpty()) eligibleUsers
        else eligibleUsers.filter {
            it.displayName.lowercase(Locale.US).contains(q) ||
                it.email.lowercase(Locale.US).contains(q) ||
                it.normalizedRole.contains(q)
        }
    }

    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.Key, contentDescription = null, tint = GpowerRed, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(8.dp))
                Column {
                    Text(
                        text = if (results != null) "New Credentials (One-Time)" else "Reset All Users' Passwords",
                        fontWeight = FontWeight.Bold,
                        fontSize = 15.sp,
                        color = GpowerNavy,
                    )
                    Text(
                        text = if (results != null) {
                            "${results!!.size} account(s) updated • Copy or share now"
                        } else {
                            "${selectedIds.size} of ${eligibleUsers.size} accounts selected"
                        },
                        fontSize = 11.sp,
                        color = Color(0xFF64748B),
                    )
                }
            }
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 420.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (results != null) {
                    val list = results!!
                    val allText = list.joinToString("\n\n") {
                        "${it.user.displayName} (${it.user.normalizedRole.uppercase()})\nEmail: ${it.user.email}\nNew Password: ${it.newPassword}"
                    }

                    Surface(
                        shape = RoundedCornerShape(10.dp),
                        color = Color(0xFFFEF3C7),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            text = "Save or share these passwords now. Only encrypted bcrypt hashes are saved in the database — closing clears them from screen.",
                            fontSize = 11.sp,
                            color = Color(0xFF92400E),
                            modifier = Modifier.padding(10.dp),
                        )
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        OutlinedButton(
                            onClick = {
                                if (copyToClipboard(context, "All Staff Credentials", allText)) {
                                    onToast("Copied all ${list.size} credentials")
                                }
                            },
                            modifier = Modifier.weight(1f),
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                        ) {
                            Icon(Icons.Default.ContentCopy, contentDescription = null, modifier = Modifier.size(14.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Copy All", fontSize = 11.sp)
                        }
                        Button(
                            onClick = { shareCredentialsText(context, "Gpower Staff Password Resets", allText) },
                            modifier = Modifier.weight(1f),
                            colors = ButtonDefaults.buttonColors(containerColor = GpowerBlue),
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                        ) {
                            Icon(Icons.Default.Share, contentDescription = null, modifier = Modifier.size(14.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Share All", fontSize = 11.sp)
                        }
                    }

                    list.forEach { entry ->
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = Color(0xFFF8FAFC),
                            border = BorderStroke(1.dp, Color(0xFFE2E8F0)),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(10.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(entry.user.displayName, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = GpowerNavy)
                                    Text(entry.user.email, fontSize = 10.sp, color = Color(0xFF64748B))
                                    Text(
                                        text = entry.newPassword,
                                        fontFamily = FontFamily.Monospace,
                                        fontWeight = FontWeight.ExtraBold,
                                        fontSize = 14.sp,
                                        color = GpowerEmerald,
                                    )
                                }
                                IconButton(
                                    onClick = {
                                        val rowText = "${entry.user.displayName}\nEmail: ${entry.user.email}\nNew Password: ${entry.newPassword}"
                                        if (copyToClipboard(context, entry.user.email, rowText)) {
                                            onToast("Copied ${entry.user.displayName}'s login")
                                        }
                                    },
                                ) {
                                    Icon(Icons.Default.ContentCopy, contentDescription = "Copy", tint = GpowerBlue, modifier = Modifier.size(18.dp))
                                }
                            }
                        }
                    }
                } else {
                    // Mode selector
                    Text("Password Mode", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = GpowerNavy)
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        FilterChip(
                            selected = mode == "unique",
                            onClick = { mode = "unique"; errorMsg = "" },
                            label = { Text("Unique Per User", fontSize = 11.sp) },
                        )
                        FilterChip(
                            selected = mode == "shared",
                            onClick = { mode = "shared"; errorMsg = "" },
                            label = { Text("One Temp Password", fontSize = 11.sp) },
                        )
                    }

                    if (mode == "shared") {
                        OutlinedTextField(
                            value = sharedPassword,
                            onValueChange = { sharedPassword = it; errorMsg = "" },
                            label = { Text("Shared Temp Password (min 6 chars)") },
                            singleLine = true,
                            visualTransformation = if (showSharedPassword) VisualTransformation.None else PasswordVisualTransformation(),
                            trailingIcon = {
                                Row {
                                    IconButton(onClick = {
                                        sharedPassword = generateReadablePassword()
                                        showSharedPassword = true
                                    }) {
                                        Icon(Icons.Default.Refresh, contentDescription = "Generate", modifier = Modifier.size(18.dp))
                                    }
                                    IconButton(onClick = { showSharedPassword = !showSharedPassword }) {
                                        Icon(
                                            imageVector = if (showSharedPassword) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                                            contentDescription = null,
                                            modifier = Modifier.size(18.dp),
                                        )
                                    }
                                }
                            },
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }

                    HorizontalDivider(color = Color(0xFFF1F5F9))

                    // Quick selection chips
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        FilterChip(
                            selected = false,
                            onClick = {
                                selectedIds = eligibleUsers.filter { it.normalizedRole != "sadmin" }.map { it.id }.toSet()
                            },
                            label = { Text("All Staff", fontSize = 11.sp) },
                        )
                        FilterChip(
                            selected = false,
                            onClick = {
                                selectedIds = eligibleUsers.filter { it.normalizedRole == "worker" }.map { it.id }.toSet()
                            },
                            label = { Text("Workers Only", fontSize = 11.sp) },
                        )
                        FilterChip(
                            selected = false,
                            onClick = {
                                selectedIds = eligibleUsers.map { it.id }.toSet()
                            },
                            label = { Text("All Others", fontSize = 11.sp) },
                        )
                        FilterChip(
                            selected = false,
                            onClick = { selectedIds = emptySet() },
                            label = { Text("None", fontSize = 11.sp) },
                        )
                    }

                    OutlinedTextField(
                        value = search,
                        onValueChange = { search = it },
                        placeholder = { Text("Search staff...", fontSize = 12.sp) },
                        leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, modifier = Modifier.size(16.dp)) },
                        trailingIcon = {
                            if (search.isNotEmpty()) {
                                IconButton(onClick = { search = "" }) {
                                    Icon(Icons.Default.Close, contentDescription = "Clear", modifier = Modifier.size(16.dp))
                                }
                            }
                        },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )

                    if (filteredEligible.isEmpty()) {
                        Text("No other accounts found.", fontSize = 12.sp, color = Color(0xFF94A3B8))
                    } else {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            filteredEligible.forEach { u ->
                                val checked = u.id in selectedIds
                                Surface(
                                    shape = RoundedCornerShape(8.dp),
                                    color = if (checked) Color(0xFFEFF6FF) else Color(0xFFF8FAFC),
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable {
                                            selectedIds = if (checked) selectedIds - u.id else selectedIds + u.id
                                        },
                                ) {
                                    Row(
                                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 4.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Checkbox(
                                            checked = checked,
                                            onCheckedChange = { isChecked ->
                                                selectedIds = if (isChecked) selectedIds + u.id else selectedIds - u.id
                                            },
                                        )
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(
                                                text = u.displayName,
                                                fontSize = 12.sp,
                                                fontWeight = FontWeight.SemiBold,
                                                color = GpowerNavy,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                            Text(
                                                text = "${u.email} • ${u.normalizedRole.uppercase()}",
                                                fontSize = 10.sp,
                                                color = Color(0xFF64748B),
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }

                    Text(
                        text = "Your own active Super Admin account is excluded from bulk reset to avoid accidental lockout.",
                        fontSize = 10.sp,
                        color = Color(0xFF64748B),
                    )

                    if (errorMsg.isNotBlank()) {
                        Text(errorMsg, color = GpowerRed, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        },
        confirmButton = {
            if (results != null) {
                Button(onClick = onDismiss) { Text("Done & Clear") }
            } else {
                Button(
                    enabled = !busy && selectedIds.isNotEmpty() &&
                        (mode == "unique" || (sharedPassword.length >= 6 && sharedPassword.isNotBlank())),
                    colors = ButtonDefaults.buttonColors(containerColor = GpowerRed),
                    onClick = {
                        val planned = eligibleUsers
                            .filter { it.id in selectedIds }
                            .map { u ->
                                ResetCredentialResult(
                                    user = u,
                                    newPassword = if (mode == "unique") generateReadablePassword() else sharedPassword,
                                )
                            }
                        onSubmit(planned.map { it.user to it.newPassword }) { ok, updatedIds, err ->
                            if (ok) {
                                results = planned.filter { it.user.id in updatedIds }.ifEmpty { planned }
                            } else {
                                errorMsg = err
                            }
                        }
                    },
                ) {
                    Text(if (busy) "Resetting..." else "Reset ${selectedIds.size}")
                }
            }
        },
        dismissButton = {
            if (results == null) {
                TextButton(enabled = !busy, onClick = onDismiss) { Text("Cancel") }
            }
        },
    )
}
