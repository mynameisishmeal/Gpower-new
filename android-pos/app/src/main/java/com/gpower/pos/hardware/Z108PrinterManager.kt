package com.gpower.pos.hardware

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothSocket
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.core.content.ContextCompat
import com.gpower.pos.BuildConfig
import com.gpower.pos.data.local.SessionStore
import com.gpower.pos.data.model.CatalogItem
import com.gpower.pos.data.model.ReceiptData
import com.gpower.pos.data.model.StoreSettings
import com.gpower.pos.data.model.currentDateTimeDisplay
import com.gpower.pos.data.model.formatNaira
import com.gpower.pos.data.model.formatQty
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.nio.charset.Charset
import java.util.UUID

data class PairedPrinterInfo(
    val name: String,
    val address: String,
)

sealed class PrintResult {
    data object Success : PrintResult()
    data class Error(val message: String) : PrintResult()
}

/**
 * Silent ESC/POS Classic Bluetooth SPP thermal printer driver for the ZCS Z108 built-in printer.
 * Works directly with the Z108's pre-paired internal printer ("BluetoothPrint", MAC 66:11:22:33:44:55)
 * as well as any external paired Bluetooth thermal printer — no proprietary ZCS SDK required.
 */
class Z108PrinterManager(
    private val context: Context,
    private val sessionStore: SessionStore,
) {
    private val printMutex = Mutex()
    private val sppUuid: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
    private val _isPrinting = MutableStateFlow(false)
    val isPrinting: StateFlow<Boolean> = _isPrinting.asStateFlow()

    private val _bluetoothEnabled = MutableStateFlow(isBluetoothEnabled())
    val bluetoothEnabled: StateFlow<Boolean> = _bluetoothEnabled.asStateFlow()

    private var btReceiverRegistered = false
    private val btStateReceiver = object : BroadcastReceiver() {
        override fun onReceive(ctx: Context?, intent: Intent?) {
            if (intent?.action == BluetoothAdapter.ACTION_STATE_CHANGED) {
                val state = intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR)
                _bluetoothEnabled.value = (state == BluetoothAdapter.STATE_ON)
            }
        }
    }

    init {
        runCatching {
            ContextCompat.registerReceiver(
                context.applicationContext,
                btStateReceiver,
                IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED),
                ContextCompat.RECEIVER_EXPORTED,
            )
            btReceiverRegistered = true
        }
        refreshBluetoothState()
    }

    fun stop() {
        if (btReceiverRegistered) {
            runCatching { context.applicationContext.unregisterReceiver(btStateReceiver) }
            btReceiverRegistered = false
        }
    }

    fun isBluetoothEnabled(): Boolean {
        val adapter = getBluetoothAdapter() ?: return false
        return runCatching { adapter.isEnabled }.getOrDefault(false)
    }

    fun refreshBluetoothState() {
        _bluetoothEnabled.value = isBluetoothEnabled()
    }

    /**
     * Authoritative pre-sale guard: returns an error message if Bluetooth / printer access is OFF,
     * or null when ready to sell & print.
     */
    fun checkPrinterReadyForSale(): String? {
        refreshBluetoothState()
        if (!hasBluetoothPermission()) {
            return "Bluetooth permission is required before selling. Allow Nearby Devices to continue."
        }
        val adapter = getBluetoothAdapter()
            ?: return "Bluetooth is not available on this device — selling is blocked."
        if (!runCatching { adapter.isEnabled }.getOrDefault(false)) {
            return "Bluetooth is OFF. Turn ON Bluetooth so receipts print before making a sale."
        }
        return null
    }

    @Volatile
    private var lastPrintFinishedAtMs: Long = 0L

    private fun isZ108BuiltInPrinter(): Boolean {
        val mac = sessionStore.printerMac.trim()
        return mac.isBlank() ||
            mac.equals(BuildConfig.DEFAULT_PRINTER_MAC, ignoreCase = true) ||
            sessionStore.printerName.contains("BluetoothPrint", ignoreCase = true)
    }

    private fun shouldSendAutoCut(settings: StoreSettings): Boolean {
        if (!settings.autoCut) return false
        // Z108 built-in 58mm thermal printer (66:11:22:33:44:55) has a manual tear-bar and no cutter blade;
        // sending GS V auto-cut bytes causes ZCSPrintService to display "Unknown error, please try again".
        return settings.paperWidth == 80 && !isZ108BuiltInPrinter()
    }

    fun hasBluetoothPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.BLUETOOTH_CONNECT
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    private fun getBluetoothAdapter(): BluetoothAdapter? {
        val manager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
        return manager?.adapter
    }

    @SuppressLint("MissingPermission")
    fun listPairedPrinters(): List<PairedPrinterInfo> {
        if (!hasBluetoothPermission()) return emptyList()
        val adapter = getBluetoothAdapter() ?: return emptyList()
        return try {
            adapter.bondedDevices
                .orEmpty()
                .map { dev ->
                    PairedPrinterInfo(
                        name = dev.name?.takeIf { it.isNotBlank() } ?: "Bluetooth Device",
                        address = dev.address ?: "",
                    )
                }
                .filter { it.address.isNotBlank() }
                .sortedByDescending { it.address.equals(sessionStore.printerMac, ignoreCase = true) }
        } catch (_: Exception) {
            emptyList()
        }
    }

    suspend fun printReceipt(receipt: ReceiptData, settings: StoreSettings = sessionStore.getStoreSettings()): PrintResult {
        val bytes = buildReceiptEscPos(receipt, settings)
        return sendRawBytes(bytes)
    }

    suspend fun printTestReceipt(settings: StoreSettings = sessionStore.getStoreSettings()): PrintResult {
        val cols = if (settings.paperWidth == 80) 48 else 32
        val sep = "-".repeat(cols)
        val out = ByteArrayOutputStream()
        out.write(ESC_INIT)
        out.write(ALIGN_CENTER)
        out.write(sizeCommand(settings.storeNameSize))
        out.write(BOLD_ON)
        out.writeLine(asciiSafe(settings.storeName))
        out.write(BOLD_OFF)
        out.write(sizeCommand(0))
        out.writeLine("Z108 PRINTER TEST OK")
        out.writeLine(sep)
        out.write(ALIGN_LEFT)
        out.writeLine("Printer: ${asciiSafe(sessionStore.printerName)}")
        out.writeLine("MAC: ${sessionStore.printerMac}")
        out.writeLine("Paper: ${settings.paperWidth}mm ($cols cols)")
        out.writeLine("Time: ${currentDateTimeDisplay()}")
        out.writeLine(sep)
        out.write(ALIGN_CENTER)
        out.writeLine("Ready for Gpower POS sales!")
        out.write("\n\n\n\n".toByteArray(Charsets.US_ASCII))
        if (shouldSendAutoCut(settings)) out.write(PAPER_CUT)
        return sendRawBytes(out.toByteArray())
    }

    /**
     * Prints a physical thermal barcode label (EAN-13 or CODE-128) with item name & Naira price
     * straight from the Z108 thermal printer.
     */
    suspend fun printBarcodeLabel(item: CatalogItem, settings: StoreSettings = sessionStore.getStoreSettings()): PrintResult {
        val code = item.barcode.trim()
        if (code.isBlank()) {
            return PrintResult.Error("Item has no barcode assigned yet")
        }
        val out = ByteArrayOutputStream()
        out.write(ESC_INIT)
        out.write(ALIGN_CENTER)
        out.write(BOLD_ON)
        out.write(sizeCommand(1))
        out.writeLine(asciiSafe(item.name).take(28))
        out.write(sizeCommand(0))
        out.writeLine("${formatNaira(item.price, asciiSafe = true)} (${item.type})")
        out.write(BOLD_OFF)
        out.write("\n".toByteArray(Charsets.US_ASCII))

        // Configure ESC/POS barcode: HRI below (GS H 2), height 64 dots (GS h 64), width 2 (GS w 2)
        out.write(byteArrayOf(0x1D, 0x48, 0x02))
        out.write(byteArrayOf(0x1D, 0x68, 0x40))
        out.write(byteArrayOf(0x1D, 0x77, 0x02))

        val isEan13 = code.length == 13 && code.all { it.isDigit() }
        if (isEan13) {
            // GS k 67 n d1..dn (EAN-13)
            val dataBytes = code.toByteArray(Charsets.US_ASCII)
            out.write(byteArrayOf(0x1D, 0x6B, 67, dataBytes.size.toByte()))
            out.write(dataBytes)
        } else {
            // GS k 73 n {B + data (CODE-128 subset B)
            val dataBytes = ("{B" + asciiSafe(code)).toByteArray(Charsets.US_ASCII)
            out.write(byteArrayOf(0x1D, 0x6B, 73, dataBytes.size.toByte()))
            out.write(dataBytes)
        }

        out.write("\n\n\n\n".toByteArray(Charsets.US_ASCII))
        if (shouldSendAutoCut(settings)) out.write(PAPER_CUT)
        return sendRawBytes(out.toByteArray())
    }

    @SuppressLint("MissingPermission")
    suspend fun sendRawBytes(data: ByteArray): PrintResult = printMutex.withLock {
        _isPrinting.value = true
        try {
            withContext(Dispatchers.IO) {
                if (!hasBluetoothPermission()) {
                    return@withContext PrintResult.Error("Bluetooth Connect permission required")
                }
                val adapter = getBluetoothAdapter()
                    ?: return@withContext PrintResult.Error("Bluetooth is not available on this device")
                if (!adapter.isEnabled) {
                    return@withContext PrintResult.Error("Please enable Bluetooth to print on Z108")
                }

                // Wait briefly after a previous print job so ZCSPrintService cleanly resets its SPP socket
                val sinceLast = System.currentTimeMillis() - lastPrintFinishedAtMs
                if (lastPrintFinishedAtMs > 0L && sinceLast in 0L..699L) {
                    Thread.sleep(700L - sinceLast)
                }

                val targetMac = sessionStore.printerMac.trim()
                val isDefaultMac = targetMac.isBlank() ||
                    targetMac.equals(BuildConfig.DEFAULT_PRINTER_MAC, ignoreCase = true)
                val device: BluetoothDevice = try {
                    adapter.bondedDevices
                        ?.firstOrNull { it.address.equals(targetMac, ignoreCase = true) }
                        ?: if (isDefaultMac) {
                            adapter.bondedDevices
                                ?.firstOrNull { (it.name ?: "").contains("BluetoothPrint", ignoreCase = true) }
                                ?: adapter.getRemoteDevice(targetMac.ifBlank { BuildConfig.DEFAULT_PRINTER_MAC })
                        } else {
                            adapter.getRemoteDevice(targetMac)
                        }
                } catch (e: Exception) {
                    return@withContext PrintResult.Error("Invalid printer address ($targetMac): ${e.message}")
                }

                var socket: BluetoothSocket? = null
                try {
                    // Close failed sockets cleanly before retrying next RFCOMM channel
                    try {
                        adapter.cancelDiscovery()
                    } catch (_: Exception) {
                    }
                    val startMs = System.currentTimeMillis()
                    socket = openSppSocket(device)
                    val connectMs = System.currentTimeMillis() - startMs
                    val out = socket.outputStream
                    val z108BuiltIn = isZ108BuiltInPrinter()
                    if (z108BuiltIn) {
                        // Z108's built-in virtual BluetoothPrint bridge (66:11:22:33:44:55) handles the entire
                        // receipt in one atomic write. Splitting receipts > 512 bytes into multiple writes with
                        // pauses causes ZCSPrint to trigger a colliding print job ("Unknown error! Please try again.").
                        out.write(data)
                        out.flush()
                    } else {
                        // Chunk writes for external Bluetooth thermal printer buffer stability
                        val chunkSize = 512
                        var offset = 0
                        while (offset < data.size) {
                            val len = minOf(chunkSize, data.size - offset)
                            out.write(data, offset, len)
                            out.flush()
                            offset += len
                            if (offset < data.size) Thread.sleep(20)
                        }
                    }
                    val writeMs = System.currentTimeMillis() - startMs
                    // On Z108's virtual BluetoothPrint bridge, ZCS's "Printing..." dialog and thermal head
                    // run for ~1.5-3.0s after write; closing the socket earlier sends State:DisConnected
                    // mid-print and intermittently triggers "Print error: Unknown error! Please try again.".
                    val drainDelayMs = if (z108BuiltIn) {
                        (2600L + (data.size * 2L)).coerceIn(2600L, 4500L)
                    } else {
                        (600L + (data.size / 2L)).coerceIn(600L, 1800L)
                    }
                    Log.i(
                        "Z108Printer",
                        "Wrote ${data.size}B (z108=$z108BuiltIn, connect=${connectMs}ms, write=${writeMs}ms); draining ${drainDelayMs}ms before close"
                    )
                    Thread.sleep(drainDelayMs)
                    PrintResult.Success
                } catch (e: IOException) {
                    Log.e("Z108Printer", "IOException printing to ${device.name ?: targetMac}", e)
                    PrintResult.Error("Printer error (${device.name ?: targetMac}): ${e.message ?: "connection failed"}")
                } catch (e: Exception) {
                    Log.e("Z108Printer", "Unexpected print failure", e)
                    PrintResult.Error("Print failed: ${e.message}")
                } finally {
                    runCatching { socket?.close() }
                    Log.i("Z108Printer", "Socket closed for ${device.name ?: targetMac}")
                    lastPrintFinishedAtMs = System.currentTimeMillis()
                }
            }
        } finally {
            _isPrinting.value = false
        }
    }

    @SuppressLint("MissingPermission")
    private fun openSppSocket(device: BluetoothDevice): BluetoothSocket {
        val attempts: List<() -> BluetoothSocket> = listOf(
            { device.createInsecureRfcommSocketToServiceRecord(sppUuid) },
            { device.createRfcommSocketToServiceRecord(sppUuid) },
            {
                val m = device.javaClass.getMethod("createInsecureRfcommSocket", Int::class.javaPrimitiveType)
                m.invoke(device, 1) as BluetoothSocket
            },
            {
                val m = device.javaClass.getMethod("createRfcommSocket", Int::class.javaPrimitiveType)
                m.invoke(device, 1) as BluetoothSocket
            },
        )
        var lastError: Exception? = null
        for (factory in attempts) {
            var candidate: BluetoothSocket? = null
            try {
                candidate = factory()
                candidate.connect()
                return candidate
            } catch (e: Exception) {
                lastError = e
                runCatching { candidate?.close() }
            }
        }
        throw IOException(lastError?.message ?: "Could not connect to Bluetooth printer")
    }

    private fun buildReceiptEscPos(receipt: ReceiptData, settings: StoreSettings): ByteArray {
        val cols = if (settings.paperWidth == 80) 48 else 32
        val sep = "-".repeat(cols)
        val doubleSep = "=".repeat(cols)
        val out = ByteArrayOutputStream()

        out.write(ESC_INIT)
        out.write(ALIGN_CENTER)

        // Store name
        out.write(BOLD_ON)
        out.write(sizeCommand(settings.storeNameSize))
        out.writeLine(asciiSafe(settings.storeName))
        out.write(BOLD_OFF)

        // Store address
        if (settings.storeAddress.isNotBlank()) {
            out.write(sizeCommand(settings.addressSize))
            val addrCols = effectiveCols(cols, settings.addressSize)
            for (line in wrapText(asciiSafe(settings.storeAddress), addrCols)) {
                out.writeLine(line)
            }
        }

        out.write(sizeCommand(0))
        out.writeLine(doubleSep)

        // Receipt metadata
        out.write(ALIGN_LEFT)
        val receiptLabel = when {
            receipt.saleNo != null && receipt.saleNo > 0 -> "Receipt #: ${receipt.saleNo}"
            receipt.isOfflineQueued -> "Receipt #: OFFLINE-PENDING"
            else -> "Receipt #: ${receipt.sharedId.take(8)}"
        }
        out.write(BOLD_ON)
        out.writeLine(receiptLabel)
        out.write(BOLD_OFF)

        if (settings.showDateTime) {
            out.writeLine("Date: ${asciiSafe(receipt.dateTime)}")
        }
        if (settings.showSeller && receipt.seller.isNotBlank()) {
            out.writeLine("Cashier: ${asciiSafe(receipt.seller)}")
        }
        if (receipt.deviceName.isNotBlank()) {
            out.writeLine("Device: ${asciiSafe(receipt.deviceName)}")
        }
        if (settings.showCustomer && receipt.customerName.isNotBlank()) {
            out.writeLine("Customer: ${asciiSafe(receipt.customerName)}")
        }
        out.writeLine(sep)

        // Items
        out.write(sizeCommand(settings.itemsSize))
        val itemsCols = effectiveCols(cols, settings.itemsSize)
        for (item in receipt.items) {
            val unitTag = if (item.saleType == "Kilos") "kg" else "ctn"
            out.write(BOLD_ON)
            for (nameLine in wrapText(asciiSafe(item.name), itemsCols)) {
                out.writeLine(nameLine)
            }
            out.write(BOLD_OFF)
            val left = "  ${formatQty(item.quantity)} $unitTag x ${formatNaira(item.price, asciiSafe = true)}"
            val right = formatNaira(item.total, asciiSafe = true)
            out.writeLine(padColumns(left, right, itemsCols))
        }

        out.write(sizeCommand(0))
        out.writeLine(sep)

        // Totals
        if (settings.showDiscount && receipt.discount > 0.0) {
            out.writeLine(padColumns("Subtotal:", formatNaira(receipt.subtotal, asciiSafe = true), cols))
            out.writeLine(padColumns("Discount:", "-${formatNaira(receipt.discount, asciiSafe = true)}", cols))
        }

        out.write(BOLD_ON)
        out.write(sizeCommand(settings.totalSize))
        val totalCols = effectiveCols(cols, settings.totalSize)
        out.writeLine(padColumns("TOTAL:", formatNaira(receipt.total, asciiSafe = true), totalCols))
        out.write(BOLD_OFF)
        out.write(sizeCommand(0))

        // Payment breakdown
        if (settings.showPaymentMethod && receipt.payments.isNotEmpty()) {
            out.writeLine(sep)
            for (p in receipt.payments) {
                val methodLabel = p.method.uppercase()
                out.writeLine(padColumns("Paid ($methodLabel):", formatNaira(p.amount, asciiSafe = true), cols))
            }
        }

        if (receipt.isOfflineQueued) {
            out.writeLine(sep)
            out.write(ALIGN_CENTER)
            out.writeLine("[OFFLINE COPY - WILL SYNC]")
            out.write(ALIGN_LEFT)
        }

        out.writeLine(doubleSep)

        // Footer & disclaimer
        out.write(ALIGN_CENTER)
        out.write(sizeCommand(settings.footerSize))
        val footerCols = effectiveCols(cols, settings.footerSize)
        if (settings.receiptFooter.isNotBlank()) {
            for (line in wrapText(asciiSafe(settings.receiptFooter), footerCols)) {
                out.writeLine(line)
            }
        }
        if (settings.receiptDisclaimer.isNotBlank()) {
            out.write(sizeCommand(0))
            for (line in wrapText(asciiSafe(settings.receiptDisclaimer), cols)) {
                out.writeLine(line)
            }
        }

        out.write("\n\n\n\n".toByteArray(Charsets.US_ASCII))
        if (shouldSendAutoCut(settings)) {
            out.write(PAPER_CUT)
        }
        return out.toByteArray()
    }

    /**
     * ESC/POS GS ! n size codes aligned with lib/receiptFormatter.ts (AGENTS.md §4):
     * 0 = Normal, 1 = Double Height, 2 = Double Width, 3 = Double Width + Height.
     */
    private fun sizeCommand(code: Int): ByteArray {
        val n: Byte = when (code) {
            1 -> 0x01 // Double height
            2 -> 0x10 // Double width
            3 -> 0x11 // Double width + height
            else -> 0x00 // Normal
        }
        return byteArrayOf(0x1D, 0x21, n)
    }

    private fun effectiveCols(baseCols: Int, sizeCode: Int): Int {
        return if (sizeCode == 2 || sizeCode == 3) (baseCols / 2).coerceAtLeast(12) else baseCols
    }

    private fun asciiSafe(text: String): String {
        return text
            .replace("\u20A6", "N") // Convert Naira symbol to ASCII 'N' for thermal printer compatibility
            .replace(Regex("[\u201C\u201D\u201E\u201F]"), "\"")
            .replace(Regex("[\u2018\u2019\u201A\u201B]"), "'")
            .replace(Regex("[\u2013\u2014\u2212]"), "-")
            .replace("\u2026", "...")
            .replace("\u00A0", " ")
            // Strip ASCII control characters (prevents ESC/GS byte injection) while preserving newlines
            .replace(Regex("[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]"), "")
            .replace(Regex("[^\\u0020-\\u007E\\n\\r\\t]"), "?")
    }

    private fun padColumns(left: String, right: String, width: Int): String {
        val spaces = width - left.length - right.length
        return if (spaces >= 1) {
            left + " ".repeat(spaces) + right
        } else {
            val maxLeft = (width - right.length - 1).coerceAtLeast(1)
            left.take(maxLeft) + " " + right
        }
    }

    private fun wrapText(text: String, width: Int): List<String> {
        val lines = mutableListOf<String>()
        for (rawLine in text.split("\n")) {
            var remaining = rawLine.trim()
            while (remaining.length > width) {
                var breakIdx = remaining.lastIndexOf(' ', width)
                if (breakIdx <= 0) breakIdx = width
                lines.add(remaining.substring(0, breakIdx).trim())
                remaining = remaining.substring(breakIdx).trim()
            }
            if (remaining.isNotEmpty()) lines.add(remaining)
        }
        return lines
    }

    private fun ByteArrayOutputStream.writeLine(text: String) {
        write((text + "\n").toByteArray(Charset.forName("ISO-8859-1")))
    }

    companion object {
        private val ESC_INIT = byteArrayOf(0x1B, 0x40)
        private val ALIGN_LEFT = byteArrayOf(0x1B, 0x61, 0x00)
        private val ALIGN_CENTER = byteArrayOf(0x1B, 0x61, 0x01)
        private val BOLD_ON = byteArrayOf(0x1B, 0x45, 0x01)
        private val BOLD_OFF = byteArrayOf(0x1B, 0x45, 0x00)
        private val PAPER_CUT = byteArrayOf(0x1D, 0x56, 0x42, 0x00)
    }
}
