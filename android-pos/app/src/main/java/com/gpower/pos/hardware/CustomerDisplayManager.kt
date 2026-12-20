package com.gpower.pos.hardware

import android.app.Presentation
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.hardware.display.DisplayManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.TextUtils
import android.util.TypedValue
import android.view.Display
import android.view.Gravity
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import com.gpower.pos.R
import com.gpower.pos.data.model.CartItem
import com.gpower.pos.data.model.formatNaira
import com.gpower.pos.data.model.formatQty
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

sealed class CustomerScreenState {
    data class Welcome(val storeName: String, val subtitle: String = "Welcome! Ready to serve you") : CustomerScreenState()
    data class ActiveCart(
        val storeName: String,
        val items: List<CartItem>,
        val subtotal: Double,
        val discount: Double,
        val total: Double,
    ) : CustomerScreenState()
    data class AwaitingPayment(
        val storeName: String,
        val total: Double,
        val prompt: String = "Please Pay / Tap Card",
    ) : CustomerScreenState()
    data class ThankYou(
        val storeName: String,
        val totalPaid: Double,
        val receiptLabel: String,
    ) : CustomerScreenState()
}

data class SecondaryDisplayInfo(
    val detected: Boolean = false,
    val displayId: Int = -1,
    val name: String = "Not detected",
    val width: Int = 0,
    val height: Int = 0,
    val active: Boolean = false,
)

/**
 * Drives the ZCS Z108 secondary 480x480 customer-facing display ("Serial Display", displayId 2)
 * using Android's standard DisplayManager + Presentation API — zero proprietary ZCS SDK needed.
 */
class CustomerDisplayManager(private val activityContext: Context) {
    private val displayManager = activityContext.getSystemService(Context.DISPLAY_SERVICE) as DisplayManager
    private val mainHandler = Handler(Looper.getMainLooper())
    private var presentation: CustomerDisplayPresentation? = null
    private var currentState: CustomerScreenState = CustomerScreenState.Welcome("GPOWER CRM")
    private var resetRunnable: Runnable? = null

    private val _displayInfo = MutableStateFlow(SecondaryDisplayInfo())
    val displayInfo: StateFlow<SecondaryDisplayInfo> = _displayInfo.asStateFlow()

    private val displayListener = object : DisplayManager.DisplayListener {
        override fun onDisplayAdded(displayId: Int) = attachIfAvailable()
        override fun onDisplayRemoved(displayId: Int) {
            if (presentation?.display?.displayId == displayId) {
                detach()
            }
            refreshDisplayInfo()
        }
        override fun onDisplayChanged(displayId: Int) = refreshDisplayInfo()
    }

    fun start() {
        displayManager.registerDisplayListener(displayListener, mainHandler)
        attachIfAvailable()
    }

    fun stop() {
        resetRunnable?.let { mainHandler.removeCallbacks(it) }
        resetRunnable = null
        mainHandler.removeCallbacksAndMessages(null)
        runCatching { displayManager.unregisterDisplayListener(displayListener) }
        detach()
    }

    fun findSecondaryDisplay(): Display? {
        // 1. Prefer displays flagged as FLAG_PRESENTATION (Z108 displayId 2 has FLAG_PRESENTATION)
        val presentationDisplays = displayManager.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION)
        val firstPresentation = presentationDisplays.firstOrNull { it.displayId != Display.DEFAULT_DISPLAY }
        if (firstPresentation != null) return firstPresentation

        // 2. Fallback: any non-default attached display
        return displayManager.displays.firstOrNull { it.displayId != Display.DEFAULT_DISPLAY }
    }

    fun attachIfAvailable() {
        mainHandler.post {
            val secondary = findSecondaryDisplay()
            if (secondary == null) {
                detach()
                _displayInfo.value = SecondaryDisplayInfo(detected = false)
                return@post
            }

            if (presentation?.display?.displayId == secondary.displayId && presentation?.isShowing == true) {
                presentation?.render(currentState)
                refreshDisplayInfo()
                return@post
            }

            detach()
            try {
                val pres = CustomerDisplayPresentation(activityContext, secondary)
                pres.show()
                pres.render(currentState)
                presentation = pres
                refreshDisplayInfo()
            } catch (_: Exception) {
                presentation = null
                refreshDisplayInfo()
            }
        }
    }

    private fun refreshDisplayInfo() {
        val secondary = findSecondaryDisplay()
        if (secondary == null) {
            _displayInfo.value = SecondaryDisplayInfo(detected = false)
            return
        }
        val mode = secondary.mode
        _displayInfo.value = SecondaryDisplayInfo(
            detected = true,
            displayId = secondary.displayId,
            name = secondary.name ?: "Secondary Display",
            width = mode.physicalWidth,
            height = mode.physicalHeight,
            active = presentation?.isShowing == true,
        )
    }

    fun detach() {
        runCatching { presentation?.dismiss() }
        presentation = null
    }

    fun updateState(state: CustomerScreenState, autoResetToWelcomeStore: String? = null) {
        currentState = state
        resetRunnable?.let { mainHandler.removeCallbacks(it) }
        resetRunnable = null

        mainHandler.post {
            if (presentation == null || presentation?.isShowing != true) {
                attachIfAvailable()
            } else {
                presentation?.render(state)
            }
        }

        if (autoResetToWelcomeStore != null) {
            val runnable = Runnable {
                updateState(CustomerScreenState.Welcome(autoResetToWelcomeStore))
            }
            resetRunnable = runnable
            mainHandler.postDelayed(runnable, 6000L)
        }
    }
}

/**
 * High-contrast dark POS presentation UI tuned specifically for the Z108's 480x480 square customer display.
 */
private class CustomerDisplayPresentation(
    context: Context,
    display: Display,
) : Presentation(context, display) {

    private lateinit var storeTitleView: TextView
    private lateinit var bodyContainer: LinearLayout
    private lateinit var footerLabelView: TextView
    private lateinit var totalAmountView: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0B1120"))
            setPadding(24, 20, 24, 20)
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }

        storeTitleView = TextView(context).apply {
            setTextColor(Color.parseColor("#60A5FA"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER_HORIZONTAL
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }

        val dividerTop = android.view.View(context).apply {
            setBackgroundColor(Color.parseColor("#1E293B"))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 2).apply {
                topMargin = 10
                bottomMargin = 12
            }
        }

        bodyContainer = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f,
            )
        }

        val totalBox = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#111C33"))
            setPadding(18, 14, 18, 14)
            gravity = Gravity.CENTER_HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply {
                topMargin = 12
            }
        }

        footerLabelView = TextView(context).apply {
            setTextColor(Color.parseColor("#94A3B8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            gravity = Gravity.CENTER_HORIZONTAL
        }

        totalAmountView = TextView(context).apply {
            setTextColor(Color.parseColor("#34D399"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 30f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER_HORIZONTAL
        }

        totalBox.addView(footerLabelView)
        totalBox.addView(totalAmountView)

        root.addView(storeTitleView)
        root.addView(dividerTop)
        root.addView(bodyContainer)
        root.addView(totalBox)

        setContentView(root)
    }

    fun render(state: CustomerScreenState) {
        if (!::storeTitleView.isInitialized) return
        bodyContainer.removeAllViews()

        when (state) {
            is CustomerScreenState.Welcome -> {
                storeTitleView.text = state.storeName.uppercase()
                bodyContainer.gravity = Gravity.CENTER
                bodyContainer.addView(
                    ImageView(context).apply {
                        setImageResource(R.drawable.gpower_logo)
                        scaleType = ImageView.ScaleType.FIT_CENTER
                        setBackgroundColor(Color.WHITE)
                        setPadding(12, 12, 12, 12)
                        layoutParams = LinearLayout.LayoutParams(124, 124).apply {
                            bottomMargin = 16
                        }
                    }
                )
                bodyContainer.addView(
                    TextView(context).apply {
                        text = state.subtitle
                        setTextColor(Color.WHITE)
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
                        typeface = Typeface.DEFAULT_BOLD
                        gravity = Gravity.CENTER
                    }
                )
                footerLabelView.text = "GPOWER SMART POS"
                totalAmountView.text = "READY"
                totalAmountView.setTextColor(Color.parseColor("#38BDF8"))
            }

            is CustomerScreenState.ActiveCart -> {
                storeTitleView.text = state.storeName.uppercase()
                bodyContainer.gravity = Gravity.TOP
                // Show last 5 items cleanly on the 480x480 screen
                val visible = state.items.takeLast(5)
                if (state.items.size > 5) {
                    bodyContainer.addView(
                        TextView(context).apply {
                            text = "... +${state.items.size - 5} earlier item(s)"
                            setTextColor(Color.parseColor("#94A3B8"))
                            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                        }
                    )
                }
                for (ci in visible) {
                    val row = LinearLayout(context).apply {
                        orientation = LinearLayout.HORIZONTAL
                        setPadding(0, 5, 0, 5)
                    }
                    val unit = if (ci.item.isCarton) "ctn" else "kg"
                    val left = TextView(context).apply {
                        text = "${formatQty(ci.quantity)}$unit ${ci.item.name}"
                        setTextColor(Color.WHITE)
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                        maxLines = 1
                        ellipsize = TextUtils.TruncateAt.END
                        layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                    }
                    val right = TextView(context).apply {
                        text = formatNaira(ci.lineTotal)
                        setTextColor(Color.parseColor("#E2E8F0"))
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                        typeface = Typeface.DEFAULT_BOLD
                    }
                    row.addView(left)
                    row.addView(right)
                    bodyContainer.addView(row)
                }

                footerLabelView.text = if (state.discount > 0) {
                    "${state.items.size} item(s) • Discount -${formatNaira(state.discount)}"
                } else {
                    "TOTAL TO PAY (${state.items.size} item${if (state.items.size == 1) "" else "s"})"
                }
                totalAmountView.text = formatNaira(state.total)
                totalAmountView.setTextColor(Color.parseColor("#34D399"))
            }

            is CustomerScreenState.AwaitingPayment -> {
                storeTitleView.text = state.storeName.uppercase()
                bodyContainer.gravity = Gravity.CENTER
                bodyContainer.addView(
                    TextView(context).apply {
                        text = state.prompt
                        setTextColor(Color.parseColor("#FBBF24"))
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
                        typeface = Typeface.DEFAULT_BOLD
                        gravity = Gravity.CENTER
                    }
                )
                footerLabelView.text = "AMOUNT DUE"
                totalAmountView.text = formatNaira(state.total)
                totalAmountView.setTextColor(Color.parseColor("#FBBF24"))
            }

            is CustomerScreenState.ThankYou -> {
                storeTitleView.text = state.storeName.uppercase()
                bodyContainer.gravity = Gravity.CENTER
                bodyContainer.addView(
                    TextView(context).apply {
                        text = "PAYMENT RECEIVED"
                        setTextColor(Color.parseColor("#34D399"))
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
                        typeface = Typeface.DEFAULT_BOLD
                        gravity = Gravity.CENTER
                    }
                )
                bodyContainer.addView(
                    TextView(context).apply {
                        text = "Thank you for your patronage!\n${state.receiptLabel}"
                        setTextColor(Color.WHITE)
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                        gravity = Gravity.CENTER
                        setPadding(0, 10, 0, 0)
                    }
                )
                footerLabelView.text = "TOTAL PAID"
                totalAmountView.text = formatNaira(state.totalPaid)
                totalAmountView.setTextColor(Color.parseColor("#34D399"))
            }
        }
    }
}
