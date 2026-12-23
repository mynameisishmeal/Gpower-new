package com.gpower.pos.updater

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.gpower.pos.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.TimeUnit

data class AppUpdateState(
    val status: String = "idle", // idle | checking | available | up-to-date | downloading | ready | error
    val currentVersion: String = BuildConfig.VERSION_NAME,
    val latestVersion: String = "",
    val downloadUrl: String = "",
    val releaseNotes: String = "",
    val progressPercent: Int = 0,
    val message: String = "",
)

private data class ResolvedApkRelease(
    val version: String,
    val apkUrl: String,
    val releaseNotes: String,
)

/**
 * Zero-cost OTA Android APK updater backed by GitHub Releases (same repository as desktop releases).
 * Always selects the highest semver release containing a `.apk` asset so devices jump straight to
 * the latest build without stepping through intermediate versions.
 */
class GitHubAppUpdater(private val context: Context) {
    private val http = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

    private val downloadMutex = Mutex()
    private val _state = MutableStateFlow(AppUpdateState())
    val state: StateFlow<AppUpdateState> = _state.asStateFlow()

    /**
     * Queries GitHub Releases without HTTP caching and returns the highest semver APK release.
     * Throws on network/HTTP errors so callers can decide whether to report or fall back.
     */
    private fun fetchLatestApkRelease(): ResolvedApkRelease? {
        // Fetch up to 100 releases so frequent Desktop releases never push Android APKs off page 1
        val req = Request.Builder()
            .url("https://api.github.com/repos/${BuildConfig.GITHUB_REPO}/releases?per_page=100")
            .header("Accept", "application/vnd.github+json")
            .header("Cache-Control", "no-cache")
            .header("Pragma", "no-cache")
            .header("User-Agent", "GpowerPOS-Android/${BuildConfig.VERSION_NAME}")
            .get()
            .build()

        http.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IllegalStateException("HTTP ${resp.code}")
            }

            val arr = JSONArray(resp.body?.string().orEmpty())
            var bestVersion = ""
            var bestApkUrl = ""
            var bestNotes = ""

            for (i in 0 until arr.length()) {
                val rel = arr.optJSONObject(i) ?: continue
                if (rel.optBoolean("draft", false) || rel.optBoolean("prerelease", false)) continue
                val assets = rel.optJSONArray("assets") ?: continue
                var apkUrl = ""
                for (j in 0 until assets.length()) {
                    val a = assets.optJSONObject(j) ?: continue
                    val name = a.optString("name", "")
                    if (name.endsWith(".apk", ignoreCase = true)) {
                        apkUrl = a.optString("browser_download_url", "")
                        break
                    }
                }
                if (apkUrl.isBlank()) continue

                val tag = rel.optString("tag_name", "")
                val cleanedVersion = tag
                    .removePrefix("android-v")
                    .removePrefix("android-")
                    .removePrefix("v")
                    .trim()
                if (cleanedVersion.isBlank()) continue

                if (bestVersion.isBlank() || compareSemver(cleanedVersion, bestVersion) > 0) {
                    bestVersion = cleanedVersion
                    bestApkUrl = apkUrl
                    bestNotes = rel.optString("body", "").take(500)
                }
            }

            return if (bestVersion.isNotBlank() && bestApkUrl.isNotBlank()) {
                ResolvedApkRelease(bestVersion, bestApkUrl, bestNotes)
            } else {
                null
            }
        }
    }

    suspend fun checkForUpdates(): AppUpdateState = withContext(Dispatchers.IO) {
        _state.value = _state.value.copy(status = "checking", message = "Checking GitHub Releases...")
        try {
            val best = fetchLatestApkRelease()
            if (best != null) {
                val isNewer = compareSemver(best.version, BuildConfig.VERSION_NAME) > 0
                val next = if (isNewer) {
                    AppUpdateState(
                        status = "available",
                        currentVersion = BuildConfig.VERSION_NAME,
                        latestVersion = best.version,
                        downloadUrl = best.apkUrl,
                        releaseNotes = best.releaseNotes,
                        message = "Update v${best.version} available!",
                    )
                } else {
                    AppUpdateState(
                        status = "up-to-date",
                        currentVersion = BuildConfig.VERSION_NAME,
                        latestVersion = best.version,
                        message = "You are on the latest Android POS version (v${BuildConfig.VERSION_NAME}).",
                    )
                }
                _state.value = next
                return@withContext next
            }

            val none = AppUpdateState(
                status = "up-to-date",
                currentVersion = BuildConfig.VERSION_NAME,
                message = "No Android APK release found yet (v${BuildConfig.VERSION_NAME}).",
            )
            _state.value = none
            none
        } catch (e: Exception) {
            val err = _state.value.copy(
                status = "error",
                message = "Update check failed: ${e.message ?: "offline"}",
            )
            _state.value = err
            err
        }
    }

    suspend fun downloadAndInstall(): Boolean = withContext(Dispatchers.IO) {
        if (!downloadMutex.tryLock()) return@withContext false
        try {
            // Always re-verify GitHub first so tapping "Update Now" on a stale banner jumps
            // straight to the newest APK (e.g. v1.10.0) instead of installing an older version first.
            var url = _state.value.downloadUrl
            var version = _state.value.latestVersion.ifBlank { "latest" }
            var notes = _state.value.releaseNotes

            val fresh = runCatching { fetchLatestApkRelease() }.getOrNull()
            if (fresh != null) {
                if (compareSemver(fresh.version, BuildConfig.VERSION_NAME) <= 0) {
                    _state.value = AppUpdateState(
                        status = "up-to-date",
                        currentVersion = BuildConfig.VERSION_NAME,
                        latestVersion = fresh.version,
                        message = "You are already on the latest Android POS version (v${BuildConfig.VERSION_NAME}).",
                    )
                    return@withContext false
                }
                if (url.isBlank() || compareSemver(fresh.version, version) >= 0) {
                    url = fresh.apkUrl
                    version = fresh.version
                    notes = fresh.releaseNotes
                    _state.value = _state.value.copy(
                        latestVersion = version,
                        downloadUrl = url,
                        releaseNotes = notes,
                    )
                }
            }

            if (url.isBlank()) return@withContext false

            // Check unknown-sources install permission BEFORE downloading the APK
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                !context.packageManager.canRequestPackageInstalls()
            ) {
                withContext(Dispatchers.Main) {
                    _state.value = _state.value.copy(
                        status = "available",
                        message = "Enable 'Allow from this source' in Settings, then tap Install again.",
                    )
                    val permIntent = Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${context.packageName}")
                    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    context.startActivity(permIntent)
                }
                return@withContext false
            }

            val updatesDir = File(context.getExternalFilesDir(null) ?: context.cacheDir, "updates").apply {
                mkdirs()
            }
            val safeVer = version.replace(Regex("[^A-Za-z0-9._-]"), "_")
            val apkFile = File(updatesDir, "Gpower-POS-$safeVer.apk")

            // Clean older cached APKs so storage doesn't accumulate
            updatesDir.listFiles()?.forEach { f ->
                if (f.name != apkFile.name && (f.name.endsWith(".apk") || f.name.endsWith(".tmp"))) {
                    runCatching { f.delete() }
                }
            }

            if (!apkFile.exists() || apkFile.length() < 100_000L) {
                _state.value = _state.value.copy(
                    status = "downloading",
                    progressPercent = 0,
                    message = "Downloading Gpower POS v$version...",
                )
                val tmpFile = File(updatesDir, "Gpower-POS-$safeVer.apk.tmp")
                runCatching { if (tmpFile.exists()) tmpFile.delete() }

                val req = Request.Builder()
                    .url(url)
                    .header("User-Agent", "GpowerPOS-Android/${BuildConfig.VERSION_NAME}")
                    .get()
                    .build()

                http.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        _state.value = _state.value.copy(
                            status = "error",
                            message = "APK download failed (HTTP ${resp.code})",
                        )
                        return@withContext false
                    }
                    val body = resp.body ?: return@withContext false
                    val total = body.contentLength()
                    body.byteStream().use { input ->
                        FileOutputStream(tmpFile).use { output ->
                            val buffer = ByteArray(8192)
                            var copied = 0L
                            var read: Int
                            while (input.read(buffer).also { read = it } != -1) {
                                output.write(buffer, 0, read)
                                copied += read
                                if (total > 0) {
                                    val pct = ((copied * 100) / total).toInt().coerceIn(0, 100)
                                    _state.value = _state.value.copy(progressPercent = pct)
                                }
                            }
                        }
                    }
                }

                if (tmpFile.length() <= 0L) {
                    runCatching { tmpFile.delete() }
                    _state.value = _state.value.copy(status = "error", message = "Downloaded APK was empty")
                    return@withContext false
                }
                if (apkFile.exists()) runCatching { apkFile.delete() }
                if (!tmpFile.renameTo(apkFile)) {
                    tmpFile.copyTo(apkFile, overwrite = true)
                    runCatching { tmpFile.delete() }
                }
            }

            _state.value = _state.value.copy(
                status = "ready",
                progressPercent = 100,
                message = "Opening Android installer for v$version...",
            )

            withContext(Dispatchers.Main) {
                val uri = FileProvider.getUriForFile(
                    context,
                    "${context.packageName}.fileprovider",
                    apkFile
                )
                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(installIntent)
            }
            true
        } catch (e: Exception) {
            _state.value = _state.value.copy(
                status = "error",
                message = "Install failed: ${e.message}",
            )
            false
        } finally {
            downloadMutex.unlock()
        }
    }

    private fun compareSemver(a: String, b: String): Int {
        val partsA = a.split(".").map { it.filter { ch -> ch.isDigit() }.toIntOrNull() ?: 0 }
        val partsB = b.split(".").map { it.filter { ch -> ch.isDigit() }.toIntOrNull() ?: 0 }
        val maxLen = maxOf(partsA.size, partsB.size)
        for (i in 0 until maxLen) {
            val va = partsA.getOrElse(i) { 0 }
            val vb = partsB.getOrElse(i) { 0 }
            if (va != vb) return va.compareTo(vb)
        }
        return 0
    }
}
