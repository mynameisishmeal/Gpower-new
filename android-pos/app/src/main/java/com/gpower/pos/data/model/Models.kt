package com.gpower.pos.data.model

import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import kotlin.math.roundToLong

data class UserSession(
    val id: String,
    val email: String,
    val role: String,
    val firstname: String = "",
    val lastname: String = "",
    val token: String,
    val permissions: Map<String, Boolean> = emptyMap(),
) {
    val displayName: String
        get() = listOf(firstname, lastname).filter { it.isNotBlank() }.joinToString(" ").ifBlank { email }

    val isSuperAdmin: Boolean
        get() {
            val r = role.trim().lowercase(Locale.US)
            return r == "sadmin" || r == "super admin"
        }

    fun hasPermission(key: String): Boolean = isSuperAdmin || permissions[key] == true
}

data class ServerEndpoint(
    val id: String,
    val name: String,
    val url: String,
    val type: String = "custom", // local-pc | vps | vercel | custom
    val priority: Int = 1,
    val enabled: Boolean = true,
    val isOnline: Boolean? = null,
    val lastLatencyMs: Long? = null,
)

data class CatalogItem(
    val id: String,
    val type: String, // "Cartons" or "Kilos"
    val name: String,
    val barcode: String = "",
    val price: Double,
    val availableQuantity: Double? = null, // null for Kilos catalog items
    val weight: Double = 0.0,
) {
    val isCarton: Boolean get() = type == "Cartons"
    val uniqueKey: String get() = "$type::${id.ifBlank { name }}"
}

data class Customer(
    val id: String,
    val name: String,
    val phone: String = "",
    val email: String = "",
    val address: String = "",
    val totalPurchases: Double = 0.0,
)

data class CartItem(
    val item: CatalogItem,
    val quantity: Double,
) {
    val lineTotal: Double get() = roundCurrency(item.price * quantity)
}

data class PaymentEntry(
    val method: String, // cash | transfer | card | credit
    val amount: Double,
)

data class ReceiptItem(
    val name: String,
    val saleType: String,
    val price: Double,
    val quantity: Double,
    val total: Double,
)

data class ReceiptData(
    val saleNo: Int? = null,
    val sharedId: String = "",
    val clientRequestId: String = "",
    val isOfflineQueued: Boolean = false,
    val dateTime: String,
    val seller: String,
    val customerName: String = "",
    val items: List<ReceiptItem>,
    val subtotal: Double,
    val discount: Double,
    val total: Double,
    val payments: List<PaymentEntry>,
)

data class PendingSale(
    val clientRequestId: String,
    val payloadJson: String,
    val receiptSummaryJson: String,
    val totalAmount: Double,
    val itemCount: Int,
    val customerName: String,
    val createdAt: Long,
    val attempts: Int = 0,
    val status: String = "pending", // pending | syncing | failed
    val lastError: String = "",
)

data class SaleHistoryRow(
    val id: String,
    val saleNo: Int,
    val sharedId: String,
    val productName: String,
    val productPrice: Double,
    val productQuantity: Double,
    val productTotal: Double,
    val paymentMethod: String,
    val saleType: String,
    val seller: String,
    val saleDate: String,
    val saleTime: String,
    val customerName: String,
    val discount: Double = 0.0,
)

data class StoreSettings(
    val storeName: String = "GPOWER CRM",
    val storeAddress: String = "",
    val receiptFooter: String = "Thank you for your patronage!",
    val receiptDisclaimer: String = "",
    val paperWidth: Int = 58,
    val headerTextSize: Int = 1,
    val storeNameSize: Int = 3,
    val addressSize: Int = 0,
    val itemsSize: Int = 0,
    val priceSize: Int = 0,
    val totalSize: Int = 2,
    val footerSize: Int = 0,
    val showDateTime: Boolean = true,
    val showSeller: Boolean = true,
    val showCustomer: Boolean = true,
    val showDiscount: Boolean = true,
    val showPaymentMethod: Boolean = true,
    val autoCut: Boolean = true,
    val serverEndpoints: List<ServerEndpoint> = emptyList(),
)

data class SyncStatus(
    val pendingCount: Int = 0,
    val failedCount: Int = 0,
    val isSyncing: Boolean = false,
    val lastSyncedAt: Long = 0L,
    val lastMessage: String = "",
)

data class ActiveServerStatus(
    val endpoint: ServerEndpoint? = null,
    val isOnline: Boolean = false,
    val latencyMs: Long = 0L,
    val lastCheckedAt: Long = 0L,
)

fun roundCurrency(value: Double): Double {
    if (!value.isFinite()) return 0.0
    return (value * 100.0).roundToLong() / 100.0
}

fun formatNaira(amount: Double, asciiSafe: Boolean = false): String {
    val nf = NumberFormat.getNumberInstance(Locale.US).apply {
        minimumFractionDigits = 2
        maximumFractionDigits = 2
    }
    val prefix = if (asciiSafe) "N" else "₦"
    return "$prefix${nf.format(roundCurrency(amount))}"
}

fun formatQty(qty: Double): String {
    val rounded = roundCurrency(qty)
    return if (rounded % 1.0 == 0.0) {
        rounded.toLong().toString()
    } else {
        String.format(Locale.US, "%.2f", rounded).trimEnd('0').trimEnd('.')
    }
}

/** Matches backend D-M-YYYY format (no leading zeros). */
fun todayDMY(): String {
    val cal = Calendar.getInstance()
    return "${cal.get(Calendar.DAY_OF_MONTH)}-${cal.get(Calendar.MONTH) + 1}-${cal.get(Calendar.YEAR)}"
}

fun currentDateTimeDisplay(): String {
    return SimpleDateFormat("EEE, MMM d, yyyy h:mm a", Locale.US).format(Date())
}
