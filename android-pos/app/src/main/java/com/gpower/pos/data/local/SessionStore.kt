package com.gpower.pos.data.local

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import com.gpower.pos.BuildConfig
import com.gpower.pos.data.model.CatalogRestrictions
import com.gpower.pos.data.model.DEFAULT_STORE_TIMEZONE
import com.gpower.pos.data.model.StoreSettings
import com.gpower.pos.data.model.UserSession
import com.gpower.pos.data.model.setActiveStoreTimeZone
import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64
import java.util.Locale
import java.util.UUID

class SessionStore(context: Context) {
    private val prefs: SharedPreferences =
        context.getSharedPreferences("gpower_pos_prefs", Context.MODE_PRIVATE)

    fun saveSession(session: UserSession) {
        val permsJson = JSONObject()
        session.permissions.forEach { (k, v) -> permsJson.put(k, v) }
        val allowedArr = JSONArray()
        session.allowedDeviceIds.distinct().forEach { allowedArr.put(it) }
        prefs.edit()
            .putString(KEY_USER_ID, session.id)
            .putString(KEY_EMAIL, session.email)
            .putString(KEY_ROLE, session.role)
            .putString(KEY_FIRSTNAME, session.firstname)
            .putString(KEY_LASTNAME, session.lastname)
            .putString(KEY_PHONE, session.phonenumber)
            .putString(KEY_TOKEN, session.token)
            .putString(KEY_PERMISSIONS, permsJson.toString())
            .putString(KEY_ALLOWED_DEVICES, allowedArr.toString())
            .putString(KEY_USER_CATALOG_RESTRICTIONS, session.catalogRestrictions.toJsonObject().toString())
            .apply()
    }

    fun getSession(): UserSession? {
        val token = prefs.getString(KEY_TOKEN, null)?.takeIf { it.isNotBlank() } ?: return null
        val email = prefs.getString(KEY_EMAIL, null)?.takeIf { it.isNotBlank() } ?: return null
        val perms = mutableMapOf<String, Boolean>()
        val rawPerms = prefs.getString(KEY_PERMISSIONS, null)
        if (!rawPerms.isNullOrBlank()) {
            runCatching {
                val obj = JSONObject(rawPerms)
                val keys = obj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    perms[k] = obj.optBoolean(k, false)
                }
            }
        }
        val allowedDevices = mutableListOf<String>()
        val rawAllowed = prefs.getString(KEY_ALLOWED_DEVICES, null)
        if (!rawAllowed.isNullOrBlank()) {
            runCatching {
                val arr = JSONArray(rawAllowed)
                for (i in 0 until arr.length()) {
                    val v = arr.optString(i, "").trim()
                    if (v.isNotEmpty()) allowedDevices.add(v)
                }
            }
        }
        return UserSession(
            id = prefs.getString(KEY_USER_ID, "") ?: "",
            email = email,
            role = prefs.getString(KEY_ROLE, "worker") ?: "worker",
            firstname = prefs.getString(KEY_FIRSTNAME, "") ?: "",
            lastname = prefs.getString(KEY_LASTNAME, "") ?: "",
            phonenumber = prefs.getString(KEY_PHONE, "") ?: "",
            token = token,
            permissions = perms,
            allowedDeviceIds = allowedDevices,
            catalogRestrictions = CatalogRestrictions.fromJsonString(
                prefs.getString(KEY_USER_CATALOG_RESTRICTIONS, null)
            ),
        )
    }

    fun clearSession() {
        prefs.edit()
            .remove(KEY_USER_ID)
            .remove(KEY_EMAIL)
            .remove(KEY_ROLE)
            .remove(KEY_FIRSTNAME)
            .remove(KEY_LASTNAME)
            .remove(KEY_PHONE)
            .remove(KEY_TOKEN)
            .remove(KEY_PERMISSIONS)
            .remove(KEY_ALLOWED_DEVICES)
            .remove(KEY_USER_CATALOG_RESTRICTIONS)
            .remove(KEY_ALERT_EMAIL)
            .remove(KEY_ALERT_TELEGRAM)
            .apply()
    }

    var deviceCatalogRestrictions: CatalogRestrictions
        get() = CatalogRestrictions.fromJsonString(
            prefs.getString(KEY_DEVICE_CATALOG_RESTRICTIONS, null)
        )
        set(value) {
            prefs.edit()
                .putString(KEY_DEVICE_CATALOG_RESTRICTIONS, value.sanitized().toJsonObject().toString())
                .apply()
        }

    fun getEffectiveCatalogRestrictions(session: UserSession? = getSession()): CatalogRestrictions {
        if (session == null || session.isSuperAdmin) return CatalogRestrictions.EMPTY
        return session.catalogRestrictions.union(deviceCatalogRestrictions)
    }

    /**
     * Stable terminal identifier (persists across logins/logouts so every sale made on this
     * physical Z108 / Android terminal is reliably tagged to this device).
     */
    fun getOrCreateDeviceId(): String {
        val existing = prefs.getString(KEY_DEVICE_ID, null)?.trim()
        if (!existing.isNullOrEmpty() && DEVICE_ID_REGEX.matches(existing)) {
            return existing
        }
        val generated = "and_${UUID.randomUUID().toString().replace("-", "").take(16)}"
        prefs.edit().putString(KEY_DEVICE_ID, generated).apply()
        return generated
    }

    private fun defaultDeviceName(): String {
        val model = runCatching { Build.MODEL?.trim() }.getOrNull().orEmpty().ifBlank { "Android POS" }
        val shortId = getOrCreateDeviceId().takeLast(4).uppercase(Locale.US)
        return "$model ($shortId)".take(60)
    }

    var deviceName: String
        get() = prefs.getString(KEY_DEVICE_NAME, null)?.trim()?.ifBlank { null } ?: defaultDeviceName()
        set(value) {
            val clean = value.trim().replace(Regex("\\s+"), " ").take(60)
            if (clean.isNotEmpty()) {
                prefs.edit().putString(KEY_DEVICE_NAME, clean).apply()
            }
        }

    val deviceType: String = "android"

    var activeServerUrl: String
        get() = prefs.getString(KEY_ACTIVE_SERVER, "") ?: ""
        set(value) = prefs.edit().putString(KEY_ACTIVE_SERVER, value.trim().trimEnd('/')).apply()

    var directDbEnabled: Boolean
        get() = prefs.getBoolean(KEY_DIRECT_DB_ENABLED, true)
        set(value) = prefs.edit().putBoolean(KEY_DIRECT_DB_ENABLED, value).apply()

    var mongoUriOverride: String
        get() = prefs.getString(KEY_MONGO_URI_OVERRIDE, "") ?: ""
        set(value) = prefs.edit().putString(KEY_MONGO_URI_OVERRIDE, value.trim()).apply()

    fun getBuildDefaultMongoUri(): String {
        val b64 = BuildConfig.DEFAULT_MONGO_URI_B64.trim()
        if (b64.isEmpty()) return ""
        return runCatching {
            String(Base64.getDecoder().decode(b64), Charsets.UTF_8).trim()
        }.getOrDefault("")
    }

    fun getEffectiveMongoUri(): String {
        if (!directDbEnabled) return ""
        return mongoUriOverride.ifBlank { getBuildDefaultMongoUri() }
    }

    // Defaults pre-configured for the physical ZCS Z108 built-in Bluetooth thermal printer
    var printerMac: String
        get() = prefs.getString(KEY_PRINTER_MAC, BuildConfig.DEFAULT_PRINTER_MAC)
            ?: BuildConfig.DEFAULT_PRINTER_MAC
        set(value) = prefs.edit().putString(KEY_PRINTER_MAC, value.trim()).apply()

    var printerName: String
        get() = prefs.getString(KEY_PRINTER_NAME, BuildConfig.DEFAULT_PRINTER_NAME)
            ?: BuildConfig.DEFAULT_PRINTER_NAME
        set(value) = prefs.edit().putString(KEY_PRINTER_NAME, value.trim()).apply()

    var autoPrintReceipts: Boolean
        get() = prefs.getBoolean(KEY_AUTO_PRINT, true)
        set(value) = prefs.edit().putBoolean(KEY_AUTO_PRINT, value).apply()

    var paperWidthMm: Int
        get() = prefs.getInt(KEY_PAPER_WIDTH, 58)
        set(value) = prefs.edit().putInt(KEY_PAPER_WIDTH, if (value == 80) 80 else 58).apply()

    fun saveStoreSettings(settings: StoreSettings) {
        val cleanTz = settings.timezone.trim().ifBlank { DEFAULT_STORE_TIMEZONE }
        setActiveStoreTimeZone(cleanTz)
        prefs.edit()
            .putString(KEY_STORE_NAME, settings.storeName)
            .putString(KEY_TIMEZONE, cleanTz)
            .putString(KEY_STORE_ADDRESS, settings.storeAddress)
            .putString(KEY_RECEIPT_FOOTER, settings.receiptFooter)
            .putString(KEY_RECEIPT_DISCLAIMER, settings.receiptDisclaimer)
            .putInt(KEY_LOW_STOCK_THRESHOLD, settings.lowStockThreshold.coerceAtLeast(1))
            .putBoolean(KEY_INVENTORY_ALERTS, settings.inventoryAlertsEnabled)
            .putBoolean(KEY_SALE_ALERTS, settings.saleAlertsEnabled)
            .putString(KEY_ALERT_EMAIL, settings.alertEmail)
            .putString(KEY_ALERT_TELEGRAM, settings.alertTelegram)
            .putInt(KEY_PAPER_WIDTH, if (settings.paperWidth == 80) 80 else 58)
            .putInt(KEY_HEADER_SIZE, settings.headerTextSize)
            .putInt(KEY_STORE_NAME_SIZE, settings.storeNameSize)
            .putInt(KEY_ADDRESS_SIZE, settings.addressSize)
            .putInt(KEY_ITEMS_SIZE, settings.itemsSize)
            .putInt(KEY_PRICE_SIZE, settings.priceSize)
            .putInt(KEY_TOTAL_SIZE, settings.totalSize)
            .putInt(KEY_FOOTER_SIZE, settings.footerSize)
            .putBoolean(KEY_SHOW_DATETIME, settings.showDateTime)
            .putBoolean(KEY_SHOW_SELLER, settings.showSeller)
            .putBoolean(KEY_SHOW_CUSTOMER, settings.showCustomer)
            .putBoolean(KEY_SHOW_DISCOUNT, settings.showDiscount)
            .putBoolean(KEY_SHOW_PAYMENT, settings.showPaymentMethod)
            .putBoolean(KEY_AUTO_CUT, settings.autoCut)
            .apply()
    }

    fun getStoreSettings(): StoreSettings {
        val tz = prefs.getString(KEY_TIMEZONE, DEFAULT_STORE_TIMEZONE)
            ?.trim()
            ?.ifBlank { DEFAULT_STORE_TIMEZONE }
            ?: DEFAULT_STORE_TIMEZONE
        setActiveStoreTimeZone(tz)
        return StoreSettings(
            storeName = prefs.getString(KEY_STORE_NAME, "GPOWER CRM") ?: "GPOWER CRM",
            timezone = tz,
            storeAddress = prefs.getString(KEY_STORE_ADDRESS, "") ?: "",
            receiptFooter = prefs.getString(KEY_RECEIPT_FOOTER, "Thank you for your patronage!")
                ?: "Thank you for your patronage!",
            receiptDisclaimer = prefs.getString(KEY_RECEIPT_DISCLAIMER, "") ?: "",
            lowStockThreshold = prefs.getInt(KEY_LOW_STOCK_THRESHOLD, 10).coerceAtLeast(1),
            inventoryAlertsEnabled = prefs.getBoolean(KEY_INVENTORY_ALERTS, false),
            saleAlertsEnabled = prefs.getBoolean(KEY_SALE_ALERTS, false),
            alertEmail = prefs.getString(KEY_ALERT_EMAIL, "") ?: "",
            alertTelegram = prefs.getString(KEY_ALERT_TELEGRAM, "") ?: "",
            paperWidth = prefs.getInt(KEY_PAPER_WIDTH, 58),
            headerTextSize = prefs.getInt(KEY_HEADER_SIZE, 1),
            storeNameSize = prefs.getInt(KEY_STORE_NAME_SIZE, 3),
            addressSize = prefs.getInt(KEY_ADDRESS_SIZE, 0),
            itemsSize = prefs.getInt(KEY_ITEMS_SIZE, 0),
            priceSize = prefs.getInt(KEY_PRICE_SIZE, 0),
            totalSize = prefs.getInt(KEY_TOTAL_SIZE, 2),
            footerSize = prefs.getInt(KEY_FOOTER_SIZE, 0),
            showDateTime = prefs.getBoolean(KEY_SHOW_DATETIME, true),
            showSeller = prefs.getBoolean(KEY_SHOW_SELLER, true),
            showCustomer = prefs.getBoolean(KEY_SHOW_CUSTOMER, true),
            showDiscount = prefs.getBoolean(KEY_SHOW_DISCOUNT, true),
            showPaymentMethod = prefs.getBoolean(KEY_SHOW_PAYMENT, true),
            autoCut = prefs.getBoolean(KEY_AUTO_CUT, true),
        )
    }

    var moniepointTerminalId: String
        get() = prefs.getString(KEY_MONIEPOINT_TERMINAL_ID, "")?.trim() ?: ""
        set(value) {
            prefs.edit().putString(KEY_MONIEPOINT_TERMINAL_ID, value.trim()).apply()
        }

    companion object {
        private const val KEY_USER_ID = "user_id"
        private const val KEY_EMAIL = "user_email"
        private const val KEY_ROLE = "user_role"
        private const val KEY_FIRSTNAME = "user_firstname"
        private const val KEY_LASTNAME = "user_lastname"
        private const val KEY_PHONE = "user_phonenumber"
        private const val KEY_TOKEN = "jwt_token"
        private const val KEY_PERMISSIONS = "user_permissions"
        private const val KEY_ALLOWED_DEVICES = "user_allowed_devices"
        private const val KEY_USER_CATALOG_RESTRICTIONS = "user_catalog_restrictions"
        private const val KEY_DEVICE_CATALOG_RESTRICTIONS = "device_catalog_restrictions"
        private const val KEY_DEVICE_ID = "pos_device_id"
        private const val KEY_DEVICE_NAME = "pos_device_name"
        private val DEVICE_ID_REGEX = Regex("^[A-Za-z0-9_-]{8,64}$")
        private const val KEY_ACTIVE_SERVER = "active_server_url"
        private const val KEY_DIRECT_DB_ENABLED = "direct_db_enabled"
        private const val KEY_MONGO_URI_OVERRIDE = "mongo_uri_override"
        private const val KEY_PRINTER_MAC = "printer_mac"
        private const val KEY_PRINTER_NAME = "printer_name"
        private const val KEY_AUTO_PRINT = "auto_print_receipts"
        private const val KEY_PAPER_WIDTH = "paper_width_mm"
        private const val KEY_STORE_NAME = "store_name"
        private const val KEY_TIMEZONE = "store_timezone"
        private const val KEY_STORE_ADDRESS = "store_address"
        private const val KEY_RECEIPT_FOOTER = "receipt_footer"
        private const val KEY_RECEIPT_DISCLAIMER = "receipt_disclaimer"
        private const val KEY_LOW_STOCK_THRESHOLD = "low_stock_threshold"
        private const val KEY_INVENTORY_ALERTS = "inventory_alerts_enabled"
        private const val KEY_SALE_ALERTS = "sale_alerts_enabled"
        private const val KEY_ALERT_EMAIL = "alert_email"
        private const val KEY_ALERT_TELEGRAM = "alert_telegram"
        private const val KEY_HEADER_SIZE = "header_text_size"
        private const val KEY_STORE_NAME_SIZE = "store_name_size"
        private const val KEY_ADDRESS_SIZE = "address_size"
        private const val KEY_ITEMS_SIZE = "items_size"
        private const val KEY_PRICE_SIZE = "price_size"
        private const val KEY_TOTAL_SIZE = "total_size"
        private const val KEY_FOOTER_SIZE = "footer_size"
        private const val KEY_SHOW_DATETIME = "show_datetime"
        private const val KEY_SHOW_SELLER = "show_seller"
        private const val KEY_SHOW_CUSTOMER = "show_customer"
        private const val KEY_SHOW_DISCOUNT = "show_discount"
        private const val KEY_SHOW_PAYMENT = "show_payment"
        private const val KEY_AUTO_CUT = "auto_cut"
        private const val KEY_MONIEPOINT_TERMINAL_ID = "moniepoint_terminal_id"
    }
}
