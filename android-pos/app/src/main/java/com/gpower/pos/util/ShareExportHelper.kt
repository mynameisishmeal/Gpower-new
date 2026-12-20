package com.gpower.pos.util

import android.content.ClipData
import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import com.gpower.pos.data.model.AnalyticsSummary
import com.gpower.pos.data.model.SaleHistoryRow
import com.gpower.pos.data.model.StoreSettings
import com.gpower.pos.data.model.formatNaira
import com.gpower.pos.data.model.formatQty
import com.gpower.pos.data.model.roundCurrency
import java.io.File

object ShareExportHelper {

    private fun csvCell(value: Any?): String {
        val raw = value?.toString() ?: ""
        return if (raw.contains(',') || raw.contains('"') || raw.contains('\n') || raw.contains('\r')) {
            "\"${raw.replace("\"", "\"\"")}\""
        } else {
            raw
        }
    }

    fun exportSalesCsv(context: Context, rows: List<SaleHistoryRow>, filenameTag: String): Boolean {
        return runCatching {
            val sb = StringBuilder()
            sb.appendLine("SaleNo,Date,Time,Product,Type,Price,Quantity,Total,Payment,Seller,Device,Customer,Discount")
            for (r in rows) {
                sb.appendLine(
                    listOf(
                        r.saleNo,
                        r.saleDate,
                        r.saleTime,
                        r.productName,
                        r.saleType,
                        r.productPrice,
                        r.productQuantity,
                        r.productTotal,
                        r.paymentMethod,
                        r.seller,
                        r.deviceName,
                        r.customerName,
                        r.discount,
                    ).joinToString(",") { csvCell(it) }
                )
            }
            val safeTag = filenameTag.replace(Regex("[^A-Za-z0-9_-]+"), "_").take(30).ifBlank { "export" }
            shareCsvFile(context, "gpower-sales-$safeTag.csv", sb.toString(), "Export Sales CSV")
        }.getOrDefault(false)
    }

    fun exportAnalyticsCsv(context: Context, summary: AnalyticsSummary): Boolean {
        return runCatching {
            val sb = StringBuilder()
            sb.appendLine("Gpower CRM Analytics Report")
            sb.appendLine("Period,${csvCell(summary.periodLabel)}")
            if (summary.scopeLabel.isNotBlank()) {
                sb.appendLine("Scope,${csvCell(summary.scopeLabel)}")
            }
            sb.appendLine("Revenue,${summary.revenue}")
            sb.appendLine("Expenses,${summary.expenses}")
            sb.appendLine("Net Profit,${summary.netProfit}")
            sb.appendLine("Discounts,${summary.totalDiscount}")
            sb.appendLine("Receipts,${summary.receiptCount}")
            sb.appendLine("Avg Order Value,${summary.avgOrderValue}")
            sb.appendLine("Open Credit Owed,${summary.creditOwed}")
            sb.appendLine()
            sb.appendLine("Payment Method,Revenue")
            summary.paymentBreakdown.entries.sortedByDescending { it.value }.forEach { (m, v) ->
                sb.appendLine("${csvCell(m.uppercase())},$v")
            }
            sb.appendLine()
            sb.appendLine("Top Products,Quantity,Type,Revenue")
            summary.topProducts.forEach { p ->
                sb.appendLine("${csvCell(p.name)},${p.quantity},${csvCell(p.saleType)},${p.revenue}")
            }
            sb.appendLine()
            sb.appendLine("Top Customers,Receipts,Revenue")
            summary.topCustomers.forEach { c ->
                sb.appendLine("${csvCell(c.customerName)},${c.receiptCount},${c.revenue}")
            }
            sb.appendLine()
            sb.appendLine("Staff,Receipts,Revenue")
            summary.sellerLeaderboard.forEach { s ->
                sb.appendLine("${csvCell(s.seller)},${s.receiptCount},${s.revenue}")
            }
            if (summary.trend.isNotEmpty()) {
                sb.appendLine()
                sb.appendLine("Date,Receipts,Revenue")
                summary.trend.forEach { t ->
                    sb.appendLine("${csvCell(t.label)},${t.receiptCount},${t.revenue}")
                }
            }
            val safeTag = summary.periodLabel.replace(Regex("[^A-Za-z0-9_-]+"), "_").take(30)
            shareCsvFile(context, "gpower-analytics-$safeTag.csv", sb.toString(), "Export Analytics Report")
        }.getOrDefault(false)
    }

    fun buildReceiptPlainText(rows: List<SaleHistoryRow>, settings: StoreSettings): String {
        if (rows.isEmpty()) return ""
        val first = rows.first()
        val total = roundCurrency(rows.sumOf { it.productTotal })
        val discount = roundCurrency(rows.maxOfOrNull { it.discount } ?: 0.0)
        val payments = rows.groupBy { it.paymentMethod.lowercase() }
            .map { (m, g) -> m.uppercase() to roundCurrency(g.sumOf { it.productTotal }) }
        // Group split-payment duplicate rows and show pre-discount price * qty so Subtotal - Discount = Total
        val items = rows.groupBy { "${it.saleType}::${it.productName}::${it.productPrice}::${it.productQuantity}" }.values.map { grp ->
            val rep = grp.first()
            val preDiscountLine = roundCurrency(rep.productPrice * rep.productQuantity)
            Triple(rep.productName, "${formatQty(rep.productQuantity)} ${rep.saleType}", preDiscountLine)
        }
        val subtotal = roundCurrency(items.sumOf { it.third }.takeIf { it > 0.0 } ?: (total + discount))

        return buildString {
            appendLine(settings.storeName.ifBlank { "GPOWER CRM" })
            if (settings.storeAddress.isNotBlank()) appendLine(settings.storeAddress)
            appendLine("----------------------------")
            appendLine(if (first.saleNo > 0) "Receipt #${first.saleNo}" else "Offline Receipt")
            if (settings.showDateTime) appendLine("Date: ${first.saleDate} ${first.saleTime}".trim())
            if (settings.showSeller && first.seller.isNotBlank()) appendLine("Cashier: ${first.seller}")
            if (first.deviceName.isNotBlank()) appendLine("Device: ${first.deviceName}")
            if (settings.showCustomer && first.customerName.isNotBlank()) appendLine("Customer: ${first.customerName}")
            appendLine("----------------------------")
            items.forEach { (name, qty, amt) ->
                appendLine("$name")
                appendLine("  $qty   ${formatNaira(amt)}")
            }
            appendLine("----------------------------")
            appendLine("Subtotal: ${formatNaira(subtotal)}")
            if (settings.showDiscount && discount > 0.0) {
                appendLine("Discount: -${formatNaira(discount)}")
            }
            appendLine("TOTAL: ${formatNaira(total)}")
            if (settings.showPaymentMethod) {
                payments.forEach { (m, amt) -> appendLine("Paid ($m): ${formatNaira(amt)}") }
            }
            if (settings.receiptFooter.isNotBlank()) {
                appendLine("----------------------------")
                appendLine(settings.receiptFooter)
            }
            if (settings.receiptDisclaimer.isNotBlank()) {
                appendLine(settings.receiptDisclaimer)
            }
        }
    }

    fun sharePlainText(context: Context, title: String, text: String): Boolean {
        return runCatching {
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_SUBJECT, title)
                putExtra(Intent.EXTRA_TEXT, text)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(Intent.createChooser(intent, title).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            true
        }.getOrDefault(false)
    }

    private fun shareCsvFile(context: Context, fileName: String, content: String, chooserTitle: String): Boolean {
        val dir = File(context.cacheDir, "exports").apply { mkdirs() }
        val file = File(dir, fileName)
        file.writeText(content, Charsets.UTF_8)
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/csv"
            putExtra(Intent.EXTRA_SUBJECT, fileName)
            putExtra(Intent.EXTRA_STREAM, uri)
            clipData = ClipData.newRawUri(fileName, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        val chooser = Intent.createChooser(intent, chooserTitle).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(chooser)
        return true
    }
}
