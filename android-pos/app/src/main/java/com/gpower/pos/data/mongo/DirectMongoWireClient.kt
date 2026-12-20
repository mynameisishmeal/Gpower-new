package com.gpower.pos.data.mongo

import okhttp3.OkHttpClient
import okhttp3.Request
import org.bson.BsonArray
import org.bson.BsonBinary
import org.bson.BsonBinaryReader
import org.bson.BsonBinaryWriter
import org.bson.BsonBoolean
import org.bson.BsonDocument
import org.bson.BsonInt32
import org.bson.BsonInt64
import org.bson.BsonString
import org.bson.BsonValue
import org.bson.codecs.BsonDocumentCodec
import org.bson.codecs.DecoderContext
import org.bson.codecs.EncoderContext
import org.bson.io.BasicOutputBuffer
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.DataInputStream
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URLDecoder
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import javax.crypto.Mac
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec
import javax.net.ssl.SNIHostName
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

data class MongoHost(val host: String, val port: Int = 27017)

data class MongoConnectionConfig(
    val isSrv: Boolean,
    val srvHost: String = "",
    val hosts: List<MongoHost>,
    val database: String,
    val username: String,
    val password: String,
    val authSource: String = "admin",
    val useTls: Boolean = true,
    val replicaSet: String = "",
)

class MongoCommandException(
    val code: Int,
    override val message: String,
    val rawDoc: BsonDocument? = null,
) : Exception(message)

/**
 * Pure-Kotlin, Android-safe MongoDB Wire Protocol (OP_MSG / opcode 2013) client with:
 * - TLS 1.2/1.3 + SNI (required by MongoDB Atlas shards)
 * - RFC 5802 SCRAM-SHA-256 authentication (with SCRAM-SHA-1 fallback)
 * - Automatic replica-set Primary discovery & transparent failover/reconnect
 * - Optional `mongodb+srv://` resolution over DNS-over-HTTPS (zero `javax.naming` dependency)
 * - Full cursor `getMore` draining so collections with >101 documents are never truncated
 *
 * Designed specifically for Android ART (API 28–37) without `javax.naming`, `JMX`, or Netty bloat.
 */
class DirectMongoWireClient(
    private val uriProvider: () -> String,
    private val connectTimeoutMs: Int = 6_000,
    private val readTimeoutMs: Int = 15_000,
) {
    private val codec = BsonDocumentCodec()
    private val requestCounter = AtomicInteger(1)
    private val random = SecureRandom()
    private val lock = Any()

    private val dohClient = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(5, TimeUnit.SECONDS)
        .build()

    private var activeUri: String = ""
    private var parsedConfig: MongoConnectionConfig? = null
    private var resolvedHosts: List<MongoHost> = emptyList()
    private var lastPrimaryHost: MongoHost? = null

    private var socket: Socket? = null
    private var input: DataInputStream? = null
    private var output: BufferedOutputStream? = null
    private var lastUsedAtMs: Long = 0L

    fun isConfigured(): Boolean {
        val uri = uriProvider().trim()
        return uri.startsWith("mongodb://") || uri.startsWith("mongodb+srv://")
    }

    fun getDatabaseName(): String = synchronized(lock) {
        val cfg = getOrParseConfig() ?: return "mfvpos"
        cfg.database
    }

    fun close() {
        synchronized(lock) {
            closeSocketLocked()
        }
    }

    private fun closeSocketLocked() {
        runCatching { output?.close() }
        runCatching { input?.close() }
        runCatching { socket?.close() }
        output = null
        input = null
        socket = null
    }

    private fun getOrParseConfig(): MongoConnectionConfig? {
        val raw = uriProvider().trim()
        if (raw.isEmpty()) return null
        if (raw == activeUri && parsedConfig != null) return parsedConfig
        val parsed = parseMongoUri(raw) ?: return null
        closeSocketLocked()
        activeUri = raw
        parsedConfig = parsed
        resolvedHosts = if (parsed.isSrv) emptyList() else parsed.hosts
        lastPrimaryHost = null
        return parsed
    }

    /**
     * Executes a single MongoDB database command over OP_MSG with automatic primary discovery,
     * idle socket refresh, and one transparent reconnect retry on transient socket / primary errors.
     */
    fun runCommand(command: BsonDocument, dbName: String? = null): BsonDocument {
        synchronized(lock) {
            val cfg = getOrParseConfig()
                ?: throw IOException("Direct MongoDB URI is not configured")
            val targetDb = dbName?.takeIf { it.isNotBlank() } ?: cfg.database
            val cmdWithDb = BsonDocument()
            for ((k, v) in command) {
                cmdWithDb.append(k, v)
            }
            if (!cmdWithDb.containsKey("\$db")) {
                cmdWithDb.append("\$db", BsonString(targetDb))
            }

            var lastErr: Exception? = null
            val readOnly = isReadOnlyCommand(cmdWithDb)
            for (attempt in 0 until 2) {
                var bytesWritten = false
                try {
                    ensureConnectedLocked(cfg)
                    val response = sendOpMsgLocked(cmdWithDb) { bytesWritten = true }
                    lastUsedAtMs = System.currentTimeMillis()

                    val ok = response.getNumber("ok", BsonInt32(0)).doubleValue()
                    if (ok >= 1.0) {
                        return response
                    }

                    val code = response.getNumber("code", BsonInt32(-1)).intValue()
                    val errmsg = response.getString("errmsg", BsonString("MongoDB command failed (code $code)")).value
                    // Retryable topology errors guarantee MongoDB did NOT execute the command
                    if (attempt == 0 && isRetryableTopologyCode(code)) {
                        closeSocketLocked()
                        lastPrimaryHost = null
                        continue
                    }
                    throw MongoCommandException(code, errmsg, response)
                } catch (e: MongoCommandException) {
                    throw e
                } catch (e: Exception) {
                    lastErr = e
                    closeSocketLocked()
                    // NEVER blindly retry a non-idempotent write after bytes were already written to the socket
                    if (attempt == 0 && (!bytesWritten || readOnly)) {
                        lastPrimaryHost = null
                        continue
                    }
                    break
                }
            }
            throw IOException("MongoDB connection failed: ${lastErr?.message ?: "unreachable"}", lastErr)
        }
    }

    /**
     * Runs a `find` command and drains all batches via `getMore` so >101-document collections
     * are returned completely.
     */
    fun findAll(
        collection: String,
        filter: BsonDocument = BsonDocument(),
        projection: BsonDocument? = null,
        sort: BsonDocument? = null,
        limit: Int = 0,
        collation: BsonDocument? = null,
    ): List<BsonDocument> {
        val batch = if (limit in 1..5000) limit else 5000
        val cmd = BsonDocument("find", BsonString(collection))
            .append("filter", filter)
            .append("batchSize", BsonInt32(batch))
        if (projection != null) cmd.append("projection", projection)
        if (sort != null) cmd.append("sort", sort)
        if (limit > 0) cmd.append("limit", BsonInt32(limit))
        if (collation != null) cmd.append("collation", collation)

        val resp = runCommand(cmd)
        val cursor = resp.getDocument("cursor", BsonDocument())
        val results = mutableListOf<BsonDocument>()

        fun appendBatch(batchVal: BsonValue?) {
            if (batchVal != null && batchVal.isArray) {
                for (item in batchVal.asArray()) {
                    if (item.isDocument) results.add(item.asDocument())
                }
            }
        }

        appendBatch(cursor["firstBatch"])
        var cursorId = cursor.getNumber("id", BsonInt64(0L)).longValue()

        while (cursorId != 0L && (limit <= 0 || results.size < limit)) {
            val getMore = BsonDocument("getMore", BsonInt64(cursorId))
                .append("collection", BsonString(collection))
                .append("batchSize", BsonInt32(5000))
            val moreResp = runCommand(getMore)
            val moreCursor = moreResp.getDocument("cursor", BsonDocument())
            appendBatch(moreCursor["nextBatch"])
            cursorId = moreCursor.getNumber("id", BsonInt64(0L)).longValue()
        }

        if (cursorId != 0L) {
            runCatching {
                runCommand(
                    BsonDocument("killCursors", BsonString(collection))
                        .append("cursors", BsonArray(listOf(BsonInt64(cursorId))))
                )
            }
        }

        return if (limit > 0 && results.size > limit) results.take(limit) else results
    }

    /**
     * Runs a server-side MongoDB aggregation pipeline and drains cursor batches.
     * Essential for fast, low-bandwidth Dashboard & Analytics queries across large sales collections.
     */
    fun aggregate(
        collection: String,
        pipeline: List<BsonDocument>,
    ): List<BsonDocument> {
        val cmd = BsonDocument("aggregate", BsonString(collection))
            .append("pipeline", BsonArray(pipeline))
            .append("cursor", BsonDocument("batchSize", BsonInt32(5000)))

        val resp = runCommand(cmd)
        val cursor = resp.getDocument("cursor", BsonDocument())
        val results = mutableListOf<BsonDocument>()

        fun appendBatch(batchVal: BsonValue?) {
            if (batchVal != null && batchVal.isArray) {
                for (item in batchVal.asArray()) {
                    if (item.isDocument) results.add(item.asDocument())
                }
            }
        }

        appendBatch(cursor["firstBatch"])
        var cursorId = cursor.getNumber("id", BsonInt64(0L)).longValue()

        while (cursorId != 0L) {
            val getMore = BsonDocument("getMore", BsonInt64(cursorId))
                .append("collection", BsonString(collection))
                .append("batchSize", BsonInt32(5000))
            val moreResp = runCommand(getMore)
            val moreCursor = moreResp.getDocument("cursor", BsonDocument())
            appendBatch(moreCursor["nextBatch"])
            cursorId = moreCursor.getNumber("id", BsonInt64(0L)).longValue()
        }
        return results
    }

    fun countDocuments(
        collection: String,
        filter: BsonDocument = BsonDocument(),
    ): Int {
        val resp = runCommand(
            BsonDocument("count", BsonString(collection))
                .append("query", filter)
        )
        return resp.getNumber("n", BsonInt32(0)).intValue()
    }

    fun findOne(
        collection: String,
        filter: BsonDocument,
        projection: BsonDocument? = null,
        sort: BsonDocument? = null,
        collation: BsonDocument? = null,
    ): BsonDocument? {
        return findAll(
            collection = collection,
            filter = filter,
            projection = projection,
            sort = sort,
            limit = 1,
            collation = collation,
        ).firstOrNull()
    }

    private fun buildHelloCommand(cfg: MongoConnectionConfig): BsonDocument {
        val doc = BsonDocument("hello", BsonInt32(1))
            .append("\$db", BsonString("admin"))
        if (cfg.username.isNotBlank()) {
            doc.append("saslSupportedMechs", BsonString("${cfg.authSource}.${cfg.username}"))
        }
        return doc
    }

    private fun extractSupportedMechs(helloResp: BsonDocument): Set<String> {
        val arr = helloResp["saslSupportedMechs"]?.takeIf { it.isArray }?.asArray() ?: return emptySet()
        return arr.mapNotNull { if (it.isString) it.asString().value else null }.toSet()
    }

    private fun ensureConnectedLocked(cfg: MongoConnectionConfig) {
        val idleMs = System.currentTimeMillis() - lastUsedAtMs
        val current = socket
        if (current != null && current.isConnected && !current.isClosed && idleMs < 90_000L) {
            return
        }
        closeSocketLocked()

        val hosts = resolveHostsLocked(cfg)
        if (hosts.isEmpty()) {
            throw IOException("No MongoDB hosts resolved from connection URI")
        }

        val orderedCandidates = buildList {
            lastPrimaryHost?.let { add(it) }
            for (h in hosts) {
                if (h != lastPrimaryHost) add(h)
            }
        }

        var lastError: Exception? = null
        for (candidate in orderedCandidates) {
            try {
                openSocketLocked(candidate, cfg.useTls)
                val helloResp = sendOpMsgLocked(buildHelloCommand(cfg))
                val isPrimary = helloResp.getBoolean("isWritablePrimary", BsonBoolean.FALSE).value ||
                    helloResp.getBoolean("ismaster", BsonBoolean.FALSE).value

                if (!isPrimary && helloResp.containsKey("primary") && helloResp["primary"]!!.isString) {
                    val primaryStr = helloResp.getString("primary").value
                    val primaryHost = parseHostPort(primaryStr)
                    if (primaryHost != null && primaryHost != candidate) {
                        closeSocketLocked()
                        openSocketLocked(primaryHost, cfg.useTls)
                        val pHello = sendOpMsgLocked(buildHelloCommand(cfg))
                        val confirmed = pHello.getBoolean("isWritablePrimary", BsonBoolean.FALSE).value ||
                            pHello.getBoolean("ismaster", BsonBoolean.FALSE).value
                        if (!confirmed) {
                            closeSocketLocked()
                            continue
                        }
                        authenticateLocked(cfg, extractSupportedMechs(pHello))
                        lastPrimaryHost = primaryHost
                        lastUsedAtMs = System.currentTimeMillis()
                        return
                    }
                    closeSocketLocked()
                    continue
                }

                if (!isPrimary) {
                    closeSocketLocked()
                    continue
                }

                authenticateLocked(cfg, extractSupportedMechs(helloResp))
                lastPrimaryHost = candidate
                lastUsedAtMs = System.currentTimeMillis()
                return
            } catch (e: Exception) {
                lastError = e
                closeSocketLocked()
            }
        }

        if (cfg.isSrv) {
            // Clear cached SRV hosts so the next reconnect re-resolves Atlas topology if hosts rotated
            resolvedHosts = emptyList()
        }
        throw IOException("Could not connect to MongoDB primary: ${lastError?.message ?: "all hosts unreachable"}", lastError)
    }

    private fun resolveHostsLocked(cfg: MongoConnectionConfig): List<MongoHost> {
        if (!cfg.isSrv) return cfg.hosts
        if (resolvedHosts.isNotEmpty()) return resolvedHosts

        // Resolve mongodb+srv:// via DNS-over-HTTPS (Cloudflare primary, Google DNS fallback)
        val dohEndpoints = listOf(
            "https://cloudflare-dns.com/dns-query?name=_mongodb._tcp.${cfg.srvHost}&type=SRV",
            "https://dns.google/resolve?name=_mongodb._tcp.${cfg.srvHost}&type=SRV",
        )
        var lastErr: Exception? = null
        for (url in dohEndpoints) {
            try {
                val req = Request.Builder()
                    .url(url)
                    .header("Accept", "application/dns-json")
                    .get()
                    .build()
                dohClient.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) throw IOException("SRV DNS lookup failed (HTTP ${resp.code})")
                    val root = JSONObject(resp.body?.string().orEmpty())
                    val answers = root.optJSONArray("Answer") ?: throw IOException("No SRV records found for ${cfg.srvHost}")
                    val hosts = mutableListOf<MongoHost>()
                    for (i in 0 until answers.length()) {
                        val data = answers.optJSONObject(i)?.optString("data", "").orEmpty().trim()
                        // SRV data format: "<priority> <weight> <port> <target.>"
                        val parts = data.split(Regex("\\s+"))
                        if (parts.size >= 4) {
                            val port = parts[2].toIntOrNull() ?: 27017
                            val target = parts[3].trimEnd('.')
                            if (target.isNotBlank()) {
                                hosts.add(MongoHost(target, port))
                            }
                        }
                    }
                    if (hosts.isEmpty()) throw IOException("Empty SRV host list for ${cfg.srvHost}")
                    resolvedHosts = hosts
                    return hosts
                }
            } catch (e: Exception) {
                lastErr = e
            }
        }
        throw IOException("SRV DNS resolution failed for ${cfg.srvHost}: ${lastErr?.message ?: "unreachable"}", lastErr)
    }

    private fun openSocketLocked(host: MongoHost, useTls: Boolean) {
        val sock: Socket = if (useTls) {
            val factory = SSLSocketFactory.getDefault() as SSLSocketFactory
            val ssl = factory.createSocket() as SSLSocket
            val params = ssl.sslParameters
            params.serverNames = listOf(SNIHostName(host.host))
            params.endpointIdentificationAlgorithm = "HTTPS"
            ssl.sslParameters = params
            ssl.connect(InetSocketAddress(host.host, host.port), connectTimeoutMs)
            ssl.soTimeout = readTimeoutMs
            ssl.startHandshake()
            ssl
        } else {
            Socket().apply {
                connect(InetSocketAddress(host.host, host.port), connectTimeoutMs)
                soTimeout = readTimeoutMs
            }
        }
        socket = sock
        input = DataInputStream(BufferedInputStream(sock.getInputStream(), 32 * 1024))
        output = BufferedOutputStream(sock.getOutputStream(), 16 * 1024)
    }

    private fun authenticateLocked(cfg: MongoConnectionConfig, supportedMechs: Set<String> = emptySet()) {
        if (cfg.username.isBlank()) return
        val preferSha1 = supportedMechs.isNotEmpty() &&
            "SCRAM-SHA-256" !in supportedMechs &&
            "SCRAM-SHA-1" in supportedMechs

        if (preferSha1) {
            authenticateScramSha1Locked(cfg)
            return
        }

        try {
            authenticateScramSha256Locked(cfg)
        } catch (e: MongoCommandException) {
            // Fallback to SCRAM-SHA-1 if user only has SCRAM-SHA-1 credentials or server rejects SHA-256
            if (e.code == 334 || e.code == 18 || e.code == 8000 || e.message.contains("SCRAM-SHA-256", ignoreCase = true)) {
                authenticateScramSha1Locked(cfg)
            } else {
                throw e
            }
        }
    }

    private fun authenticateScramSha256Locked(cfg: MongoConnectionConfig) {
        val escapedUser = cfg.username.replace("=", "=3D").replace(",", "=2C")
        val nonceBytes = ByteArray(24).also { random.nextBytes(it) }
        val clientNonce = Base64.getEncoder().encodeToString(nonceBytes)
        val clientFirstBare = "n=$escapedUser,r=$clientNonce"
        val clientFirstMsg = "n,,$clientFirstBare"

        val startCmd = BsonDocument("saslStart", BsonInt32(1))
            .append("mechanism", BsonString("SCRAM-SHA-256"))
            .append("payload", BsonBinary(clientFirstMsg.toByteArray(Charsets.UTF_8)))
            .append("autoAuthorize", BsonInt32(1))
            .append("options", BsonDocument("skipEmptyExchange", BsonBoolean.TRUE))
            .append("\$db", BsonString(cfg.authSource))

        val startResp = sendOpMsgLocked(startCmd)
        checkAuthOk(startResp)

        val convId = startResp["conversationId"]
            ?: throw IOException("Missing SCRAM conversationId")
        val serverFirstStr = String(startResp.getBinary("payload").data, Charsets.UTF_8)
        val fields = parseScramFields(serverFirstStr)
        val serverNonce = fields["r"] ?: throw IOException("Missing SCRAM server nonce")
        val saltB64 = fields["s"] ?: throw IOException("Missing SCRAM salt")
        val iterations = fields["i"]?.toIntOrNull() ?: throw IOException("Missing SCRAM iteration count")

        if (!serverNonce.startsWith(clientNonce)) {
            throw IOException("SCRAM server nonce mismatch")
        }

        val saltBytes = Base64.getDecoder().decode(saltB64)
        val saltedPassword = pbkdf2(cfg.password, saltBytes, iterations, "PBKDF2WithHmacSHA256", 256)
        val clientKey = hmac(saltedPassword, "Client Key".toByteArray(Charsets.UTF_8), "HmacSHA256")
        val storedKey = digest(clientKey, "SHA-256")

        val clientFinalWithoutProof = "c=biws,r=$serverNonce"
        val authMessage = "$clientFirstBare,$serverFirstStr,$clientFinalWithoutProof"
        val clientSignature = hmac(storedKey, authMessage.toByteArray(Charsets.UTF_8), "HmacSHA256")
        val clientProof = xorBytes(clientKey, clientSignature)
        val clientFinalMsg = "$clientFinalWithoutProof,p=${Base64.getEncoder().encodeToString(clientProof)}"

        val serverKey = hmac(saltedPassword, "Server Key".toByteArray(Charsets.UTF_8), "HmacSHA256")
        val expectedServerSig = Base64.getEncoder().encodeToString(
            hmac(serverKey, authMessage.toByteArray(Charsets.UTF_8), "HmacSHA256")
        )

        val contCmd = BsonDocument("saslContinue", BsonInt32(1))
            .append("conversationId", convId)
            .append("payload", BsonBinary(clientFinalMsg.toByteArray(Charsets.UTF_8)))
            .append("\$db", BsonString(cfg.authSource))

        val contResp = sendOpMsgLocked(contCmd)
        checkAuthOk(contResp)

        val serverFinalStr = String(contResp.getBinary("payload").data, Charsets.UTF_8)
        val finalFields = parseScramFields(serverFinalStr)
        if (finalFields["v"] != expectedServerSig) {
            throw IOException("SCRAM-SHA-256 server signature verification failed")
        }

        if (!contResp.getBoolean("done", BsonBoolean.FALSE).value) {
            val finishCmd = BsonDocument("saslContinue", BsonInt32(1))
                .append("conversationId", convId)
                .append("payload", BsonBinary(ByteArray(0)))
                .append("\$db", BsonString(cfg.authSource))
            val finishResp = sendOpMsgLocked(finishCmd)
            checkAuthOk(finishResp)
        }
    }

    private fun authenticateScramSha1Locked(cfg: MongoConnectionConfig) {
        val escapedUser = cfg.username.replace("=", "=3D").replace(",", "=2C")
        val nonceBytes = ByteArray(24).also { random.nextBytes(it) }
        val clientNonce = Base64.getEncoder().encodeToString(nonceBytes)
        val clientFirstBare = "n=$escapedUser,r=$clientNonce"
        val clientFirstMsg = "n,,$clientFirstBare"

        val startCmd = BsonDocument("saslStart", BsonInt32(1))
            .append("mechanism", BsonString("SCRAM-SHA-1"))
            .append("payload", BsonBinary(clientFirstMsg.toByteArray(Charsets.UTF_8)))
            .append("autoAuthorize", BsonInt32(1))
            .append("\$db", BsonString(cfg.authSource))

        val startResp = sendOpMsgLocked(startCmd)
        checkAuthOk(startResp)

        val convId = startResp["conversationId"]
            ?: throw IOException("Missing SCRAM-SHA-1 conversationId")
        val serverFirstStr = String(startResp.getBinary("payload").data, Charsets.UTF_8)
        val fields = parseScramFields(serverFirstStr)
        val serverNonce = fields["r"] ?: throw IOException("Missing SCRAM server nonce")
        val saltB64 = fields["s"] ?: throw IOException("Missing SCRAM salt")
        val iterations = fields["i"]?.toIntOrNull() ?: throw IOException("Missing SCRAM iterations")

        if (!serverNonce.startsWith(clientNonce)) {
            throw IOException("SCRAM-SHA-1 server nonce mismatch")
        }

        val md5Password = hexMd5("${cfg.username}:mongo:${cfg.password}")
        val saltBytes = Base64.getDecoder().decode(saltB64)
        val saltedPassword = pbkdf2(md5Password, saltBytes, iterations, "PBKDF2WithHmacSHA1", 160)
        val clientKey = hmac(saltedPassword, "Client Key".toByteArray(Charsets.UTF_8), "HmacSHA1")
        val storedKey = digest(clientKey, "SHA-1")

        val clientFinalWithoutProof = "c=biws,r=$serverNonce"
        val authMessage = "$clientFirstBare,$serverFirstStr,$clientFinalWithoutProof"
        val clientSignature = hmac(storedKey, authMessage.toByteArray(Charsets.UTF_8), "HmacSHA1")
        val clientProof = xorBytes(clientKey, clientSignature)
        val clientFinalMsg = "$clientFinalWithoutProof,p=${Base64.getEncoder().encodeToString(clientProof)}"

        val serverKey = hmac(saltedPassword, "Server Key".toByteArray(Charsets.UTF_8), "HmacSHA1")
        val expectedServerSig = Base64.getEncoder().encodeToString(
            hmac(serverKey, authMessage.toByteArray(Charsets.UTF_8), "HmacSHA1")
        )

        val contCmd = BsonDocument("saslContinue", BsonInt32(1))
            .append("conversationId", convId)
            .append("payload", BsonBinary(clientFinalMsg.toByteArray(Charsets.UTF_8)))
            .append("\$db", BsonString(cfg.authSource))

        val contResp = sendOpMsgLocked(contCmd)
        checkAuthOk(contResp)

        val serverFinalStr = String(contResp.getBinary("payload").data, Charsets.UTF_8)
        val finalFields = parseScramFields(serverFinalStr)
        if (finalFields["v"] != expectedServerSig) {
            throw IOException("SCRAM-SHA-1 server signature verification failed")
        }

        if (!contResp.getBoolean("done", BsonBoolean.FALSE).value) {
            val finishCmd = BsonDocument("saslContinue", BsonInt32(1))
                .append("conversationId", convId)
                .append("payload", BsonBinary(ByteArray(0)))
                .append("\$db", BsonString(cfg.authSource))
            val finishResp = sendOpMsgLocked(finishCmd)
            checkAuthOk(finishResp)
        }
    }

    private fun checkAuthOk(resp: BsonDocument) {
        val ok = resp.getNumber("ok", BsonInt32(0)).doubleValue()
        if (ok < 1.0) {
            val code = resp.getNumber("code", BsonInt32(-1)).intValue()
            val msg = resp.getString("errmsg", BsonString("MongoDB authentication failed")).value
            throw MongoCommandException(code, msg, resp)
        }
    }

    private fun sendOpMsgLocked(
        doc: BsonDocument,
        onBeforeWrite: (() -> Unit)? = null,
    ): BsonDocument {
        val out = output ?: throw IOException("Socket output not initialized")
        val inp = input ?: throw IOException("Socket input not initialized")

        val bsonBuf = BasicOutputBuffer()
        BsonBinaryWriter(bsonBuf).use { writer ->
            codec.encode(writer, doc, EncoderContext.builder().build())
        }
        val bodyBytes = bsonBuf.toByteArray()
        val reqId = requestCounter.getAndIncrement()

        // 16-byte MsgHeader + 4-byte flagBits + 1-byte sectionKind (0) + BSON document bytes
        val totalLength = 16 + 4 + 1 + bodyBytes.size
        val header = ByteBuffer.allocate(21).order(ByteOrder.LITTLE_ENDIAN)
        header.putInt(totalLength)
        header.putInt(reqId)
        header.putInt(0) // responseTo
        header.putInt(OP_MSG)
        header.putInt(0) // flagBits
        header.put(0.toByte()) // section kind 0 (Body)

        onBeforeWrite?.invoke()
        out.write(header.array())
        out.write(bodyBytes)
        out.flush()

        // Read 16-byte response header
        val respHeaderBytes = ByteArray(16)
        inp.readFully(respHeaderBytes)
        val respHeader = ByteBuffer.wrap(respHeaderBytes).order(ByteOrder.LITTLE_ENDIAN)
        val respLength = respHeader.int
        respHeader.int // requestID
        respHeader.int // responseTo
        val respOpCode = respHeader.int

        if (respLength < 21 || respLength > MAX_RESPONSE_BYTES) {
            throw IOException("Invalid MongoDB response length: $respLength")
        }
        if (respOpCode != OP_MSG) {
            throw IOException("Unexpected MongoDB wire opcode: $respOpCode")
        }

        val payloadBytes = ByteArray(respLength - 16)
        inp.readFully(payloadBytes)
        val payloadBuf = ByteBuffer.wrap(payloadBytes).order(ByteOrder.LITTLE_ENDIAN)
        payloadBuf.int // flagBits

        while (payloadBuf.hasRemaining()) {
            val sectionKind = payloadBuf.get().toInt() and 0xFF
            if (sectionKind == 0) {
                val docStart = payloadBuf.position()
                val docLen = payloadBuf.getInt(docStart)
                val slice = ByteBuffer.wrap(payloadBytes, docStart, docLen).order(ByteOrder.LITTLE_ENDIAN)
                val decoded = BsonBinaryReader(slice).use { reader ->
                    codec.decode(reader, DecoderContext.builder().build())
                }
                return decoded
            } else if (sectionKind == 1) {
                val seqSize = payloadBuf.int
                payloadBuf.position(payloadBuf.position() + seqSize - 4)
            } else {
                throw IOException("Unsupported OP_MSG section kind: $sectionKind")
            }
        }
        throw IOException("Empty OP_MSG response from MongoDB")
    }

    private fun parseScramFields(msg: String): Map<String, String> {
        val map = mutableMapOf<String, String>()
        for (part in msg.split(',')) {
            val eq = part.indexOf('=')
            if (eq > 0) {
                map[part.substring(0, eq)] = part.substring(eq + 1)
            }
        }
        return map
    }

    private fun pbkdf2(password: String, salt: ByteArray, iterations: Int, algo: String, keyBits: Int): ByteArray {
        val spec = PBEKeySpec(password.toCharArray(), salt, iterations, keyBits)
        return SecretKeyFactory.getInstance(algo).generateSecret(spec).encoded
    }

    private fun hmac(key: ByteArray, data: ByteArray, algo: String): ByteArray {
        val mac = Mac.getInstance(algo)
        mac.init(SecretKeySpec(key, algo))
        return mac.doFinal(data)
    }

    private fun digest(data: ByteArray, algo: String): ByteArray {
        return MessageDigest.getInstance(algo).digest(data)
    }

    private fun hexMd5(input: String): String {
        val bytes = MessageDigest.getInstance("MD5").digest(input.toByteArray(Charsets.UTF_8))
        return bytes.joinToString("") { "%02x".format(it) }
    }

    private fun xorBytes(a: ByteArray, b: ByteArray): ByteArray {
        val out = ByteArray(a.size)
        for (i in a.indices) {
            out[i] = (a[i].toInt() xor b[i].toInt()).toByte()
        }
        return out
    }

    private fun isRetryableTopologyCode(code: Int): Boolean {
        return code == 10107 || // NotWritablePrimary
            code == 13435 ||    // NotPrimaryNoSecondaryOk
            code == 13436 ||    // NotPrimaryOrSecondary
            code == 189 ||      // PrimarySteppedDown
            code == 91 ||       // ShutdownInProgress
            code == 11600 ||    // InterruptedAtShutdown
            code == 11602       // InterruptedDueToReplStateChange
    }

    companion object {
        private const val OP_MSG = 2013
        private const val MAX_RESPONSE_BYTES = 48 * 1024 * 1024
        private val IDEMPOTENT_READ_COMMANDS = setOf(
            "find",
            "aggregate",
            "count",
            "distinct",
            "ping",
            "hello",
            "ismaster",
            "killCursors",
        )

        fun isReadOnlyCommand(command: BsonDocument): Boolean {
            val first = command.firstKey ?: return false
            return first in IDEMPOTENT_READ_COMMANDS
        }

        fun parseHostPort(raw: String): MongoHost? {
            val clean = raw.trim()
            if (clean.isEmpty()) return null
            val idx = clean.lastIndexOf(':')
            return if (idx > 0) {
                val h = clean.substring(0, idx)
                val p = clean.substring(idx + 1).toIntOrNull() ?: 27017
                MongoHost(h, p)
            } else {
                MongoHost(clean, 27017)
            }
        }

        fun parseMongoUri(rawUri: String): MongoConnectionConfig? {
            val uri = rawUri.trim()
            val isSrv = uri.startsWith("mongodb+srv://")
            val isStd = uri.startsWith("mongodb://")
            if (!isSrv && !isStd) return null

            val withoutScheme = uri.substringAfter("://")
            val queryIdx = withoutScheme.indexOf('?')
            val beforeQuery = if (queryIdx >= 0) withoutScheme.substring(0, queryIdx) else withoutScheme
            val queryStr = if (queryIdx >= 0) withoutScheme.substring(queryIdx + 1) else ""

            val atIdx = beforeQuery.lastIndexOf('@')
            val userInfo = if (atIdx >= 0) beforeQuery.substring(0, atIdx) else ""
            val hostAndPath = if (atIdx >= 0) beforeQuery.substring(atIdx + 1) else beforeQuery

            val slashIdx = hostAndPath.indexOf('/')
            val hostsPart = if (slashIdx >= 0) hostAndPath.substring(0, slashIdx) else hostAndPath
            val dbPart = if (slashIdx >= 0) hostAndPath.substring(slashIdx + 1).trim() else ""
            val database = dbPart.ifBlank { "mfvpos" }

            var username = ""
            var password = ""
            if (userInfo.isNotEmpty()) {
                val colonIdx = userInfo.indexOf(':')
                if (colonIdx >= 0) {
                    username = urlDecode(userInfo.substring(0, colonIdx))
                    password = urlDecode(userInfo.substring(colonIdx + 1))
                } else {
                    username = urlDecode(userInfo)
                }
            }

            val queryParams = mutableMapOf<String, String>()
            if (queryStr.isNotEmpty()) {
                for (pair in queryStr.split('&')) {
                    val eq = pair.indexOf('=')
                    if (eq > 0) {
                        val k = pair.substring(0, eq).trim().lowercase()
                        val v = urlDecode(pair.substring(eq + 1).trim())
                        queryParams[k] = v
                    }
                }
            }

            val authSource = queryParams["authsource"]?.ifBlank { "admin" } ?: "admin"
            val useTls = when {
                queryParams["tls"]?.equals("false", ignoreCase = true) == true -> false
                queryParams["ssl"]?.equals("false", ignoreCase = true) == true -> false
                queryParams["tls"]?.equals("true", ignoreCase = true) == true -> true
                queryParams["ssl"]?.equals("true", ignoreCase = true) == true -> true
                else -> isSrv
            }
            val replicaSet = queryParams["replicaset"] ?: ""

            val hosts = if (isSrv) {
                emptyList()
            } else {
                hostsPart.split(',').mapNotNull { parseHostPort(it) }
            }
            if (!isSrv && hosts.isEmpty()) return null

            return MongoConnectionConfig(
                isSrv = isSrv,
                srvHost = if (isSrv) hostsPart.trim() else "",
                hosts = hosts,
                database = database,
                username = username,
                password = password,
                authSource = authSource,
                useTls = useTls,
                replicaSet = replicaSet,
            )
        }

        private fun urlDecode(s: String): String {
            return runCatching { URLDecoder.decode(s, "UTF-8") }.getOrElse { s }
        }
    }
}
