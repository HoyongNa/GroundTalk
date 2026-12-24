package ai.groundstudio.talk

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * GroundTalk v3.21.0 — Lightweight Zero-AndroidX Background Delivery ForegroundService.
 *
 * Keeps the single zero-knowledge `/api/mailbox/wait` long-poll alive across Android 12–16
 * Doze & Cached-Process Freezer when the screen turns off or the user swipes GroundTalk away,
 * while yielding immediately to MainActivity on foreground resume (ZERO dual-poll storm).
 */
class GroundTalkBgService : Service() {

    companion object {
        private const val FG_CHANNEL_ID = "groundtalk_bg_sync_v1"
        private const val FG_NOTIF_ID = 7101
        private const val MSG_CHANNEL_ID = "groundtalk_msg_vib_v1"
        private const val OTA_MANIFEST_URL = "https://hoyongna.github.io/talk/relay.json"
        const val EXTRA_OPEN_ROOM_ID = "gt_open_room_id"

        const val ACTION_START = "ai.groundstudio.talk.BG_START"
        const val ACTION_PAUSE_WATCH = "ai.groundstudio.talk.BG_PAUSE"
        const val ACTION_STOP = "ai.groundstudio.talk.BG_STOP"

        @Volatile var isRunning: Boolean = false
            private set

        @Volatile var relayUrl: String = ""
        @Volatile var mailboxIdsCsv: String = ""
        @Volatile var serverBootEpoch: Long = 0L
        val mailboxCursors = ConcurrentHashMap<String, Long>()
        val roomMeta = ConcurrentHashMap<String, Pair<String, String>>() // mailboxId -> (roomId, roomName)
        val seenBlobIds = ArrayDeque<String>()
        val seenLock = Any()

        fun startWatching(context: Context) {
            if (mailboxIdsCsv.isBlank() || !relayUrl.startsWith("http")) return
            val i = Intent(context, GroundTalkBgService::class.java).setAction(ACTION_START)
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(i)
                } else {
                    context.startService(i)
                }
            } catch (_: Throwable) {}
        }

        fun pauseWatching(context: Context) {
            if (!isRunning) return
            val i = Intent(context, GroundTalkBgService::class.java).setAction(ACTION_PAUSE_WATCH)
            try { context.startService(i) } catch (_: Throwable) {}
        }

        fun stopAll(context: Context) {
            if (!isRunning) return
            val i = Intent(context, GroundTalkBgService::class.java).setAction(ACTION_STOP)
            try { context.startService(i) } catch (_: Throwable) {}
        }
    }

    private val watcherRunning = AtomicBoolean(false)
    private val watcherGen = AtomicInteger(0)
    @Volatile private var activeConn: HttpURLConnection? = null

    override fun onCreate() {
        super.onCreate()
        isRunning = true
        ensureChannels()
        startForegroundSafe()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        ensureChannels()
        startForegroundSafe()
        when (intent?.action) {
            ACTION_STOP -> {
                stopWatcher()
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                } else {
                    @Suppress("DEPRECATION")
                    stopForeground(true)
                }
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_PAUSE_WATCH -> {
                stopWatcher()
            }
            else -> {
                startWatcher()
            }
        }
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        // Keep receiving encrypted messages even after swiping away from Recents!
        if (mailboxIdsCsv.isNotBlank() && !watcherRunning.get()) {
            startWatcher()
        }
    }

    override fun onDestroy() {
        isRunning = false
        stopWatcher()
        super.onDestroy()
    }

    private fun ensureChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java) ?: return
            if (nm.getNotificationChannel(FG_CHANNEL_ID) == null) {
                val fg = NotificationChannel(FG_CHANNEL_ID, "GroundTalk 백그라운드 연결", NotificationManager.IMPORTANCE_MIN).apply {
                    description = "화면이 꺼져도 새 암호화 메시지 알림을 즉시 수신합니다."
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

    private fun startForegroundSafe() {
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
            .setContentText("암호화 메시지 수신 대기 중")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(contentPi)
            .build()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(FG_NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            } else {
                startForeground(FG_NOTIF_ID, notif)
            }
        } catch (_: Throwable) {}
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

    private fun showIncomingNotif(roomId: String, roomName: String, body: String) {
        try {
            val nm = getSystemService(NotificationManager::class.java) ?: return
            val openIntent = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                if (roomId.isNotEmpty()) putExtra(EXTRA_OPEN_ROOM_ID, roomId)
            }
            val nid = 7200 + (roomId.hashCode() and 0x3FF)
            val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or
                (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
            val pi = PendingIntent.getActivity(this, nid, openIntent, piFlags)
            val b = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Notification.Builder(this, MSG_CHANNEL_ID)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(this).setPriority(Notification.PRIORITY_HIGH).setVibrate(longArrayOf(0L, 180L, 90L, 180L))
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
                                    showIncomingNotif(rid, rname, msg)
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
