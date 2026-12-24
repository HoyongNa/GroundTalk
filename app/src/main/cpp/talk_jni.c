#define _GNU_SOURCE
#include <jni.h>
#include <math.h>
#include <sched.h>
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include <sys/resource.h>
#include <unistd.h>
#include "gs_talk_core.h"

/* ── 0-GC C11 3-State Singer CA-Kalman Observer + Dual OLED VSync Lead Compensator ── */
#define GS_OBS_SLOTS        4
#define GS_OBS_TAU_A        0.055
#define GS_OBS_R_BASE       0.55
#define GS_OBS_Q_REST       1.5e6
#define GS_OBS_Q_MANEUVER   9.0e8
#define GS_OBS_GATE_NIS     36.0
#define GS_OBS_GATE_MIN_PX  18.0
#define GS_OBS_LEAD_MAX_S   0.010
#define GS_OBS_LEAD_MAX_PX  42.0
#define GS_OBS_VEL_LO       75.0
#define GS_OBS_VEL_HI       205.0

typedef struct {
    int32_t  initialized;
    int32_t  consec_outliers;
    uint32_t step_count;
    double   p_hat, v_hat, a_hat;
    double   p00, p01, p02, p11, p12, p22;
} GsTalkObsSlot;

static GsTalkObsSlot g_talk_obs[GS_OBS_SLOTS];

static inline double obs_clamp_d(double v, double lo, double hi) {
    return v < lo ? lo : (v > hi ? hi : v);
}

static void talk_obs_reset_slot(int slot) {
    if (slot < 0 || slot >= GS_OBS_SLOTS) return;
    memset(&g_talk_obs[slot], 0, sizeof(GsTalkObsSlot));
}

static double talk_obs_step_slot(
    int slot, double z_px, double dt_sec, double lead_sec,
    double p_min, double p_max, double out5[5]
) {
    const double z = obs_clamp_d(z_px, p_min, p_max);
    if (slot < 0 || slot >= GS_OBS_SLOTS) return z;
    GsTalkObsSlot *obs = &g_talk_obs[slot];
    if (!obs->initialized) {
        obs->initialized = 1;
        obs->consec_outliers = 0;
        obs->step_count = 1u;
        obs->p_hat = z; obs->v_hat = 0.0; obs->a_hat = 0.0;
        obs->p00 = 1.0; obs->p01 = 0.0; obs->p02 = 0.0;
        obs->p11 = 2.0e5; obs->p12 = 0.0; obs->p22 = 1.0e7;
        if (out5) { out5[0] = z; out5[1] = 0.0; out5[2] = 0.0; out5[3] = 0.0; out5[4] = 0.0; }
        return z;
    }
    const double dt = obs_clamp_d(dt_sec, 0.0005, 0.05);
    if (obs->step_count == 1u) {
        obs->v_hat = obs_clamp_d((z - obs->p_hat) / dt, -16000.0, 16000.0);
        obs->p_hat = z; obs->a_hat = 0.0; obs->step_count = 2u;
        if (out5) { out5[0] = z; out5[1] = obs->v_hat; out5[2] = 0.0; out5[3] = 0.0; out5[4] = 0.0; }
        return z;
    }
    const double dt2 = dt * dt, dt3 = dt2 * dt, dt4 = dt3 * dt, dt5 = dt4 * dt;
    const double alpha_a = exp(-dt / GS_OBS_TAU_A);
    const double pp = obs->p_hat + obs->v_hat * dt + 0.5 * obs->a_hat * dt2;
    const double pv = obs->v_hat + obs->a_hat * dt;
    const double pa = alpha_a * obs->a_hat;
    const double innov = z - pp;
    const double abs_in = fabs(innov);
    const double man = obs_clamp_d((abs_in - 1.2) / 10.0, 0.0, 1.0);
    const double q_j = GS_OBS_Q_REST + (GS_OBS_Q_MANEUVER - GS_OBS_Q_REST) * man * man;
    const double m00 = obs->p00 + dt * obs->p01 + 0.5 * dt2 * obs->p02;
    const double m01 = obs->p01 + dt * obs->p11 + 0.5 * dt2 * obs->p12;
    const double m02 = obs->p02 + dt * obs->p12 + 0.5 * dt2 * obs->p22;
    const double m11 = obs->p11 + dt * obs->p12;
    const double m12 = obs->p12 + dt * obs->p22;
    const double np00 = m00 + dt * m01 + 0.5 * dt2 * m02 + q_j * (dt5 * 0.05);
    const double np01 = m01 + dt * m11 + 0.5 * dt2 * m12 + q_j * (dt4 * 0.125);
    const double np02 = alpha_a * m02 + q_j * (dt3 / 6.0);
    const double np11 = m11 + dt * m12 + q_j * (dt3 / 3.0);
    const double np12 = alpha_a * m12 + q_j * (dt2 * 0.5);
    const double np22 = alpha_a * alpha_a * obs->p22 + q_j * dt;
    const double s_base = (np00 + GS_OBS_R_BASE) > 1.0e-6 ? (np00 + GS_OBS_R_BASE) : 1.0e-6;
    const double nis = (innov * innov) / s_base;
    double r_eff = GS_OBS_R_BASE;
    if (obs->step_count >= 4u && nis > GS_OBS_GATE_NIS && abs_in > GS_OBS_GATE_MIN_PX && obs->consec_outliers == 0) {
        r_eff = GS_OBS_R_BASE * (nis / 4.0);
        obs->consec_outliers = 1;
    } else {
        obs->consec_outliers = 0;
    }
    const double s_inv = 1.0 / ((np00 + r_eff) > 1.0e-6 ? (np00 + r_eff) : 1.0e-6);
    const double k0 = np00 * s_inv, k1 = np01 * s_inv, k2 = np02 * s_inv;
    obs->p_hat = obs_clamp_d(pp + k0 * innov, p_min, p_max);
    obs->v_hat = obs_clamp_d(pv + k1 * innov, -16000.0, 16000.0);
    obs->a_hat = obs_clamp_d(pa + k2 * innov, -16000.0, 16000.0);
    obs->p00 = (1.0 - k0) * np00; if (obs->p00 < 1.0e-5) obs->p00 = 1.0e-5;
    obs->p01 = (1.0 - k0) * np01; obs->p02 = (1.0 - k0) * np02;
    obs->p11 = np11 - k1 * np01; if (obs->p11 < 1.0e-4) obs->p11 = 1.0e-4;
    obs->p12 = np12 - k1 * np02;
    obs->p22 = np22 - k2 * np02; if (obs->p22 < 1.0e-3) obs->p22 = 1.0e-3;
    obs->step_count += 1u;
    const double v_abs = fabs(obs->v_hat);
    double gate = 0.0;
    if (v_abs >= GS_OBS_VEL_HI) gate = 1.0;
    else if (v_abs > GS_OBS_VEL_LO) {
        const double u = (v_abs - GS_OBS_VEL_LO) / (GS_OBS_VEL_HI - GS_OBS_VEL_LO);
        gate = u * u * (3.0 - 2.0 * u);
    }
    const double eff_lead = obs_clamp_d(lead_sec, 0.0, GS_OBS_LEAD_MAX_S) * gate;
    const double lead_shift = obs_clamp_d(
        obs->v_hat * eff_lead + 0.35 * obs->a_hat * eff_lead * eff_lead,
        -GS_OBS_LEAD_MAX_PX, GS_OBS_LEAD_MAX_PX
    );
    const double pred = obs_clamp_d(obs->p_hat + lead_shift, p_min, p_max);
    if (out5) {
        out5[0] = pred; out5[1] = obs->v_hat; out5[2] = obs->a_hat;
        out5[3] = eff_lead * 1000.0; out5[4] = nis;
    }
    return pred;
}

static double talk_predict_phase_lead_px(
    double p_next, double v_next, double a_next,
    double target_p, double dir, double p_min, double p_max, double lead_sec
) {
    const double p_base = obs_clamp_d(p_next, p_min, p_max);
    const double dt_lead = obs_clamp_d(lead_sec, 0.0, GS_OBS_LEAD_MAX_S);
    if (dt_lead <= 1.0e-6 || fabs(v_next) < 25.0) return p_base;
    double p_pred = obs_clamp_d(p_base + v_next * dt_lead + 0.5 * a_next * dt_lead * dt_lead, p_min, p_max);
    if (dir > 0.0) {
        const double hi = target_p < p_max ? target_p : p_max;
        if (p_pred < p_base) p_pred = p_base;
        if (p_pred > hi) p_pred = hi;
    } else if (dir < 0.0) {
        const double lo = target_p > p_min ? target_p : p_min;
        if (p_pred > p_base) p_pred = p_base;
        if (p_pred < lo) p_pred = lo;
    }
    return p_pred;
}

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
    if (seal_talk_message(&a, msg, 11, 0u, &hdr, c) != 0) return 0;
    /* Verify C11 3-State Singer CA-Kalman Observer Mahalanobis spike gate + monotonic lead */
    talk_obs_reset_slot(3);
    double out5[5] = {0};
    for (int i = 0; i < 10; ++i) talk_obs_step_slot(3, 300.0, 1.0 / 240.0, 0.0072, 0.0, 1000.0, out5);
    double sp = talk_obs_step_slot(3, 335.0, 1.0 / 240.0, 0.0072, 0.0, 1000.0, out5);
    talk_obs_reset_slot(3);
    if (fabs(sp - 300.0) > 1.0) return 0;
    if (talk_predict_phase_lead_px(498.0, 1200.0, -5000.0, 500.0, 1.0, 0.0, 1000.0, 0.0072) > 500.0) return 0;
    return 1;
}

JNIEXPORT void JNICALL
Java_ai_groundstudio_talk_TalkNative_uiObsReset(JNIEnv *env, jclass clazz, jint slot) {
    (void)env;
    (void)clazz;
    talk_obs_reset_slot((int)slot);
}

JNIEXPORT jdouble JNICALL
Java_ai_groundstudio_talk_TalkNative_uiObsStep(
    JNIEnv *env, jclass clazz, jint slot, jdouble zPx, jdouble dtSec,
    jdouble leadSec, jdouble pMin, jdouble pMax, jdoubleArray out5Arr
) {
    (void)clazz;
    double out5[5] = {0};
    double pred = talk_obs_step_slot((int)slot, (double)zPx, (double)dtSec, (double)leadSec, (double)pMin, (double)pMax, out5);
    if (out5Arr != NULL && (*env)->GetArrayLength(env, out5Arr) >= 5) {
        (*env)->SetDoubleArrayRegion(env, out5Arr, 0, 5, out5);
    }
    return (jdouble)pred;
}

JNIEXPORT jdouble JNICALL
Java_ai_groundstudio_talk_TalkNative_predictPhaseLeadPx(
    JNIEnv *env, jclass clazz, jdouble pNext, jdouble vNext, jdouble aNext,
    jdouble targetP, jdouble dir, jdouble pMin, jdouble pMax, jdouble leadSec
) {
    (void)env;
    (void)clazz;
    return (jdouble)talk_predict_phase_lead_px(
        (double)pNext, (double)vNext, (double)aNext,
        (double)targetP, (double)dir, (double)pMin, (double)pMax, (double)leadSec
    );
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
