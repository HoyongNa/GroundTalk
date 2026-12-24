#define _GNU_SOURCE
#include <jni.h>
#include <sched.h>
#include <stdio.h>
#include <stdint.h>
#include <sys/resource.h>
#include <unistd.h>
#include "gs_talk_core.h"

/* ── 0-GC ARM64 Heterogeneous Core Topology & sched_setaffinity Pinning Engine ── */
#define GS_MAX_CPUS 32
static int g_topo_ready = 0;
static int g_num_cpus = 1;
static uint64_t g_prime_mask = 1ULL;
static uint64_t g_big_mask = 1ULL;
static uint64_t g_little_mask = 1ULL;

static long read_cpu_max_khz(int cpu) {
    char path[96];
    snprintf(path, sizeof(path), "/sys/devices/system/cpu/cpu%d/cpufreq/cpuinfo_max_freq", cpu);
    FILE *fp = fopen(path, "r");
    if (!fp) return 0;
    long khz = 0;
    if (fscanf(fp, "%ld", &khz) != 1) khz = 0;
    fclose(fp);
    return khz;
}

static void probe_topology_once(void) {
    if (g_topo_ready) return;
    long n = sysconf(_SC_NPROCESSORS_CONF);
    if (n < 1) n = 1;
    if (n > GS_MAX_CPUS) n = GS_MAX_CPUS;
    g_num_cpus = (int)n;

    long freqs[GS_MAX_CPUS];
    long max_f = 0;
    long min_f = 0;
    for (int i = 0; i < g_num_cpus; ++i) {
        freqs[i] = read_cpu_max_khz(i);
        if (freqs[i] > 0) {
            if (freqs[i] > max_f) max_f = freqs[i];
            if (min_f == 0 || freqs[i] < min_f) min_f = freqs[i];
        }
    }

    uint64_t pm = 0, bm = 0, lm = 0;
    if (max_f > 0 && max_f > min_f + 200000L) {
        for (int i = 0; i < g_num_cpus; ++i) {
            uint64_t bit = 1ULL << i;
            if (freqs[i] >= max_f - 100000L) {
                pm |= bit;
                bm |= bit;
            } else if (freqs[i] > min_f + 250000L) {
                bm |= bit;
            } else {
                lm |= bit;
            }
        }
    } else {
        uint64_t all = (g_num_cpus >= 64) ? ~0ULL : ((1ULL << g_num_cpus) - 1ULL);
        pm = all;
        bm = all;
        lm = all;
    }
    if (pm == 0) pm = 1ULL << (g_num_cpus - 1);
    if (bm == 0) bm = pm;
    if (lm == 0) lm = 1ULL;
    g_prime_mask = pm;
    g_big_mask = bm;
    g_little_mask = lm;
    g_topo_ready = 1;
}

static int pin_mask_and_nice(uint64_t mask, int nice_val) {
    cpu_set_t set;
    CPU_ZERO(&set);
    for (int i = 0; i < g_num_cpus; ++i) {
        if ((mask >> i) & 1ULL) CPU_SET(i, &set);
    }
    int rc = sched_setaffinity(0, sizeof(set), &set);
    (void)setpriority(PRIO_PROCESS, 0, nice_val);
    return (rc == 0) ? 1 : 0;
}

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
    probe_topology_once();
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

JNIEXPORT jint JNICALL
Java_ai_groundstudio_talk_TalkNative_pinCurrentThread(JNIEnv *env, jclass clazz, jint role) {
    (void)env;
    (void)clazz;
    probe_topology_once();
    switch (role) {
        case 0: /* ROLE_UI_120HZ -> PRIME + BIG */
            return (jint)pin_mask_and_nice(g_prime_mask | g_big_mask, -10);
        case 1: /* ROLE_AUDIO_RT -> BIG */
            return (jint)pin_mask_and_nice(g_big_mask, -16);
        case 2: /* ROLE_MEDIA_CRYPTO -> BIG */
            return (jint)pin_mask_and_nice(g_big_mask, -4);
        case 3: /* ROLE_IO_NET -> LITTLE efficiency cluster */
        default:
            return (jint)pin_mask_and_nice(g_little_mask, 2);
    }
}

JNIEXPORT jstring JNICALL
Java_ai_groundstudio_talk_TalkNative_getTopologyJson(JNIEnv *env, jclass clazz) {
    (void)clazz;
    probe_topology_once();
    char buf[160];
    snprintf(
        buf,
        sizeof(buf),
        "{\"cpus\":%d,\"primeMask\":%llu,\"bigMask\":%llu,\"littleMask\":%llu}",
        g_num_cpus,
        (unsigned long long)g_prime_mask,
        (unsigned long long)g_big_mask,
        (unsigned long long)g_little_mask
    );
    return (*env)->NewStringUTF(env, buf);
}
