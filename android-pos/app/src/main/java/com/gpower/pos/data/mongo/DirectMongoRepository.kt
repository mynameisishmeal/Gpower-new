package com.gpower.pos.data.mongo

import at.favre.lib.crypto.bcrypt.BCrypt
import com.gpower.pos.data.model.CatalogItem
import com.gpower.pos.data.model.CatalogRestrictions
import com.gpower.pos.data.model.Customer
import com.gpower.pos.data.model.DEFAULT_STORE_TIMEZONE
import com.gpower.pos.data.model.getActiveStoreTimeZone
import com.gpower.pos.data.model.PaymentEntry
import com.gpower.pos.data.model.SaleHistoryRow
import com.gpower.pos.data.model.ServerEndpoint
import com.gpower.pos.data.model.StoreSettings
import com.gpower.pos.data.model.UserSession
import com.gpower.pos.data.model.formatNaira
import com.gpower.pos.data.model.normalizeName
import com.gpower.pos.data.model.roundCurrency
import com.gpower.pos.data.network.ApiResult
import com.gpower.pos.data.network.SaleCreateResponse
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
import org.bson.BsonValue
import org.bson.types.ObjectId
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.security.MessageDigest
import java.security.SecureRandom
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.roundToLong

data class DirectLoginOutcome(
    val session: UserSession,
    val passwordHash: String,
)

/**
 * Direct MongoDB Atlas repository for standalone Android POS operation.
 *
 * Reads and writes the EXACT same `mfvpos` collections and enforces the EXACT same
 * atomic conditional-update + compensating-rollback invariants as the Next.js backend
 * (no replica-set multi-doc transactions, exact `_id` stock matching, atomic `counters.sale_no`,
 * atomic `idempotencykeys`, proportional kobo split allocation, and bcrypt password verification).
 */
class DirectMongoRepository(
    val wire: DirectMongoWireClient,
) {
    private val secureRandom = SecureRandom()

    fun isConfigured(): Boolean = wire.isConfigured()

    suspend fun ping(): Pair<Boolean, Long> = withContext(Dispatchers.IO) {
        if (!wire.isConfigured()) return@withContext false to 0L
        val started = System.currentTimeMillis()
        try {
            wire.runCommand(BsonDocument("ping", BsonInt32(1)))
            true to (System.currentTimeMillis() - started)
        } catch (_: Exception) {
            false to (System.currentTimeMillis() - started)
        }
    }

    // ---- Authentication ----

    suspend fun login(email: String, password: String): ApiResult<DirectLoginOutcome> = withContext(Dispatchers.IO) {
        if (!wire.isConfigured()) {
            return@withContext ApiResult.NetworkError("Direct MongoDB is not configured")
        }
        val cleanEmail = email.trim().lowercase(Locale.US)
        if (cleanEmail.isBlank() || password.isEmpty()) {
            return@withContext ApiResult.HttpError(400, "Email and password are required")
        }

        try {
            val regex = BsonRegularExpression("^${escapeRegex(cleanEmail)}$", "i")
            val userDoc = wire.findOne("users", BsonDocument("email", regex))
                ?: return@withContext ApiResult.HttpError(401, "Invalid email or password")

            val storedPass = userDoc.str("password")
            if (storedPass.isBlank()) {
                return@withContext ApiResult.HttpError(401, "Invalid email or password")
            }

            val (valid, needsRehash) = verifyPassword(password, storedPass)
            if (!valid) {
                return@withContext ApiResult.HttpError(401, "Invalid email or password")
            }

            var effectiveHash = storedPass
            val userIdVal = userDoc["_id"]
            if (needsRehash && userIdVal != null) {
                runCatching {
                    val hashed = hashPassword(password)
                    wire.runCommand(
                        BsonDocument("update", BsonString("users"))
                            .append(
                                "updates",
                                BsonArray(
                                    listOf(
                                        BsonDocument("q", BsonDocument("_id", userIdVal))
                                            .append(
                                                "u",
                                                BsonDocument(
                                                    "\$set",
                                                    BsonDocument("password", BsonString(hashed))
                                                        .append("email", BsonString(cleanEmail))
                                                )
                                            )
                                    )
                                )
                            )
                    )
                    effectiveHash = hashed
                }
            } else if (userIdVal != null && userDoc.str("email") != cleanEmail) {
                runCatching {
                    wire.runCommand(
                        BsonDocument("update", BsonString("users"))
                            .append(
                                "updates",
                                BsonArray(
                                    listOf(
                                        BsonDocument("q", BsonDocument("_id", userIdVal))
                                            .append("u", BsonDocument("\$set", BsonDocument("email", BsonString(cleanEmail))))
                                    )
                                )
                            )
                    )
                }
            }

            val perms = mutableMapOf<String, Boolean>()
            val permsDoc = userDoc["permissions"]?.takeIf { it.isDocument }?.asDocument()
            if (permsDoc != null) {
                for ((k, v) in permsDoc) {
                    if (v.isBoolean) perms[k] = v.asBoolean().value
                }
            }

            val rawRole = userDoc.str("role").trim().lowercase(Locale.US)
            val normalizedRole = if (rawRole == "super admin") "sadmin" else rawRole.ifBlank { "worker" }
            val allowedDevices = userDoc.strList("allowedDeviceIds")
            val userRestrictions = parseBsonCatalogRestrictions(
                userDoc["catalogRestrictions"]?.takeIf { it.isDocument }?.asDocument()
            )

            val session = UserSession(
                id = userDoc.objectIdHex("_id"),
                email = cleanEmail,
                role = normalizedRole,
                firstname = userDoc.str("firstname"),
                lastname = userDoc.str("lastname"),
                phonenumber = userDoc.str("phonenumber"),
                token = DIRECT_SESSION_TOKEN,
                permissions = perms,
                allowedDeviceIds = allowedDevices,
                catalogRestrictions = userRestrictions,
            )
            ApiResult.Success(DirectLoginOutcome(session = session, passwordHash = effectiveHash))
        } catch (e: IOException) {
            ApiResult.NetworkError("Direct DB unreachable: ${e.message ?: "offline"}")
        } catch (e: Exception) {
            ApiResult.NetworkError("Direct DB login error: ${e.message ?: "unknown"}")
        }
    }

    /** Refreshes the signed-in user's latest role, permissions, and allowedDeviceIds from MongoDB. */
    suspend fun refreshUserSession(userId: String, currentToken: String): ApiResult<UserSession> =
        withContext(Dispatchers.IO) {
            if (!wire.isConfigured()) {
                return@withContext ApiResult.NetworkError("Direct MongoDB is not configured")
            }
            if (!ObjectId.isValid(userId)) {
                return@withContext ApiResult.HttpError(400, "Invalid user ID")
            }
            try {
                val doc = wire.findOne(
                    collection = "users",
                    filter = BsonDocument("_id", BsonObjectId(ObjectId(userId))),
                    projection = BsonDocument("password", BsonInt32(0)),
                ) ?: return@withContext ApiResult.HttpError(401, "Account not found")

                val perms = mutableMapOf<String, Boolean>()
                val permsDoc = doc["permissions"]?.takeIf { it.isDocument }?.asDocument()
                if (permsDoc != null) {
                    for ((k, v) in permsDoc) {
                        if (v.isBoolean) perms[k] = v.asBoolean().value
                    }
                }
                val rawRole = doc.str("role").trim().lowercase(Locale.US)
                val normalizedRole = if (rawRole == "super admin") "sadmin" else rawRole.ifBlank { "worker" }
                val userRestrictions = parseBsonCatalogRestrictions(
                    doc["catalogRestrictions"]?.takeIf { it.isDocument }?.asDocument()
                )
                ApiResult.Success(
                    UserSession(
                        id = doc.objectIdHex("_id"),
                        email = doc.str("email").trim().lowercase(Locale.US),
                        role = normalizedRole,
                        firstname = doc.str("firstname"),
                        lastname = doc.str("lastname"),
                        phonenumber = doc.str("phonenumber"),
                        token = currentToken,
                        permissions = perms,
                        allowedDeviceIds = doc.strList("allowedDeviceIds"),
                        catalogRestrictions = userRestrictions,
                    )
                )
            } catch (e: Exception) {
                ApiResult.NetworkError("Could not refresh user session: ${e.message ?: "offline"}")
            }
        }

    /**
     * Registers or touches this Android terminal in the shared `devices` collection.
     * Uses `$setOnInsert` for `name` so any Super Admin rename is preserved and returned.
     */
    suspend fun registerAndResolveDevice(
        deviceId: String,
        fallbackName: String,
        sellerEmail: String = "",
    ): Pair<String, CatalogRestrictions?> = withContext(Dispatchers.IO) {
        val cleanId = deviceId.trim()
        val cleanFallback = fallbackName.trim().replace(Regex("\\s+"), " ").take(60).ifBlank { "Android POS" }
        if (!wire.isConfigured() || cleanId.isBlank()) return@withContext (cleanFallback to null)
        runCatching {
            val nowMs = System.currentTimeMillis()
            val setDoc = BsonDocument("type", BsonString("android"))
                .append("lastSeenAt", BsonDateTime(nowMs))
            val cleanSeller = sellerEmail.trim().lowercase(Locale.US)
            if (cleanSeller.isNotEmpty()) {
                setDoc.append("lastSellerEmail", BsonString(cleanSeller))
            }
            val resp = wire.runCommand(
                BsonDocument("findAndModify", BsonString("devices"))
                    .append("query", BsonDocument("deviceId", BsonString(cleanId)))
                    .append(
                        "update",
                        BsonDocument("\$set", setDoc)
                            .append(
                                "\$setOnInsert",
                                BsonDocument("deviceId", BsonString(cleanId))
                                    .append("name", BsonString(cleanFallback))
                                    .append("firstSeenAt", BsonDateTime(nowMs))
                            )
                    )
                    .append("upsert", BsonBoolean.TRUE)
                    .append("new", BsonBoolean.TRUE)
            )
            val doc = resp["value"]?.takeIf { it.isDocument }?.asDocument()
            val resolvedName = doc?.str("name")?.trim()?.ifBlank { cleanFallback } ?: cleanFallback
            val devRestrictions = parseBsonCatalogRestrictions(
                doc?.get("catalogRestrictions")?.takeIf { it.isDocument }?.asDocument()
            )
            resolvedName to devRestrictions
        }.getOrDefault(cleanFallback to null)
    }

    /**
     * Fetches bcrypt password hashes for all Super Admin accounts so a Super Admin can walk up
     * and approve offline selling on any cashier's Z108 even if they never signed in on it before.
     * Legacy plaintext accounts are hashed locally with bcrypt before ever touching SQLite.
     */
    suspend fun fetchSuperAdminCredentials(): ApiResult<List<DirectLoginOutcome>> = withContext(Dispatchers.IO) {
        if (!wire.isConfigured()) {
            return@withContext ApiResult.NetworkError("Direct MongoDB is not configured")
        }
        try {
            val roleFilter = BsonDocument(
                "role",
                BsonRegularExpression("^\\s*(sadmin|super\\s+admin)\\s*$", "i")
            )
            val docs = wire.findAll("users", roleFilter)
            val out = mutableListOf<DirectLoginOutcome>()
            for (doc in docs) {
                val email = doc.str("email").trim().lowercase(Locale.US)
                val storedPass = doc.str("password")
                if (email.isBlank() || storedPass.isBlank()) continue

                val safeBcryptHash = if (isBcryptHash(storedPass)) {
                    storedPass
                } else {
                    hashPassword(storedPass)
                }

                val perms = mutableMapOf<String, Boolean>()
                val permsDoc = doc["permissions"]?.takeIf { it.isDocument }?.asDocument()
                if (permsDoc != null) {
                    for ((k, v) in permsDoc) {
                        if (v.isBoolean) perms[k] = v.asBoolean().value
                    }
                }

                out.add(
                    DirectLoginOutcome(
                        session = UserSession(
                            id = doc.objectIdHex("_id"),
                            email = email,
                            role = "sadmin",
                            firstname = doc.str("firstname"),
                            lastname = doc.str("lastname"),
                            token = DIRECT_SESSION_TOKEN,
                            permissions = perms,
                        ),
                        passwordHash = safeBcryptHash,
                    )
                )
            }
            ApiResult.Success(out)
        } catch (e: Exception) {
            ApiResult.NetworkError("Direct DB super admin sync error: ${e.message ?: "offline"}")
        }
    }

    // ---- Settings & Failover Server Registry ----

    suspend fun fetchSettings(): ApiResult<StoreSettings> = withContext(Dispatchers.IO) {
        if (!wire.isConfigured()) {
            return@withContext ApiResult.NetworkError("Direct MongoDB is not configured")
        }
        try {
            val doc = wire.findOne("settings", BsonDocument("singletonKey", BsonString("global")))
                ?: wire.findOne("settings", BsonDocument())
                ?: BsonDocument()

            val endpoints = mutableListOf<ServerEndpoint>()
            val epArr = doc["serverEndpoints"]?.takeIf { it.isArray }?.asArray()
            if (epArr != null) {
                epArr.forEachIndexed { idx, v ->
                    if (v.isDocument) {
                        val o = v.asDocument()
                        val url = o.str("url").trim().trimEnd('/')
                        if (url.isNotBlank()) {
                            endpoints.add(
                                ServerEndpoint(
                                    id = o.str("id").ifBlank { "srv-${idx + 1}" },
                                    name = o.str("name").ifBlank { "Server ${idx + 1}" },
                                    url = url,
                                    type = o.str("type").ifBlank { "custom" },
                                    priority = o.intOr("priority", idx + 1),
                                    enabled = o.boolOr("enabled", true),
                                )
                            )
                        }
                    }
                }
            }

            val settings = StoreSettings(
                storeName = doc.str("storeName").ifBlank { "GPOWER CRM" },
                timezone = doc.str("timezone").trim().ifBlank { DEFAULT_STORE_TIMEZONE },
                storeAddress = doc.str("storeAddress"),
                receiptFooter = doc.str("receiptFooter").ifBlank { "Thank you for your patronage!" },
                receiptDisclaimer = doc.str("receiptDisclaimer"),
                lowStockThreshold = doc.intOr("lowStockThreshold", 10),
                inventoryAlertsEnabled = doc.boolOr("inventoryAlertsEnabled", false),
                saleAlertsEnabled = doc.boolOr("saleAlertsEnabled", false),
                alertEmail = doc.str("alertEmail"),
                alertTelegram = doc.str("alertTelegram"),
                paperWidth = doc.intOr("paperWidth", 58),
                headerTextSize = doc.intOr("headerTextSize", 1),
                storeNameSize = doc.intOr("storeNameSize", 3),
                addressSize = doc.intOr("addressSize", 0),
                itemsSize = doc.intOr("itemsSize", 0),
                priceSize = doc.intOr("priceSize", 0),
                totalSize = doc.intOr("totalSize", 2),
                footerSize = doc.intOr("footerSize", 0),
                showDateTime = doc.boolOr("showDateTime", true),
                showSeller = doc.boolOr("showSeller", true),
                showCustomer = doc.boolOr("showCustomer", true),
                showDiscount = doc.boolOr("showDiscount", true),
                showPaymentMethod = doc.boolOr("showPaymentMethod", true),
                autoCut = doc.boolOr("autoCut", true),
                serverEndpoints = endpoints,
            )
            ApiResult.Success(settings)
        } catch (e: Exception) {
            ApiResult.NetworkError("Direct DB settings error: ${e.message ?: "offline"}")
        }
    }

    suspend fun pushServerEndpoints(endpoints: List<ServerEndpoint>): ApiResult<Boolean> = withContext(Dispatchers.IO) {
        if (!wire.isConfigured()) {
            return@withContext ApiResult.NetworkError("Direct MongoDB is not configured")
        }
        try {
            val arr = BsonArray()
            endpoints.sortedBy { it.priority }.forEachIndexed { idx, ep ->
                arr.add(
                    BsonDocument()
                        .append("id", BsonString(ep.id))
                        .append("name", BsonString(ep.name))
                        .append("url", BsonString(ep.url.trim().trimEnd('/')))
                        .append("type", BsonString(ep.type))
                        .append("priority", BsonInt32(idx + 1))
                        .append("enabled", BsonBoolean(ep.enabled))
                )
            }
            val existing = wire.findOne("settings", BsonDocument("singletonKey", BsonString("global")))
                ?: wire.findOne("settings", BsonDocument())
            val filter = existing?.get("_id")?.let { BsonDocument("_id", it) }
                ?: BsonDocument("singletonKey", BsonString("global"))

            wire.runCommand(
                BsonDocument("update", BsonString("settings"))
                    .append(
                        "updates",
                        BsonArray(
                            listOf(
                                BsonDocument("q", filter)
                                    .append(
                                        "u",
                                        BsonDocument(
                                            "\$set",
                                            BsonDocument("singletonKey", BsonString("global"))
                                                .append("serverEndpoints", arr)
                                                .append("updatedAt", BsonDateTime(System.currentTimeMillis()))
                                        )
                                    )
                                    .append("upsert", BsonBoolean.TRUE)
                            )
                        )
                    )
            )
            ApiResult.Success(true)
        } catch (e: Exception) {
            ApiResult.NetworkError("Direct DB push servers error: ${e.message ?: "offline"}")
        }
    }

    // ---- Catalog & Customers ----

    suspend fun syncCatalog(): ApiResult<List<CatalogItem>> = withContext(Dispatchers.IO) {
        if (!wire.isConfigured()) {
            return@withContext ApiResult.NetworkError("Direct MongoDB is not configured")
        }
        try {
            val stocks = wire.findAll("stocks")
            val products = wire.findAll("products")
            val combined = mutableListOf<CatalogItem>()

            for (doc in stocks) {
                val name = doc.str("stockname").trim()
                if (name.isBlank()) continue
                combined.add(
                    CatalogItem(
                        id = doc.objectIdHex("_id"),
                        type = "Cartons",
                        name = name,
                        category = normalizeName(doc.str("category")),
                        barcode = doc.str("barcode"),
                        price = doc.doubleOr("stockprice", 0.0),
                        availableQuantity = doc.doubleOr("stockquantity", 0.0),
                        weight = doc.doubleOr("stockweight", 0.0),
                    )
                )
            }

            for (doc in products) {
                val name = doc.str("productname").trim()
                if (name.isBlank()) continue
                combined.add(
                    CatalogItem(
                        id = doc.objectIdHex("_id"),
                        type = "Kilos",
                        name = name,
                        category = normalizeName(doc.str("category")),
                        barcode = doc.str("barcode"),
                        price = doc.doubleOr("productprice", 0.0),
                        availableQuantity = null,
                        weight = doc.doubleOr("productweight", 0.0),
                    )
                )
            }

            ApiResult.Success(combined)
        } catch (e: Exception) {
            ApiResult.NetworkError("Direct DB catalog error: ${e.message ?: "offline"}")
        }
    }

    suspend fun syncCustomers(): ApiResult<List<Customer>> = withContext(Dispatchers.IO) {
        if (!wire.isConfigured()) {
            return@withContext ApiResult.NetworkError("Direct MongoDB is not configured")
        }
        try {
            val docs = wire.findAll("customers")
            val list = docs.mapNotNull { doc ->
                val name = doc.str("name").trim()
                if (name.isBlank()) return@mapNotNull null
                Customer(
                    id = doc.objectIdHex("_id"),
                    name = name,
                    phone = doc.str("phone"),
                    email = doc.str("email"),
                    address = doc.str("address"),
                    totalPurchases = doc.doubleOr("totalPurchases", 0.0),
                )
            }
            ApiResult.Success(list)
        } catch (e: Exception) {
            ApiResult.NetworkError("Direct DB customers error: ${e.message ?: "offline"}")
        }
    }

    // ---- Barcode Lookup & Generation ----

    suspend fun lookupBarcode(code: String): ApiResult<CatalogItem> = withContext(Dispatchers.IO) {
        if (!wire.isConfigured()) {
            return@withContext ApiResult.NetworkError("Direct MongoDB is not configured")
        }
        val clean = code.trim()
        if (clean.isBlank()) return@withContext ApiResult.HttpError(400, "Barcode is required")
        try {
            val stockDoc = wire.findOne("stocks", BsonDocument("barcode", BsonString(clean)))
            if (stockDoc != null) {
                return@withContext ApiResult.Success(
                    CatalogItem(
                        id = stockDoc.objectIdHex("_id"),
                        type = "Cartons",
                        name = stockDoc.str("stockname").trim(),
                        category = normalizeName(stockDoc.str("category")),
                        barcode = stockDoc.str("barcode"),
                        price = stockDoc.doubleOr("stockprice", 0.0),
                        availableQuantity = stockDoc.doubleOr("stockquantity", 0.0),
                        weight = stockDoc.doubleOr("stockweight", 0.0),
                    )
                )
            }
            val prodDoc = wire.findOne("products", BsonDocument("barcode", BsonString(clean)))
            if (prodDoc != null) {
                return@withContext ApiResult.Success(
                    CatalogItem(
                        id = prodDoc.objectIdHex("_id"),
                        type = "Kilos",
                        name = prodDoc.str("productname").trim(),
                        category = normalizeName(prodDoc.str("category")),
                        barcode = prodDoc.str("barcode"),
                        price = prodDoc.doubleOr("productprice", 0.0),
                        availableQuantity = null,
                        weight = prodDoc.doubleOr("productweight", 0.0),
                    )
                )
            }
            ApiResult.HttpError(404, "No stock or product found for barcode \"$clean\"")
        } catch (e: Exception) {
            ApiResult.NetworkError("Direct DB barcode lookup error: ${e.message ?: "offline"}")
        }
    }

    suspend fun assignBarcodeForItem(
        itemId: String,
        itemType: String,
        preferredCode: String? = null,
    ): ApiResult<String> = withContext(Dispatchers.IO) {
        if (!wire.isConfigured()) {
            return@withContext ApiResult.NetworkError("Direct MongoDB is not configured")
        }
        if (!ObjectId.isValid(itemId)) {
            return@withContext ApiResult.HttpError(400, "Invalid itemId")
        }
        val collection = if (itemType == "Cartons") "stocks" else "products"
        try {
            var candidate = ""
            if (!preferredCode.isNullOrBlank()) {
                val code = preferredCode.trim()
                val inStock = wire.findOne("stocks", BsonDocument("barcode", BsonString(code)))
                val inProd = wire.findOne("products", BsonDocument("barcode", BsonString(code)))
                val ownedBySelf = (itemType == "Cartons" && inStock?.objectIdHex("_id") == itemId) ||
                    (itemType == "Kilos" && inProd?.objectIdHex("_id") == itemId)
                if ((inStock == null && inProd == null) || ownedBySelf) {
                    candidate = code
                } else {
                    return@withContext ApiResult.HttpError(409, "Barcode \"$code\" is already in use")
                }
            } else {
                candidate = allocateNextSerialBarcode()
            }
            if (candidate.isBlank()) {
                return@withContext ApiResult.HttpError(500, "Could not generate unique barcode; please retry")
            }

            val resp = wire.runCommand(
                BsonDocument("update", BsonString(collection))
                    .append(
                        "updates",
                        BsonArray(
                            listOf(
                                BsonDocument("q", BsonDocument("_id", BsonObjectId(ObjectId(itemId))))
                                    .append("u", BsonDocument("\$set", BsonDocument("barcode", BsonString(candidate))))
                            )
                        )
                    )
            )
            val matched = resp.getNumber("n", BsonInt32(0)).intValue()
            if (matched <= 0) {
                return@withContext ApiResult.HttpError(404, "Item not found in database")
            }
            ApiResult.Success(candidate)
        } catch (e: MongoCommandException) {
            ApiResult.HttpError(409, e.message)
        } catch (e: Exception) {
            ApiResult.NetworkError("Direct DB barcode update error: ${e.message ?: "offline"}")
        }
    }

    // ---- Sales Creation (100% Parity With app/api/sales/create/route.ts) ----

    private data class NormalizedItem(
        val name: String,
        val price: Double,
        val quantity: Double,
        val total: Double,
        val saletype: String,
    )

    private data class CartonRequirement(
        val stockObjectId: ObjectId,
        val displayName: String,
        val totalNeeded: Double,
    )

    suspend fun createSale(
        payloadJson: String,
        clientRequestId: String,
        sellerEmail: String,
        deviceId: String = "",
        deviceName: String = "",
        deviceType: String = "android",
        restrictions: CatalogRestrictions = CatalogRestrictions.EMPTY,
    ): ApiResult<SaleCreateResponse> = withContext(Dispatchers.IO) {
        if (!wire.isConfigured()) {
            return@withContext ApiResult.NetworkError("Direct MongoDB is not configured")
        }

        val decrementedStocks = mutableListOf<Pair<ObjectId, Double>>()
        var createdSharedId: String? = null
        var salesInserted = false
        var customerInc: Pair<ObjectId, Double>? = null
        var claimedLockId: String? = null
        var lockCompleted = false

        fun releaseIdempotencyClaim() {
            val id = claimedLockId
            if (id != null && !lockCompleted) {
                claimedLockId = null
                runCatching {
                    wire.runCommand(
                        BsonDocument("delete", BsonString("idempotencykeys"))
                            .append(
                                "deletes",
                                BsonArray(
                                    listOf(
                                        BsonDocument(
                                            "q",
                                            BsonDocument("_id", BsonString(id))
                                                .append("status", BsonString("in_progress"))
                                        ).append("limit", BsonInt32(1))
                                    )
                                )
                            )
                    )
                }
            }
        }

        fun rollbackStocks() {
            while (decrementedStocks.isNotEmpty()) {
                val (oid, qty) = decrementedStocks.removeAt(decrementedStocks.lastIndex)
                runCatching {
                    val pipeline = BsonArray(
                        listOf(
                            BsonDocument(
                                "\$set",
                                BsonDocument(
                                    "stockquantity",
                                    BsonDocument(
                                        "\$round",
                                        BsonArray(
                                            listOf(
                                                BsonDocument(
                                                    "\$add",
                                                    BsonArray(
                                                        listOf(
                                                            BsonDocument("\$ifNull", BsonArray(listOf(BsonString("\$stockquantity"), BsonDouble(0.0)))),
                                                            BsonDouble(qty),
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
                    wire.runCommand(
                        BsonDocument("update", BsonString("stocks"))
                            .append(
                                "updates",
                                BsonArray(
                                    listOf(
                                        BsonDocument("q", BsonDocument("_id", BsonObjectId(oid)))
                                            .append("u", pipeline)
                                    )
                                )
                            )
                    )
                }
            }
        }

        fun buildReplayFromExistingSales(reqId: String): SaleCreateResponse? {
            val existingSales = wire.findAll(
                collection = "sales",
                filter = BsonDocument("clientRequestId", BsonString(reqId)),
                sort = BsonDocument("_id", BsonInt32(1)),
                limit = 100,
            )
            if (existingSales.isEmpty()) return null
            val first = existingSales.first()
            val firstMethod = first.str("paymentmethod")
            val itemRows = existingSales.filter { it.str("paymentmethod") == firstMethod }
            val replaySub = roundCurrency(itemRows.sumOf { roundCurrency(it.doubleOr("productprice", 0.0) * it.doubleOr("productquantity", 0.0)) })
            val replayDisc = roundCurrency(existingSales.maxOfOrNull { it.doubleOr("discount", 0.0) } ?: 0.0)
            val replayTotal = roundCurrency(existingSales.sumOf { it.doubleOr("producttotal", 0.0) })
            return SaleCreateResponse(
                sharedId = first.str("sharedid"),
                saleNo = first.intOr("sale_no", 0),
                subtotal = replaySub,
                discount = replayDisc,
                total = replayTotal,
                dateTime = first.str("datentime"),
                replayed = true,
            )
        }

        try {
            val body = runCatching { JSONObject(payloadJson) }.getOrNull()
                ?: return@withContext ApiResult.HttpError(400, "Invalid sale JSON payload")

            val rawItems = body.optJSONArray("data")
            if (rawItems == null || rawItems.length() == 0) {
                return@withContext ApiResult.HttpError(400, "No sale data provided")
            }

            val normalizedSeller = sellerEmail.trim().lowercase(Locale.US).ifBlank { "cashier" }
            val trimmedCustomer = normalizeName(body.optString("customerName", ""))
            val safeReqId = clientRequestId.trim().takeIf {
                it.length in 8..128 && Regex("^[a-zA-Z0-9._:-]+$").matches(it)
            } ?: ""

            // 0. Check completed idempotency replay BEFORE stock validation so retries after buying
            // the last carton return 200 replay instead of failing with 400 Insufficient stock.
            if (safeReqId.isNotEmpty()) {
                val lockId = "sale:$safeReqId"
                val existing = wire.findOne("idempotencykeys", BsonDocument("_id", BsonString(lockId)))
                if (existing != null && existing.str("status") == "completed") {
                    val rDoc = existing["response"]?.takeIf { it.isDocument }?.asDocument() ?: BsonDocument()
                    return@withContext ApiResult.Success(
                        SaleCreateResponse(
                            sharedId = rDoc.str("sharedId"),
                            saleNo = rDoc.intOr("saleNo", 0),
                            subtotal = rDoc.doubleOr("subtotal", 0.0),
                            discount = rDoc.doubleOr("discount", 0.0),
                            total = rDoc.doubleOr("total", 0.0),
                            dateTime = rDoc.str("datentime"),
                            replayed = true,
                        )
                    )
                }
                val fromSales = buildReplayFromExistingSales(safeReqId)
                if (fromSales != null) {
                    val savedResp = BsonDocument()
                        .append("sharedId", BsonString(fromSales.sharedId))
                        .append("saleNo", BsonInt32(fromSales.saleNo))
                        .append("subtotal", BsonDouble(fromSales.subtotal))
                        .append("discount", BsonDouble(fromSales.discount))
                        .append("total", BsonDouble(fromSales.total))
                        .append("datentime", BsonString(fromSales.dateTime))
                    runCatching {
                        wire.runCommand(
                            BsonDocument("update", BsonString("idempotencykeys"))
                                .append(
                                    "updates",
                                    BsonArray(
                                        listOf(
                                            BsonDocument("q", BsonDocument("_id", BsonString(lockId)))
                                                .append(
                                                    "u",
                                                    BsonDocument(
                                                        "\$set",
                                                        BsonDocument("status", BsonString("completed"))
                                                            .append("seller", BsonString(normalizedSeller))
                                                            .append("response", savedResp)
                                                    )
                                                )
                                                .append("upsert", BsonBoolean.TRUE)
                                        )
                                    )
                                )
                        )
                    }
                    return@withContext ApiResult.Success(fromSales)
                }
            }

            // 1. Validate items against authoritative DB records (exact _id -> raw name -> whitespace-tolerant)
            val normalizedItems = mutableListOf<NormalizedItem>()
            val requiredCartons = linkedMapOf<String, CartonRequirement>()

            for (i in 0 until rawItems.length()) {
                val itemObj = rawItems.optJSONObject(i)
                    ?: return@withContext ApiResult.HttpError(400, "Invalid sale item")

                val rawName = itemObj.optString("Column0", "")
                val trimmedName = rawName.trim()
                val rawItemId = itemObj.optString("itemId", "").trim()
                val qty = roundCurrency(itemObj.optDouble("Column2", Double.NaN))
                if (qty.isNaN() || qty <= 0.0) {
                    return@withContext ApiResult.HttpError(400, "Invalid quantity for \"${trimmedName.ifBlank { rawItemId }}\"")
                }

                val saleType = itemObj.optString("saletype", "Cartons").ifBlank { "Cartons" }
                if (saleType != "Cartons" && saleType != "Kilos") {
                    return@withContext ApiResult.HttpError(400, "Invalid sale type \"$saleType\"")
                }

                if (saleType == "Cartons") {
                    var stockDoc: BsonDocument? = if (ObjectId.isValid(rawItemId)) {
                        wire.findOne("stocks", BsonDocument("_id", BsonObjectId(ObjectId(rawItemId))))
                    } else null
                    if (stockDoc == null && rawName.isNotEmpty()) {
                        stockDoc = wire.findOne("stocks", BsonDocument("stockname", BsonString(rawName)))
                    }
                    if (stockDoc == null && trimmedName.isNotEmpty()) {
                        stockDoc = wire.findOne(
                            "stocks",
                            BsonDocument("stockname", BsonRegularExpression("^\\s*${escapeRegex(trimmedName)}\\s*$"))
                        )
                    }
                    if (stockDoc == null) {
                        return@withContext ApiResult.HttpError(400, "Product ${trimmedName.ifBlank { rawItemId }} not found in stock")
                    }

                    val oid = stockDoc["_id"]!!.asObjectId().value
                    val stockKey = oid.toHexString()
                    val displayName = stockDoc.str("stockname").trim().ifBlank { trimmedName }
                    if (restrictions.isHidden("Cartons", stockKey, stockDoc.str("category"))) {
                        return@withContext ApiResult.HttpError(
                            403,
                            "\"$displayName\" is hidden and cannot be sold on this device or account"
                        )
                    }
                    val available = stockDoc.doubleOr("stockquantity", 0.0)
                    val prevNeeded = requiredCartons[stockKey]?.totalNeeded ?: 0.0
                    val totalNeeded = roundCurrency(prevNeeded + qty)
                    if (totalNeeded > available + 1e-6) {
                        return@withContext ApiResult.HttpError(
                            400,
                            "Insufficient stock for $displayName. Available: $available cartons"
                        )
                    }
                    requiredCartons[stockKey] = CartonRequirement(oid, displayName, totalNeeded)

                    val unitPrice = stockDoc.doubleOr("stockprice", 0.0)
                    normalizedItems.add(
                        NormalizedItem(
                            name = displayName,
                            price = unitPrice,
                            quantity = qty,
                            total = roundCurrency(unitPrice * qty),
                            saletype = "Cartons",
                        )
                    )
                } else {
                    var prodDoc: BsonDocument? = if (ObjectId.isValid(rawItemId)) {
                        wire.findOne("products", BsonDocument("_id", BsonObjectId(ObjectId(rawItemId))))
                    } else null
                    if (prodDoc == null && rawName.isNotEmpty()) {
                        prodDoc = wire.findOne("products", BsonDocument("productname", BsonString(rawName)))
                    }
                    if (prodDoc == null && trimmedName.isNotEmpty()) {
                        prodDoc = wire.findOne(
                            "products",
                            BsonDocument("productname", BsonRegularExpression("^\\s*${escapeRegex(trimmedName)}\\s*$"))
                        )
                    }
                    if (prodDoc == null) {
                        return@withContext ApiResult.HttpError(400, "Product ${trimmedName.ifBlank { rawItemId }} not found in products")
                    }

                    val displayName = prodDoc.str("productname").trim().ifBlank { trimmedName }
                    val prodKey = prodDoc.objectIdHex("_id")
                    if (restrictions.isHidden("Kilos", prodKey, prodDoc.str("category"))) {
                        return@withContext ApiResult.HttpError(
                            403,
                            "\"$displayName\" is hidden and cannot be sold on this device or account"
                        )
                    }
                    val unitPrice = prodDoc.doubleOr("productprice", 0.0)
                    normalizedItems.add(
                        NormalizedItem(
                            name = displayName,
                            price = unitPrice,
                            quantity = qty,
                            total = roundCurrency(unitPrice * qty),
                            saletype = "Kilos",
                        )
                    )
                }
            }

            // 2. Validate discount & finalTotal
            val subtotal = roundCurrency(normalizedItems.sumOf { it.total })
            val discountAmount = roundCurrency(body.optDouble("discount", 0.0))
            if (discountAmount.isNaN() || discountAmount < 0.0) {
                return@withContext ApiResult.HttpError(400, "Discount must be a valid non-negative number")
            }
            if (discountAmount > subtotal + 0.001) {
                return@withContext ApiResult.HttpError(400, "Discount cannot exceed subtotal")
            }
            val finalTotal = roundCurrency((subtotal - discountAmount).coerceAtLeast(0.0))

            // 3. Validate & consolidate payments
            val payArr = body.optJSONArray("paymentDetails")
            val payments: List<PaymentEntry> = if (payArr == null) {
                listOf(PaymentEntry("cash", finalTotal))
            } else if (payArr.length() == 0) {
                if (finalTotal == 0.0) listOf(PaymentEntry("cash", 0.0))
                else return@withContext ApiResult.HttpError(400, "At least one payment method is required")
            } else {
                val merged = linkedMapOf<String, Double>()
                for (i in 0 until payArr.length()) {
                    val p = payArr.optJSONObject(i)
                        ?: return@withContext ApiResult.HttpError(400, "Invalid payment entry")
                    val method = p.optString("method", "").trim().lowercase(Locale.US)
                    val amt = roundCurrency(p.optDouble("amount", Double.NaN))
                    if (method !in VALID_PAYMENT_METHODS) {
                        return@withContext ApiResult.HttpError(400, "Invalid payment method \"$method\"")
                    }
                    if (amt.isNaN() || amt < 0.0 || (finalTotal > 0.0 && amt <= 0.0)) {
                        return@withContext ApiResult.HttpError(400, "Invalid payment amount for $method")
                    }
                    merged[method] = roundCurrency((merged[method] ?: 0.0) + amt)
                }
                merged.entries.map { PaymentEntry(it.key, it.value) }
            }

            val paymentSum = roundCurrency(payments.sumOf { it.amount })
            if (abs(paymentSum - finalTotal) > 0.01) {
                return@withContext ApiResult.HttpError(
                    400,
                    "Payment total (${formatNaira(paymentSum)}) must equal sale total (${formatNaira(finalTotal)})"
                )
            }

            val totalCreditAmount = roundCurrency(payments.filter { it.method == "credit" }.sumOf { it.amount })
            if (totalCreditAmount > 0.0 && trimmedCustomer.isBlank()) {
                return@withContext ApiResult.HttpError(400, "Customer name is required for credit sales")
            }

            // 4. Atomic idempotency claim (prevents duplicate sales on offline queue replay)
            val nowMs = System.currentTimeMillis()
            if (safeReqId.isNotEmpty()) {
                val lockId = "sale:$safeReqId"
                val insertResp = wire.runCommand(
                    BsonDocument("insert", BsonString("idempotencykeys"))
                        .append(
                            "documents",
                            BsonArray(
                                listOf(
                                    BsonDocument("_id", BsonString(lockId))
                                        .append("status", BsonString("in_progress"))
                                        .append("seller", BsonString(normalizedSeller))
                                        .append("createdAt", BsonDateTime(nowMs))
                                )
                            )
                        )
                )
                val writeErrors = insertResp["writeErrors"]?.takeIf { it.isArray }?.asArray()
                if (writeErrors != null && writeErrors.isNotEmpty()) {
                    val errCode = writeErrors[0].asDocument().getNumber("code", BsonInt32(-1)).intValue()
                    if (errCode == 11000) {
                        val existing = wire.findOne("idempotencykeys", BsonDocument("_id", BsonString(lockId)))
                        if (existing != null && existing.str("status") == "completed") {
                            val rDoc = existing["response"]?.takeIf { it.isDocument }?.asDocument() ?: BsonDocument()
                            return@withContext ApiResult.Success(
                                SaleCreateResponse(
                                    sharedId = rDoc.str("sharedId"),
                                    saleNo = rDoc.intOr("saleNo", 0),
                                    subtotal = rDoc.doubleOr("subtotal", subtotal),
                                    discount = rDoc.doubleOr("discount", discountAmount),
                                    total = rDoc.doubleOr("total", finalTotal),
                                    dateTime = rDoc.str("datentime"),
                                    replayed = true,
                                )
                            )
                        }
                        // Reclaim stale in_progress locks older than 2 minutes (after verifying no sales exist)
                        val staleCutoffMs = nowMs - 120_000L
                        val lockCreatedMs = existing?.get("createdAt")?.takeIf { it.isDateTime }?.asDateTime()?.value
                        if (existing != null && existing.str("status") == "in_progress" && lockCreatedMs != null && lockCreatedMs < staleCutoffMs) {
                            val fromSales = buildReplayFromExistingSales(safeReqId)
                            if (fromSales != null) {
                                return@withContext ApiResult.Success(fromSales)
                            }
                            val reclaim = wire.runCommand(
                                BsonDocument("findAndModify", BsonString("idempotencykeys"))
                                    .append(
                                        "query",
                                        BsonDocument("_id", BsonString(lockId))
                                            .append("status", BsonString("in_progress"))
                                            .append("createdAt", BsonDocument("\$lt", BsonDateTime(staleCutoffMs)))
                                    )
                                    .append(
                                        "update",
                                        BsonDocument(
                                            "\$set",
                                            BsonDocument("createdAt", BsonDateTime(nowMs))
                                                .append("seller", BsonString(normalizedSeller))
                                        )
                                    )
                                    .append("new", BsonBoolean.TRUE)
                            )
                            if (reclaim["value"]?.isDocument == true) {
                                claimedLockId = lockId
                            }
                        }
                        if (claimedLockId == null) {
                            return@withContext ApiResult.HttpError(
                                409,
                                "This sale request is already being processed. Please wait and check receipts."
                            )
                        }
                    } else {
                        throw IOException("Idempotency claim failed (code $errCode)")
                    }
                } else {
                    claimedLockId = lockId
                }
            }

            // 5. Atomic conditional carton stock deduction with $gte guard & 4-decimal rounding
            for (req in requiredCartons.values) {
                val minRequired = max(0.0, req.totalNeeded - 1e-6)
                val deductPipeline = BsonArray(
                    listOf(
                        BsonDocument(
                            "\$set",
                            BsonDocument(
                                "stockquantity",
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
                                                            BsonArray(listOf(BsonString("\$stockquantity"), BsonDouble(req.totalNeeded)))
                                                        ),
                                                        BsonInt32(4),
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
                val famResp = wire.runCommand(
                    BsonDocument("findAndModify", BsonString("stocks"))
                        .append(
                            "query",
                            BsonDocument("_id", BsonObjectId(req.stockObjectId))
                                .append("stockquantity", BsonDocument("\$gte", BsonDouble(minRequired)))
                        )
                        .append("update", deductPipeline)
                        .append("new", BsonBoolean.TRUE)
                )
                val updatedVal = famResp["value"]
                if (updatedVal == null || updatedVal.isNull || !updatedVal.isDocument) {
                    rollbackStocks()
                    releaseIdempotencyClaim()
                    return@withContext ApiResult.HttpError(
                        409,
                        "Insufficient stock for ${req.displayName} (concurrent update)"
                    )
                }
                decrementedStocks.add(req.stockObjectId to req.totalNeeded)
            }

            // 6. Atomic sale_no counter & timestamps (exact D-M-YYYY & 12h formats)
            val sharedId = generateSharedId()
            createdSharedId = sharedId
            val nextSaleNo = getNextSaleNo()
            val nowDate = Date(nowMs)
            val saledate = formatDateDMY(nowDate)
            val saletime = formatTime12h(nowDate)
            val datentime = SimpleDateFormat("EEEE, MMMM d, yyyy 'at' h:mm:ss a", Locale.US).apply {
                timeZone = getActiveStoreTimeZone()
            }.format(nowDate)

            // 7. Upsert customer atomically with case-insensitive collation (retry once on E11000 race)
            var customerIdStr: String? = null
            if (trimmedCustomer.isNotBlank()) {
                val upsertCustCmd = BsonDocument("findAndModify", BsonString("customers"))
                    .append("query", BsonDocument("name", BsonString(trimmedCustomer)))
                    .append(
                        "update",
                        BsonDocument("\$inc", BsonDocument("totalPurchases", BsonDouble(finalTotal)))
                            .append("\$set", BsonDocument("lastPurchaseDate", BsonDateTime(nowMs)))
                            .append(
                                "\$setOnInsert",
                                BsonDocument("name", BsonString(trimmedCustomer))
                                    .append("createdAt", BsonDateTime(nowMs))
                            )
                    )
                    .append("upsert", BsonBoolean.TRUE)
                    .append("new", BsonBoolean.TRUE)
                    .append(
                        "collation",
                        BsonDocument("locale", BsonString("en")).append("strength", BsonInt32(2))
                    )
                val custResp = try {
                    wire.runCommand(upsertCustCmd)
                } catch (e: MongoCommandException) {
                    if (e.code == 11000) wire.runCommand(upsertCustCmd) else throw e
                }
                val custDoc = custResp["value"]?.takeIf { it.isDocument }?.asDocument()
                val custOid = custDoc?.get("_id")?.takeIf { it.isObjectId }?.asObjectId()?.value
                if (custOid != null) {
                    customerIdStr = custOid.toHexString()
                    if (finalTotal > 0.0) {
                        customerInc = custOid to finalTotal
                    }
                }
            }

            // 8. Resolve authoritative device tag & build Sales documents with exact kobo split
            val cleanDeviceId = deviceId.trim()
            val cleanDeviceType = deviceType.trim().ifBlank { "android" }
            val resolvedDeviceName = if (cleanDeviceId.isNotEmpty()) {
                val fallback = deviceName.trim().ifBlank { "Android POS" }
                runCatching {
                    val devDoc = wire.findOne(
                        collection = "devices",
                        filter = BsonDocument("deviceId", BsonString(cleanDeviceId)),
                        projection = BsonDocument("name", BsonInt32(1)),
                    )
                    devDoc?.str("name")?.trim()?.ifBlank { fallback } ?: fallback
                }.getOrDefault(fallback)
            } else ""

            val itemTotals = normalizedItems.map { it.total }
            val salesDocs = BsonArray()

            payments.forEachIndexed { pIdx, payment ->
                val shares = allocatePaymentShares(itemTotals, payment.amount)
                normalizedItems.forEachIndexed { iIdx, item ->
                    val doc = BsonDocument()
                        .append("productname", BsonString(item.name))
                        .append("productprice", BsonDouble(item.price))
                        .append("productquantity", BsonDouble(item.quantity))
                        .append("producttotal", BsonDouble(shares[iIdx]))
                        .append("paymentmethod", BsonString(payment.method))
                        .append("seller", BsonString(sellerEmail.trim().lowercase(Locale.US).ifBlank { "cashier" }))
                        .append("sharedid", BsonString(sharedId))
                        .append("saledate", BsonString(saledate))
                        .append("saletime", BsonString(saletime))
                        .append("saletype", BsonString(item.saletype))
                        .append("datentime", BsonString(datentime))
                        .append("regtime", BsonDateTime(nowMs))
                        .append("sale_no", BsonInt32(nextSaleNo))
                        .append("discount", BsonDouble(if (pIdx == 0 && iIdx == 0) discountAmount else 0.0))
                        .append("subtotal", BsonDouble(if (pIdx == 0 && iIdx == 0) subtotal else item.total))
                        .append("weightDeducted", BsonBoolean.FALSE)
                    if (cleanDeviceId.isNotEmpty()) {
                        doc.append("deviceId", BsonString(cleanDeviceId))
                        doc.append("deviceName", BsonString(resolvedDeviceName))
                        doc.append("deviceType", BsonString(cleanDeviceType))
                    }
                    if (trimmedCustomer.isNotBlank()) {
                        doc.append("customerName", BsonString(trimmedCustomer))
                    }
                    if (!customerIdStr.isNullOrBlank()) {
                        doc.append("customerId", BsonString(customerIdStr))
                    }
                    if (safeReqId.isNotEmpty()) {
                        doc.append("clientRequestId", BsonString(safeReqId))
                    }
                    salesDocs.add(doc)
                }
            }

            // 9. Persist sales & optional credit
            val insertSalesResp = wire.runCommand(
                BsonDocument("insert", BsonString("sales")).append("documents", salesDocs)
            )
            val saleWriteErrors = insertSalesResp["writeErrors"]?.takeIf { it.isArray }?.asArray()
            if (saleWriteErrors != null && saleWriteErrors.isNotEmpty()) {
                throw IOException("Failed to insert sales documents: ${saleWriteErrors[0]}")
            }
            salesInserted = true

            if (totalCreditAmount > 0.0) {
                val creditDoc = BsonDocument()
                    .append("customerId", BsonString(customerIdStr ?: ""))
                    .append("customerName", BsonString(trimmedCustomer))
                    .append("saleId", BsonString(sharedId))
                    .append("amount", BsonDouble(totalCreditAmount))
                    .append("amountPaid", BsonDouble(0.0))
                    .append("amountRemaining", BsonDouble(totalCreditAmount))
                    .append("status", BsonString("pending"))
                    .append("saleDate", BsonString(saledate))
                    .append("payments", BsonArray())
                    .append("createdAt", BsonDateTime(nowMs))
                    .append("updatedAt", BsonDateTime(nowMs))
                val creditResp = wire.runCommand(
                    BsonDocument("insert", BsonString("credits"))
                        .append("documents", BsonArray(listOf(creditDoc)))
                )
                val creditWriteErrors = creditResp["writeErrors"]?.takeIf { it.isArray }?.asArray()
                if (creditWriteErrors != null && creditWriteErrors.isNotEmpty()) {
                    throw IOException("Failed to insert credit record: ${creditWriteErrors[0]}")
                }
            }

            // 10. Complete idempotency lock
            val lockId = claimedLockId
            if (lockId != null) {
                lockCompleted = true
                val savedResponse = BsonDocument()
                    .append("sharedId", BsonString(sharedId))
                    .append("saleNo", BsonInt32(nextSaleNo))
                    .append("subtotal", BsonDouble(subtotal))
                    .append("discount", BsonDouble(discountAmount))
                    .append("total", BsonDouble(finalTotal))
                    .append("datentime", BsonString(datentime))
                if (trimmedCustomer.isNotBlank()) {
                    savedResponse.append("customerName", BsonString(trimmedCustomer))
                }
                runCatching {
                    wire.runCommand(
                        BsonDocument("update", BsonString("idempotencykeys"))
                            .append(
                                "updates",
                                BsonArray(
                                    listOf(
                                        BsonDocument("q", BsonDocument("_id", BsonString(lockId)))
                                            .append(
                                                "u",
                                                BsonDocument(
                                                    "\$set",
                                                    BsonDocument("status", BsonString("completed"))
                                                        .append("response", savedResponse)
                                                )
                                            )
                                    )
                                )
                            )
                    )
                }
            }

            ApiResult.Success(
                SaleCreateResponse(
                    sharedId = sharedId,
                    saleNo = nextSaleNo,
                    subtotal = subtotal,
                    discount = discountAmount,
                    total = finalTotal,
                    dateTime = datentime,
                    replayed = false,
                )
            )
        } catch (e: Exception) {
            // Full compensating rollback in reverse order
            releaseIdempotencyClaim()
            if (salesInserted && createdSharedId != null) {
                runCatching {
                    wire.runCommand(
                        BsonDocument("delete", BsonString("sales"))
                            .append(
                                "deletes",
                                BsonArray(
                                    listOf(
                                        BsonDocument("q", BsonDocument("sharedid", BsonString(createdSharedId)))
                                            .append("limit", BsonInt32(0))
                                    )
                                )
                            )
                    )
                }
            }
            customerInc?.let { (custOid, amt) ->
                runCatching {
                    val custRollbackPipeline = BsonArray(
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
                                                                        BsonDouble(amt),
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
                                        BsonDocument("q", BsonDocument("_id", BsonObjectId(custOid)))
                                            .append("u", custRollbackPipeline)
                                    )
                                )
                            )
                    )
                }
            }
            rollbackStocks()
            ApiResult.NetworkError("Direct DB sale error: ${e.message ?: "offline"}")
        }
    }

    private fun getNextSaleNo(): Int {
        val existing = wire.findOne("counters", BsonDocument("_id", BsonString("sale_no")))
        if (existing == null) {
            val maxDoc = wire.findOne(
                collection = "sales",
                filter = BsonDocument(),
                projection = BsonDocument("sale_no", BsonInt32(1)),
                sort = BsonDocument("sale_no", BsonInt32(-1)),
            )
            val currentMax = maxDoc?.intOr("sale_no", 0) ?: 0
            runCatching {
                wire.runCommand(
                    BsonDocument("update", BsonString("counters"))
                        .append(
                            "updates",
                            BsonArray(
                                listOf(
                                    BsonDocument("q", BsonDocument("_id", BsonString("sale_no")))
                                        .append("u", BsonDocument("\$setOnInsert", BsonDocument("seq", BsonInt32(currentMax))))
                                        .append("upsert", BsonBoolean.TRUE)
                                )
                            )
                        )
                )
            }
        }
        val resp = wire.runCommand(
            BsonDocument("findAndModify", BsonString("counters"))
                .append("query", BsonDocument("_id", BsonString("sale_no")))
                .append("update", BsonDocument("\$inc", BsonDocument("seq", BsonInt32(1))))
                .append("upsert", BsonBoolean.TRUE)
                .append("new", BsonBoolean.TRUE)
        )
        val doc = resp["value"]?.takeIf { it.isDocument }?.asDocument()
        return doc?.intOr("seq", 1) ?: 1
    }

    // ---- Sales History ----

    suspend fun fetchSales(
        dateDMY: String,
        search: String = "",
        scopeFilter: BsonDocument? = null,
    ): ApiResult<Pair<List<SaleHistoryRow>, Double>> =
        withContext(Dispatchers.IO) {
            if (!wire.isConfigured()) {
                return@withContext ApiResult.NetworkError("Direct MongoDB is not configured")
            }
            try {
                val base = BsonDocument("saledate", BsonString(dateDMY.trim()))
                val filter = if (scopeFilter != null && scopeFilter.isNotEmpty()) {
                    BsonDocument("\$and", BsonArray(listOf(base, scopeFilter)))
                } else {
                    base
                }
                val docs = wire.findAll(
                    collection = "sales",
                    filter = filter,
                    sort = BsonDocument("sale_no", BsonInt32(-1)).append("_id", BsonInt32(-1)),
                    limit = 250,
                )
                val q = search.trim().lowercase(Locale.US)
                val rows = mutableListOf<SaleHistoryRow>()
                for (d in docs) {
                    val row = SaleHistoryRow(
                        id = d.objectIdHex("_id"),
                        saleNo = d.intOr("sale_no", 0),
                        sharedId = d.str("sharedid"),
                        productName = d.str("productname"),
                        productPrice = d.doubleOr("productprice", 0.0),
                        productQuantity = d.doubleOr("productquantity", 0.0),
                        productTotal = d.doubleOr("producttotal", 0.0),
                        paymentMethod = d.str("paymentmethod").ifBlank { "cash" },
                        saleType = d.str("saletype").ifBlank { "Cartons" },
                        seller = d.str("seller"),
                        saleDate = d.str("saledate"),
                        saleTime = d.str("saletime"),
                        customerName = d.str("customerName"),
                        discount = d.doubleOr("discount", 0.0),
                        deviceId = d.str("deviceId"),
                        deviceName = d.str("deviceName"),
                        deviceType = d.str("deviceType"),
                    )
                    if (q.isEmpty() ||
                        row.productName.lowercase(Locale.US).contains(q) ||
                        row.customerName.lowercase(Locale.US).contains(q) ||
                        row.seller.lowercase(Locale.US).contains(q) ||
                        row.paymentMethod.lowercase(Locale.US).contains(q) ||
                        row.saleNo.toString().contains(q)
                    ) {
                        rows.add(row)
                    }
                }
                val total = roundCurrency(rows.sumOf { it.productTotal })
                ApiResult.Success(rows to total)
            } catch (e: Exception) {
                ApiResult.NetworkError("Direct DB sales history error: ${e.message ?: "offline"}")
            }
        }

    // ---- Helpers ----

    fun formatSequentialEan13(seq: Long): String {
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

    suspend fun allocateNextSerialBarcode(): String {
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
        return ""
    }

    fun generateEan13(): String {
        val sb = StringBuilder("20")
        repeat(10) {
            sb.append(secureRandom.nextInt(10))
        }
        val body12 = sb.toString()
        var sum = 0
        for (i in 0 until 12) {
            val digit = body12[i] - '0'
            sum += if (i % 2 == 0) digit else digit * 3
        }
        val check = (10 - (sum % 10)) % 10
        return "$body12$check"
    }

    private fun generateSharedId(): String {
        val bytes = ByteArray(7)
        secureRandom.nextBytes(bytes)
        return bytes.joinToString("") { "%02x".format(it) }.take(13)
    }

    private fun formatDateDMY(date: Date): String {
        val cal = Calendar.getInstance(getActiveStoreTimeZone()).apply { time = date }
        val day = cal.get(Calendar.DAY_OF_MONTH)
        val month = cal.get(Calendar.MONTH) + 1
        val year = cal.get(Calendar.YEAR)
        return "$day-$month-$year"
    }

    private fun formatTime12h(date: Date): String {
        return SimpleDateFormat("h:mm a", Locale.US).apply {
            timeZone = getActiveStoreTimeZone()
        }.format(date)
    }

    private fun allocatePaymentShares(itemTotals: List<Double>, paymentAmount: Double): List<Double> {
        val count = itemTotals.size
        if (count == 0) return emptyList()
        val totalKobo = (paymentAmount * 100.0).roundToLong()
        if (totalKobo <= 0L) return List(count) { 0.0 }

        val sumWeights = itemTotals.sumOf { max(0.0, it) }
        if (sumWeights <= 0.0) {
            val base = totalKobo / count
            val rem = (totalKobo - base * count).toInt()
            return List(count) { i -> (base + if (i < rem) 1L else 0L) / 100.0 }
        }

        val exact = itemTotals.map { (max(0.0, it) / sumWeights) * totalKobo }
        val floors = exact.map { floor(it).toLong() }.toLongArray()
        val remaining = (totalKobo - floors.sum()).toInt()
        val order = exact.indices.sortedByDescending { exact[it] - floors[it] }
        for (k in 0 until minOf(remaining, order.size)) {
            floors[order[k]] += 1L
        }
        return floors.map { it / 100.0 }
    }

    companion object {
        const val DIRECT_SESSION_TOKEN = "direct-mongo-standalone-session"
        private val VALID_PAYMENT_METHODS = setOf("cash", "transfer", "card", "credit")

        fun isBcryptHash(stored: String): Boolean {
            return stored.startsWith("\$2a\$") || stored.startsWith("\$2b\$") || stored.startsWith("\$2y\$")
        }

        fun hashPassword(plain: String): String {
            return BCrypt.withDefaults().hashToString(12, plain.toCharArray())
        }

        fun verifyPassword(plain: String, stored: String): Pair<Boolean, Boolean> {
            if (isBcryptHash(stored)) {
                val ok = runCatching {
                    BCrypt.verifyer().verify(plain.toCharArray(), stored).verified
                }.getOrDefault(false)
                return ok to false
            }
            val eq = MessageDigest.isEqual(
                plain.toByteArray(Charsets.UTF_8),
                stored.toByteArray(Charsets.UTF_8),
            )
            return eq to eq
        }

        fun escapeRegex(value: String): String {
            return value.replace(Regex("[.*+?^\${}()|\\[\\]\\\\]")) { "\\${it.value}" }
        }

        fun parseBsonCatalogRestrictions(doc: BsonDocument?): CatalogRestrictions {
            if (doc == null) return CatalogRestrictions.EMPTY
            return CatalogRestrictions(
                hiddenSaleTypes = doc.strList("hiddenSaleTypes"),
                hiddenCategories = doc.strList("hiddenCategories"),
                hiddenStockIds = doc.strList("hiddenStockIds"),
                hiddenProductIds = doc.strList("hiddenProductIds"),
            ).sanitized()
        }

        fun toBsonCatalogRestrictions(restrictions: CatalogRestrictions): BsonDocument {
            val clean = restrictions.sanitized()
            return BsonDocument()
                .append("hiddenSaleTypes", BsonArray(clean.hiddenSaleTypes.map { BsonString(it) }))
                .append("hiddenCategories", BsonArray(clean.hiddenCategories.map { BsonString(it) }))
                .append("hiddenStockIds", BsonArray(clean.hiddenStockIds.map { BsonString(it) }))
                .append("hiddenProductIds", BsonArray(clean.hiddenProductIds.map { BsonString(it) }))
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
    }
}
