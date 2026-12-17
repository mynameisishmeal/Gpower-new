package com.gpower.pos.data.network

import com.gpower.pos.data.local.PosDatabase
import com.gpower.pos.data.local.SessionStore
import com.gpower.pos.data.model.ActiveServerStatus
import com.gpower.pos.data.model.CartItem
import com.gpower.pos.data.model.CatalogItem
import com.gpower.pos.data.model.Customer
import com.gpower.pos.data.model.PaymentEntry
import com.gpower.pos.data.model.SaleHistoryRow
import com.gpower.pos.data.model.ServerEndpoint
import com.gpower.pos.data.model.StoreSettings
import com.gpower.pos.data.model.UserSession
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

sealed class ApiResult<out T> {
    data class Success<T>(val data: T, val servedBy: ServerEndpoint? = null) : ApiResult<T>()
    data class HttpError(val code: Int, val message: String) : ApiResult<Nothing>()
    data class NetworkError(val message: String) : ApiResult<Nothing>()
}

data class SaleCreateResponse(
    val sharedId: String,
    val saleNo: Int,
    val subtotal: Double,
    val discount: Double,
    val total: Double,
    val dateTime: String,
    val replayed: Boolean = false,
)

/**
 * Automatic Multi-Server Failover HTTP Client for Gpower POS:
 *   Priority 1: Local Electron PC LAN Microserver (e.g. http://192.168.18.x:3000) — $0/mo, ultra-fast
 *   Priority 2: Optional Paid Cloud VPS (when configured)
 *   Priority 3: Free Vercel Cloud Fallback (https://your-app.vercel.app) — $0/mo
 *
 * Every request tries the highest-priority healthy server first and fails over seamlessly
 * on timeouts / connection drops / 5xx server outages, while preserving authoritative 4xx errors.
 */
class FailoverApiClient(
    private val db: PosDatabase,
    private val sessionStore: SessionStore,
) {
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    private val lanProbeClient = OkHttpClient.Builder()
        .connectTimeout(2500, TimeUnit.MILLISECONDS)
        .readTimeout(2500, TimeUnit.MILLISECONDS)
        .writeTimeout(2500, TimeUnit.MILLISECONDS)
        .build()

    private val cloudProbeClient = OkHttpClient.Builder()
        .connectTimeout(6000, TimeUnit.MILLISECONDS)
        .readTimeout(6000, TimeUnit.MILLISECONDS)
        .writeTimeout(6000, TimeUnit.MILLISECONDS)
        .build()

    private val requestClient = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    private val _activeServer = MutableStateFlow(ActiveServerStatus())
    val activeServer: StateFlow<ActiveServerStatus> = _activeServer.asStateFlow()

    fun getOrderedEnabledServers(): List<ServerEndpoint> {
        val saved = db.getServerEndpoints().filter { it.enabled && it.url.isNotBlank() }
        if (saved.isNotEmpty()) return saved.sortedBy { it.priority }
        val activeUrl = sessionStore.activeServerUrl
        return if (activeUrl.isNotBlank()) {
            listOf(
                ServerEndpoint(
                    id = "default-1",
                    name = "Primary Server",
                    url = activeUrl,
                    type = if (isLanUrl(activeUrl)) "local-pc" else "vercel",
                    priority = 1,
                    enabled = true,
                )
            )
        } else {
            emptyList()
        }
    }

    suspend fun probeServer(url: String): Pair<Boolean, Long> = withContext(Dispatchers.IO) {
        val cleanUrl = url.trim().trimEnd('/')
        if (cleanUrl.isEmpty()) return@withContext false to 0L
        val client = if (isLanUrl(cleanUrl)) lanProbeClient else cloudProbeClient
        val start = System.currentTimeMillis()
        try {
            val req = Request.Builder()
                .url("$cleanUrl/api/health/db")
                .get()
                .build()
            client.newCall(req).execute().use { resp ->
                val elapsed = System.currentTimeMillis() - start
                if (!resp.isSuccessful) return@withContext false to elapsed
                val body = resp.body?.string().orEmpty()
                val json = runCatching { JSONObject(body) }.getOrNull()
                val connected = json?.optBoolean("connected", false) == true
                connected to elapsed
            }
        } catch (_: Exception) {
            false to (System.currentTimeMillis() - start)
        }
    }

    private val fastDiscoveryClient = OkHttpClient.Builder()
        .connectTimeout(350, TimeUnit.MILLISECONDS)
        .readTimeout(800, TimeUnit.MILLISECONDS)
        .writeTimeout(500, TimeUnit.MILLISECONDS)
        .build()

    /**
     * Automatically scans the local Wi-Fi /24 subnet on port 3000 to locate a running
     * Gpower Electron PC LAN microserver without requiring staff to type any IP address.
     */
    suspend fun discoverLanServer(port: Int = 3000): Pair<ServerEndpoint, Long>? = withContext(Dispatchers.IO) {
        val localIp = getDeviceLanIpv4() ?: return@withContext null
        val parts = localIp.split(".")
        if (parts.size != 4) return@withContext null
        val prefix = "${parts[0]}.${parts[1]}.${parts[2]}"
        val selfHost = parts[3].toIntOrNull() ?: -1

        val found = AtomicReference<Pair<ServerEndpoint, Long>?>(null)

        // Probe common router/PC low IPs first, then remaining subnet in fast parallel chunks
        val hostOrder = (1..254).filter { it != selfHost }
        for (chunk in hostOrder.chunked(32)) {
            if (found.get() != null) break
            coroutineScope {
                chunk.map { host ->
                    async(Dispatchers.IO) {
                        if (found.get() != null) return@async
                        val url = "http://$prefix.$host:$port"
                        val start = System.currentTimeMillis()
                        try {
                            val req = Request.Builder().url("$url/api/health/db").get().build()
                            fastDiscoveryClient.newCall(req).execute().use { resp ->
                                val elapsed = System.currentTimeMillis() - start
                                if (resp.isSuccessful) {
                                    val body = resp.body?.string().orEmpty()
                                    val json = runCatching { JSONObject(body) }.getOrNull()
                                    if (json?.optBoolean("connected", false) == true) {
                                        val ep = ServerEndpoint(
                                            id = "lan-auto",
                                            name = "Shop PC (LAN)",
                                            url = url,
                                            type = "local-pc",
                                            priority = 1,
                                            enabled = true,
                                            isOnline = true,
                                            lastLatencyMs = elapsed,
                                        )
                                        found.compareAndSet(null, ep to elapsed)
                                    }
                                }
                            }
                        } catch (_: Exception) {
                            // host not running Gpower server
                        }
                    }
                }.awaitAll()
            }
        }

        val discovered = found.get() ?: return@withContext null
        // Persist discovered LAN server as Priority 1 while keeping any cloud fallback servers
        val existing = db.getServerEndpoints().filterNot { it.id == "lan-auto" || it.url.equals(discovered.first.url, ignoreCase = true) }
        val merged = (listOf(discovered.first) + existing).mapIndexed { idx, ep -> ep.copy(priority = idx + 1) }
        db.saveServerEndpoints(merged)
        sessionStore.activeServerUrl = discovered.first.url
        discovered
    }

    private fun getDeviceLanIpv4(): String? {
        return runCatching {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return null
            while (interfaces.hasMoreElements()) {
                val iface = interfaces.nextElement()
                if (!iface.isUp || iface.isLoopback) continue
                val addrs = iface.inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        val ip = addr.hostAddress ?: continue
                        if (ip.startsWith("192.168.") || ip.startsWith("10.") || ip.startsWith("172.")) {
                            return ip
                        }
                    }
                }
            }
            null
        }.getOrNull()
    }

    /** Probes all enabled servers in priority order; auto-discovers shop PC on local Wi-Fi if needed. */
    suspend fun selectBestServer(): ActiveServerStatus = withContext(Dispatchers.IO) {
        val servers = getOrderedEnabledServers()
        for (ep in servers) {
            val (online, latency) = probeServer(ep.url)
            if (online) {
                sessionStore.activeServerUrl = ep.url
                val status = ActiveServerStatus(
                    endpoint = ep.copy(isOnline = true, lastLatencyMs = latency),
                    isOnline = true,
                    latencyMs = latency,
                    lastCheckedAt = System.currentTimeMillis(),
                )
                _activeServer.value = status
                return@withContext status
            }
        }

        // Silent zero-config fallback: scan local shop Wi-Fi for running Electron PC server
        val discovered = discoverLanServer()
        if (discovered != null) {
            val (ep, latency) = discovered
            val status = ActiveServerStatus(
                endpoint = ep,
                isOnline = true,
                latencyMs = latency,
                lastCheckedAt = System.currentTimeMillis(),
            )
            _activeServer.value = status
            return@withContext status
        }

        val offlineStatus = ActiveServerStatus(
            endpoint = servers.firstOrNull()?.copy(isOnline = false),
            isOnline = false,
            latencyMs = 0L,
            lastCheckedAt = System.currentTimeMillis(),
        )
        _activeServer.value = offlineStatus
        offlineStatus
    }

    private suspend fun executeWithFailover(
        path: String,
        method: String = "GET",
        jsonBody: String? = null,
        extraHeaders: Map<String, String> = emptyMap(),
        requireAuth: Boolean = true,
    ): ApiResult<JSONObject> = withContext(Dispatchers.IO) {
        val ordered = getOrderedEnabledServers()
        if (ordered.isEmpty()) {
            return@withContext ApiResult.NetworkError("No server configured. Add a LAN PC or Cloud URL in Server Settings.")
        }

        // Try current active server first if still in list, then remaining in priority order
        val activeUrl = _activeServer.value.endpoint?.url ?: sessionStore.activeServerUrl
        val candidates = if (_activeServer.value.isOnline && activeUrl.isNotBlank()) {
            val current = ordered.filter { it.url == activeUrl }
            val others = ordered.filter { it.url != activeUrl }
            current + others
        } else {
            ordered
        }

        val token = if (requireAuth) sessionStore.getSession()?.token else null
        var lastErrorMsg = "Unable to reach any configured server"

        for (ep in candidates) {
            val fullUrl = "${ep.url.trimEnd('/')}$path"
            val builder = Request.Builder().url(fullUrl)
            if (!token.isNullOrBlank()) {
                builder.header("Authorization", "Bearer $token")
            }
            extraHeaders.forEach { (k, v) -> builder.header(k, v) }

            if (method == "POST") {
                builder.post((jsonBody ?: "{}").toRequestBody(jsonMediaType))
            } else {
                builder.get()
            }

            // Use shorter connect timeout for LAN servers so failover to cloud happens in <3s
            val callClient = if (isLanUrl(ep.url)) {
                requestClient.newBuilder()
                    .connectTimeout(3, TimeUnit.SECONDS)
                    .build()
            } else {
                requestClient
            }

            val startedAt = System.currentTimeMillis()
            try {
                callClient.newCall(builder.build()).execute().use { resp ->
                    val elapsed = System.currentTimeMillis() - startedAt
                    val rawBody = resp.body?.string().orEmpty()
                    val parsed = runCatching { JSONObject(rawBody) }.getOrElse { JSONObject() }

                    if (resp.isSuccessful) {
                        sessionStore.activeServerUrl = ep.url
                        _activeServer.value = ActiveServerStatus(
                            endpoint = ep.copy(isOnline = true, lastLatencyMs = elapsed),
                            isOnline = true,
                            latencyMs = elapsed,
                            lastCheckedAt = System.currentTimeMillis(),
                        )
                        return@withContext ApiResult.Success(parsed, ep)
                    }

                    // 4xx errors are authoritative business/auth responses — never fail over
                    if (resp.code in 400..499) {
                        val msg = parsed.optString("message")
                            .ifBlank { parsed.optString("error") }
                            .ifBlank { "Request rejected (HTTP ${resp.code})" }
                        return@withContext ApiResult.HttpError(resp.code, msg)
                    }

                    // 5xx -> server unhealthy, try next failover server
                    lastErrorMsg = "${ep.name} returned HTTP ${resp.code}"
                }
            } catch (e: IOException) {
                lastErrorMsg = "${ep.name}: ${e.message ?: "unreachable"}"
            }
        }

        _activeServer.value = _activeServer.value.copy(
            isOnline = false,
            lastCheckedAt = System.currentTimeMillis(),
        )
        ApiResult.NetworkError(lastErrorMsg)
    }

    // ---- Auth ----

    suspend fun login(email: String, password: String): ApiResult<UserSession> {
        val payload = JSONObject().apply {
            put("email", email.trim())
            put("password", password)
            put("includeToken", true)
        }
        return when (val res = executeWithFailover("/api/auth/login", "POST", payload.toString(), requireAuth = false)) {
            is ApiResult.Success -> {
                val root = res.data
                if (!root.optBoolean("success", false)) {
                    ApiResult.HttpError(401, root.optString("message", "Invalid credentials"))
                } else {
                    val data = root.optJSONObject("data") ?: JSONObject()
                    val token = data.optString("token", "")
                    if (token.isBlank()) {
                        ApiResult.HttpError(500, "Server did not return a mobile token. Update server to v2.8.1+.")
                    } else {
                        val perms = mutableMapOf<String, Boolean>()
                        val permsObj = data.optJSONObject("permissions")
                        if (permsObj != null) {
                            val keys = permsObj.keys()
                            while (keys.hasNext()) {
                                val k = keys.next()
                                perms[k] = permsObj.optBoolean(k, false)
                            }
                        }
                        val session = UserSession(
                            id = data.optString("id", data.optString("_id", "")),
                            email = data.optString("email", email.trim().lowercase()),
                            role = data.optString("role", "worker"),
                            firstname = data.optString("firstname", ""),
                            lastname = data.optString("lastname", ""),
                            token = token,
                            permissions = perms,
                        )
                        sessionStore.saveSession(session)
                        ApiResult.Success(session, res.servedBy)
                    }
                }
            }
            is ApiResult.HttpError -> res
            is ApiResult.NetworkError -> res
        }
    }

    // ---- Store Settings & Cloud Failover Registry Sync ----

    suspend fun fetchSettingsAndSyncServers(): ApiResult<StoreSettings> {
        return when (val res = executeWithFailover("/api/settings/get")) {
            is ApiResult.Success -> {
                val s = res.data.optJSONObject("settings") ?: JSONObject()
                val endpoints = mutableListOf<ServerEndpoint>()
                val arr = s.optJSONArray("serverEndpoints")
                if (arr != null) {
                    for (i in 0 until arr.length()) {
                        val obj = arr.optJSONObject(i) ?: continue
                        val url = obj.optString("url", "").trim().trimEnd('/')
                        if (url.isNotBlank()) {
                            endpoints.add(
                                ServerEndpoint(
                                    id = obj.optString("id", "srv-${i + 1}"),
                                    name = obj.optString("name", "Server ${i + 1}"),
                                    url = url,
                                    type = obj.optString("type", "custom"),
                                    priority = obj.optInt("priority", i + 1),
                                    enabled = obj.optBoolean("enabled", true),
                                )
                            )
                        }
                    }
                }
                val settings = StoreSettings(
                    storeName = s.optString("storeName", "GPOWER CRM"),
                    storeAddress = s.optString("storeAddress", ""),
                    receiptFooter = s.optString("receiptFooter", "Thank you for your patronage!"),
                    receiptDisclaimer = s.optString("receiptDisclaimer", ""),
                    paperWidth = s.optInt("paperWidth", 58),
                    headerTextSize = s.optInt("headerTextSize", 1),
                    storeNameSize = s.optInt("storeNameSize", 3),
                    addressSize = s.optInt("addressSize", 0),
                    itemsSize = s.optInt("itemsSize", 0),
                    priceSize = s.optInt("priceSize", 0),
                    totalSize = s.optInt("totalSize", 2),
                    footerSize = s.optInt("footerSize", 0),
                    showDateTime = s.optBoolean("showDateTime", true),
                    showSeller = s.optBoolean("showSeller", true),
                    showCustomer = s.optBoolean("showCustomer", true),
                    showDiscount = s.optBoolean("showDiscount", true),
                    showPaymentMethod = s.optBoolean("showPaymentMethod", true),
                    autoCut = s.optBoolean("autoCut", true),
                    serverEndpoints = endpoints,
                )
                sessionStore.saveStoreSettings(settings)
                if (endpoints.isNotEmpty()) {
                    // Merge cloud-configured servers (Cloudflare Tunnel, VPS, Vercel) while keeping
                    // any auto-discovered Shop PC LAN entry at Priority 1 if still active on Wi-Fi
                    val localLan = db.getServerEndpoints().firstOrNull { it.id == "lan-auto" }
                    val merged = if (localLan != null && endpoints.none { it.url.equals(localLan.url, ignoreCase = true) }) {
                        (listOf(localLan) + endpoints).mapIndexed { idx, ep -> ep.copy(priority = idx + 1) }
                    } else {
                        endpoints.sortedBy { it.priority }.mapIndexed { idx, ep -> ep.copy(priority = idx + 1) }
                    }
                    db.saveServerEndpoints(merged)
                }
                ApiResult.Success(settings, res.servedBy)
            }
            is ApiResult.HttpError -> res
            is ApiResult.NetworkError -> res
        }
    }

    /** Super Admin only: pushes updated failover server chain from Z108 to MongoDB so all terminals sync. */
    suspend fun pushServerEndpointsToCloud(endpoints: List<ServerEndpoint>): ApiResult<Boolean> {
        val arr = JSONArray()
        endpoints.sortedBy { it.priority }.forEachIndexed { idx, ep ->
            arr.put(
                JSONObject().apply {
                    put("id", ep.id)
                    put("name", ep.name)
                    put("url", ep.url.trim().trimEnd('/'))
                    put("type", ep.type)
                    put("priority", idx + 1)
                    put("enabled", ep.enabled)
                }
            )
        }
        val payload = JSONObject().apply { put("serverEndpoints", arr) }.toString()
        return when (val res = executeWithFailover("/api/settings/update", "POST", payload)) {
            is ApiResult.Success -> ApiResult.Success(true, res.servedBy)
            is ApiResult.HttpError -> res
            is ApiResult.NetworkError -> res
        }
    }

    // ---- Catalog & Customers ----

    suspend fun syncCatalog(): ApiResult<List<CatalogItem>> {
        val stockRes = executeWithFailover("/api/stock/list")
        if (stockRes !is ApiResult.Success) {
            return when (stockRes) {
                is ApiResult.HttpError -> stockRes
                is ApiResult.NetworkError -> stockRes
            }
        }
        val prodRes = executeWithFailover("/api/products/list")
        if (prodRes !is ApiResult.Success) {
            return when (prodRes) {
                is ApiResult.HttpError -> prodRes
                is ApiResult.NetworkError -> prodRes
            }
        }

        val combined = mutableListOf<CatalogItem>()
        val stocksArr = stockRes.data.optJSONArray("stocks") ?: JSONArray()
        for (i in 0 until stocksArr.length()) {
            val obj = stocksArr.optJSONObject(i) ?: continue
            val name = obj.optString("stockname", "").trim()
            if (name.isBlank()) continue
            combined.add(
                CatalogItem(
                    id = obj.optString("_id", ""),
                    type = "Cartons",
                    name = name,
                    barcode = obj.optString("barcode", ""),
                    price = obj.optDouble("stockprice", 0.0),
                    availableQuantity = obj.optDouble("stockquantity", 0.0),
                    weight = obj.optDouble("stockweight", 0.0),
                )
            )
        }

        val productsArr = prodRes.data.optJSONArray("products") ?: JSONArray()
        for (i in 0 until productsArr.length()) {
            val obj = productsArr.optJSONObject(i) ?: continue
            val name = obj.optString("productname", "").trim()
            if (name.isBlank()) continue
            combined.add(
                CatalogItem(
                    id = obj.optString("_id", ""),
                    type = "Kilos",
                    name = name,
                    barcode = obj.optString("barcode", ""),
                    price = obj.optDouble("productprice", 0.0),
                    availableQuantity = null,
                    weight = obj.optDouble("productweight", 0.0),
                )
            )
        }

        db.replaceCatalog(combined)
        return ApiResult.Success(combined, stockRes.servedBy)
    }

    suspend fun syncCustomers(): ApiResult<List<Customer>> {
        return when (val res = executeWithFailover("/api/customers/list")) {
            is ApiResult.Success -> {
                val arr = res.data.optJSONArray("customers") ?: JSONArray()
                val list = mutableListOf<Customer>()
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val name = obj.optString("name", "").trim()
                    if (name.isBlank()) continue
                    list.add(
                        Customer(
                            id = obj.optString("_id", ""),
                            name = name,
                            phone = obj.optString("phone", ""),
                            email = obj.optString("email", ""),
                            address = obj.optString("address", ""),
                            totalPurchases = obj.optDouble("totalPurchases", 0.0),
                        )
                    )
                }
                db.replaceCustomers(list)
                ApiResult.Success(list, res.servedBy)
            }
            is ApiResult.HttpError -> res
            is ApiResult.NetworkError -> res
        }
    }

    suspend fun lookupBarcode(code: String): ApiResult<CatalogItem> {
        // Instant local SQLite hit first (works 100% offline & zero latency)
        val local = db.findCatalogByBarcode(code)
        if (local != null) return ApiResult.Success(local)

        val encoded = URLEncoder.encode(code.trim(), "UTF-8")
        return when (val res = executeWithFailover("/api/inventory/barcode?code=$encoded")) {
            is ApiResult.Success -> {
                val obj = res.data.optJSONObject("item")
                    ?: return ApiResult.HttpError(404, "Barcode not found")
                val item = CatalogItem(
                    id = obj.optString("id", ""),
                    type = obj.optString("type", "Cartons"),
                    name = obj.optString("name", ""),
                    barcode = obj.optString("barcode", code.trim()),
                    price = obj.optDouble("price", 0.0),
                    availableQuantity = if (obj.isNull("availableQuantity")) null else obj.optDouble("availableQuantity"),
                    weight = obj.optDouble("weight", 0.0),
                )
                ApiResult.Success(item, res.servedBy)
            }
            is ApiResult.HttpError -> res
            is ApiResult.NetworkError -> res
        }
    }

    suspend fun generateBarcodeForItem(itemId: String, itemType: String): ApiResult<String> {
        val payload = JSONObject().apply {
            put("itemId", itemId)
            put("itemType", itemType)
        }
        return when (val res = executeWithFailover("/api/inventory/barcode", "POST", payload.toString())) {
            is ApiResult.Success -> {
                val barcode = res.data.optString("barcode", "")
                if (barcode.isBlank()) {
                    ApiResult.HttpError(500, "Server did not return a barcode")
                } else {
                    db.updateItemBarcode(itemId, itemType, barcode)
                    ApiResult.Success(barcode, res.servedBy)
                }
            }
            is ApiResult.HttpError -> res
            is ApiResult.NetworkError -> res
        }
    }

    // ---- Sales Creation (Idempotent for Offline Queue Replay) ----

    fun buildSalePayloadJson(
        items: List<CartItem>,
        payments: List<PaymentEntry>,
        discount: Double,
        customerName: String,
        clientRequestId: String,
    ): String {
        val itemsArr = JSONArray()
        for (ci in items) {
            itemsArr.put(
                JSONObject().apply {
                    if (ci.item.id.isNotBlank()) put("itemId", ci.item.id)
                    put("Column0", ci.item.name)
                    put("Column1", ci.item.price)
                    put("Column2", ci.quantity)
                    put("Column3", ci.lineTotal)
                    put("saletype", ci.item.type)
                }
            )
        }

        val payArr = JSONArray()
        for (p in payments) {
            payArr.put(
                JSONObject().apply {
                    put("method", p.method)
                    put("amount", p.amount)
                }
            )
        }

        return JSONObject().apply {
            put("data", itemsArr)
            put("paymentDetails", payArr)
            put("discount", discount)
            if (customerName.isNotBlank()) {
                put("customerName", customerName.trim())
            }
            put("clientRequestId", clientRequestId)
        }.toString()
    }

    suspend fun submitRawSalePayload(
        payloadJson: String,
        clientRequestId: String,
    ): ApiResult<SaleCreateResponse> {
        val headers = mapOf("X-Idempotency-Key" to clientRequestId)
        return when (val res = executeWithFailover("/api/sales/create", "POST", payloadJson, extraHeaders = headers)) {
            is ApiResult.Success -> {
                val root = res.data
                val data = root.optJSONObject("data") ?: JSONObject()
                ApiResult.Success(
                    SaleCreateResponse(
                        sharedId = data.optString("sharedId", ""),
                        saleNo = data.optInt("saleNo", 0),
                        subtotal = data.optDouble("subtotal", 0.0),
                        discount = data.optDouble("discount", 0.0),
                        total = data.optDouble("total", 0.0),
                        dateTime = data.optString("datentime", ""),
                        replayed = root.optBoolean("replayed", false),
                    ),
                    res.servedBy
                )
            }
            is ApiResult.HttpError -> res
            is ApiResult.NetworkError -> res
        }
    }

    // ---- Sales History ----

    suspend fun fetchSales(dateDMY: String, search: String = ""): ApiResult<Pair<List<SaleHistoryRow>, Double>> {
        val params = buildString {
            append("?date=").append(URLEncoder.encode(dateDMY, "UTF-8"))
            append("&limit=200")
            if (search.isNotBlank()) {
                append("&search=").append(URLEncoder.encode(search.trim(), "UTF-8"))
            }
        }
        return when (val res = executeWithFailover("/api/sales/list$params")) {
            is ApiResult.Success -> {
                val arr = res.data.optJSONArray("sales") ?: JSONArray()
                val pagination = res.data.optJSONObject("pagination")
                val totalAmount = pagination?.optDouble("totalAmount", 0.0) ?: 0.0
                val list = mutableListOf<SaleHistoryRow>()
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    list.add(
                        SaleHistoryRow(
                            id = o.optString("_id", ""),
                            saleNo = o.optInt("sale_no", 0),
                            sharedId = o.optString("sharedid", ""),
                            productName = o.optString("productname", ""),
                            productPrice = o.optString("productprice", "0").toDoubleOrNull()
                                ?: o.optDouble("productprice", 0.0),
                            productQuantity = o.optString("productquantity", "0").toDoubleOrNull()
                                ?: o.optDouble("productquantity", 0.0),
                            productTotal = o.optString("producttotal", "0").toDoubleOrNull()
                                ?: o.optDouble("producttotal", 0.0),
                            paymentMethod = o.optString("paymentmethod", "cash"),
                            saleType = o.optString("saletype", "Cartons"),
                            seller = o.optString("seller", ""),
                            saleDate = o.optString("saledate", ""),
                            saleTime = o.optString("saletime", ""),
                            customerName = o.optString("customerName", ""),
                            discount = o.optDouble("discount", 0.0),
                        )
                    )
                }
                ApiResult.Success(list to totalAmount, res.servedBy)
            }
            is ApiResult.HttpError -> res
            is ApiResult.NetworkError -> res
        }
    }

    companion object {
        fun isLanUrl(url: String): Boolean {
            val lower = url.lowercase()
            return lower.contains("://192.168.") ||
                lower.contains("://10.") ||
                lower.contains("://172.16.") ||
                lower.contains("://172.17.") ||
                lower.contains("://172.18.") ||
                lower.contains("://172.19.") ||
                lower.contains("://172.2") ||
                lower.contains("://172.30.") ||
                lower.contains("://172.31.") ||
                lower.contains("://localhost") ||
                lower.contains("://127.0.0.1")
        }
    }
}
