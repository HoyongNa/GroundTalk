/**
 * GroundTalk v2.0.0 — Pure WebCrypto E2E Engine (ECDH P-256 + AES-256-GCM + SHA-256 Hash-Chain)
 * - Zero plaintext ever leaves the device.
 * - Unified Room Key model: Every NFC touch derives a fresh E2E room key + Blind Mailbox ID.
 *   Works identically for 2 people OR 3+ people invited via NFC — zero separate group mode!
 * - Every touch on the Home screen creates a brand-new independent room.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

export function bytesToB64u(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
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

export async function importAesKeyFromSecret(secretB64: string, purpose: string): Promise<CryptoKey> {
  const raw = await sha256Bytes(enc.encode(`GT_AES:${purpose}:${secretB64}`));
  return crypto.subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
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

export interface TalkWirePayload {
  kind: 'msg' | 'sticker' | 'file';
  id: string;
  seq: number;
  text: string;
  stickerId?: string;
  file?: TalkFilePayload;
  senderId?: string;
  senderName?: string;
  prevHash: string;
  msgHash: string;
  ts: number;
}

export async function buildHashChainedPayload(
  seq: number,
  prevHash: string,
  text: string,
  kind: 'msg' | 'sticker' | 'file' = 'msg',
  extra?: { senderId?: string; senderName?: string; stickerId?: string; file?: TalkFilePayload }
): Promise<TalkWirePayload> {
  const ts = Date.now();
  const id = bytesToB64u(crypto.getRandomValues(new Uint8Array(8)));
  const fileTag = extra?.file ? `|${extra.file.name}|${extra.file.size}` : '';
  const msgHash = await sha256Hex(`${prevHash}|${seq}|${kind}|${ts}|${text}${fileTag}`);
  return {
    kind,
    id,
    seq,
    text,
    stickerId: extra?.stickerId,
    file: extra?.file,
    senderId: extra?.senderId,
    senderName: extra?.senderName,
    prevHash,
    msgHash,
    ts,
  };
}

export async function verifyHashChainedPayload(p: TalkWirePayload): Promise<boolean> {
  const fileTag = p.file ? `|${p.file.name}|${p.file.size}` : '';
  const expected = await sha256Hex(`${p.prevHash}|${p.seq}|${p.kind}|${p.ts}|${p.text}${fileTag}`);
  return expected === p.msgHash;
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
  return importAesKeyFromSecret(bytesToB64u(bits), 'PC_MIRROR_RAM_V1');
}
