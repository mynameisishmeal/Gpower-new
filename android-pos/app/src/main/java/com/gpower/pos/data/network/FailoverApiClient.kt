package com.gpower.pos.data.network

import com.gpower.pos.data.local.PosDatabase
import com.gpower.pos.data.local.SessionStore
import com.gpower.pos.data.model.ActiveServerStatus
import com.gpower.pos.data.model.CartItem
import com.gpower.pos.data.model.CatalogItem
import com.gpower.pos.data.model.CatalogRestrictions
import com.gpower.pos.data.model.Customer
import com.gpower.pos.data.model.DEFAULT_STORE_TIMEZONE
import com.gpower.pos.data.model.PaymentEntry
import com.gpower.pos.data.model.SaleHistoryRow
import com.gpower.pos.data.model.ServerEndpoint
import com.gpower.pos.data.model.StoreSettings
import com.gpower.pos.data.model.UserSession
import com.gpower.pos.data.model.roundCurrency
import com.gpower.pos.data.mongo.DirectMongoCrmOps
import com.gpower.pos.data.mongo.DirectMongoRepository
import com.gpower.pos.data.mongo.DirectMongoWireClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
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

data class MoniepointPushResult(
    val reference: String,
    val terminalId: String,
    val amount: Double,
    val status: String,
    val message: String,
    val maskedPan: String = "",
    val cardType: String = "",
)

/**
 * Standalone Direct-DB + Multi-Server Failover Client for Gpower Z108 POS:
 *
 *   Layer 1 (Primary Standalone): Direct MongoDB Atlas connection over TLS + OP_MSG + SCRAM-SHA-256.
 *            Works 100% independently — zero Windows PC, Cloudflare Tunnel, or Vercel server needed!
 *   Layer 2 (Optional Backup):    Shop PC Wi-Fi (LAN) / Remote Link / VPS / Vercel HTTP servers.
 *            Useful if external internet is down while a local Shop PC server is running on Wi-Fi.
 *   Layer 3 (Full Offline):       Local SQLite WAL database (offline bcrypt login, offline sales queue,
 *            offline sales history & reprinting, offline barcode generation + automatic background sync).
 */
class FailoverApiClient(
    private val db: PosDatabase,
    private val sessionStore: SessionStore,
) {
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    val directWire = DirectMongoWireClient(uriProvider = { sessionStore.getEffectiveMongoUri() })
    val directRepo = DirectMongoRepository(directWire)
    val crmOps = DirectMongoCrmOps(directWire)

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

    private fun directDbEndpoint(online: Boolean = true, latencyMs: Long = 0L): ServerEndpoint {
        return ServerEndpoint(
            id = "direct-mongo",
            name = "Direct Cloud DB",
            url = "MongoDB (${directWire.getDatabaseName()})",
            type = "direct-mongo",
            priority = 0,
            enabled = true,
            isOnline = online,
            lastLatencyMs = latencyMs,
        )
    }

    private fun markDirectDbActive(latencyMs: Long) {
        val ep = directDbEndpoint(online = true, latencyMs = latencyMs)
        _activeServer.value = ActiveServerStatus(
            endpoint = ep,
            isOnline = true,
            latencyMs = latencyMs,
            lastCheckedAt = System.currentTimeMillis(),
        )
    }

    fun isDirectDbConfigured(): Boolean = directRepo.isConfigured()

    suspend fun probeDirectDb(): Pair<Boolean, Long> {
        val result = directRepo.ping()
        if (result.first) {
            markDirectDbActive(result.second)
        }
        return result
    }

    fun closeDirectConnection() {
        directWire.close()
    }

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
     * Gpower Electron PC LAN microserver when Direct Cloud DB isn't reachable.
     */
    suspend fun discoverLanServer(port: Int = 3000): Pair<ServerEndpoint, Long>? = withContext(Dispatchers.IO) {
        val localIp = getDeviceLanIpv4() ?: return@withContext null
        val parts = localIp.split(".")
        if (parts.size != 4) return@withContext null
        val prefix = "${parts[0]}.${parts[1]}.${parts[2]}"
        val selfHost = parts[3].toIntOrNull() ?: -1

        val found = AtomicReference<Pair<ServerEndpoint, Long>?>(null)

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
                                            name = "Shop PC (Wi-Fi)",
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
        val existing = db.getServerEndpoints().filterNot {
            it.id == "lan-auto" || it.url.equals(discovered.first.url, ignoreCase = true)
        }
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

    /**
     * Selects the best live connection:
     * 1. Direct MongoDB Atlas (Standalone — works with ZERO servers running!)
     * 2. Configured HTTP servers (Shop PC LAN / Remote Link / VPS / Vercel)
     * 3. Silent Shop Wi-Fi LAN scan
     * 4. Standalone Offline Mode (SQLite WAL)
     */
    suspend fun selectBestServer(): ActiveServerStatus = withContext(Dispatchers.IO) {
        if (directRepo.isConfigured()) {
            val (online, latency) = directRepo.ping()
            if (online) {
                markDirectDbActive(latency)
                return@withContext _activeServer.value
            }
        }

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

        val offlineEndpoint = if (directRepo.isConfigured()) {
            directDbEndpoint(online = false, latencyMs = 0L)
        } else {
            servers.firstOrNull()?.copy(isOnline = false)
        }
        val offlineStatus = ActiveServerStatus(
            endpoint = offlineEndpoint,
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
            _activeServer.value = _activeServer.value.copy(
                isOnline = false,
                lastCheckedAt = System.currentTimeMillis(),
            )
            return@withContext ApiResult.NetworkError("No backup HTTP server configured")
        }

        val activeUrl = _activeServer.value.endpoint?.takeIf { it.type != "direct-mongo" }?.url
            ?: sessionStore.activeServerUrl
        val candidates = if (_activeServer.value.isOnline && activeUrl.isNotBlank()) {
            val current = ordered.filter { it.url == activeUrl }
            val others = ordered.filter { it.url != activeUrl }
            current + others
        } else {
            ordered
        }

        val rawToken = if (requireAuth) sessionStore.getSession()?.token else null
        // Never send internal direct-DB placeholder token as an HTTP Bearer JWT
        val token = rawToken?.takeIf { it.isNotBlank() && it != DirectMongoRepository.DIRECT_SESSION_TOKEN }
        if (requireAuth && token.isNullOrBlank()) {
            return@withContext ApiResult.NetworkError("HTTP backup session token unavailable")
        }

        var lastErrorMsg = "Unable to reach any backup server"

        for (ep in candidates) {
            val fullUrl = "${ep.url.trimEnd('/')}$path"
            val parsedHttpUrl = fullUrl.toHttpUrlOrNull()
            if (parsedHttpUrl == null || (parsedHttpUrl.scheme != "http" && parsedHttpUrl.scheme != "https")) {
                lastErrorMsg = "${ep.name}: Invalid server URL"
                continue
            }

            val callClient = if (isLanUrl(ep.url)) {
                requestClient.newBuilder()
                    .connectTimeout(3, TimeUnit.SECONDS)
                    .build()
            } else {
                requestClient
            }

            val startedAt = System.currentTimeMillis()
            try {
                val builder = Request.Builder().url(parsedHttpUrl)
                if (!token.isNullOrBlank()) {
                    builder.header("Authorization", "Bearer $token")
                }
                extraHeaders.forEach { (k, v) -> builder.header(k, v) }

                if (method == "POST") {
                    builder.post((jsonBody ?: "{}").toRequestBody(jsonMediaType))
                } else {
                    builder.get()
                }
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

                    if (resp.code in 400..499) {
                        val msg = parsed.optString("message")
                            .ifBlank { parsed.optString("error") }
                            .ifBlank { "Request rejected (HTTP ${resp.code})" }
                        return@withContext ApiResult.HttpError(resp.code, msg)
                    }

                    lastErrorMsg = "${ep.name} returned HTTP ${resp.code}"
                }
            } catch (e: Exception) {
                lastErrorMsg = "${ep.name}: ${e.message ?: "unreachable"}"
            }
        }

        _activeServer.value = _activeServer.value.copy(
            isOnline = false,
            lastCheckedAt = System.currentTimeMillis(),
        )
        ApiResult.NetworkError(lastErrorMsg)
    }

    // ---- Auth (Direct MongoDB -> HTTP Backup -> Offline bcrypt Cache) ----

    private fun buildDevicePayloadJson(): JSONObject = JSONObject().apply {
        put("deviceId", sessionStore.getOrCreateDeviceId())
        put("deviceName", sessionStore.deviceName)
        put("deviceType", sessionStore.deviceType)
    }

    suspend fun registerCurrentDevice(sellerEmail: String = ""): String {
        val deviceId = sessionStore.getOrCreateDeviceId()
        val fallback = sessionStore.deviceName
        if (directRepo.isConfigured()) {
            val (resolvedName, devRestrictions) = directRepo.registerAndResolveDevice(deviceId, fallback, sellerEmail)
            if (devRestrictions != null) {
                sessionStore.deviceCatalogRestrictions = devRestrictions
                if (resolvedName.isNotBlank()) {
                    sessionStore.deviceName = resolvedName
                    return resolvedName
                }
            }
        }
        val body = buildDevicePayloadJson().apply { put("includeToken", true) }
        val httpRes = executeWithFailover("/api/auth/device", "POST", body.toString())
        if (httpRes is ApiResult.Success) {
            val devObj = httpRes.data.optJSONObject("device")
            val serverName = devObj?.optString("deviceName", "")?.trim().orEmpty()
            if (serverName.isNotEmpty()) sessionStore.deviceName = serverName
            val devVisObj = httpRes.data.optJSONObject("deviceCatalogRestrictions")
            if (devVisObj != null) {
                sessionStore.deviceCatalogRestrictions = CatalogRestrictions.fromJsonObject(devVisObj)
            }
            val newToken = httpRes.data.optString("token", "").trim()
            val cur = sessionStore.getSession()
            if (newToken.isNotEmpty() && cur != null) {
                sessionStore.saveSession(cur.copy(token = newToken))
            }
        }
        return sessionStore.deviceName
    }

    suspend fun refreshCurrentSession(): UserSession? {
        val current = sessionStore.getSession() ?: return null
        if (directRepo.isConfigured() && current.id.isNotBlank()) {
            when (val res = directRepo.refreshUserSession(current.id, current.token)) {
                is ApiResult.Success -> {
                    sessionStore.saveSession(res.data)
                    return res.data
                }
                else -> {}
            }
        }
        val meRes = executeWithFailover("/api/auth/me", "GET")
        if (meRes is ApiResult.Success) {
            val obj = meRes.data
            val devVisObj = obj.optJSONObject("deviceCatalogRestrictions")
            if (devVisObj != null) {
                sessionStore.deviceCatalogRestrictions = CatalogRestrictions.fromJsonObject(devVisObj)
            }
            val permsObj = obj.optJSONObject("permissions")
            val updatedPerms = if (permsObj != null) {
                mutableMapOf<String, Boolean>().apply {
                    val keys = permsObj.keys()
                    while (keys.hasNext()) {
                        val k = keys.next()
                        put(k, permsObj.optBoolean(k, false))
                    }
                }
            } else {
                current.permissions
            }
            val allowedArr = obj.optJSONArray("allowedDeviceIds")
            val updatedAllowed = if (allowedArr != null) {
                buildList {
                    for (i in 0 until allowedArr.length()) {
                        val v = allowedArr.optString(i, "").trim()
                        if (v.isNotEmpty()) add(v)
                    }
                }
            } else {
                current.allowedDeviceIds
            }
            val userVisObj = obj.optJSONObject("catalogRestrictions")
            val userVis = if (userVisObj != null) {
                CatalogRestrictions.fromJsonObject(userVisObj)
            } else {
                current.catalogRestrictions
            }
            val updated = current.copy(
                role = obj.optString("role", current.role).ifBlank { current.role },
                permissions = updatedPerms,
                allowedDeviceIds = updatedAllowed,
                catalogRestrictions = userVis,
            )
            sessionStore.saveSession(updated)
            return updated
        }
        return current
    }

    suspend fun login(email: String, password: String): ApiResult<UserSession> {
        // 1. Primary Standalone: Direct MongoDB Atlas
        if (directRepo.isConfigured()) {
            val started = System.currentTimeMillis()
            when (val res = directRepo.login(email, password)) {
                is ApiResult.Success -> {
                    val latency = System.currentTimeMillis() - started
                    markDirectDbActive(latency)
                    sessionStore.saveSession(res.data.session)
                    db.upsertCachedUser(res.data.session, res.data.passwordHash)
                    val (resolvedName, devRestrictions) = directRepo.registerAndResolveDevice(
                        sessionStore.getOrCreateDeviceId(),
                        sessionStore.deviceName,
                        res.data.session.email,
                    )
                    sessionStore.deviceName = resolvedName
                    if (devRestrictions != null) {
                        sessionStore.deviceCatalogRestrictions = devRestrictions
                    }
                    return ApiResult.Success(res.data.session, directDbEndpoint(true, latency))
                }
                is ApiResult.HttpError -> return res // authoritative wrong password / missing user
                is ApiResult.NetworkError -> {
                    // Direct DB unreachable (e.g. ISP internet down) -> try local HTTP or offline cache below
                }
            }
        }

        // 2. Secondary: HTTP Failover Server (Shop PC LAN / Remote Link / Vercel)
        val payload = JSONObject().apply {
            put("email", email.trim())
            put("password", password)
            put("includeToken", true)
            put("device", buildDevicePayloadJson())
        }
        when (val res = executeWithFailover("/api/auth/login", "POST", payload.toString(), requireAuth = false)) {
            is ApiResult.Success -> {
                val root = res.data
                if (!root.optBoolean("success", false)) {
                    return ApiResult.HttpError(401, root.optString("message", "Invalid credentials"))
                }
                val data = root.optJSONObject("data") ?: JSONObject()
                val token = data.optString("token", "")
                if (token.isBlank()) {
                    return ApiResult.HttpError(500, "Server did not return a mobile token.")
                }
                val perms = mutableMapOf<String, Boolean>()
                val permsObj = data.optJSONObject("permissions")
                if (permsObj != null) {
                    val keys = permsObj.keys()
                    while (keys.hasNext()) {
                        val k = keys.next()
                        perms[k] = permsObj.optBoolean(k, false)
                    }
                }
                val allowedDevices = mutableListOf<String>()
                val allowedArr = data.optJSONArray("allowedDeviceIds")
                if (allowedArr != null) {
                    for (i in 0 until allowedArr.length()) {
                        val v = allowedArr.optString(i, "").trim()
                        if (v.isNotEmpty()) allowedDevices.add(v)
                    }
                }
                val devObj = data.optJSONObject("device")
                val resolvedDevName = devObj?.optString("deviceName", "")?.trim().orEmpty()
                if (resolvedDevName.isNotEmpty()) {
                    sessionStore.deviceName = resolvedDevName
                }
                val devVisObj = data.optJSONObject("deviceCatalogRestrictions")
                if (devVisObj != null) {
                    sessionStore.deviceCatalogRestrictions = CatalogRestrictions.fromJsonObject(devVisObj)
                }
                val userVis = CatalogRestrictions.fromJsonObject(data.optJSONObject("catalogRestrictions"))
                val session = UserSession(
                    id = data.optString("id", data.optString("_id", "")),
                    email = data.optString("email", email.trim().lowercase()),
                    role = data.optString("role", "worker"),
                    firstname = data.optString("firstname", ""),
                    lastname = data.optString("lastname", ""),
                    phonenumber = data.optString("phonenumber", ""),
                    token = token,
                    permissions = perms,
                    allowedDeviceIds = allowedDevices,
                    catalogRestrictions = userVis,
                )
                sessionStore.saveSession(session)
                // Store local bcrypt hash (never plaintext) so offline login works later
                val localHash = withContext(Dispatchers.Default) {
                    DirectMongoRepository.hashPassword(password)
                }
                db.upsertCachedUser(session, localHash)
                return ApiResult.Success(session, res.servedBy)
            }
            is ApiResult.HttpError -> return res
            is ApiResult.NetworkError -> {
                // 3. Full Standalone Offline Login via local bcrypt-verified cache!
                val cached = db.findCachedUser(email)
                if (cached != null) {
                    val verified = withContext(Dispatchers.Default) {
                        DirectMongoRepository.verifyPassword(password, cached.passwordHash).first
                    }
                    if (!verified) {
                        return ApiResult.HttpError(401, "Invalid email or password (offline check)")
                    }
                    val offlineSession = UserSession(
                        id = cached.id,
                        email = cached.email,
                        role = cached.role,
                        firstname = cached.firstname,
                        lastname = cached.lastname,
                        token = DirectMongoRepository.DIRECT_SESSION_TOKEN,
                        permissions = cached.permissions,
                        allowedDeviceIds = cached.allowedDeviceIds,
                        catalogRestrictions = cached.catalogRestrictions,
                    )
                    sessionStore.saveSession(offlineSession)
                    _activeServer.value = _activeServer.value.copy(isOnline = false, lastCheckedAt = System.currentTimeMillis())
                    return ApiResult.Success(
                        offlineSession,
                        ServerEndpoint(
                            id = "offline-local",
                            name = "Offline Mode",
                            url = "Local SQLite",
                            type = "offline",
                            priority = 99,
                            enabled = true,
                            isOnline = false,
                        )
                    )
                }
                return ApiResult.NetworkError(
                    "No internet or shop server reachable. Sign in once while online to enable offline login for this account."
                )
            }
        }
    }

    suspend fun syncSuperAdminsForOfflineApproval(): Int {
        if (!directRepo.isConfigured()) return 0
        return when (val res = directRepo.fetchSuperAdminCredentials()) {
            is ApiResult.Success -> {
                for (admin in res.data) {
                    db.upsertCachedUser(admin.session, admin.passwordHash)
                }
                res.data.size
            }
            else -> 0
        }
    }

    // ---- Store Settings & Failover Registry Sync ----

    suspend fun fetchSettingsAndSyncServers(): ApiResult<StoreSettings> {
        if (directRepo.isConfigured()) {
            val started = System.currentTimeMillis()
            when (val res = directRepo.fetchSettings()) {
                is ApiResult.Success -> {
                    val latency = System.currentTimeMillis() - started
                    markDirectDbActive(latency)
                    persistSettingsAndEndpoints(res.data)
                    return ApiResult.Success(res.data, directDbEndpoint(true, latency))
                }
                else -> {}
            }
        }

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
                    timezone = s.optString("timezone", DEFAULT_STORE_TIMEZONE).trim().ifBlank { DEFAULT_STORE_TIMEZONE },
                    storeAddress = s.optString("storeAddress", ""),
                    receiptFooter = s.optString("receiptFooter", "Thank you for your patronage!"),
                    receiptDisclaimer = s.optString("receiptDisclaimer", ""),
                    lowStockThreshold = s.optInt("lowStockThreshold", 10).coerceAtLeast(1),
                    inventoryAlertsEnabled = s.optBoolean("inventoryAlertsEnabled", false),
                    saleAlertsEnabled = s.optBoolean("saleAlertsEnabled", false),
                    alertEmail = s.optString("alertEmail", ""),
                    alertTelegram = s.optString("alertTelegram", ""),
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
                persistSettingsAndEndpoints(settings)
                ApiResult.Success(settings, res.servedBy)
            }
            is ApiResult.HttpError -> res
            is ApiResult.NetworkError -> res
        }
    }

    private fun persistSettingsAndEndpoints(settings: StoreSettings) {
        sessionStore.saveStoreSettings(settings)
        if (settings.serverEndpoints.isNotEmpty()) {
            val localLan = db.getServerEndpoints().firstOrNull { it.id == "lan-auto" }
            val merged = if (localLan != null && settings.serverEndpoints.none { it.url.equals(localLan.url, ignoreCase = true) }) {
                (listOf(localLan) + settings.serverEndpoints).mapIndexed { idx, ep -> ep.copy(priority = idx + 1) }
            } else {
                settings.serverEndpoints.sortedBy { it.priority }.mapIndexed { idx, ep -> ep.copy(priority = idx + 1) }
            }
            db.saveServerEndpoints(merged)
        }
    }

    suspend fun pushServerEndpointsToCloud(endpoints: List<ServerEndpoint>): ApiResult<Boolean> {
        if (directRepo.isConfigured()) {
            val started = System.currentTimeMillis()
            when (val res = directRepo.pushServerEndpoints(endpoints)) {
                is ApiResult.Success -> {
                    val latency = System.currentTimeMillis() - started
                    markDirectDbActive(latency)
                    return ApiResult.Success(true, directDbEndpoint(true, latency))
                }
                else -> {}
            }
        }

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
        if (directRepo.isConfigured()) {
            val started = System.currentTimeMillis()
            when (val res = directRepo.syncCatalog()) {
                is ApiResult.Success -> {
                    val latency = System.currentTimeMillis() - started
                    markDirectDbActive(latency)
                    db.replaceCatalog(res.data)
                    return ApiResult.Success(db.getCatalog(), directDbEndpoint(true, latency))
                }
                else -> {}
            }
        }

        val curSession = sessionStore.getSession()
        val canViewInv = curSession?.isSuperAdmin == true ||
            curSession?.hasPermission("canViewInventory") == true ||
            curSession?.hasPermission("canManageInventory") == true
        val invQuery = if (canViewInv) "?forInventory=1" else ""

        val stockRes = executeWithFailover("/api/stock/list$invQuery")
        if (stockRes !is ApiResult.Success) {
            return when (stockRes) {
                is ApiResult.HttpError -> stockRes
                is ApiResult.NetworkError -> stockRes
            }
        }
        val prodRes = executeWithFailover("/api/products/list$invQuery")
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
                    category = obj.optString("category", "").trim(),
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
                    category = obj.optString("category", "").trim(),
                    barcode = obj.optString("barcode", ""),
                    price = obj.optDouble("productprice", 0.0),
                    availableQuantity = null,
                    weight = obj.optDouble("productweight", 0.0),
                )
            )
        }

        db.replaceCatalog(combined)
        return ApiResult.Success(db.getCatalog(), stockRes.servedBy)
    }

    suspend fun syncCustomers(): ApiResult<List<Customer>> {
        if (directRepo.isConfigured()) {
            val started = System.currentTimeMillis()
            when (val res = directRepo.syncCustomers()) {
                is ApiResult.Success -> {
                    val latency = System.currentTimeMillis() - started
                    markDirectDbActive(latency)
                    db.replaceCustomers(res.data)
                    return ApiResult.Success(res.data, directDbEndpoint(true, latency))
                }
                else -> {}
            }
        }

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
        val restrictions = sessionStore.getEffectiveCatalogRestrictions()

        // 1. Instant local SQLite hit first (works 100% offline & zero latency)
        val local = db.findCatalogByBarcode(code)
        if (local != null) {
            if (restrictions.isHidden(local)) {
                return ApiResult.HttpError(403, "\"${local.name}\" is hidden on this device or account")
            }
            return ApiResult.Success(local)
        }

        // 2. Direct MongoDB Atlas lookup
        if (directRepo.isConfigured()) {
            when (val res = directRepo.lookupBarcode(code)) {
                is ApiResult.Success -> {
                    if (restrictions.isHidden(res.data)) {
                        return ApiResult.HttpError(403, "\"${res.data.name}\" is hidden on this device or account")
                    }
                    return res
                }
                is ApiResult.HttpError -> return res
                is ApiResult.NetworkError -> {}
            }
        }

        // 3. HTTP Failover fallback
        val encoded = URLEncoder.encode(code.trim(), "UTF-8")
        return when (val res = executeWithFailover("/api/inventory/barcode?code=$encoded")) {
            is ApiResult.Success -> {
                val obj = res.data.optJSONObject("item")
                    ?: return ApiResult.HttpError(404, "Barcode not found")
                val item = CatalogItem(
                    id = obj.optString("id", ""),
                    type = obj.optString("type", "Cartons"),
                    name = obj.optString("name", ""),
                    category = obj.optString("category", "").trim(),
                    barcode = obj.optString("barcode", code.trim()),
                    price = obj.optDouble("price", 0.0),
                    availableQuantity = if (obj.isNull("availableQuantity")) null else obj.optDouble("availableQuantity"),
                    weight = obj.optDouble("weight", 0.0),
                )
                if (restrictions.isHidden(item)) {
                    return ApiResult.HttpError(403, "\"${item.name}\" is hidden on this device or account")
                }
                ApiResult.Success(item, res.servedBy)
            }
            is ApiResult.HttpError -> res
            is ApiResult.NetworkError -> res
        }
    }

    suspend fun generateBarcodeForItem(
        itemId: String,
        itemType: String,
        preferredCode: String? = null,
    ): ApiResult<String> {
        // 1. Direct MongoDB Atlas
        if (directRepo.isConfigured()) {
            val started = System.currentTimeMillis()
            when (val res = directRepo.assignBarcodeForItem(itemId, itemType, preferredCode)) {
                is ApiResult.Success -> {
                    val latency = System.currentTimeMillis() - started
                    markDirectDbActive(latency)
                    db.updateItemBarcode(itemId, itemType, res.data)
                    db.deletePendingBarcode(itemId, itemType)
                    return ApiResult.Success(res.data, directDbEndpoint(true, latency))
                }
                is ApiResult.HttpError -> return res
                is ApiResult.NetworkError -> {}
            }
        }

        // 2. HTTP Failover Server
        val payload = JSONObject().apply {
            put("itemId", itemId)
            put("itemType", itemType)
            if (!preferredCode.isNullOrBlank()) {
                put("preferredCode", preferredCode.trim())
            }
        }
        return when (val res = executeWithFailover("/api/inventory/barcode", "POST", payload.toString())) {
            is ApiResult.Success -> {
                val barcode = res.data.optString("barcode", "")
                if (barcode.isBlank()) {
                    ApiResult.HttpError(500, "Server did not return a barcode")
                } else {
                    db.updateItemBarcode(itemId, itemType, barcode)
                    db.deletePendingBarcode(itemId, itemType)
                    ApiResult.Success(barcode, res.servedBy)
                }
            }
            is ApiResult.HttpError -> res
            is ApiResult.NetworkError -> {
                // 3. Full Standalone Offline Barcode Generation! (queues for auto-sync when online)
                val localCode = preferredCode?.takeIf { it.isNotBlank() } ?: run {
                    var candidate = directRepo.generateEan13()
                    var tries = 0
                    while (db.findCatalogByBarcode(candidate) != null && tries < 10) {
                        candidate = directRepo.generateEan13()
                        tries++
                    }
                    candidate
                }
                db.updateItemBarcode(itemId, itemType, localCode)
                db.enqueuePendingBarcode(itemId, itemType, localCode)
                ApiResult.Success(
                    localCode,
                    ServerEndpoint("offline-local", "Offline (Pending Sync)", "Local SQLite", "offline", 99, true, false)
                )
            }
        }
    }

    // ---- Sales Creation (Idempotent for Direct DB, HTTP Failover & Offline Queue Replay) ----

    fun buildSalePayloadJson(
        items: List<CartItem>,
        payments: List<PaymentEntry>,
        discount: Double,
        customerName: String,
        clientRequestId: String,
        offlineSeller: String = "",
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
            if (offlineSeller.isNotBlank()) {
                put("offlineSeller", offlineSeller.trim().lowercase())
            }
        }.toString()
    }

    suspend fun submitRawSalePayload(
        payloadJson: String,
        clientRequestId: String,
    ): ApiResult<SaleCreateResponse> {
        val queuedSeller = runCatching {
            JSONObject(payloadJson).optString("offlineSeller", "").trim().lowercase()
        }.getOrDefault("")
        val sellerEmail = queuedSeller.ifBlank { sessionStore.getSession()?.email ?: "cashier" }
        val deviceId = sessionStore.getOrCreateDeviceId()
        val deviceName = sessionStore.deviceName
        val deviceType = sessionStore.deviceType

        // 1. Primary Standalone: Direct MongoDB Atlas (zero servers needed!)
        if (directRepo.isConfigured()) {
            val started = System.currentTimeMillis()
            when (
                val res = directRepo.createSale(
                    payloadJson = payloadJson,
                    clientRequestId = clientRequestId,
                    sellerEmail = sellerEmail,
                    deviceId = deviceId,
                    deviceName = deviceName,
                    deviceType = deviceType,
                    restrictions = sessionStore.getEffectiveCatalogRestrictions(),
                )
            ) {
                is ApiResult.Success -> {
                    val latency = System.currentTimeMillis() - started
                    markDirectDbActive(latency)
                    return ApiResult.Success(res.data, directDbEndpoint(true, latency))
                }
                is ApiResult.HttpError -> return res // authoritative stock/validation error
                is ApiResult.NetworkError -> {
                    // Direct DB unreachable -> try HTTP backup server (e.g. Shop PC LAN) before queueing offline
                }
            }
        }

        // 2. Secondary: HTTP Failover Server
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
                        replayed = root.optBoolean("replayed", false) || data.optBoolean("idempotentReplay", false),
                    ),
                    res.servedBy
                )
            }
            is ApiResult.HttpError -> res
            is ApiResult.NetworkError -> res
        }
    }

    // ---- Sales History (Direct DB -> HTTP Backup -> Local SQLite Cache) ----

    suspend fun fetchSales(
        dateDMY: String,
        search: String = "",
        deviceFilter: String = "",
        sellerScope: String = "",
    ): ApiResult<Pair<List<SaleHistoryRow>, Double>> {
        val scope = crmOps.resolveSalesScope(
            user = sessionStore.getSession(),
            currentDeviceId = sessionStore.getOrCreateDeviceId(),
            requestedDeviceId = deviceFilter,
            requestedSellerScope = sellerScope,
        )
        if (scope.forbidden) {
            return ApiResult.HttpError(403, "Forbidden: You are not allowed to view that device.")
        }
        val isUnfilteredDefault = search.isBlank() && deviceFilter.isBlank() && sellerScope.isBlank()

        if (directRepo.isConfigured()) {
            val started = System.currentTimeMillis()
            when (val res = directRepo.fetchSales(dateDMY, search, scope.toFilterDocument())) {
                is ApiResult.Success -> {
                    val latency = System.currentTimeMillis() - started
                    markDirectDbActive(latency)
                    if (isUnfilteredDefault) {
                        db.replaceCachedSalesForDate(dateDMY, res.data.first)
                    }
                    return ApiResult.Success(res.data, directDbEndpoint(true, latency))
                }
                else -> {}
            }
        }

        val params = buildString {
            append("?date=").append(URLEncoder.encode(dateDMY, "UTF-8"))
            append("&limit=200")
            if (search.isNotBlank()) {
                append("&search=").append(URLEncoder.encode(search.trim(), "UTF-8"))
            }
            if (deviceFilter.isNotBlank()) {
                append("&deviceId=").append(URLEncoder.encode(deviceFilter.trim(), "UTF-8"))
            }
            if (sellerScope == "mine") {
                append("&scope=mine")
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
                            deviceId = o.optString("deviceId", ""),
                            deviceName = o.optString("deviceName", ""),
                            deviceType = o.optString("deviceType", ""),
                        )
                    )
                }
                if (isUnfilteredDefault) {
                    db.replaceCachedSalesForDate(dateDMY, list)
                }
                ApiResult.Success(list to totalAmount, res.servedBy)
            }
            is ApiResult.HttpError -> res
            is ApiResult.NetworkError -> {
                val cached = db.getCachedSalesForDate(dateDMY, search).filter { scope.matchesRow(it) }
                val total = roundCurrency(cached.sumOf { it.productTotal })
                ApiResult.Success(
                    cached to total,
                    ServerEndpoint("offline-local", "Offline Cache", "Local SQLite", "offline", 99, true, false)
                )
            }
        }
    }

    suspend fun pushMoniepointPayment(
        amount: Double,
        terminalId: String,
        reference: String,
    ): ApiResult<MoniepointPushResult> {
        val body = JSONObject().apply {
            put("amount", roundCurrency(amount))
            if (terminalId.isNotBlank()) put("terminalId", terminalId.trim())
            if (reference.isNotBlank()) put("reference", reference.trim())
        }.toString()

        return when (val res = executeWithFailover("/api/payments/moniepoint/push", method = "POST", jsonBody = body)) {
            is ApiResult.Success -> {
                val data = res.data.optJSONObject("data") ?: JSONObject()
                ApiResult.Success(
                    MoniepointPushResult(
                        reference = data.optString("reference", reference),
                        terminalId = data.optString("terminalId", terminalId),
                        amount = data.optDouble("amount", amount),
                        status = data.optString("status", "PENDING"),
                        message = res.data.optString("message", "Prompt sent to Moniepoint terminal"),
                    ),
                    res.servedBy,
                )
            }
            is ApiResult.HttpError -> res
            is ApiResult.NetworkError -> res
        }
    }

    suspend fun checkMoniepointPaymentStatus(reference: String): ApiResult<MoniepointPushResult> {
        val encoded = URLEncoder.encode(reference.trim(), "UTF-8")
        return when (val res = executeWithFailover("/api/payments/moniepoint/status?reference=$encoded", method = "GET")) {
            is ApiResult.Success -> {
                val data = res.data.optJSONObject("data") ?: JSONObject()
                ApiResult.Success(
                    MoniepointPushResult(
                        reference = data.optString("reference", reference),
                        terminalId = data.optString("terminalId", ""),
                        amount = data.optDouble("amount", 0.0),
                        status = data.optString("status", "PENDING"),
                        message = data.optString("message", ""),
                        maskedPan = data.optString("maskedPan", ""),
                        cardType = data.optString("cardType", ""),
                    ),
                    res.servedBy,
                )
            }
            is ApiResult.HttpError -> res
            is ApiResult.NetworkError -> res
        }
    }

    companion object {
        fun isValidHttpUrl(rawUrl: String): Boolean {
            val clean = rawUrl.trim()
            if (clean.isEmpty()) return false
            val parsed = clean.toHttpUrlOrNull() ?: return false
            return (parsed.scheme == "http" || parsed.scheme == "https") && parsed.host.isNotBlank()
        }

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
