package ai.groundstudio.talk

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.bluetooth.BluetoothAdapter
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * GroundTalk v3.25.0 — Always-On Zero-Touch BLE/LAN Mesh & Background Delivery ForegroundService.
 *
 * Keeps BOTH:
 *   1. Unpaired BLE Direct Mesh (ADV + Scan + GATT Server) & Same-Router LAN Direct alive 24/7
 *      even when GroundTalk is closed/swiped away or after reboot -> peers recognize each other
 *      instantly without manually opening the chat first!
 *   2. Single zero-knowledge `/api/mailbox/wait` long-poll in background (yields immediately to
 *      MainActivity on foreground resume -> ZERO dual-poll storm).
 *   3. Durable offline BLE/LAN inbox queue + instant vibration notification when UI is closed.
 */
class GroundTalkBgService : Service() {

    companion object {
        private const val FG_CHANNEL_ID = "groundtalk_bg_sync_v1"
        private const val FG_NOTIF_ID = 7101
        private const val MSG_CHANNEL_ID = "groundtalk_msg_vib_v1"
        private const val OTA_MANIFEST_URL = "https://hoyongna.github.io/talk/relay.json"
        private const val PREFS_MESH = "gt_bg_mesh_v1"
        private const val KEY_ROOM_META = "room_meta_json"
        private const val KEY_MAILBOX_CSV = "mailbox_csv"
        private const val KEY_RELAY_URL = "relay_url"
        private const val KEY_PENDING_BLOBS = "pending_local_blobs_json"
        private const val MAX_PENDING_BLOBS = 64
        const val EXTRA_OPEN_ROOM_ID = "gt_open_room_id"

        const val ACTION_START = "ai.groundstudio.talk.BG_START"
        const val ACTION_ENSURE_MESH = "ai.groundstudio.talk.BG_ENSURE_MESH"
        const val ACTION_BOOT_MESH = "ai.groundstudio.talk.BG_BOOT_MESH"
        const val ACTION_PAUSE_WATCH = "ai.groundstudio.talk.BG_PAUSE"
        const val ACTION_STOP = "ai.groundstudio.talk.BG_STOP"

        @Volatile var isRunning: Boolean = false
            private set

        @Volatile var isUiForeground: Boolean = false
        @Volatile var relayUrl: String = ""
        @Volatile var mailboxIdsCsv: String = ""
        @Volatile var serverBootEpoch: Long = 0L
        val mailboxCursors = ConcurrentHashMap<String, Long>()
        val roomMeta = ConcurrentHashMap<String, Pair<String, String>>() // mailboxId -> (roomId, roomName)
        val seenBlobIds = ArrayDeque<String>()
        val seenLock = Any()

        // Service-owned singleton BLE + LAN mesh engines (survive MainActivity close & reboot!)
        private val meshInitLock = Any()
        @Volatile var sharedBleMesh: GroundTalkBleMesh? = null
            private set
        @Volatile var sharedLanDirect: GroundTalkLanDirect? = null
            private set

        // UI callback hooks attached by MainActivity while alive (null when app is closed)
        @Volatile var uiBleNearbyListener: ((List<String>) -> Unit)? = null
        @Volatile var uiLanNearbyListener: ((List<String>) -> Unit)? = null
        @Volatile var uiBleStatusListener: (() -> Unit)? = null
        @Volatile var uiBlobListener: ((String, String) -> Boolean)? = null
        @Volatile var uiLocalTxAckListener: ((String, Boolean) -> Unit)? = null

        private val pendingLock = Any()
        private val pendingLocalBlobs = ArrayDeque<Pair<String, String>>()
        @Volatile private var pendingLoaded = false

        fun ensureMeshEngines(context: Context): Pair<GroundTalkBleMesh, GroundTalkLanDirect> {
            val appCtx = context.applicationContext
            val existingBle = sharedBleMesh
            val existingLan = sharedLanDirect
            if (existingBle != null && existingLan != null) {
                return Pair(existingBle, existingLan)
            }
            synchronized(meshInitLock) {
                var ble = sharedBleMesh
                var lan = sharedLanDirect
                if (ble == null) {
                    ble = GroundTalkBleMesh(
                        context = appCtx,
                        onNearbyChanged = { ids -> uiBleNearbyListener?.invoke(ids) },
                        onBlobReceived = { mbId, blob -> handleIncomingLocalBlob(appCtx, mbId, blob) },
                        onLocalTxAck = { txId, ok -> uiLocalTxAckListener?.invoke(txId, ok) }
                    )
                    sharedBleMesh = ble
                }
                if (lan == null) {
                    lan = GroundTalkLanDirect(
                        context = appCtx,
                        onNearbyChanged = { ids -> uiLanNearbyListener?.invoke(ids) },
                        onBlobReceived = { mbId, blob -> handleIncomingLocalBlob(appCtx, mbId, blob) },
                        onLocalTxAck = { txId, ok -> uiLocalTxAckListener?.invoke(txId, ok) }
                    )
                    sharedLanDirect = lan
                }
                restorePersistedRoomsLocked(appCtx, ble, lan)
                return Pair(ble, lan)
            }
        }

        fun persistRoomsAndSyncMesh(
            context: Context,
            relay: String,
            idsCsv: String,
            meta: Map<String, Pair<String, String>>
        ) {
            val appCtx = context.applicationContext
            relayUrl = relay
            mailboxIdsCsv = idsCsv
            roomMeta.clear()
            roomMeta.putAll(meta)

            try {
                val obj = JSONObject()
                for ((mb, pair) in meta) {
                    val item = JSONObject()
                    item.put("id", pair.first)
                    item.put("name", pair.second)
                    obj.put(mb, item)
                }
                appCtx.getSharedPreferences(PREFS_MESH, Context.MODE_PRIVATE)
                    .edit()
                    .putString(KEY_ROOM_META, obj.toString())
                    .putString(KEY_MAILBOX_CSV, idsCsv)
                    .putString(KEY_RELAY_URL, relay)
                    .apply()
            } catch (_: Throwable) {}

            val (ble, lan) = ensureMeshEngines(appCtx)
            val mbToRid = HashMap<String, String>(meta.size)
            for ((mb, pair) in meta) {
                if (pair.first.isNotEmpty()) mbToRid[mb] = pair.first
            }
            ble.updateRooms(mbToRid)
            lan.updateRooms(mbToRid)
            if (mbToRid.isNotEmpty()) {
                ensureMeshServiceRunning(appCtx)
            }
        }

        fun hasPersistedRooms(context: Context): Boolean {
            if (roomMeta.isNotEmpty()) return true
            return try {
                val sp = context.applicationContext.getSharedPreferences(PREFS_MESH, Context.MODE_PRIVATE)
                val raw = sp.getString(KEY_ROOM_META, "") ?: ""
                raw.length > 2 && JSONObject(raw).length() > 0
            } catch (_: Throwable) {
                false
            }
        }

        private fun restorePersistedRoomsLocked(
            appCtx: Context,
            ble: GroundTalkBleMesh,
            lan: GroundTalkLanDirect
        ) {
            if (roomMeta.isNotEmpty()) {
                val mbToRid = HashMap<String, String>(roomMeta.size)
                for ((mb, pair) in roomMeta) {
                    if (pair.first.isNotEmpty()) mbToRid[mb] = pair.first
                }
                if (mbToRid.isNotEmpty()) {
                    ble.updateRooms(mbToRid)
                    lan.updateRooms(mbToRid)
                }
                return
            }
            try {
                val sp = appCtx.getSharedPreferences(PREFS_MESH, Context.MODE_PRIVATE)
                val savedRelay = sp.getString(KEY_RELAY_URL, "") ?: ""
                val savedCsv = sp.getString(KEY_MAILBOX_CSV, "") ?: ""
                val rawMeta = sp.getString(KEY_ROOM_META, "") ?: ""
                if (savedRelay.startsWith("http") && relayUrl.isBlank()) relayUrl = savedRelay
                if (savedCsv.isNotBlank() && mailboxIdsCsv.isBlank()) mailboxIdsCsv = savedCsv
                if (rawMeta.length > 2) {
                    val obj = JSONObject(rawMeta)
                    val mbToRid = HashMap<String, String>()
                    val keys = obj.keys()
                    while (keys.hasNext()) {
                        val mb = keys.next()
                        val entry = obj.optJSONObject(mb) ?: continue
                        val rid = entry.optString("id", "")
                        val rname = entry.optString("name", "GroundTalk")
                        if (mb.isNotEmpty()) {
                            roomMeta[mb] = Pair(rid, rname)
                            if (rid.isNotEmpty()) mbToRid[mb] = rid
                        }
                    }
                    if (mbToRid.isNotEmpty()) {
                        ble.updateRooms(mbToRid)
                        lan.updateRooms(mbToRid)
                    }
                }
            } catch (_: Throwable) {}
        }

        private fun ensurePendingLoaded(appCtx: Context) {
            if (pendingLoaded) return
            synchronized(pendingLock) {
                if (pendingLoaded) return
                pendingLoaded = true
                try {
                    val sp = appCtx.getSharedPreferences(PREFS_MESH, Context.MODE_PRIVATE)
                    val raw = sp.getString(KEY_PENDING_BLOBS, "") ?: ""
                    if (raw.length > 2) {
                        val arr = JSONArray(raw)
                        for (i in 0 until arr.length()) {
                            val it = arr.optJSONObject(i) ?: continue
                            val mb = it.optString("m", "")
                            val b = it.optString("b", "")
                            if (mb.isNotEmpty() && b.isNotEmpty()) {
                                pendingLocalBlobs.addLast(Pair(mb, b))
                            }
                        }
                    }
                } catch (_: Throwable) {}
            }
        }

        private fun persistPendingLocked(appCtx: Context) {
            try {
                val arr = JSONArray()
                for ((mb, b) in pendingLocalBlobs) {
                    if (b.length <= 262_144) {
                        val o = JSONObject()
                        o.put("m", mb)
                        o.put("b", b)
                        arr.put(o)
                    }
                }
                appCtx.getSharedPreferences(PREFS_MESH, Context.MODE_PRIVATE)
                    .edit()
                    .putString(KEY_PENDING_BLOBS, arr.toString())
                    .apply()
            } catch (_: Throwable) {}
        }

        private fun handleIncomingLocalBlob(appCtx: Context, mailboxId: String, blob: String) {
            val deliveredToUi = try {
                uiBlobListener?.invoke(mailboxId, blob) == true
            } catch (_: Throwable) {
                false
            }
            if (deliveredToUi) return

            // App UI is closed or WebView not mounted -> durably queue encrypted blob & notify immediately!
            if (!blob.startsWith("GTL.")) {
                ensurePendingLoaded(appCtx)
                synchronized(pendingLock) {
                    pendingLocalBlobs.addLast(Pair(mailboxId, blob))
                    while (pendingLocalBlobs.size > MAX_PENDING_BLOBS) pendingLocalBlobs.removeFirst()
                    persistPendingLocked(appCtx)
                }
                val meta = roomMeta[mailboxId]
                val rid = meta?.first ?: ""
                val rname = meta?.second ?: "GroundTalk"
                showIncomingNotifStatic(appCtx, rid, rname, "근거리(블루투스/Wi-Fi) 새 메시지가 도착했습니다")
            }
        }

        fun drainPendingLocalBlobs(context: Context): List<Pair<String, String>> {
            val appCtx = context.applicationContext
            ensurePendingLoaded(appCtx)
            synchronized(pendingLock) {
                if (pendingLocalBlobs.isEmpty()) return emptyList()
                val out = pendingLocalBlobs.toList()
                pendingLocalBlobs.clear()
                persistPendingLocked(appCtx)
                return out
            }
        }

        private fun showIncomingNotifStatic(ctx: Context, roomId: String, roomName: String, body: String) {
            try {
                val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(MSG_CHANNEL_ID) == null) {
                    val msgCh = NotificationChannel(MSG_CHANNEL_ID, "GroundTalk 메시지 알림", NotificationManager.IMPORTANCE_HIGH).apply {
                        description = "새 메시지 도착 시 진동 알림"
                        setSound(null, null)
                        enableVibration(true)
                        vibrationPattern = longArrayOf(0L, 180L, 90L, 180L)
                    }
                    nm.createNotificationChannel(msgCh)
                }
                val openIntent = Intent(ctx, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                    if (roomId.isNotEmpty()) putExtra(EXTRA_OPEN_ROOM_ID, roomId)
                }
                val nid = 7200 + (roomId.hashCode() and 0x3FF)
                val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or
                    (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
                val pi = PendingIntent.getActivity(ctx, nid, openIntent, piFlags)
                val b = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    Notification.Builder(ctx, MSG_CHANNEL_ID)
                } else {
                    @Suppress("DEPRECATION")
                    Notification.Builder(ctx).setPriority(Notification.PRIORITY_HIGH).setVibrate(longArrayOf(0L, 180L, 90L, 180L))
                }
                val n = b
                    .setSmallIcon(R.drawable.ic_launcher)
                    .setContentTitle(roomName.ifBlank { "GroundTalk" })
                    .setContentText(body)
                    .setAutoCancel(true)
                    .setContentIntent(pi)
                    .build()
                nm.notify(nid, n)
            } catch (_: Throwable) {}
        }

        private fun startServiceCompat(context: Context, action: String) {
            val i = Intent(context.applicationContext, GroundTalkBgService::class.java).setAction(action)
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.applicationContext.startForegroundService(i)
                } else {
                    context.applicationContext.startService(i)
                }
            } catch (_: Throwable) {}
        }

        fun ensureMeshServiceRunning(context: Context) {
            if (!hasPersistedRooms(context)) return
            startServiceCompat(context, ACTION_ENSURE_MESH)
        }

        fun startMeshOnBoot(context: Context) {
            if (!hasPersistedRooms(context)) return
            startServiceCompat(context, ACTION_BOOT_MESH)
        }

        fun startWatching(context: Context) {
            if (!hasPersistedRooms(context) && (mailboxIdsCsv.isBlank() || !relayUrl.startsWith("http"))) return
            startServiceCompat(context, ACTION_START)
        }

        fun pauseWatching(context: Context) {
            if (!isRunning) return
            val i = Intent(context.applicationContext, GroundTalkBgService::class.java).setAction(ACTION_PAUSE_WATCH)
            try { context.applicationContext.startService(i) } catch (_: Throwable) {}
        }

        fun stopAll(context: Context) {
            if (!isRunning) return
            val i = Intent(context.applicationContext, GroundTalkBgService::class.java).setAction(ACTION_STOP)
            try { context.applicationContext.startService(i) } catch (_: Throwable) {}
        }
    }

    private val watcherRunning = AtomicBoolean(false)
    private val watcherGen = AtomicInteger(0)
    @Volatile private var activeConn: HttpURLConnection? = null
    private var btReceiverRegistered = false

    private val btStateReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action != BluetoothAdapter.ACTION_STATE_CHANGED) return
            val state = intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR)
            val ble = sharedBleMesh ?: return
            if (state == BluetoothAdapter.STATE_ON) {
                ble.onBluetoothStateChanged(true)
                uiBleStatusListener?.invoke()
            } else if (state == BluetoothAdapter.STATE_OFF || state == BluetoothAdapter.STATE_TURNING_OFF) {
                ble.onBluetoothStateChanged(false)
                uiBleStatusListener?.invoke()
            }
        }
    }

    private var syncServer: GroundSyncServer? = null

    override fun onCreate() {
        super.onCreate()
        isRunning = true
        ensureChannels()
        startForegroundSafe(bootConnectedOnly = false)
        registerBtStateReceiver()
        syncServer = GroundSyncServer(
            peerId = "talk",
            port = 8763,
            workspaceRoot = EmbeddedRuntimeManager.getProjectsDir(applicationContext)
        ).also { it.start() }
        val (ble, lan) = ensureMeshEngines(applicationContext)
        ble.start(foreground = isUiForeground)
        lan.start(foreground = isUiForeground)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        ensureChannels()
        val action = intent?.action
        startForegroundSafe(bootConnectedOnly = (action == ACTION_BOOT_MESH))
        registerBtStateReceiver()
        val (ble, lan) = ensureMeshEngines(applicationContext)
        when (action) {
            ACTION_STOP -> {
                stopWatcher()
                ble.stop()
                lan.stop()
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                } else {
                    @Suppress("DEPRECATION")
                    stopForeground(true)
                }
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_PAUSE_WATCH, ACTION_ENSURE_MESH -> {
                // Foreground UI active: pause HTTP long-poll (zero dual-poll storm), keep BLE/LAN mesh running!
                stopWatcher()
                ble.start(foreground = isUiForeground)
                lan.start(foreground = isUiForeground)
            }
            ACTION_BOOT_MESH -> {
                // Started on device boot or BT ON: immediately advertise & scan BLE/LAN + start relay watcher if configured!
                ble.start(foreground = false)
                lan.start(foreground = false)
                if (mailboxIdsCsv.isNotBlank() && relayUrl.startsWith("http") && !isUiForeground) {
                    startWatcher()
                }
            }
            else -> {
                // ACTION_START (backgrounded): keep BLE/LAN alive in BALANCED mode + start HTTP relay watcher!
                ble.start(foreground = false)
                lan.start(foreground = false)
                if (mailboxIdsCsv.isNotBlank() && relayUrl.startsWith("http")) {
                    startWatcher()
                }
            }
        }
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        isUiForeground = false
        val (ble, lan) = ensureMeshEngines(applicationContext)
        ble.start(foreground = false)
        lan.start(foreground = false)
        // Keep receiving both BLE/LAN AND encrypted relay messages even after swiping away from Recents!
        if (mailboxIdsCsv.isNotBlank() && relayUrl.startsWith("http") && !watcherRunning.get()) {
            startWatcher()
        }
    }

    override fun onDestroy() {
        isRunning = false
        try { syncServer?.stop() } catch (_: Throwable) {}
        syncServer = null
        stopWatcher()
        unregisterBtStateReceiver()
        sharedBleMesh?.stop()
        sharedLanDirect?.stop()
        super.onDestroy()
    }

    private fun registerBtStateReceiver() {
        if (btReceiverRegistered) return
        try {
            val filter = IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(btStateReceiver, filter, Context.RECEIVER_EXPORTED)
            } else {
                registerReceiver(btStateReceiver, filter)
            }
            btReceiverRegistered = true
        } catch (_: Throwable) {}
    }

    private fun unregisterBtStateReceiver() {
        if (!btReceiverRegistered) return
        btReceiverRegistered = false
        try { unregisterReceiver(btStateReceiver) } catch (_: Throwable) {}
    }

    private fun hasBleConnectPermissions(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED &&
                checkSelfPermission(Manifest.permission.BLUETOOTH_ADVERTISE) == PackageManager.PERMISSION_GRANTED &&
                checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    private fun ensureChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java) ?: return
            if (nm.getNotificationChannel(FG_CHANNEL_ID) == null) {
                val fg = NotificationChannel(FG_CHANNEL_ID, "GroundTalk 백그라운드 연결", NotificationManager.IMPORTANCE_MIN).apply {
                    description = "앱을 열지 않아도 블루투스·근거리 자동 인식 및 암호화 메시지를 즉시 수신합니다."
                    setShowBadge(false)
                    enableVibration(false)
                    setSound(null, null)
                }
                nm.createNotificationChannel(fg)
            }
            if (nm.getNotificationChannel(MSG_CHANNEL_ID) == null) {
                val msgCh = NotificationChannel(MSG_CHANNEL_ID, "GroundTalk 메시지 알림", NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "새 메시지 도착 시 진동 알림"
                    setSound(null, null)
                    enableVibration(true)
                    vibrationPattern = longArrayOf(0L, 180L, 90L, 180L)
                }
                nm.createNotificationChannel(msgCh)
            }
        }
    }

    private fun startForegroundSafe(bootConnectedOnly: Boolean) {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or
            (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
        val contentPi = PendingIntent.getActivity(this, 7100, openIntent, piFlags)

        val b = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, FG_CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        val notif = b
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle("GroundTalk")
            .setContentText("블루투스 · 암호화 메시지 자동 연결 대기 중")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(contentPi)
            .build()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val bleOk = hasBleConnectPermissions()
                val fgsType = when {
                    bootConnectedOnly && bleOk -> ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
                    bleOk -> ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC or ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
                    else -> ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                }
                startForeground(FG_NOTIF_ID, notif, fgsType)
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(FG_NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            } else {
                startForeground(FG_NOTIF_ID, notif)
            }
        } catch (_: Throwable) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(FG_NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
                } else {
                    startForeground(FG_NOTIF_ID, notif)
                }
            } catch (_: Throwable) {}
        }
    }

    private fun refreshRelayUrlFromPages() {
        var conn: HttpURLConnection? = null
        try {
            conn = (URL("$OTA_MANIFEST_URL?_t=${System.currentTimeMillis()}").openConnection() as HttpURLConnection).apply {
                connectTimeout = 6000
                readTimeout = 8000
                useCaches = false
            }
            if (conn.responseCode == 200) {
                val txt = conn.inputStream.bufferedReader().use { it.readText() }
                val remote = JSONObject(txt).optString("relayUrl", "").trim().trimEnd('/')
                if (remote.startsWith("https://")) relayUrl = remote
            }
        } catch (_: Throwable) {
        } finally {
            try { conn?.disconnect() } catch (_: Throwable) {}
        }
    }

    private fun startWatcher() {
        val gen = watcherGen.incrementAndGet()
        watcherRunning.set(true)
        Thread({
            TalkNative.pinSafe(TalkNative.ROLE_IO_NET)
            var failStreak = 0
            while (watcherRunning.get() && watcherGen.get() == gen) {
                val curIds = mailboxIdsCsv
                val curBase = relayUrl.trimEnd('/')
                if (curIds.isEmpty() || !curBase.startsWith("http")) break
                var conn: HttpURLConnection? = null
                try {
                    val seenCsv = synchronized(seenLock) { seenBlobIds.takeLast(96).joinToString(",") }
                    val sinceCsv = mailboxCursors.entries
                        .filter { it.value > 0L }
                        .take(64)
                        .joinToString(",") { "${it.key}:${it.value}" }
                    val qs = "ids=${URLEncoder.encode(curIds, "UTF-8")}&bg=1" +
                        (if (sinceCsv.isNotEmpty()) "&since=${URLEncoder.encode(sinceCsv, "UTF-8")}" else "") +
                        (if (seenCsv.isNotEmpty()) "&seen=${URLEncoder.encode(seenCsv, "UTF-8")}" else "")
                    conn = (URL("$curBase/api/mailbox/wait?$qs").openConnection() as HttpURLConnection).apply {
                        connectTimeout = 8000
                        readTimeout = 28000
                        useCaches = false
                    }
                    activeConn = conn
                    if (conn.responseCode == 200) {
                        failStreak = 0
                        val txt = conn.inputStream.bufferedReader().use { it.readText() }
                        val json = JSONObject(txt)
                        val srvEpoch = json.optLong("epoch", 0L)
                        if (srvEpoch > 0L) {
                            if (serverBootEpoch > 0L && serverBootEpoch != srvEpoch) {
                                mailboxCursors.clear()
                            }
                            serverBootEpoch = srvEpoch
                        }
                        val itemsObj = json.optJSONObject("items")
                        var gotAny = false
                        if (itemsObj != null && watcherRunning.get()) {
                            val keys = itemsObj.keys()
                            while (keys.hasNext()) {
                                val mbId = keys.next()
                                val arr = itemsObj.optJSONArray(mbId) ?: continue
                                var freshCount = 0
                                var maxSeq = mailboxCursors[mbId] ?: 0L
                                for (i in 0 until arr.length()) {
                                    val entry = arr.optJSONObject(i) ?: continue
                                    gotAny = true
                                    val seqVal = entry.optLong("seq", 0L)
                                    if (seqVal > maxSeq) maxSeq = seqVal
                                    val blobId = entry.optString("id", "")
                                    val isSilent = entry.optBoolean("silent", false)
                                    val blobStr = entry.optString("blob", "")
                                    if (isSilent || blobStr.startsWith("GTL.")) continue
                                    if (blobId.isNotEmpty()) {
                                        val isNew = synchronized(seenLock) {
                                            if (seenBlobIds.contains(blobId)) false
                                            else {
                                                seenBlobIds.addLast(blobId)
                                                while (seenBlobIds.size > 128) seenBlobIds.removeFirst()
                                                true
                                            }
                                        }
                                        if (isNew) freshCount++
                                    }
                                }
                                if (maxSeq > 0L) mailboxCursors[mbId] = maxSeq
                                if (freshCount > 0 && watcherRunning.get()) {
                                    val meta = roomMeta[mbId]
                                    val rid = meta?.first ?: ""
                                    val rname = meta?.second ?: "GroundTalk"
                                    val msg = if (freshCount > 1) "새 메시지 ${freshCount}개가 도착했습니다" else "새 메시지가 도착했습니다"
                                    showIncomingNotifStatic(applicationContext, rid, rname, msg)
                                }
                            }
                        }
                        if (gotAny) Thread.sleep(350)
                    } else {
                        failStreak += 1
                        if (failStreak >= 3) {
                            refreshRelayUrlFromPages()
                            failStreak = 0
                        }
                        Thread.sleep(3000)
                    }
                } catch (_: Throwable) {
                    if (!watcherRunning.get() || watcherGen.get() != gen) break
                    failStreak += 1
                    if (failStreak >= 3) {
                        refreshRelayUrlFromPages()
                        failStreak = 0
                    }
                    try { Thread.sleep(3000) } catch (_: Throwable) { break }
                } finally {
                    try { conn?.disconnect() } catch (_: Throwable) {}
                    if (activeConn === conn) activeConn = null
                }
            }
        }, "gt-fgs-mailbox").apply {
            isDaemon = true
            start()
        }
    }

    private fun stopWatcher() {
        watcherRunning.set(false)
        watcherGen.incrementAndGet()
        val c = activeConn
        activeConn = null
        if (c != null) {
            Thread { try { c.disconnect() } catch (_: Throwable) {} }.start()
        }
    }
}
