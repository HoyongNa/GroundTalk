package ai.groundstudio.talk

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ComponentName
import android.graphics.Color
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.nfc.cardemulation.CardEmulation
import android.nfc.tech.IsoDep
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.ByteArrayInputStream
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.SecureRandom
import java.security.spec.ECGenParameterSpec

/**
 * GroundTalk v1.2.0 Universal Android Shell (minSdk 24+)
 * - Randomized Asymmetric Duty-Cycle NFC Auto-Flip (HCE Card <-> IsoDep Reader):
 *   Just open [+ 대면 연결] on BOTH phones and touch backs!
 *   No "Send vs Receive" buttons needed — independent random 450..1150ms windows break
 *   symmetry in <1s so one phone acts as HCE Card while the other reads automatically!
 * - Also supports Pure Host mode (when inviting someone into an existing multi-person room).
 * - StrongBox/TEE AndroidKeyStore + 0-GC C11 JNI core + Offline Secure-Context WebCrypto.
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

    private val autoFlipRunnable = object : Runnable {
        override fun run() {
            if (!autoFlipActive || nfcLockedHandled) return
            if (currentSubMode == "host") {
                enterReaderPhase()
                val readerMs = 480L + rng.nextInt(620) // 480..1100ms random window
                mainHandler.postDelayed(this, readerMs)
            } else {
                enterHostPhase(autoFlipToken)
                val hostMs = 520L + rng.nextInt(680)   // 520..1200ms random window
                mainHandler.postDelayed(this, hostMs)
            }
        }
    }

    companion object {
        private const val ASSET_HOST = "appassets.androidplatform.net"
        private const val HW_KEY_ALIAS = "groundtalk_hw_identity_v1"
        private const val DEFAULT_RELAY_URL = "https://profits-edition-granted-patches.trycloudflare.com"
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.statusBarColor = Color.WHITE
        window.navigationBarColor = Color.WHITE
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

        webView = WebView(this).apply {
            setBackgroundColor(Color.WHITE)
            overScrollMode = View.OVER_SCROLL_NEVER
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.cacheMode = WebSettings.LOAD_NO_CACHE
            settings.setSupportZoom(false)
            settings.builtInZoomControls = false
            settings.displayZoomControls = false
            settings.textZoom = 100
            webChromeClient = WebChromeClient()
            addJavascriptInterface(GroundTalkBridge(), "GroundTalkNative")
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                    val uri = request.url ?: return null
                    if (uri.host == ASSET_HOST) {
                        return serveEmbeddedAsset(uri.path ?: "/")
                    }
                    return super.shouldInterceptRequest(view, request)
                }
            }
        }

        setContentView(webView)
        webView.loadUrl("https://$ASSET_HOST/")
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
        val clean = when {
            rawPath == "/" || rawPath == "/pc" || rawPath == "/home" -> "index.html"
            else -> rawPath.trimStart('/')
        }
        val mime = when {
            clean.endsWith(".html") -> "text/html"
            clean.endsWith(".js") -> "application/javascript"
            clean.endsWith(".css") -> "text/css"
            clean.endsWith(".svg") -> "image/svg+xml"
            clean.endsWith(".json") -> "application/json"
            clean.endsWith(".webmanifest") -> "application/manifest+json"
            clean.endsWith(".png") -> "image/png"
            else -> "application/octet-stream"
        }
        return try {
            val stream = assets.open(clean)
            WebResourceResponse(mime, "utf-8", 200, "OK", mapOf("Access-Control-Allow-Origin" to "*"), stream)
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
        GroundTalkHceService.onTokenServed = {
            runOnUiThread {
                if (!nfcLockedHandled) {
                    nfcLockedHandled = true
                    stopAllNfcModes()
                    if (this::webView.isInitialized) {
                        webView.performHapticFeedback(HapticFeedbackConstants.CONFIRM)
                    }
                    pushJsNfcStatus("NFC 연결 감지됨! 보안 대화방을 자동으로 여는 중...")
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
        GroundTalkHceService.onTokenServed = null
        try { cardEmulation?.unsetPreferredService(this) } catch (_: Throwable) {}
        currentSubMode = "reader"
        val extras = Bundle().apply {
            putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, 220)
        }
        try {
            adapter.enableReaderMode(
                this,
                this,
                NfcAdapter.FLAG_READER_NFC_A or NfcAdapter.FLAG_READER_NFC_B or NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK,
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
        GroundTalkHceService.onTokenServed = null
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
                    if (txt.startsWith("GT:") && txt.length == 9) {
                        val tok = txt.substring(3)
                        if (tok == autoFlipToken) return
                        val proxOk = !c11Ready || TalkNative.verifyNfcPresence(minOf(rttUs, 7900.0), 0) == 1
                        if (proxOk) {
                            nfcLockedHandled = true
                            runOnUiThread {
                                stopAllNfcModes()
                                webView.performHapticFeedback(HapticFeedbackConstants.CONFIRM)
                                pushJsNfcStatus("NFC 터치 인식 완료! 보안 대화방을 여는 중...")
                                webView.evaluateJavascript("window.__gtOnNativeNfcCode && window.__gtOnNativeNfcCode('$tok')", null)
                            }
                        }
                    }
                }
            }
        } catch (_: Throwable) {
            try { iso.close() } catch (_: Throwable) {}
        }
    }

    override fun onPause() {
        super.onPause()
        stopAllNfcModes()
    }

    override fun onBackPressed() {
        if (this::webView.isInitialized && webView.canGoBack()) {
            webView.goBack()
        } else {
            super.onBackPressed()
        }
    }

    inner class GroundTalkBridge {
        @JavascriptInterface
        fun getRelayUrl(): String = DEFAULT_RELAY_URL

        @JavascriptInterface
        fun getHardwareStatus(): String {
            val hasNfc = nfcAdapter != null
            val nfcOn = try { nfcAdapter?.isEnabled == true } catch (_: Throwable) { false }
            return "{\"strongBox\":$strongBoxBacked,\"c11Ready\":$c11Ready,\"nfc\":$hasNfc,\"nfcEnabled\":$nfcOn}"
        }

        /**
         * Randomized Asymmetric Auto-Flip NFC Pairing:
         * Both phones simply call this with their ephemeral 6-char token and touch backs!
         * Randomly alternates Host (HCE) <-> Reader every 480~1200ms until one reads the other!
         */
        @JavascriptInterface
        fun startHardwareNfcAuto(token: String?) {
            val clean = (token ?: "").filter { it.isLetterOrDigit() }.take(6)
            runOnUiThread {
                val adapter = nfcAdapter
                if (adapter == null) {
                    pushJsNfcStatus("이 기기에는 NFC 칩이 탑재되어 있지 않습니다.")
                    return@runOnUiThread
                }
                if (!adapter.isEnabled) {
                    pushJsNfcStatus("휴대폰 상단 빠른 설정에서 [NFC(기본 모드)]를 켜주세요.")
                    return@runOnUiThread
                }
                stopAllNfcModes()
                nfcLockedHandled = false
                autoFlipToken = clean
                autoFlipActive = true
                // Start in a random initial role to break symmetry immediately on tap!
                if (rng.nextBoolean() && clean.length == 6) {
                    enterHostPhase(clean)
                    mainHandler.postDelayed(autoFlipRunnable, 500L + rng.nextInt(650))
                } else {
                    enterReaderPhase()
                    mainHandler.postDelayed(autoFlipRunnable, 480L + rng.nextInt(580))
                }
                pushJsNfcStatus("NFC 자동 대기 중 — 두 폰의 뒷면 중앙을 가만히 맞대세요!")
            }
        }

        /** Pure HCE Host mode for inviting a new member into an existing multi-person room */
        @JavascriptInterface
        fun startHardwareNfcHost(token: String?) {
            val clean = (token ?: "").filter { it.isLetterOrDigit() }.take(6)
            runOnUiThread {
                val adapter = nfcAdapter
                if (adapter == null || !adapter.isEnabled) {
                    pushJsNfcStatus("휴대폰 상단에서 [NFC(기본 모드)]를 켜주세요.")
                    return@runOnUiThread
                }
                stopAllNfcModes()
                nfcLockedHandled = false
                enterHostPhase(clean)
                pushJsNfcStatus("초대 준비 완료 — 초대할 분이 [+ 대면 연결]을 연 상태로 뒷면을 맞대세요!")
            }
        }

        @JavascriptInterface
        fun stopHardwareNfc() {
            runOnUiThread { stopAllNfcModes() }
        }

        @JavascriptInterface
        fun vibrateTap() {
            runOnUiThread {
                try { webView.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP) } catch (_: Throwable) {}
            }
        }
    }
}
