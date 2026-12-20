package com.gpower.pos.hardware

import android.app.Activity
import android.content.Context
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.nfc.tech.IsoDep
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

data class NfcHardwareStatus(
    val supported: Boolean = false,
    val enabled: Boolean = false,
    val listening: Boolean = false,
    val lastDetectedCardUid: String = "",
    val lastCardType: String = "",
)

/**
 * Pluggable SoftPOS / Tap-to-Pay provider contract.
 * Replace DefaultNfcCardDetector with your licensed acquirer SDK
 * (e.g., Moniepoint, Paystack Terminal, Nomba, or Stripe Terminal Tap to Pay)
 * once merchant onboarding is complete.
 */
interface SoftPosPaymentProvider {
    val providerName: String
    fun isReady(): Boolean
}

class NfcPaymentManager(context: Context) : SoftPosPaymentProvider {
    private val nfcAdapter: NfcAdapter? = NfcAdapter.getDefaultAdapter(context)

    override val providerName: String = "Z108 Built-in NFC Reader"

    private val _status = MutableStateFlow(
        NfcHardwareStatus(
            supported = nfcAdapter != null,
            enabled = nfcAdapter?.isEnabled == true,
        )
    )
    val status: StateFlow<NfcHardwareStatus> = _status.asStateFlow()

    override fun isReady(): Boolean = nfcAdapter != null && nfcAdapter.isEnabled

    fun refreshHardwareState(): NfcHardwareStatus {
        val supported = nfcAdapter != null
        val enabled = nfcAdapter?.isEnabled == true
        _status.update { it.copy(supported = supported, enabled = enabled) }
        return _status.value
    }

    fun startCardTapListener(activity: Activity, onCardDetected: (uidHex: String, techSummary: String) -> Unit) {
        val adapter = nfcAdapter ?: return
        if (!adapter.isEnabled) {
            refreshHardwareState()
            return
        }

        val flags = NfcAdapter.FLAG_READER_NFC_A or
            NfcAdapter.FLAG_READER_NFC_B or
            NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK

        val started = runCatching {
            adapter.enableReaderMode(
                activity,
                { tag: Tag ->
                    val uidHex = tag.id?.joinToString(":") { b -> "%02X".format(b) }.orEmpty()
                    val isEmvIsoDep = IsoDep.get(tag) != null
                    val techLabel = if (isEmvIsoDep) "Contactless EMV (ISO-DEP)" else "NFC Tag"
                    _status.update {
                        it.copy(
                            lastDetectedCardUid = uidHex,
                            lastCardType = techLabel,
                        )
                    }
                    onCardDetected(uidHex, techLabel)
                },
                flags,
                null
            )
            true
        }.getOrDefault(false)

        if (started) {
            _status.update {
                it.copy(
                    supported = true,
                    enabled = true,
                    listening = true,
                )
            }
        }
    }

    fun stopCardTapListener(activity: Activity) {
        runCatching { nfcAdapter?.disableReaderMode(activity) }
        _status.update { it.copy(listening = false) }
    }
}
