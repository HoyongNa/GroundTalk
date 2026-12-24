package ai.groundstudio.talk

import android.nfc.cardemulation.HostApduService
import android.os.Bundle

/**
 * GroundTalk v1.2.0 Hardware NFC HCE Card Emulator (AID: F04754414C4B01)
 * Emits ONLY an ephemeral 90s pairing token ("GT:<6-char-token>") during active
 * randomized HCE <-> Reader auto-flip touch pairing.
 */
class GroundTalkHceService : HostApduService() {
    companion object {
        @Volatile
        var activeToken: String = ""

        /** Optional 8-hex SHA-256 prefix of initiator ECDH pubKey (blocks relay MITM over physical NFC!) */
        @Volatile
        var activePubCommit: String = ""

        @Volatile
        var onTokenServed: (() -> Unit)? = null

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
        val tok = activeToken
        if (commandApdu == null || tok.length != 6) return SW_NOT_READY
        if (commandApdu.size >= SELECT_APDU_PREFIX.size) {
            var match = true
            for (i in SELECT_APDU_PREFIX.indices) {
                if (commandApdu[i] != SELECT_APDU_PREFIX[i]) { match = false; break }
            }
            if (match) {
                val commit = activePubCommit
                val text = if (commit.length == 8) "GT:$tok:$commit" else "GT:$tok"
                val payload = text.toByteArray(Charsets.UTF_8)
                try { onTokenServed?.invoke() } catch (_: Throwable) {}
                return payload + SW_OK
            }
        }
        return SW_NOT_READY
    }

    override fun onDeactivated(reason: Int) {}
}
