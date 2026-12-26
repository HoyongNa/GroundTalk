package ai.groundstudio.talk

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.ContentValues
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.ImageDecoder
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.net.Uri
import android.nfc.NdefMessage
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.nfc.cardemulation.CardEmulation
import android.nfc.tech.IsoDep
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.PerformanceHintManager
import android.os.PowerManager
import android.os.Process
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.MediaStore
import android.speech.tts.TextToSpeech
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.FrameLayout
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.SecureRandom
import java.security.spec.ECGenParameterSpec
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * GroundTalk v1.3.0 Universal Android Shell (minSdk 24+)
 * - Always-On Ambient Asymmetric Auto-Flip NFC (HCE Card <-> IsoDep Reader):
 *   Simply open GroundTalk on both phones and touch backs! No buttons, no modals,
 *   no passwords. Fires BOTH reader callback AND host onTokenServed callback so
 *   BOTH phones create the matching E2E room in <300ms with 100% symmetry.
 * - Instant Camera Permission for built-in PC QR scanner + gtalk://pc deep link.
 * - StrongBox/TEE AndroidKeyStore + 0-GC C11 JNI core + Offline WebCrypto.
 */
class MainActivity : Activity(), NfcAdapter.ReaderCallback {

    private lateinit var webView: WebView
    private var nfcAdapter: NfcAdapter? = null
    private var cardEmulation: CardEmulation? = null
    private var strongBoxBacked: Boolean = false
    private var c11Ready: Boolean = false

    private val mainHandler = Handler(Looper.getMainLooper())
    private val rng = SecureRandom()
    private var autoFlipActive: Boolean = false
    private var autoFlipToken: String = ""
    private var currentSubMode: String = "idle" // "idle" | "host" | "reader"
    private var nfcLockedHandled: Boolean = false
    private var pendingCameraPermReq: PermissionRequest? = null
    private var pendingGeoOrigin: String? = null
    private var pendingGeoCallback: GeolocationPermissions.Callback? = null
    private var pendingDeepLinkPcCode: String? = null
    private var pendingOpenRoomId: String? = null
    private var pendingFileChooser: ValueCallback<Array<Uri>>? = null

    private val autoFlipRunnable = object : Runnable {
        override fun run() {
            if (!autoFlipActive || nfcLockedHandled) return
            if (currentSubMode == "host") {
                enterReaderPhase()
                val readerMs = 650L + rng.nextInt(650) // 650..1300ms quiet asymmetric window
                mainHandler.postDelayed(this, readerMs)
            } else {
                enterHostPhase(autoFlipToken)
                val hostMs = 700L + rng.nextInt(700)   // 700..1400ms quiet asymmetric window
                mainHandler.postDelayed(this, hostMs)
            }
        }
    }

    companion object {
        private const val ASSET_HOST = "appassets.androidplatform.net"
        private const val HW_KEY_ALIAS = "groundtalk_hw_identity_v1"
        private const val HW_VAULT_KEK_ALIAS = "groundtalk_vault_kek_v1"
        private const val DEFAULT_RELAY_URL = "https://dec-hometown-kingdom-ali.trycloudflare.com"
        private const val OTA_MANIFEST_URL = "https://hoyongna.github.io/talk/relay.json"
        private const val OTA_BASE_URL = "https://hoyongna.github.io/talk/"
        private const val CURRENT_APK_VERSION_CODE = 453
        // Pinned ECDSA P-256 (prime256v1) X.509 SPKI public key for cryptographic OTA & APK verification (API 24–36)
        private const val PINNED_OTA_ECDSA_PUB_B64 =
            "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAExofDov7ta46/c4JBaC3tlpYrBcd7OLqC1rwKkUjcEmLGAr9Sk/rty+iuAUodKZ4H/fzQWakmv9Fosn3nkrRiiQ=="
        private const val MSG_NOTIF_CHANNEL_ID = "groundtalk_msg_vib_v1"
        private const val EXTRA_OPEN_ROOM_ID = "gt_open_room_id"
        private const val REQ_CAMERA = 9401
        private const val REQ_FILE_CHOOSER = 9402
        private const val REQ_KEYGUARD_UNLOCK = 9403
        private const val REQ_NOTIF = 9404
        private const val REQ_BLE = 9405
        private const val REQ_LOCATION = 9406
        private const val REQ_FAST_PHOTO = 9407
        private const val REQ_GROUNDBOX_VAULT = 9408
    }

    @Volatile private var pendingFastPhotoRoomId: String = ""
    private var ttsEngine: TextToSpeech? = null
    @Volatile private var ttsReady: Boolean = false
    @Volatile private var pendingTtsSpeak: Pair<String, String>? = null

    @Volatile private var lastUpdateCheckMs = 0L
    @Volatile private var pendingApkUpdateFile: File? = null
    @Volatile private var pendingReceivedApkFile: File? = null
    @Volatile private var pendingApkVersionName: String = ""
    @Volatile private var pendingApkVersionCode: Int = 0
    @Volatile private var resumeInstallAfterSettings: Boolean = false
    private var privacyScreenEnabled: Boolean = true
    private var bioCancelSignal: CancellationSignal? = null

    // Zero-Knowledge Native Background Long-Poll Watcher (Survives WebView suspension; 0 disk storage)
    @Volatile private var isActivityForeground: Boolean = true
    @Volatile private var bgRelayUrl: String = DEFAULT_RELAY_URL
    @Volatile private var bgMailboxIdsCsv: String = ""
    private val bgRoomMeta = ConcurrentHashMap<String, Pair<String, String>>() // mailboxId -> (roomId, roomName)
    private val bgMailboxCursors = ConcurrentHashMap<String, Long>() // mailboxId -> last seen seq
    @Volatile private var bgServerBootEpoch: Long = 0L
    private val bgSeenBlobIds = ArrayDeque<String>()
    private val bgSeenLock = Any()
    private val bgWatcherRunning = AtomicBoolean(false)
    private val bgWatcherGen = AtomicInteger(0)
    @Volatile private var bgWatcherConn: HttpURLConnection? = null
    private val activeNotifIds = ConcurrentHashMap.newKeySet<Int>()
    private val pendingLargeLanBlobs = ConcurrentHashMap<String, ByteArray>()
    private val largeLanBlobSeq = AtomicInteger(1)
    private var bleMesh: GroundTalkBleMesh? = null
    private var lanDirect: GroundTalkLanDirect? = null
    private var ptyShell: GroundTalkPtyShell? = null
    private var nfcApkServer: GroundTalkNfcApkServer? = null
    @Volatile private var pendingNfcPairToken: String? = null
    @Volatile private var pendingNfcPairCommit: String = ""
    private var perfHintSession: Any? = null
    private var peakRefreshHz: Float = 60f

    // Authentic Handset Call Mode (Earpiece + Proximity Screen-Off) vs Speakerphone + 4-Stream Multi-Peer AudioMixer
    private var voiceAudioMode: String = "off" // "off" | "earpiece" | "speaker"
    private var proximityWakeLock: PowerManager.WakeLock? = null
    private class PeerVoiceSlot(val senderId: String) {
        val queue = LinkedBlockingQueue<Pair<ByteArray, Int>>(8)
        @Volatile var alive = false
        var thread: Thread? = null
        var track: AudioTrack? = null
        var trackSr: Int = 0
        val lock = Any()
    }
    private val voiceSlots = ConcurrentHashMap<String, PeerVoiceSlot>()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Lock LTPO OLED to peak native 120Hz refresh rate + URGENT_DISPLAY + ADPF 8.33ms frame hint!
        lockHighestRefreshRate()
        init120HzPerformanceHint()

        window.statusBarColor = Color.WHITE
        window.navigationBarColor = Color.WHITE
        val secPrefs = getSharedPreferences("gt_sec_v1", MODE_PRIVATE)
        privacyScreenEnabled = secPrefs.getBoolean("privacy_screen", true)
        applyPrivacyScreenFlag(privacyScreenEnabled)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or
                (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR else 0)
        }

        c11Ready = TalkNative.loaded
        strongBoxBacked = ensureHardwareKey()
        nfcAdapter = NfcAdapter.getDefaultAdapter(this)
        cardEmulation = nfcAdapter?.let {
            try { CardEmulation.getInstance(it) } catch (_: Throwable) { null }
        }
        extractDeepLinkPcCode(intent)
        extractOpenRoomIntent(intent)
        extractNfcPairIntent(intent)
        nfcApkServer = GroundTalkNfcApkServer(applicationContext)
        purgeStaleOtaOnApkUpgrade()
        ensureMessageNotificationChannel()
        val (sharedBle, sharedLan) = GroundTalkBgService.ensureMeshEngines(applicationContext)
        bleMesh = sharedBle
        lanDirect = sharedLan
        GroundTalkBgService.isUiForeground = true
        GroundTalkBgService.uiBleNearbyListener = { roomIds -> emitBleNearbyToJs(roomIds) }
        GroundTalkBgService.uiLanNearbyListener = { roomIds -> emitLanNearbyToJs(roomIds) }
        GroundTalkBgService.uiBleStatusListener = { emitBleStatusToJs() }
        GroundTalkBgService.uiBlobListener = { mbId, blob -> deliverIncomingBleBlob(mbId, blob) }
        GroundTalkBgService.uiLocalTxAckListener = { txId, ok -> emitLocalTxAckToJs(txId, ok) }
        lanDirect?.start(foreground = true)
        bleMesh?.start(foreground = true)
        ptyShell = GroundTalkPtyShell(
            applicationContext,
            onOutputChunk = { chunk ->
                val qChunk = JSONObject.quote(chunk)
                runOnUiThread {
                    if (this::webView.isInitialized && !isFinishing && !isDestroyed) {
                        webView.evaluateJavascript("window.__gtOnPtyOutput && window.__gtOnPtyOutput($qChunk)", null)
                    }
                }
            },
            onNotesFileChanged = { updatedNote ->
                val qNote = JSONObject.quote(updatedNote)
                runOnUiThread {
                    if (this::webView.isInitialized && !isFinishing && !isDestroyed) {
                        webView.evaluateJavascript("window.__gtOnNotesFileChanged && window.__gtOnNotesFileChanged($qNote)", null)
                    }
                }
            },
            onCommandsFileChanged = { updatedCmds ->
                val qCmds = JSONObject.quote(updatedCmds)
                runOnUiThread {
                    if (this::webView.isInitialized && !isFinishing && !isDestroyed) {
                        webView.evaluateJavascript("window.__gtOnCommandsFileChanged && window.__gtOnCommandsFileChanged($qCmds)", null)
                    }
                }
            }
        )
        Thread({
            TalkNative.pinSafe(TalkNative.ROLE_IO_NET)
            ptyShell?.startIfNeeded(22, 68)
        }, "gt-shell-warm").apply { isDaemon = true; start() }
        if (GroundTalkBgService.hasPersistedRooms(applicationContext)) {
            GroundTalkBgService.ensureMeshServiceRunning(applicationContext)
        }
        requestStartupPermissionsIfNeeded()

        webView = WebView(this).apply {
            setBackgroundColor(Color.WHITE)
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
            }
            overScrollMode = View.OVER_SCROLL_NEVER
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.setGeolocationEnabled(true)
            settings.mediaPlaybackRequiresUserGesture = false
            settings.cacheMode = WebSettings.LOAD_NO_CACHE
            settings.setSupportZoom(false)
            settings.builtInZoomControls = false
            settings.displayZoomControls = false
            settings.textZoom = 100
            webChromeClient = object : WebChromeClient() {
                override fun onPermissionRequest(request: PermissionRequest?) {
                    if (request == null) return
                    val originHost = request.origin?.host ?: ""
                    if (originHost != ASSET_HOST) {
                        request.deny()
                        return
                    }
                    val wantsVideo = request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                    val wantsAudio = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                    if (!wantsVideo && !wantsAudio) {
                        request.deny()
                        return
                    }
                    runOnUiThread {
                        val needed = ArrayList<String>()
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                            if (wantsVideo && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                                needed.add(Manifest.permission.CAMERA)
                            }
                            if (wantsAudio && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                                needed.add(Manifest.permission.RECORD_AUDIO)
                            }
                        }
                        if (needed.isNotEmpty()) {
                            pendingCameraPermReq = request
                            requestPermissions(needed.toTypedArray(), REQ_CAMERA)
                        } else {
                            val grantedRes = ArrayList<String>()
                            if (wantsVideo) grantedRes.add(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                            if (wantsAudio) grantedRes.add(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                            request.grant(grantedRes.toTypedArray())
                        }
                    }
                }

                override fun onGeolocationPermissionsShowPrompt(
                    origin: String?,
                    callback: GeolocationPermissions.Callback?
                ) {
                    if (origin == null || callback == null) return
                    val originHost = try { Uri.parse(origin).host ?: "" } catch (_: Throwable) { "" }
                    if (originHost != ASSET_HOST) {
                        callback.invoke(origin, false, false)
                        return
                    }
                    runOnUiThread {
                        val hasLoc = Build.VERSION.SDK_INT < Build.VERSION_CODES.M ||
                            checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
                            checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
                        if (hasLoc) {
                            callback.invoke(origin, true, false)
                        } else {
                            pendingGeoOrigin = origin
                            pendingGeoCallback = callback
                            requestPermissions(
                                arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION),
                                REQ_LOCATION
                            )
                        }
                    }
                }

                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    pendingFileChooser?.onReceiveValue(null)
                    pendingFileChooser = filePathCallback
                    return try {
                        val accept = fileChooserParams?.acceptTypes?.firstOrNull()?.takeIf { it.isNotBlank() } ?: "*/*"
                        val intent = if (accept.contains("image")) {
                            buildFastPhotoPickerIntent()
                        } else {
                            Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                                addCategory(Intent.CATEGORY_OPENABLE)
                                type = "*/*"
                            }
                        }
                        // Launch directly WITHOUT Intent.createChooser() to eliminate 400~900ms resolver/DocumentsUI cold lag!
                        startActivityForResult(intent, REQ_FILE_CHOOSER)
                        true
                    } catch (_: Throwable) {
                        try {
                            val fallback = Intent(Intent.ACTION_GET_CONTENT).apply {
                                addCategory(Intent.CATEGORY_OPENABLE)
                                type = "*/*"
                            }
                            startActivityForResult(fallback, REQ_FILE_CHOOSER)
                            true
                        } catch (_: Throwable) {
                            pendingFileChooser?.onReceiveValue(null)
                            pendingFileChooser = null
                            false
                        }
                    }
                }
            }
            addJavascriptInterface(GroundTalkBridge(), "GroundTalkNative")
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val uri = request?.url ?: return false
                    if (uri.host == ASSET_HOST && uri.scheme == "https") return false
                    if (uri.scheme == "http" || uri.scheme == "https") {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                        } catch (_: Throwable) {}
                    }
                    return true
                }

                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                    val uri = request.url ?: return null
                    if (uri.host == ASSET_HOST) {
                        return serveEmbeddedAsset(uri.path ?: "/")
                    }
                    return super.shouldInterceptRequest(view, request)
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    deliverPendingPcCode()
                    deliverPendingOpenRoom()
                    deliverPendingNfcPair()
                    emitPendingUpdateBannerIfNeeded()
                    bleMesh?.let { m ->
                        emitBleNearbyToJs(m.getNearbyRoomIds())
                        emitBleStatusToJs()
                    }
                    lanDirect?.let { l ->
                        emitLanNearbyToJs(l.getNearbyRoomIds())
                        emitLanStatusToJs()
                    }
                    flushPendingOfflineLocalBlobs()
                }
            }
        }

        val rootBox = FrameLayout(this).apply {
            setBackgroundColor(Color.WHITE)
            addView(
                webView,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
            setOnApplyWindowInsetsListener { v, insets ->
                val top: Int
                val bottom: Int
                val imeVisible: Boolean
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    val sys = insets.getInsets(WindowInsets.Type.systemBars())
                    val ime = insets.getInsets(WindowInsets.Type.ime())
                    top = sys.top
                    bottom = maxOf(sys.bottom, ime.bottom)
                    imeVisible = insets.isVisible(WindowInsets.Type.ime()) && ime.bottom > sys.bottom + 40
                } else {
                    @Suppress("DEPRECATION")
                    top = insets.systemWindowInsetTop
                    @Suppress("DEPRECATION")
                    bottom = insets.systemWindowInsetBottom
                    imeVisible = bottom > (resources.displayMetrics.density * 120).toInt()
                }
                v.setPadding(0, top, 0, bottom)
                if (this@MainActivity::webView.isInitialized) {
                    webView.evaluateJavascript("window.__gtOnImeState && window.__gtOnImeState($imeVisible)", null)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    WindowInsets.CONSUMED
                } else {
                    @Suppress("DEPRECATION")
                    insets.consumeSystemWindowInsets()
                }
            }
        }

        setContentView(rootBox)
        webView.loadUrl("https://$ASSET_HOST/")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            try {
                onBackInvokedDispatcher.registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                    OnBackInvokedCallback { handleBackPress() }
                )
            } catch (_: Throwable) {}
        }
        restoreCachedPendingApkState()
        checkAutoUpdateAsync(force = true)
    }

    private fun getInstalledVersionCode(): Int {
        return try {
            val pi = packageManager.getPackageInfo(packageName, 0)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) pi.longVersionCode.toInt()
            else @Suppress("DEPRECATION") pi.versionCode
        } catch (_: Throwable) {
            CURRENT_APK_VERSION_CODE
        }
    }

    private fun purgeStaleOtaOnApkUpgrade() {
        try {
            val installedCode = getInstalledVersionCode()
            val prefs = getSharedPreferences("gt_ota_v1", MODE_PRIVATE)
            val prevInstalled = prefs.getInt("installed_apk_code", 0)
            if (prevInstalled != installedCode) {
                File(filesDir, "ota_ui").deleteRecursively()
                File(filesDir, "ota_ui_stage").deleteRecursively()
                File(filesDir, "ota_ui_old").deleteRecursively()
                val cachedApk = File(File(cacheDir, "share"), "GroundTalk-update.apk")
                if (cachedApk.exists()) cachedApk.delete()
                prefs.edit()
                    .putInt("installed_apk_code", installedCode)
                    .remove("ui_hash")
                    .remove("ui_ver")
                    .remove("pending_apk_code")
                    .remove("pending_apk_ver")
                    .apply()
            }
        } catch (_: Throwable) {}
    }

    private fun restoreCachedPendingApkState() {
        try {
            val installedCode = getInstalledVersionCode()
            val prefs = getSharedPreferences("gt_ota_v1", MODE_PRIVATE)
            val savedCode = prefs.getInt("pending_apk_code", 0)
            val savedVer = prefs.getString("pending_apk_ver", "") ?: ""
            val cached = File(File(cacheDir, "share"), "GroundTalk-update.apk")
            if (savedCode <= installedCode) {
                if (cached.exists()) cached.delete()
                prefs.edit().remove("pending_apk_code").remove("pending_apk_ver").apply()
                pendingApkUpdateFile = null
                pendingApkVersionName = ""
                pendingApkVersionCode = 0
            } else if (cached.exists() && cached.length() > 100_000L && savedVer.isNotEmpty()) {
                pendingApkUpdateFile = cached
                pendingApkVersionName = savedVer
                pendingApkVersionCode = savedCode
            }
        } catch (_: Throwable) {}
    }

    private fun computeBundledAssetSha256(assetRelPath: String): String {
        return try {
            val digest = java.security.MessageDigest.getInstance("SHA-256")
            assets.open(assetRelPath.trimStart('/')).use { inp ->
                val buf = ByteArray(16384)
                while (true) {
                    val n = inp.read(buf)
                    if (n <= 0) break
                    digest.update(buf, 0, n)
                }
            }
            digest.digest().joinToString("") { "%02x".format(it) }
        } catch (_: Throwable) {
            ""
        }
    }

    private fun clearPendingUpdateStateAndBanner() {
        try {
            val cached = File(File(cacheDir, "share"), "GroundTalk-update.apk")
            if (cached.exists()) cached.delete()
            getSharedPreferences("gt_ota_v1", MODE_PRIVATE).edit()
                .remove("pending_apk_code")
                .remove("pending_apk_ver")
                .apply()
            pendingApkUpdateFile = null
            pendingApkVersionName = ""
            pendingApkVersionCode = 0
            runOnUiThread {
                if (this::webView.isInitialized) {
                    webView.evaluateJavascript("window.__gtClearUpdateBanner && window.__gtClearUpdateBanner()", null)
                }
            }
        } catch (_: Throwable) {}
    }

    private fun emitPendingUpdateBannerIfNeeded() {
        val installedCode = getInstalledVersionCode()
        val f = pendingApkUpdateFile
        val ver = pendingApkVersionName
        if (pendingApkVersionCode > installedCode && f != null && f.exists() && f.length() > 100_000L && ver.isNotEmpty()) {
            runOnUiThread {
                if (this::webView.isInitialized) {
                    val safeVer = ver.replace("'", "")
                    webView.evaluateJavascript("window.__gtOnApkUpdateReady && window.__gtOnApkUpdateReady('$safeVer')", null)
                }
            }
        } else {
            runOnUiThread {
                if (this::webView.isInitialized) {
                    webView.evaluateJavascript("window.__gtClearUpdateBanner && window.__gtClearUpdateBanner()", null)
                }
            }
        }
    }

    private fun lockHighestRefreshRate() {
        try {
            val disp = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) display else @Suppress("DEPRECATION") windowManager.defaultDisplay
            val modes = disp?.supportedModes ?: return
            val cur = disp.mode
            val best = modes
                .filter { it.physicalWidth == cur.physicalWidth && it.physicalHeight == cur.physicalHeight }
                .maxByOrNull { it.refreshRate }
                ?: modes.maxByOrNull { it.refreshRate }
            if (best != null) {
                peakRefreshHz = best.refreshRate
                val lp = window.attributes
                lp.preferredDisplayModeId = best.modeId
                lp.preferredRefreshRate = best.refreshRate
                window.attributes = lp
            }
        } catch (_: Throwable) {}
    }

    private fun init120HzPerformanceHint() {
        try { Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_DISPLAY) } catch (_: Throwable) {}
        TalkNative.pinSafe(TalkNative.ROLE_UI_120HZ)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                val phm = getSystemService(PerformanceHintManager::class.java)
                val targetNs = if (peakRefreshHz >= 110f) 8_333_333L else 16_666_666L
                perfHintSession = phm?.createHintSession(intArrayOf(Process.myTid()), targetNs)
            } catch (_: Throwable) {
                perfHintSession = null
            }
        }
    }

    override fun dispatchTouchEvent(ev: MotionEvent?): Boolean {
        if (ev != null && ev.actionMasked == MotionEvent.ACTION_DOWN && this::webView.isInitialized) {
            try { webView.requestUnbufferedDispatch(ev) } catch (_: Throwable) {}
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                try { (perfHintSession as? PerformanceHintManager.Session)?.reportActualWorkDuration(7_600_000L) } catch (_: Throwable) {}
            }
        }
        return super.dispatchTouchEvent(ev)
    }

    private fun verifyOtaManifestSignature(json: JSONObject): Boolean {
        return try {
            val sigB64 = json.optString("otaSig", "").trim()
            if (sigB64.isEmpty()) return false
            val ver = json.optString("version", "").trim()
            val apkCode = json.optInt("apkVersionCode", 0)
            val apkSha = json.optString("apkSha256", "").trim().lowercase(Locale.US)
            val uiHash = json.optString("uiHash", "").trim()
            val hashesObj = json.optJSONObject("uiAssetHashes")
            val pairs = ArrayList<String>()
            if (hashesObj != null) {
                val keys = hashesObj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    pairs.add("$k=${hashesObj.optString(k, "").trim().lowercase(Locale.US)}")
                }
            }
            pairs.sort()
            val canonical = "$ver|$apkCode|$apkSha|$uiHash|${pairs.joinToString(",")}"
            val pubBytes = Base64.decode(PINNED_OTA_ECDSA_PUB_B64, Base64.DEFAULT)
            val kf = java.security.KeyFactory.getInstance("EC")
            val pubKey = kf.generatePublic(java.security.spec.X509EncodedKeySpec(pubBytes))
            val verifier = java.security.Signature.getInstance("SHA256withECDSA")
            verifier.initVerify(pubKey)
            verifier.update(canonical.toByteArray(Charsets.UTF_8))
            val sigBytes = Base64.decode(sigB64, Base64.DEFAULT)
            verifier.verify(sigBytes)
        } catch (_: Throwable) {
            false
        }
    }

    private fun checkAutoUpdateAsync(force: Boolean = false) {
        val now = System.currentTimeMillis()
        if (!force && now - lastUpdateCheckMs < 60_000L) {
            emitPendingUpdateBannerIfNeeded()
            return
        }
        lastUpdateCheckMs = now
        Thread {
            TalkNative.pinSafe(TalkNative.ROLE_MEDIA_CRYPTO)
            try {
                val conn = (URL("$OTA_MANIFEST_URL?_t=$now").openConnection() as HttpURLConnection).apply {
                    connectTimeout = 6000
                    readTimeout = 8000
                    useCaches = false
                }
                if (conn.responseCode != 200) return@Thread
                val text = conn.inputStream.bufferedReader().use { it.readText() }
                conn.disconnect()
                val json = JSONObject(text)
                val remoteRelay = json.optString("relayUrl", "").trim().trimEnd('/')
                if (remoteRelay.startsWith("https://")) {
                    bgRelayUrl = remoteRelay
                    GroundTalkBgService.relayUrl = remoteRelay
                }

                // SEC-C1: Cryptographically verify pinned ECDSA P-256 manifest signature before ANY OTA or APK update!
                if (!verifyOtaManifestSignature(json)) {
                    return@Thread
                }

                // Tier 1: Silent Instant OTA Web UI Update (Skip if bundled APK already matches index.html SHA-256!)
                val remoteUiHash = json.optString("uiHash", "").trim()
                val remoteVersion = json.optString("version", "").trim()
                val remoteApkCode = json.optInt("apkVersionCode", 0)
                val prefs = getSharedPreferences("gt_ota_v1", MODE_PRIVATE)
                val localUiHash = try { prefs.getString("ui_hash", "") ?: "" } catch (_: Throwable) { "" }
                val assetsArr = json.optJSONArray("uiAssets")
                val assetHashesObj = json.optJSONObject("uiAssetHashes")
                val remoteIndexSha = assetHashesObj?.optString("index.html", "")?.trim()?.lowercase(Locale.US) ?: ""
                val bundledIndexSha = if (remoteIndexSha.length == 64) computeBundledAssetSha256("index.html") else ""
                val alreadyBundledInApk = (bundledIndexSha.length == 64 && bundledIndexSha == remoteIndexSha)
                if (alreadyBundledInApk) {
                    prefs.edit().putString("ui_hash", remoteUiHash).putString("ui_ver", remoteVersion).apply()
                }
                if (!alreadyBundledInApk && remoteUiHash.isNotEmpty() && remoteUiHash != localUiHash && assetsArr != null && assetsArr.length() > 0) {
                    val stageDir = File(filesDir, "ota_ui_stage")
                    stageDir.deleteRecursively()
                    stageDir.mkdirs()
                    val stageCanon = stageDir.canonicalPath + File.separator
                    var allOk = true
                    for (i in 0 until assetsArr.length()) {
                        val rel = assetsArr.optString(i, "").trimStart('/')
                        if (rel.isEmpty() || rel.contains("..")) { allOk = false; break }
                        val dst = File(stageDir, rel)
                        if (!dst.canonicalPath.startsWith(stageCanon)) { allOk = false; break }
                        dst.parentFile?.mkdirs()
                        val fc = (URL("$OTA_BASE_URL$rel?_v=$remoteUiHash").openConnection() as HttpURLConnection).apply {
                            connectTimeout = 8000
                            readTimeout = 15000
                            useCaches = false
                        }
                        if (fc.responseCode != 200) { fc.disconnect(); allOk = false; break }
                        val digest = java.security.MessageDigest.getInstance("SHA-256")
                        fc.inputStream.use { inp ->
                            FileOutputStream(dst).use { out ->
                                val buf = ByteArray(16384)
                                while (true) {
                                    val n = inp.read(buf)
                                    if (n <= 0) break
                                    digest.update(buf, 0, n)
                                    out.write(buf, 0, n)
                                }
                            }
                        }
                        fc.disconnect()
                        if (dst.length() <= 0L) { allOk = false; break }
                        val expectedSha = assetHashesObj?.optString(rel, "")?.trim()?.lowercase(Locale.US) ?: ""
                        if (expectedSha.length == 64) {
                            val gotSha = digest.digest().joinToString("") { "%02x".format(it) }
                            if (gotSha != expectedSha) { allOk = false; break }
                        }
                    }
                    if (allOk) {
                        val liveDir = File(filesDir, "ota_ui")
                        val oldDir = File(filesDir, "ota_ui_old")
                        oldDir.deleteRecursively()
                        if (liveDir.exists()) liveDir.renameTo(oldDir)
                        if (stageDir.renameTo(liveDir)) {
                            oldDir.deleteRecursively()
                            prefs.edit().putString("ui_hash", remoteUiHash).putString("ui_ver", remoteVersion).apply()
                            runOnUiThread {
                                if (this::webView.isInitialized) {
                                    val safeVer = remoteVersion.replace("'", "")
                                    webView.evaluateJavascript("window.__gtOnOtaUpdated && window.__gtOnOtaUpdated('$safeVer')", null)
                                }
                            }
                        } else if (oldDir.exists()) {
                            oldDir.renameTo(liveDir)
                        }
                    } else {
                        stageDir.deleteRecursively()
                    }
                }

                // Tier 2: Background Native APK Auto-Download when apkVersionCode > getInstalledVersionCode()
                val installedCode = getInstalledVersionCode()
                val remoteApkUrl = json.optString("apkUrl", "").trim()
                if (remoteApkCode <= installedCode) {
                    clearPendingUpdateStateAndBanner()
                }
                if (remoteApkCode > installedCode && remoteApkUrl.startsWith("https://")) {
                    val shareDir = File(cacheDir, "share").apply { mkdirs() }
                    val apkFile = File(shareDir, "GroundTalk-update.apk")
                    val alreadyCached = pendingApkVersionCode == remoteApkCode && apkFile.exists() && apkFile.length() > 100_000L
                    var ready = alreadyCached
                    if (!alreadyCached) {
                        val tmpFile = File(shareDir, "GroundTalk-update.tmp")
                        val ac = (URL(remoteApkUrl).openConnection() as HttpURLConnection).apply {
                            instanceFollowRedirects = true
                            connectTimeout = 15000
                            readTimeout = 90000
                        }
                        if (ac.responseCode == 200) {
                            val digest = java.security.MessageDigest.getInstance("SHA-256")
                            ac.inputStream.use { inp ->
                                FileOutputStream(tmpFile).use { out ->
                                    val buf = ByteArray(16384)
                                    while (true) {
                                        val n = inp.read(buf)
                                        if (n <= 0) break
                                        digest.update(buf, 0, n)
                                        out.write(buf, 0, n)
                                    }
                                }
                            }
                            ac.disconnect()
                            val expectedApkSha = json.optString("apkSha256", "").trim().lowercase(Locale.US)
                            val shaOk = expectedApkSha.length != 64 || digest.digest().joinToString("") { "%02x".format(it) } == expectedApkSha
                            val pkgInfo = try {
                                @Suppress("DEPRECATION")
                                packageManager.getPackageArchiveInfo(tmpFile.absolutePath, 0)
                            } catch (_: Throwable) { null }
                            val pkgOk = (pkgInfo != null && pkgInfo.packageName == packageName)
                            if (tmpFile.length() > 100_000L && shaOk && pkgOk) {
                                if (apkFile.exists()) apkFile.delete()
                                tmpFile.renameTo(apkFile)
                                ready = true
                            } else {
                                tmpFile.delete()
                            }
                        } else {
                            ac.disconnect()
                        }
                    }
                    if (ready && apkFile.exists() && apkFile.length() > 100_000L) {
                        pendingApkUpdateFile = apkFile
                        pendingApkVersionName = remoteVersion
                        pendingApkVersionCode = remoteApkCode
                        prefs.edit()
                            .putInt("pending_apk_code", remoteApkCode)
                            .putString("pending_apk_ver", remoteVersion)
                            .apply()
                        emitPendingUpdateBannerIfNeeded()
                    }
                }
            } catch (_: Throwable) {}
        }.start()
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        extractDeepLinkPcCode(intent)
        deliverPendingPcCode()
        extractOpenRoomIntent(intent)
        deliverPendingOpenRoom()
        extractNfcPairIntent(intent)
        deliverPendingNfcPair()
    }

    private fun extractNfcPairIntent(intent: Intent?) {
        if (intent == null) return
        var uri: Uri? = intent.data
        if (uri == null && NfcAdapter.ACTION_NDEF_DISCOVERED == intent.action) {
            try {
                @Suppress("DEPRECATION")
                val rawMsgs = intent.getParcelableArrayExtra(NfcAdapter.EXTRA_NDEF_MESSAGES)
                if (rawMsgs != null && rawMsgs.isNotEmpty()) {
                    val msg = rawMsgs[0] as? NdefMessage
                    val rec = msg?.records?.firstOrNull()
                    uri = rec?.toUri()
                }
            } catch (_: Throwable) {}
        }
        val u = uri ?: return
        val scheme = (u.scheme ?: "").lowercase(Locale.US)
        val host = (u.host ?: "").lowercase(Locale.US)
        val path = u.path ?: ""
        val isPairUri = (scheme == "gtalk" && host == "pair") ||
            (scheme == "http" && path.startsWith("/gt")) ||
            (scheme == "https" && host == "hoyongna.github.io" && path.startsWith("/talk/install"))
        if (!isPairUri) return
        val tok = (u.getQueryParameter("p") ?: "").filter { it.isLetterOrDigit() }.take(6)
        val commit = (u.getQueryParameter("c") ?: "").filter { it.isLetterOrDigit() }.take(8).lowercase(Locale.US)
        if (tok.length == 6) {
            pendingNfcPairToken = tok
            pendingNfcPairCommit = if (commit.length == 8) commit else ""
        }
    }

    private fun deliverPendingNfcPair() {
        val tok = pendingNfcPairToken ?: return
        if (!this::webView.isInitialized) return
        val commit = pendingNfcPairCommit
        pendingNfcPairToken = null
        pendingNfcPairCommit = ""
        val qTok = JSONObject.quote(tok)
        val qCommit = JSONObject.quote(commit)
        // Delay slightly on cold start so Svelte talk store & __gtOnNativeNfcCode finish hydrating
        mainHandler.postDelayed({
            if (this::webView.isInitialized && !isFinishing && !isDestroyed) {
                webView.performHapticFeedback(HapticFeedbackConstants.CONFIRM)
                webView.evaluateJavascript("window.__gtOnNativeNfcCode && window.__gtOnNativeNfcCode($qTok, $qCommit)", null)
            }
        }, 380L)
    }

    private fun extractOpenRoomIntent(intent: Intent?) {
        val rid = intent?.getStringExtra(EXTRA_OPEN_ROOM_ID)?.trim()
        if (!rid.isNullOrEmpty()) {
            pendingOpenRoomId = rid
        }
    }

    private fun deliverPendingOpenRoom() {
        val rid = pendingOpenRoomId ?: return
        if (!this::webView.isInitialized) return
        pendingOpenRoomId = null
        val safe = rid.replace("\\", "\\\\").replace("'", "\\'")
        runOnUiThread {
            webView.evaluateJavascript("window.__gtOnOpenRoomFromNotification && window.__gtOnOpenRoomFromNotification('$safe')", null)
        }
    }

    private fun ensureMessageNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            if (nm.getNotificationChannel(MSG_NOTIF_CHANNEL_ID) != null) return
            val ch = NotificationChannel(
                MSG_NOTIF_CHANNEL_ID,
                "메시지 알림 (진동)",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "새 메시지가 도착하면 소리 없이 진동과 상단 알림으로 알려줍니다"
                setSound(null, null)
                enableVibration(true)
                vibrationPattern = longArrayOf(0L, 140L, 90L, 140L)
                enableLights(true)
                lightColor = Color.WHITE
                setShowBadge(true)
                lockscreenVisibility = Notification.VISIBILITY_PRIVATE
            }
            nm.createNotificationChannel(ch)
        } catch (_: Throwable) {}
    }

    private fun requestStartupPermissionsIfNeeded() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
        try {
            val needed = ArrayList<String>()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            ) {
                needed.add(Manifest.permission.POST_NOTIFICATIONS)
            }
            bleMesh?.let { m ->
                if (m.isSupported() && !m.hasPermissions()) {
                    for (perm in m.requiredPermissions()) {
                        if (checkSelfPermission(perm) != PackageManager.PERMISSION_GRANTED) {
                            needed.add(perm)
                        }
                    }
                }
            }
            if (needed.isNotEmpty()) {
                requestPermissions(needed.toTypedArray(), REQ_NOTIF)
            }
        } catch (_: Throwable) {}
    }

    private fun emitBleNearbyToJs(roomIds: List<String>) {
        val arr = JSONArray()
        for (id in roomIds) arr.put(id)
        val quoted = JSONObject.quote(arr.toString())
        runOnUiThread {
            if (this::webView.isInitialized) {
                webView.evaluateJavascript("window.__gtOnBleNearby && window.__gtOnBleNearby($quoted)", null)
            }
        }
    }

    private fun emitBleStatusToJs() {
        val st = bleMesh?.getStatusJson() ?: "{\"supported\":false,\"enabled\":false,\"permitted\":false,\"active\":false}"
        val quoted = JSONObject.quote(st)
        runOnUiThread {
            if (this::webView.isInitialized) {
                webView.evaluateJavascript("window.__gtOnBleStatus && window.__gtOnBleStatus($quoted)", null)
            }
        }
    }

    private fun emitLanNearbyToJs(roomIds: List<String>) {
        val arr = JSONArray()
        for (id in roomIds) arr.put(id)
        val quoted = JSONObject.quote(arr.toString())
        runOnUiThread {
            if (this::webView.isInitialized) {
                webView.evaluateJavascript("window.__gtOnLanNearby && window.__gtOnLanNearby($quoted)", null)
            }
        }
    }

    private fun emitLanStatusToJs() {
        val st = lanDirect?.getStatusJson() ?: "{\"active\":false,\"port\":0,\"nearbyCount\":0}"
        val quoted = JSONObject.quote(st)
        runOnUiThread {
            if (this::webView.isInitialized) {
                webView.evaluateJavascript("window.__gtOnLanStatus && window.__gtOnLanStatus($quoted)", null)
            }
        }
    }

    private fun emitLocalTxAckToJs(txId: String, ok: Boolean) {
        if (txId.isEmpty()) return
        val qId = JSONObject.quote(txId)
        runOnUiThread {
            if (this::webView.isInitialized) {
                webView.evaluateJavascript("window.__gtOnLocalTxAck && window.__gtOnLocalTxAck($qId, $ok)", null)
            }
        }
    }

    private fun deliverIncomingBleBlob(mailboxId: String, blob: String): Boolean {
        if (!this::webView.isInitialized || isFinishing || isDestroyed) return false
        // COM-C6: Stream large LAN blobs (>256 KB) via in-RAM /__lan_blob/<ref> endpoint instead of 192MB JS string OOM!
        if (blob.length > 262_144) {
            if (pendingLargeLanBlobs.size >= 4) {
                val oldest = pendingLargeLanBlobs.keys.firstOrNull()
                if (oldest != null) pendingLargeLanBlobs.remove(oldest)
            }
            val refId = "lb_${System.currentTimeMillis()}_${largeLanBlobSeq.incrementAndGet()}"
            pendingLargeLanBlobs[refId] = blob.toByteArray(Charsets.UTF_8)
            val qMb = JSONObject.quote(mailboxId)
            val qRef = JSONObject.quote(refId)
            runOnUiThread {
                if (this::webView.isInitialized) {
                    webView.evaluateJavascript("window.__gtOnLanBlobRef && window.__gtOnLanBlobRef($qMb, $qRef)", null)
                }
            }
            return true
        }
        // Delegate straight to JS decryption so silent control packets (theme/ttl) and live frames (GTL.)
        // NEVER trigger false "새 메시지가 도착했습니다" notifications, while real messages notify cleanly once!
        val qMb = JSONObject.quote(mailboxId)
        val qBlob = JSONObject.quote(blob)
        runOnUiThread {
            if (this::webView.isInitialized) {
                webView.evaluateJavascript("window.__gtOnBleBlob && window.__gtOnBleBlob($qMb, $qBlob)", null)
            }
        }
        return true
    }

    private fun flushPendingOfflineLocalBlobs() {
        val queued = GroundTalkBgService.drainPendingLocalBlobs(applicationContext)
        if (queued.isEmpty()) return
        for ((mbId, blob) in queued) {
            deliverIncomingBleBlob(mbId, blob)
        }
    }

    private fun getSystemVibrator(): Vibrator? {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun vibrateSmsPattern(doublePulse: Boolean) {
        try {
            val v = getSystemVibrator() ?: return
            if (!v.hasVibrator()) return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val effect = if (doublePulse) {
                    VibrationEffect.createWaveform(longArrayOf(0L, 140L, 90L, 140L), intArrayOf(0, 210, 0, 230), -1)
                } else {
                    VibrationEffect.createOneShot(65L, 165)
                }
                v.vibrate(effect)
            } else {
                @Suppress("DEPRECATION")
                if (doublePulse) v.vibrate(longArrayOf(0L, 140L, 90L, 140L), -1)
                else v.vibrate(65L)
            }
        } catch (_: Throwable) {}
    }

    private fun notifIdForRoom(roomId: String): Int {
        return if (roomId.isEmpty()) 10001 else 10000 + (roomId.hashCode() and 0x7FFF)
    }

    private fun showIncomingMessageNotification(roomId: String, title: String, body: String) {
        try {
            ensureMessageNotificationChannel()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            ) {
                vibrateSmsPattern(doublePulse = true)
                return
            }
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val nid = notifIdForRoom(roomId)
            val safeTitle = title.trim().ifEmpty { "GroundTalk" }.take(36)
            val safeBody = body.trim().ifEmpty { "새 메시지가 도착했습니다" }.take(96)

            val openIntent = Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK)
                if (roomId.isNotEmpty()) putExtra(EXTRA_OPEN_ROOM_ID, roomId)
            }
            val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or
                (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
            val pi = PendingIntent.getActivity(this, nid, openIntent, piFlags)

            val publicNotif = (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Notification.Builder(this, MSG_NOTIF_CHANNEL_ID)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(this)
            })
                .setSmallIcon(R.drawable.ic_stat_talk)
                .setContentTitle("GroundTalk")
                .setContentText("새 메시지가 도착했습니다")
                .setColor(0xFF111113.toInt())
                .setAutoCancel(true)
                .build()

            val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Notification.Builder(this, MSG_NOTIF_CHANNEL_ID)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(this)
                    .setPriority(Notification.PRIORITY_HIGH)
                    .setSound(null)
                    .setVibrate(longArrayOf(0L, 140L, 90L, 140L))
            }
            builder
                .setSmallIcon(R.drawable.ic_stat_talk)
                .setContentTitle(safeTitle)
                .setContentText(safeBody)
                .setCategory(Notification.CATEGORY_MESSAGE)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setPublicVersion(publicNotif)
                .setAutoCancel(true)
                .setOnlyAlertOnce(false)
                .setShowWhen(true)
                .setWhen(System.currentTimeMillis())
                .setColor(0xFF111113.toInt())
                .setContentIntent(pi)

            nm.notify(nid, builder.build())
            activeNotifIds.add(nid)
        } catch (_: Throwable) {
            vibrateSmsPattern(doublePulse = true)
        }
    }

    private fun clearRoomNotificationInternal(roomId: String) {
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            if (roomId.isEmpty()) {
                for (nid in activeNotifIds) nm.cancel(nid)
                activeNotifIds.clear()
                nm.cancelAll()
            } else {
                val nid = notifIdForRoom(roomId)
                nm.cancel(nid)
                activeNotifIds.remove(nid)
            }
        } catch (_: Throwable) {}
    }

    private fun syncBgServiceState() {
        GroundTalkBgService.relayUrl = bgRelayUrl
        GroundTalkBgService.mailboxIdsCsv = bgMailboxIdsCsv
        GroundTalkBgService.serverBootEpoch = bgServerBootEpoch
        GroundTalkBgService.roomMeta.clear()
        GroundTalkBgService.roomMeta.putAll(bgRoomMeta)
        for ((k, v) in bgMailboxCursors) {
            val prev = GroundTalkBgService.mailboxCursors[k] ?: 0L
            if (v > prev) GroundTalkBgService.mailboxCursors[k] = v
        }
        synchronized(bgSeenLock) {
            synchronized(GroundTalkBgService.seenLock) {
                for (id in bgSeenBlobIds) {
                    if (!GroundTalkBgService.seenBlobIds.contains(id)) {
                        GroundTalkBgService.seenBlobIds.addLast(id)
                        while (GroundTalkBgService.seenBlobIds.size > 128) GroundTalkBgService.seenBlobIds.removeFirst()
                    }
                }
            }
        }
    }

    private fun startBgMailboxWatcher() {
        syncBgServiceState()
        if (GroundTalkBgService.hasPersistedRooms(applicationContext) ||
            (bgMailboxIdsCsv.isNotBlank() && bgRelayUrl.startsWith("http"))
        ) {
            GroundTalkBgService.startWatching(applicationContext)
        }
    }

    private fun stopBgMailboxWatcher() {
        bgWatcherRunning.set(false)
        bgWatcherGen.incrementAndGet()
        GroundTalkBgService.pauseWatching(applicationContext)
        // Pull back any cursors/seen IDs advanced by GroundTalkBgService while in background!
        for ((k, v) in GroundTalkBgService.mailboxCursors) {
            val prev = bgMailboxCursors[k] ?: 0L
            if (v > prev) bgMailboxCursors[k] = v
        }
        synchronized(GroundTalkBgService.seenLock) {
            synchronized(bgSeenLock) {
                for (id in GroundTalkBgService.seenBlobIds) {
                    if (!bgSeenBlobIds.contains(id)) {
                        bgSeenBlobIds.addLast(id)
                        while (bgSeenBlobIds.size > 128) bgSeenBlobIds.removeFirst()
                    }
                }
            }
        }
        val c = bgWatcherConn
        bgWatcherConn = null
        if (c != null) {
            Thread { try { c.disconnect() } catch (_: Throwable) {} }.start()
        }
    }

    private fun extractDeepLinkPcCode(intent: Intent?) {
        val uri = intent?.data ?: return
        val c = uri.getQueryParameter("c") ?: uri.getQueryParameter("pc") ?: return
        val clean = c.filter { it.isDigit() }.take(6)
        if (clean.length == 6) pendingDeepLinkPcCode = clean
    }

    private fun deliverPendingPcCode() {
        val code = pendingDeepLinkPcCode ?: return
        if (!this::webView.isInitialized) return
        pendingDeepLinkPcCode = null
        runOnUiThread {
            webView.evaluateJavascript("window.__gtOnDeepLinkPcCode && window.__gtOnDeepLinkPcCode('$code')", null)
        }
    }

    private fun buildFastPhotoPickerIntent(): Intent {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            Intent(MediaStore.ACTION_PICK_IMAGES).apply {
                type = "image/*"
            }
        } else {
            Intent(Intent.ACTION_PICK, MediaStore.Images.Media.EXTERNAL_CONTENT_URI).apply {
                type = "image/*"
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun processFastPickedPhotoAsync(roomId: String, uri: Uri) {
        Thread {
            try {
                val bmp: Bitmap? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    val src = ImageDecoder.createSource(contentResolver, uri)
                    ImageDecoder.decodeBitmap(src) { decoder, info, _ ->
                        val w = info.size.width
                        val h = info.size.height
                        val maxDim = 1600
                        if (w > maxDim || h > maxDim) {
                            val scale = maxDim.toFloat() / maxOf(w, h).toFloat()
                            decoder.setTargetSize(
                                (w * scale).toInt().coerceAtLeast(1),
                                (h * scale).toInt().coerceAtLeast(1)
                            )
                        }
                        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                    }
                } else {
                    val optsBounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                    contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, optsBounds) }
                    var sample = 1
                    val maxSrc = maxOf(optsBounds.outWidth, optsBounds.outHeight)
                    while (maxSrc / sample > 1600) sample *= 2
                    val opts = BitmapFactory.Options().apply { inSampleSize = sample }
                    val raw = contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) }
                    if (raw != null && maxOf(raw.width, raw.height) > 1600) {
                        val scale = 1600f / maxOf(raw.width, raw.height).toFloat()
                        val scaled = Bitmap.createScaledBitmap(
                            raw,
                            (raw.width * scale).toInt().coerceAtLeast(1),
                            (raw.height * scale).toInt().coerceAtLeast(1),
                            true
                        )
                        if (scaled !== raw) raw.recycle()
                        scaled
                    } else raw
                }
                if (bmp == null) return@Thread
                val baos = ByteArrayOutputStream(65536)
                val fmt = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    Bitmap.CompressFormat.WEBP_LOSSY
                } else {
                    Bitmap.CompressFormat.WEBP
                }
                bmp.compress(fmt, 84, baos)
                bmp.recycle()
                val b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
                val filename = "photo_${System.currentTimeMillis()}.webp"
                val js = "window.__gtOnFastPhotoPicked && window.__gtOnFastPhotoPicked(${JSONObject.quote(roomId)}, ${JSONObject.quote(filename)}, 'image/webp', ${JSONObject.quote(b64)})"
                runOnUiThread {
                    if (this::webView.isInitialized) webView.evaluateJavascript(js, null)
                }
            } catch (_: Throwable) {}
        }.start()
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_GROUNDBOX_VAULT) {
            if (resultCode == RESULT_OK && data != null) {
                val retTitle = data.getStringExtra("gb_title") ?: ""
                val retBody = data.getStringExtra("gb_body") ?: ""
                if (retBody.isNotBlank()) {
                    val js = "window.__gtOnGroundBoxMemoReturned && window.__gtOnGroundBoxMemoReturned(${JSONObject.quote(retTitle)}, ${JSONObject.quote(retBody)})"
                    runOnUiThread {
                        if (this::webView.isInitialized) webView.evaluateJavascript(js, null)
                    }
                }
            }
            return
        }
        if (requestCode == REQ_FAST_PHOTO) {
            val rid = pendingFastPhotoRoomId
            pendingFastPhotoRoomId = ""
            val uri = if (resultCode == RESULT_OK) data?.data else null
            if (uri != null && rid.isNotBlank()) {
                processFastPickedPhotoAsync(rid, uri)
            }
        } else if (requestCode == REQ_FILE_CHOOSER) {
            val cb = pendingFileChooser
            pendingFileChooser = null
            if (cb != null) {
                val uri = if (resultCode == RESULT_OK) data?.data else null
                cb.onReceiveValue(if (uri != null) arrayOf(uri) else null)
            }
        } else if (requestCode == REQ_KEYGUARD_UNLOCK) {
            notifyBiometricResult(resultCode == RESULT_OK)
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_CAMERA) {
            val req = pendingCameraPermReq
            pendingCameraPermReq = null
            if (req != null) {
                val grantedRes = ArrayList<String>()
                if (req.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE) &&
                    (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED)
                ) {
                    grantedRes.add(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                }
                if (req.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE) &&
                    (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
                ) {
                    grantedRes.add(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                }
                if (grantedRes.isNotEmpty()) {
                    req.grant(grantedRes.toTypedArray())
                } else {
                    req.deny()
                }
            }
        } else if (requestCode == REQ_LOCATION) {
            val orig = pendingGeoOrigin
            val cb = pendingGeoCallback
            pendingGeoOrigin = null
            pendingGeoCallback = null
            val granted = grantResults.any { it == PackageManager.PERMISSION_GRANTED }
            if (orig != null && cb != null) {
                cb.invoke(orig, granted, false)
            }
        } else if (requestCode == REQ_NOTIF || requestCode == REQ_BLE) {
            bleMesh?.let { m ->
                if (m.hasPermissions()) {
                    m.start(foreground = isActivityForeground)
                    if (GroundTalkBgService.hasPersistedRooms(applicationContext)) {
                        GroundTalkBgService.ensureMeshServiceRunning(applicationContext)
                    }
                }
                emitBleStatusToJs()
            }
        }
    }

    private fun pushJsNfcStatus(msg: String) {
        val safe = msg.replace("\\", "\\\\").replace("'", "\\'")
        runOnUiThread {
            if (this::webView.isInitialized) {
                webView.evaluateJavascript("window.__gtOnNativeNfcStatus && window.__gtOnNativeNfcStatus('$safe')", null)
            }
        }
    }

    private fun serveEmbeddedAsset(rawPath: String): WebResourceResponse {
        // One-shot zero-OOM RAM stream for large LAN-direct encrypted blobs (>256KB)
        if (rawPath.startsWith("/__lan_blob/")) {
            val refId = rawPath.removePrefix("/__lan_blob/")
            val bytes = pendingLargeLanBlobs.remove(refId)
            return if (bytes != null) {
                WebResourceResponse(
                    "text/plain",
                    "utf-8",
                    200,
                    "OK",
                    mapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff"),
                    ByteArrayInputStream(bytes)
                )
            } else {
                WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
            }
        }
        val clean = when {
            rawPath == "/" || rawPath == "/pc" || rawPath == "/home" -> "index.html"
            else -> rawPath.trimStart('/')
        }
        val mime = when {
            clean.endsWith(".html") -> "text/html"
            clean.endsWith(".js") -> "application/javascript"
            clean.endsWith(".css") -> "text/css"
            clean.endsWith(".wasm") -> "application/wasm"
            clean.endsWith(".svg") -> "image/svg+xml"
            clean.endsWith(".json") -> "application/json"
            clean.endsWith(".webmanifest") -> "application/manifest+json"
            clean.endsWith(".png") -> "image/png"
            else -> "application/octet-stream"
        }
        return try {
            if (clean.contains("..")) {
                return WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0)))
            }
            val otaRoot = File(filesDir, "ota_ui")
            val otaFile = File(otaRoot, clean)
            val otaSafe = otaFile.exists() && otaFile.isFile &&
                otaFile.canonicalPath.startsWith(otaRoot.canonicalPath + File.separator)
            val stream = if (otaSafe) FileInputStream(otaFile) else assets.open(clean)
            WebResourceResponse(mime, "utf-8", 200, "OK", mapOf("X-Content-Type-Options" to "nosniff"), stream)
        } catch (_: Throwable) {
            WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
        }
    }

    private fun ensureHardwareKey(): Boolean {
        return try {
            val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            if (ks.containsAlias(HW_KEY_ALIAS)) return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
            val kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore")
            val specBuilder = KeyGenParameterSpec.Builder(HW_KEY_ALIAS, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                try {
                    specBuilder.setIsStrongBoxBacked(true)
                    kpg.initialize(specBuilder.build())
                    kpg.generateKeyPair()
                    return true
                } catch (_: Throwable) {
                    specBuilder.setIsStrongBoxBacked(false)
                }
            }
            kpg.initialize(specBuilder.build())
            kpg.generateKeyPair()
            false
        } catch (_: Throwable) {
            false
        }
    }

    private fun enterHostPhase(token: String) {
        val adapter = nfcAdapter ?: return
        try { adapter.disableReaderMode(this) } catch (_: Throwable) {}
        currentSubMode = "host"
        GroundTalkHceService.activeToken = token
        // Always arm standard NFC Forum Type-4 NDEF URL so:
        //  - Peer phone WITH GroundTalk installed (even closed!) -> opens GroundTalk chat room!
        //  - Peer phone WITHOUT GroundTalk -> opens Wi-Fi direct APK installer (or HTTPS fallback)!
        val srv = nfcApkServer ?: GroundTalkNfcApkServer(applicationContext).also { nfcApkServer = it }
        val (ndefUrl, _) = srv.buildNdefUrl(token, GroundTalkHceService.activePubCommit)
        GroundTalkHceService.activeNdefUrl = ndefUrl
        GroundTalkHceService.onNdefServed = {
            runOnUiThread {
                val servedTok = token
                if (this::webView.isInitialized && !isFinishing && !isDestroyed) {
                    webView.performHapticFeedback(HapticFeedbackConstants.CONFIRM)
                    val qTok = JSONObject.quote(servedTok)
                    webView.evaluateJavascript("window.__gtOnNativeNfcNdefServed && window.__gtOnNativeNfcNdefServed($qTok)", null)
                }
            }
        }
        GroundTalkHceService.onTokenServed = {
            runOnUiThread {
                if (!nfcLockedHandled) {
                    nfcLockedHandled = true
                    val servedTok = token
                    stopAllNfcModes()
                    if (this::webView.isInitialized) {
                        webView.performHapticFeedback(HapticFeedbackConstants.CONFIRM)
                        webView.evaluateJavascript("window.__gtOnNativeNfcServed && window.__gtOnNativeNfcServed('$servedTok')", null)
                    }
                }
            }
        }
        try {
            cardEmulation?.setPreferredService(
                this,
                ComponentName(this, GroundTalkHceService::class.java)
            )
        } catch (_: Throwable) {}
    }

    private fun enterReaderPhase() {
        val adapter = nfcAdapter ?: return
        GroundTalkHceService.activeToken = ""
        GroundTalkHceService.activeNdefUrl = ""
        GroundTalkHceService.onTokenServed = null
        GroundTalkHceService.onNdefServed = null
        try { cardEmulation?.unsetPreferredService(this) } catch (_: Throwable) {}
        currentSubMode = "reader"
        val extras = Bundle().apply {
            putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, 800)
        }
        try {
            adapter.enableReaderMode(
                this,
                this,
                NfcAdapter.FLAG_READER_NFC_A or
                    NfcAdapter.FLAG_READER_NFC_B or
                    NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK or
                    NfcAdapter.FLAG_READER_NO_PLATFORM_SOUNDS,
                extras
            )
        } catch (_: Throwable) {}
    }

    private fun stopAllNfcModes() {
        autoFlipActive = false
        autoFlipToken = ""
        currentSubMode = "idle"
        mainHandler.removeCallbacks(autoFlipRunnable)
        GroundTalkHceService.activeToken = ""
        GroundTalkHceService.activeNdefUrl = ""
        GroundTalkHceService.onTokenServed = null
        GroundTalkHceService.onNdefServed = null
        try { nfcAdapter?.disableReaderMode(this) } catch (_: Throwable) {}
        try { cardEmulation?.unsetPreferredService(this) } catch (_: Throwable) {}
    }

    override fun onTagDiscovered(tag: Tag?) {
        if (currentSubMode != "reader" || nfcLockedHandled || tag == null) return
        val iso = IsoDep.get(tag) ?: return
        try {
            iso.timeout = 1800
            iso.connect()
            val t0 = System.nanoTime()
            var resp = iso.transceive(GroundTalkHceService.SELECT_APDU_WITH_LE)
            if (resp == null || resp.size < 11) {
                resp = iso.transceive(GroundTalkHceService.SELECT_APDU_PREFIX)
            }
            val rttUs = (System.nanoTime() - t0) / 1000.0
            iso.close()
            if (resp != null && resp.size >= 11) {
                val sw1 = resp[resp.size - 2].toInt() and 0xFF
                val sw2 = resp[resp.size - 1].toInt() and 0xFF
                if (sw1 == 0x90 && sw2 == 0x00) {
                    val txt = String(resp, 0, resp.size - 2, Charsets.UTF_8)
                    if (txt.startsWith("GT:") && (txt.length == 9 || txt.length == 18)) {
                        val parts = txt.substring(3).split(':')
                        val tok = parts[0]
                        val pubCommit = if (parts.size >= 2 && parts[1].length == 8 && parts[1].all { it.isLetterOrDigit() }) parts[1].lowercase(Locale.US) else ""
                        if (tok.length != 6 || !tok.all { it.isLetterOrDigit() } || tok == autoFlipToken) return
                        // Physical NFC proximity guard: reject remote Internet NFC relay attacks (>90ms RTT)!
                        val hwRttOk = rttUs > 0.0 && rttUs <= 90_000.0
                        val proxOk = hwRttOk && (!c11Ready || TalkNative.verifyNfcPresence(minOf(rttUs, 7900.0), 0) == 1)
                        if (proxOk) {
                            nfcLockedHandled = true
                            val quotedTok = JSONObject.quote(tok)
                            val quotedCommit = JSONObject.quote(pubCommit)
                            runOnUiThread {
                                stopAllNfcModes()
                                webView.performHapticFeedback(HapticFeedbackConstants.CONFIRM)
                                webView.evaluateJavascript("window.__gtOnNativeNfcCode && window.__gtOnNativeNfcCode($quotedTok, $quotedCommit)", null)
                            }
                        }
                    }
                }
            }
        } catch (_: Throwable) {
            try { iso.close() } catch (_: Throwable) {}
        }
    }

    override fun onResume() {
        super.onResume()
        isActivityForeground = true
        GroundTalkBgService.isUiForeground = true
        stopBgMailboxWatcher()
        bleMesh?.let { m ->
            m.start(foreground = true)
            emitBleStatusToJs()
            emitBleNearbyToJs(m.getNearbyRoomIds())
        }
        lanDirect?.let { l ->
            l.start(foreground = true)
            emitLanStatusToJs()
            emitLanNearbyToJs(l.getNearbyRoomIds())
        }
        if (this::webView.isInitialized) {
            webView.evaluateJavascript("window.__gtOnAppResume && window.__gtOnAppResume()", null)
            flushPendingOfflineLocalBlobs()
        }
        emitPendingUpdateBannerIfNeeded()
        if (resumeInstallAfterSettings) {
            resumeInstallAfterSettings = false
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || packageManager.canRequestPackageInstalls()) {
                val recvApk = pendingReceivedApkFile
                if (recvApk != null && recvApk.exists()) {
                    pendingReceivedApkFile = null
                    launchApkFileInstall(recvApk)
                } else {
                    launchPendingApkInstall()
                }
            }
        }
        checkAutoUpdateAsync(force = false)
    }

    private fun launchApkFileInstall(f: File): Boolean {
        if (!f.exists() || f.length() < 10_000L) return false
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
                resumeInstallAfterSettings = true
                pendingReceivedApkFile = f
                runOnUiThread {
                    val settingsIntent = Intent(
                        android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:$packageName")
                    )
                    startActivity(settingsIntent)
                }
                return true
            }
            val uri = Uri.Builder()
                .scheme("content")
                .authority(GroundTalkShareProvider.AUTHORITY)
                .appendPath(f.name)
                .build()
            runOnUiThread {
                val intent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                startActivity(intent)
            }
            true
        } catch (_: Throwable) {
            false
        }
    }

    private fun launchPendingApkInstall(): Boolean {
        val f = pendingApkUpdateFile ?: return false
        if (!f.exists() || f.length() < 100_000L) return false
        return launchApkFileInstall(f)
    }

    private fun applyPrivacyScreenFlag(enabled: Boolean) {
        if (enabled) {
            window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
    }

    private fun ensureVaultKek(): SecretKey? {
        return try {
            val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            val existing = ks.getKey(HW_VAULT_KEK_ALIAS, null) as? SecretKey
            if (existing != null) return existing
            val kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            val builder = KeyGenParameterSpec.Builder(
                HW_VAULT_KEK_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                try {
                    builder.setIsStrongBoxBacked(true)
                    kg.init(builder.build())
                    return kg.generateKey()
                } catch (_: Throwable) {
                    builder.setIsStrongBoxBacked(false)
                }
            }
            kg.init(builder.build())
            kg.generateKey()
        } catch (_: Throwable) {
            null
        }
    }

    private fun getOrCreateHardwareVaultSecretInternal(): String {
        return try {
            val kek = ensureVaultKek() ?: return ""
            val prefs = getSharedPreferences("gt_hw_vault_v1", MODE_PRIVATE)
            val sealed = prefs.getString("sealed_secret", null)
            val ivB64 = prefs.getString("sealed_iv", null)
            if (!sealed.isNullOrEmpty() && !ivB64.isNullOrEmpty()) {
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, kek, GCMParameterSpec(128, Base64.decode(ivB64, Base64.NO_WRAP)))
                val raw = cipher.doFinal(Base64.decode(sealed, Base64.NO_WRAP))
                return Base64.encodeToString(raw, Base64.NO_WRAP or Base64.URL_SAFE or Base64.NO_PADDING)
            }
            val raw = ByteArray(32).also { rng.nextBytes(it) }
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, kek)
            val ct = cipher.doFinal(raw)
            prefs.edit()
                .putString("sealed_secret", Base64.encodeToString(ct, Base64.NO_WRAP))
                .putString("sealed_iv", Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
                .apply()
            Base64.encodeToString(raw, Base64.NO_WRAP or Base64.URL_SAFE or Base64.NO_PADDING)
        } catch (_: Throwable) {
            ""
        }
    }

    private fun notifyBiometricResult(ok: Boolean) {
        runOnUiThread {
            if (this::webView.isInitialized) {
                webView.evaluateJavascript("window.__gtOnBiometricResult && window.__gtOnBiometricResult($ok)", null)
            }
        }
    }

    private fun launchBiometricUnlock() {
        runOnUiThread {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    val builder = BiometricPrompt.Builder(this)
                        .setTitle("GroundTalk 잠금 해제")
                        .setSubtitle("본인 인증 후 대화를 열람합니다")
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        builder.setAllowedAuthenticators(
                            BiometricManager.Authenticators.BIOMETRIC_STRONG or
                                BiometricManager.Authenticators.BIOMETRIC_WEAK or
                                BiometricManager.Authenticators.DEVICE_CREDENTIAL
                        )
                    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        @Suppress("DEPRECATION")
                        builder.setDeviceCredentialAllowed(true)
                    } else {
                        builder.setNegativeButton("취소", mainExecutor) { _, _ -> notifyBiometricResult(false) }
                    }
                    bioCancelSignal?.cancel()
                    val sig = CancellationSignal()
                    bioCancelSignal = sig
                    builder.build().authenticate(sig, mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
                        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult?) {
                            notifyBiometricResult(true)
                        }
                        override fun onAuthenticationError(errorCode: Int, errString: CharSequence?) {
                            if (errorCode == BiometricPrompt.BIOMETRIC_ERROR_NO_BIOMETRICS ||
                                errorCode == BiometricPrompt.BIOMETRIC_ERROR_HW_NOT_PRESENT ||
                                errorCode == BiometricPrompt.BIOMETRIC_ERROR_HW_UNAVAILABLE
                            ) {
                                launchKeyguardCredentialFallback()
                            } else {
                                notifyBiometricResult(false)
                            }
                        }
                    })
                    return@runOnUiThread
                }
                launchKeyguardCredentialFallback()
            } catch (_: Throwable) {
                launchKeyguardCredentialFallback()
            }
        }
    }

    private fun launchKeyguardCredentialFallback() {
        try {
            val km = getSystemService(KEYGUARD_SERVICE) as? KeyguardManager
            @Suppress("DEPRECATION")
            val intent = km?.createConfirmDeviceCredentialIntent("GroundTalk 잠금 해제", "본인 인증 후 대화를 열람합니다")
            if (intent != null) {
                startActivityForResult(intent, REQ_KEYGUARD_UNLOCK)
            } else {
                notifyBiometricResult(false)
            }
        } catch (_: Throwable) {
            notifyBiometricResult(false)
        }
    }

    override fun onPause() {
        super.onPause()
        isActivityForeground = false
        GroundTalkBgService.isUiForeground = false
        stopAllNfcModes()
        bleMesh?.setForegroundMode(false)
        lanDirect?.setForegroundMode(false)
        if (this::webView.isInitialized) {
            webView.evaluateJavascript("window.__gtOnAppBackground && window.__gtOnAppBackground()", null)
        }
        startBgMailboxWatcher()
    }

    private fun speakTextNativeInternal(text: String, bcp47: String) {
        val clean = text.trim().take(600)
        if (clean.isBlank()) return
        val tag = bcp47.trim().ifBlank { "en-US" }
        val runSpeak: (TextToSpeech) -> Unit = { tts ->
            try {
                val loc = Locale.forLanguageTag(tag)
                val res = tts.setLanguage(loc)
                if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                    tts.language = Locale.US
                }
                tts.setSpeechRate(0.95f)
                tts.speak(clean, TextToSpeech.QUEUE_FLUSH, null, "gt_tts_${System.currentTimeMillis()}")
            } catch (_: Throwable) {}
        }
        val existing = ttsEngine
        if (existing != null && ttsReady) {
            runSpeak(existing)
            return
        }
        pendingTtsSpeak = Pair(clean, tag)
        if (existing == null) {
            try {
                ttsEngine = TextToSpeech(applicationContext) { status ->
                    ttsReady = (status == TextToSpeech.SUCCESS)
                    val p = pendingTtsSpeak
                    pendingTtsSpeak = null
                    val e = ttsEngine
                    if (ttsReady && p != null && e != null) {
                        runOnUiThread { runSpeak(e) }
                    }
                }
            } catch (_: Throwable) {}
        }
    }

    override fun onDestroy() {
        nfcApkServer?.stop()
        nfcApkServer = null
        applyVoiceAudioModeInternal("off")
        stopVoiceTrackInternal()
        // Detach UI callbacks ONLY — keep GroundTalkBgService + BLE/LAN auto-discovery mesh alive 24/7!
        GroundTalkBgService.isUiForeground = false
        GroundTalkBgService.uiBleNearbyListener = null
        GroundTalkBgService.uiLanNearbyListener = null
        GroundTalkBgService.uiBleStatusListener = null
        GroundTalkBgService.uiBlobListener = null
        GroundTalkBgService.uiLocalTxAckListener = null
        if (GroundTalkBgService.hasPersistedRooms(applicationContext)) {
            GroundTalkBgService.startWatching(applicationContext)
        }
        try { ptyShell?.stop() } catch (_: Throwable) {}
        ptyShell = null
        try { ttsEngine?.stop(); ttsEngine?.shutdown() } catch (_: Throwable) {}
        ttsEngine = null
        ttsReady = false
        super.onDestroy()
    }

    private fun decodeMuLawToPcm16(ulaw: ByteArray): ShortArray {
        val out = ShortArray(ulaw.size)
        for (i in ulaw.indices) {
            val u = (ulaw[i].toInt().inv()) and 0xFF
            val sign = u and 0x80
            val exp = (u shr 4) and 0x07
            val mantissa = u and 0x0F
            var sample = (((mantissa shl 3) + 0x84) shl exp) - 0x84
            if (sign != 0) sample = -sample
            out[i] = sample.coerceIn(-32768, 32767).toShort()
        }
        return out
    }

    private fun getOrCreateVoiceSlot(senderId: String): PeerVoiceSlot {
        val key = senderId.ifBlank { "default" }
        val existing = voiceSlots[key]
        if (existing != null && existing.alive) return existing
        if (voiceSlots.size >= 4 && !voiceSlots.containsKey(key)) {
            val victim = voiceSlots.keys.firstOrNull()
            if (victim != null) releaseVoiceSlot(victim)
        }
        val slot = PeerVoiceSlot(key)
        slot.alive = true
        slot.thread = Thread({
            TalkNative.pinSafe(TalkNative.ROLE_AUDIO_RT)
            while (slot.alive) {
                try {
                    val item = slot.queue.take()
                    if (!slot.alive) break
                    val (ulaw, sr) = item
                    val pcm = decodeMuLawToPcm16(ulaw)
                    synchronized(slot.lock) {
                        var tr = slot.track
                        if (tr == null || slot.trackSr != sr || tr.state != AudioTrack.STATE_INITIALIZED) {
                            try { tr?.stop(); tr?.release() } catch (_: Throwable) {}
                            val attrs = AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                .build()
                            val fmt = AudioFormat.Builder()
                                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                                .setSampleRate(sr)
                                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                                .build()
                            val minBuf = AudioTrack.getMinBufferSize(
                                sr,
                                AudioFormat.CHANNEL_OUT_MONO,
                                AudioFormat.ENCODING_PCM_16BIT
                            ).coerceAtLeast(2400)
                            val b = AudioTrack.Builder()
                                .setAudioAttributes(attrs)
                                .setAudioFormat(fmt)
                                .setTransferMode(AudioTrack.MODE_STREAM)
                                .setBufferSizeInBytes(minBuf * 2)
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                                b.setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
                            }
                            tr = b.build()
                            tr.play()
                            slot.track = tr
                            slot.trackSr = sr
                        }
                        if (tr.playState != AudioTrack.PLAYSTATE_PLAYING) {
                            try { tr.play() } catch (_: Throwable) {}
                        }
                        tr.write(pcm, 0, pcm.size)
                    }
                } catch (_: InterruptedException) {
                    break
                } catch (_: Throwable) {}
            }
        }, "gt-voice-$key").apply {
            isDaemon = true
            start()
        }
        voiceSlots[key] = slot
        return slot
    }

    private fun releaseVoiceSlot(key: String) {
        val slot = voiceSlots.remove(key) ?: return
        slot.alive = false
        slot.queue.clear()
        try { slot.thread?.interrupt() } catch (_: Throwable) {}
        synchronized(slot.lock) {
            try { slot.track?.stop() } catch (_: Throwable) {}
            try { slot.track?.release() } catch (_: Throwable) {}
            slot.track = null
            slot.trackSr = 0
        }
    }

    private fun stopVoiceTrackInternal() {
        for (k in voiceSlots.keys.toList()) {
            releaseVoiceSlot(k)
        }
    }

    private fun setProximityScreenOffInternal(enable: Boolean) {
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
            if (enable) {
                if (pm.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)) {
                    if (proximityWakeLock == null) {
                        proximityWakeLock = pm.newWakeLock(
                            PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK,
                            "GroundTalk:ProximityCall"
                        )
                    }
                    if (proximityWakeLock?.isHeld != true) {
                        proximityWakeLock?.acquire(4 * 60 * 60 * 1000L)
                    }
                }
            } else {
                val wl = proximityWakeLock
                if (wl != null && wl.isHeld) {
                    wl.release(PowerManager.RELEASE_FLAG_WAIT_FOR_NO_PROXIMITY)
                }
            }
        } catch (_: Throwable) {}
    }

    private fun applyVoiceAudioModeInternal(rawMode: String) {
        val mode = when (rawMode) {
            "earpiece" -> "earpiece"
            "speaker" -> "speaker"
            else -> "off"
        }
        voiceAudioMode = mode
        try {
            val am = getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
            if (mode == "off") {
                setProximityScreenOffInternal(false)
                stopVoiceTrackInternal()
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    try { am.clearCommunicationDevice() } catch (_: Throwable) {}
                } else {
                    @Suppress("DEPRECATION")
                    am.isSpeakerphoneOn = false
                }
                am.mode = AudioManager.MODE_NORMAL
                volumeControlStream = AudioManager.USE_DEFAULT_STREAM_TYPE
                return
            }

            am.mode = AudioManager.MODE_IN_COMMUNICATION
            volumeControlStream = AudioManager.STREAM_VOICE_CALL
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val devs = am.availableCommunicationDevices
                val target = if (mode == "speaker") {
                    devs.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
                } else {
                    devs.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
                        ?: devs.firstOrNull { it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET || it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO }
                }
                if (target != null) {
                    am.setCommunicationDevice(target)
                }
            } else {
                @Suppress("DEPRECATION")
                am.isSpeakerphoneOn = (mode == "speaker")
            }
            // Hold phone to ear -> screen automatically turns off like a real phone call!
            setProximityScreenOffInternal(mode == "earpiece")
        } catch (_: Throwable) {}
    }

    private fun handleBackPress() {
        if (!this::webView.isInitialized) {
            moveTaskToBack(true)
            return
        }
        webView.evaluateJavascript("(window.__gtHandleBack ? window.__gtHandleBack() : 'exit')") { raw ->
            val result = raw?.trim()?.trim('"') ?: "exit"
            if (result == "exit") {
                moveTaskToBack(true)
            }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        handleBackPress()
    }

    inner class GroundTalkBridge {
        @JavascriptInterface
        fun getRelayUrl(): String = bgRelayUrl.ifBlank { DEFAULT_RELAY_URL }

        @JavascriptInterface
        fun getHardwareStatus(): String {
            val hasNfc = nfcAdapter != null
            val nfcOn = try { nfcAdapter?.isEnabled == true } catch (_: Throwable) { false }
            return "{\"strongBox\":$strongBoxBacked,\"c11Ready\":$c11Ready,\"nfc\":$hasNfc,\"nfcEnabled\":$nfcOn}"
        }

        @JavascriptInterface
        fun startHardwareNfcAuto(token: String?) {
            val clean = (token ?: "").filter { it.isLetterOrDigit() }.take(6)
            runOnUiThread {
                val adapter = nfcAdapter
                if (adapter == null) {
                    pushJsNfcStatus("NFC 미지원 기기")
                    return@runOnUiThread
                }
                if (!adapter.isEnabled) {
                    pushJsNfcStatus("휴대폰 상단에서 NFC(기본 모드)를 켜주세요")
                    return@runOnUiThread
                }
                stopAllNfcModes()
                nfcLockedHandled = false
                autoFlipToken = clean
                autoFlipActive = true
                if (rng.nextBoolean() && clean.length == 6) {
                    enterHostPhase(clean)
                    mainHandler.postDelayed(autoFlipRunnable, 480L + rng.nextInt(600))
                } else {
                    enterReaderPhase()
                    mainHandler.postDelayed(autoFlipRunnable, 460L + rng.nextInt(560))
                }
                pushJsNfcStatus("폰 뒷면을 맞대면 바로 대화방이 열립니다")
            }
        }

        @JavascriptInterface
        fun startHardwareNfcHost(token: String?) {
            val clean = (token ?: "").filter { it.isLetterOrDigit() }.take(6)
            runOnUiThread {
                val adapter = nfcAdapter
                if (adapter == null || !adapter.isEnabled) {
                    pushJsNfcStatus("휴대폰 상단에서 NFC(기본 모드)를 켜주세요")
                    return@runOnUiThread
                }
                stopAllNfcModes()
                nfcLockedHandled = false
                autoFlipActive = false
                autoFlipToken = clean
                enterHostPhase(clean)
            }
        }

        @JavascriptInterface
        fun setNfcPubCommit(hex8: String?) {
            val clean = (hex8 ?: "").filter { it.isLetterOrDigit() }.lowercase(Locale.US)
            GroundTalkHceService.activePubCommit = if (clean.length == 8) clean else ""
        }

        @JavascriptInterface
        fun startNfcApkBeam(token: String?): String {
            val clean = (token ?: "").filter { it.isLetterOrDigit() }.take(6)
            val adapter = nfcAdapter
            if (adapter == null || !adapter.isEnabled) {
                return JSONObject().put("ok", false).put("error", "nfc_disabled").toString()
            }
            val srv = nfcApkServer ?: GroundTalkNfcApkServer(applicationContext).also { nfcApkServer = it }
            val (ndefUrl, mode) = srv.buildNdefUrl(clean, GroundTalkHceService.activePubCommit)
            runOnUiThread {
                stopAllNfcModes()
                nfcLockedHandled = false
                autoFlipActive = false
                autoFlipToken = clean
                enterHostPhase(clean)
            }
            return JSONObject()
                .put("ok", true)
                .put("mode", mode)
                .put("url", ndefUrl)
                .toString()
        }

        @JavascriptInterface
        fun stopHardwareNfc() {
            GroundTalkHceService.activePubCommit = ""
            runOnUiThread { stopAllNfcModes() }
        }

        @JavascriptInterface
        fun saveFileBase64(filename: String?, mime: String?, b64: String?): Boolean {
            val safeName = File((filename ?: "groundtalk_file").replace(Regex("[^A-Za-z0-9._가-힣 -]"), "_"))
                .name.replace("..", "_").take(80).ifBlank { "groundtalk_file" }
            val safeMime = (mime ?: "application/octet-stream").take(64)
            val rawB64 = b64 ?: return false
            return try {
                val bytes = Base64.decode(rawB64, Base64.DEFAULT)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val values = ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                        put(MediaStore.Downloads.MIME_TYPE, safeMime)
                        put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                    }
                    val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return false
                    contentResolver.openOutputStream(uri)?.use { it.write(bytes) } ?: return false
                    true
                } else {
                    @Suppress("DEPRECATION")
                    val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                    dir.mkdirs()
                    FileOutputStream(File(dir, safeName)).use { it.write(bytes) }
                    true
                }
            } catch (_: Throwable) {
                false
            }
        }

        @JavascriptInterface
        fun shareFileBase64(filename: String?, mime: String?, b64: String?): Boolean {
            val safeName = File((filename ?: "groundtalk_file.jpg").replace(Regex("[^A-Za-z0-9._가-힣 -]"), "_"))
                .name.replace("..", "_").take(80).ifBlank { "groundtalk_file.jpg" }
            val safeMime = (mime ?: "application/octet-stream").take(64)
            val rawB64 = b64 ?: return false
            return try {
                val bytes = Base64.decode(rawB64, Base64.DEFAULT)
                val shareDir = File(cacheDir, "share").apply { mkdirs() }
                // Keep share cache clean (max 8 recent ephemeral files)
                shareDir.listFiles()?.sortedBy { it.lastModified() }?.dropLast(7)?.forEach { it.delete() }
                val outFile = File(shareDir, safeName)
                FileOutputStream(outFile).use { it.write(bytes) }
                val uri = Uri.Builder()
                    .scheme("content")
                    .authority(GroundTalkShareProvider.AUTHORITY)
                    .appendPath(safeName)
                    .build()
                runOnUiThread {
                    val sendIntent = Intent(Intent.ACTION_SEND).apply {
                        type = safeMime
                        putExtra(Intent.EXTRA_STREAM, uri)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    startActivity(Intent.createChooser(sendIntent, "내보내기"))
                }
                true
            } catch (_: Throwable) {
                false
            }
        }

        @JavascriptInterface
        fun installApkBase64(filename: String?, b64: String?): Boolean {
            // SEC-C6: Never install arbitrary untrusted .apk files received in chat!
            return false
        }

        @Suppress("unused")
        private fun legacyInstallApkBase64Disabled(filename: String?, b64: String?): Boolean {
            val base = (filename ?: "ground_app.apk").replace(Regex("[^A-Za-z0-9._가-힣 -]"), "_").take(80)
            val safeName = if (base.lowercase().endsWith(".apk")) base else "$base.apk"
            val rawB64 = b64 ?: return false
            return try {
                val bytes = Base64.decode(rawB64, Base64.DEFAULT)
                if (bytes.size < 10_000) return false
                val shareDir = File(cacheDir, "share").apply { mkdirs() }
                val outFile = File(shareDir, safeName)
                FileOutputStream(outFile).use { it.write(bytes) }
                launchApkFileInstall(outFile)
            } catch (_: Throwable) {
                false
            }
        }

        @JavascriptInterface
        fun getAppVersionCode(): Int = getInstalledVersionCode()

        @JavascriptInterface
        fun getPendingUpdateVersion(): String {
            val f = pendingApkUpdateFile
            return if (pendingApkVersionCode > getInstalledVersionCode() && f != null && f.exists() && f.length() > 100_000L) {
                pendingApkVersionName
            } else ""
        }

        @JavascriptInterface
        fun installDownloadedUpdate(): Boolean {
            val ok = launchPendingApkInstall()
            if (!ok) checkAutoUpdateAsync(force = true)
            return ok
        }

        @JavascriptInterface
        fun reloadApp() {
            runOnUiThread {
                if (this@MainActivity::webView.isInitialized) {
                    webView.loadUrl("https://$ASSET_HOST/")
                }
            }
        }

        @JavascriptInterface
        fun vibrateTap() {
            runOnUiThread {
                if (this@MainActivity::webView.isInitialized) {
                    webView.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
                }
            }
        }

        @JavascriptInterface
        fun vibrateMessage() {
            vibrateSmsPattern(doublePulse = false)
        }

        @JavascriptInterface
        fun notifyIncomingMessage(roomId: String?, title: String?, body: String?) {
            showIncomingMessageNotification(roomId ?: "", title ?: "GroundTalk", body ?: "새 메시지가 도착했습니다")
        }

        @JavascriptInterface
        fun clearRoomNotification(roomId: String?) {
            clearRoomNotificationInternal(roomId ?: "")
        }

        @JavascriptInterface
        fun syncMailboxWatch(relayUrl: String?, idsCsv: String?, seenCsv: String?, roomMetaJson: String?) {
            val cleanRelay = (relayUrl ?: "").trim().trimEnd('/')
            if (cleanRelay.startsWith("http")) {
                bgRelayUrl = cleanRelay
            }
            bgMailboxIdsCsv = (idsCsv ?: "").trim()
            synchronized(bgSeenLock) {
                if (!seenCsv.isNullOrBlank()) {
                    for (raw in seenCsv.split(',')) {
                        val s = raw.trim()
                        if (s.isNotEmpty() && !bgSeenBlobIds.contains(s)) {
                            bgSeenBlobIds.addLast(s)
                            while (bgSeenBlobIds.size > 128) bgSeenBlobIds.removeFirst()
                        }
                    }
                }
            }
            if (!roomMetaJson.isNullOrBlank()) {
                try {
                    val obj = JSONObject(roomMetaJson)
                    val nextMap = HashMap<String, Pair<String, String>>()
                    val keys = obj.keys()
                    while (keys.hasNext()) {
                        val mb = keys.next()
                        val entry = obj.optJSONObject(mb) ?: continue
                        val rid = entry.optString("id", "")
                        val rname = entry.optString("name", "GroundTalk")
                        if (mb.isNotEmpty()) nextMap[mb] = Pair(rid, rname)
                    }
                    bgRoomMeta.clear()
                    bgRoomMeta.putAll(nextMap)
                    GroundTalkBgService.persistRoomsAndSyncMesh(
                        applicationContext, bgRelayUrl, bgMailboxIdsCsv, nextMap
                    )
                } catch (_: Throwable) {}
            }
            syncBgServiceState()
        }

        @JavascriptInterface
        fun syncMailboxCursors(sinceCsv: String?) {
            if (sinceCsv.isNullOrBlank()) return
            for (pair in sinceCsv.split(',')) {
                val idx = pair.indexOf(':')
                if (idx > 0) {
                    val mb = pair.substring(0, idx).trim()
                    val seq = pair.substring(idx + 1).trim().toLongOrNull() ?: 0L
                    if (mb.isNotEmpty() && seq > 0L) {
                        val cur = bgMailboxCursors[mb] ?: 0L
                        if (seq > cur) bgMailboxCursors[mb] = seq
                    }
                }
            }
            syncBgServiceState()
        }

        @JavascriptInterface
        fun getLanStatus(): String = lanDirect?.getStatusJson() ?: "{\"active\":false,\"port\":0,\"nearbyCount\":0}"

        @JavascriptInterface
        fun getNearbyLanRooms(): String {
            val arr = JSONArray()
            lanDirect?.getNearbyRoomIds()?.forEach { arr.put(it) }
            return arr.toString()
        }

        @JavascriptInterface
        fun sendLanBlob(mailboxId: String?, blob: String?): Boolean {
            if (mailboxId.isNullOrBlank() || blob.isNullOrBlank()) return false
            return lanDirect?.sendBlobAsync(mailboxId, blob, "") == true
        }

        @JavascriptInterface
        fun sendLanBlobWithAck(mailboxId: String?, blob: String?, txId: String?): Boolean {
            if (mailboxId.isNullOrBlank() || blob.isNullOrBlank()) return false
            return lanDirect?.sendBlobAsync(mailboxId, blob, txId ?: "") == true
        }

        @JavascriptInterface
        fun getBleStatus(): String = bleMesh?.getStatusJson() ?: "{\"supported\":false,\"enabled\":false,\"permitted\":false,\"active\":false}"

        @JavascriptInterface
        fun requestBlePermission() {
            runOnUiThread {
                val m = bleMesh ?: return@runOnUiThread
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && m.isSupported() && !m.hasPermissions()) {
                    try {
                        requestPermissions(m.requiredPermissions(), REQ_BLE)
                    } catch (_: Throwable) {}
                } else {
                    m.start(foreground = isActivityForeground)
                    emitBleStatusToJs()
                }
            }
        }

        @JavascriptInterface
        fun sendBleBlob(mailboxId: String?, blob: String?): Boolean {
            if (mailboxId.isNullOrBlank() || blob.isNullOrBlank()) return false
            return bleMesh?.sendBlob(mailboxId, blob, "") == true
        }

        @JavascriptInterface
        fun sendBleBlobWithAck(mailboxId: String?, blob: String?, txId: String?): Boolean {
            if (mailboxId.isNullOrBlank() || blob.isNullOrBlank()) return false
            return bleMesh?.sendBlob(mailboxId, blob, txId ?: "") == true
        }

        @JavascriptInterface
        fun getNearbyBleRooms(): String {
            val arr = JSONArray()
            bleMesh?.getNearbyRoomIds()?.forEach { arr.put(it) }
            return arr.toString()
        }

        @JavascriptInterface
        fun getHardwareVaultSecret(): String = getOrCreateHardwareVaultSecretInternal()

        @JavascriptInterface
        fun getPrivacyScreen(): Boolean = privacyScreenEnabled

        @JavascriptInterface
        fun setPrivacyScreen(enabled: Boolean) {
            privacyScreenEnabled = enabled
            getSharedPreferences("gt_sec_v1", MODE_PRIVATE).edit().putBoolean("privacy_screen", enabled).apply()
            runOnUiThread { applyPrivacyScreenFlag(enabled) }
        }

        @JavascriptInterface
        fun canUseBiometric(): Boolean {
            return try {
                val km = getSystemService(KEYGUARD_SERVICE) as? KeyguardManager
                km?.isDeviceSecure == true
            } catch (_: Throwable) {
                false
            }
        }

        @JavascriptInterface
        fun openSecuritySettings() {
            runOnUiThread {
                try {
                    val intent = Intent(android.provider.Settings.ACTION_SECURITY_SETTINGS).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(intent)
                } catch (_: Throwable) {}
            }
        }

        @JavascriptInterface
        fun setVoiceAudioMode(mode: String?) {
            val clean = (mode ?: "off").trim()
            runOnUiThread { applyVoiceAudioModeInternal(clean) }
        }

        @JavascriptInterface
        fun playRawVoiceMuLaw(b64u: String?, sampleRate: Int): Boolean {
            return playPeerRawVoiceMuLaw("default", b64u, sampleRate)
        }

        @JavascriptInterface
        fun playPeerRawVoiceMuLaw(senderId: String?, b64u: String?, sampleRate: Int): Boolean {
            if (b64u.isNullOrBlank()) return false
            return try {
                val bytes = Base64.decode(b64u, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
                if (bytes.isEmpty()) return false
                val sr = sampleRate.coerceIn(8000, 24000)
                val slot = getOrCreateVoiceSlot(senderId ?: "default")
                while (slot.queue.size >= 6) {
                    slot.queue.poll()
                }
                slot.queue.offer(Pair(bytes, sr))
                true
            } catch (_: Throwable) {
                false
            }
        }

        @JavascriptInterface
        fun copyToClipboard(text: String?): Boolean {
            val payload = text ?: ""
            if (payload.isEmpty()) return false
            return try {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return false
                cm.setPrimaryClip(ClipData.newPlainText("GroundTalk", payload))
                true
            } catch (_: Throwable) {
                false
            }
        }

        @JavascriptInterface
        fun pasteFromClipboard(): String {
            return try {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return ""
                val clip = cm.primaryClip ?: return ""
                if (clip.itemCount <= 0) return ""
                clip.getItemAt(0).coerceToText(applicationContext)?.toString() ?: ""
            } catch (_: Throwable) {
                ""
            }
        }

        @JavascriptInterface
        fun speakText(text: String?, bcp47: String?): Boolean {
            if (text.isNullOrBlank()) return false
            runOnUiThread { speakTextNativeInternal(text, bcp47 ?: "en-US") }
            return true
        }

        @JavascriptInterface
        fun openFastPhotoPicker(roomId: String?): Boolean {
            val rid = (roomId ?: "").trim()
            if (rid.isBlank()) return false
            pendingFastPhotoRoomId = rid
            runOnUiThread {
                try {
                    startActivityForResult(buildFastPhotoPickerIntent(), REQ_FAST_PHOTO)
                } catch (_: Throwable) {
                    try {
                        val fallback = Intent(Intent.ACTION_PICK, MediaStore.Images.Media.EXTERNAL_CONTENT_URI).apply {
                            type = "image/*"
                        }
                        startActivityForResult(fallback, REQ_FAST_PHOTO)
                    } catch (_: Throwable) {
                        pendingFastPhotoRoomId = ""
                    }
                }
            }
            return true
        }

        @JavascriptInterface
        fun requestBiometricUnlock() {
            launchBiometricUnlock()
        }

        @JavascriptInterface
        fun ptyStart(rows: Int, cols: Int): Boolean {
            return ptyShell?.startIfNeeded(rows.coerceIn(8, 120), cols.coerceIn(24, 240)) == true
        }

        @JavascriptInterface
        fun ptyWrite(text: String?, newline: Boolean): Boolean {
            if (text == null) return false
            return ptyShell?.writeInput(text, newline) == true
        }

        @JavascriptInterface
        fun ptyExecCaptureAsync(reqId: String?, cmd: String?): Boolean {
            val rid = (reqId ?: "").trim()
            val c = (cmd ?: "").trim()
            if (rid.isEmpty() || c.isEmpty()) return false
            val shell = ptyShell ?: return false
            return shell.execAndCaptureAsync(c) { rawOut ->
                val qId = JSONObject.quote(rid)
                val qOut = JSONObject.quote(rawOut)
                runOnUiThread {
                    if (this@MainActivity::webView.isInitialized && !isFinishing && !isDestroyed) {
                        webView.evaluateJavascript("window.__gtOnPtyCmdResult && window.__gtOnPtyCmdResult($qId, $qOut)", null)
                    }
                }
            }
        }

        @JavascriptInterface
        fun ptyCtrlC(): Boolean = ptyShell?.sendCtrlC() == true

        @JavascriptInterface
        fun ptyResize(rows: Int, cols: Int) {
            ptyShell?.resize(rows, cols)
        }

        @JavascriptInterface
        fun ptySnapshot(): String = ptyShell?.getSnapshot() ?: ""

        @JavascriptInterface
        fun ptyClear() {
            ptyShell?.clearBuffer()
        }

        @JavascriptInterface
        fun ptyRuntimeInfo(): String = ptyShell?.getRuntimeInfoJson() ?: "{\"standalone\":false}"

        @JavascriptInterface
        fun notesSyncWrite(content: String?): Boolean {
            return ptyShell?.writeNotepadFile(content ?: "") == true
        }

        @JavascriptInterface
        fun notesSyncRead(): String = ptyShell?.readNotepadFile() ?: ""

        @JavascriptInterface
        fun openExternalUrl(urlStr: String?): Boolean {
            val clean = (urlStr ?: "").trim()
            if (!clean.startsWith("https://") && !clean.startsWith("http://")) return false
            return try {
                val uri = Uri.parse(clean)
                val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(intent)
                true
            } catch (_: Throwable) {
                false
            }
        }

        @JavascriptInterface
        fun openGroundBoxVault(title: String?, body: String?, kind: String?): Boolean {
            val cleanBody = (body ?: "").trim()
            val cleanTitle = (title ?: "").trim().ifEmpty { "GroundTalk 메모" }
            val cleanKind = if (kind == "command") "command" else "memo"
            return try {
                val explicit = Intent("ai.groundstudio.box.ACTION_VAULT").apply {
                    setPackage("ai.groundstudio.box")
                    putExtra("gb_title", cleanTitle)
                    putExtra("gb_body", cleanBody)
                    putExtra("gb_kind", cleanKind)
                    putExtra("gb_source", "GroundTalk")
                    putExtra("gb_return_result", true)
                }
                @Suppress("DEPRECATION")
                startActivityForResult(explicit, REQ_GROUNDBOX_VAULT)
                true
            } catch (_: Throwable) {
                false
            }
        }

        @JavascriptInterface
        fun archiveToGroundBox(title: String?, body: String?, kind: String?): Boolean {
            val cleanBody = (body ?: "").trim()
            if (cleanBody.isEmpty()) return false
            val cleanTitle = (title ?: "").trim().ifEmpty { "GroundTalk 메모" }
            val cleanKind = if (kind == "command") "command" else "memo"
            return try {
                val explicit = Intent("ai.groundstudio.box.ACTION_ARCHIVE").apply {
                    setPackage("ai.groundstudio.box")
                    putExtra("gb_title", cleanTitle)
                    putExtra("gb_body", cleanBody)
                    putExtra("gb_kind", cleanKind)
                    putExtra("gb_source", "GroundTalk")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(explicit)
                true
            } catch (_: Throwable) {
                try {
                    val share = Intent(Intent.ACTION_SEND).apply {
                        type = "text/plain"
                        putExtra(Intent.EXTRA_SUBJECT, cleanTitle)
                        putExtra(Intent.EXTRA_TEXT, cleanBody)
                    }
                    startActivity(Intent.createChooser(share, "GroundBox로 보내기").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    true
                } catch (_: Throwable) {
                    false
                }
            }
        }

        @JavascriptInterface
        fun commandsSyncWrite(content: String?): Boolean {
            return ptyShell?.writeCommandsFile(content ?: "") == true
        }

        @JavascriptInterface
        fun commandsSyncRead(): String = ptyShell?.readCommandsFile() ?: ""

        @JavascriptInterface
        fun notesAppendMemoLog(sender: String?, text: String?): Boolean {
            return ptyShell?.appendMemoLog(sender ?: "me", text ?: "") == true
        }

        @JavascriptInterface
        fun agyBridgeProbe(): Boolean = ptyShell?.probeLocalAgyBridge() == true

        @JavascriptInterface
        fun agyBridgeSnapshot(): String = ptyShell?.fetchLocalAgySnapshot() ?: "{\"ok\":false}"

        @JavascriptInterface
        fun agyBridgeSend(text: String?, newline: Boolean): Boolean {
            if (text == null) return false
            return ptyShell?.sendLocalAgyInput(text, newline) == true
        }

        @JavascriptInterface
        fun agyBridgeCtrlC(): Boolean {
            val a = ptyShell?.stopIndependentAgyTurn() == true
            val b = ptyShell?.sendLocalAgyCtrlC() == true
            return a || b
        }

        @JavascriptInterface
        fun agyBridgeLive(): String = ptyShell?.fetchLocalAgyLive() ?: "{\"ok\":false}"

        @JavascriptInterface
        fun agyRunAutoAsync(reqId: String?, text: String?, isLaunchCmd: Boolean): Boolean {
            val rid = (reqId ?: "").trim()
            val payload = (text ?: "").trim()
            if (rid.isEmpty() || payload.isEmpty()) return false
            val shell = ptyShell ?: return false
            return shell.runAgyAutoAsync(
                payload,
                isLaunchCmd,
                onStep = { stepJson ->
                    val qId = JSONObject.quote(rid)
                    val qStep = JSONObject.quote(stepJson)
                    runOnUiThread {
                        if (this@MainActivity::webView.isInitialized && !isFinishing && !isDestroyed) {
                            webView.evaluateJavascript("window.__gtOnAgyStep && window.__gtOnAgyStep($qId, $qStep)", null)
                        }
                    }
                },
                onDone = { resJson ->
                    val qId = JSONObject.quote(rid)
                    val qRes = JSONObject.quote(resJson)
                    runOnUiThread {
                        if (this@MainActivity::webView.isInitialized && !isFinishing && !isDestroyed) {
                            webView.evaluateJavascript("window.__gtOnAgyResult && window.__gtOnAgyResult($qId, $qRes)", null)
                        }
                    }
                }
            )
        }

        @JavascriptInterface
        fun agyListSessionsAsync(reqId: String?): Boolean {
            val rid = (reqId ?: "").trim()
            if (rid.isEmpty()) return false
            val shell = ptyShell ?: return false
            return shell.listAgyConversationsAsync { resJson ->
                val qId = JSONObject.quote(rid)
                val qRes = JSONObject.quote(resJson)
                runOnUiThread {
                    if (this@MainActivity::webView.isInitialized && !isFinishing && !isDestroyed) {
                        webView.evaluateJavascript("window.__gtOnAgyResult && window.__gtOnAgyResult($qId, $qRes)", null)
                    }
                }
            }
        }

        @JavascriptInterface
        fun agyRunIndependentAsync(reqId: String?, text: String?, isLaunchCmd: Boolean, freshSession: Boolean, resumeId: String?): Boolean {
            val rid = (reqId ?: "").trim()
            val payload = (text ?: "").trim()
            if (rid.isEmpty() || payload.isEmpty()) return false
            val shell = ptyShell ?: return false
            return shell.runAgyIndependentAsync(
                payload,
                isLaunchCmd,
                freshSession,
                resumeId ?: "",
                onStep = { stepJson ->
                    val qId = JSONObject.quote(rid)
                    val qStep = JSONObject.quote(stepJson)
                    runOnUiThread {
                        if (this@MainActivity::webView.isInitialized && !isFinishing && !isDestroyed) {
                            webView.evaluateJavascript("window.__gtOnAgyStep && window.__gtOnAgyStep($qId, $qStep)", null)
                        }
                    }
                },
                onDone = { resJson ->
                    val qId = JSONObject.quote(rid)
                    val qRes = JSONObject.quote(resJson)
                    runOnUiThread {
                        if (this@MainActivity::webView.isInitialized && !isFinishing && !isDestroyed) {
                            webView.evaluateJavascript("window.__gtOnAgyResult && window.__gtOnAgyResult($qId, $qRes)", null)
                        }
                    }
                }
            )
        }

        @JavascriptInterface
        fun aiCallHttpsAsync(reqId: String?, urlStr: String?, headersJson: String?, bodyJson: String?): Boolean {
            val rid = (reqId ?: "").trim()
            val url = (urlStr ?: "").trim()
            if (rid.isEmpty() || url.isEmpty()) return false
            val shell = ptyShell ?: return false
            Thread({
                TalkNative.pinSafe(TalkNative.ROLE_IO_NET)
                val resJson = shell.callOfficialAiApi(url, headersJson ?: "{}", bodyJson ?: "{}")
                val qId = JSONObject.quote(rid)
                val qRes = JSONObject.quote(resJson)
                runOnUiThread {
                    if (this@MainActivity::webView.isInitialized && !isFinishing && !isDestroyed) {
                        webView.evaluateJavascript("window.__gtOnAiApiResult && window.__gtOnAiApiResult($qId, $qRes)", null)
                    }
                }
            }, "gt-ai-https").apply {
                isDaemon = true
                start()
            }
            return true
        }
    }
}
