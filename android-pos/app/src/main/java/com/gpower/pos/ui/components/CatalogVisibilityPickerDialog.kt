package com.gpower.pos.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.material.icons.automirrored.filled.Label
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.Layers
import androidx.compose.material.icons.filled.RestartAlt
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gpower.pos.data.model.CatalogItem
import com.gpower.pos.data.model.CatalogRestrictions
import com.gpower.pos.ui.theme.GpowerAmber
import com.gpower.pos.ui.theme.GpowerBlue
import com.gpower.pos.ui.theme.GpowerEmerald
import com.gpower.pos.ui.theme.GpowerNavy
import com.gpower.pos.ui.theme.GpowerRed
import java.util.Locale

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CatalogVisibilityPickerDialog(
    targetLabel: String,
    initialValue: CatalogRestrictions,
    catalog: List<CatalogItem>,
    busy: Boolean = false,
    confirmLabel: String = "Save Visibility",
    onDismiss: () -> Unit,
    onConfirm: (CatalogRestrictions) -> Unit,
) {
    var draft by remember(targetLabel, initialValue) { mutableStateOf(initialValue.sanitized()) }
    var itemSearch by remember { mutableStateOf("") }
    var itemTypeFilter by remember { mutableStateOf("All") } // All | Cartons | Kilos

    val allCategories = remember(catalog, draft.hiddenCategories) {
        val map = LinkedHashMap<String, String>()
        for (item in catalog) {
            val clean = item.category.trim()
            if (clean.isNotEmpty()) {
                val lower = clean.lowercase(Locale.US)
                if (!map.containsKey(lower)) map[lower] = clean
            }
        }
        for (cat in draft.hiddenCategories) {
            val clean = cat.trim()
            if (clean.isNotEmpty()) {
                val lower = clean.lowercase(Locale.US)
                if (!map.containsKey(lower)) map[lower] = clean
            }
        }
        map.values.sortedBy { it.lowercase(Locale.US) }
    }

    val categoryCounts = remember(catalog) {
        val counts = mutableMapOf<String, Int>()
        for (item in catalog) {
            val lower = item.category.trim().lowercase(Locale.US)
            if (lower.isNotEmpty()) {
                counts[lower] = (counts[lower] ?: 0) + 1
            }
        }
        counts
    }

    val filteredItems = remember(catalog, itemSearch, itemTypeFilter) {
        val q = itemSearch.trim().lowercase(Locale.US)
        catalog.filter { item ->
            val typeOk = itemTypeFilter == "All" || item.type == itemTypeFilter
            val searchOk = q.isEmpty() ||
                item.name.lowercase(Locale.US).contains(q) ||
                item.category.lowercase(Locale.US).contains(q) ||
                item.type.lowercase(Locale.US).contains(q)
            typeOk && searchOk
        }
    }

    val hiddenCatLower = remember(draft.hiddenCategories) {
        draft.hiddenCategories.map { it.lowercase(Locale.US) }.toSet()
    }

    fun toggleSaleType(saleType: String) {
        val next = if (saleType in draft.hiddenSaleTypes) {
            draft.hiddenSaleTypes.filterNot { it == saleType }
        } else {
            draft.hiddenSaleTypes + saleType
        }
        draft = draft.copy(hiddenSaleTypes = next).sanitized()
    }

    fun toggleCategory(cat: String) {
        val exists = draft.hiddenCategories.any { it.equals(cat, ignoreCase = true) }
        val next = if (exists) {
            draft.hiddenCategories.filterNot { it.equals(cat, ignoreCase = true) }
        } else {
            draft.hiddenCategories + cat
        }
        draft = draft.copy(hiddenCategories = next).sanitized()
    }

    fun toggleItem(item: CatalogItem) {
        draft = if (item.isCarton) {
            val next = if (item.id in draft.hiddenStockIds) {
                draft.hiddenStockIds.filterNot { it == item.id }
            } else {
                draft.hiddenStockIds + item.id
            }
            draft.copy(hiddenStockIds = next).sanitized()
        } else {
            val next = if (item.id in draft.hiddenProductIds) {
                draft.hiddenProductIds.filterNot { it == item.id }
            } else {
                draft.hiddenProductIds + item.id
            }
            draft.copy(hiddenProductIds = next).sanitized()
        }
    }

    val totalRules = draft.totalRuleCount

    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(
                        modifier = Modifier.weight(1f),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(
                            Icons.Default.VisibilityOff,
                            contentDescription = null,
                            tint = GpowerRed,
                            modifier = Modifier.size(18.dp),
                        )
                        Spacer(Modifier.width(6.dp))
                        Text(
                            text = "Hide Items",
                            fontWeight = FontWeight.Bold,
                            fontSize = 16.sp,
                            color = GpowerNavy,
                        )
                    }
                    if (totalRules > 0) {
                        TextButton(
                            onClick = { draft = CatalogRestrictions.EMPTY },
                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                        ) {
                            Icon(Icons.Default.RestartAlt, contentDescription = null, modifier = Modifier.size(14.dp))
                            Spacer(Modifier.width(2.dp))
                            Text("Show All", fontSize = 11.sp)
                        }
                    }
                }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(
                        text = targetLabel,
                        fontSize = 12.sp,
                        color = Color(0xFF475569),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    if (totalRules > 0) {
                        Surface(shape = RoundedCornerShape(10.dp), color = Color(0xFFFEE2E2)) {
                            Text(
                                text = "$totalRules hidden",
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Bold,
                                color = GpowerRed,
                                modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                            )
                        }
                    }
                }
            }
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 430.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(
                    text = "Checked items are hidden everywhere (Sell POS, barcode scan, checkout, dashboard alerts & analytics filters) except Inventory lists. Super Admins always see all products.",
                    fontSize = 11.sp,
                    color = Color(0xFF64748B),
                )

                // 1. Hide Entire Product Type
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Default.Layers, contentDescription = null, tint = Color(0xFF4F46E5), modifier = Modifier.size(15.dp))
                        Spacer(Modifier.width(5.dp))
                        Text("Hide Entire Product Type", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = GpowerNavy)
                    }
                    listOf("Cartons" to "Hide all Cartons (Stock)", "Kilos" to "Hide all Kilos (Products)").forEach { (typeKey, label) ->
                        val isHidden = typeKey in draft.hiddenSaleTypes
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = if (isHidden) Color(0xFFFEF2F2) else Color(0xFFF8FAFC),
                            border = BorderStroke(1.dp, if (isHidden) Color(0xFFFCA5A5) else Color(0xFFE2E8F0)),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { toggleSaleType(typeKey) },
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Checkbox(
                                    checked = isHidden,
                                    onCheckedChange = { toggleSaleType(typeKey) },
                                    colors = CheckboxDefaults.colors(checkedColor = GpowerRed),
                                )
                                Column {
                                    Text(
                                        text = label,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = if (isHidden) Color(0xFF991B1B) else GpowerNavy,
                                    )
                                    Text(
                                        text = if (isHidden) "Hidden on POS & checkout" else "Visible by default",
                                        fontSize = 10.sp,
                                        color = Color(0xFF64748B),
                                    )
                                }
                            }
                        }
                    }
                }

                HorizontalDivider(color = Color(0xFFF1F5F9))

                // 2. Hide Entire Custom Categories
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.AutoMirrored.Filled.Label, contentDescription = null, tint = GpowerAmber, modifier = Modifier.size(15.dp))
                            Spacer(Modifier.width(5.dp))
                            Text(
                                "Hide Entire Categories (${allCategories.size})",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold,
                                color = GpowerNavy,
                            )
                        }
                        if (draft.hiddenCategories.isNotEmpty()) {
                            Text(
                                "${draft.hiddenCategories.size} hidden",
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Bold,
                                color = GpowerRed,
                            )
                        }
                    }
                    if (allCategories.isEmpty()) {
                        Text(
                            text = "No custom categories yet. Assign categories in Inventory to hide whole groups in one tap.",
                            fontSize = 11.sp,
                            color = Color(0xFF94A3B8),
                        )
                    } else {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            allCategories.forEach { cat ->
                                val isHidden = cat.lowercase(Locale.US) in hiddenCatLower
                                val count = categoryCounts[cat.lowercase(Locale.US)] ?: 0
                                FilterChip(
                                    selected = isHidden,
                                    onClick = { toggleCategory(cat) },
                                    leadingIcon = if (isHidden) {
                                        {
                                            Icon(
                                                Icons.Default.VisibilityOff,
                                                contentDescription = null,
                                                modifier = Modifier.size(13.dp),
                                            )
                                        }
                                    } else null,
                                    colors = FilterChipDefaults.filterChipColors(
                                        selectedContainerColor = GpowerRed,
                                        selectedLabelColor = Color.White,
                                        selectedLeadingIconColor = Color.White,
                                    ),
                                    label = { Text("$cat ($count)", fontSize = 11.sp) },
                                )
                            }
                        }
                    }
                }

                HorizontalDivider(color = Color(0xFFF1F5F9))

                // 3. Hide Specific Products
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Default.Inventory2, contentDescription = null, tint = GpowerBlue, modifier = Modifier.size(15.dp))
                        Spacer(Modifier.width(5.dp))
                        Text(
                            "Hide Specific Products (${catalog.size})",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                            color = GpowerNavy,
                        )
                    }
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        listOf("All", "Cartons", "Kilos").forEach { tab ->
                            FilterChip(
                                selected = itemTypeFilter == tab,
                                onClick = { itemTypeFilter = tab },
                                label = { Text(tab, fontSize = 11.sp) },
                            )
                        }
                    }
                    OutlinedTextField(
                        value = itemSearch,
                        onValueChange = { itemSearch = it },
                        placeholder = { Text("Search product or category...", fontSize = 12.sp) },
                        leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, modifier = Modifier.size(16.dp)) },
                        trailingIcon = {
                            if (itemSearch.isNotEmpty()) {
                                IconButton(onClick = { itemSearch = "" }) {
                                    Icon(Icons.Default.Close, contentDescription = "Clear", modifier = Modifier.size(16.dp))
                                }
                            }
                        },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )

                    if (filteredItems.isEmpty()) {
                        Text(
                            "No matching products found.",
                            fontSize = 11.sp,
                            color = Color(0xFF94A3B8),
                            modifier = Modifier.padding(vertical = 8.dp),
                        )
                    } else {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            filteredItems.forEach { item ->
                                val explicitlyHidden = if (item.isCarton) {
                                    item.id in draft.hiddenStockIds
                                } else {
                                    item.id in draft.hiddenProductIds
                                }
                                val hiddenByType = item.type in draft.hiddenSaleTypes
                                val hiddenByCat = item.category.isNotBlank() &&
                                    item.category.lowercase(Locale.US) in hiddenCatLower
                                val effectiveHidden = explicitlyHidden || hiddenByType || hiddenByCat

                                Surface(
                                    shape = RoundedCornerShape(8.dp),
                                    color = when {
                                        explicitlyHidden -> Color(0xFFFEF2F2)
                                        effectiveHidden -> Color(0xFFFFFBEB)
                                        else -> Color(0xFFF8FAFC)
                                    },
                                    border = BorderStroke(
                                        1.dp,
                                        when {
                                            explicitlyHidden -> Color(0xFFFCA5A5)
                                            effectiveHidden -> Color(0xFFFDE68A)
                                            else -> Color(0xFFE2E8F0)
                                        },
                                    ),
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable { toggleItem(item) },
                                ) {
                                    Row(
                                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 4.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Checkbox(
                                            checked = explicitlyHidden,
                                            onCheckedChange = { toggleItem(item) },
                                            colors = CheckboxDefaults.colors(checkedColor = GpowerRed),
                                        )
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(
                                                text = item.name,
                                                fontSize = 12.sp,
                                                fontWeight = FontWeight.SemiBold,
                                                color = if (explicitlyHidden) Color(0xFF991B1B) else GpowerNavy,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                            Row(
                                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                            ) {
                                                Text(
                                                    text = item.type.uppercase(),
                                                    fontSize = 9.sp,
                                                    fontWeight = FontWeight.Bold,
                                                    color = if (item.isCarton) GpowerBlue else GpowerEmerald,
                                                )
                                                if (item.category.isNotBlank()) {
                                                    Text(
                                                        text = "• ${item.category}",
                                                        fontSize = 9.sp,
                                                        color = Color(0xFF64748B),
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis,
                                                    )
                                                }
                                                if (!explicitlyHidden && effectiveHidden) {
                                                    Text(
                                                        text = "(via ${if (hiddenByType) "type" else "category"})",
                                                        fontSize = 9.sp,
                                                        fontWeight = FontWeight.Bold,
                                                        color = GpowerAmber,
                                                    )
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
        },
        confirmButton = {
            Button(
                enabled = !busy,
                colors = ButtonDefaults.buttonColors(containerColor = GpowerBlue),
                onClick = { onConfirm(draft.sanitized()) },
            ) {
                Text(if (busy) "Saving..." else confirmLabel)
            }
        },
        dismissButton = {
            TextButton(enabled = !busy, onClick = onDismiss) {
                Text("Cancel")
            }
        },
    )
}
