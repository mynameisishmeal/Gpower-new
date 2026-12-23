package com.gpower.pos.data.local

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import com.gpower.pos.data.model.CatalogItem
import com.gpower.pos.data.model.CatalogRestrictions
import com.gpower.pos.data.model.Customer
import com.gpower.pos.data.model.PendingSale
import com.gpower.pos.data.model.SaleHistoryRow
import com.gpower.pos.data.model.ServerEndpoint
import com.gpower.pos.data.model.UserSession
import com.gpower.pos.data.model.roundCurrency
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import kotlin.math.max

data class CachedUserRecord(
    val id: String,
    val email: String,
    val passwordHash: String,
    val role: String,
    val firstname: String,
    val lastname: String,
    val permissions: Map<String, Boolean>,
    val allowedDeviceIds: List<String> = emptyList(),
    val catalogRestrictions: CatalogRestrictions = CatalogRestrictions.EMPTY,
)

data class PendingBarcode(
    val itemId: String,
    val itemType: String,
    val barcode: String,
    val createdAt: Long,
)

/**
 * ACID SQLite (WAL mode) standalone offline store for Gpower Z108 POS:
 * - Caches Cartons/Kilos catalog & barcodes for zero-latency offline selling
 * - Caches Customers for offline lookup
 * - Caches bcrypt-hashed staff credentials for true offline sign-in
 * - Caches Sales History for offline receipt lookup & reprinting
 * - Persists offline sales queue with unique clientRequestId for idempotent sync
 * - Persists offline-generated barcodes for automatic sync when online
 * - Persists priority-ordered failover server endpoints
 */
class PosDatabase(context: Context) : SQLiteOpenHelper(context, DB_NAME, null, DB_VERSION) {

    init {
        setWriteAheadLoggingEnabled(true)
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE cached_catalog (
                unique_key TEXT PRIMARY KEY,
                id TEXT NOT NULL,
                type TEXT NOT NULL,
                name TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT '',
                barcode TEXT NOT NULL DEFAULT '',
                price REAL NOT NULL,
                available_qty REAL,
                weight REAL NOT NULL DEFAULT 0
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX idx_catalog_barcode ON cached_catalog(barcode)")
        db.execSQL("CREATE INDEX idx_catalog_name ON cached_catalog(name)")

        db.execSQL(
            """
            CREATE TABLE cached_customers (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                phone TEXT NOT NULL DEFAULT '',
                email TEXT NOT NULL DEFAULT '',
                address TEXT NOT NULL DEFAULT '',
                total_purchases REAL NOT NULL DEFAULT 0
            )
            """.trimIndent()
        )

        db.execSQL(
            """
            CREATE TABLE pending_sales (
                client_request_id TEXT PRIMARY KEY,
                payload_json TEXT NOT NULL,
                receipt_summary_json TEXT NOT NULL,
                total_amount REAL NOT NULL,
                item_count INTEGER NOT NULL,
                customer_name TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'pending',
                last_error TEXT NOT NULL DEFAULT ''
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX idx_pending_sales_created ON pending_sales(created_at ASC)")

        db.execSQL(
            """
            CREATE TABLE server_endpoints (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                url TEXT NOT NULL,
                type TEXT NOT NULL DEFAULT 'custom',
                priority INTEGER NOT NULL DEFAULT 1,
                enabled INTEGER NOT NULL DEFAULT 1
            )
            """.trimIndent()
        )

        createV2Tables(db)
    }

    private fun createV2Tables(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS cached_users (
                email TEXT PRIMARY KEY,
                id TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'worker',
                firstname TEXT NOT NULL DEFAULT '',
                lastname TEXT NOT NULL DEFAULT '',
                permissions_json TEXT NOT NULL DEFAULT '{}',
                allowed_devices_json TEXT NOT NULL DEFAULT '[]',
                catalog_restrictions_json TEXT NOT NULL DEFAULT '{}',
                updated_at INTEGER NOT NULL
            )
            """.trimIndent()
        )

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS cached_sales (
                row_key TEXT PRIMARY KEY,
                id TEXT NOT NULL,
                sale_no INTEGER NOT NULL,
                shared_id TEXT NOT NULL,
                product_name TEXT NOT NULL,
                product_price REAL NOT NULL,
                product_quantity REAL NOT NULL,
                product_total REAL NOT NULL,
                payment_method TEXT NOT NULL,
                sale_type TEXT NOT NULL,
                seller TEXT NOT NULL,
                sale_date TEXT NOT NULL,
                sale_time TEXT NOT NULL,
                customer_name TEXT NOT NULL DEFAULT '',
                discount REAL NOT NULL DEFAULT 0,
                device_id TEXT NOT NULL DEFAULT '',
                device_name TEXT NOT NULL DEFAULT '',
                device_type TEXT NOT NULL DEFAULT ''
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_cached_sales_date ON cached_sales(sale_date, sale_no DESC)")

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS pending_barcodes (
                unique_key TEXT PRIMARY KEY,
                item_id TEXT NOT NULL,
                item_type TEXT NOT NULL,
                barcode TEXT NOT NULL,
                created_at INTEGER NOT NULL
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        if (oldVersion < 2) {
            createV2Tables(db)
        }
        if (oldVersion < 3) {
            runCatching { db.execSQL("ALTER TABLE cached_users ADD COLUMN allowed_devices_json TEXT NOT NULL DEFAULT '[]'") }
            runCatching { db.execSQL("ALTER TABLE cached_sales ADD COLUMN device_id TEXT NOT NULL DEFAULT ''") }
            runCatching { db.execSQL("ALTER TABLE cached_sales ADD COLUMN device_name TEXT NOT NULL DEFAULT ''") }
            runCatching { db.execSQL("ALTER TABLE cached_sales ADD COLUMN device_type TEXT NOT NULL DEFAULT ''") }
        }
        if (oldVersion < 4) {
            runCatching { db.execSQL("ALTER TABLE cached_catalog ADD COLUMN category TEXT NOT NULL DEFAULT ''") }
            runCatching { db.execSQL("ALTER TABLE cached_users ADD COLUMN catalog_restrictions_json TEXT NOT NULL DEFAULT '{}'") }
        }
    }

    // ---- Cached Users (bcrypt-only offline sign-in) ----

    @Synchronized
    fun upsertCachedUser(session: UserSession, bcryptPasswordHash: String) {
        if (session.email.isBlank() || bcryptPasswordHash.isBlank()) return
        val permsJson = JSONObject()
        session.permissions.forEach { (k, v) -> permsJson.put(k, v) }
        val allowedArr = JSONArray()
        session.allowedDeviceIds.distinct().forEach { allowedArr.put(it) }
        val cv = ContentValues().apply {
            put("email", session.email.trim().lowercase(Locale.US))
            put("id", session.id)
            put("password_hash", bcryptPasswordHash)
            put("role", session.role)
            put("firstname", session.firstname)
            put("lastname", session.lastname)
            put("permissions_json", permsJson.toString())
            put("allowed_devices_json", allowedArr.toString())
            put("catalog_restrictions_json", session.catalogRestrictions.toJsonObject().toString())
            put("updated_at", System.currentTimeMillis())
        }
        writableDatabase.insertWithOnConflict("cached_users", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    @Synchronized
    fun updateCachedUserPasswordHash(email: String, bcryptPasswordHash: String) {
        val clean = email.trim().lowercase(Locale.US)
        if (clean.isBlank() || bcryptPasswordHash.isBlank()) return
        val cv = ContentValues().apply {
            put("password_hash", bcryptPasswordHash)
            put("updated_at", System.currentTimeMillis())
        }
        writableDatabase.update("cached_users", cv, "email = ?", arrayOf(clean))
    }

    fun findCachedUser(email: String): CachedUserRecord? {
        val clean = email.trim().lowercase(Locale.US)
        if (clean.isBlank()) return null
        readableDatabase.rawQuery(
            """
            SELECT id, email, password_hash, role, firstname, lastname, permissions_json, allowed_devices_json, catalog_restrictions_json
            FROM cached_users
            WHERE email = ?
            LIMIT 1
            """.trimIndent(),
            arrayOf(clean)
        ).use { c ->
            if (c.moveToFirst()) {
                val perms = mutableMapOf<String, Boolean>()
                val rawPerms = c.getString(6)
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
                val rawAllowed = c.getString(7)
                if (!rawAllowed.isNullOrBlank()) {
                    runCatching {
                        val arr = JSONArray(rawAllowed)
                        for (i in 0 until arr.length()) {
                            val v = arr.optString(i, "").trim()
                            if (v.isNotEmpty()) allowedDevices.add(v)
                        }
                    }
                }
                val restrictions = CatalogRestrictions.fromJsonString(c.getString(8))
                return CachedUserRecord(
                    id = c.getString(0),
                    email = c.getString(1),
                    passwordHash = c.getString(2),
                    role = c.getString(3),
                    firstname = c.getString(4) ?: "",
                    lastname = c.getString(5) ?: "",
                    permissions = perms,
                    allowedDeviceIds = allowedDevices,
                    catalogRestrictions = restrictions,
                )
            }
        }
        return null
    }

    fun hasCachedUsers(): Boolean {
        readableDatabase.rawQuery("SELECT 1 FROM cached_users LIMIT 1", null).use { c ->
            return c.moveToFirst()
        }
    }

    // ---- Catalog Cache ----

    @Synchronized
    fun replaceCatalog(items: List<CatalogItem>) {
        // Preserve any locally assigned pending offline barcodes so sync never wipes them before upload
        val pendingBarcodes = getAllPendingBarcodes().associateBy { "${it.itemType}::${it.itemId}" }
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("cached_catalog", null, null)
            for (item in items) {
                val pending = pendingBarcodes["${item.type}::${item.id}"]
                val effectiveBarcode = item.barcode.ifBlank { pending?.barcode ?: "" }
                val cv = ContentValues().apply {
                    put("unique_key", item.uniqueKey)
                    put("id", item.id)
                    put("type", item.type)
                    put("name", item.name)
                    put("category", item.category)
                    put("barcode", effectiveBarcode)
                    put("price", item.price)
                    if (item.availableQuantity != null) {
                        put("available_qty", item.availableQuantity)
                    } else {
                        putNull("available_qty")
                    }
                    put("weight", item.weight)
                }
                db.insertWithOnConflict("cached_catalog", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    @Synchronized
    fun updateItemBarcode(id: String, type: String, barcode: String) {
        val cv = ContentValues().apply { put("barcode", barcode) }
        writableDatabase.update("cached_catalog", cv, "id = ? AND type = ?", arrayOf(id, type))
    }

    @Synchronized
    fun decrementLocalCartonStock(stockId: String, stockName: String, qtySold: Double) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            val whereClause = if (stockId.isNotBlank()) "type = 'Cartons' AND id = ?" else "type = 'Cartons' AND name = ?"
            val whereArg = if (stockId.isNotBlank()) stockId else stockName
            db.rawQuery(
                "SELECT available_qty FROM cached_catalog WHERE $whereClause LIMIT 1",
                arrayOf(whereArg)
            ).use { cursor ->
                if (cursor.moveToFirst() && !cursor.isNull(0)) {
                    val current = cursor.getDouble(0)
                    val next = max(0.0, roundCurrency(current - qtySold))
                    val cv = ContentValues().apply { put("available_qty", next) }
                    db.update("cached_catalog", cv, whereClause, arrayOf(whereArg))
                }
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun getCatalog(): List<CatalogItem> {
        val result = mutableListOf<CatalogItem>()
        readableDatabase.rawQuery(
            "SELECT id, type, name, category, barcode, price, available_qty, weight FROM cached_catalog ORDER BY name COLLATE NOCASE ASC",
            null
        ).use { c ->
            while (c.moveToNext()) {
                result.add(
                    CatalogItem(
                        id = c.getString(0),
                        type = c.getString(1),
                        name = c.getString(2),
                        category = c.getString(3) ?: "",
                        barcode = c.getString(4) ?: "",
                        price = c.getDouble(5),
                        availableQuantity = if (c.isNull(6)) null else c.getDouble(6),
                        weight = c.getDouble(7),
                    )
                )
            }
        }
        return result
    }

    fun findCatalogByBarcode(code: String): CatalogItem? {
        val trimmed = code.trim()
        if (trimmed.isEmpty()) return null
        readableDatabase.rawQuery(
            "SELECT id, type, name, category, barcode, price, available_qty, weight FROM cached_catalog WHERE barcode = ? LIMIT 1",
            arrayOf(trimmed)
        ).use { c ->
            if (c.moveToFirst()) {
                return CatalogItem(
                    id = c.getString(0),
                    type = c.getString(1),
                    name = c.getString(2),
                    category = c.getString(3) ?: "",
                    barcode = c.getString(4) ?: "",
                    price = c.getDouble(5),
                    availableQuantity = if (c.isNull(6)) null else c.getDouble(6),
                    weight = c.getDouble(7),
                )
            }
        }
        return null
    }

    // ---- Customers Cache ----

    @Synchronized
    fun replaceCustomers(customers: List<Customer>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("cached_customers", null, null)
            for (cust in customers) {
                val cv = ContentValues().apply {
                    put("id", cust.id)
                    put("name", cust.name)
                    put("phone", cust.phone)
                    put("email", cust.email)
                    put("address", cust.address)
                    put("total_purchases", cust.totalPurchases)
                }
                db.insertWithOnConflict("cached_customers", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun getCustomers(): List<Customer> {
        val result = mutableListOf<Customer>()
        readableDatabase.rawQuery(
            "SELECT id, name, phone, email, address, total_purchases FROM cached_customers ORDER BY name COLLATE NOCASE ASC",
            null
        ).use { c ->
            while (c.moveToNext()) {
                result.add(
                    Customer(
                        id = c.getString(0),
                        name = c.getString(1),
                        phone = c.getString(2) ?: "",
                        email = c.getString(3) ?: "",
                        address = c.getString(4) ?: "",
                        totalPurchases = c.getDouble(5),
                    )
                )
            }
        }
        return result
    }

    // ---- Cached Sales History (for Offline Viewing & Reprinting) ----

    @Synchronized
    fun replaceCachedSalesForDate(dateDMY: String, rows: List<SaleHistoryRow>) {
        val cleanDate = dateDMY.trim()
        if (cleanDate.isBlank()) return
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("cached_sales", "sale_date = ?", arrayOf(cleanDate))
            rows.forEachIndexed { idx, row ->
                val rowKey = if (row.id.isNotBlank()) row.id else "${row.sharedId}_${idx}_${row.paymentMethod}"
                val cv = ContentValues().apply {
                    put("row_key", rowKey)
                    put("id", row.id)
                    put("sale_no", row.saleNo)
                    put("shared_id", row.sharedId)
                    put("product_name", row.productName)
                    put("product_price", row.productPrice)
                    put("product_quantity", row.productQuantity)
                    put("product_total", row.productTotal)
                    put("payment_method", row.paymentMethod)
                    put("sale_type", row.saleType)
                    put("seller", row.seller)
                    put("sale_date", row.saleDate.ifBlank { cleanDate })
                    put("sale_time", row.saleTime)
                    put("customer_name", row.customerName)
                    put("discount", row.discount)
                    put("device_id", row.deviceId)
                    put("device_name", row.deviceName)
                    put("device_type", row.deviceType)
                }
                db.insertWithOnConflict("cached_sales", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun getCachedSalesForDate(dateDMY: String, search: String = ""): List<SaleHistoryRow> {
        val cleanDate = dateDMY.trim()
        val q = search.trim().lowercase(Locale.US)
        val result = mutableListOf<SaleHistoryRow>()
        readableDatabase.rawQuery(
            """
            SELECT id, sale_no, shared_id, product_name, product_price, product_quantity, product_total,
                   payment_method, sale_type, seller, sale_date, sale_time, customer_name, discount,
                   device_id, device_name, device_type
            FROM cached_sales
            WHERE sale_date = ?
            ORDER BY sale_no DESC, row_key DESC
            """.trimIndent(),
            arrayOf(cleanDate)
        ).use { c ->
            while (c.moveToNext()) {
                val row = SaleHistoryRow(
                    id = c.getString(0) ?: "",
                    saleNo = c.getInt(1),
                    sharedId = c.getString(2) ?: "",
                    productName = c.getString(3) ?: "",
                    productPrice = c.getDouble(4),
                    productQuantity = c.getDouble(5),
                    productTotal = c.getDouble(6),
                    paymentMethod = c.getString(7) ?: "cash",
                    saleType = c.getString(8) ?: "Cartons",
                    seller = c.getString(9) ?: "",
                    saleDate = c.getString(10) ?: cleanDate,
                    saleTime = c.getString(11) ?: "",
                    customerName = c.getString(12) ?: "",
                    discount = c.getDouble(13),
                    deviceId = c.getString(14) ?: "",
                    deviceName = c.getString(15) ?: "",
                    deviceType = c.getString(16) ?: "",
                )
                if (q.isEmpty() ||
                    row.productName.lowercase(Locale.US).contains(q) ||
                    row.customerName.lowercase(Locale.US).contains(q) ||
                    row.seller.lowercase(Locale.US).contains(q) ||
                    row.paymentMethod.lowercase(Locale.US).contains(q) ||
                    row.saleNo.toString().contains(q)
                ) {
                    result.add(row)
                }
            }
        }
        return result
    }

    // ---- Pending Offline Sales Queue ----

    @Synchronized
    fun enqueuePendingSale(sale: PendingSale) {
        val cv = ContentValues().apply {
            put("client_request_id", sale.clientRequestId)
            put("payload_json", sale.payloadJson)
            put("receipt_summary_json", sale.receiptSummaryJson)
            put("total_amount", sale.totalAmount)
            put("item_count", sale.itemCount)
            put("customer_name", sale.customerName)
            put("created_at", sale.createdAt)
            put("attempts", sale.attempts)
            put("status", sale.status)
            put("last_error", sale.lastError)
        }
        writableDatabase.insertWithOnConflict("pending_sales", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun getAllPendingSales(): List<PendingSale> {
        val list = mutableListOf<PendingSale>()
        readableDatabase.rawQuery(
            """
            SELECT client_request_id, payload_json, receipt_summary_json, total_amount, item_count,
                   customer_name, created_at, attempts, status, last_error
            FROM pending_sales
            ORDER BY created_at ASC
            """.trimIndent(),
            null
        ).use { c ->
            while (c.moveToNext()) {
                list.add(
                    PendingSale(
                        clientRequestId = c.getString(0),
                        payloadJson = c.getString(1),
                        receiptSummaryJson = c.getString(2),
                        totalAmount = c.getDouble(3),
                        itemCount = c.getInt(4),
                        customerName = c.getString(5) ?: "",
                        createdAt = c.getLong(6),
                        attempts = c.getInt(7),
                        status = c.getString(8) ?: "pending",
                        lastError = c.getString(9) ?: "",
                    )
                )
            }
        }
        return list
    }

    @Synchronized
    fun updatePendingSaleStatus(clientRequestId: String, status: String, attempts: Int, lastError: String) {
        val cv = ContentValues().apply {
            put("status", status)
            put("attempts", attempts)
            put("last_error", lastError)
        }
        writableDatabase.update("pending_sales", cv, "client_request_id = ?", arrayOf(clientRequestId))
    }

    @Synchronized
    fun resetFailedSalesToPending() {
        val cv = ContentValues().apply {
            put("status", "pending")
            put("last_error", "")
        }
        writableDatabase.update("pending_sales", cv, "status = 'failed'", null)
    }

    @Synchronized
    fun resetSyncingSalesToPending() {
        val cv = ContentValues().apply {
            put("status", "pending")
        }
        writableDatabase.update("pending_sales", cv, "status = 'syncing'", null)
    }

    @Synchronized
    fun deletePendingSale(clientRequestId: String) {
        writableDatabase.delete("pending_sales", "client_request_id = ?", arrayOf(clientRequestId))
    }

    // ---- Pending Offline Barcodes ----

    @Synchronized
    fun enqueuePendingBarcode(itemId: String, itemType: String, barcode: String) {
        val cv = ContentValues().apply {
            put("unique_key", "$itemType::$itemId")
            put("item_id", itemId)
            put("item_type", itemType)
            put("barcode", barcode)
            put("created_at", System.currentTimeMillis())
        }
        writableDatabase.insertWithOnConflict("pending_barcodes", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun getAllPendingBarcodes(): List<PendingBarcode> {
        val list = mutableListOf<PendingBarcode>()
        readableDatabase.rawQuery(
            "SELECT item_id, item_type, barcode, created_at FROM pending_barcodes ORDER BY created_at ASC",
            null
        ).use { c ->
            while (c.moveToNext()) {
                list.add(
                    PendingBarcode(
                        itemId = c.getString(0),
                        itemType = c.getString(1),
                        barcode = c.getString(2),
                        createdAt = c.getLong(3),
                    )
                )
            }
        }
        return list
    }

    @Synchronized
    fun deletePendingBarcode(itemId: String, itemType: String) {
        writableDatabase.delete("pending_barcodes", "unique_key = ?", arrayOf("$itemType::$itemId"))
    }

    // ---- Failover Server Endpoints ----

    @Synchronized
    fun saveServerEndpoints(endpoints: List<ServerEndpoint>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("server_endpoints", null, null)
            for (ep in endpoints.sortedBy { it.priority }) {
                val cv = ContentValues().apply {
                    put("id", ep.id)
                    put("name", ep.name)
                    put("url", ep.url.trimEnd('/'))
                    put("type", ep.type)
                    put("priority", ep.priority)
                    put("enabled", if (ep.enabled) 1 else 0)
                }
                db.insertWithOnConflict("server_endpoints", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun getServerEndpoints(): List<ServerEndpoint> {
        val list = mutableListOf<ServerEndpoint>()
        readableDatabase.rawQuery(
            "SELECT id, name, url, type, priority, enabled FROM server_endpoints ORDER BY priority ASC",
            null
        ).use { c ->
            while (c.moveToNext()) {
                list.add(
                    ServerEndpoint(
                        id = c.getString(0),
                        name = c.getString(1),
                        url = c.getString(2),
                        type = c.getString(3),
                        priority = c.getInt(4),
                        enabled = c.getInt(5) == 1,
                    )
                )
            }
        }
        return list
    }

    companion object {
        private const val DB_NAME = "gpower_pos.db"
        private const val DB_VERSION = 4
    }
}
