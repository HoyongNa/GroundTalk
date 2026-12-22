package ai.groundstudio.talk

import android.nfc.cardemulation.HostApduService
import android.os.Bundle

/**
 * GroundTalk Hardware NFC HCE Card Emulator (AID: F04754414C4B01)
 * Active ONLY on Phone A ("NFC 열기") while pairing dialog is open.
 * Accepts both 12-byte (no Le) and 13-byte (with Le=0x00) ISO 7816-4 SELECT AID APDUs.
 */
class GroundTalkHceService : HostApduService() {
    companion object {
        @Volatile
        var activePairCode: String = ""

        @Volatile
        var onCodeServed: (() -> Unit)? = null

        val SELECT_APDU_PREFIX = byteArrayOf(
            0x00, 0xA4.toByte(), 0x04, 0x00, 0x07,
            0xF0.toByte(), 0x47, 0x54, 0x41, 0x4C, 0x4B, 0x01
        )
        val SELECT_APDU_WITH_LE = byteArrayOf(
            0x00, 0xA4.toByte(), 0x04, 0x00, 0x07,
            0xF0.toByte(), 0x47, 0x54, 0x41, 0x4C, 0x4B, 0x01, 0x00
        )
        private val SW_OK = byteArrayOf(0x90.toByte(), 0x00)
        private val SW_NOT_READY = byteArrayOf(0x69, 0x85.toByte())
    }

    override fun processCommandApdu(commandApdu: ByteArray?, extras: Bundle?): ByteArray {
        val code = activePairCode
        if (commandApdu == null || code.length != 6) return SW_NOT_READY
        if (commandApdu.size >= SELECT_APDU_PREFIX.size) {
            var match = true
            for (i in SELECT_APDU_PREFIX.indices) {
                if (commandApdu[i] != SELECT_APDU_PREFIX[i]) { match = false; break }
            }
            if (match) {
                val payload = "GT:$code".toByteArray(Charsets.UTF_8)
                try { onCodeServed?.invoke() } catch (_: Throwable) {}
                return payload + SW_OK
            }
        }
        return SW_NOT_READY
    }

    override fun onDeactivated(reason: Int) {}
}
