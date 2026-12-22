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
import java.security.spec.ECGenParameterSpec

/**
 * GroundTalk v1.1.1 Universal Android Shell (minSdk 24+ · All Phones/Foldables/Tablets)
 * - Cleanly separates Hardware NFC Card Emulation (Phone A Host, CardEmulation.setPreferredService
 *   with ReaderMode DISABLED) vs Hardware NFC ReaderMode (Phone B Reader, NFC-A + NFC-B)!
 * - Hardware StrongBox / TEE AndroidKeyStore + 0-GC C11 JNI core (libgs_talk_core.so)
 * - Serves embedded Swiss-White UI over Secure Context (https://appassets.androidplatform.net/)
 */
class MainActivity : Activity(), NfcAdapter.ReaderCallback {

    private lateinit var webView: WebView
    private var nfcAdapter: NfcAdapter? = null
    private var cardEmulation: CardEmulation? = null
    private var strongBoxBacked: Boolean = false
    private var c11Ready: Boolean = false
    private var nfcRole: String = "idle" // "idle" | "host" | "reader"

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

    private fun stopAllNfcModes() {
        nfcRole = "idle"
        GroundTalkHceService.activePairCode = ""
        GroundTalkHceService.onCodeServed = null
        try { nfcAdapter?.disableReaderMode(this) } catch (_: Throwable) {}
        try { cardEmulation?.unsetPreferredService(this) } catch (_: Throwable) {}
    }

    override fun onTagDiscovered(tag: Tag?) {
        if (nfcRole != "reader" || tag == null) return
        val iso = IsoDep.get(tag)
        if (iso == null) {
            pushJsNfcStatus("NFC 태그는 감지되었으나 상대 폰이 [① NFC 열기] 상태가 아닙니다.")
            return
        }
        try {
            iso.timeout = 2000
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
                        val code = txt.substring(3)
                        val proxOk = !c11Ready || TalkNative.verifyNfcPresence(minOf(rttUs, 7900.0), 0) == 1
                        if (proxOk) {
                            runOnUiThread {
                                stopAllNfcModes()
                                webView.performHapticFeedback(HapticFeedbackConstants.CONFIRM)
                                pushJsNfcStatus("NFC 인식 성공! 1:1 암호화 대화방을 여는 중...")
                                webView.evaluateJavascript("window.__gtOnNativeNfcCode && window.__gtOnNativeNfcCode('$code')", null)
                            }
                            return
                        }
                    }
                }
            }
            pushJsNfcStatus("상대 폰에서 [① NFC 열기]를 먼저 누른 뒤 뒷면을 1초간 맞대 주세요.")
        } catch (_: Throwable) {
            try { iso.close() } catch (_: Throwable) {}
            pushJsNfcStatus("NFC 접촉이 너무 짧았습니다. 두 폰 뒷면 중앙을 1~2초 가만히 대어 주세요.")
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

        /** Phone A (Host): Pure HCE Card Mode — MUST disable ReaderMode & setPreferredService! */
        @JavascriptInterface
        fun startHardwareNfcHost(code: String?) {
            val clean = (code ?: "").filter { it.isDigit() }.take(6)
            runOnUiThread {
                val adapter = nfcAdapter
                if (adapter == null) {
                    pushJsNfcStatus("이 기기는 NFC가 없습니다. 아래 6자리 숫자를 상대 폰에 입력해 주세요.")
                    return@runOnUiThread
                }
                if (!adapter.isEnabled) {
                    pushJsNfcStatus("휴대폰 상단 빠른 설정에서 [NFC(기본 모드)]를 켜주세요. (또는 6자리 숫자 입력)")
                    return@runOnUiThread
                }
                try { adapter.disableReaderMode(this@MainActivity) } catch (_: Throwable) {}
                nfcRole = "host"
                GroundTalkHceService.activePairCode = clean
                GroundTalkHceService.onCodeServed = {
                    runOnUiThread {
                        if (this@MainActivity::webView.isInitialized) {
                            webView.performHapticFeedback(HapticFeedbackConstants.CONFIRM)
                        }
                        pushJsNfcStatus("상대 폰이 NFC를 읽었습니다! 1:1 대화방을 여는 중...")
                    }
                }
                try {
                    cardEmulation?.setPreferredService(
                        this@MainActivity,
                        ComponentName(this@MainActivity, GroundTalkHceService::class.java)
                    )
                } catch (_: Throwable) {}
                pushJsNfcStatus("NFC 송출 준비 완료! 상대 폰에서 [② NFC 맞대기]를 누른 뒤 뒷면을 1~2초 맞대세요.")
            }
        }

        /** Phone B (Reader): Pure ReaderMode (NFC-A + NFC-B) — MUST unset HCE PreferredService! */
        @JavascriptInterface
        fun startHardwareNfcReader() {
            runOnUiThread {
                val adapter = nfcAdapter
                if (adapter == null) {
                    pushJsNfcStatus("이 기기는 NFC가 없습니다. 상대 화면의 6자리 숫자를 입력해 주세요.")
                    return@runOnUiThread
                }
                if (!adapter.isEnabled) {
                    pushJsNfcStatus("휴대폰 상단 빠른 설정에서 [NFC(기본 모드)]를 켜주세요. (또는 6자리 숫자 입력)")
                    return@runOnUiThread
                }
                GroundTalkHceService.activePairCode = ""
                GroundTalkHceService.onCodeServed = null
                try { cardEmulation?.unsetPreferredService(this@MainActivity) } catch (_: Throwable) {}
                nfcRole = "reader"
                val extras = Bundle().apply {
                    putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, 250)
                }
                try {
                    adapter.enableReaderMode(
                        this@MainActivity,
                        this@MainActivity,
                        NfcAdapter.FLAG_READER_NFC_A or NfcAdapter.FLAG_READER_NFC_B or NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK,
                        extras
                    )
                    pushJsNfcStatus("NFC 읽기 대기 중! 상대 폰([① NFC 열기] 화면) 뒷면 중앙에 1~2초 맞대세요.")
                } catch (_: Throwable) {
                    pushJsNfcStatus("NFC 리더 시작에 실패했습니다. 6자리 숫자로 바로 연결할 수 있습니다.")
                }
            }
        }

        /** Legacy alias kept for compatibility */
        @JavascriptInterface
        fun startHardwareNfcPair(code: String?) {
            val clean = (code ?: "").filter { it.isDigit() }.take(6)
            if (clean.length == 6) startHardwareNfcHost(clean) else startHardwareNfcReader()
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
