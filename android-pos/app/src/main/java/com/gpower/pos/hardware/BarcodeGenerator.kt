package com.gpower.pos.hardware

import android.graphics.Bitmap
import android.graphics.Color
import com.google.zxing.BarcodeFormat
import com.google.zxing.MultiFormatWriter

/**
 * Generates crisp EAN-13 or CODE-128 Bitmaps for on-screen barcode preview and label verification.
 */
object BarcodeGenerator {
    fun generateBitmap(code: String, width: Int = 520, height: Int = 180): Bitmap? {
        val trimmed = code.trim()
        if (trimmed.isEmpty()) return null

        val format = if (trimmed.length == 13 && trimmed.all { it.isDigit() }) {
            BarcodeFormat.EAN_13
        } else {
            BarcodeFormat.CODE_128
        }

        return runCatching {
            val matrix = MultiFormatWriter().encode(trimmed, format, width, height)
            val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            for (x in 0 until width) {
                for (y in 0 until height) {
                    bmp.setPixel(x, y, if (matrix.get(x, y)) Color.BLACK else Color.WHITE)
                }
            }
            bmp
        }.getOrNull()
    }
}
