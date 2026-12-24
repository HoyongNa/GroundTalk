/*
 * GroundTalk v1.0.0 — 0-GC C11 Crypto Core
 * Implements:
 *   - SHA-256 + HMAC-SHA256 (FIPS 180-4 / RFC 2104, 0-GC)
 *   - ChaCha20 Stream Cipher (RFC 8439, 0-GC) + Encrypt-then-MAC (EtM HMAC-SHA256)
 *   - Symmetric Forward-Secrecy Key Ratchet (old chain keys immediately zeroed)
 *   - GroundPay-grade SHA-256 Hash-Chain Envelope (tamper-evident 1:1 agreements)
 *   - Physical NFC Proof-of-Presence Proximity Bound (<= 8.0ms RTT) + Silent Burn
 */
#include "gs_talk_core.h"
#include <string.h>

#define GS_TALK_MAGIC 0x47544B31u /* 'GTK1' */

/* ── Constant-time zeroize & compare ── */
void gs_talk_secure_zero(void *ptr, size_t len) {
    volatile uint8_t *p = (volatile uint8_t *)ptr;
    for (size_t i = 0; i < len; ++i) p[i] = 0;
}

static int ct_memeq(const uint8_t *a, const uint8_t *b, size_t n) {
    uint8_t diff = 0;
    for (size_t i = 0; i < n; ++i) diff |= (uint8_t)(a[i] ^ b[i]);
    return diff == 0;
}

/* ── Compact 0-GC SHA-256 ── */
typedef struct {
    uint32_t state[8];
    uint64_t bitlen;
    uint8_t  buf[64];
    size_t   buflen;
} Sha256Ctx;

static const uint32_t SHA256_K[64] = {
    0x428a2f98u,0x71374491u,0xb5c0fbcfu,0xe9b5dba5u,0x3956c25bu,0x59f111f1u,0x923f82a4u,0xab1c5ed5u,
    0xd807aa98u,0x12835b01u,0x243185beu,0x550c7dc3u,0x72be5d74u,0x80deb1feu,0x9bdc06a7u,0xc19bf174u,
    0xe49b69c1u,0xefbe4786u,0x0fc19dc6u,0x240ca1ccu,0x2de92c6fu,0x4a7484aau,0x5cb0a9dcu,0x76f988dau,
    0x983e5152u,0xa831c66du,0xb00327c8u,0xbf597fc7u,0xc6e00bf3u,0xd5a79147u,0x06ca6351u,0x14292967u,
    0x27b70a85u,0x2e1b2138u,0x4d2c6dfcu,0x53380d13u,0x650a7354u,0x766a0abbu,0x81c2c92eu,0x92722c85u,
    0xa2bfe8a1u,0xa81a664bu,0xc24b8b70u,0xc76c51a3u,0xd192e819u,0xd6990624u,0xf40e3585u,0x106aa070u,
    0x19a4c116u,0x1e376c08u,0x2748774cu,0x34b0bcb5u,0x391c0cb3u,0x4ed8aa4au,0x5b9cca4fu,0x682e6ff3u,
    0x748f82eeu,0x78a5636fu,0x84c87814u,0x8cc70208u,0x90befffau,0xa4506cebu,0xbef9a3f7u,0xc67178f2u
};

static inline uint32_t rotr32(uint32_t x, uint32_t n) { return (x >> n) | (x << (32u - n)); }

static void sha256_transform(Sha256Ctx *ctx, const uint8_t block[64]) {
    uint32_t w[64];
    for (int i = 0; i < 16; ++i) {
        w[i] = ((uint32_t)block[i*4] << 24) | ((uint32_t)block[i*4+1] << 16) |
               ((uint32_t)block[i*4+2] << 8) | (uint32_t)block[i*4+3];
    }
    for (int i = 16; i < 64; ++i) {
        uint32_t s0 = rotr32(w[i-15], 7) ^ rotr32(w[i-15], 18) ^ (w[i-15] >> 3);
        uint32_t s1 = rotr32(w[i-2], 17) ^ rotr32(w[i-2], 19) ^ (w[i-2] >> 10);
        w[i] = w[i-16] + s0 + w[i-7] + s1;
    }
    uint32_t a=ctx->state[0], b=ctx->state[1], c=ctx->state[2], d=ctx->state[3];
    uint32_t e=ctx->state[4], f=ctx->state[5], g=ctx->state[6], h=ctx->state[7];
    for (int i = 0; i < 64; ++i) {
        uint32_t S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
        uint32_t ch = (e & f) ^ ((~e) & g);
        uint32_t t1 = h + S1 + ch + SHA256_K[i] + w[i];
        uint32_t S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
        uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
        uint32_t t2 = S0 + maj;
        h = g; g = f; f = e; e = d + t1;
        d = c; c = b; b = a; a = t1 + t2;
    }
    ctx->state[0] += a; ctx->state[1] += b; ctx->state[2] += c; ctx->state[3] += d;
    ctx->state[4] += e; ctx->state[5] += f; ctx->state[6] += g; ctx->state[7] += h;
}

static void sha256_init(Sha256Ctx *ctx) {
    ctx->state[0]=0x6a09e667u; ctx->state[1]=0xbb67ae85u; ctx->state[2]=0x3c6ef372u; ctx->state[3]=0xa54ff53au;
    ctx->state[4]=0x510e527fu; ctx->state[5]=0x9b05688cu; ctx->state[6]=0x1f83d9abu; ctx->state[7]=0x5be0cd19u;
    ctx->bitlen = 0;
    ctx->buflen = 0;
}

static void sha256_update(Sha256Ctx *ctx, const uint8_t *data, size_t len) {
    for (size_t i = 0; i < len; ++i) {
        ctx->buf[ctx->buflen++] = data[i];
        if (ctx->buflen == 64) {
            sha256_transform(ctx, ctx->buf);
            ctx->bitlen += 512;
            ctx->buflen = 0;
        }
    }
}

static void sha256_final(Sha256Ctx *ctx, uint8_t out[32]) {
    ctx->bitlen += (uint64_t)ctx->buflen * 8u;
    ctx->buf[ctx->buflen++] = 0x80u;
    if (ctx->buflen > 56) {
        while (ctx->buflen < 64) ctx->buf[ctx->buflen++] = 0;
        sha256_transform(ctx, ctx->buf);
        ctx->buflen = 0;
    }
    while (ctx->buflen < 56) ctx->buf[ctx->buflen++] = 0;
    for (int i = 7; i >= 0; --i) ctx->buf[ctx->buflen++] = (uint8_t)((ctx->bitlen >> (i * 8)) & 0xFFu);
    sha256_transform(ctx, ctx->buf);
    for (int i = 0; i < 8; ++i) {
        out[i*4]   = (uint8_t)(ctx->state[i] >> 24);
        out[i*4+1] = (uint8_t)(ctx->state[i] >> 16);
        out[i*4+2] = (uint8_t)(ctx->state[i] >> 8);
        out[i*4+3] = (uint8_t)(ctx->state[i]);
    }
    gs_talk_secure_zero(ctx, sizeof(*ctx));
}

static void hmac_sha256(const uint8_t *key, size_t klen, const uint8_t *msg, size_t mlen, uint8_t out[32]) {
    uint8_t kpad[64], ipad[64], opad[64], inner[32];
    memset(kpad, 0, 64);
    if (klen > 64) {
        Sha256Ctx kc; sha256_init(&kc); sha256_update(&kc, key, klen); sha256_final(&kc, kpad);
    } else {
        memcpy(kpad, key, klen);
    }
    for (int i = 0; i < 64; ++i) { ipad[i] = kpad[i] ^ 0x36u; opad[i] = kpad[i] ^ 0x5cu; }
    Sha256Ctx ci; sha256_init(&ci); sha256_update(&ci, ipad, 64); sha256_update(&ci, msg, mlen); sha256_final(&ci, inner);
    Sha256Ctx co; sha256_init(&co); sha256_update(&co, opad, 64); sha256_update(&co, inner, 32); sha256_final(&co, out);
    gs_talk_secure_zero(kpad, sizeof(kpad));
    gs_talk_secure_zero(ipad, sizeof(ipad));
    gs_talk_secure_zero(opad, sizeof(opad));
    gs_talk_secure_zero(inner, sizeof(inner));
}

/* ── RFC 8439 ChaCha20 Stream Cipher (0-GC) ── */
static inline uint32_t rotl32(uint32_t x, uint32_t n) { return (x << n) | (x >> (32u - n)); }
static inline uint32_t load32_le(const uint8_t *p) {
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}
static inline void qr(uint32_t *a, uint32_t *b, uint32_t *c, uint32_t *d) {
    *a += *b; *d ^= *a; *d = rotl32(*d, 16);
    *c += *d; *b ^= *c; *b = rotl32(*b, 12);
    *a += *b; *d ^= *a; *d = rotl32(*d, 8);
    *c += *d; *b ^= *c; *b = rotl32(*b, 7);
}

static void chacha20_xor(const uint8_t key[32], const uint8_t nonce[12], uint32_t counter,
                         const uint8_t *in, uint8_t *out, size_t len) {
    uint32_t init[16];
    init[0]=0x61707865u; init[1]=0x3320646eu; init[2]=0x79622d32u; init[3]=0x6b206574u;
    for (int i = 0; i < 8; ++i) init[4+i] = load32_le(key + i*4);
    init[12] = counter;
    init[13] = load32_le(nonce);
    init[14] = load32_le(nonce + 4);
    init[15] = load32_le(nonce + 8);

    uint32_t st[16];
    uint8_t ks[64];
    size_t off = 0;
    while (off < len) {
        memcpy(st, init, sizeof(st));
        for (int r = 0; r < 10; ++r) {
            qr(&st[0], &st[4], &st[8],  &st[12]);
            qr(&st[1], &st[5], &st[9],  &st[13]);
            qr(&st[2], &st[6], &st[10], &st[14]);
            qr(&st[3], &st[7], &st[11], &st[15]);
            qr(&st[0], &st[5], &st[10], &st[15]);
            qr(&st[1], &st[6], &st[11], &st[12]);
            qr(&st[2], &st[7], &st[8],  &st[13]);
            qr(&st[3], &st[4], &st[9],  &st[14]);
        }
        for (int i = 0; i < 16; ++i) {
            uint32_t v = st[i] + init[i];
            ks[i*4]   = (uint8_t)(v & 0xFFu);
            ks[i*4+1] = (uint8_t)((v >> 8) & 0xFFu);
            ks[i*4+2] = (uint8_t)((v >> 16) & 0xFFu);
            ks[i*4+3] = (uint8_t)((v >> 24) & 0xFFu);
        }
        size_t chunk = (len - off < 64) ? (len - off) : 64;
        for (size_t i = 0; i < chunk; ++i) out[off + i] = (uint8_t)(in[off + i] ^ ks[i]);
        off += chunk;
        init[12]++;
    }
    gs_talk_secure_zero(init, sizeof(init));
    gs_talk_secure_zero(st, sizeof(st));
    gs_talk_secure_zero(ks, sizeof(ks));
}

/* ── Forward-Secrecy Symmetric Ratchet Step ── */
static void ratchet_step(uint8_t chain_key[32], uint8_t out_msg_key[32], uint8_t out_mac_key[32], uint8_t out_nonce[12]) {
    static const uint8_t k_msg[4]  = {'M','K','0','1'};
    static const uint8_t k_mac[4]  = {'A','K','0','1'};
    static const uint8_t k_nce[4]  = {'N','C','0','1'};
    static const uint8_t k_next[4] = {'C','K','0','2'};
    uint8_t next_ck[32], nbuf[32];
    hmac_sha256(chain_key, 32, k_msg, 4, out_msg_key);
    hmac_sha256(chain_key, 32, k_mac, 4, out_mac_key);
    hmac_sha256(chain_key, 32, k_nce, 4, nbuf);
    memcpy(out_nonce, nbuf, 12);
    hmac_sha256(chain_key, 32, k_next, 4, next_ck);
    memcpy(chain_key, next_ck, 32);
    gs_talk_secure_zero(next_ck, sizeof(next_ck));
    gs_talk_secure_zero(nbuf, sizeof(nbuf));
}

/* ── Public API (matches step_talk_ratchet.jl) ── */
int32_t verify_nfc_presence(double rtt_us, int32_t burned) {
    if (burned != 0) return 0;
    if (rtt_us <= 0.0 || rtt_us > GS_TALK_NFC_MAX_RTT_US) return 0;
    return 1;
}

int32_t verify_ratchet_window(int32_t last_seq, int32_t incoming_seq, int32_t burned) {
    if (burned != 0) return 0;
    int64_t delta = (int64_t)incoming_seq - (int64_t)last_seq;
    if (delta <= 0 || delta > (int64_t)GS_TALK_MAX_SKIP) return 0;
    return 1;
}

int32_t init_talk_channel(GsTalkChannel *ch, const uint8_t shared_secret[32],
                          int32_t role, double nfc_rtt_us) {
    if (!ch || !shared_secret) return 0;
    gs_talk_secure_zero(ch, sizeof(*ch));
    int32_t nfc_ok = verify_nfc_presence(nfc_rtt_us, 0);
    if (!nfc_ok) return 0;

    static const uint8_t lbl_a[16] = "GROUNDTALK_A2B!";
    static const uint8_t lbl_b[16] = "GROUNDTALK_B2A!";
    static const uint8_t lbl_m[16] = "GROUNDTALK_MBOX";
    static const uint8_t lbl_g[16] = "GROUNDTALK_GEN0";

    uint8_t k_a[32], k_b[32];
    hmac_sha256(shared_secret, 32, lbl_a, 15, k_a);
    hmac_sha256(shared_secret, 32, lbl_b, 15, k_b);
    if (role == 0) {
        memcpy(ch->send_chain_key, k_a, 32);
        memcpy(ch->recv_chain_key, k_b, 32);
    } else {
        memcpy(ch->send_chain_key, k_b, 32);
        memcpy(ch->recv_chain_key, k_a, 32);
    }
    hmac_sha256(shared_secret, 32, lbl_m, 15, ch->mailbox_id);
    hmac_sha256(shared_secret, 32, lbl_g, 15, ch->prev_msg_hash);
    ch->send_seq = 0;
    ch->recv_seq = 0;
    ch->burned = 0;
    ch->nfc_verified = 1;
    gs_talk_secure_zero(k_a, sizeof(k_a));
    gs_talk_secure_zero(k_b, sizeof(k_b));
    return 1;
}

static void compute_envelope_mac(const uint8_t mac_key[32], const GsTalkEnvelopeHeader *hdr,
                                 const uint8_t *cipher, uint32_t len, uint8_t out_mac[32]) {
    uint8_t kpad[64], ipad[64], opad[64], inner[32];
    memset(kpad, 0, 64);
    memcpy(kpad, mac_key, 32);
    for (int i = 0; i < 64; ++i) { ipad[i] = kpad[i] ^ 0x36u; opad[i] = kpad[i] ^ 0x5cu; }

    Sha256Ctx ci;
    sha256_init(&ci);
    sha256_update(&ci, ipad, 64);
    sha256_update(&ci, (const uint8_t *)&hdr->magic, 16); /* magic, seq, payload_len, flags */
    sha256_update(&ci, hdr->nonce, GS_TALK_NONCE_BYTES);
    sha256_update(&ci, hdr->prev_hash, GS_TALK_HASH_BYTES);
    sha256_update(&ci, hdr->msg_hash, GS_TALK_HASH_BYTES);
    sha256_update(&ci, cipher, len);
    sha256_final(&ci, inner);

    Sha256Ctx co;
    sha256_init(&co);
    sha256_update(&co, opad, 64);
    sha256_update(&co, inner, 32);
    sha256_final(&co, out_mac);

    gs_talk_secure_zero(kpad, sizeof(kpad));
    gs_talk_secure_zero(ipad, sizeof(ipad));
    gs_talk_secure_zero(opad, sizeof(opad));
    gs_talk_secure_zero(inner, sizeof(inner));
}

int32_t seal_talk_message(GsTalkChannel *ch, const uint8_t *plaintext, uint32_t len,
                          uint32_t flags, GsTalkEnvelopeHeader *out_hdr, uint8_t *out_cipher) {
    if (!ch || !plaintext || !out_hdr || !out_cipher) return 0;
    if (ch->burned || !ch->nfc_verified || len == 0 || len > GS_TALK_MAX_PAYLOAD) return 0;

    uint8_t mk[32], ak[32], nonce[12];
    ratchet_step(ch->send_chain_key, mk, ak, nonce);
    ch->send_seq += 1u;

    memset(out_hdr, 0, sizeof(*out_hdr));
    out_hdr->magic = GS_TALK_MAGIC;
    out_hdr->seq = ch->send_seq;
    out_hdr->payload_len = len;
    out_hdr->flags = flags;
    memcpy(out_hdr->nonce, nonce, GS_TALK_NONCE_BYTES);
    memcpy(out_hdr->prev_hash, ch->prev_msg_hash, GS_TALK_HASH_BYTES);

    /* Tamper-evident GroundPay hash chain: msg_hash = SHA256(prev_hash || seq || flags || plaintext) */
    Sha256Ctx hc;
    sha256_init(&hc);
    sha256_update(&hc, ch->prev_msg_hash, GS_TALK_HASH_BYTES);
    sha256_update(&hc, (const uint8_t *)&out_hdr->seq, 4);
    sha256_update(&hc, (const uint8_t *)&out_hdr->flags, 4);
    sha256_update(&hc, plaintext, len);
    sha256_final(&hc, out_hdr->msg_hash);

    chacha20_xor(mk, nonce, 1u, plaintext, out_cipher, len);
    compute_envelope_mac(ak, out_hdr, out_cipher, len, out_hdr->mac);
    memcpy(ch->prev_msg_hash, out_hdr->msg_hash, GS_TALK_HASH_BYTES);

    gs_talk_secure_zero(mk, sizeof(mk));
    gs_talk_secure_zero(ak, sizeof(ak));
    gs_talk_secure_zero(nonce, sizeof(nonce));
    return 1;
}

int32_t open_talk_message(GsTalkChannel *ch, const GsTalkEnvelopeHeader *hdr,
                          const uint8_t *cipher, uint8_t *out_plain) {
    if (!ch || !hdr || !cipher || !out_plain) return 0;
    if (hdr->magic != GS_TALK_MAGIC || hdr->payload_len == 0 || hdr->payload_len > GS_TALK_MAX_PAYLOAD) return 0;
    if (!verify_ratchet_window((int32_t)ch->recv_seq, (int32_t)hdr->seq, ch->burned)) return 0;

    uint8_t tmp_ck[32];
    memcpy(tmp_ck, ch->recv_chain_key, 32);
    uint8_t mk[32], ak[32], nonce[12];
    uint32_t steps = hdr->seq - ch->recv_seq;
    for (uint32_t s = 0; s < steps; ++s) {
        ratchet_step(tmp_ck, mk, ak, nonce);
    }

    uint8_t expected_mac[32];
    compute_envelope_mac(ak, hdr, cipher, hdr->payload_len, expected_mac);
    if (!ct_memeq(expected_mac, hdr->mac, GS_TALK_TAG_BYTES)) {
        gs_talk_secure_zero(tmp_ck, sizeof(tmp_ck));
        gs_talk_secure_zero(mk, sizeof(mk));
        gs_talk_secure_zero(ak, sizeof(ak));
        gs_talk_secure_zero(nonce, sizeof(nonce));
        return 0;
    }

    chacha20_xor(mk, hdr->nonce, 1u, cipher, out_plain, hdr->payload_len);

    /* Verify hash-chain integrity */
    Sha256Ctx hc;
    uint8_t calc_hash[32];
    sha256_init(&hc);
    sha256_update(&hc, hdr->prev_hash, GS_TALK_HASH_BYTES);
    sha256_update(&hc, (const uint8_t *)&hdr->seq, 4);
    sha256_update(&hc, (const uint8_t *)&hdr->flags, 4);
    sha256_update(&hc, out_plain, hdr->payload_len);
    sha256_final(&hc, calc_hash);
    if (!ct_memeq(calc_hash, hdr->msg_hash, GS_TALK_HASH_BYTES)) {
        gs_talk_secure_zero(out_plain, hdr->payload_len);
        gs_talk_secure_zero(tmp_ck, sizeof(tmp_ck));
        gs_talk_secure_zero(mk, sizeof(mk));
        gs_talk_secure_zero(ak, sizeof(ak));
        return 0;
    }

    memcpy(ch->recv_chain_key, tmp_ck, 32);
    ch->recv_seq = hdr->seq;
    memcpy(ch->prev_msg_hash, hdr->msg_hash, GS_TALK_HASH_BYTES);

    gs_talk_secure_zero(tmp_ck, sizeof(tmp_ck));
    gs_talk_secure_zero(mk, sizeof(mk));
    gs_talk_secure_zero(ak, sizeof(ak));
    gs_talk_secure_zero(nonce, sizeof(nonce));

    if ((hdr->flags & 2u) != 0u) {
        burn_talk_channel(ch);
    }
    return 1;
}

void burn_talk_channel(GsTalkChannel *ch) {
    if (!ch) return;
    gs_talk_secure_zero(ch->send_chain_key, sizeof(ch->send_chain_key));
    gs_talk_secure_zero(ch->recv_chain_key, sizeof(ch->recv_chain_key));
    gs_talk_secure_zero(ch->prev_msg_hash, sizeof(ch->prev_msg_hash));
    gs_talk_secure_zero(ch->mailbox_id, sizeof(ch->mailbox_id));
    ch->burned = 1;
    ch->nfc_verified = 0;
}
