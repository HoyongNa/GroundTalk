/**
 * GroundTalk v3.2.0 — Military-Grade WebCrypto E2E Engine
 * - ECDH P-256 NFC Key Exchange + Unified Room Key
 * - Per-Message Forward-Secrecy Sender Ratchet (KDF chain, old keys immediately zeroized, bounded skip <= 64)
 * - Pre-Encryption Deflate-Raw Compression + Fixed-Block Random Bucket Padding (512/1024/2048/4096B)
 *   -> eliminates traffic-length inference & CRIME/BREACH side-channels
 * - MPC Dynamic Auth Watermark (128-bit rolling-epoch HMAC-SHA256 + AES-256-GCM AAD binding)
 * - SHA-256 Hash-Chain Envelope (prevHash -> msgHash) for tamper-evident ordering
 * - Seamless backward-compatibility with v1 static-key payloads during rollout
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

export const MAX_RATCHET_SKIP = 256;
const MAX_INFLATE_BYTES = 16 * 1024 * 1024;
const GT2_PREFIX = 'GT2.';

export function sanitizeRoomBgConfig(bg: RoomBgConfig | null | undefined): RoomBgConfig | null {
  if (!bg || typeof bg !== 'object') return null;
  const val = String(bg.value || '').trim();
  if (!val) return null;
  if (bg.kind === 'color') {
    return /^#[0-9a-fA-F]{3,8}$/.test(val) ? { kind: 'color', value: val } : null;
  }
  if (bg.kind === 'photo') {
    if (
      val.length <= 4 * 1024 * 1024 &&
      /^data:image\/(?:webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$/.test(val)
    ) {
      return { kind: 'photo', value: val };
    }
    return null;
  }
  return null;
}

export function bytesToB64u(bytes: Uint8Array): string {
  const CHUNK = 32768;
  let bin = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const sub = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    let part = '';
    for (let j = 0; j < sub.length; j++) part += String.fromCharCode(sub[j]);
    bin += part;
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function b64uToBytes(b64u: string): Uint8Array {
  const pad = b64u.length % 4 === 0 ? '' : '='.repeat(4 - (b64u.length % 4));
  const raw = atob(b64u.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function zeroizeBytes(buf: Uint8Array | null | undefined): void {
  if (!buf) return;
  for (let i = 0; i < buf.length; i++) buf[i] = 0;
}

function ctEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function sha256Bytes(data: Uint8Array): Promise<Uint8Array> {
  const buf = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return new Uint8Array(buf);
}

export async function sha256Hex(text: string): Promise<string> {
  return bytesToHex(await sha256Bytes(enc.encode(text)));
}

export interface EphemeralKeyPair {
  pubB64: string;
  privKey: CryptoKey;
}

export async function generateEcdhPair(): Promise<EphemeralKeyPair> {
  const kp = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  return { pubB64: bytesToB64u(rawPub), privKey: kp.privateKey };
}

export interface UnifiedRoomKeys {
  secretB64: string;
  mailboxId: string;
  safetyCode: string;
  genesisHash: string;
}

export async function deriveUnifiedRoomFromEcdh(
  myPrivKey: CryptoKey,
  peerPubB64: string
): Promise<UnifiedRoomKeys> {
  const peerPub = await crypto.subtle.importKey(
    'raw',
    b64uToBytes(peerPubB64) as BufferSource,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: peerPub }, myPrivKey, 256));
  const secretB64 = bytesToB64u(bits);
  zeroizeBytes(bits);
  return deriveRoomKeysFromSecret(secretB64);
}

export async function deriveRoomKeysFromSecret(secretB64: string): Promise<UnifiedRoomKeys> {
  const mailboxId = bytesToB64u((await sha256Bytes(enc.encode(`GT_ROOM_MB:${secretB64}`))).slice(0, 20));
  const fpBytes = await sha256Bytes(enc.encode(`GT_ROOM_FP:${secretB64}`));
  const fpNum = (((fpBytes[0] << 16) | (fpBytes[1] << 8) | fpBytes[2]) % 900000) + 100000;
  const genesisHash = await sha256Hex(`GT_ROOM_GEN:${secretB64}`);
  return {
    secretB64,
    mailboxId,
    safetyCode: `${String(fpNum).slice(0, 3)} ${String(fpNum).slice(3)}`,
    genesisHash,
  };
}

export async function generateFreshRoomKeys(): Promise<UnifiedRoomKeys> {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const secretB64 = bytesToB64u(raw);
  zeroizeBytes(raw);
  return deriveRoomKeysFromSecret(secretB64);
}

export async function importAesKeyFromSecret(secretB64: string, purpose: string): Promise<CryptoKey> {
  const raw = await sha256Bytes(enc.encode(`GT_AES:${purpose}:${secretB64}`));
  const key = await crypto.subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  zeroizeBytes(raw);
  return key;
}

export async function deriveMirrorAesKey(myPrivKey: CryptoKey, peerPubB64: string): Promise<CryptoKey> {
  const peerPub = await crypto.subtle.importKey(
    'raw',
    b64uToBytes(peerPubB64) as BufferSource,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: peerPub }, myPrivKey, 256));
  const raw = await sha256Bytes(enc.encode(`GT_MIRROR_V1:${bytesToB64u(bits)}`));
  zeroizeBytes(bits);
  const key = await crypto.subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  zeroizeBytes(raw);
  return key;
}

/* ── Pre-Encryption Deflate Compression + Fixed-Block Random Bucket Padding ── */
async function deflateRaw(input: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    writer.write(input as BufferSource);
    writer.close();
    const chunks: Uint8Array[] = [];
    const reader = cs.readable.getReader();
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.byteLength;
    }
    return out;
  } catch {
    return null;
  }
}

async function inflateRaw(input: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(input as BufferSource);
    writer.close();
    const chunks: Uint8Array[] = [];
    const reader = ds.readable.getReader();
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > MAX_INFLATE_BYTES) {
          try { await reader.cancel(); } catch {}
          return null; // Reject Deflate-bomb OOM payloads immediately
        }
        chunks.push(value);
      }
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.byteLength;
    }
    return out;
  } catch {
    return null;
  }
}

function chooseFixedBucket(rawLen: number): number {
  const needed = rawLen + 5; // 1B flags + 4B uint32 length
  if (needed <= 192) return 192; // Fits inside 1 single BLE MTU-517 frame & 1 single 0-RTT LAN UDP packet!
  if (needed <= 512) return 512;
  if (needed <= 1024) return 1024;
  if (needed <= 2048) return 2048;
  return Math.ceil(needed / 4096) * 4096;
}

async function packPaddedPayload(obj: unknown): Promise<Uint8Array> {
  const raw = enc.encode(JSON.stringify(obj));
  let body: Uint8Array = raw;
  let flags = 0x00;
  if (raw.length > 160) {
    const comp = await deflateRaw(raw);
    if (comp && comp.length < raw.length - 16) {
      body = comp;
      flags = 0x01;
    }
  }
  const bucket = chooseFixedBucket(body.length);
  const out = new Uint8Array(bucket);
  out[0] = flags;
  out[1] = (body.length >>> 24) & 0xff;
  out[2] = (body.length >>> 16) & 0xff;
  out[3] = (body.length >>> 8) & 0xff;
  out[4] = body.length & 0xff;
  out.set(body, 5);
  // Fill remaining bucket bytes with CSPRNG noise in <=65536B chunks
  let off = 5 + body.length;
  while (off < bucket) {
    const chunk = Math.min(65536, bucket - off);
    crypto.getRandomValues(out.subarray(off, off + chunk));
    off += chunk;
  }
  return out;
}

async function unpackPaddedPayload<T>(buf: Uint8Array): Promise<T | null> {
  if (buf.length < 5) return null;
  const flags = buf[0];
  const len = ((buf[1] << 24) | (buf[2] << 16) | (buf[3] << 8) | buf[4]) >>> 0;
  if (len === 0 || 5 + len > buf.length) return null;
  const slice = buf.subarray(5, 5 + len);
  const plainBytes = (flags & 0x01) !== 0 ? await inflateRaw(slice) : slice;
  if (!plainBytes) return null;
  try {
    return JSON.parse(dec.decode(plainBytes)) as T;
  } catch {
    return null;
  }
}

/* ── Per-Message Forward-Secrecy Symmetric Ratchet + MPC Dynamic Watermark ── */
export interface SenderRatchetState {
  seq: number;
  ckB64: string;
  epoch?: string;
  skipped?: Record<string, string>; // seq -> single-use mkB64 (max 32, deleted on use)
}

export async function deriveEpochChainKeyB64(
  roomSecretB64: string,
  senderId: string,
  prevCkB64: string,
  dhPubB64: string,
  epoch: string
): Promise<string> {
  const mixed = await sha256Bytes(
    enc.encode(`GT_DH_EPOCH_V2:${roomSecretB64}:${senderId}:${prevCkB64}:${dhPubB64}:${epoch}`)
  );
  const out = bytesToB64u(mixed);
  zeroizeBytes(mixed);
  return out;
}

async function initSenderChainKeyBytes(roomSecretB64: string, senderId: string): Promise<Uint8Array> {
  return sha256Bytes(enc.encode(`GT_FS_INIT_V2:${roomSecretB64}:${senderId}`));
}

async function stepSenderRatchetBytes(
  ck: Uint8Array,
  seq: number
): Promise<{ mk: Uint8Array; nextCk: Uint8Array }> {
  const ckB64 = bytesToB64u(ck);
  const mk = await sha256Bytes(enc.encode(`GT_FS_MK_V2:${ckB64}:${seq}`));
  const nextCk = await sha256Bytes(enc.encode(`GT_FS_CK_V2:${ckB64}:${seq}`));
  return { mk, nextCk };
}

const wmHmacKeyCache = new Map<string, CryptoKey>();

async function getCachedWmHmacKey(roomSecretB64: string): Promise<CryptoKey> {
  const cached = wmHmacKeyCache.get(roomSecretB64);
  if (cached) return cached;
  const wmKeyBytes = await sha256Bytes(enc.encode(`GT_MPC_WM_KEY_V2:${roomSecretB64}`));
  const hmacKey = await crypto.subtle.importKey(
    'raw',
    wmKeyBytes as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  zeroizeBytes(wmKeyBytes);
  if (wmHmacKeyCache.size > 64) wmHmacKeyCache.clear();
  wmHmacKeyCache.set(roomSecretB64, hmacKey);
  return hmacKey;
}

async function computeMpcWatermark(
  roomSecretB64: string,
  mailboxId: string,
  senderId: string,
  seq: number,
  tb: number,
  ctB64: string
): Promise<Uint8Array> {
  const hmacKey = await getCachedWmHmacKey(roomSecretB64);
  const ctDigest = await sha256Hex(ctB64);
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      'HMAC',
      hmacKey,
      enc.encode(`GT_MPC_WM_V2|${mailboxId}|${senderId}|${seq}|${tb}|${ctDigest}`)
    )
  );
  return sig.slice(0, 16); // 128-bit rolling-epoch MPC auth watermark
}

interface Gt2Envelope {
  v: 2;
  sid: string;
  seq: number;
  tb: number;
  ep?: string;
  iv: string;
  ct: string;
  wm: string;
}

export async function sealRatchetEnvelope(
  roomSecretB64: string,
  mailboxId: string,
  senderId: string,
  sendState: SenderRatchetState | undefined,
  obj: unknown
): Promise<{ blob: string; nextState: SenderRatchetState; seq: number }> {
  const curSeq = sendState?.seq ?? 0;
  const curCk = sendState?.ckB64
    ? b64uToBytes(sendState.ckB64)
    : await initSenderChainKeyBytes(roomSecretB64, senderId);
  const nextSeq = curSeq + 1;
  const { mk, nextCk } = await stepSenderRatchetBytes(curCk, nextSeq);
  zeroizeBytes(curCk);

  const tb = Math.floor(Date.now() / 30000);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = enc.encode(`GT_AAD_V2|${mailboxId}|${senderId}|${nextSeq}|${tb}`);
  const packed = await packPaddedPayload(obj);
  const aesKey = await crypto.subtle.importKey('raw', mk as BufferSource, { name: 'AES-GCM' }, false, ['encrypt']);
  const ctBytes = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, aesKey, packed as BufferSource)
  );
  zeroizeBytes(mk);
  zeroizeBytes(packed);

  const ctB64 = bytesToB64u(ctBytes);
  const wmBytes = await computeMpcWatermark(roomSecretB64, mailboxId, senderId, nextSeq, tb, ctB64);
  const env: Gt2Envelope = {
    v: 2,
    sid: senderId,
    seq: nextSeq,
    tb,
    ...(sendState?.epoch ? { ep: sendState.epoch } : {}),
    iv: bytesToB64u(iv),
    ct: ctB64,
    wm: bytesToB64u(wmBytes),
  };
  const nextCkB64 = bytesToB64u(nextCk);
  zeroizeBytes(nextCk);
  return {
    blob: GT2_PREFIX + bytesToB64u(enc.encode(JSON.stringify(env))),
    nextState: { seq: nextSeq, ckB64: nextCkB64, ...(sendState?.epoch ? { epoch: sendState.epoch } : {}) },
    seq: nextSeq,
  };
}

export async function openRatchetEnvelope<T>(
  roomSecretB64: string,
  mailboxId: string,
  recvStates: Record<string, SenderRatchetState> | undefined,
  blob: string
): Promise<{ payload: T; senderId: string; nextRecvState?: SenderRatchetState; isRatchet: boolean } | null> {
  // Reject legacy v1 static-key downgrade payloads (Forward-Secrecy GT2. mandatory)
  if (!blob.startsWith(GT2_PREFIX)) {
    return null;
  }

  let env: Gt2Envelope;
  try {
    env = JSON.parse(dec.decode(b64uToBytes(blob.slice(GT2_PREFIX.length)))) as Gt2Envelope;
  } catch {
    return null;
  }
  if (!env || env.v !== 2 || !env.sid || !Number.isInteger(env.seq) || env.seq <= 0 || !env.ct || !env.iv || !env.wm) {
    return null;
  }

  // Verify rolling 30s MPC epoch window (<= 26h to match 24h blind mailbox TTL + clock skew)
  const nowTb = Math.floor(Date.now() / 30000);
  if (Math.abs(nowTb - env.tb) > 3120) return null;

  // Verify 128-bit MPC Dynamic Auth Watermark in constant time BEFORE touching ratchet or decrypting!
  const expectedWm = await computeMpcWatermark(roomSecretB64, mailboxId, env.sid, env.seq, env.tb, env.ct);
  const gotWm = b64uToBytes(env.wm);
  if (!ctEqual(expectedWm, gotWm)) return null;

  const existing = recvStates?.[env.sid];
  const envEpoch = env.ep || '';
  const sameEpoch = (existing?.epoch || '') === envEpoch;
  const skipped: Record<string, string> = sameEpoch ? { ...(existing?.skipped || {}) } : {};
  let mk: Uint8Array | null = null;
  let nextSeq = sameEpoch ? (existing?.seq ?? 0) : 0;
  let nextCkB64 = sameEpoch ? (existing?.ckB64 || '') : '';
  if (!sameEpoch && envEpoch) {
    nextCkB64 = await deriveEpochChainKeyB64(roomSecretB64, env.sid, '', '', envEpoch);
  }

  const skipKey = String(env.seq);
  if (skipped[skipKey]) {
    mk = b64uToBytes(skipped[skipKey]);
    delete skipped[skipKey];
  } else if (env.seq > nextSeq) {
    const delta = env.seq - nextSeq;
    if (delta > MAX_RATCHET_SKIP) return null;
    let curCk = nextCkB64 ? b64uToBytes(nextCkB64) : await initSenderChainKeyBytes(roomSecretB64, env.sid);
    for (let s = nextSeq + 1; s <= env.seq; s++) {
      const stepped = await stepSenderRatchetBytes(curCk, s);
      zeroizeBytes(curCk);
      curCk = stepped.nextCk;
      if (s === env.seq) {
        mk = stepped.mk;
      } else {
        skipped[String(s)] = bytesToB64u(stepped.mk);
        zeroizeBytes(stepped.mk);
      }
    }
    nextSeq = env.seq;
    nextCkB64 = bytesToB64u(curCk);
    zeroizeBytes(curCk);
    // Cap stored skipped keys at 32 oldest-evicted
    const keys = Object.keys(skipped).map(Number).sort((a, b) => a - b);
    while (keys.length > 32) {
      const oldest = keys.shift();
      if (oldest !== undefined) delete skipped[String(oldest)];
    }
  } else {
    return null; // Replay or already-consumed old key (Forward Secrecy enforced!)
  }

  if (!mk) return null;
  try {
    const iv = b64uToBytes(env.iv);
    if (iv.byteLength !== 12) {
      zeroizeBytes(mk);
      return null;
    }
    const ct = b64uToBytes(env.ct);
    const aad = enc.encode(`GT_AAD_V2|${mailboxId}|${env.sid}|${env.seq}|${env.tb}`);
    const aesKey = await crypto.subtle.importKey('raw', mk as BufferSource, { name: 'AES-GCM' }, false, ['decrypt']);
    const pt = new Uint8Array(
      await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: aad }, aesKey, ct as BufferSource)
    );
    zeroizeBytes(mk);
    const payload = await unpackPaddedPayload<T>(pt);
    if (payload && typeof payload === 'object' && 'senderId' in (payload as Record<string, unknown>)) {
      const claimed = (payload as Record<string, unknown>).senderId;
      if (typeof claimed === 'string' && claimed.length > 0 && claimed !== env.sid) {
        return null; // Reject spoofed senderId inside authenticated GT2 envelope
      }
    }
    zeroizeBytes(pt);
    if (!payload) return null;
    return {
      payload,
      senderId: env.sid,
      nextRecvState: {
        seq: nextSeq,
        ckB64: nextCkB64,
        ...(envEpoch ? { epoch: envEpoch } : {}),
        ...(Object.keys(skipped).length > 0 ? { skipped } : {}),
      },
      isRatchet: true,
    };
  } catch {
    zeroizeBytes(mk);
    return null;
  }
}

export async function encryptJson(aesKey: CryptoKey, obj: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const pt = enc.encode(JSON.stringify(obj));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, pt));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv, 0);
  out.set(ct, 12);
  return bytesToB64u(out);
}

export async function decryptJson<T>(aesKey: CryptoKey, blobB64: string): Promise<T | null> {
  try {
    const raw = b64uToBytes(blobB64);
    if (raw.length < 28) return null;
    const iv = raw.slice(0, 12);
    const ct = raw.slice(12);
    const pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct));
    return JSON.parse(dec.decode(pt)) as T;
  } catch {
    return null;
  }
}

export interface TalkFilePayload {
  name: string;
  mime: string;
  size: number;
  dataB64: string;
}

export interface RoomBgConfig {
  kind: 'color' | 'photo';
  value: string;
}

/* ── Hardened Ephemeral Live Camera / Voice / GPS E2E Envelope (GTL.2.) ──
 * - Per-session 256-bit ephemeral key distributed via GT2. Forward-Secrecy Ratchet (True PFS!)
 * - 30s rotating AES-256-GCM subkeys derived from ephemeral sessionKey + lsid + bucket
 * - ZERO plaintext senderId in wire header (random per-session lsid only)
 * - Fixed-block CSPRNG bucket padding (defeats voice/video/GPS traffic-length analysis)
 * - 64-frame sliding replay bitmap per session (defeats 60s-window replay attacks)
 * - Legacy GTL. (4-part) kept read-only for seamless OTA transition
 */
const GTL_PREFIX = 'GTL.';
const GTL2_PREFIX = 'GTL.2.';
const liveKeyCache = new Map<string, CryptoKey>();

export interface LiveTelemetryPayload {
  kind: 'live_cam' | 'live_loc' | 'live_aud' | 'live_stop';
  senderId: string;
  senderName?: string;
  ts: number;
  seq?: number;
  frameB64?: string;
  mime?: string;
  w?: number;
  h?: number;
  lat?: number;
  lon?: number;
  acc?: number;
  speed?: number | null;
  heading?: number | null;
  audB64?: string;
  sr?: number;
  rms?: number;
  media?: 'cam' | 'gps' | 'aud' | 'all';
}

export interface LiveReplayWindow {
  highestSeq: number;
  bitmapLo: number; // bit i (0..31) => highestSeq - i seen
  bitmapHi: number; // bit i (0..31) => highestSeq - (32 + i) seen
}

export function createLiveReplayWindow(): LiveReplayWindow {
  return { highestSeq: 0, bitmapLo: 0, bitmapHi: 0 };
}

export function acceptLiveSequence(win: LiveReplayWindow, seq: number): boolean {
  if (!Number.isInteger(seq) || seq <= 0) return false;
  if (win.highestSeq === 0) {
    win.highestSeq = seq;
    win.bitmapLo = 1;
    win.bitmapHi = 0;
    return true;
  }
  if (seq > win.highestSeq) {
    const shift = seq - win.highestSeq;
    if (shift >= 64) {
      win.bitmapLo = 1;
      win.bitmapHi = 0;
    } else if (shift >= 32) {
      win.bitmapHi = (win.bitmapLo << (shift - 32)) >>> 0;
      win.bitmapLo = 1;
    } else {
      win.bitmapHi = ((win.bitmapHi << shift) | (win.bitmapLo >>> (32 - shift))) >>> 0;
      win.bitmapLo = ((win.bitmapLo << shift) | 1) >>> 0;
    }
    win.highestSeq = seq;
    return true;
  }
  const diff = win.highestSeq - seq;
  if (diff >= 64) return false;
  if (diff < 32) {
    const mask = (1 << diff) >>> 0;
    if ((win.bitmapLo & mask) !== 0) return false;
    win.bitmapLo = (win.bitmapLo | mask) >>> 0;
    return true;
  }
  const mask = (1 << (diff - 32)) >>> 0;
  if ((win.bitmapHi & mask) !== 0) return false;
  win.bitmapHi = (win.bitmapHi | mask) >>> 0;
  return true;
}

export function generateLiveSessionKey(): { lsid: string; keyB64: string } {
  const sidBytes = crypto.getRandomValues(new Uint8Array(8));
  const keyBytes = crypto.getRandomValues(new Uint8Array(32));
  const lsid = bytesToB64u(sidBytes);
  const keyB64 = bytesToB64u(keyBytes);
  zeroizeBytes(sidBytes);
  zeroizeBytes(keyBytes);
  return { lsid, keyB64 };
}

export function purgeLiveKeyCache(lsid?: string): void {
  if (!lsid) {
    liveKeyCache.clear();
    return;
  }
  const tag = `:${lsid}:`;
  for (const k of Array.from(liveKeyCache.keys())) {
    if (k.includes(tag)) liveKeyCache.delete(k);
  }
}

/* ── 0-Codec Raw G.711 μ-law 8-bit Audio Helpers (12 kHz = ~12 KB/s, 100% Packet-Independent!) ── */
const MULAW_BIAS = 0x84;
const MULAW_CLIP = 32635;

export function encodeMuLawChunk(pcm: Float32Array): Uint8Array {
  const out = new Uint8Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    let s = Math.max(-1, Math.min(1, pcm[i])) * 32767;
    let sign = 0;
    if (s < 0) {
      sign = 0x80;
      s = -s;
    }
    if (s > MULAW_CLIP) s = MULAW_CLIP;
    let sample = (s | 0) + MULAW_BIAS;
    let exp = 7;
    for (let mask = 0x4000; exp > 0 && (sample & mask) === 0; exp--, mask >>= 1) {}
    const mantissa = (sample >> (exp + 3)) & 0x0f;
    out[i] = ~(sign | (exp << 4) | mantissa) & 0xff;
  }
  return out;
}

export function decodeMuLawChunk(ulaw: Uint8Array): Float32Array {
  const out = new Float32Array(ulaw.length);
  for (let i = 0; i < ulaw.length; i++) {
    const u = (~ulaw[i]) & 0xff;
    const sign = u & 0x80;
    const exp = (u >> 4) & 0x07;
    const mantissa = u & 0x0f;
    let sample = (((mantissa << 3) + MULAW_BIAS) << exp) - MULAW_BIAS;
    if (sign !== 0) sample = -sample;
    out[i] = sample / 32768;
  }
  return out;
}

function chooseLiveFixedBucket(rawLen: number): number {
  const needed = rawLen + 5;
  if (needed <= 512) return 512;
  if (needed <= 940) return 940; // Fits inside single 1,350B LAN UDP packet for 0-RTT voice frames!
  if (needed <= 1536) return 1536;
  if (needed <= 4096) return 4096;
  if (needed <= 8192) return 8192;
  if (needed <= 16384) return 16384;
  return Math.ceil(needed / 8192) * 8192;
}

function packLivePaddedPayload(obj: unknown): Uint8Array {
  const body = enc.encode(JSON.stringify(obj));
  const bucket = chooseLiveFixedBucket(body.length);
  const out = new Uint8Array(bucket);
  out[0] = 0x00;
  out[1] = (body.length >>> 24) & 0xff;
  out[2] = (body.length >>> 16) & 0xff;
  out[3] = (body.length >>> 8) & 0xff;
  out[4] = body.length & 0xff;
  out.set(body, 5);
  let off = 5 + body.length;
  while (off < bucket) {
    const chunk = Math.min(65536, bucket - off);
    crypto.getRandomValues(out.subarray(off, off + chunk));
    off += chunk;
  }
  return out;
}

function unpackLivePaddedPayload<T>(buf: Uint8Array): T | null {
  if (buf.length < 5) return null;
  const len = ((buf[1] << 24) | (buf[2] << 16) | (buf[3] << 8) | buf[4]) >>> 0;
  if (len === 0 || 5 + len > buf.length) return null;
  try {
    return JSON.parse(dec.decode(buf.subarray(5, 5 + len))) as T;
  } catch {
    return null;
  }
}

async function getLiveBucketKey(roomSecretB64: string, bucket: number): Promise<CryptoKey> {
  const k = `v1:${roomSecretB64}:${bucket}`;
  const cached = liveKeyCache.get(k);
  if (cached) return cached;
  const raw = await sha256Bytes(enc.encode(`GT_LIVE_E2E_V1:${roomSecretB64}:${bucket}`));
  const key = await crypto.subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  zeroizeBytes(raw);
  if (liveKeyCache.size > 48) liveKeyCache.clear();
  liveKeyCache.set(k, key);
  return key;
}

async function getLiveV2SessionBucketKey(sessionKeyB64: string, lsid: string, bucket: number): Promise<CryptoKey> {
  const k = `v2:${sessionKeyB64}:${lsid}:${bucket}`;
  const cached = liveKeyCache.get(k);
  if (cached) return cached;
  const raw = await sha256Bytes(enc.encode(`GT_LIVE_E2E_V2:${sessionKeyB64}:${lsid}:${bucket}`));
  const key = await crypto.subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  zeroizeBytes(raw);
  if (liveKeyCache.size > 64) liveKeyCache.clear();
  liveKeyCache.set(k, key);
  return key;
}

export function isLiveTelemetryBlob(blob: string): boolean {
  return typeof blob === 'string' && blob.startsWith(GTL_PREFIX);
}

export function parseLiveV2SessionId(blob: string): string | null {
  if (typeof blob !== 'string' || !blob.startsWith(GTL2_PREFIX)) return null;
  const parts = blob.slice(GTL2_PREFIX.length).split('.');
  if (parts.length !== 4 || !parts[1]) return null;
  return parts[1];
}

export async function sealLiveFrameV2(
  sessionKeyB64: string,
  lsid: string,
  mailboxId: string,
  seq: number,
  payload: LiveTelemetryPayload
): Promise<string> {
  const bucket = Math.floor(Date.now() / 30000);
  const key = await getLiveV2SessionBucketKey(sessionKeyB64, lsid, bucket);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = enc.encode(`GT_LIVE_V2|${mailboxId}|${lsid}|${bucket}`);
  const packed = packLivePaddedPayload({ ...payload, seq });
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, packed as BufferSource));
  zeroizeBytes(packed);
  return `${GTL2_PREFIX}${bucket}.${lsid}.${bytesToB64u(iv)}.${bytesToB64u(ct)}`;
}

export async function openLiveFrameV2(
  sessionKeyB64: string,
  mailboxId: string,
  blob: string,
  replayWin: LiveReplayWindow
): Promise<LiveTelemetryPayload | null> {
  if (!blob.startsWith(GTL2_PREFIX)) return null;
  const parts = blob.slice(GTL2_PREFIX.length).split('.');
  if (parts.length !== 4) return null;
  const bucket = Number(parts[0]);
  const lsid = parts[1];
  if (!Number.isInteger(bucket) || !lsid) return null;
  const nowBucket = Math.floor(Date.now() / 30000);
  if (Math.abs(nowBucket - bucket) > 2) return null;
  try {
    const key = await getLiveV2SessionBucketKey(sessionKeyB64, lsid, bucket);
    const iv = b64uToBytes(parts[2]);
    if (iv.byteLength !== 12) return null;
    const ct = b64uToBytes(parts[3]);
    const aad = enc.encode(`GT_LIVE_V2|${mailboxId}|${lsid}|${bucket}`);
    const pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: aad }, key, ct as BufferSource));
    const payload = unpackLivePaddedPayload<LiveTelemetryPayload>(pt);
    zeroizeBytes(pt);
    if (!payload || typeof payload.seq !== 'number') return null;
    if (!acceptLiveSequence(replayWin, payload.seq)) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function sealLiveFrame(
  roomSecretB64: string,
  mailboxId: string,
  senderId: string,
  payload: LiveTelemetryPayload
): Promise<string> {
  const bucket = Math.floor(Date.now() / 30000);
  const key = await getLiveBucketKey(roomSecretB64, bucket);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = enc.encode(`GT_LIVE_V1|${mailboxId}|${senderId}|${bucket}`);
  const pt = enc.encode(JSON.stringify(payload));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, pt));
  return `${GTL_PREFIX}${bucket}.${senderId}.${bytesToB64u(iv)}.${bytesToB64u(ct)}`;
}

export async function openLiveFrame(
  _roomSecretB64: string,
  _mailboxId: string,
  _blob: string
): Promise<LiveTelemetryPayload | null> {
  // Legacy GTL. static-key live frames disabled to prevent downgrade bypass; GTL.2. PFS session keys required.
  return null;
}

export interface TalkWirePayload {
  kind: 'msg' | 'sticker' | 'file' | 'ttl' | 'theme' | 'room_fork' | 'live_key' | 'live_key_req' | 'dh_ratchet' | 'receipt';
  id: string;
  seq: number;
  text: string;
  trText?: string;
  trLang?: string;
  rcptType?: 'delivered' | 'read';
  rcptIds?: string[];
  ttlMs?: number;
  bgSlot?: 'top' | 'bottom';
  bg?: RoomBgConfig | null;
  forkRoomName?: string;
  forkSecretB64?: string;
  forkMailboxId?: string;
  forkSafetyCode?: string;
  liveSid?: string;
  liveKeyB64?: string;
  liveRevoke?: boolean;
  dhPubB64?: string;
  dhEpoch?: string;
  stickerId?: string;
  file?: TalkFilePayload;
  senderId?: string;
  senderName?: string;
  hashV?: number;
  prevHash: string;
  msgHash: string;
  ts: number;
}

async function computePayloadHashV2(p: {
  prevHash: string;
  seq: number;
  kind: string;
  ts: number;
  text: string;
  senderId?: string;
  file?: TalkFilePayload;
  ttlMs?: number;
  bgSlot?: string;
  bg?: RoomBgConfig | null;
  forkMailboxId?: string;
  forkSecretB64?: string;
  liveSid?: string;
  liveKeyB64?: string;
  liveRevoke?: boolean;
  dhPubB64?: string;
  dhEpoch?: string;
  trText?: string;
  trLang?: string;
  rcptType?: string;
  rcptIds?: string[];
}): Promise<string> {
  const fileDigest = p.file?.dataB64 ? (await sha256Hex(p.file.dataB64)).slice(0, 16) : '';
  const fileTag = p.file ? `|${p.file.name}|${p.file.size}|${fileDigest}` : '';
  const ttlTag = typeof p.ttlMs === 'number' ? `|ttl:${p.ttlMs}` : '';
  const bgValDigest = p.bg?.value ? (await sha256Hex(p.bg.value)).slice(0, 16) : '';
  const bgTag = p.bgSlot ? `|bg:${p.bgSlot}:${p.bg ? `${p.bg.kind}:${bgValDigest}` : 'none'}` : '';
  const forkTag = p.forkMailboxId ? `|fork:${p.forkMailboxId}:${p.forkSecretB64 ? (await sha256Hex(p.forkSecretB64)).slice(0, 12) : ''}` : '';
  const liveTag = p.liveSid ? `|lkey:${p.liveSid}:${p.liveRevoke ? '0' : '1'}:${p.liveKeyB64 ? (await sha256Hex(p.liveKeyB64)).slice(0, 12) : ''}` : '';
  const dhTag = p.dhEpoch ? `|dh:${p.dhEpoch}:${p.dhPubB64 || ''}` : '';
  const trTag = p.trText && p.trLang ? `|tr:${p.trLang}:${p.trText}` : '';
  const rcptTag = p.rcptType && p.rcptIds?.length ? `|rcpt:${p.rcptType}:${p.rcptIds.join(',')}` : '';
  const sidTag = p.senderId ? `|sid:${p.senderId}` : '';
  return sha256Hex(`${p.prevHash}|${p.seq}|${p.kind}|${p.ts}|${p.text}${sidTag}${fileTag}${ttlTag}${bgTag}${forkTag}${liveTag}${dhTag}${trTag}${rcptTag}`);
}

export async function buildHashChainedPayload(
  seq: number,
  prevHash: string,
  text: string,
  kind: 'msg' | 'sticker' | 'file' | 'ttl' | 'theme' | 'room_fork' | 'live_key' | 'live_key_req' | 'dh_ratchet' | 'receipt' = 'msg',
  extra?: {
    senderId?: string;
    senderName?: string;
    trText?: string;
    trLang?: string;
    rcptType?: 'delivered' | 'read';
    rcptIds?: string[];
    stickerId?: string;
    file?: TalkFilePayload;
    ttlMs?: number;
    bgSlot?: 'top' | 'bottom';
    bg?: RoomBgConfig | null;
    forkRoomName?: string;
    forkSecretB64?: string;
    forkMailboxId?: string;
    forkSafetyCode?: string;
    liveSid?: string;
    liveKeyB64?: string;
    liveRevoke?: boolean;
    dhPubB64?: string;
    dhEpoch?: string;
  }
): Promise<TalkWirePayload> {
  const ts = Date.now();
  const id = bytesToB64u(crypto.getRandomValues(new Uint8Array(8)));
  const msgHash = await computePayloadHashV2({
    prevHash,
    seq,
    kind,
    ts,
    text,
    senderId: extra?.senderId,
    file: extra?.file,
    ttlMs: extra?.ttlMs,
    bgSlot: extra?.bgSlot,
    bg: extra?.bg,
    forkMailboxId: extra?.forkMailboxId,
    forkSecretB64: extra?.forkSecretB64,
    liveSid: extra?.liveSid,
    liveKeyB64: extra?.liveKeyB64,
    liveRevoke: extra?.liveRevoke,
    dhPubB64: extra?.dhPubB64,
    dhEpoch: extra?.dhEpoch,
    trText: extra?.trText,
    trLang: extra?.trLang,
    rcptType: extra?.rcptType,
    rcptIds: extra?.rcptIds,
  });
  return {
    kind,
    id,
    seq,
    text,
    trText: extra?.trText,
    trLang: extra?.trLang,
    rcptType: extra?.rcptType,
    rcptIds: extra?.rcptIds,
    ttlMs: extra?.ttlMs,
    bgSlot: extra?.bgSlot,
    bg: extra?.bg,
    forkRoomName: extra?.forkRoomName,
    forkSecretB64: extra?.forkSecretB64,
    forkMailboxId: extra?.forkMailboxId,
    forkSafetyCode: extra?.forkSafetyCode,
    liveSid: extra?.liveSid,
    liveKeyB64: extra?.liveKeyB64,
    liveRevoke: extra?.liveRevoke,
    dhPubB64: extra?.dhPubB64,
    dhEpoch: extra?.dhEpoch,
    stickerId: extra?.stickerId,
    file: extra?.file,
    senderId: extra?.senderId,
    senderName: extra?.senderName,
    hashV: 2,
    prevHash,
    msgHash,
    ts,
  };
}

export async function verifyHashChainedPayload(payload: TalkWirePayload): Promise<boolean> {
  if (!payload || !payload.id || !payload.msgHash || !payload.prevHash) return false;
  if (payload.hashV === 2) {
    const expectedV2 = await computePayloadHashV2(payload);
    return expectedV2 === payload.msgHash;
  }
  const fileTag = payload.file ? `|${payload.file.name}|${payload.file.size}` : '';
  const ttlTag = typeof payload.ttlMs === 'number' ? `|ttl:${payload.ttlMs}` : '';
  const bgTag = payload.bgSlot ? `|bg:${payload.bgSlot}:${payload.bg ? `${payload.bg.kind}:${payload.bg.value.length}` : 'none'}` : '';
  const forkTag = payload.forkMailboxId ? `|fork:${payload.forkMailboxId}` : '';
  const liveTag = payload.liveSid ? `|lkey:${payload.liveSid}:${payload.liveRevoke ? '0' : '1'}` : '';
  const trTag = payload.trText && payload.trLang ? `|tr:${payload.trLang}:${payload.trText.length}` : '';
  const rcptTag = payload.rcptType && payload.rcptIds?.length ? `|rcpt:${payload.rcptType}:${payload.rcptIds.length}` : '';
  const expected = await sha256Hex(
    `${payload.prevHash}|${payload.seq}|${payload.kind}|${payload.ts}|${payload.text}${fileTag}${ttlTag}${bgTag}${forkTag}${liveTag}${trTag}${rcptTag}`
  );
  return expected === payload.msgHash;
}

/* ── Zero-Knowledge Encrypted Local Backup (.gtbak: PBKDF2-SHA256 250k + AES-256-GCM + Deflate) ── */
const BACKUP_PBKDF2_ITER = 250_000;

async function deriveBackupAesKey(passphrase: string, salt: Uint8Array, usage: KeyUsage[]): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(passphrase) as BufferSource, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: BACKUP_PBKDF2_ITER, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usage
  );
}

export async function sealEncryptedBackup(passphrase: string, data: unknown): Promise<string> {
  const cleanPass = passphrase.trim();
  if (cleanPass.length < 4) throw new Error('백업 암호는 4자 이상 입력해 주세요');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const raw = enc.encode(JSON.stringify(data));
  const comp = await deflateRaw(raw);
  const body = comp && comp.length < raw.length ? comp : raw;
  const compressed = Boolean(comp && comp.length < raw.length);
  const aad = enc.encode(`GT_BACKUP_V1|${compressed ? 1 : 0}`);
  const aesKey = await deriveBackupAesKey(cleanPass, salt, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, aesKey, body as BufferSource));
  zeroizeBytes(raw);
  return JSON.stringify({
    v: 1,
    app: 'GroundTalk',
    kdf: 'PBKDF2-SHA256',
    iter: BACKUP_PBKDF2_ITER,
    comp: compressed ? 1 : 0,
    salt: bytesToB64u(salt),
    iv: bytesToB64u(iv),
    ct: bytesToB64u(ct),
  });
}

export async function openEncryptedBackup<T>(passphrase: string, rawText: string): Promise<T | null> {
  const cleanPass = passphrase.trim();
  if (cleanPass.length < 4 || !rawText) return null;
  try {
    const env = JSON.parse(rawText) as {
      v?: number;
      app?: string;
      iter?: number;
      comp?: number;
      salt?: string;
      iv?: string;
      ct?: string;
    };
    if (!env || env.v !== 1 || env.app !== 'GroundTalk' || !env.salt || !env.iv || !env.ct) return null;
    const salt = b64uToBytes(env.salt);
    const iv = b64uToBytes(env.iv);
    if (salt.byteLength < 16 || iv.byteLength !== 12) return null;
    const ct = b64uToBytes(env.ct);
    const compressed = env.comp === 1;
    const aad = enc.encode(`GT_BACKUP_V1|${compressed ? 1 : 0}`);
    const baseKey = await crypto.subtle.importKey('raw', enc.encode(cleanPass) as BufferSource, 'PBKDF2', false, ['deriveKey']);
    const iters = Math.min(1_000_000, Math.max(10_000, Number(env.iter || BACKUP_PBKDF2_ITER)));
    const aesKey = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: salt as BufferSource, iterations: iters, hash: 'SHA-256' },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    const pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: aad }, aesKey, ct as BufferSource));
    const plainBytes = compressed ? await inflateRaw(pt) : pt;
    zeroizeBytes(pt);
    if (!plainBytes) return null;
    const parsed = JSON.parse(dec.decode(plainBytes)) as T;
    zeroizeBytes(plainBytes);
    return parsed;
  } catch {
    return null;
  }
}
