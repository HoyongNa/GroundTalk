package ai.groundstudio.talk

import android.nfc.cardemulation.HostApduService
import android.os.Bundle
import java.io.ByteArrayOutputStream

/**
 * GroundTalk v3.41.0 Dual-Stack Hardware NFC HCE Service:
 *   1. Custom AID (`F04754414C4B01`): 0.1s direct E2E pairing token (`GT:<tok>[:<commit>]`)
 *      when both phones have GroundTalk open.
 *   2. Standard NFC Forum Type-4 Tag v2.0 NDEF AID (`D2760000850101`):
 *      Serves a pure standard Well-Known URI Record (NO Android Application Record / NO Play Store).
 *      - If the peer phone ALREADY has GroundTalk installed (even when closed): Android matches
 *        `NDEF_DISCOVERED` to GroundTalk and opens the E2E chat room immediately!
 *      - If the peer phone does NOT have GroundTalk installed: Android opens the URI in browser
 *        and immediately downloads the signed APK over local Wi-Fi direct (1-2s) or HTTPS fallback!
 */
class GroundTalkHceService : HostApduService() {
    companion object {
        @Volatile
        var activeToken: String = ""

        /** Optional 8-hex SHA-256 prefix of initiator ECDH pubKey (blocks relay MITM over physical NFC!) */
        @Volatile
        var activePubCommit: String = ""

        /** Active standard Type-4 NDEF URI (LAN direct APK server URL or HTTPS fallback installer URL) */
        @Volatile
        var activeNdefUrl: String = ""

        @Volatile
        var onTokenServed: (() -> Unit)? = null

        @Volatile
        var onNdefServed: (() -> Unit)? = null

        val SELECT_APDU_PREFIX = byteArrayOf(
            0x00, 0xA4.toByte(), 0x04, 0x00, 0x07,
            0xF0.toByte(), 0x47, 0x54, 0x41, 0x4C, 0x4B, 0x01
        )
        val SELECT_APDU_WITH_LE = byteArrayOf(
            0x00, 0xA4.toByte(), 0x04, 0x00, 0x07,
            0xF0.toByte(), 0x47, 0x54, 0x41, 0x4C, 0x4B, 0x01, 0x00
        )

        // NFC Forum Type-4 Tag Application AID: D2760000850101
        private val SELECT_NDEF_APP = byteArrayOf(
            0x00, 0xA4.toByte(), 0x04, 0x00, 0x07,
            0xD2.toByte(), 0x76, 0x00, 0x00, 0x85.toByte(), 0x01, 0x01
        )

        // Standard T4T v2.0 Capability Container (15 bytes, read-only, max NDEF = 1024 bytes)
        private val CC_FILE = byteArrayOf(
            0x00, 0x0F,             // CCLEN = 15
            0x20,                   // Mapping Version 2.0
            0x00, 0xF6.toByte(),    // MLe = 246 bytes
            0x00, 0xF6.toByte(),    // MLc = 246 bytes
            0x04, 0x06,             // NDEF File Control TLV (T=04, L=06)
            0xE1.toByte(), 0x04,    // NDEF File ID = E104
            0x04, 0x00,             // Max NDEF file size = 1024 bytes
            0x00,                   // Read access: free
            0xFF.toByte()           // Write access: read-only
        )

        private val SW_OK = byteArrayOf(0x90.toByte(), 0x00)
        private val SW_NOT_READY = byteArrayOf(0x69, 0x85.toByte())
        private val SW_FILE_NOT_FOUND = byteArrayOf(0x6A, 0x82.toByte())
        private val SW_WRONG_PARAMS = byteArrayOf(0x6A, 0x86.toByte())

        private const val APP_NONE = 0
        private const val APP_NDEF = 1
        private const val FILE_NONE = 0
        private const val FILE_CC = 1
        private const val FILE_NDEF = 2

        /** Encodes a URL into an NFC Forum Type-4 NDEF file (2-byte NLEN + Well-Known URI Record) */
        fun buildType4NdefUriFile(url: String): ByteArray {
            val clean = url.trim()
            if (clean.isEmpty()) return byteArrayOf(0x00, 0x00)
            val prefixCode: Byte
            val bodyStr: String
            when {
                clean.startsWith("https://www.") -> {
                    prefixCode = 0x02
                    bodyStr = clean.removePrefix("https://www.")
                }
                clean.startsWith("http://www.") -> {
                    prefixCode = 0x01
                    bodyStr = clean.removePrefix("http://www.")
                }
                clean.startsWith("https://") -> {
                    prefixCode = 0x04
                    bodyStr = clean.removePrefix("https://")
                }
                clean.startsWith("http://") -> {
                    prefixCode = 0x03
                    bodyStr = clean.removePrefix("http://")
                }
                else -> {
                    prefixCode = 0x00
                    bodyStr = clean
                }
            }
            val bodyBytes = bodyStr.toByteArray(Charsets.UTF_8)
            val payloadLen = 1 + bodyBytes.size
            val msgOut = ByteArrayOutputStream(payloadLen + 10)
            if (payloadLen <= 255) {
                // Short Record (SR=1): MB=1 ME=1 CF=0 SR=1 IL=0 TNF=0x01 -> 0xD1
                msgOut.write(0xD1)
                msgOut.write(0x01) // Type Length = 1 ('U')
                msgOut.write(payloadLen and 0xFF)
            } else {
                // Normal Record (SR=0): 0xC1
                msgOut.write(0xC1)
                msgOut.write(0x01)
                msgOut.write((payloadLen ushr 24) and 0xFF)
                msgOut.write((payloadLen ushr 16) and 0xFF)
                msgOut.write((payloadLen ushr 8) and 0xFF)
                msgOut.write(payloadLen and 0xFF)
            }
            msgOut.write(0x55) // 'U' (URI)
            msgOut.write(prefixCode.toInt() and 0xFF)
            msgOut.write(bodyBytes)
            val ndefMsg = msgOut.toByteArray()
            val nlen = ndefMsg.size
            val file = ByteArray(2 + nlen)
            file[0] = ((nlen ushr 8) and 0xFF).toByte()
            file[1] = (nlen and 0xFF).toByte()
            System.arraycopy(ndefMsg, 0, file, 2, nlen)
            return file
        }
    }

    private var selectedApp: Int = APP_NONE
    private var selectedFile: Int = FILE_NONE
    private var cachedNdefFile: ByteArray = byteArrayOf(0x00, 0x00)
    private var ndefNotifiedThisTap: Boolean = false

    private fun startsWithPrefix(apdu: ByteArray, prefix: ByteArray): Boolean {
        if (apdu.size < prefix.size) return false
        for (i in prefix.indices) {
            if (apdu[i] != prefix[i]) return false
        }
        return true
    }

    override fun processCommandApdu(commandApdu: ByteArray?, extras: Bundle?): ByteArray {
        if (commandApdu == null || commandApdu.size < 4) return SW_NOT_READY

        // 1. GroundTalk Custom 0.1s Fast Pairing AID (F04754414C4B01)
        if (startsWithPrefix(commandApdu, SELECT_APDU_PREFIX)) {
            selectedApp = APP_NONE
            selectedFile = FILE_NONE
            val tok = activeToken
            if (tok.length != 6) return SW_NOT_READY
            val commit = activePubCommit
            val text = if (commit.length == 8) "GT:$tok:$commit" else "GT:$tok"
            val payload = text.toByteArray(Charsets.UTF_8)
            try { onTokenServed?.invoke() } catch (_: Throwable) {}
            return payload + SW_OK
        }

        // 2. Standard NFC Forum Type-4 Tag NDEF AID (D2760000850101)
        if (startsWithPrefix(commandApdu, SELECT_NDEF_APP)) {
            val url = activeNdefUrl.trim()
            if (url.isEmpty()) return SW_NOT_READY
            selectedApp = APP_NDEF
            selectedFile = FILE_NONE
            cachedNdefFile = buildType4NdefUriFile(url)
            ndefNotifiedThisTap = false
            return SW_OK
        }

        if (selectedApp != APP_NDEF) return SW_NOT_READY

        val cla = commandApdu[0].toInt() and 0xFF
        val ins = commandApdu[1].toInt() and 0xFF
        val p1 = commandApdu[2].toInt() and 0xFF
        val p2 = commandApdu[3].toInt() and 0xFF

        // 3. SELECT FILE (00 A4 00 0C 02 <FID_HI> <FID_LO>)
        if (cla == 0x00 && ins == 0xA4 && p1 == 0x00) {
            if (commandApdu.size >= 7 && (commandApdu[4].toInt() and 0xFF) == 0x02) {
                val fidHi = commandApdu[5].toInt() and 0xFF
                val fidLo = commandApdu[6].toInt() and 0xFF
                if (fidHi == 0xE1 && fidLo == 0x03) {
                    selectedFile = FILE_CC
                    return SW_OK
                }
                if (fidHi == 0xE1 && fidLo == 0x04) {
                    val url = activeNdefUrl.trim()
                    if (url.isNotEmpty()) cachedNdefFile = buildType4NdefUriFile(url)
                    selectedFile = FILE_NDEF
                    return SW_OK
                }
            }
            return SW_FILE_NOT_FOUND
        }

        // 4. READ BINARY (00 B0 <offsetHi> <offsetLo> <Le>)
        if (cla == 0x00 && ins == 0xB0) {
            val file = when (selectedFile) {
                FILE_CC -> CC_FILE
                FILE_NDEF -> cachedNdefFile
                else -> return SW_FILE_NOT_FOUND
            }
            val offset = (p1 shl 8) or p2
            if (offset > file.size) return SW_WRONG_PARAMS
            val rawLe = if (commandApdu.size >= 5) (commandApdu[4].toInt() and 0xFF) else 0
            val reqLen = if (rawLe == 0) 256 else rawLe
            val avail = (file.size - offset).coerceAtLeast(0)
            val take = minOf(reqLen, avail)
            val out = ByteArray(take + 2)
            if (take > 0) System.arraycopy(file, offset, out, 0, take)
            out[take] = 0x90.toByte()
            out[take + 1] = 0x00
            if (selectedFile == FILE_NDEF && !ndefNotifiedThisTap && offset + take >= file.size && file.size > 2) {
                ndefNotifiedThisTap = true
                try { onNdefServed?.invoke() } catch (_: Throwable) {}
            }
            return out
        }

        return SW_NOT_READY
    }

    override fun onDeactivated(reason: Int) {
        selectedApp = APP_NONE
        selectedFile = FILE_NONE
        ndefNotifiedThisTap = false
    }
}
