package com.gpower.pos.data.mongo

import com.gpower.pos.data.model.AnalyticsSummary
import com.gpower.pos.data.model.CatalogItem
import com.gpower.pos.data.model.CatalogRestrictions
import com.gpower.pos.data.model.CreditPaymentRecord
import com.gpower.pos.data.model.CreditRecord
import com.gpower.pos.data.model.CustomerStat
import com.gpower.pos.data.model.DEFAULT_STORE_TIMEZONE
import com.gpower.pos.data.model.DashboardStats
import com.gpower.pos.data.model.DeviceRecord
import com.gpower.pos.data.model.ExpenseRecord
import com.gpower.pos.data.model.SaleHistoryRow
import com.gpower.pos.data.model.SellerStat
import com.gpower.pos.data.model.StaffUser
import com.gpower.pos.data.model.StoreSettings
import com.gpower.pos.data.model.TopProductStat
import com.gpower.pos.data.model.TrendPointStat
import com.gpower.pos.data.model.UserSession
import com.gpower.pos.data.model.dateOffsetDMY
import com.gpower.pos.data.model.dateRangeDMYList
import com.gpower.pos.data.model.formatDateDMY
import com.gpower.pos.data.model.getActiveStoreTimeZone
import com.gpower.pos.data.model.normalizeDateToDMY
import com.gpower.pos.data.model.normalizeName
import com.gpower.pos.data.model.parseDateDMYToMillis
import com.gpower.pos.data.model.roundCurrency
import com.gpower.pos.data.model.todayDMY
import com.gpower.pos.data.network.ApiResult
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.bson.BsonArray
import org.bson.BsonBoolean
import org.bson.BsonDateTime
import org.bson.BsonDocument
import org.bson.BsonDouble
import org.bson.BsonInt32
import org.bson.BsonNull
import org.bson.BsonObjectId
import org.bson.BsonRegularExpression
import org.bson.BsonString
import org.bson.types.ObjectId
import java.util.Calendar
import java.util.Locale
import kotlin.math.max

data class SalesScopeSpec(
    val clauses: List<BsonDocument> = emptyList(),
    val currentDeviceId: String = "",
    val viewerEmail: String = "",
    val canViewAllDevices: Boolean = false,
    val canViewOthers: Boolean = true,
    val isSuperAdmin: Boolean = false,
    /** null means unrestricted (all devices) */
    val allowedDeviceIds: List<String>? = null,
    val selectedDeviceIds: List<String>? = null,
    val includeLegacy: Boolean = false,
    val restrictToSellerEmail: String? = null,
    val label: String = "This device",
    val forbidden: Boolean = false,
) {
    fun toFilterDocument(): BsonDocument? = when {
        clauses.isEmpty() -> null
        clauses.size == 1 -> clauses.first()
        else -> BsonDocument("\$and", BsonArray(clauses))
    }

    /** Client-side matcher for offline SQLite cache & pending offline sales rows. */
    fun matchesRow(row: SaleHistoryRow): Boolean {
        if (forbidden) return false
        val rowSeller = row.seller.trim().lowercase(Locale.US)
        val rowDevice = row.deviceId.trim()
        if (restrictToSellerEmail != null && rowSeller != restrictToSellerEmail) {
            return false
        }
        val selDevices = selectedDeviceIds
        if (selDevices != null) {
            if (rowDevice.isNotEmpty()) {
                if (rowDevice !in selDevices) return false
            } else {
                // Legacy untagged sale: only included when legacy fallback is active and owned by viewer
                if (!includeLegacy || viewerEmail.isEmpty() || rowSeller != viewerEmail) return false
            }
        }
        return true
    }
}

/**
 * Full Gpower CRM standalone operations executed directly against the shared MongoDB Atlas
 * database (`mfvpos`), obeying every invariant in AGENTS.md (whitespace normalization,
 * sparse unique emptyToUndefined handling, atomic conditional updates, bcrypt password hashing,
 * device/seller sales visibility scoping, and safe receipt reversal via `reverseAndDeleteReceipt`).
 */
class DirectMongoCrmOps(
    private val wire: DirectMongoWireClient,
) {
    /**
     * Resolves which sales the signed-in user may see — 100% parity with `lib/auth/salesScope.ts`:
     *  - Super Admin / `canViewAllDevices`: all devices by default, can narrow to any device or own sales.
     *  - Regular worker / admin: this device by default, plus any `allowedDeviceIds` assigned by Super Admin,
     *    with toggle between all sellers on selected device(s) vs only their own sales (`scope = "mine"`).
     *  - `canViewOthersSales == false`: locked to the user's own sales within permitted devices.
     */
    fun resolveSalesScope(
        user: UserSession?,
        currentDeviceId: String,
        requestedDeviceId: String = "",
        requestedSellerScope: String = "",
        deviceNamesById: Map<String, String> = emptyMap(),
        includeLegacy: Boolean = true,
    ): SalesScopeSpec {
        if (user == null) {
            return SalesScopeSpec(forbidden = true, label = "Unauthorized")
        }
        val isSuperAdmin = user.isSuperAdmin
        val email = user.email.trim().lowercase(Locale.US)
        val sellerExactRx = BsonRegularExpression("^${DirectMongoRepository.escapeRegex(email)}$", "i")
        val canViewAll = user.canViewAllDevices
        val canViewOthers = user.canViewOthersSales
        val cleanCurDevice = currentDeviceId.trim()

        val allowed: List<String>? = if (canViewAll) {
            null
        } else {
            (listOf(cleanCurDevice) + user.allowedDeviceIds).map { it.trim() }.filter { it.isNotEmpty() }.distinct()
        }

        val req = requestedDeviceId.trim()
        val selectedDevices: List<String>?
        var label: String

        when {
            req == "all" || (req.isEmpty() && canViewAll) -> {
                selectedDevices = allowed
                label = if (canViewAll) "All devices" else "All my permitted devices"
            }
            req.isEmpty() || req == "current" -> {
                selectedDevices = if (cleanCurDevice.isNotEmpty()) listOf(cleanCurDevice) else emptyList()
                label = "This device"
            }
            else -> {
                if (allowed != null && req !in allowed) {
                    return SalesScopeSpec(
                        currentDeviceId = cleanCurDevice,
                        canViewAllDevices = canViewAll,
                        canViewOthers = canViewOthers,
                        isSuperAdmin = isSuperAdmin,
                        allowedDeviceIds = allowed,
                        label = "Forbidden",
                        forbidden = true,
                    )
                }
                selectedDevices = listOf(req)
                label = deviceNamesById[req]?.ifBlank { null } ?: "Selected device"
            }
        }

        val allowLegacyFallback = includeLegacy && (req == "all" || cleanCurDevice.isEmpty())
        val clauses = mutableListOf<BsonDocument>()
        if (selectedDevices != null) {
            val orParts = BsonArray()
            if (selectedDevices.isNotEmpty()) {
                orParts.add(
                    BsonDocument(
                        "deviceId",
                        BsonDocument("\$in", BsonArray(selectedDevices.map { BsonString(it) }))
                    )
                )
            }
            if (allowLegacyFallback) {
                // Legacy untagged rows: visible to their own seller only when viewing all/unbound
                orParts.add(
                    BsonDocument("deviceId", BsonDocument("\$in", BsonArray(listOf(BsonNull.VALUE, BsonString("")))))
                        .append("seller", sellerExactRx)
                )
            }
            when (orParts.size) {
                0 -> clauses.add(BsonDocument("_id", BsonNull.VALUE))
                1 -> clauses.add(orParts[0].asDocument())
                else -> clauses.add(BsonDocument("\$or", orParts))
            }
        }

        val wantsMineOnly = requestedSellerScope.trim().lowercase(Locale.US) == "mine"
        var restrictSeller: String? = null
        if (!canViewOthers || wantsMineOnly) {
            restrictSeller = email
            clauses.add(BsonDocument("seller", sellerExactRx))
            label += if (!canViewOthers) " (own sales only)" else " (my sales)"
        }

        return SalesScopeSpec(
            clauses = clauses,
            currentDeviceId = cleanCurDevice,
            viewerEmail = email,
            canViewAllDevices = canViewAll,
            canViewOthers = canViewOthers,
            isSuperAdmin = isSuperAdmin,
            allowedDeviceIds = allowed,
            selectedDeviceIds = selectedDevices,
            includeLegacy = allowLegacyFallback,
            restrictToSellerEmail = restrictSeller,
            label = label,
            forbidden = false,
        )
    }

    private fun applyScope(base: BsonDocument, scope: SalesScopeSpec?): BsonDocument {
        if (scope == null || scope.clauses.isEmpty()) return base
        val all = BsonArray()
        if (base.isNotEmpty()) all.add(base)
        scope.clauses.forEach { all.add(it) }
        return BsonDocument("\$and", all)
    }

    // ---- Device Registry (Super Admin Rename & Scoped Listing) ----

    suspend fun fetchDevices(user: UserSession?, currentDeviceId: String): ApiResult<List<DeviceRecord>> =
        withContext(Dispatchers.IO) {
            if (user == null) return@withContext ApiResult.HttpError(401, "Sign in required")
            try {
                val cleanCur = currentDeviceId.trim()
                val filter = if (user.canViewAllDevices) {
                    BsonDocument()
                } else {
                    val ids = (listOf(cleanCur) + user.allowedDeviceIds)
                        .map { it.trim() }
                        .filter { it.isNotEmpty() }
                        .distinct()
                    if (ids.isEmpty()) return@withContext ApiResult.Success(emptyList())
                    BsonDocument("deviceId", BsonDocument("\$in", BsonArray(ids.map { BsonString(it) })))
                }
                val docs = wire.findAll(
                    collection = "devices",
                    filter = filter,
                    sort = BsonDocument("lastSeenAt", BsonInt32(-1)),
                    limit = 200,
                )
                val list = docs.map { d ->
                    val id = d.str("deviceId")
                    val lastSeen = d["lastSeenAt"]?.takeIf { it.isDateTime }?.asDateTime()?.value ?: 0L
                    val devVis = DirectMongoRepository.parseBsonCatalogRestrictions(
                        d["catalogRestrictions"]?.takeIf { it.isDocument }?.asDocument()
                    )
                    DeviceRecord(
                        deviceId = id,
                        name = d.str("name").ifBlank { id },
                        type = d.str("type").ifBlank { "android" },
                        lastSellerEmail = d.str("lastSellerEmail"),
                        lastSeenAt = lastSeen,
                        isCurrent = id == cleanCur,
                        catalogRestrictions = devVis,
                    )
                }
                ApiResult.Success(list)
            } catch (e: Exception) {
                ApiResult.NetworkError("Could not load devices: ${e.message ?: "offline"}")
            }
        }

    suspend fun renameDevice(deviceId: String, newName: String): ApiResult<String> = withContext(Dispatchers.IO) {
        val cleanId = deviceId.trim()
        val cleanName = newName.trim().replace(Regex("\\s+"), " ").take(60)
        if (cleanId.isBlank() || cleanName.isBlank()) {
            return@withContext ApiResult.HttpError(400, "Valid device ID and name are required")
        }
        try {
            val resp = wire.runCommand(
                BsonDocument("update", BsonString("devices"))
                    .append(
                        "updates",
                        BsonArray(
                            listOf(
                                BsonDocument("q", BsonDocument("deviceId", BsonString(cleanId)))
                                    .append("u", BsonDocument("\$set", BsonDocument("name", BsonString(cleanName))))
                            )
                        )
                    )
            )
            if (resp.getNumber("n", BsonInt32(0)).intValue() <= 0) {
                return@withContext ApiResult.HttpError(404, "Device not found")
            }
            ApiResult.Success(cleanName)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not rename device: ${e.message ?: "offline"}")
        }
    }

    suspend fun updateDeviceRestrictions(
        deviceId: String,
        restrictions: CatalogRestrictions,
    ): ApiResult<CatalogRestrictions> = withContext(Dispatchers.IO) {
        val cleanId = deviceId.trim()
        if (cleanId.isBlank()) {
            return@withContext ApiResult.HttpError(400, "Valid device ID is required")
        }
        val clean = restrictions.sanitized()
        try {
            val resp = wire.runCommand(
                BsonDocument("update", BsonString("devices"))
                    .append(
                        "updates",
                        BsonArray(
                            listOf(
                                BsonDocument("q", BsonDocument("deviceId", BsonString(cleanId)))
                                    .append(
                                        "u",
                                        BsonDocument(
                                            "\$set",
                                            BsonDocument(
                                                "catalogRestrictions",
                                                DirectMongoRepository.toBsonCatalogRestrictions(clean)
                                            )
                                        )
                                    )
                            )
                        )
                    )
            )
            if (resp.getNumber("n", BsonInt32(0)).intValue() <= 0) {
                return@withContext ApiResult.HttpError(404, "Device not found")
            }
            ApiResult.Success(clean)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not update device visibility: ${e.message ?: "offline"}")
        }
    }

    // ---- Stock (Cartons) CRUD ----

    private fun buildWhitespaceTolerantExactRegex(cleanName: String): BsonRegularExpression {
        val pattern = normalizeName(cleanName)
            .split(" ")
            .joinToString("\\s+") { DirectMongoRepository.escapeRegex(it) }
        return BsonRegularExpression("^\\s*$pattern\\s*$", "i")
    }

    private fun checkInventoryDuplicates(
        collection: String,
        nameField: String,
        cleanName: String,
        cleanBarcode: String,
        excludeId: String? = null,
    ): ApiResult.HttpError? {
        val nameFilter = BsonDocument(nameField, buildWhitespaceTolerantExactRegex(cleanName))
        if (!excludeId.isNullOrBlank() && ObjectId.isValid(excludeId)) {
            nameFilter.append("_id", BsonDocument("\$ne", BsonObjectId(ObjectId(excludeId))))
        }
        val dupName = wire.findOne(collection, nameFilter, BsonDocument(nameField, BsonInt32(1)))
        if (dupName != null) {
            return ApiResult.HttpError(409, "Item \"${dupName.str(nameField)}\" already exists")
        }

        if (cleanBarcode.isNotEmpty()) {
            if (!Regex("^[a-zA-Z0-9._-]{3,64}$").matches(cleanBarcode)) {
                return ApiResult.HttpError(400, "Barcode must be 3-64 characters (letters, digits, ., _, or -)")
            }
            val stockFilter = BsonDocument("barcode", BsonString(cleanBarcode))
            if (collection == "stocks" && !excludeId.isNullOrBlank() && ObjectId.isValid(excludeId)) {
                stockFilter.append("_id", BsonDocument("\$ne", BsonObjectId(ObjectId(excludeId))))
            }
            val dupStock = wire.findOne("stocks", stockFilter, BsonDocument("stockname", BsonInt32(1)))
            if (dupStock != null) {
                return ApiResult.HttpError(409, "Barcode \"$cleanBarcode\" is already assigned to \"${dupStock.str("stockname")}\"")
            }

            val prodFilter = BsonDocument("barcode", BsonString(cleanBarcode))
            if (collection == "products" && !excludeId.isNullOrBlank() && ObjectId.isValid(excludeId)) {
                prodFilter.append("_id", BsonDocument("\$ne", BsonObjectId(ObjectId(excludeId))))
            }
            val dupProd = wire.findOne("products", prodFilter, BsonDocument("productname", BsonInt32(1)))
            if (dupProd != null) {
                return ApiResult.HttpError(409, "Barcode \"$cleanBarcode\" is already assigned to \"${dupProd.str("productname")}\"")
            }
        }
        return null
    }

    private fun formatSequentialEan13(seq: Long): String {
        val safeSeq = seq.coerceAtLeast(1L)
        val serialPart = safeSeq.toString().padStart(10, '0').takeLast(10)
        val body12 = "20$serialPart"
        var sum = 0
        for (i in 0 until 12) {
            val digit = body12[i] - '0'
            sum += if (i % 2 == 0) digit else digit * 3
        }
        val check = (10 - (sum % 10)) % 10
        return "$body12$check"
    }

    private suspend fun allocateNextSerialBarcode(): String {
        repeat(25) {
            val resp = wire.runCommand(
                BsonDocument("findAndModify", BsonString("counters"))
                    .append("query", BsonDocument("_id", BsonString("product_serial")))
                    .append("update", BsonDocument("\$inc", BsonDocument("seq", BsonInt32(1))))
                    .append("upsert", BsonBoolean.TRUE)
                    .append("new", BsonBoolean.TRUE)
            )
            val doc = resp["value"]?.takeIf { it.isDocument }?.asDocument()
            val seq = doc?.get("seq")?.takeIf { it.isNumber }?.asNumber()?.longValue() ?: 1L
            val candidate = formatSequentialEan13(seq)
            val inStock = wire.findOne("stocks", BsonDocument("barcode", BsonString(candidate)))
            val inProd = wire.findOne("products", BsonDocument("barcode", BsonString(candidate)))
            if (inStock == null && inProd == null) {
                return candidate
            }
        }
        throw IllegalStateException("Could not allocate a unique sequential barcode")
    }

    suspend fun createStock(
        name: String,
        price: Double,
        quantity: Double,
        weight: Double,
        barcode: String,
        actorEmail: String,
        category: String = "",
    ): ApiResult<String> = withContext(Dispatchers.IO) {
        val cleanName = normalizeName(name)
        val cleanCategory = normalizeName(category).take(60)
        if (cleanName.isBlank()) return@withContext ApiResult.HttpError(400, "Stock name is required")
        if (!price.isFinite() || price < 0) return@withContext ApiResult.HttpError(400, "Price must be >= 0")
        if (!quantity.isFinite() || quantity < 0) return@withContext ApiResult.HttpError(400, "Quantity must be >= 0")
        if (!weight.isFinite() || weight < 0) return@withContext ApiResult.HttpError(400, "Weight must be >= 0")

        try {
            val cleanBarcode = barcode.trim()
            checkInventoryDuplicates("stocks", "stockname", cleanName, cleanBarcode)?.let { return@withContext it }
            val finalBarcode = cleanBarcode.ifEmpty { allocateNextSerialBarcode() }

            val oid = ObjectId()
            val doc = BsonDocument("_id", BsonObjectId(oid))
                .append("stockname", BsonString(cleanName))
                .append("stockprice", BsonDouble(roundCurrency(price)))
                .append("stockquantity", BsonDouble(roundCurrency(quantity)))
                .append("stockweight", BsonDouble(roundCurrency(weight)))
                .append("barcode", BsonString(finalBarcode))
                .append("email", BsonString(actorEmail))
                .append("regtime", BsonDateTime(System.currentTimeMillis()))
            if (cleanCategory.isNotEmpty()) {
                doc.append("category", BsonString(cleanCategory))
            }

            val resp = wire.runCommand(
                BsonDocument("insert", BsonString("stocks"))
                    .append("documents", BsonArray(listOf(doc)))
            )
            checkWriteError(resp, "Duplicate barcode or stock conflict")?.let { return@withContext it }
            ApiResult.Success(oid.toHexString())
        } catch (e: MongoCommandException) {
            ApiResult.HttpError(400, e.message)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not create stock: ${e.message ?: "offline"}")
        }
    }

    suspend fun updateStock(
        id: String,
        name: String,
        price: Double,
        quantity: Double,
        weight: Double,
        barcode: String,
        category: String = "",
    ): ApiResult<Boolean> = withContext(Dispatchers.IO) {
        if (!ObjectId.isValid(id)) return@withContext ApiResult.HttpError(400, "Invalid stock ID")
        val cleanName = normalizeName(name)
        val cleanCategory = normalizeName(category).take(60)
        if (cleanName.isBlank()) return@withContext ApiResult.HttpError(400, "Stock name is required")
        if (!price.isFinite() || price < 0 || !quantity.isFinite() || quantity < 0 || !weight.isFinite() || weight < 0) {
            return@withContext ApiResult.HttpError(400, "Price, quantity, and weight must be >= 0")
        }

        try {
            val cleanBarcode = barcode.trim()
            checkInventoryDuplicates("stocks", "stockname", cleanName, cleanBarcode, excludeId = id)?.let { return@withContext it }

            val setDoc = BsonDocument("stockname", BsonString(cleanName))
                .append("stockprice", BsonDouble(roundCurrency(price)))
                .append("stockquantity", BsonDouble(roundCurrency(quantity)))
                .append("stockweight", BsonDouble(roundCurrency(weight)))
            val unsetDoc = BsonDocument()
            if (cleanCategory.isNotEmpty()) {
                setDoc.append("category", BsonString(cleanCategory))
            } else {
                unsetDoc.append("category", BsonString(""))
            }
            if (cleanBarcode.isNotEmpty()) {
                setDoc.append("barcode", BsonString(cleanBarcode))
            } else {
                // Never strip a stock item of its barcode; preserve existing or auto-assign a serial
                val existingDoc = wire.findOne("stocks", BsonDocument("_id", BsonObjectId(ObjectId(id))))
                val existingBarcode = existingDoc?.str("barcode")?.trim().orEmpty()
                if (existingBarcode.isEmpty()) {
                    setDoc.append("barcode", BsonString(allocateNextSerialBarcode()))
                }
            }
            val updateDoc = BsonDocument("\$set", setDoc)
            if (unsetDoc.isNotEmpty()) {
                updateDoc.append("\$unset", unsetDoc)
            }

            val resp = wire.runCommand(
                BsonDocument("update", BsonString("stocks"))
                    .append(
                        "updates",
                        BsonArray(
                            listOf(
                                BsonDocument("q", BsonDocument("_id", BsonObjectId(ObjectId(id))))
                                    .append("u", updateDoc)
                            )
                        )
                    )
            )
            checkWriteError(resp, "Barcode is already assigned to another item")?.let { return@withContext it }
            ApiResult.Success(true)
        } catch (e: MongoCommandException) {
            ApiResult.HttpError(400, e.message)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not update stock: ${e.message ?: "offline"}")
        }
    }

    suspend fun deleteStock(id: String): ApiResult<Boolean> = withContext(Dispatchers.IO) {
        if (!ObjectId.isValid(id)) return@withContext ApiResult.HttpError(400, "Invalid stock ID")
        try {
            wire.runCommand(
                BsonDocument("delete", BsonString("stocks"))
                    .append(
                        "deletes",
                        BsonArray(
                            listOf(
                                BsonDocument("q", BsonDocument("_id", BsonObjectId(ObjectId(id))))
                                    .append("limit", BsonInt32(1))
                            )
                        )
                    )
            )
            ApiResult.Success(true)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not delete stock: ${e.message ?: "offline"}")
        }
    }

    // ---- Products (Kilos) CRUD ----

    suspend fun createProduct(
        name: String,
        price: Double,
        weight: Double,
        barcode: String,
        actorEmail: String,
        category: String = "",
    ): ApiResult<String> = withContext(Dispatchers.IO) {
        val cleanName = normalizeName(name)
        val cleanCategory = normalizeName(category).take(60)
        if (cleanName.isBlank()) return@withContext ApiResult.HttpError(400, "Product name is required")
        if (!price.isFinite() || price < 0) return@withContext ApiResult.HttpError(400, "Price must be >= 0")
        if (!weight.isFinite() || weight < 0) return@withContext ApiResult.HttpError(400, "Weight must be >= 0")

        try {
            val cleanBarcode = barcode.trim()
            checkInventoryDuplicates("products", "productname", cleanName, cleanBarcode)?.let { return@withContext it }
            val finalBarcode = cleanBarcode.ifEmpty { allocateNextSerialBarcode() }

            val oid = ObjectId()
            val doc = BsonDocument("_id", BsonObjectId(oid))
                .append("productname", BsonString(cleanName))
                .append("productprice", BsonDouble(roundCurrency(price)))
                .append("productweight", BsonDouble(roundCurrency(weight)))
                .append("productquantity", BsonDouble(0.0))
                .append("barcode", BsonString(finalBarcode))
                .append("email", BsonString(actorEmail))
                .append("regtime", BsonDateTime(System.currentTimeMillis()))
            if (cleanCategory.isNotEmpty()) {
                doc.append("category", BsonString(cleanCategory))
            }

            val resp = wire.runCommand(
                BsonDocument("insert", BsonString("products"))
                    .append("documents", BsonArray(listOf(doc)))
            )
            checkWriteError(resp, "Duplicate barcode or product conflict")?.let { return@withContext it }
            ApiResult.Success(oid.toHexString())
        } catch (e: MongoCommandException) {
            ApiResult.HttpError(400, e.message)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not create product: ${e.message ?: "offline"}")
        }
    }

    suspend fun updateProduct(
        id: String,
        name: String,
        price: Double,
        weight: Double,
        barcode: String,
        category: String = "",
    ): ApiResult<Boolean> = withContext(Dispatchers.IO) {
        if (!ObjectId.isValid(id)) return@withContext ApiResult.HttpError(400, "Invalid product ID")
        val cleanName = normalizeName(name)
        val cleanCategory = normalizeName(category).take(60)
        if (cleanName.isBlank()) return@withContext ApiResult.HttpError(400, "Product name is required")
        if (!price.isFinite() || price < 0 || !weight.isFinite() || weight < 0) {
            return@withContext ApiResult.HttpError(400, "Price and weight must be >= 0")
        }

        try {
            val cleanBarcode = barcode.trim()
            checkInventoryDuplicates("products", "productname", cleanName, cleanBarcode, excludeId = id)?.let { return@withContext it }

            val setDoc = BsonDocument("productname", BsonString(cleanName))
                .append("productprice", BsonDouble(roundCurrency(price)))
                .append("productweight", BsonDouble(roundCurrency(weight)))
            val unsetDoc = BsonDocument()
            if (cleanCategory.isNotEmpty()) {
                setDoc.append("category", BsonString(cleanCategory))
            } else {
                unsetDoc.append("category", BsonString(""))
            }
            if (cleanBarcode.isNotEmpty()) {
                setDoc.append("barcode", BsonString(cleanBarcode))
            } else {
                // Never strip a product of its barcode; preserve existing or auto-assign a serial
                val existingDoc = wire.findOne("products", BsonDocument("_id", BsonObjectId(ObjectId(id))))
                val existingBarcode = existingDoc?.str("barcode")?.trim().orEmpty()
                if (existingBarcode.isEmpty()) {
                    setDoc.append("barcode", BsonString(allocateNextSerialBarcode()))
                }
            }
            val updateDoc = BsonDocument("\$set", setDoc)
            if (unsetDoc.isNotEmpty()) {
                updateDoc.append("\$unset", unsetDoc)
            }

            val resp = wire.runCommand(
                BsonDocument("update", BsonString("products"))
                    .append(
                        "updates",
                        BsonArray(
                            listOf(
                                BsonDocument("q", BsonDocument("_id", BsonObjectId(ObjectId(id))))
                                    .append("u", updateDoc)
                            )
                        )
                    )
            )
            checkWriteError(resp, "Barcode is already assigned to another item")?.let { return@withContext it }
            ApiResult.Success(true)
        } catch (e: MongoCommandException) {
            ApiResult.HttpError(400, e.message)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not update product: ${e.message ?: "offline"}")
        }
    }

    suspend fun bulkAssignCategory(
        stockIds: List<String>,
        productIds: List<String>,
        category: String,
    ): ApiResult<Int> = withContext(Dispatchers.IO) {
        val cleanCat = normalizeName(category).take(60)
        val validStocks = stockIds.map { it.trim() }.filter { ObjectId.isValid(it) }.distinct().take(500)
        val validProducts = productIds.map { it.trim() }.filter { ObjectId.isValid(it) }.distinct().take(500)
        if (validStocks.isEmpty() && validProducts.isEmpty()) {
            return@withContext ApiResult.HttpError(400, "Select at least one stock or product item")
        }
        val updateOp = if (cleanCat.isNotEmpty()) {
            BsonDocument("\$set", BsonDocument("category", BsonString(cleanCat)))
        } else {
            BsonDocument("\$unset", BsonDocument("category", BsonString("")))
        }
        try {
            var totalUpdated = 0
            if (validStocks.isNotEmpty()) {
                val resp = wire.runCommand(
                    BsonDocument("update", BsonString("stocks"))
                        .append(
                            "updates",
                            BsonArray(
                                listOf(
                                    BsonDocument(
                                        "q",
                                        BsonDocument("_id", BsonDocument("\$in", BsonArray(validStocks.map { BsonObjectId(ObjectId(it)) })))
                                    )
                                        .append("u", updateOp)
                                        .append("multi", BsonBoolean.TRUE)
                                )
                            )
                        )
                )
                totalUpdated += resp.getNumber("n", BsonInt32(0)).intValue()
            }
            if (validProducts.isNotEmpty()) {
                val resp = wire.runCommand(
                    BsonDocument("update", BsonString("products"))
                        .append(
                            "updates",
                            BsonArray(
                                listOf(
                                    BsonDocument(
                                        "q",
                                        BsonDocument("_id", BsonDocument("\$in", BsonArray(validProducts.map { BsonObjectId(ObjectId(it)) })))
                                    )
                                        .append("u", updateOp)
                                        .append("multi", BsonBoolean.TRUE)
                                )
                            )
                        )
                )
                totalUpdated += resp.getNumber("n", BsonInt32(0)).intValue()
            }
            ApiResult.Success(totalUpdated)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not update categories: ${e.message ?: "offline"}")
        }
    }

    suspend fun deleteProduct(id: String): ApiResult<Boolean> = withContext(Dispatchers.IO) {
        if (!ObjectId.isValid(id)) return@withContext ApiResult.HttpError(400, "Invalid product ID")
        try {
            wire.runCommand(
                BsonDocument("delete", BsonString("products"))
                    .append(
                        "deletes",
                        BsonArray(
                            listOf(
                                BsonDocument("q", BsonDocument("_id", BsonObjectId(ObjectId(id))))
                                    .append("limit", BsonInt32(1))
                            )
                        )
                    )
            )
            ApiResult.Success(true)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not delete product: ${e.message ?: "offline"}")
        }
    }

    // ---- Customers CRUD & Purchase History ----

    suspend fun createCustomer(
        name: String,
        phone: String,
        email: String,
        address: String,
    ): ApiResult<String> = withContext(Dispatchers.IO) {
        val cleanName = normalizeName(name)
        if (cleanName.isBlank()) return@withContext ApiResult.HttpError(400, "Customer name is required")

        try {
            val oid = ObjectId()
            val doc = BsonDocument("_id", BsonObjectId(oid))
                .append("name", BsonString(cleanName))
                .append("totalPurchases", BsonDouble(0.0))
                .append("createdAt", BsonDateTime(System.currentTimeMillis()))
            // Sparse unique fields: omit empty strings so blanks never collide
            val cleanPhone = phone.trim()
            if (cleanPhone.isNotEmpty()) doc.append("phone", BsonString(cleanPhone))
            val cleanEmail = email.trim().lowercase(Locale.US)
            if (cleanEmail.isNotEmpty()) doc.append("email", BsonString(cleanEmail))
            val cleanAddress = address.trim()
            if (cleanAddress.isNotEmpty()) doc.append("address", BsonString(cleanAddress))

            val resp = wire.runCommand(
                BsonDocument("insert", BsonString("customers"))
                    .append("documents", BsonArray(listOf(doc)))
            )
            checkWriteError(resp, "A customer with this name or phone already exists")?.let { return@withContext it }
            ApiResult.Success(oid.toHexString())
        } catch (e: MongoCommandException) {
            ApiResult.HttpError(400, e.message)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not create customer: ${e.message ?: "offline"}")
        }
    }

    suspend fun updateCustomer(
        id: String,
        name: String,
        phone: String,
        email: String,
        address: String,
    ): ApiResult<Boolean> = withContext(Dispatchers.IO) {
        if (!ObjectId.isValid(id)) return@withContext ApiResult.HttpError(400, "Invalid customer ID")
        val cleanName = normalizeName(name)
        if (cleanName.isBlank()) return@withContext ApiResult.HttpError(400, "Customer name is required")

        try {
            val setDoc = BsonDocument("name", BsonString(cleanName))
            val unsetDoc = BsonDocument()

            val cleanPhone = phone.trim()
            if (cleanPhone.isNotEmpty()) setDoc.append("phone", BsonString(cleanPhone))
            else unsetDoc.append("phone", BsonString(""))

            val cleanEmail = email.trim().lowercase(Locale.US)
            if (cleanEmail.isNotEmpty()) setDoc.append("email", BsonString(cleanEmail))
            else unsetDoc.append("email", BsonString(""))

            val cleanAddress = address.trim()
            if (cleanAddress.isNotEmpty()) setDoc.append("address", BsonString(cleanAddress))
            else unsetDoc.append("address", BsonString(""))

            val updateDoc = BsonDocument("\$set", setDoc)
            if (unsetDoc.isNotEmpty()) updateDoc.append("\$unset", unsetDoc)

            val resp = wire.runCommand(
                BsonDocument("update", BsonString("customers"))
                    .append(
                        "updates",
                        BsonArray(
                            listOf(
                                BsonDocument("q", BsonDocument("_id", BsonObjectId(ObjectId(id))))
                                    .append("u", updateDoc)
                            )
                        )
                    )
            )
            checkWriteError(resp, "Another customer already uses this name or phone")?.let { return@withContext it }
            ApiResult.Success(true)
        } catch (e: MongoCommandException) {
            ApiResult.HttpError(400, e.message)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not update customer: ${e.message ?: "offline"}")
        }
    }

    suspend fun deleteCustomer(id: String): ApiResult<Boolean> = withContext(Dispatchers.IO) {
        if (!ObjectId.isValid(id)) return@withContext ApiResult.HttpError(400, "Invalid customer ID")
        try {
            // Block deletion if customer still has unpaid/partial credit balances (parity with Web API 409)
            val unpaidCredit = wire.findOne(
                "credits",
                BsonDocument("customerId", BsonString(id))
                    .append("status", BsonDocument("\$ne", BsonString("paid")))
                    .append("amountRemaining", BsonDocument("\$gt", BsonDouble(0.009))),
                BsonDocument("_id", BsonInt32(1)),
            )
            if (unpaidCredit != null) {
                return@withContext ApiResult.HttpError(
                    409,
                    "Cannot delete customer with unpaid credit balances. Settle their credits first."
                )
            }
            wire.runCommand(
                BsonDocument("delete", BsonString("customers"))
                    .append(
                        "deletes",
                        BsonArray(
                            listOf(
                                BsonDocument("q", BsonDocument("_id", BsonObjectId(ObjectId(id))))
                                    .append("limit", BsonInt32(1))
                            )
                        )
                    )
            )
            ApiResult.Success(true)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not delete customer: ${e.message ?: "offline"}")
        }
    }

    suspend fun fetchCustomerSales(
        customerId: String,
        customerName: String,
        scope: SalesScopeSpec? = null,
    ): ApiResult<List<SaleHistoryRow>> =
        withContext(Dispatchers.IO) {
            if (scope?.forbidden == true) return@withContext ApiResult.HttpError(403, "Forbidden device access")
            try {
                val orFilters = BsonArray()
                if (customerId.isNotBlank()) orFilters.add(BsonDocument("customerId", BsonString(customerId)))
                if (customerName.isNotBlank()) {
                    orFilters.add(
                        BsonDocument(
                            "customerName",
                            BsonRegularExpression("^${DirectMongoRepository.escapeRegex(customerName.trim())}$", "i")
                        )
                    )
                }
                if (orFilters.isEmpty()) return@withContext ApiResult.Success(emptyList())

                val docs = wire.findAll(
                    collection = "sales",
                    filter = applyScope(BsonDocument("\$or", orFilters), scope),
                    sort = BsonDocument("sale_no", BsonInt32(-1)).append("_id", BsonInt32(-1)),
                    limit = 200,
                )
                ApiResult.Success(docs.map { it.toSaleHistoryRow() })
            } catch (e: Exception) {
                ApiResult.NetworkError("Could not load customer sales: ${e.message ?: "offline"}")
            }
        }

    // ---- Complete Receipt Fetch & Safe Receipt Deletion / Reversal (100% Parity With lib/salesReversal.ts) ----

    suspend fun fetchReceiptBySharedId(
        sharedId: String,
        scope: SalesScopeSpec? = null,
    ): ApiResult<List<SaleHistoryRow>> = withContext(Dispatchers.IO) {
        if (scope?.forbidden == true) {
            return@withContext ApiResult.HttpError(403, "Forbidden device access")
        }
        val sid = sharedId.trim()
        if (sid.isBlank()) return@withContext ApiResult.HttpError(400, "Invalid receipt ID")
        try {
            val docs = wire.findAll(
                collection = "sales",
                filter = applyScope(BsonDocument("sharedid", BsonString(sid)), scope),
                sort = BsonDocument("_id", BsonInt32(1)),
                limit = 200,
            )
            ApiResult.Success(docs.map { it.toSaleHistoryRow() })
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not load receipt: ${e.message ?: "offline"}")
        }
    }

    suspend fun reverseAndDeleteReceipt(
        sharedId: String,
        scope: SalesScopeSpec? = null,
    ): ApiResult<Int> = withContext(Dispatchers.IO) {
        if (scope?.forbidden == true) {
            return@withContext ApiResult.HttpError(403, "You are not allowed to manage sales for that device.")
        }
        val sid = sharedId.trim()
        if (sid.isBlank()) return@withContext ApiResult.HttpError(400, "Invalid receipt ID")
        try {
            val candidates = wire.findAll("sales", applyScope(BsonDocument("sharedid", BsonString(sid)), scope))
            if (candidates.isEmpty()) {
                return@withContext ApiResult.HttpError(404, "Receipt not found or outside your permitted devices")
            }

            // Block deletion if linked Credit already has recorded payments (AGENTS.md §3)
            val paidCredit = wire.findOne(
                "credits",
                BsonDocument("saleId", BsonString(sid))
                    .append("amountPaid", BsonDocument("\$gt", BsonDouble(0.0)))
            )
            if (paidCredit != null) {
                return@withContext ApiResult.HttpError(
                    409,
                    "Cannot delete receipt: linked credit already has recorded payments."
                )
            }

            // Precompute true full-receipt split factor BEFORE claiming any row so concurrent
            // deletes claiming partial subsets never double-restore stock.
            val allSiblingRows = wire.findAll(
                collection = "sales",
                filter = BsonDocument("sharedid", BsonString(sid)),
                projection = BsonDocument("paymentmethod", BsonInt32(1)),
            )
            val precomputedSplitFactor = max(
                1,
                allSiblingRows.mapNotNull { it.str("paymentmethod").takeIf { m -> m.isNotBlank() } }.toSet().size
            )

            // Atomically claim and remove each row so concurrent deletes never double-reverse stock
            val deletedDocs = mutableListOf<BsonDocument>()
            for (doc in candidates) {
                val idVal = doc["_id"] ?: continue
                val fam = wire.runCommand(
                    BsonDocument("findAndModify", BsonString("sales"))
                        .append("query", BsonDocument("_id", idVal))
                        .append("remove", BsonBoolean.TRUE)
                )
                val claimed = fam["value"]?.takeIf { it.isDocument }?.asDocument()
                if (claimed != null) deletedDocs.add(claimed)
            }

            if (deletedDocs.isEmpty()) {
                return@withContext ApiResult.Success(0)
            }

            val distinctMethods = deletedDocs.mapNotNull { it.str("paymentmethod").takeIf { m -> m.isNotBlank() } }.toSet()
            val splitFactor = max(precomputedSplitFactor, distinctMethods.size)

            val cartonRestores = mutableMapOf<String, Double>()
            val kiloRestores = mutableMapOf<String, Double>()
            val customerDeductions = mutableMapOf<String, Double>()

            for (row in deletedDocs) {
                val qty = row.doubleOr("productquantity", 0.0)
                val amount = row.doubleOr("producttotal", 0.0)
                val custId = row.str("customerId")
                val prodName = row.str("productname")
                val saleType = row.str("saletype").ifBlank { "Cartons" }
                val weightDeducted = row.boolOr("weightDeducted", false)

                if (custId.isNotBlank() && amount > 0.0) {
                    customerDeductions[custId] = roundCurrency((customerDeductions[custId] ?: 0.0) + amount)
                }
                if (qty > 0.0 && prodName.isNotBlank()) {
                    if (saleType == "Cartons") {
                        cartonRestores[prodName] = (cartonRestores[prodName] ?: 0.0) + qty
                    } else if (saleType == "Kilos" && weightDeducted) {
                        kiloRestores[prodName] = (kiloRestores[prodName] ?: 0.0) + qty
                    }
                }
            }

            fun roundedAddPipeline(fieldName: String, delta: Double): BsonArray = BsonArray(
                listOf(
                    BsonDocument(
                        "\$set",
                        BsonDocument(
                            fieldName,
                            BsonDocument(
                                "\$round",
                                BsonArray(
                                    listOf(
                                        BsonDocument(
                                            "\$add",
                                            BsonArray(
                                                listOf(
                                                    BsonDocument("\$ifNull", BsonArray(listOf(BsonString("\$$fieldName"), BsonDouble(0.0)))),
                                                    BsonDouble(delta),
                                                )
                                            )
                                        ),
                                        BsonInt32(4),
                                    )
                                )
                            )
                        )
                    )
                )
            )

            // Restore Carton stock quantities with atomic 4-decimal rounding (tolerates legacy spaces)
            for ((stockName, rawQty) in cartonRestores) {
                val qty = kotlin.math.round((rawQty / splitFactor) * 10000.0) / 10000.0
                if (qty <= 0.0) continue
                val restorePipe = roundedAddPipeline("stockquantity", qty)
                val exactResp = wire.runCommand(
                    BsonDocument("update", BsonString("stocks"))
                        .append(
                            "updates",
                            BsonArray(
                                listOf(
                                    BsonDocument("q", BsonDocument("stockname", BsonString(stockName)))
                                        .append("u", restorePipe)
                                )
                            )
                        )
                )
                if (exactResp.getNumber("n", BsonInt32(0)).intValue() == 0 && stockName.trim().isNotEmpty()) {
                    wire.runCommand(
                        BsonDocument("update", BsonString("stocks"))
                            .append(
                                "updates",
                                BsonArray(
                                    listOf(
                                        BsonDocument(
                                            "q",
                                            BsonDocument(
                                                "stockname",
                                                BsonRegularExpression("^\\s*${DirectMongoRepository.escapeRegex(stockName.trim())}\\s*$")
                                            )
                                        ).append("u", restorePipe)
                                    )
                                )
                            )
                    )
                }
            }

            // Restore Kilo weights only where originally deducted (with whitespace-tolerant fallback)
            for ((prodName, rawQty) in kiloRestores) {
                val qty = kotlin.math.round((rawQty / splitFactor) * 10000.0) / 10000.0
                if (qty <= 0.0) continue
                val restorePipe = roundedAddPipeline("productweight", qty)
                val exactResp = wire.runCommand(
                    BsonDocument("update", BsonString("products"))
                        .append(
                            "updates",
                            BsonArray(
                                listOf(
                                    BsonDocument("q", BsonDocument("productname", BsonString(prodName)))
                                        .append("u", restorePipe)
                                )
                            )
                        )
                )
                if (exactResp.getNumber("n", BsonInt32(0)).intValue() == 0 && prodName.trim().isNotEmpty()) {
                    wire.runCommand(
                        BsonDocument("update", BsonString("products"))
                            .append(
                                "updates",
                                BsonArray(
                                    listOf(
                                        BsonDocument(
                                            "q",
                                            BsonDocument(
                                                "productname",
                                                BsonRegularExpression("^\\s*${DirectMongoRepository.escapeRegex(prodName.trim())}\\s*$")
                                            )
                                        ).append("u", restorePipe)
                                    )
                                )
                            )
                    )
                }
            }

            // Atomically subtract from customer totalPurchases (clamped >= 0)
            for ((custId, amount) in customerDeductions) {
                if (amount > 0.0 && ObjectId.isValid(custId)) {
                    val custPipe = BsonArray(
                        listOf(
                            BsonDocument(
                                "\$set",
                                BsonDocument(
                                    "totalPurchases",
                                    BsonDocument(
                                        "\$max",
                                        BsonArray(
                                            listOf(
                                                BsonDouble(0.0),
                                                BsonDocument(
                                                    "\$round",
                                                    BsonArray(
                                                        listOf(
                                                            BsonDocument(
                                                                "\$subtract",
                                                                BsonArray(
                                                                    listOf(
                                                                        BsonDocument("\$ifNull", BsonArray(listOf(BsonString("\$totalPurchases"), BsonDouble(0.0)))),
                                                                        BsonDouble(amount),
                                                                    )
                                                                )
                                                            ),
                                                            BsonInt32(2),
                                                        )
                                                    )
                                                ),
                                            )
                                        )
                                    )
                                )
                            )
                        )
                    )
                    wire.runCommand(
                        BsonDocument("update", BsonString("customers"))
                            .append(
                                "updates",
                                BsonArray(
                                    listOf(
                                        BsonDocument("q", BsonDocument("_id", BsonObjectId(ObjectId(custId))))
                                            .append("u", custPipe)
                                    )
                                )
                            )
                    )
                }
            }

            // Remove unpaid linked credit record ONLY if zero sales rows remain for this sharedid
            val remainingRows = wire.countDocuments("sales", BsonDocument("sharedid", BsonString(sid)))
            if (remainingRows == 0) {
                wire.runCommand(
                    BsonDocument("delete", BsonString("credits"))
                        .append(
                            "deletes",
                            BsonArray(
                                listOf(
                                    BsonDocument(
                                        "q",
                                        BsonDocument("saleId", BsonString(sid))
                                            .append("amountPaid", BsonDouble(0.0))
                                    ).append("limit", BsonInt32(0))
                                )
                            )
                        )
                )
            }

            ApiResult.Success(deletedDocs.size)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not delete receipt: ${e.message ?: "offline"}")
        }
    }

    // ---- Credits & Debt Payments ----

    suspend fun fetchCredits(statusFilter: String = "all"): ApiResult<List<CreditRecord>> = withContext(Dispatchers.IO) {
        try {
            val filter = if (statusFilter == "all" || statusFilter.isBlank()) {
                BsonDocument()
            } else {
                BsonDocument("status", BsonString(statusFilter.lowercase(Locale.US)))
            }
            val docs = wire.findAll(
                collection = "credits",
                filter = filter,
                sort = BsonDocument("_id", BsonInt32(-1)),
                limit = 300,
            )
            val list = docs.map { d ->
                val pays = mutableListOf<CreditPaymentRecord>()
                val pArr = d["payments"]?.takeIf { it.isArray }?.asArray()
                if (pArr != null) {
                    for (pv in pArr) {
                        if (pv.isDocument) {
                            val po = pv.asDocument()
                            pays.add(
                                CreditPaymentRecord(
                                    amount = po.doubleOr("amount", 0.0),
                                    paymentDate = po.str("paymentDate"),
                                    paymentMethod = po.str("paymentMethod").ifBlank { "cash" },
                                )
                            )
                        }
                    }
                }
                CreditRecord(
                    id = d.objectIdHex("_id"),
                    customerId = d.str("customerId"),
                    customerName = d.str("customerName"),
                    saleId = d.str("saleId"),
                    amount = d.doubleOr("amount", 0.0),
                    amountPaid = d.doubleOr("amountPaid", 0.0),
                    amountRemaining = d.doubleOr("amountRemaining", 0.0),
                    status = d.str("status").ifBlank { "pending" },
                    saleDate = d.str("saleDate"),
                    dueDate = d.str("dueDate"),
                    payments = pays,
                )
            }
            ApiResult.Success(list)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not load credits: ${e.message ?: "offline"}")
        }
    }

    suspend fun recordCreditPayment(
        creditId: String,
        amount: Double,
        paymentMethod: String,
    ): ApiResult<Boolean> = withContext(Dispatchers.IO) {
        if (!ObjectId.isValid(creditId)) return@withContext ApiResult.HttpError(400, "Invalid credit ID")
        val cleanAmt = roundCurrency(amount)
        if (!cleanAmt.isFinite() || cleanAmt <= 0.0) {
            return@withContext ApiResult.HttpError(400, "Payment amount must be greater than 0")
        }
        val method = paymentMethod.trim().lowercase(Locale.US)
        if (method !in setOf("cash", "transfer", "card")) {
            return@withContext ApiResult.HttpError(400, "Select Cash, Transfer, or Card")
        }

        try {
            val oid = ObjectId(creditId)
            val current = wire.findOne("credits", BsonDocument("_id", BsonObjectId(oid)))
                ?: return@withContext ApiResult.HttpError(404, "Credit record not found")

            val totalAmt = current.doubleOr("amount", 0.0)
            val alreadyPaid = current.doubleOr("amountPaid", 0.0)
            val remaining = current.doubleOr("amountRemaining", max(0.0, roundCurrency(totalAmt - alreadyPaid)))
            if (remaining <= 0.001) {
                return@withContext ApiResult.HttpError(400, "This credit is already fully paid")
            }
            if (cleanAmt > remaining + 0.01) {
                return@withContext ApiResult.HttpError(400, "Payment cannot exceed remaining balance ($remaining)")
            }

            val nextPaid = roundCurrency(alreadyPaid + cleanAmt)
            val rawNextRemaining = max(0.0, roundCurrency(totalAmt - nextPaid))
            val nextRemaining = if (rawNextRemaining <= 0.009) 0.0 else rawNextRemaining
            val nextStatus = if (nextRemaining <= 0.009) "paid" else "partial"
            val paymentEntry = BsonDocument("amount", BsonDouble(cleanAmt))
                .append("paymentDate", BsonString(todayDMY()))
                .append("paymentMethod", BsonString(method))

            // Optimistic concurrency guard (matches app/api/credits/payment/route.ts) so concurrent
            // payments never overwrite each other's amountPaid / amountRemaining balances.
            val concurrencyQuery = BsonDocument("_id", BsonObjectId(oid))
                .append("status", BsonDocument("\$ne", BsonString("paid")))
                .append("amountPaid", BsonDouble(alreadyPaid))
                .append("amountRemaining", BsonDouble(remaining))
            val fam = wire.runCommand(
                BsonDocument("findAndModify", BsonString("credits"))
                    .append("query", concurrencyQuery)
                    .append(
                        "update",
                        BsonDocument(
                            "\$set",
                            BsonDocument("amountPaid", BsonDouble(nextPaid))
                                .append("amountRemaining", BsonDouble(nextRemaining))
                                .append("status", BsonString(nextStatus))
                                .append("updatedAt", BsonDateTime(System.currentTimeMillis()))
                        ).append("\$push", BsonDocument("payments", paymentEntry))
                    )
                    .append("new", BsonBoolean.TRUE)
            )
            if (fam["value"] == null || fam["value"]!!.isNull) {
                return@withContext ApiResult.HttpError(409, "Credit balance changed concurrently; refresh and retry")
            }
            ApiResult.Success(true)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not record credit payment: ${e.message ?: "offline"}")
        }
    }

    suspend fun updateCreditDueDate(creditId: String, dueDate: String): ApiResult<Boolean> = withContext(Dispatchers.IO) {
        if (!ObjectId.isValid(creditId)) return@withContext ApiResult.HttpError(400, "Invalid credit ID")
        try {
            val clean = dueDate.trim()
            val updateDoc = if (clean.isNotEmpty()) {
                BsonDocument("\$set", BsonDocument("dueDate", BsonString(clean)).append("updatedAt", BsonDateTime(System.currentTimeMillis())))
            } else {
                BsonDocument("\$unset", BsonDocument("dueDate", BsonString("")))
                    .append("\$set", BsonDocument("updatedAt", BsonDateTime(System.currentTimeMillis())))
            }
            wire.runCommand(
                BsonDocument("update", BsonString("credits"))
                    .append(
                        "updates",
                        BsonArray(
                            listOf(
                                BsonDocument("q", BsonDocument("_id", BsonObjectId(ObjectId(creditId))))
                                    .append("u", updateDoc)
                            )
                        )
                    )
            )
            ApiResult.Success(true)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not update due date: ${e.message ?: "offline"}")
        }
    }

    // ---- Sales History Filtered Range Query ----

    suspend fun fetchSalesRange(
        dateList: List<String>? = null,
        paymentFilter: String = "all",
        saleTypeFilter: String = "all",
        sellerFilter: String = "all",
        search: String = "",
        limit: Int = 800,
        scope: SalesScopeSpec? = null,
    ): ApiResult<List<SaleHistoryRow>> = withContext(Dispatchers.IO) {
        if (scope?.forbidden == true) {
            return@withContext ApiResult.HttpError(403, "Forbidden: You are not allowed to view that device.")
        }
        try {
            val filter = BsonDocument()
            if (!dateList.isNullOrEmpty()) {
                if (dateList.size == 1) {
                    filter.append("saledate", BsonString(dateList.first()))
                } else {
                    filter.append("saledate", BsonDocument("\$in", BsonArray(dateList.map { BsonString(it) })))
                }
            }
            if (paymentFilter != "all" && paymentFilter.isNotBlank()) {
                filter.append(
                    "paymentmethod",
                    BsonRegularExpression("^${DirectMongoRepository.escapeRegex(paymentFilter.trim())}$", "i")
                )
            }
            if (saleTypeFilter != "all" && saleTypeFilter.isNotBlank()) {
                filter.append(
                    "saletype",
                    BsonRegularExpression("^${DirectMongoRepository.escapeRegex(saleTypeFilter.trim())}$", "i")
                )
            }
            if (sellerFilter != "all" && sellerFilter.isNotBlank()) {
                filter.append(
                    "seller",
                    BsonRegularExpression("^${DirectMongoRepository.escapeRegex(sellerFilter.trim())}$", "i")
                )
            }
            val cleanSearch = search.trim()
            if (cleanSearch.isNotEmpty()) {
                val rx = BsonRegularExpression(DirectMongoRepository.escapeRegex(cleanSearch), "i")
                val orArr = BsonArray(
                    listOf(
                        BsonDocument("productname", rx),
                        BsonDocument("customerName", rx),
                        BsonDocument("seller", rx),
                        BsonDocument("paymentmethod", rx),
                    )
                )
                cleanSearch.toIntOrNull()?.let { orArr.add(BsonDocument("sale_no", BsonInt32(it))) }
                filter.append("\$or", orArr)
            }

            val docs = wire.findAll(
                collection = "sales",
                filter = applyScope(filter, scope),
                sort = BsonDocument("sale_no", BsonInt32(-1)).append("_id", BsonInt32(-1)),
                limit = limit,
            )
            ApiResult.Success(docs.map { it.toSaleHistoryRow() })
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not load sales: ${e.message ?: "offline"}")
        }
    }

    // ---- Expenses CRUD ----

    suspend fun fetchExpenses(
        dateDMY: String = "",
        category: String = "All",
        dateList: List<String>? = null,
    ): ApiResult<List<ExpenseRecord>> =
        withContext(Dispatchers.IO) {
            try {
                val filter = BsonDocument()
                if (!dateList.isNullOrEmpty()) {
                    if (dateList.size == 1) {
                        filter.append("expenseDate", BsonString(dateList.first()))
                    } else {
                        filter.append("expenseDate", BsonDocument("\$in", BsonArray(dateList.map { BsonString(it) })))
                    }
                } else if (dateDMY.isNotBlank()) {
                    filter.append("expenseDate", BsonString(dateDMY.trim()))
                }
                if (category.isNotBlank() && category != "All") filter.append("category", BsonString(category.trim()))
                val docs = wire.findAll(
                    collection = "expenses",
                    filter = filter,
                    sort = BsonDocument("_id", BsonInt32(-1)),
                    limit = 300,
                )
                val list = docs.map { d ->
                    ExpenseRecord(
                        id = d.objectIdHex("_id"),
                        description = d.str("description"),
                        amount = d.doubleOr("amount", 0.0),
                        category = d.str("category").ifBlank { "Other" },
                        expenseDate = d.str("expenseDate"),
                        paymentMethod = d.str("paymentMethod").ifBlank { "cash" },
                        addedBy = d.str("addedBy"),
                        notes = d.str("notes"),
                    )
                }
                ApiResult.Success(list)
            } catch (e: Exception) {
                ApiResult.NetworkError("Could not load expenses: ${e.message ?: "offline"}")
            }
        }

    suspend fun createExpense(
        description: String,
        amount: Double,
        category: String,
        expenseDate: String,
        paymentMethod: String,
        addedBy: String,
        notes: String,
    ): ApiResult<String> = withContext(Dispatchers.IO) {
        val cleanDesc = description.trim()
        val cleanAmt = roundCurrency(amount)
        if (cleanDesc.isBlank()) return@withContext ApiResult.HttpError(400, "Description is required")
        if (!cleanAmt.isFinite() || cleanAmt <= 0.0) return@withContext ApiResult.HttpError(400, "Amount must be > 0")
        val canonicalDate = if (expenseDate.isBlank()) todayDMY()
        else normalizeDateToDMY(expenseDate) ?: return@withContext ApiResult.HttpError(400, "Invalid expense date (use D-M-YYYY)")

        try {
            val oid = ObjectId()
            val nowMs = System.currentTimeMillis()
            val doc = BsonDocument("_id", BsonObjectId(oid))
                .append("description", BsonString(cleanDesc))
                .append("amount", BsonDouble(cleanAmt))
                .append("category", BsonString(category.trim().ifBlank { "Other" }))
                .append("expenseDate", BsonString(canonicalDate))
                .append("paymentMethod", BsonString(paymentMethod.trim().lowercase(Locale.US).ifBlank { "cash" }))
                .append("addedBy", BsonString(addedBy.ifBlank { "admin" }))
                .append("createdAt", BsonDateTime(nowMs))
                .append("updatedAt", BsonDateTime(nowMs))
            if (notes.trim().isNotEmpty()) {
                doc.append("notes", BsonString(notes.trim()))
            }
            wire.runCommand(
                BsonDocument("insert", BsonString("expenses"))
                    .append("documents", BsonArray(listOf(doc)))
            )
            ApiResult.Success(oid.toHexString())
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not save expense: ${e.message ?: "offline"}")
        }
    }

    suspend fun updateExpense(
        id: String,
        description: String,
        amount: Double,
        category: String,
        expenseDate: String,
        paymentMethod: String,
        notes: String,
    ): ApiResult<Boolean> = withContext(Dispatchers.IO) {
        if (!ObjectId.isValid(id)) return@withContext ApiResult.HttpError(400, "Invalid expense ID")
        val cleanDesc = description.trim()
        val cleanAmt = roundCurrency(amount)
        if (cleanDesc.isBlank()) return@withContext ApiResult.HttpError(400, "Description is required")
        if (!cleanAmt.isFinite() || cleanAmt <= 0.0) return@withContext ApiResult.HttpError(400, "Amount must be > 0")
        val canonicalDate = if (expenseDate.isBlank()) todayDMY()
        else normalizeDateToDMY(expenseDate) ?: return@withContext ApiResult.HttpError(400, "Invalid expense date (use D-M-YYYY)")

        try {
            val setDoc = BsonDocument("description", BsonString(cleanDesc))
                .append("amount", BsonDouble(cleanAmt))
                .append("category", BsonString(category.trim().ifBlank { "Other" }))
                .append("expenseDate", BsonString(canonicalDate))
                .append("paymentMethod", BsonString(paymentMethod.trim().lowercase(Locale.US).ifBlank { "cash" }))
                .append("updatedAt", BsonDateTime(System.currentTimeMillis()))
            val updateDoc = BsonDocument("\$set", setDoc)
            if (notes.trim().isNotEmpty()) {
                setDoc.append("notes", BsonString(notes.trim()))
            } else {
                updateDoc.append("\$unset", BsonDocument("notes", BsonString("")))
            }
            wire.runCommand(
                BsonDocument("update", BsonString("expenses"))
                    .append(
                        "updates",
                        BsonArray(
                            listOf(
                                BsonDocument("q", BsonDocument("_id", BsonObjectId(ObjectId(id))))
                                    .append("u", updateDoc)
                            )
                        )
                    )
            )
            ApiResult.Success(true)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not update expense: ${e.message ?: "offline"}")
        }
    }

    suspend fun deleteExpense(id: String): ApiResult<Boolean> = withContext(Dispatchers.IO) {
        if (!ObjectId.isValid(id)) return@withContext ApiResult.HttpError(400, "Invalid expense ID")
        try {
            wire.runCommand(
                BsonDocument("delete", BsonString("expenses"))
                    .append(
                        "deletes",
                        BsonArray(
                            listOf(
                                BsonDocument("q", BsonDocument("_id", BsonObjectId(ObjectId(id))))
                                    .append("limit", BsonInt32(1))
                            )
                        )
                    )
            )
            ApiResult.Success(true)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not delete expense: ${e.message ?: "offline"}")
        }
    }

    // ---- Dashboard & Analytics (Fast Server-Side MongoDB Aggregations) ----

    private fun safeDoubleExpr(field: String): BsonDocument = BsonDocument(
        "\$convert",
        BsonDocument("input", BsonString(field))
            .append("to", BsonString("double"))
            .append("onError", BsonDouble(0.0))
            .append("onNull", BsonDouble(0.0))
    )

    private fun periodDateLists(
        period: String,
        customStartDMY: String = "",
        customEndDMY: String = "",
    ): Pair<List<String>?, List<String>?> {
        val cal = Calendar.getInstance(getActiveStoreTimeZone())
        return when (period) {
            "today" -> listOf(todayDMY()) to listOf(dateOffsetDMY(1))
            "yesterday" -> listOf(dateOffsetDMY(1)) to listOf(dateOffsetDMY(2))
            "7d" -> (0 until 7).map { dateOffsetDMY(it) } to (7 until 14).map { dateOffsetDMY(it) }
            "30d" -> (0 until 30).map { dateOffsetDMY(it) } to (30 until 60).map { dateOffsetDMY(it) }
            "90d" -> (0 until 90).map { dateOffsetDMY(it) } to (90 until 180).map { dateOffsetDMY(it) }
            "month" -> {
                val month = cal.get(Calendar.MONTH) + 1
                val year = cal.get(Calendar.YEAR)
                val todayDay = cal.get(Calendar.DAY_OF_MONTH)
                val curr = (1..todayDay).map { day -> "$day-$month-$year" }
                val prevCal = Calendar.getInstance(getActiveStoreTimeZone()).apply { add(Calendar.MONTH, -1) }
                val pMonth = prevCal.get(Calendar.MONTH) + 1
                val pYear = prevCal.get(Calendar.YEAR)
                val maxDay = minOf(todayDay, prevCal.getActualMaximum(Calendar.DAY_OF_MONTH))
                val prev = (1..maxDay).map { day -> "$day-$pMonth-$pYear" }
                curr to prev
            }
            "last_month" -> {
                val lm = Calendar.getInstance(getActiveStoreTimeZone()).apply { add(Calendar.MONTH, -1) }
                val m = lm.get(Calendar.MONTH) + 1
                val y = lm.get(Calendar.YEAR)
                val curr = (1..lm.getActualMaximum(Calendar.DAY_OF_MONTH)).map { d -> "$d-$m-$y" }
                val lm2 = Calendar.getInstance(getActiveStoreTimeZone()).apply { add(Calendar.MONTH, -2) }
                val m2 = lm2.get(Calendar.MONTH) + 1
                val y2 = lm2.get(Calendar.YEAR)
                val prev = (1..lm2.getActualMaximum(Calendar.DAY_OF_MONTH)).map { d -> "$d-$m2-$y2" }
                curr to prev
            }
            "year" -> {
                val startOfYear = Calendar.getInstance(getActiveStoreTimeZone()).apply {
                    set(Calendar.MONTH, Calendar.JANUARY)
                    set(Calendar.DAY_OF_MONTH, 1)
                }
                val curr = dateRangeDMYList(formatDateDMY(startOfYear), todayDMY())
                curr to null
            }
            "custom" -> {
                val curr = dateRangeDMYList(customStartDMY.ifBlank { todayDMY() }, customEndDMY.ifBlank { todayDMY() })
                val startMs = parseDateDMYToMillis(curr.first()) ?: System.currentTimeMillis()
                val days = curr.size.coerceAtLeast(1)
                val prevEnd = Calendar.getInstance(getActiveStoreTimeZone()).apply {
                    timeInMillis = startMs
                    add(Calendar.DAY_OF_MONTH, -1)
                }
                val prevStart = Calendar.getInstance(getActiveStoreTimeZone()).apply {
                    timeInMillis = prevEnd.timeInMillis
                    add(Calendar.DAY_OF_MONTH, -(days - 1))
                }
                curr to dateRangeDMYList(formatDateDMY(prevStart), formatDateDMY(prevEnd))
            }
            else -> null to null // "all"
        }
    }

    suspend fun fetchDashboardStats(
        lowStockThreshold: Int = 10,
        scope: SalesScopeSpec? = null,
        restrictions: CatalogRestrictions = CatalogRestrictions.EMPTY,
    ): ApiResult<DashboardStats> =
        withContext(Dispatchers.IO) {
            if (scope?.forbidden == true) {
                return@withContext ApiResult.HttpError(403, "Forbidden: You are not allowed to view that device.")
            }
            try {
                val today = todayDMY()
                val todaySales = wire.findAll(
                    collection = "sales",
                    filter = applyScope(BsonDocument("saledate", BsonString(today)), scope),
                    projection = BsonDocument("producttotal", BsonInt32(1))
                        .append("sharedid", BsonInt32(1))
                        .append("paymentmethod", BsonInt32(1)),
                )
                val expAgg = wire.aggregate(
                    "expenses",
                    listOf(
                        BsonDocument("\$match", BsonDocument("expenseDate", BsonString(today))),
                        BsonDocument(
                            "\$group",
                            BsonDocument("_id", org.bson.BsonNull.VALUE)
                                .append("total", BsonDocument("\$sum", safeDoubleExpr("\$amount")))
                        ),
                    )
                )
                val stocks = wire.findAll(
                    collection = "stocks",
                    projection = BsonDocument("stockname", BsonInt32(1))
                        .append("category", BsonInt32(1))
                        .append("stockquantity", BsonInt32(1))
                        .append("stockprice", BsonInt32(1))
                        .append("stockweight", BsonInt32(1))
                        .append("barcode", BsonInt32(1)),
                )
                val customersCount = wire.countDocuments("customers")
                val creditAgg = wire.aggregate(
                    "credits",
                    listOf(
                        BsonDocument(
                            "\$match",
                            BsonDocument("status", BsonDocument("\$in", BsonArray(listOf(BsonString("pending"), BsonString("partial")))))
                        ),
                        BsonDocument(
                            "\$group",
                            BsonDocument("_id", org.bson.BsonNull.VALUE)
                                .append("count", BsonDocument("\$sum", BsonInt32(1)))
                                .append("owed", BsonDocument("\$sum", safeDoubleExpr("\$amountRemaining")))
                        ),
                    )
                )

                var todayRev = 0.0
                val sharedIds = mutableSetOf<String>()
                val payMap = mutableMapOf<String, Double>()
                for (s in todaySales) {
                    val amt = s.doubleOr("producttotal", 0.0)
                    todayRev += amt
                    val sid = s.str("sharedid").ifBlank { s.objectIdHex("_id") }
                    sharedIds.add(sid)
                    val pm = s.str("paymentmethod").lowercase(Locale.US).ifBlank { "cash" }
                    payMap[pm] = roundCurrency((payMap[pm] ?: 0.0) + amt)
                }

                val todayExpTotal = roundCurrency(expAgg.firstOrNull()?.doubleOr("total", 0.0) ?: 0.0)
                var totalUnits = 0.0
                val lowStock = mutableListOf<CatalogItem>()
                for (st in stocks) {
                    val stockId = st.objectIdHex("_id")
                    val stockCat = normalizeName(st.str("category"))
                    if (restrictions.isHidden("Cartons", stockId, stockCat)) continue
                    val qty = st.doubleOr("stockquantity", 0.0)
                    totalUnits += qty
                    if (qty < lowStockThreshold.toDouble()) {
                        lowStock.add(
                            CatalogItem(
                                id = stockId,
                                type = "Cartons",
                                name = st.str("stockname").trim(),
                                category = stockCat,
                                barcode = st.str("barcode"),
                                price = st.doubleOr("stockprice", 0.0),
                                availableQuantity = qty,
                                weight = st.doubleOr("stockweight", 0.0),
                            )
                        )
                    }
                }
                lowStock.sortBy { it.availableQuantity ?: 0.0 }

                val pendingCreditsCount = creditAgg.firstOrNull()?.intOr("count", 0) ?: 0
                val totalCreditOwed = roundCurrency(creditAgg.firstOrNull()?.doubleOr("owed", 0.0) ?: 0.0)

                ApiResult.Success(
                    DashboardStats(
                        scopeLabel = scope?.label ?: "",
                        todayRevenue = roundCurrency(todayRev),
                        todayReceiptCount = sharedIds.size,
                        todayExpenses = todayExpTotal,
                        totalCartonUnits = roundCurrency(totalUnits),
                        lowStockItems = lowStock,
                        totalCustomers = customersCount,
                        pendingCreditsCount = pendingCreditsCount,
                        totalCreditOwed = totalCreditOwed,
                        paymentBreakdown = payMap,
                    )
                )
            } catch (e: Exception) {
                ApiResult.NetworkError("Could not load dashboard: ${e.message ?: "offline"}")
            }
        }

    suspend fun fetchAnalytics(
        period: String = "today", // today | yesterday | 7d | 30d | 90d | month | last_month | year | all | custom
        paymentFilter: String = "all",
        saleTypeFilter: String = "all",
        sellerFilter: String = "all",
        productFilter: String = "all",
        customerFilter: String = "all",
        customStartDMY: String = "",
        customEndDMY: String = "",
        scope: SalesScopeSpec? = null,
    ): ApiResult<AnalyticsSummary> = withContext(Dispatchers.IO) {
        if (scope?.forbidden == true) {
            return@withContext ApiResult.HttpError(403, "Forbidden: You are not allowed to view that device.")
        }
        try {
            val today = todayDMY()
            val yesterday = dateOffsetDMY(1)
            val (dateList, prevDateList) = periodDateLists(period, customStartDMY, customEndDMY)

            fun buildSalesMatch(dates: List<String>?): BsonDocument {
                val m = BsonDocument()
                if (dates != null) {
                    if (dates.size == 1) {
                        m.append("saledate", BsonString(dates.first()))
                    } else {
                        m.append("saledate", BsonDocument("\$in", BsonArray(dates.map { BsonString(it) })))
                    }
                }
                if (paymentFilter != "all" && paymentFilter.isNotBlank()) {
                    m.append("paymentmethod", BsonRegularExpression("^${DirectMongoRepository.escapeRegex(paymentFilter.trim())}$", "i"))
                }
                if (saleTypeFilter != "all" && saleTypeFilter.isNotBlank()) {
                    m.append("saletype", BsonRegularExpression("^${DirectMongoRepository.escapeRegex(saleTypeFilter.trim())}$", "i"))
                }
                if (sellerFilter != "all" && sellerFilter.isNotBlank()) {
                    m.append("seller", BsonRegularExpression("^${DirectMongoRepository.escapeRegex(sellerFilter.trim())}$", "i"))
                }
                if (productFilter != "all" && productFilter.isNotBlank()) {
                    m.append("productname", BsonRegularExpression("^\\s*${DirectMongoRepository.escapeRegex(productFilter.trim())}\\s*$", "i"))
                }
                if (customerFilter != "all" && customerFilter.isNotBlank()) {
                    m.append("customerName", BsonRegularExpression("^\\s*${DirectMongoRepository.escapeRegex(customerFilter.trim())}\\s*$", "i"))
                }
                return applyScope(m, scope)
            }

            val salesMatch = buildSalesMatch(dateList)

            // Server-side $facet aggregation returns 1 compact summary doc in ~300ms even across 100k+ sales
            val sidExpr = BsonDocument("\$ifNull", BsonArray(listOf(BsonString("\$sharedid"), BsonString("\$_id"))))
            val pmExpr = BsonDocument(
                "\$toLower",
                BsonDocument("\$ifNull", BsonArray(listOf(BsonString("\$paymentmethod"), BsonString("cash"))))
            )
            val prodNameExpr = BsonDocument(
                "\$trim",
                BsonDocument("input", BsonDocument("\$ifNull", BsonArray(listOf(BsonString("\$productname"), BsonString("Unknown")))))
            )
            val custNameExpr = BsonDocument(
                "\$trim",
                BsonDocument("input", BsonDocument("\$ifNull", BsonArray(listOf(BsonString("\$customerName"), BsonString("")))))
            )
            val sellerExpr = BsonDocument("\$ifNull", BsonArray(listOf(BsonString("\$seller"), BsonString("Unknown"))))
            val saleTypeExpr = BsonDocument("\$ifNull", BsonArray(listOf(BsonString("\$saletype"), BsonString("Cartons"))))
            val dateExpr = BsonDocument("\$ifNull", BsonArray(listOf(BsonString("\$saledate"), BsonString(""))))

            val facetStage = BsonDocument(
                "\$facet",
                BsonDocument(
                    "totals",
                    BsonArray(
                        listOf(
                            BsonDocument(
                                "\$group",
                                BsonDocument("_id", sidExpr)
                                    .append("rev", BsonDocument("\$sum", safeDoubleExpr("\$producttotal")))
                                    .append("disc", BsonDocument("\$sum", safeDoubleExpr("\$discount")))
                            ),
                            BsonDocument(
                                "\$group",
                                BsonDocument("_id", org.bson.BsonNull.VALUE)
                                    .append("revenue", BsonDocument("\$sum", BsonString("\$rev")))
                                    .append("discount", BsonDocument("\$sum", BsonString("\$disc")))
                                    .append("receiptCount", BsonDocument("\$sum", BsonInt32(1)))
                            ),
                        )
                    )
                ).append(
                    "byPayment",
                    BsonArray(
                        listOf(
                            BsonDocument(
                                "\$group",
                                BsonDocument("_id", pmExpr)
                                    .append("total", BsonDocument("\$sum", safeDoubleExpr("\$producttotal")))
                            )
                        )
                    )
                ).append(
                    "topProducts",
                    BsonArray(
                        listOf(
                            // Group by (product, sharedid) first so split-payment rows divide rawQty by distinct methods (parity with Web analytics)
                            BsonDocument(
                                "\$group",
                                BsonDocument("_id", BsonDocument("prod", prodNameExpr).append("sid", sidExpr))
                                    .append("rawQty", BsonDocument("\$sum", safeDoubleExpr("\$productquantity")))
                                    .append("rev", BsonDocument("\$sum", safeDoubleExpr("\$producttotal")))
                                    .append("methods", BsonDocument("\$addToSet", pmExpr))
                                    .append("saleType", BsonDocument("\$first", saleTypeExpr))
                            ),
                            BsonDocument(
                                "\$project",
                                BsonDocument("prod", BsonString("\$_id.prod"))
                                    .append("rev", BsonInt32(1))
                                    .append("saleType", BsonInt32(1))
                                    .append(
                                        "qty",
                                        BsonDocument(
                                            "\$divide",
                                            BsonArray(
                                                listOf(
                                                    BsonString("\$rawQty"),
                                                    BsonDocument(
                                                        "\$max",
                                                        BsonArray(
                                                            listOf(
                                                                BsonInt32(1),
                                                                BsonDocument("\$size", BsonString("\$methods")),
                                                            )
                                                        )
                                                    ),
                                                )
                                            )
                                        )
                                    )
                            ),
                            BsonDocument(
                                "\$group",
                                BsonDocument("_id", BsonString("\$prod"))
                                    .append("qty", BsonDocument("\$sum", BsonString("\$qty")))
                                    .append("rev", BsonDocument("\$sum", BsonString("\$rev")))
                                    .append("saleType", BsonDocument("\$first", BsonString("\$saleType")))
                            ),
                            BsonDocument("\$sort", BsonDocument("rev", BsonInt32(-1))),
                            BsonDocument("\$limit", BsonInt32(10)),
                        )
                    )
                ).append(
                    "topCustomers",
                    BsonArray(
                        listOf(
                            BsonDocument("\$match", BsonDocument("customerName", BsonDocument("\$nin", BsonArray(listOf(BsonString(""), org.bson.BsonNull.VALUE))))),
                            BsonDocument(
                                "\$group",
                                BsonDocument("_id", BsonDocument("cust", custNameExpr).append("sid", sidExpr))
                                    .append("rev", BsonDocument("\$sum", safeDoubleExpr("\$producttotal")))
                            ),
                            BsonDocument(
                                "\$group",
                                BsonDocument("_id", BsonString("\$_id.cust"))
                                    .append("receiptCount", BsonDocument("\$sum", BsonInt32(1)))
                                    .append("rev", BsonDocument("\$sum", BsonString("\$rev")))
                            ),
                            BsonDocument("\$sort", BsonDocument("rev", BsonInt32(-1))),
                            BsonDocument("\$limit", BsonInt32(10)),
                        )
                    )
                ).append(
                    "sellers",
                    BsonArray(
                        listOf(
                            BsonDocument(
                                "\$group",
                                BsonDocument("_id", BsonDocument("seller", sellerExpr).append("sid", sidExpr))
                                    .append("rev", BsonDocument("\$sum", safeDoubleExpr("\$producttotal")))
                            ),
                            BsonDocument(
                                "\$group",
                                BsonDocument("_id", BsonString("\$_id.seller"))
                                    .append("receiptCount", BsonDocument("\$sum", BsonInt32(1)))
                                    .append("rev", BsonDocument("\$sum", BsonString("\$rev")))
                            ),
                            BsonDocument("\$sort", BsonDocument("rev", BsonInt32(-1))),
                            BsonDocument("\$limit", BsonInt32(25)),
                        )
                    )
                ).append(
                    "byDate",
                    BsonArray(
                        listOf(
                            BsonDocument(
                                "\$group",
                                BsonDocument("_id", BsonDocument("d", dateExpr).append("sid", sidExpr))
                                    .append("rev", BsonDocument("\$sum", safeDoubleExpr("\$producttotal")))
                            ),
                            BsonDocument(
                                "\$group",
                                BsonDocument("_id", BsonString("\$_id.d"))
                                    .append("receiptCount", BsonDocument("\$sum", BsonInt32(1)))
                                    .append("rev", BsonDocument("\$sum", BsonString("\$rev")))
                            ),
                        )
                    )
                )
            )

            val salesPipeline = mutableListOf<BsonDocument>()
            if (salesMatch.isNotEmpty()) salesPipeline.add(BsonDocument("\$match", salesMatch))
            salesPipeline.add(facetStage)
            val facetResult = wire.aggregate("sales", salesPipeline).firstOrNull() ?: BsonDocument()

            // Previous-period comparison (for percentage delta badge)
            var prevRev: Double? = null
            var prevReceipts: Int? = null
            if (prevDateList != null && prevDateList.isNotEmpty()) {
                val prevAgg = wire.aggregate(
                    "sales",
                    listOf(
                        BsonDocument("\$match", buildSalesMatch(prevDateList)),
                        BsonDocument(
                            "\$group",
                            BsonDocument("_id", sidExpr)
                                .append("rev", BsonDocument("\$sum", safeDoubleExpr("\$producttotal")))
                        ),
                        BsonDocument(
                            "\$group",
                            BsonDocument("_id", org.bson.BsonNull.VALUE)
                                .append("revenue", BsonDocument("\$sum", BsonString("\$rev")))
                                .append("receiptCount", BsonDocument("\$sum", BsonInt32(1)))
                        ),
                    )
                ).firstOrNull()
                prevRev = roundCurrency(prevAgg?.doubleOr("revenue", 0.0) ?: 0.0)
                prevReceipts = prevAgg?.intOr("receiptCount", 0) ?: 0
            }

            // Distinct sellers list from users collection (Super Admin only; others see sellers present in scoped sales)
            val staffEmails = if (scope == null || scope.isSuperAdmin) {
                runCatching {
                    wire.findAll(
                        collection = "users",
                        projection = BsonDocument("email", BsonInt32(1)),
                        limit = 100,
                    ).mapNotNull { it.str("email").takeIf { e -> e.isNotBlank() } }
                }.getOrDefault(emptyList())
            } else {
                emptyList()
            }

            val expPipeline = mutableListOf<BsonDocument>()
            val expMatch = BsonDocument()
            if (dateList != null) {
                if (dateList.size == 1) {
                    expMatch.append("expenseDate", BsonString(dateList.first()))
                } else {
                    expMatch.append("expenseDate", BsonDocument("\$in", BsonArray(dateList.map { BsonString(it) })))
                }
            }
            val cleanPayFilter = paymentFilter.trim().lowercase(Locale.US)
            if (cleanPayFilter.isNotEmpty() && cleanPayFilter != "all" && cleanPayFilter != "credit") {
                expMatch.append(
                    "paymentMethod",
                    BsonRegularExpression("^${DirectMongoRepository.escapeRegex(cleanPayFilter)}$", "i")
                )
            }
            if (expMatch.isNotEmpty()) {
                expPipeline.add(BsonDocument("\$match", expMatch))
            }
            expPipeline.add(
                BsonDocument(
                    "\$group",
                    BsonDocument("_id", org.bson.BsonNull.VALUE)
                        .append("total", BsonDocument("\$sum", safeDoubleExpr("\$amount")))
                )
            )
            val expAgg = wire.aggregate("expenses", expPipeline)

            val creditAgg = wire.aggregate(
                "credits",
                listOf(
                    BsonDocument(
                        "\$match",
                        BsonDocument("status", BsonDocument("\$in", BsonArray(listOf(BsonString("pending"), BsonString("partial")))))
                    ),
                    BsonDocument(
                        "\$group",
                        BsonDocument("_id", org.bson.BsonNull.VALUE)
                            .append("owed", BsonDocument("\$sum", safeDoubleExpr("\$amountRemaining")))
                    ),
                )
            )

            val totalsDoc = facetResult["totals"]?.takeIf { it.isArray }?.asArray()
                ?.firstOrNull()?.takeIf { it.isDocument }?.asDocument()
            val cleanRev = roundCurrency(totalsDoc?.doubleOr("revenue", 0.0) ?: 0.0)
            val totalDiscount = roundCurrency(totalsDoc?.doubleOr("discount", 0.0) ?: 0.0)
            val receiptCount = totalsDoc?.intOr("receiptCount", 0) ?: 0

            val payBreakdown = mutableMapOf<String, Double>()
            facetResult["byPayment"]?.takeIf { it.isArray }?.asArray()?.forEach { v ->
                if (v.isDocument) {
                    val d = v.asDocument()
                    val key = d.str("_id").ifBlank { "cash" }
                    payBreakdown[key] = roundCurrency(d.doubleOr("total", 0.0))
                }
            }

            val topProducts = mutableListOf<TopProductStat>()
            facetResult["topProducts"]?.takeIf { it.isArray }?.asArray()?.forEach { v ->
                if (v.isDocument) {
                    val d = v.asDocument()
                    topProducts.add(
                        TopProductStat(
                            name = d.str("_id").ifBlank { "Unknown" },
                            quantity = roundCurrency(d.doubleOr("qty", 0.0)),
                            revenue = roundCurrency(d.doubleOr("rev", 0.0)),
                            saleType = d.str("saleType").ifBlank { "Cartons" },
                        )
                    )
                }
            }

            val topCustomers = mutableListOf<CustomerStat>()
            facetResult["topCustomers"]?.takeIf { it.isArray }?.asArray()?.forEach { v ->
                if (v.isDocument) {
                    val d = v.asDocument()
                    val name = d.str("_id").trim()
                    if (name.isNotBlank()) {
                        topCustomers.add(
                            CustomerStat(
                                customerName = name,
                                receiptCount = d.intOr("receiptCount", 0),
                                revenue = roundCurrency(d.doubleOr("rev", 0.0)),
                            )
                        )
                    }
                }
            }

            val sellers = mutableListOf<SellerStat>()
            facetResult["sellers"]?.takeIf { it.isArray }?.asArray()?.forEach { v ->
                if (v.isDocument) {
                    val d = v.asDocument()
                    sellers.add(
                        SellerStat(
                            seller = d.str("_id").ifBlank { "Unknown" },
                            receiptCount = d.intOr("receiptCount", 0),
                            revenue = roundCurrency(d.doubleOr("rev", 0.0)),
                        )
                    )
                }
            }

            // Build chronologically sorted Sales Trend buckets (daily for <= 45 days, monthly for wider periods)
            val rawDatePoints = mutableListOf<Triple<Long, String, Pair<Double, Int>>>()
            facetResult["byDate"]?.takeIf { it.isArray }?.asArray()?.forEach { v ->
                if (v.isDocument) {
                    val d = v.asDocument()
                    val dmy = d.str("_id").trim()
                    val ts = parseDateDMYToMillis(dmy) ?: 0L
                    if (ts > 0L) {
                        rawDatePoints.add(Triple(ts, dmy, roundCurrency(d.doubleOr("rev", 0.0)) to d.intOr("receiptCount", 0)))
                    }
                }
            }
            rawDatePoints.sortBy { it.first }
            val trendPoints: List<TrendPointStat> = if (rawDatePoints.size > 31) {
                val monthly = linkedMapOf<String, Pair<Double, Int>>()
                for ((_, dmy, pair) in rawDatePoints) {
                    val p = dmy.split("-")
                    val key = if (p.size == 3) "${p[1]}/${p[2].takeLast(2)}" else dmy
                    val prev = monthly[key] ?: (0.0 to 0)
                    monthly[key] = roundCurrency(prev.first + pair.first) to (prev.second + pair.second)
                }
                monthly.entries.toList().takeLast(14).map { (k, pair) -> TrendPointStat(k, pair.first, pair.second) }
            } else {
                rawDatePoints.map { (_, dmy, pair) ->
                    val p = dmy.split("-")
                    val shortLbl = if (p.size >= 2) "${p[0]}/${p[1]}" else dmy
                    TrendPointStat(shortLbl, pair.first, pair.second)
                }
            }

            val allSellerNames = (staffEmails + sellers.map { it.seller }).distinct().sorted()

            val cleanExp = roundCurrency(expAgg.firstOrNull()?.doubleOr("total", 0.0) ?: 0.0)
            val creditOwed = roundCurrency(creditAgg.firstOrNull()?.doubleOr("owed", 0.0) ?: 0.0)
            val avgOrder = if (receiptCount > 0) roundCurrency(cleanRev / receiptCount) else 0.0

            val periodLabel = when (period) {
                "today" -> "Today ($today)"
                "yesterday" -> "Yesterday ($yesterday)"
                "7d" -> "Last 7 Days"
                "30d" -> "Last 30 Days"
                "90d" -> "Last 90 Days"
                "month" -> "This Month"
                "last_month" -> "Last Month"
                "year" -> "This Year"
                "custom" -> "${customStartDMY.ifBlank { today }} to ${customEndDMY.ifBlank { today }}"
                else -> "All Time"
            }

            ApiResult.Success(
                AnalyticsSummary(
                    scopeLabel = scope?.label ?: "",
                    periodLabel = periodLabel,
                    revenue = cleanRev,
                    expenses = cleanExp,
                    netProfit = roundCurrency(cleanRev - cleanExp),
                    totalDiscount = totalDiscount,
                    creditOwed = creditOwed,
                    receiptCount = receiptCount,
                    avgOrderValue = avgOrder,
                    previousRevenue = prevRev,
                    previousReceiptCount = prevReceipts,
                    paymentBreakdown = payBreakdown,
                    trend = trendPoints,
                    topProducts = topProducts,
                    topCustomers = topCustomers,
                    sellerLeaderboard = sellers,
                    availableSellers = allSellerNames,
                )
            )
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not compute analytics: ${e.message ?: "offline"}")
        }
    }

    // ---- Users & Permissions CRUD ----

    suspend fun fetchUsers(): ApiResult<List<StaffUser>> = withContext(Dispatchers.IO) {
        try {
            val docs = wire.findAll(
                collection = "users",
                projection = BsonDocument("password", BsonInt32(0)),
                sort = BsonDocument("_id", BsonInt32(-1)),
            )
            val list = docs.map { d ->
                val perms = mutableMapOf<String, Boolean>()
                val pDoc = d["permissions"]?.takeIf { it.isDocument }?.asDocument()
                if (pDoc != null) {
                    for ((k, v) in pDoc) {
                        if (v.isBoolean) perms[k] = v.asBoolean().value
                    }
                }
                StaffUser(
                    id = d.objectIdHex("_id"),
                    email = d.str("email"),
                    firstname = d.str("firstname"),
                    lastname = d.str("lastname"),
                    phonenumber = d.str("phonenumber"),
                    role = d.str("role").ifBlank { "worker" },
                    permissions = perms,
                    allowedDeviceIds = d.strList("allowedDeviceIds"),
                    catalogRestrictions = DirectMongoRepository.parseBsonCatalogRestrictions(
                        d["catalogRestrictions"]?.takeIf { it.isDocument }?.asDocument()
                    ),
                )
            }
            ApiResult.Success(list)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not load users: ${e.message ?: "offline"}")
        }
    }

    suspend fun createUser(
        email: String,
        password: String,
        firstname: String,
        lastname: String,
        phonenumber: String,
        role: String,
        permissions: Map<String, Boolean>,
    ): ApiResult<String> = withContext(Dispatchers.IO) {
        val cleanEmail = email.trim().lowercase(Locale.US)
        if (cleanEmail.isBlank() || !Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$").matches(cleanEmail)) {
            return@withContext ApiResult.HttpError(400, "Enter a valid email address")
        }
        if (password.length < 4 || password.isBlank()) {
            return@withContext ApiResult.HttpError(400, "Password must be at least 4 non-space characters")
        }
        val normRole = when (role.trim().lowercase(Locale.US)) {
            "sadmin", "super admin" -> "sadmin"
            "admin" -> "admin"
            else -> "worker"
        }
        try {
            val dupEmail = wire.findOne(
                "users",
                BsonDocument("email", BsonRegularExpression("^${DirectMongoRepository.escapeRegex(cleanEmail)}$", "i")),
                BsonDocument("_id", BsonInt32(1)),
            )
            if (dupEmail != null) {
                return@withContext ApiResult.HttpError(409, "A user with this email already exists")
            }
            val hashed = DirectMongoRepository.hashPassword(password)
            val permsDoc = BsonDocument()
            permissions.forEach { (k, v) -> permsDoc.append(k, BsonBoolean(v)) }
            val oid = ObjectId()
            val doc = BsonDocument("_id", BsonObjectId(oid))
                .append("email", BsonString(cleanEmail))
                .append("password", BsonString(hashed))
                .append("firstname", BsonString(normalizeName(firstname)))
                .append("lastname", BsonString(normalizeName(lastname)))
                .append("phonenumber", BsonString(phonenumber.trim()))
                .append("role", BsonString(normRole))
                .append("permissions", permsDoc)
                .append("regtime", BsonDateTime(System.currentTimeMillis()))

            val resp = wire.runCommand(
                BsonDocument("insert", BsonString("users"))
                    .append("documents", BsonArray(listOf(doc)))
            )
            checkWriteError(resp, "A user with this email already exists")?.let { return@withContext it }
            ApiResult.Success(oid.toHexString())
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not create user: ${e.message ?: "offline"}")
        }
    }

    private fun countSuperAdmins(): Int {
        return wire.countDocuments(
            "users",
            BsonDocument("role", BsonRegularExpression("^\\s*(sadmin|super\\s+admin)\\s*$", "i"))
        )
    }

    suspend fun updateUser(
        id: String,
        firstname: String,
        lastname: String,
        phonenumber: String,
        role: String,
        newPassword: String = "",
    ): ApiResult<Boolean> = withContext(Dispatchers.IO) {
        if (!ObjectId.isValid(id)) return@withContext ApiResult.HttpError(400, "Invalid user ID")
        val normRole = when (role.trim().lowercase(Locale.US)) {
            "sadmin", "super admin" -> "sadmin"
            "admin" -> "admin"
            else -> "worker"
        }
        try {
            val targetDoc = wire.findOne(
                "users",
                BsonDocument("_id", BsonObjectId(ObjectId(id))),
                BsonDocument("role", BsonInt32(1)),
            ) ?: return@withContext ApiResult.HttpError(404, "User not found")
            val targetRole = targetDoc.str("role").trim().lowercase(Locale.US)
            val targetIsSadmin = targetRole == "sadmin" || targetRole == "super admin"
            if (targetIsSadmin && normRole != "sadmin" && countSuperAdmins() <= 1) {
                return@withContext ApiResult.HttpError(400, "Cannot demote the last remaining Super Admin account")
            }

            val setDoc = BsonDocument("firstname", BsonString(normalizeName(firstname)))
                .append("lastname", BsonString(normalizeName(lastname)))
                .append("phonenumber", BsonString(phonenumber.trim()))
                .append("role", BsonString(normRole))
            if (newPassword.isNotEmpty()) {
                if (newPassword.length < 4 || newPassword.isBlank()) {
                    return@withContext ApiResult.HttpError(400, "New password must be at least 4 non-space characters")
                }
                setDoc.append("password", BsonString(DirectMongoRepository.hashPassword(newPassword)))
            }
            wire.runCommand(
                BsonDocument("update", BsonString("users"))
                    .append(
                        "updates",
                        BsonArray(
                            listOf(
                                BsonDocument("q", BsonDocument("_id", BsonObjectId(ObjectId(id))))
                                    .append("u", BsonDocument("\$set", setDoc))
                            )
                        )
                    )
            )
            ApiResult.Success(true)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not update user: ${e.message ?: "offline"}")
        }
    }

    /**
     * Super Admin bulk or single-user password reset: hashes each new password with bcrypt
     * and persists only the hash. Returns `(userId, email, bcryptHash)` for updated accounts
     * so local offline SQLite caches can also be refreshed cleanly.
     */
    suspend fun resetUserPasswords(
        items: List<Pair<String, String>>,
    ): ApiResult<List<Triple<String, String, String>>> = withContext(Dispatchers.IO) {
        if (items.isEmpty()) {
            return@withContext ApiResult.HttpError(400, "Select at least one user to reset")
        }
        val deduped = LinkedHashMap<String, String>()
        for ((rawId, newPassword) in items) {
            val cleanId = rawId.trim()
            if (!ObjectId.isValid(cleanId)) {
                return@withContext ApiResult.HttpError(400, "Invalid user ID")
            }
            if (newPassword.length < 6 || newPassword.isBlank() || newPassword == "••••••••") {
                return@withContext ApiResult.HttpError(
                    400,
                    "Every new password must be at least 6 non-space characters"
                )
            }
            deduped[cleanId] = newPassword
            if (deduped.size >= 200) break
        }
        try {
            val objectIds = deduped.keys.map { BsonObjectId(ObjectId(it)) }
            val existingDocs = wire.findAll(
                collection = "users",
                filter = BsonDocument("_id", BsonDocument("\$in", BsonArray(objectIds))),
                projection = BsonDocument("_id", BsonInt32(1)).append("email", BsonInt32(1)),
                limit = 200,
            )
            val emailById = existingDocs.associate { it.objectIdHex("_id") to it.str("email").trim().lowercase(Locale.US) }
            val updated = mutableListOf<Triple<String, String, String>>()
            for ((uid, rawPassword) in deduped) {
                val email = emailById[uid] ?: continue
                val hashed = withContext(Dispatchers.Default) {
                    DirectMongoRepository.hashPassword(rawPassword)
                }
                wire.runCommand(
                    BsonDocument("update", BsonString("users"))
                        .append(
                            "updates",
                            BsonArray(
                                listOf(
                                    BsonDocument("q", BsonDocument("_id", BsonObjectId(ObjectId(uid))))
                                        .append("u", BsonDocument("\$set", BsonDocument("password", BsonString(hashed))))
                                )
                            )
                        )
                )
                updated.add(Triple(uid, email, hashed))
            }
            if (updated.isEmpty()) {
                return@withContext ApiResult.HttpError(404, "No matching users found to update")
            }
            ApiResult.Success(updated)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not reset passwords: ${e.message ?: "offline"}")
        }
    }

    suspend fun updateUserPermissions(
        id: String,
        permissions: Map<String, Boolean>,
        allowedDeviceIds: List<String>? = null,
        catalogRestrictions: CatalogRestrictions? = null,
    ): ApiResult<Boolean> =
        withContext(Dispatchers.IO) {
            if (!ObjectId.isValid(id)) return@withContext ApiResult.HttpError(400, "Invalid user ID")
            try {
                // Dot-notation $set preserves any future permission keys added by newer clients
                val setDoc = BsonDocument()
                permissions.forEach { (k, v) ->
                    val cleanKey = k.trim()
                    if (cleanKey.isNotEmpty() && !cleanKey.contains('.') && !cleanKey.startsWith("\$")) {
                        setDoc.append("permissions.$cleanKey", BsonBoolean(v))
                    }
                }
                if (allowedDeviceIds != null) {
                    val cleanIds = allowedDeviceIds.map { it.trim() }.filter { it.isNotEmpty() }.distinct()
                    setDoc.append("allowedDeviceIds", BsonArray(cleanIds.map { BsonString(it) }))
                }
                if (catalogRestrictions != null) {
                    setDoc.append(
                        "catalogRestrictions",
                        DirectMongoRepository.toBsonCatalogRestrictions(catalogRestrictions)
                    )
                }
                if (setDoc.isEmpty()) return@withContext ApiResult.Success(true)
                wire.runCommand(
                    BsonDocument("update", BsonString("users"))
                        .append(
                            "updates",
                            BsonArray(
                                listOf(
                                    BsonDocument("q", BsonDocument("_id", BsonObjectId(ObjectId(id))))
                                        .append("u", BsonDocument("\$set", setDoc))
                                )
                            )
                        )
                )
                ApiResult.Success(true)
            } catch (e: Exception) {
                ApiResult.NetworkError("Could not update permissions: ${e.message ?: "offline"}")
            }
        }

    suspend fun deleteUser(id: String): ApiResult<Boolean> = withContext(Dispatchers.IO) {
        if (!ObjectId.isValid(id)) return@withContext ApiResult.HttpError(400, "Invalid user ID")
        try {
            val targetDoc = wire.findOne(
                "users",
                BsonDocument("_id", BsonObjectId(ObjectId(id))),
                BsonDocument("role", BsonInt32(1)),
            ) ?: return@withContext ApiResult.HttpError(404, "User not found")
            val targetRole = targetDoc.str("role").trim().lowercase(Locale.US)
            if ((targetRole == "sadmin" || targetRole == "super admin") && countSuperAdmins() <= 1) {
                return@withContext ApiResult.HttpError(400, "Cannot delete the last remaining Super Admin account")
            }
            wire.runCommand(
                BsonDocument("delete", BsonString("users"))
                    .append(
                        "deletes",
                        BsonArray(
                            listOf(
                                BsonDocument("q", BsonDocument("_id", BsonObjectId(ObjectId(id))))
                                    .append("limit", BsonInt32(1))
                            )
                        )
                    )
            )
            ApiResult.Success(true)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not delete user: ${e.message ?: "offline"}")
        }
    }

    /**
     * Updates the signed-in user's profile and optionally rotates their password.
     * Returns the new bcrypt hash (when password changed) or null so callers can sync SQLite offline cache.
     */
    suspend fun updateOwnProfile(
        userId: String,
        firstname: String,
        lastname: String,
        phonenumber: String,
        currentPassword: String,
        newPassword: String,
    ): ApiResult<String?> = withContext(Dispatchers.IO) {
        if (!ObjectId.isValid(userId)) return@withContext ApiResult.HttpError(400, "Invalid user ID")
        try {
            val oid = ObjectId(userId)
            val setDoc = BsonDocument("firstname", BsonString(normalizeName(firstname)))
                .append("lastname", BsonString(normalizeName(lastname)))
                .append("phonenumber", BsonString(phonenumber.trim()))

            var newBcryptHash: String? = null
            if (newPassword.isNotEmpty()) {
                if (newPassword.length < 4 || newPassword.isBlank()) {
                    return@withContext ApiResult.HttpError(400, "New password must be at least 4 non-space characters")
                }
                if (currentPassword.isEmpty()) {
                    return@withContext ApiResult.HttpError(400, "Enter your current password to set a new password")
                }
                val doc = wire.findOne("users", BsonDocument("_id", BsonObjectId(oid)))
                    ?: return@withContext ApiResult.HttpError(404, "User account not found")
                val stored = doc.str("password")
                val (valid, _) = DirectMongoRepository.verifyPassword(currentPassword, stored)
                if (!valid) {
                    return@withContext ApiResult.HttpError(401, "Current password is incorrect")
                }
                val hashed = DirectMongoRepository.hashPassword(newPassword)
                newBcryptHash = hashed
                setDoc.append("password", BsonString(hashed))
            }

            wire.runCommand(
                BsonDocument("update", BsonString("users"))
                    .append(
                        "updates",
                        BsonArray(
                            listOf(
                                BsonDocument("q", BsonDocument("_id", BsonObjectId(oid)))
                                    .append("u", BsonDocument("\$set", setDoc))
                            )
                        )
                    )
            )
            ApiResult.Success(newBcryptHash)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not update profile: ${e.message ?: "offline"}")
        }
    }

    // ---- Store, Receipt & Alert Settings Update (Super Admin Only) ----

    suspend fun updateStoreSettings(settings: StoreSettings): ApiResult<Boolean> = withContext(Dispatchers.IO) {
        try {
            val existing = wire.findOne("settings", BsonDocument("singletonKey", BsonString("global")))
                ?: wire.findOne("settings", BsonDocument())
            val filter = existing?.get("_id")?.let { BsonDocument("_id", it) }
                ?: BsonDocument("singletonKey", BsonString("global"))

            val setDoc = BsonDocument("singletonKey", BsonString("global"))
                .append("storeName", BsonString(settings.storeName.trim().ifBlank { "GPOWER CRM" }))
                .append("timezone", BsonString(settings.timezone.trim().ifBlank { DEFAULT_STORE_TIMEZONE }))
                .append("storeAddress", BsonString(settings.storeAddress.trim()))
                .append("receiptFooter", BsonString(settings.receiptFooter.trim()))
                .append("receiptDisclaimer", BsonString(settings.receiptDisclaimer.trim()))
                .append("lowStockThreshold", BsonInt32(settings.lowStockThreshold.coerceAtLeast(1)))
                .append("inventoryAlertsEnabled", BsonBoolean(settings.inventoryAlertsEnabled))
                .append("saleAlertsEnabled", BsonBoolean(settings.saleAlertsEnabled))
                .append("alertEmail", BsonString(settings.alertEmail.trim()))
                .append("alertTelegram", BsonString(settings.alertTelegram.trim()))
                .append("paperWidth", BsonInt32(if (settings.paperWidth == 80) 80 else 58))
                .append("headerTextSize", BsonInt32(settings.headerTextSize.coerceIn(0, 3)))
                .append("storeNameSize", BsonInt32(settings.storeNameSize.coerceIn(0, 3)))
                .append("addressSize", BsonInt32(settings.addressSize.coerceIn(0, 3)))
                .append("itemsSize", BsonInt32(settings.itemsSize.coerceIn(0, 3)))
                .append("priceSize", BsonInt32(settings.priceSize.coerceIn(0, 3)))
                .append("totalSize", BsonInt32(settings.totalSize.coerceIn(0, 3)))
                .append("footerSize", BsonInt32(settings.footerSize.coerceIn(0, 3)))
                .append("showDateTime", BsonBoolean(settings.showDateTime))
                .append("showSeller", BsonBoolean(settings.showSeller))
                .append("showCustomer", BsonBoolean(settings.showCustomer))
                .append("showDiscount", BsonBoolean(settings.showDiscount))
                .append("showPaymentMethod", BsonBoolean(settings.showPaymentMethod))
                .append("autoCut", BsonBoolean(settings.autoCut))
                .append("updatedAt", BsonDateTime(System.currentTimeMillis()))

            wire.runCommand(
                BsonDocument("update", BsonString("settings"))
                    .append(
                        "updates",
                        BsonArray(
                            listOf(
                                BsonDocument("q", filter)
                                    .append("u", BsonDocument("\$set", setDoc))
                                    .append("upsert", BsonBoolean.TRUE)
                            )
                        )
                    )
            )
            ApiResult.Success(true)
        } catch (e: Exception) {
            ApiResult.NetworkError("Could not save store settings: ${e.message ?: "offline"}")
        }
    }

    // ---- Internal BSON Helpers ----

    private fun checkWriteError(resp: BsonDocument, dupMessage: String): ApiResult.HttpError? {
        val errs = resp["writeErrors"]?.takeIf { it.isArray }?.asArray() ?: return null
        if (errs.isEmpty()) return null
        val first = errs[0].asDocument()
        val code = first.getNumber("code", BsonInt32(-1)).intValue()
        val msg = first.getString("errmsg", BsonString("Database write error")).value
        return if (code == 11000) ApiResult.HttpError(409, dupMessage) else ApiResult.HttpError(400, msg)
    }

    private fun BsonDocument.toSaleHistoryRow(): SaleHistoryRow = SaleHistoryRow(
        id = objectIdHex("_id"),
        saleNo = intOr("sale_no", 0),
        sharedId = str("sharedid"),
        productName = str("productname"),
        productPrice = doubleOr("productprice", 0.0),
        productQuantity = doubleOr("productquantity", 0.0),
        productTotal = doubleOr("producttotal", 0.0),
        paymentMethod = str("paymentmethod").ifBlank { "cash" },
        saleType = str("saletype").ifBlank { "Cartons" },
        seller = str("seller"),
        saleDate = str("saledate"),
        saleTime = str("saletime"),
        customerName = str("customerName"),
        discount = doubleOr("discount", 0.0),
        deviceId = str("deviceId"),
        deviceName = str("deviceName"),
        deviceType = str("deviceType"),
    )

    private fun BsonDocument.strList(key: String): List<String> {
        val arr = this[key]?.takeIf { it.isArray }?.asArray() ?: return emptyList()
        val out = mutableListOf<String>()
        for (v in arr) {
            if (v.isString) {
                val s = v.asString().value.trim()
                if (s.isNotEmpty()) out.add(s)
            }
        }
        return out.distinct()
    }

    private fun BsonDocument.str(key: String): String {
        val v = this[key] ?: return ""
        return when {
            v.isString -> v.asString().value
            v.isObjectId -> v.asObjectId().value.toHexString()
            v.isInt32 -> v.asInt32().value.toString()
            v.isInt64 -> v.asInt64().value.toString()
            v.isDouble -> v.asDouble().value.toString()
            else -> ""
        }
    }

    private fun BsonDocument.objectIdHex(key: String): String {
        val v = this[key] ?: return ""
        return when {
            v.isObjectId -> v.asObjectId().value.toHexString()
            v.isString -> v.asString().value
            else -> ""
        }
    }

    private fun BsonDocument.doubleOr(key: String, default: Double): Double {
        val v = this[key] ?: return default
        return when {
            v.isNumber -> v.asNumber().doubleValue()
            v.isString -> v.asString().value.trim().toDoubleOrNull() ?: default
            else -> default
        }
    }

    private fun BsonDocument.intOr(key: String, default: Int): Int {
        val v = this[key] ?: return default
        return when {
            v.isNumber -> v.asNumber().intValue()
            v.isString -> v.asString().value.trim().toIntOrNull() ?: default
            else -> default
        }
    }

    private fun BsonDocument.boolOr(key: String, default: Boolean): Boolean {
        val v = this[key] ?: return default
        return if (v.isBoolean) v.asBoolean().value else default
    }
}
