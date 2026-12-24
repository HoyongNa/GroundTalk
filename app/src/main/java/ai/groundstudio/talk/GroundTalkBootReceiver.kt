package ai.groundstudio.talk

import android.bluetooth.BluetoothAdapter
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * GroundTalk v3.25.0 — Zero-Touch Auto-Discovery Receiver.
 *
 * Automatically restarts the always-on GroundTalkBgService BLE & LAN mesh after:
 *   1. Device reboot (BOOT_COMPLETED)
 *   2. App update (MY_PACKAGE_REPLACED)
 *   3. Bluetooth adapter turned ON (ACTION_STATE_CHANGED)
 * so peers recognize each other immediately without manually opening GroundTalk first!
 */
class GroundTalkBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
        val ctx = context?.applicationContext ?: return
        val act = intent?.action ?: return
        when (act) {
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_MY_PACKAGE_REPLACED -> {
                if (GroundTalkBgService.hasPersistedRooms(ctx)) {
                    GroundTalkBgService.startMeshOnBoot(ctx)
                }
            }
            BluetoothAdapter.ACTION_STATE_CHANGED -> {
                val st = intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR)
                if (st == BluetoothAdapter.STATE_ON && GroundTalkBgService.hasPersistedRooms(ctx)) {
                    GroundTalkBgService.startMeshOnBoot(ctx)
                } else if (st == BluetoothAdapter.STATE_OFF) {
                    GroundTalkBgService.sharedBleMesh?.onBluetoothStateChanged(false)
                }
            }
        }
    }
}
