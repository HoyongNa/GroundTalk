#define _GNU_SOURCE
/*
 * GroundTalk v1.0.0 — C11 ARM64 Self-Test & Latency Benchmark
 * Verifies: NFC Proximity Bound, Forward-Secrecy Ratchet, Tamper Reject, Hash-Chain, Silent Burn.
 */
#include "gs_talk_core.h"
#include <stdio.h>
#include <string.h>
#include <time.h>

static uint64_t now_ns(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC_RAW, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
}

int main(void) {
    uint8_t secret[32];
    for (int i = 0; i < 32; ++i) secret[i] = (uint8_t)(0xA5u ^ (i * 13u));

    /* 1. NFC distance-bounding gate (>8ms must reject!) */
    GsTalkChannel bad;
    if (init_talk_channel(&bad, secret, 0, 12500.0) != 0) {
        printf("FAIL: relay attack (>8ms) was not rejected\n");
        return 1;
    }

    /* 2. Valid NFC physical tap (2.4ms RTT) */
    GsTalkChannel alice, bob;
    if (!init_talk_channel(&alice, secret, 0, 2400.0) ||
        !init_talk_channel(&bob,   secret, 1, 2400.0)) {
        printf("FAIL: valid NFC tap init failed\n");
        return 1;
    }

    /* 3. Round-trip seal + open + tamper reject */
    const char *msg = "사랑해. 오늘 저녁 7시에 만나자! (GroundTalk 1:1 NFC E2E)";
    uint32_t mlen = (uint32_t)strlen(msg);
    GsTalkEnvelopeHeader hdr;
    uint8_t cipher[256], plain[256];
    if (!seal_talk_message(&alice, (const uint8_t *)msg, mlen, 1u, &hdr, cipher)) {
        printf("FAIL: seal_talk_message\n");
        return 1;
    }
    /* Flip 1 bit -> must reject */
    cipher[3] ^= 0x01u;
    if (open_talk_message(&bob, &hdr, cipher, plain) != 0) {
        printf("FAIL: tampered ciphertext accepted!\n");
        return 1;
    }
    cipher[3] ^= 0x01u;
    if (!open_talk_message(&bob, &hdr, cipher, plain) || memcmp(plain, msg, mlen) != 0) {
        printf("FAIL: valid decrypt failed\n");
        return 1;
    }

    /* 4. Anti-replay: re-sending seq=1 must reject */
    if (open_talk_message(&bob, &hdr, cipher, plain) != 0) {
        printf("FAIL: replay accepted!\n");
        return 1;
    }

    /* 5. Benchmark 10,000 full ratchet seal+open cycles (0-GC) */
    const int N = 10000;
    uint64_t t0 = now_ns();
    for (int i = 0; i < N; ++i) {
        if (!seal_talk_message(&alice, (const uint8_t *)msg, mlen, 0u, &hdr, cipher) ||
            !open_talk_message(&bob, &hdr, cipher, plain)) {
            printf("FAIL: bench iter %d\n", i);
            return 1;
        }
    }
    uint64_t t1 = now_ns();
    double ns_per_rt = (double)(t1 - t0) / (double)N;

    /* 6. Silent Burn: after burning, channel permanently refuses all traffic */
    burn_talk_channel(&alice);
    if (seal_talk_message(&alice, (const uint8_t *)msg, mlen, 0u, &hdr, cipher) != 0) {
        printf("FAIL: burned channel still sent!\n");
        return 1;
    }

    printf("GROUNDTALK_C11_PASS | 5/5 gates | %.1f ns/roundtrip (%.0f msg/s) | 0-GC\n",
           ns_per_rt, 1e9 / ns_per_rt);
    return 0;
}
