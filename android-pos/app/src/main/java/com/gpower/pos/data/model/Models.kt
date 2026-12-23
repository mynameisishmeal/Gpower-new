package com.gpower.pos.data.model

import org.json.JSONArray
import org.json.JSONObject
import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.roundToLong

const val DEFAULT_STORE_TIMEZONE = "Africa/Lagos"

val STORE_TIMEZONE_PRESETS: List<Pair<String, String>> = listOf(
    "Africa/Lagos" to "Nigeria — WAT (Africa/Lagos, UTC+1)",
    "Africa/Accra" to "Ghana — GMT (Africa/Accra, UTC+0)",
    "Africa/Johannesburg" to "South Africa — SAST (UTC+2)",
    "Africa/Nairobi" to "Kenya — EAT (UTC+3)",
    "Europe/London" to "UK — London (Europe/London)",
    "America/New_York" to "US Eastern (America/New_York)",
    "America/Chicago" to "US Central (America/Chicago)",
    "America/Los_Angeles" to "US Pacific (America/Los_Angeles)",
    "Asia/Dubai" to "UAE — Dubai (UTC+4)",
    "UTC" to "UTC (UTC+0)",
)

@Volatile
private var activeStoreTimezoneId: String = DEFAULT_STORE_TIMEZONE

fun setActiveStoreTimeZone(tzId: String?) {
    val clean = tzId?.trim().orEmpty()
    if (clean.isNotEmpty() && TimeZone.getAvailableIDs().contains(clean)) {
        activeStoreTimezoneId = clean
    } else if (clean.isEmpty()) {
        activeStoreTimezoneId = DEFAULT_STORE_TIMEZONE
    }
}

fun getActiveStoreTimeZone(): TimeZone = TimeZone.getTimeZone(activeStoreTimezoneId)

data class CatalogRestrictions(
    val hiddenSaleTypes: List<String> = emptyList(), // "Cartons" | "Kilos"
    val hiddenCategories: List<String> = emptyList(),
    val hiddenStockIds: List<String> = emptyList(),
    val hiddenProductIds: List<String> = emptyList(),
) {
    val isEmpty: Boolean
        get() = hiddenSaleTypes.isEmpty() &&
            hiddenCategories.isEmpty() &&
            hiddenStockIds.isEmpty() &&
            hiddenProductIds.isEmpty()

    val totalRuleCount: Int
        get() = hiddenSaleTypes.size + hiddenCategories.size + hiddenStockIds.size + hiddenProductIds.size

    fun sanitized(): CatalogRestrictions {
        val types = hiddenSaleTypes.filter { it == "Cartons" || it == "Kilos" }.distinct()
        val seenCats = mutableSetOf<String>()
        val cats = mutableListOf<String>()
        for (c in hiddenCategories) {
            val clean = normalizeName(c).take(60)
            val lower = clean.lowercase(Locale.US)
            if (clean.isNotEmpty() && seenCats.add(lower)) {
                cats.add(clean)
            }
        }
        return CatalogRestrictions(
            hiddenSaleTypes = types,
            hiddenCategories = cats.take(200),
            hiddenStockIds = hiddenStockIds.map { it.trim() }.filter { it.isNotEmpty() }.distinct().take(500),
            hiddenProductIds = hiddenProductIds.map { it.trim() }.filter { it.isNotEmpty() }.distinct().take(500),
        )
    }

    fun union(other: CatalogRestrictions): CatalogRestrictions {
        if (this.isEmpty) return other.sanitized()
        if (other.isEmpty) return this.sanitized()
        return CatalogRestrictions(
            hiddenSaleTypes = hiddenSaleTypes + other.hiddenSaleTypes,
            hiddenCategories = hiddenCategories + other.hiddenCategories,
            hiddenStockIds = hiddenStockIds + other.hiddenStockIds,
            hiddenProductIds = hiddenProductIds + other.hiddenProductIds,
        ).sanitized()
    }

    fun isHidden(saleType: String, itemId: String, category: String): Boolean {
        if (isEmpty) return false
        if (saleType in hiddenSaleTypes) return true
        val cleanCat = normalizeName(category).lowercase(Locale.US)
        if (cleanCat.isNotEmpty() && hiddenCategories.any { it.equals(cleanCat, ignoreCase = true) }) {
            return true
        }
        if (itemId.isNotBlank()) {
            if (saleType == "Cartons" && itemId in hiddenStockIds) return true
            if (saleType == "Kilos" && itemId in hiddenProductIds) return true
        }
        return false
    }

    fun isHidden(item: CatalogItem): Boolean = isHidden(item.type, item.id, item.category)

    fun toJsonObject(): JSONObject = JSONObject().apply {
        put("hiddenSaleTypes", JSONArray(hiddenSaleTypes))
        put("hiddenCategories", JSONArray(hiddenCategories))
        put("hiddenStockIds", JSONArray(hiddenStockIds))
        put("hiddenProductIds", JSONArray(hiddenProductIds))
    }

    companion object {
        val EMPTY = CatalogRestrictions()

        fun fromJsonObject(obj: JSONObject?): CatalogRestrictions {
            if (obj == null) return EMPTY
            fun arr(key: String): List<String> {
                val a = obj.optJSONArray(key) ?: return emptyList()
                val out = mutableListOf<String>()
                for (i in 0 until a.length()) {
                    val v = a.optString(i, "").trim()
                    if (v.isNotEmpty()) out.add(v)
                }
                return out
            }
            return CatalogRestrictions(
                hiddenSaleTypes = arr("hiddenSaleTypes"),
                hiddenCategories = arr("hiddenCategories"),
                hiddenStockIds = arr("hiddenStockIds"),
                hiddenProductIds = arr("hiddenProductIds"),
            ).sanitized()
        }

        fun fromJsonString(raw: String?): CatalogRestrictions {
            if (raw.isNullOrBlank()) return EMPTY
            return runCatching { fromJsonObject(JSONObject(raw)) }.getOrDefault(EMPTY)
        }
    }
}

data class DeviceRecord(
    val deviceId: String,
    val name: String,
    val type: String = "android", // android | desktop | web
    val lastSellerEmail: String = "",
    val lastSeenAt: Long = 0L,
    val isCurrent: Boolean = false,
    val catalogRestrictions: CatalogRestrictions = CatalogRestrictions.EMPTY,
)

data class UserSession(
    val id: String,
    val email: String,
    val role: String,
    val firstname: String = "",
    val lastname: String = "",
    val phonenumber: String = "",
    val token: String,
    val permissions: Map<String, Boolean> = emptyMap(),
    val allowedDeviceIds: List<String> = emptyList(),
    val catalogRestrictions: CatalogRestrictions = CatalogRestrictions.EMPTY,
) {
    val displayName: String
        get() = listOf(firstname, lastname).filter { it.isNotBlank() }.joinToString(" ").ifBlank { email }

    val isSuperAdmin: Boolean
        get() {
            val r = role.trim().lowercase(Locale.US)
            return r == "sadmin" || r == "super admin"
        }

    val canViewAllDevices: Boolean
        get() = isSuperAdmin || permissions["canViewAllDevices"] == true

    val canViewOthersSales: Boolean
        get() = isSuperAdmin || permissions["canViewOthersSales"] != false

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
    val category: String = "",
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
    val deviceName: String = "",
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
    val deviceId: String = "",
    val deviceName: String = "",
    val deviceType: String = "",
)

data class StoreSettings(
    val storeName: String = "GPOWER CRM",
    val timezone: String = DEFAULT_STORE_TIMEZONE,
    val storeAddress: String = "",
    val receiptFooter: String = "Thank you for your patronage!",
    val receiptDisclaimer: String = "",
    val lowStockThreshold: Int = 10,
    val inventoryAlertsEnabled: Boolean = false,
    val saleAlertsEnabled: Boolean = false,
    val alertEmail: String = "",
    val alertTelegram: String = "",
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

data class CreditPaymentRecord(
    val amount: Double,
    val paymentDate: String,
    val paymentMethod: String,
)

data class CreditRecord(
    val id: String,
    val customerId: String,
    val customerName: String,
    val saleId: String,
    val amount: Double,
    val amountPaid: Double,
    val amountRemaining: Double,
    val status: String, // pending | partial | paid
    val saleDate: String,
    val dueDate: String = "",
    val payments: List<CreditPaymentRecord> = emptyList(),
)

data class ExpenseRecord(
    val id: String,
    val description: String,
    val amount: Double,
    val category: String,
    val expenseDate: String,
    val paymentMethod: String,
    val addedBy: String,
    val notes: String = "",
)

data class StaffUser(
    val id: String,
    val email: String,
    val firstname: String = "",
    val lastname: String = "",
    val phonenumber: String = "",
    val role: String = "worker",
    val permissions: Map<String, Boolean> = emptyMap(),
    val allowedDeviceIds: List<String> = emptyList(),
    val catalogRestrictions: CatalogRestrictions = CatalogRestrictions.EMPTY,
) {
    val displayName: String
        get() = listOf(firstname, lastname).filter { it.isNotBlank() }.joinToString(" ").ifBlank { email }

    val normalizedRole: String
        get() {
            val r = role.trim().lowercase(Locale.US)
            return if (r == "super admin") "sadmin" else r.ifBlank { "worker" }
        }
}

data class TopProductStat(
    val name: String,
    val quantity: Double,
    val revenue: Double,
    val saleType: String = "Cartons",
)

data class SellerStat(
    val seller: String,
    val receiptCount: Int,
    val revenue: Double,
)

data class CustomerStat(
    val customerName: String,
    val receiptCount: Int,
    val revenue: Double,
)

data class TrendPointStat(
    val label: String,
    val revenue: Double,
    val receiptCount: Int,
)

data class DashboardStats(
    val scopeLabel: String = "",
    val todayRevenue: Double = 0.0,
    val todayReceiptCount: Int = 0,
    val todayExpenses: Double = 0.0,
    val totalCartonUnits: Double = 0.0,
    val lowStockItems: List<CatalogItem> = emptyList(),
    val totalCustomers: Int = 0,
    val pendingCreditsCount: Int = 0,
    val totalCreditOwed: Double = 0.0,
    val paymentBreakdown: Map<String, Double> = emptyMap(),
)

data class AnalyticsSummary(
    val scopeLabel: String = "",
    val periodLabel: String = "Today",
    val revenue: Double = 0.0,
    val expenses: Double = 0.0,
    val netProfit: Double = 0.0,
    val totalDiscount: Double = 0.0,
    val creditOwed: Double = 0.0,
    val receiptCount: Int = 0,
    val avgOrderValue: Double = 0.0,
    val previousRevenue: Double? = null,
    val previousReceiptCount: Int? = null,
    val paymentBreakdown: Map<String, Double> = emptyMap(),
    val trend: List<TrendPointStat> = emptyList(),
    val topProducts: List<TopProductStat> = emptyList(),
    val topCustomers: List<CustomerStat> = emptyList(),
    val sellerLeaderboard: List<SellerStat> = emptyList(),
    val availableSellers: List<String> = emptyList(),
)

val ALL_PERMISSIONS_META: List<Pair<String, String>> = listOf(
    "canViewDashboard" to "View Dashboard",
    "canSell" to "Sell POS",
    "canViewSales" to "View Sales History",
    "canReprint" to "Reprint Receipts",
    "canManageReceipts" to "Delete & Manage Receipts",
    "canViewInventory" to "View Stock & Products",
    "canManageInventory" to "Add / Edit / Delete Stock & Products",
    "canViewCustomers" to "View Customers",
    "canManageCustomers" to "Add / Edit / Delete Customers",
    "canViewFinance" to "View Credits & Expenses",
    "canManageFinance" to "Record Credit Payments & Expenses",
    "canViewAnalytics" to "View Analytics & Reports",
    "canManageUsers" to "Manage Users & Permissions",
    "canManagePrinters" to "Manage Printers",
    "canViewSettings" to "View Settings",
    "canViewAllDevices" to "See Sales From All Devices",
    "canViewOthersSales" to "See Other Sellers' Sales",
)

val EXPENSE_CATEGORIES: List<String> = listOf(
    "Electricity / Fuel",
    "Supplies",
    "Transport / Delivery",
    "Rent",
    "Salaries",
    "Maintenance",
    "Other",
)

/** Matches lib/dateUtils.ts normalizeName: trims edges and collapses consecutive spaces. */
fun normalizeName(raw: String): String = raw.trim().replace(Regex("\\s+"), " ")

fun formatDateDMY(cal: Calendar): String {
    return "${cal.get(Calendar.DAY_OF_MONTH)}-${cal.get(Calendar.MONTH) + 1}-${cal.get(Calendar.YEAR)}"
}

fun dateOffsetDMY(daysAgo: Int): String {
    val cal = Calendar.getInstance(getActiveStoreTimeZone())
    cal.add(Calendar.DAY_OF_MONTH, -daysAgo)
    return formatDateDMY(cal)
}

fun parseDateDMYToMillis(dmy: String): Long? {
    val parts = dmy.trim().split("-")
    if (parts.size != 3) return null
    val d = parts[0].toIntOrNull() ?: return null
    val m = parts[1].toIntOrNull() ?: return null
    val y = parts[2].toIntOrNull() ?: return null
    if (y !in 1970..2100 || m !in 1..12 || d !in 1..31) return null
    return runCatching {
        val cal = Calendar.getInstance(getActiveStoreTimeZone()).apply {
            isLenient = false
            set(Calendar.YEAR, y)
            set(Calendar.MONTH, m - 1)
            set(Calendar.DAY_OF_MONTH, d)
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        cal.timeInMillis
    }.getOrNull()
}

/** Accepts either D-M-YYYY or YYYY-MM-DD and returns canonical D-M-YYYY (or null if invalid). */
fun normalizeDateToDMY(raw: String): String? {
    val trimmed = raw.trim()
    if (trimmed.isEmpty()) return null
    val isoMatch = Regex("^(\\d{4})-(\\d{1,2})-(\\d{1,2})$").matchEntire(trimmed)
    val dmyCandidate = if (isoMatch != null) {
        val y = isoMatch.groupValues[1].toIntOrNull() ?: return null
        val m = isoMatch.groupValues[2].toIntOrNull() ?: return null
        val d = isoMatch.groupValues[3].toIntOrNull() ?: return null
        "$d-$m-$y"
    } else {
        trimmed
    }
    val ms = parseDateDMYToMillis(dmyCandidate) ?: return null
    return millisToDMY(ms)
}

fun millisToDMY(millis: Long): String {
    val cal = Calendar.getInstance(getActiveStoreTimeZone()).apply { timeInMillis = millis }
    return formatDateDMY(cal)
}

/** Builds an inclusive list of D-M-YYYY strings between startDMY and endDMY (capped to 400 days). */
fun dateRangeDMYList(startDMY: String, endDMY: String): List<String> {
    val startMs = parseDateDMYToMillis(startDMY) ?: return listOf(todayDMY())
    val endMs = parseDateDMYToMillis(endDMY) ?: startMs
    val from = minOf(startMs, endMs)
    val to = maxOf(startMs, endMs)
    val out = mutableListOf<String>()
    val cal = Calendar.getInstance(getActiveStoreTimeZone()).apply { timeInMillis = from }
    var guard = 0
    while (cal.timeInMillis <= to && guard < 400) {
        out.add(formatDateDMY(cal))
        cal.add(Calendar.DAY_OF_MONTH, 1)
        guard++
    }
    return out
}

fun isDateBeforeToday(dmy: String): Boolean {
    if (dmy.isBlank()) return false
    val target = parseDateDMYToMillis(dmy) ?: return false
    val todayStart = parseDateDMYToMillis(todayDMY()) ?: return false
    return target < todayStart
}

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

/** Matches backend D-M-YYYY format (no leading zeros) in the configured store timezone. */
fun todayDMY(): String {
    val cal = Calendar.getInstance(getActiveStoreTimeZone())
    return "${cal.get(Calendar.DAY_OF_MONTH)}-${cal.get(Calendar.MONTH) + 1}-${cal.get(Calendar.YEAR)}"
}

fun currentDateTimeDisplay(timeZoneId: String? = null): String {
    val tz = if (!timeZoneId.isNullOrBlank()) TimeZone.getTimeZone(timeZoneId.trim()) else getActiveStoreTimeZone()
    return SimpleDateFormat("EEE, MMM d, yyyy h:mm a", Locale.US).apply {
        timeZone = tz
    }.format(Date())
}
