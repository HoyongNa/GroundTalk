#ifndef GS_TALK_CORE_H
#define GS_TALK_CORE_H

#include <stdint.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

#define GS_TALK_KEY_BYTES       32
#define GS_TALK_NONCE_BYTES     12
#define GS_TALK_TAG_BYTES       32
#define GS_TALK_HASH_BYTES      32
#define GS_TALK_MAX_PAYLOAD     4096
#define GS_TALK_MAX_SKIP        64
#define GS_TALK_NFC_MAX_RTT_US  8000.0

/* Fixed-size 0-GC 1:1 Channel State (fits cleanly in 256 bytes, 64B aligned) */
typedef struct __attribute__((aligned(64))) {
    uint8_t  send_chain_key[GS_TALK_KEY_BYTES];
    uint8_t  recv_chain_key[GS_TALK_KEY_BYTES];
    uint8_t  prev_msg_hash[GS_TALK_HASH_BYTES];   /* SHA-256 hash-chain head (GroundPay ledger link) */
    uint8_t  mailbox_id[GS_TALK_HASH_BYTES];      /* Zero-knowledge blind drop ID */
    uint32_t send_seq;
    uint32_t recv_seq;
    int32_t  burned;                              /* 1 = permanently burned (silent disconnect) */
    int32_t  nfc_verified;                        /* 1 = NFC Proof-of-Presence verified */
} GsTalkChannel;

/* Fixed-size 128-byte wire envelope header (no JSON metadata leakage!) */
typedef struct __attribute__((packed)) {
    uint32_t magic;                               /* 0x47544B31 ('GTK1') */
    uint32_t seq;
    uint32_t payload_len;
    uint32_t flags;                               /* bit0: sealed_agreement, bit1: burn_notice */
    uint8_t  nonce[GS_TALK_NONCE_BYTES];
    uint8_t  prev_hash[GS_TALK_HASH_BYTES];
    uint8_t  msg_hash[GS_TALK_HASH_BYTES];
    uint8_t  mac[GS_TALK_TAG_BYTES];
    uint8_t  reserved[16];
} GsTalkEnvelopeHeader;

/* 0-GC constant-time memory zeroing (cannot be optimized away) */
void gs_talk_secure_zero(void *ptr, size_t len);

/* Verify NFC proximity bound (matches step_talk_ratchet.jl) */
int32_t verify_nfc_presence(double rtt_us, int32_t burned);

/* Verify anti-replay monotonic ratchet window */
int32_t verify_ratchet_window(int32_t last_seq, int32_t incoming_seq, int32_t burned);

/* Initialize 1:1 channel from 32B NFC/ECDH shared secret (role: 0=initiator, 1=responder) */
int32_t init_talk_channel(GsTalkChannel *ch, const uint8_t shared_secret[32],
                          int32_t role, double nfc_rtt_us);

/* Ratchet + Encrypt + Hash-Chain seal (0-GC, in-place or dst buffer) */
int32_t seal_talk_message(GsTalkChannel *ch, const uint8_t *plaintext, uint32_t len,
                          uint32_t flags, GsTalkEnvelopeHeader *out_hdr, uint8_t *out_cipher);

/* Verify HMAC + Ratchet + Decrypt + Hash-Chain verify (0-GC) */
int32_t open_talk_message(GsTalkChannel *ch, const GsTalkEnvelopeHeader *hdr,
                          const uint8_t *cipher, uint8_t *out_plain);

/* Permanently burn channel keys (silent disconnect — impossible to message again) */
void burn_talk_channel(GsTalkChannel *ch);

#ifdef __cplusplus
}
#endif

#endif /* GS_TALK_CORE_H */
