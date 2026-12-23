package com.gpower.pos.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.material.icons.filled.Devices
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Key
import androidx.compose.material.icons.filled.LockPerson
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.VisibilityOff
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
import androidx.compose.material3.Switch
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gpower.pos.data.model.ALL_PERMISSIONS_META
import com.gpower.pos.data.model.CatalogRestrictions
import com.gpower.pos.data.model.DeviceRecord
import com.gpower.pos.data.model.StaffUser
import com.gpower.pos.ui.PosController
import com.gpower.pos.ui.components.BulkPasswordResetDialog
import com.gpower.pos.ui.components.CatalogVisibilityPickerDialog
import com.gpower.pos.ui.components.SinglePasswordResetDialog
import com.gpower.pos.ui.theme.GpowerAmber
import com.gpower.pos.ui.theme.GpowerBlue
import com.gpower.pos.ui.theme.GpowerEmerald
import com.gpower.pos.ui.theme.GpowerNavy
import com.gpower.pos.ui.theme.GpowerRed
import java.util.Locale

private fun roleRank(role: String): Int {
    return when (role.trim().lowercase(Locale.US)) {
        "sadmin", "super admin" -> 3
        "admin" -> 2
        else -> 1
    }
}

private fun defaultPermissionsForRole(role: String): Map<String, Boolean> {
    val norm = role.trim().lowercase(Locale.US)
    if (norm == "sadmin" || norm == "super admin") {
        return ALL_PERMISSIONS_META.associate { it.first to true }
    }
    if (norm == "admin") {
        return ALL_PERMISSIONS_META.associate { (k, _) ->
            k to (k != "canManageUsers" && k != "canReprint" && k != "canViewAllDevices")
        }
    }
    // Matches models/User.ts worker defaults
    return ALL_PERMISSIONS_META.associate { (k, _) ->
        k to (
            k == "canViewDashboard" ||
                k == "canSell" ||
                k == "canViewSales" ||
                k == "canManagePrinters" ||
                k == "canViewSettings" ||
                k == "canViewOthersSales"
            )
    }
}

@Composable
fun UsersScreen(controller: PosController) {
    val users by controller.staffUsers.collectAsState()
    val devices by controller.devices.collectAsState()
    val catalog by controller.catalog.collectAsState()
    val session by controller.session.collectAsState()
    val busy by controller.busy.collectAsState()

    val actorIsSuperAdmin = session?.isSuperAdmin == true
    val actorRank = roleRank(session?.role ?: "worker")

    var showUserDialog by remember { mutableStateOf(false) }
    var editingUser by remember { mutableStateOf<StaffUser?>(null) }
    var formEmail by remember { mutableStateOf("") }
    var formPassword by remember { mutableStateOf("") }
    var formFirst by remember { mutableStateOf("") }
    var formLast by remember { mutableStateOf("") }
    var formPhone by remember { mutableStateOf("") }
    var formRole by remember { mutableStateOf("worker") }
    var formError by remember { mutableStateOf("") }

    var permTarget by remember { mutableStateOf<StaffUser?>(null) }
    var permDraft by remember { mutableStateOf<Map<String, Boolean>>(emptyMap()) }
    var allowedDevicesDraft by remember { mutableStateOf<Set<String>>(emptySet()) }
    var userRestrictionsDraft by remember { mutableStateOf(CatalogRestrictions.EMPTY) }
    var showUserVisibilityPicker by remember { mutableStateOf(false) }

    var showDevicesDialog by remember { mutableStateOf(false) }
    var renameDrafts by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var deviceVisibilityTarget by remember { mutableStateOf<DeviceRecord?>(null) }

    var resetTargetUser by remember { mutableStateOf<StaffUser?>(null) }
    var showBulkResetDialog by remember { mutableStateOf(false) }

    var deleteCandidate by remember { mutableStateOf<StaffUser?>(null) }

    LaunchedEffect(Unit) {
        controller.loadUsers()
        controller.loadDevices()
    }

    LaunchedEffect(devices, showDevicesDialog) {
        if (showDevicesDialog) {
            renameDrafts = devices.associate { d ->
                d.deviceId to (renameDrafts[d.deviceId] ?: d.name)
            }
        }
    }

    fun canModifyTarget(target: StaffUser): Boolean {
        if (actorIsSuperAdmin) return true
        return roleRank(target.normalizedRole) < actorRank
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
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        "Staff & Permissions",
                        fontWeight = FontWeight.Bold,
                        fontSize = 15.sp,
                        color = GpowerNavy,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text("${users.size} account(s) in database", fontSize = 12.sp, color = Color(0xFF64748B))
                }
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = {
                        controller.loadUsers()
                        controller.loadDevices()
                    }) {
                        Icon(Icons.Default.Refresh, contentDescription = "Refresh")
                    }
                    Button(
                        onClick = {
                            editingUser = null
                            formEmail = ""
                            formPassword = ""
                            formFirst = ""
                            formLast = ""
                            formPhone = ""
                            formRole = "worker"
                            formError = ""
                            showUserDialog = true
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = GpowerBlue),
                    ) {
                        Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Add Staff", fontSize = 12.sp)
                    }
                }
            }

            if (actorIsSuperAdmin) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    OutlinedButton(
                        onClick = {
                            controller.loadDevices()
                            renameDrafts = devices.associate { it.deviceId to it.name }
                            showDevicesDialog = true
                        },
                        modifier = Modifier.weight(1f),
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                    ) {
                        Icon(Icons.Default.Devices, contentDescription = null, tint = GpowerBlue, modifier = Modifier.size(15.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Devices (${devices.size})", fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    if (users.size > 1) {
                        Button(
                            onClick = { showBulkResetDialog = true },
                            modifier = Modifier.weight(1f),
                            colors = ButtonDefaults.buttonColors(containerColor = GpowerAmber),
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                        ) {
                            Icon(Icons.Default.Key, contentDescription = null, modifier = Modifier.size(15.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Reset All PWs", fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
        }

        if (users.isEmpty()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text("No staff accounts loaded", color = Color(0xFF64748B), fontSize = 14.sp)
            }
        } else {
            LazyColumn(
                modifier = Modifier.weight(1f),
                contentPadding = PaddingValues(12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                items(users, key = { it.id }) { user ->
                    val roleNorm = user.normalizedRole
                    val isSelf = user.id == session?.id
                    val editable = canModifyTarget(user)
                    val roleLabel = when (roleNorm) {
                        "sadmin" -> "SUPER ADMIN"
                        "admin" -> "ADMIN"
                        else -> "WORKER"
                    }
                    val roleColor = when (roleNorm) {
                        "sadmin" -> Color(0xFF7C3AED)
                        "admin" -> GpowerBlue
                        else -> GpowerEmerald
                    }
                    val roleBg = when (roleNorm) {
                        "sadmin" -> Color(0xFFF3E8FF)
                        "admin" -> Color(0xFFDBEAFE)
                        else -> Color(0xFFDCFCE7)
                    }
                    val enabledPermCount = if (roleNorm == "sadmin") ALL_PERMISSIONS_META.size
                    else ALL_PERMISSIONS_META.count { (k, _) ->
                        if (k == "canViewOthersSales") user.permissions[k] != false else user.permissions[k] == true
                    }

                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(14.dp),
                        colors = CardDefaults.cardColors(containerColor = Color.White),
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
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = user.displayName + if (isSelf) " (You)" else "",
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 15.sp,
                                        color = GpowerNavy,
                                    )
                                    Text(user.email, fontSize = 12.sp, color = Color(0xFF475569))
                                    if (user.phonenumber.isNotBlank()) {
                                        Text(user.phonenumber, fontSize = 11.sp, color = Color(0xFF64748B))
                                    }
                                }
                                Surface(shape = RoundedCornerShape(6.dp), color = roleBg) {
                                    Text(
                                        text = roleLabel,
                                        fontSize = 10.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = roleColor,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                                    )
                                }
                            }

                            HorizontalDivider(color = Color(0xFFF1F5F9))

                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = if (roleNorm == "sadmin") "Full access (all permissions)"
                                        else "$enabledPermCount / ${ALL_PERMISSIONS_META.size} permissions enabled",
                                        fontSize = 11.sp,
                                        color = Color(0xFF64748B),
                                    )
                                    if (roleNorm != "sadmin" && user.catalogRestrictions.totalRuleCount > 0) {
                                        Text(
                                            text = "${user.catalogRestrictions.totalRuleCount} hidden product/category rule(s)",
                                            fontSize = 10.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            color = GpowerRed,
                                        )
                                    }
                                }

                                Row(
                                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    if (actorIsSuperAdmin) {
                                        OutlinedButton(
                                            onClick = { resetTargetUser = user },
                                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                                        ) {
                                            Icon(Icons.Default.Key, contentDescription = null, tint = GpowerAmber, modifier = Modifier.size(14.dp))
                                            Spacer(Modifier.width(3.dp))
                                            Text("Reset PW", fontSize = 11.sp, color = GpowerAmber)
                                        }
                                    }
                                    if (actorIsSuperAdmin && roleNorm != "sadmin") {
                                        OutlinedButton(
                                            onClick = {
                                                permTarget = user
                                                permDraft = ALL_PERMISSIONS_META.associate { (k, _) ->
                                                    if (k == "canViewOthersSales") {
                                                        k to (user.permissions[k] != false)
                                                    } else {
                                                        k to (user.permissions[k] == true)
                                                    }
                                                }
                                                allowedDevicesDraft = user.allowedDeviceIds.toSet()
                                                userRestrictionsDraft = user.catalogRestrictions
                                            },
                                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                                        ) {
                                            Icon(Icons.Default.LockPerson, contentDescription = null, modifier = Modifier.size(14.dp))
                                            Spacer(Modifier.width(4.dp))
                                            Text("Permissions", fontSize = 11.sp)
                                        }
                                    }
                                    if (editable) {
                                        IconButton(
                                            onClick = {
                                                editingUser = user
                                                formEmail = user.email
                                                formPassword = ""
                                                formFirst = user.firstname
                                                formLast = user.lastname
                                                formPhone = user.phonenumber
                                                formRole = user.normalizedRole
                                                formError = ""
                                                showUserDialog = true
                                            },
                                            modifier = Modifier.size(34.dp),
                                        ) {
                                            Icon(Icons.Default.Edit, contentDescription = "Edit", tint = GpowerBlue, modifier = Modifier.size(18.dp))
                                        }
                                    }
                                    if (editable && !isSelf) {
                                        IconButton(
                                            onClick = { deleteCandidate = user },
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

    // ---- Add / Edit Staff Dialog ----
    if (showUserDialog) {
        val isEdit = editingUser != null
        val allowedRoles = if (actorIsSuperAdmin) {
            listOf("worker" to "Worker", "admin" to "Admin", "sadmin" to "Super Admin")
        } else {
            listOf("worker" to "Worker")
        }

        AlertDialog(
            onDismissRequest = { if (!busy) showUserDialog = false },
            title = { Text(if (isEdit) "Edit Staff Account" else "Create Staff Account", fontWeight = FontWeight.Bold) },
            text = {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    OutlinedTextField(
                        value = formEmail,
                        onValueChange = { if (!isEdit) formEmail = it; formError = "" },
                        enabled = !isEdit,
                        label = { Text("Email Address *") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = formFirst,
                        onValueChange = { formFirst = it },
                        label = { Text("First Name") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = formLast,
                        onValueChange = { formLast = it },
                        label = { Text("Last Name") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = formPhone,
                        onValueChange = { formPhone = it },
                        label = { Text("Phone Number") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = formPassword,
                        onValueChange = { formPassword = it; formError = "" },
                        label = { Text(if (isEdit) "New Password (leave blank to keep)" else "Password *") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        visualTransformation = PasswordVisualTransformation(),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )

                    Text("Role", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        allowedRoles.forEach { (rKey, rLabel) ->
                            FilterChip(
                                selected = formRole == rKey,
                                onClick = { formRole = rKey },
                                label = { Text(rLabel, fontSize = 11.sp) },
                            )
                        }
                    }

                    if (formError.isNotBlank()) {
                        Text(formError, color = GpowerRed, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            },
            confirmButton = {
                Button(
                    enabled = !busy,
                    onClick = {
                        val target = editingUser
                        val chosenRole = if (!actorIsSuperAdmin && roleRank(formRole) >= actorRank) "worker" else formRole
                        val cleanEmail = formEmail.trim()
                        if (target == null) {
                            when {
                                !Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$").matches(cleanEmail) -> formError = "Enter a valid email address"
                                formPassword.trim().length < 4 -> formError = "Password must be at least 4 non-space characters"
                                else -> {
                                    controller.createStaffUser(
                                        email = cleanEmail,
                                        password = formPassword,
                                        firstname = formFirst.trim(),
                                        lastname = formLast.trim(),
                                        phone = formPhone.trim(),
                                        role = chosenRole,
                                        permissions = defaultPermissionsForRole(chosenRole),
                                    ) { ok, err ->
                                        if (ok) showUserDialog = false else formError = err
                                    }
                                }
                            }
                        } else {
                            if (formPassword.isNotEmpty() && formPassword.trim().length < 4) {
                                formError = "New password must be at least 4 non-space characters"
                            } else {
                                controller.updateStaffUser(
                                    id = target.id,
                                    firstname = formFirst.trim(),
                                    lastname = formLast.trim(),
                                    phone = formPhone.trim(),
                                    role = chosenRole,
                                    newPassword = formPassword,
                                ) { ok, err ->
                                    if (ok) showUserDialog = false else formError = err
                                }
                            }
                        }
                    },
                ) {
                    Text(if (busy) "Saving..." else if (isEdit) "Save Changes" else "Create Account")
                }
            },
            dismissButton = {
                TextButton(enabled = !busy, onClick = { showUserDialog = false }) { Text("Cancel") }
            },
        )
    }

    // ---- 14 Granular Permissions Editor Modal ----
    if (permTarget != null) {
        val target = permTarget!!
        AlertDialog(
            onDismissRequest = { if (!busy) permTarget = null },
            title = {
                Column {
                    Text("Permissions — ${target.displayName}", fontWeight = FontWeight.Bold, fontSize = 16.sp)
                    Text(target.email, fontSize = 12.sp, color = Color(0xFF64748B))
                }
            },
            text = {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 380.dp)
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    ALL_PERMISSIONS_META.forEach { (key, label) ->
                        val isSuperAdminOnlyFlag = key == "canReprint" || key == "canViewAllDevices" || key == "canViewOthersSales"
                        if (isSuperAdminOnlyFlag && !actorIsSuperAdmin) return@forEach
                        val checked = permDraft[key] == true
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = label,
                                    fontSize = 13.sp,
                                    color = GpowerNavy,
                                )
                                if (isSuperAdminOnlyFlag) {
                                    Text(
                                        text = when (key) {
                                            "canReprint" -> "Hidden by default • Super Admin controlled"
                                            "canViewAllDevices" -> "Bird's-eye view across all POS, desktop & web terminals"
                                            else -> "Turn OFF to lock user to their own sales only"
                                        },
                                        fontSize = 10.sp,
                                        color = Color(0xFF64748B),
                                    )
                                }
                            }
                            Switch(
                                checked = checked,
                                onCheckedChange = { next ->
                                    permDraft = permDraft.toMutableMap().apply { put(key, next) }
                                },
                            )
                        }
                        HorizontalDivider(color = Color(0xFFF1F5F9))
                    }

                    // Super Admin: Assign specific extra devices when user doesn't have All Devices access
                    if (actorIsSuperAdmin && permDraft["canViewAllDevices"] != true && devices.isNotEmpty()) {
                        Text(
                            text = "Extra Devices This User May View",
                            fontWeight = FontWeight.Bold,
                            fontSize = 13.sp,
                            color = GpowerBlue,
                            modifier = Modifier.padding(top = 8.dp),
                        )
                        Text(
                            text = "Users always see the device they sign in on. Check any extra devices below:",
                            fontSize = 11.sp,
                            color = Color(0xFF64748B),
                        )
                        devices.forEach { dev ->
                            val isAssigned = dev.deviceId in allowedDevicesDraft
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Checkbox(
                                    checked = isAssigned,
                                    onCheckedChange = { checked ->
                                        allowedDevicesDraft = if (checked) {
                                            allowedDevicesDraft + dev.deviceId
                                        } else {
                                            allowedDevicesDraft - dev.deviceId
                                        }
                                    },
                                )
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = dev.name + if (dev.isCurrent) " (This Device)" else "",
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = GpowerNavy,
                                    )
                                    Text(
                                        text = "${dev.type.uppercase()} • ${dev.lastSellerEmail.ifBlank { dev.deviceId }}",
                                        fontSize = 10.sp,
                                        color = Color(0xFF64748B),
                                    )
                                }
                            }
                        }
                    }

                    // Super Admin: Hide entire categories, types, or specific products for this user
                    if (actorIsSuperAdmin) {
                        HorizontalDivider(color = Color(0xFFE2E8F0), modifier = Modifier.padding(top = 8.dp))
                        Column(
                            modifier = Modifier.padding(top = 6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    text = "Hidden Categories & Products",
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 13.sp,
                                    color = GpowerRed,
                                )
                                if (userRestrictionsDraft.totalRuleCount > 0) {
                                    Surface(shape = RoundedCornerShape(10.dp), color = Color(0xFFFEE2E2)) {
                                        Text(
                                            text = "${userRestrictionsDraft.totalRuleCount} hidden",
                                            fontSize = 10.sp,
                                            fontWeight = FontWeight.Bold,
                                            color = GpowerRed,
                                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                                        )
                                    }
                                }
                            }
                            Text(
                                text = "Hide Cartons, Kilos, custom categories, or specific items from this user everywhere except Inventory lists.",
                                fontSize = 11.sp,
                                color = Color(0xFF64748B),
                            )
                            OutlinedButton(
                                onClick = { showUserVisibilityPicker = true },
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Icon(Icons.Default.VisibilityOff, contentDescription = null, tint = GpowerRed, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(6.dp))
                                Text(
                                    text = if (userRestrictionsDraft.totalRuleCount > 0) {
                                        "Edit Hidden Items (${userRestrictionsDraft.totalRuleCount})"
                                    } else {
                                        "Hide Categories / Products"
                                    },
                                    fontSize = 12.sp,
                                )
                            }
                        }
                    }
                }
            },
            confirmButton = {
                Button(
                    enabled = !busy,
                    colors = ButtonDefaults.buttonColors(containerColor = GpowerEmerald),
                    onClick = {
                        controller.saveStaffPermissions(
                            userId = target.id,
                            permissions = permDraft,
                            allowedDeviceIds = if (actorIsSuperAdmin) allowedDevicesDraft.toList() else null,
                            catalogRestrictions = if (actorIsSuperAdmin) userRestrictionsDraft else null,
                        ) { ok ->
                            if (ok) permTarget = null
                        }
                    },
                ) {
                    Text(if (busy) "Saving..." else "Save Permissions")
                }
            },
            dismissButton = {
                TextButton(enabled = !busy, onClick = { permTarget = null }) { Text("Cancel") }
            },
        )
    }

    if (showUserVisibilityPicker && permTarget != null && actorIsSuperAdmin) {
        CatalogVisibilityPickerDialog(
            targetLabel = permTarget!!.displayName,
            initialValue = userRestrictionsDraft,
            catalog = catalog,
            confirmLabel = "Apply",
            onDismiss = { showUserVisibilityPicker = false },
            onConfirm = { next ->
                userRestrictionsDraft = next
                showUserVisibilityPicker = false
            },
        )
    }

    // ---- Registered Devices Rename & Visibility Dialog (Super Admin) ----
    if (showDevicesDialog && actorIsSuperAdmin) {
        AlertDialog(
            onDismissRequest = { if (!busy) showDevicesDialog = false },
            title = { Text("Registered Devices (${devices.size})", fontWeight = FontWeight.Bold) },
            text = {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 380.dp)
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    if (devices.isEmpty()) {
                        Text("No devices registered yet.", fontSize = 12.sp, color = Color(0xFF64748B))
                    } else {
                        devices.forEach { dev ->
                            val draftName = renameDrafts[dev.deviceId] ?: dev.name
                            val hiddenRules = dev.catalogRestrictions.totalRuleCount
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(
                                    text = "${dev.type.uppercase()}${if (dev.isCurrent) " • THIS DEVICE" else ""} • ${dev.lastSellerEmail.ifBlank { dev.deviceId }}",
                                    fontSize = 10.sp,
                                    color = Color(0xFF64748B),
                                )
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    OutlinedTextField(
                                        value = draftName,
                                        onValueChange = { next ->
                                            renameDrafts = renameDrafts.toMutableMap().apply { put(dev.deviceId, next) }
                                        },
                                        singleLine = true,
                                        modifier = Modifier.weight(1f),
                                    )
                                    Button(
                                        enabled = !busy && draftName.trim().isNotEmpty() && draftName.trim() != dev.name,
                                        onClick = {
                                            controller.renameDevice(dev.deviceId, draftName)
                                        },
                                    ) {
                                        Text("Save", fontSize = 11.sp)
                                    }
                                }
                                OutlinedButton(
                                    enabled = !busy,
                                    onClick = { deviceVisibilityTarget = dev },
                                    modifier = Modifier.fillMaxWidth(),
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                ) {
                                    Icon(Icons.Default.VisibilityOff, contentDescription = null, tint = GpowerRed, modifier = Modifier.size(14.dp))
                                    Spacer(Modifier.width(6.dp))
                                    Text(
                                        text = if (hiddenRules > 0) {
                                            "Hidden Items ($hiddenRules rule${if (hiddenRules == 1) "" else "s"})"
                                        } else {
                                            "Hide Categories / Products on Device"
                                        },
                                        fontSize = 11.sp,
                                        color = if (hiddenRules > 0) GpowerRed else GpowerNavy,
                                    )
                                }
                            }
                            HorizontalDivider(color = Color(0xFFF1F5F9))
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(enabled = !busy, onClick = { showDevicesDialog = false }) { Text("Close") }
            },
        )
    }

    if (deviceVisibilityTarget != null && actorIsSuperAdmin) {
        val dev = deviceVisibilityTarget!!
        CatalogVisibilityPickerDialog(
            targetLabel = dev.name + if (dev.isCurrent) " (This Device)" else "",
            initialValue = dev.catalogRestrictions,
            catalog = catalog,
            busy = busy,
            confirmLabel = "Save Device Visibility",
            onDismiss = { deviceVisibilityTarget = null },
            onConfirm = { next ->
                controller.saveDeviceCatalogRestrictions(dev.deviceId, next) { ok, _ ->
                    if (ok) deviceVisibilityTarget = null
                }
            },
        )
    }

    if (resetTargetUser != null && actorIsSuperAdmin) {
        val target = resetTargetUser!!
        SinglePasswordResetDialog(
            user = target,
            busy = busy,
            onDismiss = { resetTargetUser = null },
            onToast = { controller.showToast(it) },
            onSubmit = { newPassword, onResult ->
                controller.resetStaffPasswords(listOf(target to newPassword)) { ok, _, err ->
                    onResult(ok, err)
                }
            },
        )
    }

    if (showBulkResetDialog && actorIsSuperAdmin) {
        BulkPasswordResetDialog(
            users = users,
            currentUserId = session?.id ?: "",
            busy = busy,
            onDismiss = { showBulkResetDialog = false },
            onToast = { controller.showToast(it) },
            onSubmit = { entries, onResult ->
                controller.resetStaffPasswords(entries) { ok, updatedIds, err ->
                    onResult(ok, updatedIds, err)
                }
            },
        )
    }

    // ---- Delete Staff Confirmation ----
    if (deleteCandidate != null) {
        val target = deleteCandidate!!
        AlertDialog(
            onDismissRequest = { if (!busy) deleteCandidate = null },
            title = { Text("Delete Staff Account?", fontWeight = FontWeight.Bold, color = GpowerRed) },
            text = { Text("Permanently remove ${target.displayName} (${target.email})?", fontSize = 13.sp) },
            confirmButton = {
                Button(
                    enabled = !busy,
                    colors = ButtonDefaults.buttonColors(containerColor = GpowerRed),
                    onClick = {
                        controller.deleteStaffUser(target)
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
