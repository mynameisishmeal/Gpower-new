package com.gpower.pos.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Print
import androidx.compose.material.icons.filled.QrCode2
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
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
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gpower.pos.data.model.CatalogItem
import com.gpower.pos.data.model.formatNaira
import com.gpower.pos.data.model.formatQty
import com.gpower.pos.hardware.BarcodeGenerator
import com.gpower.pos.ui.PosController
import com.gpower.pos.ui.theme.GpowerAmber
import com.gpower.pos.ui.theme.GpowerBlue
import com.gpower.pos.ui.theme.GpowerEmerald
import com.gpower.pos.ui.theme.GpowerNavy

@Composable
fun InventoryScreen(controller: PosController) {
    val catalog by controller.catalog.collectAsState()
    val session by controller.session.collectAsState()
    val busy by controller.busy.collectAsState()

    var search by remember { mutableStateOf("") }
    var previewItem by remember { mutableStateOf<CatalogItem?>(null) }

    val canManage = session?.hasPermission("canManageInventory") == true

    val filtered = remember(catalog, search) {
        val q = search.trim().lowercase()
        if (q.isEmpty()) catalog
        else catalog.filter {
            it.name.lowercase().contains(q) || it.barcode.lowercase().contains(q)
        }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(Color.White)
                .padding(12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OutlinedTextField(
                value = search,
                onValueChange = { search = it },
                placeholder = { Text("Search stock, kilos, or barcode...") },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                singleLine = true,
                modifier = Modifier.weight(1f),
                shape = RoundedCornerShape(12.dp),
            )
            IconButton(onClick = { controller.refreshAllData() }) {
                Icon(Icons.Default.Refresh, contentDescription = "Refresh")
            }
        }

        LazyColumn(
            modifier = Modifier.weight(1f),
            contentPadding = PaddingValues(12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            items(filtered, key = { it.uniqueKey }) { item ->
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
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(item.name, fontWeight = FontWeight.Bold, fontSize = 15.sp, color = GpowerNavy)
                                Text(
                                    text = if (item.isCarton) {
                                        "Cartons • Qty: ${formatQty(item.availableQuantity ?: 0.0)} • ${formatNaira(item.price)}"
                                    } else {
                                        "Kilos • ${formatNaira(item.price)} / kg"
                                    },
                                    fontSize = 12.sp,
                                    color = Color(0xFF64748B),
                                )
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

                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            if (item.barcode.isNotBlank()) {
                                Text(
                                    text = "Barcode: ${item.barcode}",
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 12.sp,
                                    color = GpowerEmerald,
                                    fontWeight = FontWeight.SemiBold,
                                )
                            } else {
                                Text("No barcode assigned", fontSize = 12.sp, color = Color.Gray)
                            }

                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                if (item.barcode.isNotBlank()) {
                                    OutlinedButton(
                                        onClick = { previewItem = item },
                                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                    ) {
                                        Icon(Icons.Default.QrCode2, contentDescription = null)
                                        Spacer(Modifier.width(4.dp))
                                        Text("View", fontSize = 12.sp)
                                    }
                                    Button(
                                        onClick = { controller.printBarcodeLabel(item) },
                                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                    ) {
                                        Icon(Icons.Default.Print, contentDescription = null)
                                        Spacer(Modifier.width(4.dp))
                                        Text("Label", fontSize = 12.sp)
                                    }
                                } else if (canManage) {
                                    Button(
                                        onClick = { controller.generateBarcodeForItem(item) },
                                        enabled = !busy,
                                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                    ) {
                                        Icon(Icons.Default.AutoAwesome, contentDescription = null)
                                        Spacer(Modifier.width(4.dp))
                                        Text("Generate EAN-13", fontSize = 12.sp)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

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
                Button(onClick = { controller.printBarcodeLabel(item) }) {
                    Icon(Icons.Default.Print, contentDescription = null)
                    Spacer(Modifier.width(6.dp))
                    Text("Print Label on Z108")
                }
            },
            dismissButton = {
                TextButton(onClick = { previewItem = null }) { Text("Close") }
            },
        )
    }
}
