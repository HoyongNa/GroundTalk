#include <jni.h>
#include "gs_talk_core.h"

JNIEXPORT jint JNICALL
Java_ai_groundstudio_talk_TalkNative_verifyNfcPresence(JNIEnv *env, jclass clazz, jdouble rttUs, jint burned) {
    (void)env;
    (void)clazz;
    return (jint)verify_nfc_presence((double)rttUs, (int32_t)burned);
}

JNIEXPORT jint JNICALL
Java_ai_groundstudio_talk_TalkNative_selfTest(JNIEnv *env, jclass clazz) {
    (void)env;
    (void)clazz;
    uint8_t sec[32];
    for (int i = 0; i < 32; ++i) sec[i] = (uint8_t)(0x5Au ^ (i * 7u));
    GsTalkChannel a, b;
    if (!init_talk_channel(&a, sec, 0, 2200.0)) return 0;
    if (!init_talk_channel(&b, sec, 1, 2200.0)) return 0;
    const uint8_t msg[12] = "GROUNDTALK!";
    GsTalkEnvelopeHeader hdr;
    uint8_t c[16], p[16];
    if (!seal_talk_message(&a, msg, 11, 1u, &hdr, c)) return 0;
    if (!open_talk_message(&b, &hdr, c, p)) return 0;
    burn_talk_channel(&a);
    return (seal_talk_message(&a, msg, 11, 0u, &hdr, c) == 0) ? 1 : 0;
}
