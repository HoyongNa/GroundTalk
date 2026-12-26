package ai.groundstudio.talk

import android.content.Context
import android.os.Build
import android.system.Os
import android.util.Log
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.util.zip.ZipInputStream

/**
 * GroundTalk v3.34.0 — Self-Contained Standalone Linux, Python Venv & Notes-Linked Runtime Bootstrapper.
 *
 * Mirrors Ground Studio Mobile's embedded runtime architecture:
 * extracts `assets/runtime/python_stdlib.zip` + `cacert.pem` into `filesDir/usr/` and wires
 * executable & Python C-extension symlinks directly to `applicationInfo.nativeLibraryDir/lib*.so`
 * so Android 10–16 (`targetSdk 35`, SELinux W^X) executes `bash`, `busybox` (80+ Unix tools),
 * `python3`, `python3 -m venv`, `pip`, `git`, and `curl` natively with ZERO Ground Studio or Termux needed,
 * and links `$HOME/notes/notepad.md` + `$HOME/notes/memo_log.md` directly to GroundTalk My Notes!
 */
object EmbeddedRuntimeManager {
    private const val TAG = "GroundTalkRuntime"
    private const val ASSET_DIR = "runtime"
    private const val MANIFEST_ASSET = "$ASSET_DIR/runtime_manifest.json"
    private const val STDLIB_ZIP_ASSET = "$ASSET_DIR/python_stdlib.zip"
    private const val CACERT_ASSET = "$ASSET_DIR/cacert.pem"

    @Volatile
    private var bootstrappedStamp: String? = null
    private val lock = Any()

    fun isStandaloneRuntimeAvailable(context: Context): Boolean {
        val libDir = context.applicationInfo.nativeLibraryDir ?: return false
        return File(libDir, "libgs_bash.so").exists()
    }

    fun isBundledAgyAvailable(context: Context): Boolean {
        val libDir = context.applicationInfo.nativeLibraryDir ?: return false
        return File(libDir, "libgs_agy.so").exists()
    }

    fun getBundledAgyPath(context: Context): String? {
        val libDir = context.applicationInfo.nativeLibraryDir ?: return null
        val f = File(libDir, "libgs_agy.so")
        return if (f.exists()) f.absolutePath else null
    }

    fun getProjectsDir(context: Context): File =
        File(getWorkHome(context), "projects").apply { mkdirs() }

    fun getBundledAgyTokenFile(context: Context): File =
        File(getWorkHome(context), ".gemini/antigravity-cli/antigravity-oauth-token")

    fun getBashPath(context: Context): String {
        val libDir = context.applicationInfo.nativeLibraryDir ?: ""
        val bundled = File(libDir, "libgs_bash.so")
        return if (bundled.exists()) bundled.absolutePath else "/system/bin/sh"
    }

    fun getWorkHome(context: Context): File = File(context.filesDir, "workspace").apply { mkdirs() }

    fun getNotesDir(context: Context): File = File(getWorkHome(context), "notes").apply { mkdirs() }

    fun getNotepadFile(context: Context): File {
        val f = File(getNotesDir(context), "notepad.md")
        if (!f.exists()) {
            try { f.writeText("", Charsets.UTF_8) } catch (_: Throwable) {}
        }
        return f
    }

    fun getCommandsFile(context: Context): File {
        val f = File(getNotesDir(context), "commands.md")
        if (!f.exists() || f.length() == 0L) {
            val seed = buildString {
                appendLine("# GroundTalk Commands (Enter on any line or tap ▶ to run)")
                appendLine("agy --mode auto --new-session")
                appendLine("agy --list")
                appendLine("agy --mode auto --dangerously-skip-permissions --resume <ID>")
                appendLine("agy off")
                appendLine("notes")
                appendLine("python3 --version")
                appendLine("mkvenv")
                appendLine("git status")
                appendLine("ls -la")
            }
            try { f.writeText(seed, Charsets.UTF_8) } catch (_: Throwable) {}
        }
        return f
    }

    fun getMemoLogFile(context: Context): File {
        val f = File(getNotesDir(context), "memo_log.md")
        if (!f.exists()) {
            try { f.writeText("# GroundTalk MemoTalk Log\n", Charsets.UTF_8) } catch (_: Throwable) {}
        }
        return f
    }

    private fun appVersionStamp(context: Context): String {
        val vc = try {
            val pi = context.packageManager.getPackageInfo(context.packageName, 0)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) pi.longVersionCode else @Suppress("DEPRECATION") pi.versionCode.toLong()
        } catch (_: Throwable) {
            0L
        }
        val libDir = context.applicationInfo.nativeLibraryDir ?: ""
        return "v${vc}|${libDir}"
    }

    private fun safeSymlink(target: String, linkFile: File) {
        try {
            linkFile.parentFile?.mkdirs()
            if (linkFile.exists() || isSymlink(linkFile)) {
                linkFile.delete()
            }
            Os.symlink(target, linkFile.absolutePath)
        } catch (e: Throwable) {
            Log.w(TAG, "symlink failed: ${linkFile.name} -> $target (${e.message})")
        }
    }

    private fun isSymlink(f: File): Boolean {
        return try {
            Os.lstat(f.absolutePath)
            true
        } catch (_: Throwable) {
            false
        }
    }

    fun ensureBootstrapped(context: Context): Boolean {
        getNotepadFile(context)
        getCommandsFile(context)
        getMemoLogFile(context)
        if (!isStandaloneRuntimeAvailable(context)) return false
        val stamp = appVersionStamp(context)
        if (bootstrappedStamp == stamp) return true

        synchronized(lock) {
            if (bootstrappedStamp == stamp) return true

            val libDir = context.applicationInfo.nativeLibraryDir ?: return false
            val usrDir = File(context.filesDir, "usr")
            val binDir = File(usrDir, "bin").apply { mkdirs() }
            val tmpDir = File(usrDir, "tmp").apply { mkdirs() }
            val tlsDir = File(usrDir, "etc/tls").apply { mkdirs() }
            val gitCoreDir = File(usrDir, "libexec/git-core").apply { mkdirs() }
            val homeDir = getWorkHome(context)
            val notesFile = getNotepadFile(context)
            val cmdsFile = getCommandsFile(context)
            val memoLogFile = getMemoLogFile(context)
            val stampFile = File(usrDir, ".runtime_stamp")

            val manifestJson = try {
                context.assets.open(MANIFEST_ASSET).bufferedReader(Charsets.UTF_8).use { it.readText() }
            } catch (e: Throwable) {
                Log.w(TAG, "No runtime_manifest.json in assets: ${e.message}")
                return false
            }
            val manifest = JSONObject(manifestJson)
            val pyVer = manifest.optString("pyVer", "3.12")
            val pyLibDir = File(usrDir, "lib/python$pyVer")
            val dynloadDir = File(pyLibDir, "lib-dynload")

            val prevStamp = if (stampFile.exists()) {
                try { stampFile.readText(Charsets.UTF_8).trim() } catch (_: Throwable) { "" }
            } else ""

            val needExtract = (prevStamp != stamp) || !File(pyLibDir, "os.py").exists()
            if (needExtract) {
                Log.i(TAG, "Bootstrapping GroundTalk standalone Linux + Python $pyVer into ${usrDir.absolutePath}")
                pyLibDir.mkdirs()
                val canonicalRoot = pyLibDir.canonicalPath + File.separator
                try {
                    context.assets.open(STDLIB_ZIP_ASSET).use { raw ->
                        ZipInputStream(BufferedInputStream(raw, 32768)).use { zis ->
                            val buf = ByteArray(16384)
                            while (true) {
                                val entry = zis.nextEntry ?: break
                                val name = entry.name
                                if (name.isEmpty() || name.contains("..")) {
                                    zis.closeEntry()
                                    continue
                                }
                                val outFile = File(pyLibDir, name)
                                val outCanon = outFile.canonicalPath
                                if (!outCanon.startsWith(canonicalRoot)) {
                                    zis.closeEntry()
                                    continue
                                }
                                if (entry.isDirectory) {
                                    outFile.mkdirs()
                                } else {
                                    outFile.parentFile?.mkdirs()
                                    FileOutputStream(outFile).use { fos ->
                                        while (true) {
                                            val n = zis.read(buf)
                                            if (n <= 0) break
                                            fos.write(buf, 0, n)
                                        }
                                    }
                                }
                                zis.closeEntry()
                            }
                        }
                    }
                } catch (e: Throwable) {
                    Log.e(TAG, "Failed extracting python_stdlib.zip: ${e.message}", e)
                }

                val certOut = File(tlsDir, "cert.pem")
                try {
                    context.assets.open(CACERT_ASSET).use { inp ->
                        FileOutputStream(certOut).use { out -> inp.copyTo(out) }
                    }
                } catch (e: Throwable) {
                    Log.w(TAG, "CA cert copy skipped: ${e.message}")
                }
            }

            // Always refresh symlinks -> nativeLibraryDir (Android may rotate nativeLibraryDir on APK update!)
            val binLinks = manifest.optJSONObject("binSymlinks")
            if (binLinks != null) {
                val keys = binLinks.keys()
                while (keys.hasNext()) {
                    val cmdName = keys.next()
                    val libName = binLinks.optString(cmdName, "")
                    if (libName.isNotEmpty()) {
                        val target = File(libDir, libName)
                        if (target.exists()) safeSymlink(target.absolutePath, File(binDir, cmdName))
                    }
                }
            }

            val busyboxTarget = File(libDir, "libgs_busybox.so")
            val applets = manifest.optJSONArray("busyboxApplets")
            if (busyboxTarget.exists() && applets != null) {
                for (i in 0 until applets.length()) {
                    val applet = applets.optString(i, "")
                    if (applet.isNotEmpty() && !File(binDir, applet).exists()) {
                        safeSymlink(busyboxTarget.absolutePath, File(binDir, applet))
                    }
                }
            }

            dynloadDir.mkdirs()
            val dynLinks = manifest.optJSONObject("dynloadSymlinks")
            if (dynLinks != null) {
                val keys = dynLinks.keys()
                while (keys.hasNext()) {
                    val origSo = keys.next()
                    val mappedLib = dynLinks.optString(origSo, "")
                    if (mappedLib.isNotEmpty()) {
                        val target = File(libDir, mappedLib)
                        if (target.exists()) safeSymlink(target.absolutePath, File(dynloadDir, origSo))
                    }
                }
            }

            gitCoreDir.mkdirs()
            val gitLinks = manifest.optJSONObject("gitCoreSymlinks")
            if (gitLinks != null) {
                val keys = gitLinks.keys()
                while (keys.hasNext()) {
                    val helperName = keys.next()
                    val mappedLib = gitLinks.optString(helperName, "")
                    if (mappedLib.isNotEmpty()) {
                        val target = File(libDir, mappedLib)
                        if (target.exists()) safeSymlink(target.absolutePath, File(gitCoreDir, helperName))
                    }
                }
            }

            val agyTarget = File(libDir, "libgs_agy.so")
            if (agyTarget.exists()) {
                safeSymlink(agyTarget.absolutePath, File(binDir, "agy"))
            }

            val rcFile = File(homeDir, ".bashrc")
            val rcContent = buildString {
                appendLine("# GroundTalk v4.5.0 Standalone Linux + Bundled AGY + GroundSync Shell")
                appendLine("export HOME=\"${homeDir.absolutePath}\"")
                appendLine("export USER=\"gt\"")
                appendLine("export SHELL=\"${File(binDir, "bash").absolutePath}\"")
                appendLine("export PREFIX=\"${usrDir.absolutePath}\"")
                appendLine("export TMPDIR=\"${tmpDir.absolutePath}\"")
                appendLine("export XDG_CONFIG_HOME=\"${File(homeDir, ".config").absolutePath}\"")
                appendLine("export XDG_CACHE_HOME=\"${File(homeDir, ".cache").absolutePath}\"")
                appendLine("export PATH=\"${binDir.absolutePath}:/system/bin:/system/xbin\"")
                appendLine("export LD_LIBRARY_PATH=\"$libDir\"")
                appendLine("export PYTHONHOME=\"${usrDir.absolutePath}\"")
                appendLine("export PYTHONDONTWRITEBYTECODE=1")
                appendLine("export SSL_CERT_FILE=\"${File(tlsDir, "cert.pem").absolutePath}\"")
                appendLine("export GIT_SSL_CAINFO=\"${File(tlsDir, "cert.pem").absolutePath}\"")
                appendLine("export CURL_CA_BUNDLE=\"${File(tlsDir, "cert.pem").absolutePath}\"")
                appendLine("export PIP_CERT=\"${File(tlsDir, "cert.pem").absolutePath}\"")
                appendLine("export GIT_EXEC_PATH=\"${gitCoreDir.absolutePath}\"")
                appendLine("export NOTES_FILE=\"${notesFile.absolutePath}\"")
                appendLine("export COMMANDS_FILE=\"${cmdsFile.absolutePath}\"")
                appendLine("export MEMO_LOG=\"${memoLogFile.absolutePath}\"")
                appendLine("export LANG=C.UTF-8")
                appendLine("notes() { [ -s \"\$NOTES_FILE\" ] && cat \"\$NOTES_FILE\" || echo '(메모장이 비어 있습니다)'; }")
                appendLine("cmds() { cat \"\$COMMANDS_FILE\"; }")
                appendLine("note() { if [ \$# -eq 0 ]; then notes; else printf '%s\\n' \"\$*\" >> \"\$NOTES_FILE\" && echo \"[메모 추가됨] \$*\"; fi; }")
                appendLine("memolog() { tail -n \${1:-30} \"\$MEMO_LOG\"; }")
                appendLine("mkvenv() {")
                appendLine("  local d=\"\${1:-\$HOME/.venv}\"")
                appendLine("  python3 -m venv --symlinks \"\$d\" && . \"\$d/bin/activate\" && echo \"[venv ready] \$(which python3) (\$(python3 --version))\"")
                appendLine("}")
                appendLine("alias ll='ls -la'")
                appendLine("alias python='python3'")
                appendLine("alias pip='python3 -m pip'")
            }
            try {
                rcFile.writeText(rcContent, Charsets.UTF_8)
                stampFile.writeText(stamp, Charsets.UTF_8)
            } catch (e: Throwable) {
                Log.w(TAG, "Failed writing .bashrc/stamp: ${e.message}")
            }

            bootstrappedStamp = stamp
            return true
        }
    }

    fun applyShellEnv(context: Context, env: MutableMap<String, String>) {
        val libDir = context.applicationInfo.nativeLibraryDir ?: ""
        val usrDir = File(context.filesDir, "usr")
        val binDir = File(usrDir, "bin")
        val tmpDir = File(usrDir, "tmp").apply { mkdirs() }
        val certPath = File(usrDir, "etc/tls/cert.pem").absolutePath
        val gitCore = File(usrDir, "libexec/git-core").absolutePath
        val homeDir = getWorkHome(context).absolutePath
        val notesFile = getNotepadFile(context).absolutePath
        val cmdsFile = getCommandsFile(context).absolutePath
        val memoLogFile = getMemoLogFile(context).absolutePath
        env["HOME"] = homeDir
        env["USER"] = "gt"
        env["SHELL"] = File(binDir, "bash").absolutePath
        env["PWD"] = homeDir
        env["PREFIX"] = usrDir.absolutePath
        env["TMPDIR"] = tmpDir.absolutePath
        env["XDG_CONFIG_HOME"] = "$homeDir/.config"
        env["XDG_CACHE_HOME"] = "$homeDir/.cache"
        env["PATH"] = "${binDir.absolutePath}:/system/bin:/system/xbin:/vendor/bin"
        if (libDir.isNotEmpty()) env["LD_LIBRARY_PATH"] = libDir
        env["PYTHONHOME"] = usrDir.absolutePath
        env["PYTHONDONTWRITEBYTECODE"] = "1"
        env["SSL_CERT_FILE"] = certPath
        env["GIT_SSL_CAINFO"] = certPath
        env["CURL_CA_BUNDLE"] = certPath
        env["PIP_CERT"] = certPath
        env["GIT_EXEC_PATH"] = gitCore
        env["NOTES_FILE"] = notesFile
        env["COMMANDS_FILE"] = cmdsFile
        env["MEMO_LOG"] = memoLogFile
        env["TERM"] = "dumb"
        env["LANG"] = "C.UTF-8"
        env["LC_ALL"] = "C.UTF-8"
    }
}
