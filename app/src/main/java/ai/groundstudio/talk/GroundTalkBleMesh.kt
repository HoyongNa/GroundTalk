package ai.groundstudio.talk

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.BluetoothLeAdvertiser
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * GroundTalk v3.4.0 — Unpaired BLE Direct Mesh Engine (Zero OS Pairing / Zero Internet Required)
 *
 * Security & Memory 5-Principle Guarantees:
 * - Zero OS Bluetooth pairing / PIN dialogs: relies on GroundTalk's own Forward-Secrecy
 *   AES-256-GCM + MPC Watermark ciphertext exchanged over unpaired BLE GATT.
 * - Privacy-preserving 5-minute rotating 6-byte room beacons (HMAC/SHA-256) with ±1 bucket
 *   clock-skew tolerance so outsiders cannot track static device identity.
 * - Hardware ScanFilter on SERVICE_UUID for minimal battery drain.
 * - Fixed-capacity reassembly slots (max 8) & bounded send queue (max 16) with 256 KB cap.
 */
class GroundTalkBleMesh(
    private val context: Context,
    private val onNearbyChanged: (List<String>) -> Unit,
    private val onBlobReceived: (mailboxId: String, blob: String) -> Unit
) {
    companion object {
        val SERVICE_UUID: UUID = UUID.fromString("6774616c-6b00-4b1e-a001-000000000001")
        val CHAR_INBOX_UUID: UUID = UUID.fromString("6774616c-6b00-4b1e-a001-000000000002")
        val BEACON_DATA_UUID: ParcelUuid = ParcelUuid.fromString("0000f19a-0000-1000-8000-00805f9b34fb")

        private const val FRAME_MAGIC_0: Byte = 0x47 // 'G'
        private const val FRAME_MAGIC_1: Byte = 0x54 // 'T'
        private const val FRAME_HDR_BYTES = 8
        private const val TAG_BYTES = 6
        private const val MAX_TAGS_PER_ADV = 4 // 24 bytes in 31-byte scan response
        private const val MAX_BLE_PAYLOAD_BYTES = 256 * 1024
        private const val MAX_REASSEMBLY_SLOTS = 8
        private const val PEER_TTL_MS = 18_000L
        private const val SWEEP_INTERVAL_MS = 5_000L
        private const val ADV_ROTATE_INTERVAL_MS = 6_000L
        private const val BUCKET_SEC = 300L
    }

    private data class RoomEntry(val roomId: String, val mailboxId: String)
    private data class PeerEntry(
        val device: BluetoothDevice,
        val roomId: String,
        val mailboxId: String,
        val rssi: Int,
        val lastSeenMs: Long
    )
    private data class OutboundMsg(val device: BluetoothDevice, val mailboxId: String, val payload: ByteArray)
    private class ReassemblySlot(val total: Int, val createdMs: Long) {
        val chunks = arrayOfNulls<ByteArray>(total)
        var receivedCount = 0
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val roomsByMailbox = ConcurrentHashMap<String, RoomEntry>()
    private val nearbyByMailbox = ConcurrentHashMap<String, PeerEntry>()
    private val reassembly = ConcurrentHashMap<String, ReassemblySlot>()
    private val sendQueue = LinkedBlockingQueue<OutboundMsg>(16)
    private val msgIdSeq = AtomicInteger(1)
    private val running = AtomicBoolean(false)
    private val senderStarted = AtomicBoolean(false)
    @Volatile private var foregroundMode = true
    @Volatile private var advPage = 0
    @Volatile private var lastReportedNearby: Set<String> = emptySet()

    private var btManager: BluetoothManager? = null
    private var btAdapter: BluetoothAdapter? = null
    private var gattServer: BluetoothGattServer? = null
    private var advertiser: BluetoothLeAdvertiser? = null
    private var scanner: BluetoothLeScanner? = null
    private var advertisingActive = false
    private var scanningActive = false

    private val sweepRunnable = object : Runnable {
        override fun run() {
            if (!running.get()) return
            val now = System.currentTimeMillis()
            var removed = false
            for ((mb, peer) in nearbyByMailbox.entries) {
                if (now - peer.lastSeenMs > PEER_TTL_MS) {
                    nearbyByMailbox.remove(mb)
                    removed = true
                }
            }
            for ((k, slot) in reassembly.entries) {
                if (now - slot.createdMs > 30_000L) reassembly.remove(k)
            }
            if (removed) emitNearbyIfChanged()
            mainHandler.postDelayed(this, SWEEP_INTERVAL_MS)
        }
    }

    private val advRotateRunnable = object : Runnable {
        override fun run() {
            if (!running.get()) return
            if (roomsByMailbox.isNotEmpty()) {
                advPage = (advPage + 1) and 0x7FFF
                restartAdvertising()
            }
            mainHandler.postDelayed(this, ADV_ROTATE_INTERVAL_MS)
        }
    }

    fun isSupported(): Boolean {
        return try {
            context.packageManager.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE)
        } catch (_: Throwable) {
            false
        }
    }

    fun isBluetoothEnabled(): Boolean {
        return try {
            val mgr = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
            mgr?.adapter?.isEnabled == true
        } catch (_: Throwable) {
            false
        }
    }

    fun hasPermissions(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            context.checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED &&
                context.checkSelfPermission(Manifest.permission.BLUETOOTH_ADVERTISE) == PackageManager.PERMISSION_GRANTED &&
                context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    fun requiredPermissions(): Array<String> {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            arrayOf(
                Manifest.permission.BLUETOOTH_SCAN,
                Manifest.permission.BLUETOOTH_ADVERTISE,
                Manifest.permission.BLUETOOTH_CONNECT
            )
        } else {
            arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
        }
    }

    fun getStatusJson(): String {
        val sup = isSupported()
        val en = isBluetoothEnabled()
        val perm = hasPermissions()
        val act = running.get() && en && perm
        return "{\"supported\":$sup,\"enabled\":$en,\"permitted\":$perm,\"active\":$act,\"nearbyCount\":${nearbyByMailbox.size}}"
    }

    fun getNearbyRoomIds(): List<String> {
        val now = System.currentTimeMillis()
        return nearbyByMailbox.values
            .filter { now - it.lastSeenMs <= PEER_TTL_MS }
            .map { it.roomId }
            .distinct()
    }

    fun updateRooms(mailboxToRoomId: Map<String, String>) {
        roomsByMailbox.clear()
        for ((mb, rid) in mailboxToRoomId) {
            if (mb.isNotBlank() && rid.isNotBlank()) {
                roomsByMailbox[mb] = RoomEntry(rid, mb)
            }
        }
        // Drop nearby peers for deleted rooms
        for (mb in nearbyByMailbox.keys.toList()) {
            if (!roomsByMailbox.containsKey(mb)) nearbyByMailbox.remove(mb)
        }
        emitNearbyIfChanged()
        if (running.get()) {
            mainHandler.post { restartAdvertising() }
        } else if (roomsByMailbox.isNotEmpty()) {
            start(foregroundMode)
        }
    }

    @SuppressLint("MissingPermission")
    fun start(foreground: Boolean = true) {
        foregroundMode = foreground
        if (!isSupported() || !isBluetoothEnabled() || !hasPermissions()) return
        btManager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
        btAdapter = btManager?.adapter
        if (btAdapter == null || btAdapter?.isEnabled != true) return

        ensureSenderThread()
        val alreadyRunning = running.getAndSet(true)
        mainHandler.post {
            if (!alreadyRunning) {
                openGattServerLocked()
                startScanningLocked()
                mainHandler.removeCallbacks(sweepRunnable)
                mainHandler.postDelayed(sweepRunnable, SWEEP_INTERVAL_MS)
                mainHandler.removeCallbacks(advRotateRunnable)
                mainHandler.postDelayed(advRotateRunnable, ADV_ROTATE_INTERVAL_MS)
            }
            restartAdvertising()
        }
    }

    fun setForegroundMode(foreground: Boolean) {
        if (foregroundMode == foreground) return
        foregroundMode = foreground
        if (running.get()) {
            mainHandler.post { restartAdvertising() }
        }
    }

    @SuppressLint("MissingPermission")
    fun stop() {
        running.set(false)
        mainHandler.removeCallbacks(sweepRunnable)
        mainHandler.removeCallbacks(advRotateRunnable)
        mainHandler.post {
            stopAdvertisingLocked()
            stopScanningLocked()
            try { gattServer?.close() } catch (_: Throwable) {}
            gattServer = null
        }
    }

    fun sendBlob(mailboxId: String, blob: String): Boolean {
        if (!running.get() || !hasPermissions() || !isBluetoothEnabled()) return false
        val peer = nearbyByMailbox[mailboxId] ?: return false
        if (System.currentTimeMillis() - peer.lastSeenMs > PEER_TTL_MS) return false
        val payload = "$mailboxId\n$blob".toByteArray(Charsets.UTF_8)
        if (payload.size > MAX_BLE_PAYLOAD_BYTES) return false
        return sendQueue.offer(OutboundMsg(peer.device, mailboxId, payload))
    }

    private fun computeRoomTag(mailboxId: String, bucket: Long): ByteArray {
        val md = MessageDigest.getInstance("SHA-256")
        val full = md.digest("GT_BLE_V1:$mailboxId:$bucket".toByteArray(Charsets.UTF_8))
        return full.copyOfRange(0, TAG_BYTES)
    }

    private fun tagHex(bytes: ByteArray, offset: Int = 0): String {
        val sb = StringBuilder(TAG_BYTES * 2)
        for (i in 0 until TAG_BYTES) {
            val v = bytes[offset + i].toInt() and 0xFF
            sb.append(Character.forDigit(v ushr 4, 16))
            sb.append(Character.forDigit(v and 0x0F, 16))
        }
        return sb.toString()
    }

    private fun emitNearbyIfChanged() {
        val cur = getNearbyRoomIds().toSet()
        if (cur != lastReportedNearby) {
            lastReportedNearby = cur
            onNearbyChanged(cur.toList())
        }
    }

    @SuppressLint("MissingPermission")
    private fun openGattServerLocked() {
        if (gattServer != null) return
        try {
            val mgr = btManager ?: return
            val server = mgr.openGattServer(context, gattServerCallback) ?: return
            val service = BluetoothGattService(SERVICE_UUID, BluetoothGattService.SERVICE_TYPE_PRIMARY)
            // Unpaired write characteristic: security is enforced end-to-end by GroundTalk AES-256-GCM + FS Ratchet
            val inboxChar = BluetoothGattCharacteristic(
                CHAR_INBOX_UUID,
                BluetoothGattCharacteristic.PROPERTY_WRITE or BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE,
                BluetoothGattCharacteristic.PERMISSION_WRITE
            )
            service.addCharacteristic(inboxChar)
            server.addService(service)
            gattServer = server
        } catch (_: Throwable) {}
    }

    private val gattServerCallback = object : BluetoothGattServerCallback() {
        @SuppressLint("MissingPermission")
        override fun onCharacteristicWriteRequest(
            device: BluetoothDevice?,
            requestId: Int,
            characteristic: BluetoothGattCharacteristic?,
            preparedWrite: Boolean,
            responseNeeded: Boolean,
            offset: Int,
            value: ByteArray?
        ) {
            if (responseNeeded) {
                try {
                    gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, null)
                } catch (_: Throwable) {}
            }
            if (characteristic?.uuid != CHAR_INBOX_UUID || value == null || value.size <= FRAME_HDR_BYTES) return
            if (value[0] != FRAME_MAGIC_0 || value[1] != FRAME_MAGIC_1) return

            val msgId = ((value[2].toInt() and 0xFF) shl 8) or (value[3].toInt() and 0xFF)
            val idx = ((value[4].toInt() and 0xFF) shl 8) or (value[5].toInt() and 0xFF)
            val total = ((value[6].toInt() and 0xFF) shl 8) or (value[7].toInt() and 0xFF)
            if (total <= 0 || total > 2048 || idx < 0 || idx >= total) return

            val slotKey = "${device?.address ?: "p"}:$msgId"
            if (reassembly.size >= MAX_REASSEMBLY_SLOTS && !reassembly.containsKey(slotKey)) {
                val oldest = reassembly.entries.minByOrNull { it.value.createdMs }?.key
                if (oldest != null) reassembly.remove(oldest)
            }
            val slot = reassembly.getOrPut(slotKey) { ReassemblySlot(total, System.currentTimeMillis()) }
            if (slot.total != total) {
                reassembly.remove(slotKey)
                return
            }
            if (slot.chunks[idx] == null) {
                slot.chunks[idx] = value.copyOfRange(FRAME_HDR_BYTES, value.size)
                slot.receivedCount += 1
            }
            if (slot.receivedCount == slot.total) {
                reassembly.remove(slotKey)
                val out = ByteArrayOutputStream()
                var totalBytes = 0
                for (part in slot.chunks) {
                    if (part == null) return
                    totalBytes += part.size
                    if (totalBytes > MAX_BLE_PAYLOAD_BYTES) return
                    out.write(part)
                }
                val text = out.toString(Charsets.UTF_8.name())
                val nl = text.indexOf('\n')
                if (nl > 0 && nl < text.length - 1) {
                    val mbId = text.substring(0, nl)
                    val blob = text.substring(nl + 1)
                    // Refresh peer presence if we recognize this room!
                    val entry = roomsByMailbox[mbId]
                    if (entry != null && device != null) {
                        nearbyByMailbox[mbId] = PeerEntry(device, entry.roomId, mbId, -55, System.currentTimeMillis())
                        emitNearbyIfChanged()
                    }
                    onBlobReceived(mbId, blob)
                }
            }
        }
    }

    @SuppressLint("MissingPermission")
    private fun restartAdvertising() {
        stopAdvertisingLocked()
        if (!running.get() || roomsByMailbox.isEmpty() || !isBluetoothEnabled() || !hasPermissions()) return
        try {
            val adv = btAdapter?.bluetoothLeAdvertiser ?: return
            advertiser = adv
            val allRooms = roomsByMailbox.values.toList()
            val pageCount = (allRooms.size + MAX_TAGS_PER_ADV - 1) / MAX_TAGS_PER_ADV
            val startIdx = (advPage % pageCount) * MAX_TAGS_PER_ADV
            val slice = allRooms.subList(startIdx, minOf(startIdx + MAX_TAGS_PER_ADV, allRooms.size))
            val bucket = System.currentTimeMillis() / 1000L / BUCKET_SEC
            val packed = ByteArray(slice.size * TAG_BYTES)
            for (i in slice.indices) {
                val tag = computeRoomTag(slice[i].mailboxId, bucket)
                System.arraycopy(tag, 0, packed, i * TAG_BYTES, TAG_BYTES)
            }

            val settings = AdvertiseSettings.Builder()
                .setAdvertiseMode(
                    if (foregroundMode) AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY
                    else AdvertiseSettings.ADVERTISE_MODE_LOW_POWER
                )
                .setConnectable(true)
                .setTimeout(0)
                .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_HIGH)
                .build()

            val advData = AdvertiseData.Builder()
                .setIncludeDeviceName(false)
                .setIncludeTxPowerLevel(false)
                .addServiceUuid(ParcelUuid(SERVICE_UUID))
                .build()

            val scanResp = AdvertiseData.Builder()
                .setIncludeDeviceName(false)
                .setIncludeTxPowerLevel(false)
                .addServiceData(BEACON_DATA_UUID, packed)
                .build()

            adv.startAdvertising(settings, advData, scanResp, advertiseCallback)
            advertisingActive = true
        } catch (_: Throwable) {}
    }

    @SuppressLint("MissingPermission")
    private fun stopAdvertisingLocked() {
        if (!advertisingActive) return
        advertisingActive = false
        try { advertiser?.stopAdvertising(advertiseCallback) } catch (_: Throwable) {}
    }

    private val advertiseCallback = object : AdvertiseCallback() {
        override fun onStartFailure(errorCode: Int) {
            advertisingActive = false
        }
    }

    @SuppressLint("MissingPermission")
    private fun startScanningLocked() {
        if (scanningActive || !isBluetoothEnabled() || !hasPermissions()) return
        try {
            val sc = btAdapter?.bluetoothLeScanner ?: return
            scanner = sc
            val filter = ScanFilter.Builder()
                .setServiceUuid(ParcelUuid(SERVICE_UUID))
                .build()
            val settings = ScanSettings.Builder()
                .setScanMode(ScanSettings.SCAN_MODE_BALANCED)
                .build()
            sc.startScan(listOf(filter), settings, scanCallback)
            scanningActive = true
        } catch (_: Throwable) {}
    }

    @SuppressLint("MissingPermission")
    private fun stopScanningLocked() {
        if (!scanningActive) return
        scanningActive = false
        try { scanner?.stopScan(scanCallback) } catch (_: Throwable) {}
    }

    private val scanCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult?) {
            if (result == null || roomsByMailbox.isEmpty()) return
            val data = result.scanRecord?.getServiceData(BEACON_DATA_UUID) ?: return
            if (data.size < TAG_BYTES) return
            val device = result.device ?: return
            val now = System.currentTimeMillis()
            val bucket = now / 1000L / BUCKET_SEC

            // Build lookup for our active rooms across [bucket-1, bucket, bucket+1] (±5 min clock tolerance)
            val tagLookup = HashMap<String, RoomEntry>(roomsByMailbox.size * 3)
            for (entry in roomsByMailbox.values) {
                for (b in (bucket - 1)..(bucket + 1)) {
                    tagLookup[tagHex(computeRoomTag(entry.mailboxId, b))] = entry
                }
            }

            var matchedAny = false
            var pos = 0
            while (pos + TAG_BYTES <= data.size) {
                val hex = tagHex(data, pos)
                val entry = tagLookup[hex]
                if (entry != null) {
                    nearbyByMailbox[entry.mailboxId] = PeerEntry(device, entry.roomId, entry.mailboxId, result.rssi, now)
                    matchedAny = true
                }
                pos += TAG_BYTES
            }
            if (matchedAny) emitNearbyIfChanged()
        }
    }

    private fun ensureSenderThread() {
        if (senderStarted.getAndSet(true)) return
        Thread({
            while (true) {
                try {
                    val msg = sendQueue.take()
                    transmitChunkedOverGatt(msg)
                } catch (_: InterruptedException) {
                    break
                } catch (_: Throwable) {}
            }
        }, "gt-ble-tx").apply {
            isDaemon = true
            start()
        }
    }

    @SuppressLint("MissingPermission")
    private fun transmitChunkedOverGatt(msg: OutboundMsg) {
        if (!hasPermissions() || !isBluetoothEnabled()) return
        val doneLatch = CountDownLatch(1)
        val msgId = msgIdSeq.incrementAndGet() and 0xFFFF
        var gattRef: BluetoothGatt? = null

        val cb = object : BluetoothGattCallback() {
            private var inboxChar: BluetoothGattCharacteristic? = null
            private var chunkPayloadBytes = 12 // safe default for MTU 23 (23 - 3 - 8)
            private var totalChunks = 1
            private var nextIdx = 0

            override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
                if (status != BluetoothGatt.GATT_SUCCESS || newState == BluetoothProfile.STATE_DISCONNECTED) {
                    try { gatt.close() } catch (_: Throwable) {}
                    doneLatch.countDown()
                    return
                }
                if (newState == BluetoothProfile.STATE_CONNECTED) {
                    try {
                        if (!gatt.requestMtu(517)) gatt.discoverServices()
                    } catch (_: Throwable) {
                        try { gatt.discoverServices() } catch (_: Throwable) { doneLatch.countDown() }
                    }
                }
            }

            override fun onMtuChanged(gatt: BluetoothGatt, mtu: Int, status: Int) {
                if (status == BluetoothGatt.GATT_SUCCESS && mtu > 23) {
                    chunkPayloadBytes = maxOf(12, minOf(480, mtu - 3 - FRAME_HDR_BYTES))
                }
                try { gatt.discoverServices() } catch (_: Throwable) { doneLatch.countDown() }
            }

            override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
                if (status != BluetoothGatt.GATT_SUCCESS) {
                    try { gatt.disconnect() } catch (_: Throwable) {}
                    doneLatch.countDown()
                    return
                }
                val ch = gatt.getService(SERVICE_UUID)?.getCharacteristic(CHAR_INBOX_UUID)
                if (ch == null) {
                    try { gatt.disconnect() } catch (_: Throwable) {}
                    doneLatch.countDown()
                    return
                }
                inboxChar = ch
                totalChunks = (msg.payload.size + chunkPayloadBytes - 1) / chunkPayloadBytes
                nextIdx = 0
                sendNextChunk(gatt)
            }

            override fun onCharacteristicWrite(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) {
                if (status != BluetoothGatt.GATT_SUCCESS || nextIdx >= totalChunks) {
                    try { gatt.disconnect() } catch (_: Throwable) {}
                    doneLatch.countDown()
                    return
                }
                sendNextChunk(gatt)
            }

            private fun sendNextChunk(gatt: BluetoothGatt) {
                val ch = inboxChar ?: run { doneLatch.countDown(); return }
                val idx = nextIdx++
                val start = idx * chunkPayloadBytes
                val end = minOf(msg.payload.size, start + chunkPayloadBytes)
                val len = end - start
                val frame = ByteArray(FRAME_HDR_BYTES + len)
                frame[0] = FRAME_MAGIC_0
                frame[1] = FRAME_MAGIC_1
                frame[2] = ((msgId ushr 8) and 0xFF).toByte()
                frame[3] = (msgId and 0xFF).toByte()
                frame[4] = ((idx ushr 8) and 0xFF).toByte()
                frame[5] = (idx and 0xFF).toByte()
                frame[6] = ((totalChunks ushr 8) and 0xFF).toByte()
                frame[7] = (totalChunks and 0xFF).toByte()
                System.arraycopy(msg.payload, start, frame, FRAME_HDR_BYTES, len)

                val ok = try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        gatt.writeCharacteristic(ch, frame, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) == 0
                    } else {
                        @Suppress("DEPRECATION")
                        ch.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                        @Suppress("DEPRECATION")
                        ch.value = frame
                        @Suppress("DEPRECATION")
                        gatt.writeCharacteristic(ch)
                    }
                } catch (_: Throwable) {
                    false
                }
                if (!ok) {
                    try { gatt.disconnect() } catch (_: Throwable) {}
                    doneLatch.countDown()
                }
            }
        }

        try {
            gattRef = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                msg.device.connectGatt(context, false, cb, BluetoothDevice.TRANSPORT_LE)
            } else {
                msg.device.connectGatt(context, false, cb)
            }
            if (gattRef == null) return
            doneLatch.await(12, TimeUnit.SECONDS)
        } catch (_: Throwable) {
        } finally {
            try { gattRef?.close() } catch (_: Throwable) {}
        }
    }
}
