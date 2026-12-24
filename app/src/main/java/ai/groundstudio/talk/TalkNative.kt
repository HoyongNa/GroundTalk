package ai.groundstudio.talk

object TalkNative {
    const val ROLE_UI_120HZ = 0
    const val ROLE_AUDIO_RT = 1
    const val ROLE_MEDIA_CRYPTO = 2
    const val ROLE_IO_NET = 3

    var loaded: Boolean = false
        private set

    init {
        try {
            System.loadLibrary("gs_talk_core")
            loaded = selfTest() == 1
        } catch (_: Throwable) {
            loaded = false
        }
    }

    fun pinSafe(role: Int) {
        if (!loaded) return
        try { pinCurrentThread(role) } catch (_: Throwable) {}
    }

    external fun verifyNfcPresence(rttUs: Double, burned: Int): Int
    external fun selfTest(): Int
    external fun pinCurrentThread(role: Int): Int
    external fun getTopologyJson(): String
}
