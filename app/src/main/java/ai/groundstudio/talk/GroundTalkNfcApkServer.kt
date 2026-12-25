package ai.groundstudio.talk

import android.content.Context
import android.os.Build
import java.io.BufferedInputStream
import java.io.BufferedReader
import java.io.File
import java.io.FileInputStream
import java.io.InputStreamReader
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * GroundTalk v3.41.0 — Zero-Disk Local Wi-Fi Direct APK Installer Server (Port 38800).
 *
 * Streams THIS phone's own signed APK (`applicationInfo.sourceDir`) directly over same-Wi-Fi LAN
 * in ~1-2 seconds when tapped via standard NFC Forum Type-4 NDEF by a phone that does NOT have
 * GroundTalk installed yet (0% Google Play Store, 0% external internet needed on Wi-Fi!).
 *
 * Strict Security Allowlist:
 *   - Serves ONLY `/gt` (tiny instant auto-download Korean HTML page) and `/GroundTalk.apk`.
 *   - Zero directory traversal, zero private data access, bounded 4-thread pool & 15s timeouts.
 */
class GroundTalkNfcApkServer(private val context: Context) {
    companion object {
        const val DEFAULT_PORT = 38800
        const val FALLBACK_INSTALL_BASE = "https://hoyongna.github.io/talk/install.html"
        const val FALLBACK_APK_URL = "https://github.com/HoyongNa/GroundTalk/releases/download/latest/GroundTalk-v4.3.1-android.apk"
    }

    private val running = AtomicBoolean(false)
    private val lock = Any()
    private var serverSocket: ServerSocket? = null
    private var acceptThread: Thread? = null
    private val workerPool = Executors.newFixedThreadPool(4)
    @Volatile var boundPort: Int = 0
        private set
    @Volatile var lastServedAtMs: Long = 0L
        private set

    fun startIfNeeded(): Int {
        synchronized(lock) {
            if (running.get() && boundPort > 0) return boundPort
            stopLocked()
            val ss = try {
                ServerSocket().apply {
                    reuseAddress = true
                    bind(InetSocketAddress(DEFAULT_PORT))
                }
            } catch (_: Throwable) {
                try {
                    ServerSocket().apply {
                        reuseAddress = true
                        bind(InetSocketAddress(0))
                    }
                } catch (_: Throwable) {
                    return 0
                }
            }
            serverSocket = ss
            boundPort = ss.localPort
            running.set(true)
            acceptThread = Thread({
                TalkNative.pinSafe(TalkNative.ROLE_IO_NET)
                while (running.get()) {
                    val client = try {
                        ss.accept()
                    } catch (_: Throwable) {
                        break
                    }
                    try {
                        workerPool.execute { handleClient(client) }
                    } catch (_: Throwable) {
                        try { client.close() } catch (_: Throwable) {}
                    }
                }
            }, "gt-nfc-apk-srv").apply {
                isDaemon = true
                start()
            }
            return boundPort
        }
    }

    fun stop() {
        synchronized(lock) { stopLocked() }
    }

    private fun stopLocked() {
        running.set(false)
        boundPort = 0
        try { serverSocket?.close() } catch (_: Throwable) {}
        serverSocket = null
        acceptThread = null
    }

    fun getBestLanIpv4(): String {
        var fallbackIp = ""
        try {
            val ifaces = NetworkInterface.getNetworkInterfaces() ?: return ""
            while (ifaces.hasMoreElements()) {
                val nif = ifaces.nextElement()
                if (!nif.isUp || nif.isLoopback || nif.isVirtual) continue
                val name = (nif.name ?: "").lowercase()
                if (name.startsWith("rmnet") || name.startsWith("ccmni") || name.startsWith("tun") || name.startsWith("ppp")) continue
                val addrs = nif.inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (addr is Inet4Address && !addr.isLoopbackAddress && addr.isSiteLocalAddress) {
                        val ip = addr.hostAddress ?: continue
                        if (name.startsWith("wlan") || name.startsWith("swlan") || name.startsWith("ap")) {
                            return ip
                        }
                        if (fallbackIp.isEmpty()) fallbackIp = ip
                    }
                }
            }
        } catch (_: Throwable) {}
        return fallbackIp
    }

    /**
     * Builds the unified standard NFC Type-4 NDEF URL:
     *   - Same Wi-Fi / Hotspot available -> `http://<LAN_IP>:38800/gt?p=<tok>&c=<commit>`
     *   - Cellular only (5G/LTE)         -> `https://hoyongna.github.io/talk/install.html?p=<tok>&c=<commit>`
     */
    fun buildNdefUrl(token: String, pubCommit: String): Pair<String, String> {
        val qs = buildString {
            val cleanTok = token.filter { it.isLetterOrDigit() }.take(6)
            val cleanCommit = pubCommit.filter { it.isLetterOrDigit() }.take(8).lowercase()
            if (cleanTok.length == 6) {
                append("?p=").append(cleanTok)
                if (cleanCommit.length == 8) append("&c=").append(cleanCommit)
            }
        }
        val lanIp = getBestLanIpv4()
        val port = if (lanIp.isNotEmpty()) startIfNeeded() else 0
        return if (lanIp.isNotEmpty() && port > 0) {
            Pair("http://$lanIp:$port/gt$qs", "lan")
        } else {
            Pair("$FALLBACK_INSTALL_BASE$qs", "web")
        }
    }

    private fun getVersionName(): String {
        return try {
            val pi = context.packageManager.getPackageInfo(context.packageName, 0)
            pi.versionName ?: "4.3.1"
        } catch (_: Throwable) {
            "4.3.1"
        }
    }

    private fun handleClient(socket: Socket) {
        try {
            socket.soTimeout = 15_000
            socket.tcpNoDelay = true
            val reader = BufferedReader(InputStreamReader(socket.getInputStream(), Charsets.UTF_8))
            val reqLine = reader.readLine() ?: return
            // Drain headers up to blank line (bounded)
            var hdrCount = 0
            while (hdrCount < 48) {
                val ln = reader.readLine() ?: break
                if (ln.isEmpty()) break
                hdrCount++
            }
            val parts = reqLine.split(' ')
            if (parts.size < 2) return
            val method = parts[0].uppercase()
            if (method != "GET" && method != "HEAD") {
                sendSimple(socket, 405, "text/plain", "Method Not Allowed".toByteArray(), headOnly = false)
                return
            }
            val rawTarget = parts[1]
            val qIdx = rawTarget.indexOf('?')
            val reqPath = if (qIdx >= 0) rawTarget.substring(0, qIdx) else rawTarget
            val query = if (qIdx >= 0) rawTarget.substring(qIdx + 1) else ""

            when (reqPath) {
                "/", "/gt", "/install" -> {
                    lastServedAtMs = System.currentTimeMillis()
                    val html = buildInstallHtml(query)
                    sendSimple(socket, 200, "text/html; charset=utf-8", html.toByteArray(Charsets.UTF_8), headOnly = (method == "HEAD"))
                }
                "/GroundTalk.apk" -> {
                    lastServedAtMs = System.currentTimeMillis()
                    streamSelfApk(socket, headOnly = (method == "HEAD"))
                }
                else -> {
                    sendSimple(socket, 404, "text/plain", "Not Found".toByteArray(), headOnly = (method == "HEAD"))
                }
            }
        } catch (_: Throwable) {
        } finally {
            try { socket.close() } catch (_: Throwable) {}
        }
    }

    private fun sendSimple(socket: Socket, code: Int, contentType: String, body: ByteArray, headOnly: Boolean) {
        val statusTxt = if (code == 200) "OK" else if (code == 404) "Not Found" else "Error"
        val hdr = "HTTP/1.1 $code $statusTxt\r\n" +
            "Content-Type: $contentType\r\n" +
            "Content-Length: ${body.size}\r\n" +
            "Cache-Control: no-store\r\n" +
            "Connection: close\r\n\r\n"
        val os = socket.getOutputStream()
        os.write(hdr.toByteArray(Charsets.US_ASCII))
        if (!headOnly) os.write(body)
        os.flush()
    }

    private fun streamSelfApk(socket: Socket, headOnly: Boolean) {
        val srcPath = context.applicationInfo?.sourceDir ?: ""
        val apkFile = if (srcPath.isNotEmpty()) File(srcPath) else null
        if (apkFile == null || !apkFile.exists() || !apkFile.canRead()) {
            val redir = "HTTP/1.1 302 Found\r\nLocation: $FALLBACK_APK_URL\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            socket.getOutputStream().write(redir.toByteArray(Charsets.US_ASCII))
            socket.getOutputStream().flush()
            return
        }
        val ver = getVersionName().replace(Regex("[^0-9A-Za-z._-]"), "")
        val filename = "GroundTalk-v${ver.ifEmpty { "latest" }}-android.apk"
        val len = apkFile.length()
        val hdr = "HTTP/1.1 200 OK\r\n" +
            "Content-Type: application/vnd.android.package-archive\r\n" +
            "Content-Disposition: attachment; filename=\"$filename\"\r\n" +
            "Content-Length: $len\r\n" +
            "Cache-Control: no-store\r\n" +
            "Connection: close\r\n\r\n"
        val os = socket.getOutputStream()
        os.write(hdr.toByteArray(Charsets.US_ASCII))
        if (!headOnly) {
            BufferedInputStream(FileInputStream(apkFile), 65536).use { inp ->
                val buf = ByteArray(65536)
                while (true) {
                    val n = inp.read(buf)
                    if (n <= 0) break
                    os.write(buf, 0, n)
                }
            }
        }
        os.flush()
    }

    private fun buildInstallHtml(query: String): String {
        val ver = getVersionName()
        val apkFile = File(context.applicationInfo?.sourceDir ?: "")
        val mbStr = if (apkFile.exists()) String.format(java.util.Locale.US, "%.1f MB", apkFile.length() / (1024.0 * 1024.0)) else ""
        val safeQuery = query.replace(Regex("[^A-Za-z0-9_=&-]"), "").take(64)
        val deepLink = if (safeQuery.isNotEmpty()) "gtalk://pair?$safeQuery" else ""
        val fallbackHref = if (safeQuery.isNotEmpty()) "$FALLBACK_INSTALL_BASE?$safeQuery" else FALLBACK_INSTALL_BASE
        return """<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>GroundTalk 바로 설치</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;background:#f8fafc;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,'Noto Sans KR',sans-serif;padding:20px}
.card{width:100%;max-width:360px;background:#fff;border:1px solid #e2e8f0;border-radius:24px;padding:26px 22px;text-align:center;box-shadow:0 8px 30px rgba(15,23,42,.06)}
.badge{display:inline-block;background:#eff6ff;color:#1d4ed8;font-weight:700;font-size:12px;padding:4px 10px;border-radius:999px;margin-bottom:12px}
h1{margin:0 0 8px;font-size:21px;letter-spacing:-.02em}p{margin:0 0 18px;font-size:13.5px;color:#475569;line-height:1.55}
.btn{display:block;width:100%;padding:14px 16px;border-radius:14px;background:#0f172a;color:#fff;font-weight:700;font-size:15px;text-decoration:none;margin-bottom:10px}
.sub{display:block;width:100%;padding:11px 14px;border-radius:12px;background:#f1f5f9;color:#334155;font-weight:600;font-size:13px;text-decoration:none;margin-bottom:8px}
.note{margin-top:12px;font-size:11.5px;color:#64748b;line-height:1.5}
</style></head><body><div class="card">
<div class="badge">NFC Wi-Fi 직통 전송 · v$ver ${if (mbStr.isNotEmpty()) "· $mbStr" else ""}</div>
<h1>GroundTalk 설치</h1>
<p>상대 폰에서 설치 파일을 바로 내려받고 있습니다.<br>다운로드가 끝나면 알림을 눌러 <b>설치</b>하세요.</p>
<a class="btn" href="/GroundTalk.apk" download>설치 파일 바로 받기</a>
${if (deepLink.isNotEmpty()) """<a class="sub" href="$deepLink">이미 설치되어 있다면 · 채팅방 바로 열기</a>""" else ""}
<a class="sub" href="$fallbackHref">모바일 데이터(5G)로 받기</a>
<div class="note">플레이스토어 없이 바로 설치됩니다.<br>설치 후 다시 폰 뒷면을 맞대면 대화방이 바로 열립니다.</div>
</div>
<script>setTimeout(function(){window.location.href='/GroundTalk.apk';},180);</script>
</body></html>"""
    }
}
