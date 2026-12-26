package ai.groundstudio.talk

import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * GroundSync v1.0.0 — Canonical Zero-Dependency Kotlin Loopback Delta Sync Server
 * Identical wire protocol across Termux (:8760), Ground Studio (:8762), and GroundTalk (:8763).
 *
 * Security & Memory 5-Principles:
 *  - Loopback-only (`127.0.0.1`), Fixed 8MB file cap, HMAC-SHA256 + Anti-Replay nonce
 *  - Tar-Slip canonical path check, Atomic tmp->rename direct write, .conflict backup
 *  - Auto-excludes build bloat & secrets (.p12, .env, antigravity-oauth-token)
 */
class GroundSyncServer(
    private val peerId: String,
    private val port: Int,
    private val workspaceRoot: File,
    private val sharedKey: String = "ground_studio_local_sync_v1_loopback",
    private val onProjectSynced: ((project: String, relPath: String) -> Unit)? = null
) {
    companion object {
        private const val MAX_FILE_BYTES = 8 * 1024 * 1024
        private val SKIP_DIRS = setOf(
            "node_modules", ".git", ".work", "build", "dist", "dist_ui", "releases",
            "__pycache__", ".gradle", ".daemon_logs", ".vault_store", ".venv", "venv"
        )
        private val SKIP_EXTS = setOf(
            ".apk", ".aab", ".so", ".o", ".a", ".dll", ".exe", ".zip", ".tar", ".gz",
            ".p12", ".jks", ".keystore", ".pem", ".key", ".db-wal", ".db-shm"
        )
        private val SKIP_FILES = setOf(
            "antigravity-oauth-token", ".env", ".env.local", "local.properties"
        )
    }

    private val running = AtomicBoolean(false)
    private var serverSocket: ServerSocket? = null
    private val pool = Executors.newFixedThreadPool(4)
    private val nonceRing = LinkedHashSet<String>()

    fun start() {
        if (!running.compareAndSet(false, true)) return
        workspaceRoot.mkdirs()
        Thread({
            try {
                val ss = ServerSocket(port, 16, InetAddress.getByName("127.0.0.1"))
                serverSocket = ss
                while (running.get()) {
                    val sock = try { ss.accept() } catch (_: Throwable) { break }
                    pool.execute { handleClient(sock) }
                }
            } catch (_: Throwable) {
                running.set(false)
            }
        }, "GSync-$peerId-$port").apply { isDaemon = true; start() }
    }

    fun stop() {
        running.set(false)
        try { serverSocket?.close() } catch (_: Throwable) {}
        serverSocket = null
    }

    private fun sha256Hex(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    private fun hmacHex(msg: String): String {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(sharedKey.toByteArray(Charsets.UTF_8), "HmacSHA256"))
        return mac.doFinal(msg.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    }

    private fun constantTimeEq(a: String, b: String): Boolean {
        if (a.length != b.length) return false
        var d = 0
        for (i in a.indices) d = d or (a[i].code xor b[i].code)
        return d == 0
    }

    private fun verifyAuth(method: String, reqPath: String, headers: Map<String, String>, body: String): Boolean {
        val host = headers["host"]?.lowercase() ?: ""
        if (host.isNotEmpty() && !host.startsWith("127.0.0.1:") && !host.startsWith("localhost:")) return false
        val sig = headers["x-gsync-sig"] ?: return false
        val ts = headers["x-gsync-ts"] ?: return false
        val nonce = headers["x-gsync-nonce"] ?: return false
        val tsNum = ts.toLongOrNull() ?: return false
        if (kotlin.math.abs(System.currentTimeMillis() - tsNum) > 120_000L) return false
        synchronized(nonceRing) {
            if (nonceRing.contains(nonce)) return false
        }
        val bodyHash = sha256Hex(body.toByteArray(Charsets.UTF_8))
        val expected = hmacHex("${method.uppercase()}|$reqPath|$ts|$nonce|$bodyHash")
        if (!constantTimeEq(sig, expected)) return false
        synchronized(nonceRing) {
            nonceRing.add(nonce)
            if (nonceRing.size > 512) {
                val it = nonceRing.iterator()
                if (it.hasNext()) { it.next(); it.remove() }
            }
        }
        return true
    }

    private fun isValidProject(name: String): Boolean =
        name.length in 1..64 && !name.contains("..") && name.all { it.isLetterOrDigit() || it in "._-" }

    private fun isSafeRelPath(rel: String): Boolean {
        if (rel.isEmpty() || rel.length > 320 || rel.startsWith("/") || rel.contains("..") || rel.contains('\\')) return false
        val segs = rel.split("/")
        for (s in segs) {
            if (s.isEmpty() || s == "." || s == ".." || SKIP_DIRS.contains(s)) return false
        }
        val base = segs.last()
        if (SKIP_FILES.contains(base)) return false
        val dot = base.lastIndexOf('.')
        if (dot >= 0 && SKIP_EXTS.contains(base.substring(dot).lowercase())) return false
        return true
    }

    private fun handleClient(sock: Socket) {
        sock.use { s ->
            s.soTimeout = 10_000
            val inp = BufferedInputStream(s.getInputStream())
            val reqLine = readLine(inp) ?: return
            val parts = reqLine.split(" ")
            if (parts.size < 2) return
            val method = parts[0].uppercase()
            val fullTarget = parts[1]

            val headers = HashMap<String, String>()
            while (true) {
                val ln = readLine(inp) ?: break
                if (ln.isEmpty()) break
                val colon = ln.indexOf(':')
                if (colon > 0) {
                    headers[ln.substring(0, colon).trim().lowercase()] = ln.substring(colon + 1).trim()
                }
            }
            val contentLen = headers["content-length"]?.toIntOrNull() ?: 0
            if (contentLen < 0 || contentLen > MAX_FILE_BYTES * 2) {
                sendJson(s, 413, JSONObject().put("ok", false).put("error", "payload_too_large"))
                return
            }
            val bodyBytes = ByteArray(contentLen)
            var off = 0
            while (off < contentLen) {
                val n = inp.read(bodyBytes, off, contentLen - off)
                if (n <= 0) break
                off += n
            }
            val bodyStr = String(bodyBytes, 0, off, Charsets.UTF_8)

            if (!verifyAuth(method, fullTarget, headers, bodyStr)) {
                sendJson(s, 403, JSONObject().put("ok", false).put("error", "unauthorized_gsync"))
                return
            }

            val qIdx = fullTarget.indexOf('?')
            val pathOnly = if (qIdx >= 0) fullTarget.substring(0, qIdx) else fullTarget
            val query = parseQuery(if (qIdx >= 0) fullTarget.substring(qIdx + 1) else "")

            when {
                method == "GET" && pathOnly == "/api/gsync/health" -> {
                    val projs = listProjects()
                    sendJson(s, 200, JSONObject()
                        .put("ok", true)
                        .put("peerId", peerId)
                        .put("port", port)
                        .put("projectsCount", projs.length()))
                }
                method == "GET" && pathOnly == "/api/gsync/projects" -> {
                    sendJson(s, 200, JSONObject().put("ok", true).put("peerId", peerId).put("projects", listProjects()))
                }
                method == "GET" && pathOnly == "/api/gsync/manifest" -> {
                    val proj = query["project"] ?: ""
                    if (!isValidProject(proj)) {
                        sendJson(s, 400, JSONObject().put("ok", false).put("error", "invalid_project"))
                        return
                    }
                    sendJson(s, 200, buildManifest(proj))
                }
                method == "GET" && pathOnly == "/api/gsync/file" -> {
                    val proj = query["project"] ?: ""
                    val rel = query["path"] ?: ""
                    val res = readFileJson(proj, rel)
                    if (res == null) sendJson(s, 404, JSONObject().put("ok", false).put("error", "not_found"))
                    else sendJson(s, 200, res)
                }
                method == "POST" && pathOnly == "/api/gsync/put" -> {
                    val obj = JSONObject(bodyStr)
                    val res = writeFileAtomic(obj)
                    sendJson(s, if (res.optBoolean("ok")) 200 else 400, res)
                }
                else -> sendJson(s, 404, JSONObject().put("ok", false).put("error", "not_found"))
            }
        }
    }

    private fun listProjects(): JSONArray {
        val arr = JSONArray()
        val dirs = workspaceRoot.listFiles()?.filter {
            it.isDirectory && !it.name.startsWith(".") && !SKIP_DIRS.contains(it.name) && isValidProject(it.name)
        }?.sortedBy { it.name } ?: emptyList()
        for (d in dirs) {
            arr.put(JSONObject().put("name", d.name).put("mtimeMs", d.lastModified()))
        }
        return arr
    }

    private fun buildManifest(project: String): JSONObject {
        val projDir = File(workspaceRoot, project)
        val filesObj = JSONObject()
        var count = 0
        var total = 0L
        if (projDir.isDirectory) {
            fun walk(dir: File, prefix: String) {
                val list = dir.listFiles() ?: return
                for (f in list) {
                    if (f.name.startsWith(".gsync_tmp_")) continue
                    val rel = if (prefix.isEmpty()) f.name else "$prefix/${f.name}"
                    if (f.isDirectory) {
                        if (!SKIP_DIRS.contains(f.name)) walk(f, rel)
                    } else if (f.isFile) {
                        if (!isSafeRelPath(rel) || f.length() > MAX_FILE_BYTES) continue
                        val h = sha256Hex(f.readBytes())
                        filesObj.put(rel, JSONObject()
                            .put("sha256", h)
                            .put("size", f.length())
                            .put("mtimeMs", f.lastModified()))
                        count += 1
                        total += f.length()
                    }
                }
            }
            walk(projDir, "")
        }
        return JSONObject()
            .put("ok", true)
            .put("peerId", peerId)
            .put("project", project)
            .put("fileCount", count)
            .put("totalBytes", total)
            .put("files", filesObj)
    }

    private fun readFileJson(project: String, rel: String): JSONObject? {
        if (!isValidProject(project) || !isSafeRelPath(rel)) return null
        val projRoot = File(workspaceRoot, project).canonicalFile
        val target = File(projRoot, rel).canonicalFile
        if (!target.path.startsWith(projRoot.path + File.separator) || !target.isFile || target.length() > MAX_FILE_BYTES) return null
        val bytes = target.readBytes()
        return JSONObject()
            .put("ok", true)
            .put("project", project)
            .put("path", rel)
            .put("sha256", sha256Hex(bytes))
            .put("size", bytes.size)
            .put("mtimeMs", target.lastModified())
            .put("contentB64", Base64.encodeToString(bytes, Base64.NO_WRAP))
    }

    private fun writeFileAtomic(obj: JSONObject): JSONObject {
        val project = obj.optString("project", "")
        val rel = obj.optString("path", "")
        val expectedHash = obj.optString("sha256", "")
        val mtimeMs = obj.optLong("mtimeMs", System.currentTimeMillis())
        val force = obj.optBoolean("force", false)
        val b64 = obj.optString("contentB64", "")
        if (!isValidProject(project) || !isSafeRelPath(rel)) {
            return JSONObject().put("ok", false).put("error", "invalid_path")
        }
        val bytes = Base64.decode(b64, Base64.DEFAULT)
        if (bytes.size > MAX_FILE_BYTES) return JSONObject().put("ok", false).put("error", "file_too_large")
        val actualHash = sha256Hex(bytes)
        if (expectedHash.isNotEmpty() && expectedHash != actualHash) {
            return JSONObject().put("ok", false).put("error", "sha256_mismatch")
        }
        val projRoot = File(workspaceRoot, project).apply { mkdirs() }.canonicalFile
        val target = File(projRoot, rel).canonicalFile
        if (!target.path.startsWith(projRoot.path + File.separator)) {
            return JSONObject().put("ok", false).put("error", "path_escape")
        }
        target.parentFile?.mkdirs()

        if (target.isFile) {
            val curHash = sha256Hex(target.readBytes())
            if (curHash == actualHash) return JSONObject().put("ok", true).put("status", "unchanged").put("sha256", actualHash)
            if (!force && target.lastModified() > mtimeMs + 2000L) {
                val backup = File(target.parentFile, "${target.name}.conflict.${System.currentTimeMillis()}")
                target.copyTo(backup, overwrite = true)
            }
        }
        val tmp = File(target.parentFile, ".gsync_tmp_${System.nanoTime()}")
        FileOutputStream(tmp).use { fos ->
            fos.write(bytes)
            fos.fd.sync()
        }
        tmp.setLastModified(mtimeMs)
        if (!tmp.renameTo(target)) {
            tmp.copyTo(target, overwrite = true)
            tmp.delete()
        }
        onProjectSynced?.invoke(project, rel)
        return JSONObject().put("ok", true).put("status", "written").put("sha256", actualHash)
    }

    private fun readLine(inp: BufferedInputStream): String? {
        val baos = ByteArrayOutputStream()
        var prev = -1
        while (true) {
            val b = inp.read()
            if (b == -1) return if (baos.size() == 0) null else baos.toString("UTF-8")
            if (b == '\n'.code) {
                val arr = baos.toByteArray()
                val len = if (prev == '\r'.code && arr.isNotEmpty()) arr.size - 1 else arr.size
                return String(arr, 0, len, Charsets.UTF_8)
            }
            baos.write(b)
            prev = b
        }
    }

    private fun parseQuery(q: String): Map<String, String> {
        val out = HashMap<String, String>()
        if (q.isEmpty()) return out
        for (pair in q.split("&")) {
            val eq = pair.indexOf('=')
            if (eq > 0) {
                val k = URLDecoder.decode(pair.substring(0, eq), "UTF-8")
                val v = URLDecoder.decode(pair.substring(eq + 1), "UTF-8")
                out[k] = v
            }
        }
        return out
    }

    private fun sendJson(sock: Socket, code: Int, body: JSONObject) {
        val data = body.toString().toByteArray(Charsets.UTF_8)
        val status = when (code) {
            200 -> "OK"
            400 -> "Bad Request"
            403 -> "Forbidden"
            404 -> "Not Found"
            413 -> "Payload Too Large"
            else -> "Error"
        }
        val hdr = "HTTP/1.1 $code $status\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ${data.size}\r\nConnection: close\r\n\r\n"
        val out = sock.getOutputStream()
        out.write(hdr.toByteArray(Charsets.UTF_8))
        out.write(data)
        out.flush()
    }
}
