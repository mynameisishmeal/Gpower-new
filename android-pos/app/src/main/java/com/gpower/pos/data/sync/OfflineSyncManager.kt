package com.gpower.pos.data.sync

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import com.gpower.pos.data.local.PosDatabase
import com.gpower.pos.data.model.PendingSale
import com.gpower.pos.data.model.SyncStatus
import com.gpower.pos.data.network.ApiResult
import com.gpower.pos.data.network.FailoverApiClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Watches network connectivity and drains the offline SQLite pending_sales queue FIFO
 * using each sale's unique clientRequestId so replays never duplicate sales or stock deductions.
 */
class OfflineSyncManager(
    private val context: Context,
    private val db: PosDatabase,
    private val api: FailoverApiClient,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val syncMutex = Mutex()
    private var periodicJob: Job? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    private val _status = MutableStateFlow(SyncStatus())
    val status: StateFlow<SyncStatus> = _status.asStateFlow()

    private val _pendingSales = MutableStateFlow<List<PendingSale>>(emptyList())
    val pendingSales: StateFlow<List<PendingSale>> = _pendingSales.asStateFlow()

    fun start() {
        refreshQueueCounts()
        registerNetworkWatcher()
        periodicJob?.cancel()
        periodicJob = scope.launch {
            while (isActive) {
                if (db.getAllPendingSales().any { it.status == "pending" }) {
                    syncPendingSales()
                }
                delay(30_000L)
            }
        }
    }

    fun stop() {
        periodicJob?.cancel()
        periodicJob = null
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        networkCallback?.let { cb ->
            runCatching { cm?.unregisterNetworkCallback(cb) }
        }
        networkCallback = null
    }

    private fun registerNetworkWatcher() {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        val request = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                scope.launch {
                    api.selectBestServer()
                    syncPendingSales()
                }
            }
        }
        runCatching {
            cm.registerNetworkCallback(request, cb)
            networkCallback = cb
        }
    }

    fun refreshQueueCounts() {
        val all = db.getAllPendingSales()
        _pendingSales.value = all
        _status.value = _status.value.copy(
            pendingCount = all.count { it.status != "failed" },
            failedCount = all.count { it.status == "failed" },
        )
    }

    fun triggerSyncNow() {
        scope.launch { syncPendingSales() }
    }

    fun retryFailedSales() {
        scope.launch {
            db.resetFailedSalesToPending()
            refreshQueueCounts()
            syncPendingSales()
        }
    }

    fun discardPendingSale(clientRequestId: String) {
        scope.launch {
            db.deletePendingSale(clientRequestId)
            refreshQueueCounts()
        }
    }

    suspend fun syncPendingSales(): Int = syncMutex.withLock {
        val pending = db.getAllPendingSales().filter { it.status == "pending" }
        if (pending.isEmpty()) {
            refreshQueueCounts()
            return@withLock 0
        }

        _status.value = _status.value.copy(isSyncing = true, lastMessage = "Syncing ${pending.size} offline sale(s)...")
        var syncedCount = 0

        for (sale in pending) {
            db.updatePendingSaleStatus(sale.clientRequestId, "syncing", sale.attempts + 1, "")
            when (val res = api.submitRawSalePayload(sale.payloadJson, sale.clientRequestId)) {
                is ApiResult.Success -> {
                    db.deletePendingSale(sale.clientRequestId)
                    syncedCount++
                }
                is ApiResult.HttpError -> {
                    if (res.code == 409) {
                        // In-progress idempotency lock on server — keep pending for next retry
                        db.updatePendingSaleStatus(sale.clientRequestId, "pending", sale.attempts + 1, res.message)
                    } else if (res.code == 401 || res.code == 403) {
                        // Auth expired — pause syncing until user re-authenticates
                        db.updatePendingSaleStatus(sale.clientRequestId, "pending", sale.attempts + 1, res.message)
                        break
                    } else {
                        // Permanent business error (e.g. out of stock after offline period)
                        db.updatePendingSaleStatus(sale.clientRequestId, "failed", sale.attempts + 1, res.message)
                    }
                }
                is ApiResult.NetworkError -> {
                    db.updatePendingSaleStatus(sale.clientRequestId, "pending", sale.attempts + 1, res.message)
                    // Still offline — stop attempting remaining items until next cycle
                    break
                }
            }
        }

        if (syncedCount > 0) {
            // Refresh authoritative stock levels after draining offline sales
            api.syncCatalog()
        }

        val allAfter = db.getAllPendingSales()
        _pendingSales.value = allAfter
        _status.value = SyncStatus(
            pendingCount = allAfter.count { it.status != "failed" },
            failedCount = allAfter.count { it.status == "failed" },
            isSyncing = false,
            lastSyncedAt = if (syncedCount > 0) System.currentTimeMillis() else _status.value.lastSyncedAt,
            lastMessage = if (syncedCount > 0) "Synced $syncedCount offline sale(s)" else _status.value.lastMessage,
        )
        syncedCount
    }
}
