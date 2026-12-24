package ai.groundstudio.talk

import android.content.Context
import android.os.ParcelFileDescriptor
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean

/**
 * GroundTalk v3.26.0 — Built-In C11 POSIX PTY Terminal & Multi-AI Local/HTTPS Bridge.
 *
 * Powers `My Memo` (`내 메모`) as a self-contained mobile dev & AI orchestration studio:
 *   1. Genuine C11 POSIX PTY shell (`/dev/ptmx` in `libgs_talk_core.so`, zero Termux required)
 *      with sandboxed `$HOME/workspace` and helper CLI shims (`agy`, `gemini`, `claude`, `codex`).
 *   2. Direct localhost bridge to Ground Studio / `agy` (`127.0.0.1:8760`) when running on the phone.
 *   3. CORS-free direct HTTPS AI proxy restricted strictly to official Gemini, Anthropic Claude,
 *      and OpenAI API hosts (keys stay 100% on-device; 0 bytes touch GroundTalk relay).
 */
class GroundTalkPtyShell(
    private val context: Context,
    private val onOutputChunk: (String) -> Unit
) {
    companion object {
        private const val MAX_RING_CHARS = 32_768
        private const val LOCAL_AGY_BASE = "http://127.0.0.1:8760"
        private val ALLOWED_AI_HOSTS = setOf(
            "generativelanguage.googleapis.com",
            "api.anthropic.com",
            "api.openai.com"
        )
    }

    private val lock = Any()
    private val running = AtomicBoolean(false)
    private var ptmFd: Int = -1
    private var childPid: Int = -1
    private var pfd: ParcelFileDescriptor? = null
    private var outStream: FileOutputStream? = null
    private val ringBuf = StringBuilder(4096)
    private val chunkListeners = java.util.concurrent.CopyOnWriteArrayList<(String) -> Unit>()

    private fun ensureWorkspace(): File {
        val ws = File(context.filesDir, "workspace")
        if (!ws.exists()) ws.mkdirs()
        val bin = File(ws, "bin")
        if (!bin.exists()) bin.mkdirs()
        // Create lightweight helper CLI shims so typing `agy`, `gemini`, `claude`, `codex` always gives a clean response
        val shims = mapOf(
            "agy" to "#!/system/bin/sh\necho \"[GroundTalk] Switching to agy AI session...\"\n",
            "gemini" to "#!/system/bin/sh\necho \"[GroundTalk] Switching to Gemini AI session...\"\n",
            "claude" to "#!/system/bin/sh\necho \"[GroundTalk] Switching to Claude AI session...\"\n",
            "codex" to "#!/system/bin/sh\necho \"[GroundTalk] Switching to OpenAI Codex session...\"\n"
        )
        for ((name, script) in shims) {
            val f = File(bin, name)
            if (!f.exists()) {
                try {
                    f.writeText(script, Charsets.UTF_8)
                    f.setExecutable(true, true)
                } catch (_: Throwable) {}
            }
        }
        return ws
    }

    fun isAlive(): Boolean = running.get() && ptmFd >= 0

    fun getSnapshot(): String = synchronized(ringBuf) { ringBuf.toString() }

    fun clearBuffer() {
        synchronized(ringBuf) { ringBuf.setLength(0) }
    }

    private fun appendOutput(chunk: String) {
        if (chunk.isEmpty()) return
        synchronized(ringBuf) {
            ringBuf.append(chunk)
            if (ringBuf.length > MAX_RING_CHARS) {
                ringBuf.delete(0, ringBuf.length - MAX_RING_CHARS)
            }
        }
        try { onOutputChunk(chunk) } catch (_: Throwable) {}
        for (l in chunkListeners) {
            try { l(chunk) } catch (_: Throwable) {}
        }
    }

    fun startIfNeeded(rows: Int = 22, cols: Int = 64): Boolean {
        synchronized(lock) {
            if (running.get() && ptmFd >= 0) return true
            if (!TalkNative.loaded) return false
            val ws = ensureWorkspace()
            val binDir = File(ws, "bin").absolutePath
            val shell = if (File("/system/bin/sh").exists()) "/system/bin/sh" else "/bin/sh"
            val env = arrayOf(
                "HOME=${ws.absolutePath}",
                "PWD=${ws.absolutePath}",
                "TERM=xterm-256color",
                "LANG=C.UTF-8",
                "PS1=gt\$ ",
                "PATH=$binDir:/system/bin:/system/xbin:/vendor/bin"
            )
            val args = arrayOf(shell, "-i")
            val pidOut = IntArray(1)
            val fd = TalkNative.ptyCreate(shell, ws.absolutePath, args, env, rows, cols, pidOut)
            if (fd < 0) return false
            ptmFd = fd
            childPid = pidOut[0]
            val dupPfd = try { ParcelFileDescriptor.adoptFd(fd) } catch (_: Throwable) {
                TalkNative.ptyCloseFd(fd)
                ptmFd = -1
                childPid = -1
                return false
            }
            pfd = dupPfd
            outStream = FileOutputStream(dupPfd.fileDescriptor)
            running.set(true)

            appendOutput("GroundTalk Built-In Linux PTY (${ws.name}) · Ready\r\n")

            Thread({
                TalkNative.pinSafe(TalkNative.ROLE_IO_NET)
                val buf = ByteArray(4096)
                val fis = FileInputStream(dupPfd.fileDescriptor)
                try {
                    while (running.get()) {
                        val n = fis.read(buf)
                        if (n <= 0) break
                        appendOutput(String(buf, 0, n, Charsets.UTF_8))
                    }
                } catch (_: Throwable) {
                } finally {
                    val deadPid = childPid
                    running.set(false)
                    if (deadPid > 0) {
                        try { TalkNative.ptyWaitPid(deadPid) } catch (_: Throwable) {}
                    }
                }
            }, "gt-pty-reader").apply {
                isDaemon = true
                start()
            }
            return true
        }
    }

    fun writeInput(text: String, appendNewline: Boolean = true): Boolean {
        if (!isAlive()) startIfNeeded()
        val payload = if (appendNewline) "$text\n" else text
        val bytes = payload.toByteArray(Charsets.UTF_8)
        return try {
            synchronized(lock) {
                val os = outStream ?: return false
                os.write(bytes)
                os.flush()
            }
            true
        } catch (_: Throwable) {
            false
        }
    }

    /**
     * Writes a command into the live interactive POSIX PTY and captures its response until
     * prompt/idle settle (up to 3.5s) so MemoTalk displays the real terminal output cleanly!
     */
    fun execAndCaptureAsync(cmd: String, onDone: (String) -> Unit): Boolean {
        if (!isAlive() && !startIfNeeded()) return false
        Thread({
            TalkNative.pinSafe(TalkNative.ROLE_IO_NET)
            val collected = StringBuilder()
            val lastDataAt = java.util.concurrent.atomic.AtomicLong(System.currentTimeMillis())
            val gotAny = AtomicBoolean(false)
            val listener: (String) -> Unit = { chunk ->
                synchronized(collected) {
                    if (collected.length < 16_384) collected.append(chunk)
                }
                gotAny.set(true)
                lastDataAt.set(System.currentTimeMillis())
            }
            chunkListeners.add(listener)
            try {
                writeInput(cmd, true)
                val startedAt = System.currentTimeMillis()
                while (System.currentTimeMillis() - startedAt < 3500L) {
                    Thread.sleep(65L)
                    val now = System.currentTimeMillis()
                    if (gotAny.get()) {
                        val snap = synchronized(collected) { collected.toString() }
                        val hasPrompt = snap.trimEnd().endsWith("gt$") || snap.trimEnd().endsWith("$") || snap.trimEnd().endsWith("#")
                        val quietMs = now - lastDataAt.get()
                        if ((hasPrompt && quietMs >= 140L) || quietMs >= 420L) break
                    } else if (now - startedAt >= 1200L) {
                        break
                    }
                }
            } catch (_: Throwable) {
            } finally {
                chunkListeners.remove(listener)
            }
            val raw = synchronized(collected) { collected.toString() }
            onDone(raw)
        }, "gt-pty-capture").apply {
            isDaemon = true
            start()
        }
        return true
    }

    fun sendCtrlC(): Boolean {
        if (!isAlive()) return false
        try {
            synchronized(lock) {
                outStream?.write(byteArrayOf(0x03))
                outStream?.flush()
            }
            if (childPid > 0) TalkNative.ptySendSignal(childPid, 2) // SIGINT
            return true
        } catch (_: Throwable) {
            return false
        }
    }

    fun resize(rows: Int, cols: Int) {
        val fd = ptmFd
        if (fd >= 0 && running.get()) {
            try { TalkNative.ptyResize(fd, rows.coerceIn(8, 120), cols.coerceIn(24, 240)) } catch (_: Throwable) {}
        }
    }

    fun stop() {
        synchronized(lock) {
            running.set(false)
            if (childPid > 0) {
                try { TalkNative.ptySendSignal(childPid, 9) } catch (_: Throwable) {}
            }
            try { outStream?.close() } catch (_: Throwable) {}
            try { pfd?.close() } catch (_: Throwable) {}
            outStream = null
            pfd = null
            ptmFd = -1
            childPid = -1
        }
    }

    // ── Local Ground Studio / `agy` Bridge (127.0.0.1:8760) ──
    fun probeLocalAgyBridge(): Boolean {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL("$LOCAL_AGY_BASE/api/term/shell-snapshot").openConnection() as HttpURLConnection).apply {
                connectTimeout = 900
                readTimeout = 1200
                useCaches = false
            }
            conn.responseCode == 200
        } catch (_: Throwable) {
            false
        } finally {
            try { conn?.disconnect() } catch (_: Throwable) {}
        }
    }

    fun fetchLocalAgySnapshot(): String {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL("$LOCAL_AGY_BASE/api/term/shell-snapshot").openConnection() as HttpURLConnection).apply {
                connectTimeout = 1200
                readTimeout = 2500
                useCaches = false
            }
            if (conn.responseCode == 200) {
                conn.inputStream.bufferedReader().use { it.readText() }
            } else {
                "{\"ok\":false}"
            }
        } catch (_: Throwable) {
            "{\"ok\":false}"
        } finally {
            try { conn?.disconnect() } catch (_: Throwable) {}
        }
    }

    fun sendLocalAgyInput(text: String, newline: Boolean = true): Boolean {
        var conn: HttpURLConnection? = null
        return try {
            val body = JSONObject().put("text", text).put("newline", newline).toString().toByteArray(Charsets.UTF_8)
            conn = (URL("$LOCAL_AGY_BASE/api/term/shell-input").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 1500
                readTimeout = 3000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setFixedLengthStreamingMode(body.size)
            }
            conn.outputStream.use { it.write(body) }
            conn.responseCode == 200
        } catch (_: Throwable) {
            false
        } finally {
            try { conn?.disconnect() } catch (_: Throwable) {}
        }
    }

    fun sendLocalAgyCtrlC(): Boolean {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL("$LOCAL_AGY_BASE/api/term/shell-ctrlc").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 1200
                readTimeout = 2000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
            conn.outputStream.use { it.write("{}".toByteArray(Charsets.UTF_8)) }
            conn.responseCode == 200
        } catch (_: Throwable) {
            false
        } finally {
            try { conn?.disconnect() } catch (_: Throwable) {}
        }
    }

    // ── Direct Official HTTPS AI Call (Gemini / Claude / OpenAI — 0 GroundTalk Server, Zero CORS) ──
    fun callOfficialAiApi(urlStr: String, headersJson: String, bodyJson: String): String {
        var conn: HttpURLConnection? = null
        return try {
            val u = URL(urlStr)
            if (u.protocol != "https" || !ALLOWED_AI_HOSTS.contains(u.host.lowercase())) {
                return JSONObject().put("ok", false).put("error", "blocked_host").toString()
            }
            val bodyBytes = bodyJson.toByteArray(Charsets.UTF_8)
            conn = (u.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 12_000
                readTimeout = 45_000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                if (headersJson.isNotBlank()) {
                    val hdrs = JSONObject(headersJson)
                    val keys = hdrs.keys()
                    while (keys.hasNext()) {
                        val k = keys.next()
                        val v = hdrs.optString(k, "")
                        if (k.isNotBlank() && v.isNotBlank()) setRequestProperty(k, v)
                    }
                }
                setFixedLengthStreamingMode(bodyBytes.size)
            }
            conn.outputStream.use { it.write(bodyBytes) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val respTxt = stream?.bufferedReader()?.use { it.readText() } ?: ""
            JSONObject()
                .put("ok", code in 200..299)
                .put("status", code)
                .put("body", respTxt)
                .toString()
        } catch (t: Throwable) {
            JSONObject().put("ok", false).put("error", t.message ?: "network_error").toString()
        } finally {
            try { conn?.disconnect() } catch (_: Throwable) {}
        }
    }
}
