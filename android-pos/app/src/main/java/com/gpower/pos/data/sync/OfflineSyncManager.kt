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
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Watches network connectivity (both `onAvailable` and `NET_CAPABILITY_VALIDATED`) and
 * immediately drains offline queued sales & barcodes FIFO the instant network returns,
 * using each sale's unique clientRequestId so replays never duplicate sales or stock deductions.
 */
class OfflineSyncManager(
    private val context: Context,
    private val db: PosDatabase,
    private val api: FailoverApiClient,
) {
    private var scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val syncMutex = Mutex()
    private var periodicJob: Job? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    @Volatile
    private var lastNetworkValidated = false

    /** Invoked whenever connectivity is restored and/or offline sales finish syncing online. */
    @Volatile
    var onBackOnlineSynced: ((syncedCount: Int) -> Unit)? = null

    private val _status = MutableStateFlow(SyncStatus())
    val status: StateFlow<SyncStatus> = _status.asStateFlow()

    private val _pendingSales = MutableStateFlow<List<PendingSale>>(emptyList())
    val pendingSales: StateFlow<List<PendingSale>> = _pendingSales.asStateFlow()

    fun start() {
        if (!scope.isActive) {
            scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        }
        // Recover any sales left in "syncing" if the device lost battery or was killed mid-upload
        db.resetSyncingSalesToPending()
        refreshQueueCounts()
        registerNetworkWatcher()
        periodicJob?.cancel()
        periodicJob = scope.launch {
            while (isActive) {
                val hasWork = db.getAllPendingSales().any { it.status == "pending" } ||
                    db.getAllPendingBarcodes().isNotEmpty()
                val wasOffline = !api.activeServer.value.isOnline

                if (hasWork) {
                    val synced = syncPendingSales()
                    if (synced > 0) {
                        onBackOnlineSynced?.invoke(synced)
                    } else if (wasOffline && api.activeServer.value.isOnline) {
                        onBackOnlineSynced?.invoke(0)
                    }
                    // Fast 10-second retry while offline items are waiting to sync
                    delay(10_000L)
                } else {
                    if (wasOffline) {
                        // Quietly check if network/DB came back so UI switches back to Online & re-locks offline mode
                        val best = api.selectBestServer()
                        if (best.isOnline) {
                            onBackOnlineSynced?.invoke(0)
                        }
                    }
                    delay(20_000L)
                }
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
        scope.cancel()
    }

    private fun handleNetworkAppeared() {
        scope.launch {
            val best = api.selectBestServer()
            if (best.isOnline) {
                val synced = syncPendingSales()
                onBackOnlineSynced?.invoke(synced)
                return@launch
            }
            // Android Wi-Fi / 4G DHCP & DNS can take ~1-2s after onAvailable — retry once immediately
            delay(2_000L)
            val retryBest = api.selectBestServer()
            if (retryBest.isOnline) {
                val synced = syncPendingSales()
                onBackOnlineSynced?.invoke(synced)
            }
        }
    }

    private fun registerNetworkWatcher() {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        val request = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                handleNetworkAppeared()
            }

            override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
                val validated = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
                if (validated && !lastNetworkValidated) {
                    lastNetworkValidated = true
                    handleNetworkAppeared()
                } else if (!validated) {
                    lastNetworkValidated = false
                }
            }

            override fun onLost(network: Network) {
                lastNetworkValidated = false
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
        scope.launch {
            api.selectBestServer()
            val synced = syncPendingSales()
            if (synced > 0 || api.activeServer.value.isOnline) {
                onBackOnlineSynced?.invoke(synced)
            }
        }
    }

    fun retryFailedSales() {
        scope.launch {
            db.resetFailedSalesToPending()
            refreshQueueCounts()
            api.selectBestServer()
            val synced = syncPendingSales()
            if (synced > 0 || api.activeServer.value.isOnline) {
                onBackOnlineSynced?.invoke(synced)
            }
        }
    }

    fun discardPendingSale(clientRequestId: String) {
        scope.launch {
            db.deletePendingSale(clientRequestId)
            refreshQueueCounts()
        }
    }

    suspend fun syncPendingSales(): Int = syncMutex.withLock {
        // 1. Drain offline-generated barcodes first so items have authoritative barcodes in MongoDB
        val pendingBarcodes = db.getAllPendingBarcodes()
        for (pb in pendingBarcodes) {
            when (val bRes = api.generateBarcodeForItem(pb.itemId, pb.itemType, preferredCode = pb.barcode)) {
                is ApiResult.Success -> {
                    if (bRes.servedBy?.type != "offline") {
                        db.deletePendingBarcode(pb.itemId, pb.itemType)
                    } else {
                        break
                    }
                }
                is ApiResult.HttpError -> {
                    if (bRes.code == 400 || bRes.code == 404) {
                        db.deletePendingBarcode(pb.itemId, pb.itemType)
                    }
                }
                is ApiResult.NetworkError -> break
            }
        }

        // 2. Drain offline queued sales FIFO with clientRequestId idempotency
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
            // Refresh authoritative stock levels & today's history after draining offline sales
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
