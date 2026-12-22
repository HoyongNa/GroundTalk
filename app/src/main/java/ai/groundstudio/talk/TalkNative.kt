package ai.groundstudio.talk

object TalkNative {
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

    external fun verifyNfcPresence(rttUs: Double, burned: Int): Int
    external fun selfTest(): Int
}
