package com.gpower.pos.data.local

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import com.gpower.pos.data.model.CatalogItem
import com.gpower.pos.data.model.Customer
import com.gpower.pos.data.model.PendingSale
import com.gpower.pos.data.model.ServerEndpoint
import com.gpower.pos.data.model.roundCurrency
import kotlin.math.max

/**
 * ACID SQLite (WAL mode) offline store for Gpower Z108 POS:
 * - Caches Cartons/Kilos catalog & barcodes for zero-latency offline selling
 * - Caches Customers for offline lookup
 * - Persists offline sales queue with unique clientRequestId for idempotent sync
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
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // Future schema migrations go here without losing pending_sales
    }

    // ---- Catalog Cache ----

    @Synchronized
    fun replaceCatalog(items: List<CatalogItem>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("cached_catalog", null, null)
            for (item in items) {
                val cv = ContentValues().apply {
                    put("unique_key", item.uniqueKey)
                    put("id", item.id)
                    put("type", item.type)
                    put("name", item.name)
                    put("barcode", item.barcode)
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
            "SELECT id, type, name, barcode, price, available_qty, weight FROM cached_catalog ORDER BY name COLLATE NOCASE ASC",
            null
        ).use { c ->
            while (c.moveToNext()) {
                result.add(
                    CatalogItem(
                        id = c.getString(0),
                        type = c.getString(1),
                        name = c.getString(2),
                        barcode = c.getString(3) ?: "",
                        price = c.getDouble(4),
                        availableQuantity = if (c.isNull(5)) null else c.getDouble(5),
                        weight = c.getDouble(6),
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
            "SELECT id, type, name, barcode, price, available_qty, weight FROM cached_catalog WHERE barcode = ? LIMIT 1",
            arrayOf(trimmed)
        ).use { c ->
            if (c.moveToFirst()) {
                return CatalogItem(
                    id = c.getString(0),
                    type = c.getString(1),
                    name = c.getString(2),
                    barcode = c.getString(3) ?: "",
                    price = c.getDouble(4),
                    availableQuantity = if (c.isNull(5)) null else c.getDouble(5),
                    weight = c.getDouble(6),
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
    fun deletePendingSale(clientRequestId: String) {
        writableDatabase.delete("pending_sales", "client_request_id = ?", arrayOf(clientRequestId))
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
        private const val DB_VERSION = 1
    }
}
