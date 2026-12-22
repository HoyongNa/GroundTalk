package ai.groundstudio.talk

import android.nfc.cardemulation.HostApduService
import android.os.Bundle

/**
 * GroundTalk Hardware NFC HCE Responder (AID: F04754414C4B01)
 * Emits ONLY the ephemeral 90-second 6-digit pairing code while pairing modal is open.
 */
class GroundTalkHceService : HostApduService() {
    companion object {
        @Volatile
        var activePairCode: String = ""
        val SELECT_APDU_PREFIX = byteArrayOf(
            0x00, 0xA4.toByte(), 0x04, 0x00, 0x07,
            0xF0.toByte(), 0x47, 0x54, 0x41, 0x4C, 0x4B, 0x01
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
                return payload + SW_OK
            }
        }
        return SW_NOT_READY
    }

    override fun onDeactivated(reason: Int) {}
}
