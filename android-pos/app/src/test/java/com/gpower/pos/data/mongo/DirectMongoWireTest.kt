package com.gpower.pos.data.mongo

import com.gpower.pos.data.model.SaleHistoryRow
import com.gpower.pos.data.model.UserSession
import com.gpower.pos.data.network.ApiResult
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class DirectMongoWireTest {

    @Test
    fun parsesStandardAndSrvUrisCorrectly() {
        val std = DirectMongoWireClient.parseMongoUri(
            "mongodb://user1:p%40ss@host1.example.com:27017,host2.example.com:27017/mfvpos?ssl=true&authSource=admin"
        )
        assertNotNull(std)
        assertFalse(std!!.isSrv)
        assertEquals("user1", std.username)
        assertEquals("p@ss", std.password)
        assertEquals("mfvpos", std.database)
        assertEquals(2, std.hosts.size)
        assertTrue(std.useTls)
        assertEquals("admin", std.authSource)

        val srv = DirectMongoWireClient.parseMongoUri(
            "mongodb+srv://user2:secret@cluster0.example.mongodb.net/mfvpos"
        )
        assertNotNull(srv)
        assertTrue(srv!!.isSrv)
        assertEquals("cluster0.example.mongodb.net", srv.srvHost)
        assertEquals("mfvpos", srv.database)
        assertTrue(srv.useTls)
    }

    @Test
    fun bcryptAndPlaintextVerificationMatchesNodeBcryptJs() {
        val hash = DirectMongoRepository.hashPassword("GpowerTest#2026")
        assertTrue(DirectMongoRepository.isBcryptHash(hash))

        val (okMatch, needsRehash1) = DirectMongoRepository.verifyPassword("GpowerTest#2026", hash)
        assertTrue(okMatch)
        assertFalse(needsRehash1)

        val (badMatch, _) = DirectMongoRepository.verifyPassword("WrongPass", hash)
        assertFalse(badMatch)

        val (legacyOk, needsRehashLegacy) = DirectMongoRepository.verifyPassword("legacy123", "legacy123")
        assertTrue(legacyOk)
        assertTrue(needsRehashLegacy)
    }

    @Test
    fun ean13ChecksumAndRegexEscapeAreValid() {
        val repo = DirectMongoRepository(DirectMongoWireClient(uriProvider = { "" }))
        repeat(20) {
            val code = repo.generateEan13()
            assertEquals(13, code.length)
            assertTrue(code.startsWith("20"))
            var sum = 0
            for (i in 0 until 12) {
                val d = code[i] - '0'
                sum += if (i % 2 == 0) d else d * 3
            }
            val expectedCheck = (10 - (sum % 10)) % 10
            assertEquals(expectedCheck, code[12] - '0')
        }
        val escaped = DirectMongoRepository.escapeRegex("a.b+c(d)[e]")
        assertEquals("a\\.b\\+c\\(d\\)\\[e\\]", escaped)
    }

    @Test
    fun salesDeviceAndSellerScopeRulesMatchServerContract() {
        val crmOps = DirectMongoCrmOps(DirectMongoWireClient(uriProvider = { "" }))
        val devA = "and_device_aaaaaaaa"
        val devB = "and_device_bbbbbbbb"
        val devC = "desk_device_cccccccc"

        val sadmin = UserSession(id = "1", email = "boss@gpower.test", role = "sadmin", token = "t")
        val worker = UserSession(
            id = "2",
            email = "worker1@gpower.test",
            role = "worker",
            token = "t",
            permissions = mapOf("canViewAllDevices" to false, "canViewOthersSales" to true),
        )
        val lockedWorker = worker.copy(
            permissions = mapOf("canViewAllDevices" to false, "canViewOthersSales" to false)
        )
        val assignedAdmin = UserSession(
            id = "3",
            email = "manager@gpower.test",
            role = "admin",
            token = "t",
            permissions = mapOf("canViewAllDevices" to false, "canViewOthersSales" to true),
            allowedDeviceIds = listOf(devB),
        )

        fun row(seller: String, deviceId: String) = SaleHistoryRow(
            id = "r",
            saleNo = 1,
            sharedId = "s1",
            productName = "Turkey",
            productPrice = 1000.0,
            productQuantity = 1.0,
            productTotal = 1000.0,
            paymentMethod = "cash",
            saleType = "Cartons",
            seller = seller,
            saleDate = "1-1-2026",
            saleTime = "12:00 PM",
            customerName = "",
            deviceId = deviceId,
        )

        // 1. Super Admin gets bird's-eye view across all devices and sellers by default
        val sadminDefault = crmOps.resolveSalesScope(sadmin, devA)
        assertFalse(sadminDefault.forbidden)
        assertTrue(sadminDefault.canViewAllDevices)
        assertTrue(sadminDefault.clauses.isEmpty())
        assertTrue(sadminDefault.matchesRow(row("worker1@gpower.test", devB)))
        assertTrue(sadminDefault.matchesRow(row("worker2@gpower.test", "")))

        // 2. Worker defaults to THIS device, seeing all sellers on this device, NOT other devices
        val workerDefault = crmOps.resolveSalesScope(worker, devA)
        assertFalse(workerDefault.forbidden)
        assertEquals(listOf(devA), workerDefault.selectedDeviceIds)
        assertTrue(workerDefault.matchesRow(row("worker1@gpower.test", devA)))
        assertTrue(workerDefault.matchesRow(row("worker2@gpower.test", devA)))
        assertFalse(workerDefault.matchesRow(row("worker1@gpower.test", devB)))
        // Single-device view ("This Device") must NOT leak legacy untagged rows
        assertFalse(workerDefault.matchesRow(row("worker1@gpower.test", "")))
        assertFalse(workerDefault.matchesRow(row("worker2@gpower.test", "")))

        // 2b. Viewing "all" permitted devices includes own legacy untagged rows, never others'
        val workerAll = crmOps.resolveSalesScope(worker, devA, "all")
        assertTrue(workerAll.matchesRow(row("worker1@gpower.test", "")))
        assertFalse(workerAll.matchesRow(row("worker2@gpower.test", "")))

        // 2c. Explicit single-device filter by Super Admin excludes legacy untagged rows
        val sadminDevB = crmOps.resolveSalesScope(sadmin, devA, devB)
        assertTrue(sadminDevB.matchesRow(row("boss@gpower.test", devB)))
        assertFalse(sadminDevB.matchesRow(row("boss@gpower.test", "")))

        // 3. Worker toggles "My Sales" on this device
        val workerMine = crmOps.resolveSalesScope(worker, devA, "", "mine")
        assertTrue(workerMine.matchesRow(row("worker1@gpower.test", devA)))
        assertFalse(workerMine.matchesRow(row("worker2@gpower.test", devA)))

        // 4. Worker cannot peek at an unauthorized device
        val workerSneak = crmOps.resolveSalesScope(worker, devA, devB)
        assertTrue(workerSneak.forbidden)

        // 5. Locked worker (canViewOthersSales = false) cannot see co-workers even on same device
        val lockedScope = crmOps.resolveSalesScope(lockedWorker, devA, "", "")
        assertFalse(lockedScope.canViewOthers)
        assertTrue(lockedScope.matchesRow(row("worker1@gpower.test", devA)))
        assertFalse(lockedScope.matchesRow(row("worker2@gpower.test", devA)))

        // 6. Regular Admin assigned extra device B can view A and B, but NOT C
        val adminPermittedAll = crmOps.resolveSalesScope(assignedAdmin, devA, "all")
        assertFalse(adminPermittedAll.forbidden)
        assertTrue(adminPermittedAll.matchesRow(row("worker1@gpower.test", devA)))
        assertTrue(adminPermittedAll.matchesRow(row("worker2@gpower.test", devB)))
        assertFalse(adminPermittedAll.matchesRow(row("worker2@gpower.test", devC)))
        assertTrue(crmOps.resolveSalesScope(assignedAdmin, devA, devC).forbidden)
    }

    @Test
    fun urlValidationAndDateNormalizationEnforceInvariants() {
        assertTrue(com.gpower.pos.data.network.FailoverApiClient.isValidHttpUrl("https://gpower.vercel.app"))
        assertTrue(com.gpower.pos.data.network.FailoverApiClient.isValidHttpUrl("http://192.168.1.50:3000"))
        assertFalse(com.gpower.pos.data.network.FailoverApiClient.isValidHttpUrl(""))
        assertFalse(com.gpower.pos.data.network.FailoverApiClient.isValidHttpUrl("192.168.1.50:3000"))
        assertFalse(com.gpower.pos.data.network.FailoverApiClient.isValidHttpUrl("ftp://example.com"))
        assertFalse(com.gpower.pos.data.network.FailoverApiClient.isValidHttpUrl("http://bad host name"))

        assertEquals("5-1-2026", com.gpower.pos.data.model.normalizeDateToDMY("2026-01-05"))
        assertEquals("5-1-2026", com.gpower.pos.data.model.normalizeDateToDMY("05-01-2026"))
        assertEquals("29-2-2024", com.gpower.pos.data.model.normalizeDateToDMY("29-2-2024"))
        assertEquals(null, com.gpower.pos.data.model.normalizeDateToDMY("31-2-2026"))
        assertEquals(null, com.gpower.pos.data.model.normalizeDateToDMY("not-a-date"))
        assertEquals("Turkey Medium", com.gpower.pos.data.model.normalizeName("  Turkey   Medium  "))

        assertTrue(DirectMongoWireClient.isReadOnlyCommand(org.bson.BsonDocument("find", org.bson.BsonString("sales"))))
        assertTrue(DirectMongoWireClient.isReadOnlyCommand(org.bson.BsonDocument("aggregate", org.bson.BsonString("sales"))))
        assertTrue(DirectMongoWireClient.isReadOnlyCommand(org.bson.BsonDocument("ping", org.bson.BsonInt32(1))))
        assertFalse(DirectMongoWireClient.isReadOnlyCommand(org.bson.BsonDocument("insert", org.bson.BsonString("sales"))))
        assertFalse(DirectMongoWireClient.isReadOnlyCommand(org.bson.BsonDocument("update", org.bson.BsonString("stocks"))))
        assertFalse(DirectMongoWireClient.isReadOnlyCommand(org.bson.BsonDocument("delete", org.bson.BsonString("sales"))))
        assertFalse(DirectMongoWireClient.isReadOnlyCommand(org.bson.BsonDocument("findAndModify", org.bson.BsonString("counters"))))
    }

    @Test
    fun liveReadOnlyMongoAtlasHandshakeAndQueriesWork() = runBlocking {
        val envFile = listOf(File("../.env.local"), File("../../.env.local")).firstOrNull { it.exists() }
        if (envFile == null) {
            // Skip live network check cleanly in environments without .env.local
            return@runBlocking
        }
        val mongoUri = envFile.readLines(Charsets.UTF_8)
            .map { it.trim() }
            .firstOrNull { it.startsWith("MONGODB_URI=") }
            ?.substringAfter("MONGODB_URI=")
            ?.trim()
            ?.trim('"', '\'')
            .orEmpty()
        if (!mongoUri.startsWith("mongodb")) {
            return@runBlocking
        }

        val wire = DirectMongoWireClient(uriProvider = { mongoUri })
        val repo = DirectMongoRepository(wire)
        try {
            // Execute raw ping first so any TLS/SCRAM/OP_MSG error surfaces with full stack trace
            val pingDoc = wire.runCommand(org.bson.BsonDocument("ping", org.bson.BsonInt32(1)))
            assertNotNull(pingDoc)

            val (online, latencyMs) = repo.ping()
            assertTrue("Expected live MongoDB Atlas ping to succeed", online)
            assertTrue("Expected positive ping latency", latencyMs >= 0L)

            val catRes = repo.syncCatalog()
            assertTrue("Expected catalog sync to succeed: $catRes", catRes is ApiResult.Success)
            val items = (catRes as ApiResult.Success).data
            assertTrue("Expected non-empty catalog from mfvpos (got ${items.size})", items.isNotEmpty())
            assertTrue("Expected >101 items to confirm cursor getMore draining (got ${items.size})", items.size > 101)

            val custRes = repo.syncCustomers()
            assertTrue("Expected customers sync to succeed: $custRes", custRes is ApiResult.Success)

            val setRes = repo.fetchSettings()
            assertTrue("Expected settings fetch to succeed: $setRes", setRes is ApiResult.Success)

            val sadminRes = repo.fetchSuperAdminCredentials()
            assertTrue("Expected super admin sync to succeed: $sadminRes", sadminRes is ApiResult.Success)
            val sadmins = (sadminRes as ApiResult.Success).data
            assertTrue("Expected at least one Super Admin cached for offline approval", sadmins.isNotEmpty())
            assertTrue("Expected all cached Super Admin hashes to be bcrypt", sadmins.all { DirectMongoRepository.isBcryptHash(it.passwordHash) })

            val badLogin = repo.login("nonexistent-smoke-test@gpower.invalid", "badpass")
            assertTrue("Expected authoritative 401 on invalid login", badLogin is ApiResult.HttpError && badLogin.code == 401)

            // Verify all new v1.2.0 Full CRM read queries against live Atlas mfvpos
            val crmOps = DirectMongoCrmOps(wire)
            val dashRes = crmOps.fetchDashboardStats(10)
            assertTrue("Expected dashboard stats query to succeed: $dashRes", dashRes is ApiResult.Success)
            val dash = (dashRes as ApiResult.Success).data

            val tAnalyticsStart = System.currentTimeMillis()
            val analyticsRes = crmOps.fetchAnalytics("30d", "all", "all")
            assertTrue("Expected 30d analytics query to succeed: $analyticsRes", analyticsRes is ApiResult.Success)
            val analytics = (analyticsRes as ApiResult.Success).data
            assertTrue("Expected trend buckets in 30d analytics", analytics.trend.isNotEmpty())
            assertNotNull("Expected previousRevenue comparison for 30d period", analytics.previousRevenue)

            val analyticsAllRes = crmOps.fetchAnalytics("all", "all", "all")
            assertTrue("Expected All-Time analytics query to succeed: $analyticsAllRes", analyticsAllRes is ApiResult.Success)
            val analyticsAll = (analyticsAllRes as ApiResult.Success).data
            val analyticsMs = System.currentTimeMillis() - tAnalyticsStart

            val salesRangeRes = crmOps.fetchSalesRange(
                dateList = (0 until 7).map { com.gpower.pos.data.model.dateOffsetDMY(it) },
                limit = 50,
            )
            assertTrue("Expected 7d sales range query to succeed: $salesRangeRes", salesRangeRes is ApiResult.Success)
            val salesRangeRows = (salesRangeRes as ApiResult.Success).data

            val creditsRes = crmOps.fetchCredits("all")
            assertTrue("Expected credits query to succeed: $creditsRes", creditsRes is ApiResult.Success)
            val credits = (creditsRes as ApiResult.Success).data

            val expensesRes = crmOps.fetchExpenses("", "All")
            assertTrue("Expected expenses query to succeed: $expensesRes", expensesRes is ApiResult.Success)
            val expenses = (expensesRes as ApiResult.Success).data

            val usersRes = crmOps.fetchUsers()
            assertTrue("Expected users query to succeed: $usersRes", usersRes is ApiResult.Success)
            val users = (usersRes as ApiResult.Success).data
            assertTrue("Expected at least one user account in mfvpos", users.isNotEmpty())

            assertEquals("Turkey Medium", com.gpower.pos.data.model.normalizeName("  Turkey   Medium  "))
            assertEquals(7, com.gpower.pos.data.model.dateRangeDMYList("1-12-2026", "7-12-2026").size)

            println(
                "LIVE_DIRECT_MONGO_OK: ping=${latencyMs}ms, catalog=${items.size} items, " +
                    "customers=${(custRes as ApiResult.Success).data.size}, " +
                    "superAdmins=${sadmins.size}, " +
                    "store=${(setRes as ApiResult.Success).data.storeName}, " +
                    "dashTodayRev=${dash.todayRevenue}, analytics30dReceipts=${analytics.receiptCount} (trend=${analytics.trend.size}, topCust=${analytics.topCustomers.size}), " +
                    "analyticsAllReceipts=${analyticsAll.receiptCount} (both in ${analyticsMs}ms), " +
                    "sales7dSample=${salesRangeRows.size}, credits=${credits.size}, expenses=${expenses.size}, users=${users.size}"
            )
        } finally {
            wire.close()
        }
    }
}
