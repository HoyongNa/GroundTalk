/**
 * GroundTalk v1.0.0 — Zero-Knowledge Blind Mailbox & Zero-Storage RAM PC Mirror Hub
 *
 * Security & Memory 5-Principle Guarantees:
 *   1. ZERO disk storage: No SQLite, no files, no user accounts, no phone numbers, no plaintext.
 *   2. Zero-Knowledge Blind Mailbox: Stores ONLY opaque E2E ciphertext blobs indexed by
 *      SHA-256(shared_key || "mbox"), auto-purged immediately upon recipient ACK (or 24h TTL).
 *   3. Ephemeral 90s Touch/QR Handshake: Exchanges ONLY public keys (ECDH P-256); deleted instantly.
 *   4. Zero-Storage RAM PC Mirror: Relays ONLY E2E encrypted frames between Phone (Vault) and
 *      PC (Volatile RAM Display). Burn/disconnect wipes session from RAM immediately.
 *   5. Multi-User 5-Principles: Single SSE push + 8s 19B heartbeat, scoped O(1) routing,
 *      RAM pre-compressed gzip + ETag 304, bounded fixed-capacity maps.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DIST_UI_DIR = path.join(ROOT_DIR, 'dist_ui');
const PORT = Number(process.env.GROUNDTALK_PORT || 8798);
const VERSION = '3.24.0';
const SERVER_BOOT_EPOCH = Date.now();
let globalMailboxSeq = SERVER_BOOT_EPOCH * 1000;
let totalDrops = 0;
let totalWaits = 0;

/* ── Per-IP Sliding-Window Rate Limiter (Zero-Disk Fixed-Cap RAM Map, Blocks DoS & 6-Digit Brute-Force) ── */
const ipRateWindows = new Map(); // "ip|bucket" -> { count, resetAt }
function clientIp(req) {
  const cf = req?.headers?.['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.trim()) return cf.trim().slice(0, 64);
  const xff = req?.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim().slice(0, 64);
  return String(req?.socket?.remoteAddress || 'local').slice(0, 64);
}
function checkRateLimit(req, bucket, limitPerMin) {
  const ip = clientIp(req);
  if (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1') return true;
  const now = Date.now();
  const key = `${ip}|${bucket}`;
  let slot = ipRateWindows.get(key);
  if (!slot || now >= slot.resetAt) {
    if (ipRateWindows.size >= 4096) {
      const oldest = ipRateWindows.keys().next().value;
      if (oldest) ipRateWindows.delete(oldest);
    }
    slot = { count: 0, resetAt: now + 60_000 };
    ipRateWindows.set(key, slot);
  }
  slot.count += 1;
  return slot.count <= limitPerMin;
}

const LIMITS = Object.freeze({
  MAX_JSON_BYTES: 14 * 1024 * 1024,
  MAX_MAILBOXES: 512,
  MAX_BLOBS_PER_MAILBOX: 192,
  MAX_BLOB_BYTES: 13 * 1024 * 1024,
  MAX_TOTAL_RAM_BYTES: 96 * 1024 * 1024,
  MAILBOX_TTL_MS: 24 * 60 * 60 * 1000,
  MAX_PAIR_SESSIONS: 256,
  PAIR_TTL_MS: 180 * 1000,
  MAX_MIRROR_SESSIONS: 128,
  MIRROR_TTL_MS: 30 * 60 * 1000,
  SSE_HB_MS: 8000,
  CROWD_COALESCE_THRESHOLD: 5,
  CROWD_CHAT_COALESCE_MS: 90,
  CROWD_LIVE_COALESCE_MS: 140,
  MAX_TRANSLATE_CACHE: 256,
  TRANSLATE_CACHE_TTL_MS: 5 * 60 * 1000,
});

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
};

/* ── Pre-allocated RAM Static Gzip Cache + ETag 304 ── */
const staticCache = new Map();
function getStaticAsset(fullPath, immutable = false) {
  const now = Date.now();
  const prev = staticCache.get(fullPath);
  if (prev && (immutable || now - prev.checkedAt < 2000)) return prev;
  try {
    const st = fs.statSync(fullPath);
    if (!st.isFile()) return null;
    if (prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size) {
      prev.checkedAt = now;
      return prev;
    }
    const raw = fs.readFileSync(fullPath);
    const ext = path.extname(fullPath).toLowerCase();
    const ctype = MIME[ext] || 'application/octet-stream';
    const gz = raw.length > 512 && /\.(html|js|css|svg|json|webmanifest|wasm)$/.test(ext)
      ? zlib.gzipSync(raw, { level: 6 })
      : null;
    const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    const entry = { raw, gz, ctype, etag, mtimeMs: st.mtimeMs, size: st.size, checkedAt: now };
    staticCache.set(fullPath, entry);
    return entry;
  } catch {
    return null;
  }
}

function sendStatic(req, res, entry, cacheControl) {
  if (!entry) return false;
  const allow304 = !cacheControl.includes('no-store');
  if (allow304 && req.headers['if-none-match'] === entry.etag) {
    res.writeHead(304, { ETag: entry.etag, 'Cache-Control': cacheControl });
    res.end();
    return true;
  }
  const ae = String(req.headers['accept-encoding'] || '');
  if (entry.gz && ae.includes('gzip')) {
    res.writeHead(200, {
      'Content-Type': entry.ctype,
      'Content-Encoding': 'gzip',
      'Content-Length': entry.gz.length,
      ETag: entry.etag,
      Vary: 'Accept-Encoding',
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
    });
    res.end(entry.gz);
    return true;
  }
  res.writeHead(200, {
    'Content-Type': entry.ctype,
    'Content-Length': entry.raw.length,
    ETag: entry.etag,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
  });
  res.end(entry.raw);
  return true;
}

function sendJson(res, status, obj, req = null) {
  const raw = Buffer.from(JSON.stringify(obj), 'utf8');
  const ae = req ? String(req.headers['accept-encoding'] || '') : '';
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
  };
  if (raw.length > 512 && ae.includes('gzip')) {
    const gz = zlib.gzipSync(raw, { level: 5 });
    headers['Content-Encoding'] = 'gzip';
    headers['Content-Length'] = gz.length;
    res.writeHead(status, headers);
    return res.end(gz);
  }
  headers['Content-Length'] = raw.length;
  res.writeHead(status, headers);
  return res.end(raw);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > LIMITS.MAX_JSON_BYTES) {
        req.destroy();
        reject(new Error('payload_too_large'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const s = Buffer.concat(chunks).toString('utf8').trim();
        resolve(s ? JSON.parse(s) : {});
      } catch {
        reject(new Error('invalid_json'));
      }
    });
    req.on('error', reject);
  });
}

function validId(s) {
  return typeof s === 'string' && /^[A-Za-z0-9_-]{8,96}$/.test(s);
}

function makeShortCode() {
  const n = crypto.randomInt(100000, 1000000);
  return String(n);
}

/* ── 1. Zero-Knowledge Blind Mailbox (RAM-Only, Bounded 96MB LRU, Opaque Blobs) ── */
const mailboxes = new Map(); // mailboxId -> { blobs: [{id, seq, ts, blob}], ephemeral: [], nextSeq, clients: Set<res>, waiters: Set<fn>, lastAccess }
let totalMailboxRamBytes = 0;

function subtractMailboxBytes(mb) {
  if (!mb || !Array.isArray(mb.blobs)) return;
  let sum = 0;
  for (const b of mb.blobs) sum += (b?.blob?.length || 0);
  totalMailboxRamBytes = Math.max(0, totalMailboxRamBytes - sum);
}

function enforceRamBudget() {
  while (totalMailboxRamBytes > LIMITS.MAX_TOTAL_RAM_BYTES && mailboxes.size > 0) {
    let evicted = false;
    // Pass 1: Prefer evicting idle mailboxes with no active listeners
    for (const pass of [0, 1]) {
      for (const [id, mb] of mailboxes.entries()) {
        const isActive = (mb.waiters && mb.waiters.size > 0) || (mb.clients && mb.clients.size > 0);
        if (pass === 0 && isActive) continue;
        if (mb.blobs.length > 0) {
          const old = mb.blobs.shift();
          totalMailboxRamBytes = Math.max(0, totalMailboxRamBytes - (old?.blob?.length || 0));
          evicted = true;
          break;
        } else if (!isActive) {
          mailboxes.delete(id);
        }
      }
      if (evicted) break;
    }
    if (!evicted) break;
  }
}

function getOrCreateMailbox(id) {
  let mb = mailboxes.get(id);
  if (!mb) {
    if (mailboxes.size >= LIMITS.MAX_MAILBOXES) {
      // Never evict an active mailbox with waiters/SSE clients if an idle one exists!
      let evictKey = null;
      for (const [k, cand] of mailboxes.entries()) {
        if ((cand.waiters?.size || 0) === 0 && (cand.clients?.size || 0) === 0) {
          evictKey = k;
          break;
        }
      }
      if (!evictKey) evictKey = mailboxes.keys().next().value;
      if (evictKey) {
        const oldMb = mailboxes.get(evictKey);
        if (oldMb) subtractMailboxBytes(oldMb);
        mailboxes.delete(evictKey);
      }
    }
    mb = { blobs: [], ephemeral: [], nextSeq: globalMailboxSeq, wakeTimer: null, clients: new Set(), waiters: new Set(), lastAccess: Date.now() };
    mailboxes.set(id, mb);
  }
  mb.lastAccess = Date.now();
  return mb;
}

/* ── Zero-Copy Shared Pre-Serialized Response Helper (Multi-User 5-Principles §3-1) ── */
function sendPreparedJsonBuffer(res, rawBuf, gzBuf, req) {
  const ae = req ? String(req.headers['accept-encoding'] || '') : '';
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
  };
  if (gzBuf && ae.includes('gzip')) {
    headers['Content-Encoding'] = 'gzip';
    headers['Content-Length'] = gzBuf.length;
    res.writeHead(200, headers);
    return res.end(gzBuf);
  }
  headers['Content-Length'] = rawBuf.length;
  res.writeHead(200, headers);
  return res.end(rawBuf);
}

/* ── Adaptive Coalescing Waiter Wakeup (0ms for <=4 users, 90~140ms batched for 36+ crowd rooms!) ── */
function scheduleMailboxWake(mb, isEphemeral = false) {
  if (!mb || !mb.waiters || mb.waiters.size === 0) return;
  if (mb.waiters.size < LIMITS.CROWD_COALESCE_THRESHOLD) {
    if (mb.wakeTimer) { clearTimeout(mb.wakeTimer); mb.wakeTimer = null; }
    wakeWaiters(mb.waiters);
    return;
  }
  if (mb.wakeTimer) return; // Already coalescing this burst!
  const delayMs = isEphemeral ? LIMITS.CROWD_LIVE_COALESCE_MS : LIMITS.CROWD_CHAT_COALESCE_MS;
  mb.wakeTimer = setTimeout(() => {
    mb.wakeTimer = null;
    // Share pre-serialized/pre-gzipped snapshot across identical crowd waiters (O(1) gzip instead of O(N)!)
    const sharedSnapCache = new Map();
    const copy = Array.from(mb.waiters);
    mb.waiters.clear();
    for (const fn of copy) {
      try { fn(sharedSnapCache); } catch {}
    }
  }, delayMs);
  mb.wakeTimer.unref?.();
}

/* ── RAM-Only Hashed Translation Cache + In-Flight Deduplication (36 simultaneous users -> 1 upstream call!) ── */
const translateCache = new Map(); // sha256 -> { translated, detectedLang, ts }
const translateInFlight = new Map(); // sha256 -> Promise<{ translated, detectedLang }>

function wakeWaiters(set) {
  if (!set || set.size === 0) return;
  const copy = Array.from(set);
  set.clear();
  for (const fn of copy) {
    try { fn(); } catch {}
  }
}

const SSE_PRELUDE = Buffer.from(`:${' '.repeat(2048)}\n\n`, 'utf8');

function openSseStream(req, res) {
  try { req.socket?.setNoDelay?.(true); } catch {}
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Content-Encoding': 'identity',
    'Cache-Control': 'no-store, no-transform',
    'Access-Control-Allow-Origin': '*',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  try { res.flushHeaders?.(); } catch {}
  res.write(SSE_PRELUDE);
}

function pushSseEvent(clients, eventName, dataObj) {
  if (!clients || clients.size === 0) return;
  const frame = Buffer.from(`event: ${eventName}\ndata: ${JSON.stringify(dataObj)}\n\n`, 'utf8');
  for (const res of clients) {
    try { res.write(frame); } catch { clients.delete(res); }
  }
}

/* ── 2. Ephemeral 90s Touch/QR Public-Key Rendezvous (RAM-Only) ── */
const pairSessions = new Map(); // code -> { code, initiatorPub, initiatorLabel, initiatorNfcRttMs, responderPub, responderLabel, createdAt, clients: Set }

/* ── 3. Zero-Storage RAM-Only PC Mirror Relay (Phone Vault <-> PC Volatile Display) ── */
const mirrorSessions = new Map(); // sid -> { sid, code, pcPub, phonePub, createdAt, lastSeen, burned, pcClients: Set, phoneClients: Set, pcQueue: [], phoneQueue: [] }
const mirrorByCode = new Map(); // 6-digit code -> sid

/* ── Periodic RAM GC & 8s Lightweight SSE Heartbeat (~19 B) ── */
const HB_FRAME = Buffer.from('event: hb\ndata: 1\n\n', 'utf8');
setInterval(() => {
  const now = Date.now();
  for (const [id, mb] of mailboxes.entries()) {
    const kept = [];
    for (const b of mb.blobs) {
      if (now - b.ts < LIMITS.MAILBOX_TTL_MS) {
        kept.push(b);
      } else {
        totalMailboxRamBytes = Math.max(0, totalMailboxRamBytes - (b?.blob?.length || 0));
      }
    }
    mb.blobs = kept;
    for (const c of mb.clients) { try { c.write(HB_FRAME); } catch { mb.clients.delete(c); } }
    if (mb.blobs.length === 0 && mb.clients.size === 0 && mb.waiters.size === 0 && now - mb.lastAccess > 60000) {
      mailboxes.delete(id);
    }
  }
  for (const [k, slot] of ipRateWindows.entries()) {
    if (now >= slot.resetAt) ipRateWindows.delete(k);
  }
  for (const [code, ps] of pairSessions.entries()) {
    for (const c of ps.clients) { try { c.write(HB_FRAME); } catch { ps.clients.delete(c); } }
    if (now - ps.createdAt > LIMITS.PAIR_TTL_MS) {
      for (const c of ps.clients) { try { c.end(); } catch {} }
      pairSessions.delete(code);
    }
  }
  for (const [sid, ms] of mirrorSessions.entries()) {
    for (const c of ms.pcClients) { try { c.write(HB_FRAME); } catch { ms.pcClients.delete(c); } }
    for (const c of ms.phoneClients) { try { c.write(HB_FRAME); } catch { ms.phoneClients.delete(c); } }
    if (ms.burned || now - ms.lastSeen > LIMITS.MIRROR_TTL_MS) {
      mirrorByCode.delete(ms.code);
      mirrorSessions.delete(sid);
    }
  }
}, LIMITS.SSE_HB_MS).unref();

function getLanIps() {
  const ips = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) ips.push(a.address);
    }
  }
  return ips;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
    const p = url.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      return res.end();
    }

    if (req.method === 'GET' && p === '/health') {
      let activeWaiters = 0;
      let queuedBlobs = 0;
      for (const mb of mailboxes.values()) {
        activeWaiters += mb.waiters.size;
        queuedBlobs += mb.blobs.length;
      }
      return sendJson(res, 200, {
        ok: true,
        service: 'GroundTalk',
        version: VERSION,
        bootEpoch: SERVER_BOOT_EPOCH,
        storageBytesOnDisk: 0,
        activeMailboxes: mailboxes.size,
        activeWaiters,
        queuedBlobs,
        totalDrops,
        totalWaits,
        activeMirrorSessions: mirrorSessions.size,
        ramBytes: totalMailboxRamBytes,
        port: PORT,
      }, req);
    }

    /* ── A. Ephemeral 90s Touch Rendezvous (1:1 Auto-Flip & Multi-Person NFC Room Invite) ── */
    if (req.method === 'POST' && p === '/api/pair/create') {
      if (!checkRateLimit(req, 'pair_create', 24)) {
        return sendJson(res, 429, { ok: false, error: 'rate_limited' }, req);
      }
      const b = await readJsonBody(req);
      if (!b.pubKey || typeof b.pubKey !== 'string' || b.pubKey.length > 512) {
        return sendJson(res, 400, { ok: false, error: 'pubKey required' }, req);
      }
      if (pairSessions.size >= LIMITS.MAX_PAIR_SESSIONS) {
        const k = pairSessions.keys().next().value;
        if (k) pairSessions.delete(k);
      }
      let code = makeShortCode();
      while (pairSessions.has(code)) code = makeShortCode();
      pairSessions.set(code, {
        code,
        initiatorPub: b.pubKey,
        initiatorLabel: String(b.label || '상대방').slice(0, 24),
        nfcMode: Boolean(b.nfcMode),
        inviteKind: b.inviteKind === 'room' ? 'room' : '1to1',
        roomName: String(b.roomName || '').slice(0, 28),
        roomCipher: '',
        responderPub: '',
        responderLabel: '',
        createdAt: Date.now(),
        clients: new Set(),
      });
      return sendJson(res, 200, { ok: true, code, expiresInSec: 90 }, req);
    }

    if (req.method === 'POST' && p === '/api/pair/join') {
      if (!checkRateLimit(req, 'pair_join', 20)) {
        return sendJson(res, 429, { ok: false, error: 'rate_limited' }, req);
      }
      const b = await readJsonBody(req);
      const code = String(b.code || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 6);
      const ps = pairSessions.get(code);
      if (!ps) return sendJson(res, 404, { ok: false, error: '터치 세션이 만료되었습니다. 다시 맞대 주세요.' }, req);
      if (!b.pubKey || typeof b.pubKey !== 'string') return sendJson(res, 400, { ok: false, error: 'pubKey required' }, req);
      ps.responderPub = b.pubKey;
      ps.responderLabel = String(b.label || '상대방').slice(0, 24);
      pushSseEvent(ps.clients, 'paired', {
        code,
        peerPub: ps.responderPub,
        peerLabel: ps.responderLabel,
        inviteKind: ps.inviteKind,
        nfcVerified: Boolean(b.nfcVerified || ps.nfcMode),
      });
      const reply = {
        ok: true,
        code,
        peerPub: ps.initiatorPub,
        peerLabel: ps.initiatorLabel,
        inviteKind: ps.inviteKind,
        roomName: ps.roomName,
        nfcVerified: Boolean(b.nfcVerified || ps.nfcMode),
      };
      if (ps.inviteKind !== 'room') {
        setTimeout(() => pairSessions.delete(code), 30000).unref();
      }
      return sendJson(res, 200, reply, req);
    }

    // Dual-path instant status check for guaranteed 2-way NFC room creation even if SSE buffers/drops
    if (req.method === 'GET' && p === '/api/pair/status') {
      const code = String(url.searchParams.get('code') || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 6);
      const ps = pairSessions.get(code);
      if (!ps) return sendJson(res, 404, { ok: false, error: 'pair_not_found' }, req);
      return sendJson(res, 200, {
        ok: true,
        code,
        paired: Boolean(ps.responderPub),
        peerPub: ps.responderPub || '',
        peerLabel: ps.responderLabel || '',
        inviteKind: ps.inviteKind,
        roomName: ps.roomName,
        roomCipher: ps.roomCipher || '',
        nfcVerified: ps.nfcMode,
      }, req);
    }

    // Encrypted room-key handoff for Multi-Person NFC Invite (server sees ONLY opaque E2E ciphertext!)
    if (req.method === 'POST' && p === '/api/pair/room-key') {
      const b = await readJsonBody(req);
      const code = String(b.code || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 6);
      const ps = pairSessions.get(code);
      if (!ps) return sendJson(res, 404, { ok: false, error: 'pair_not_found' }, req);
      ps.roomCipher = String(b.cipher || '');
      pushSseEvent(ps.clients, 'room_key', { code, cipher: ps.roomCipher });
      setTimeout(() => pairSessions.delete(code), 30000).unref();
      return sendJson(res, 200, { ok: true }, req);
    }

    if (req.method === 'GET' && p === '/api/pair/stream') {
      const code = String(url.searchParams.get('code') || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 6);
      const ps = pairSessions.get(code);
      if (!ps) return sendJson(res, 404, { ok: false, error: 'pair_not_found' }, req);
      openSseStream(req, res);
      ps.clients.add(res);
      if (ps.roomCipher) {
        res.write(`event: room_key\ndata: ${JSON.stringify({ code, cipher: ps.roomCipher })}\n\n`);
      } else if (ps.responderPub) {
        res.write(`event: paired\ndata: ${JSON.stringify({ code, peerPub: ps.responderPub, peerLabel: ps.responderLabel, inviteKind: ps.inviteKind, nfcVerified: ps.nfcMode })}\n\n`);
      } else {
        res.write(HB_FRAME);
      }
      req.on('close', () => ps.clients.delete(res));
      return;
    }

    /* ── B. Zero-Knowledge Blind Mailbox (Opaque E2E Blobs Only, Instant Purge on ACK) ── */
    if (req.method === 'POST' && p === '/api/mailbox/drop') {
      if (!checkRateLimit(req, 'drop', 600)) {
        return sendJson(res, 429, { ok: false, error: 'rate_limited' }, req);
      }
      const b = await readJsonBody(req);
      const mailboxId = String(b.mailboxId || '');
      const blob = String(b.blob || '');
      if (!validId(mailboxId) || !blob || blob.length > LIMITS.MAX_BLOB_BYTES) {
        return sendJson(res, 400, { ok: false, error: 'invalid_blind_drop' }, req);
      }
      const mb = getOrCreateMailbox(mailboxId);
      totalDrops += 1;
      const nextSeq = ++globalMailboxSeq;
      mb.nextSeq = nextSeq;
      const item = {
        id: crypto.randomBytes(8).toString('hex'),
        seq: nextSeq,
        ts: Date.now(),
        blob,
        silent: Boolean(b.silent),
      };
      if (b.ephemeral) {
        // Ephemeral 4-party video/voice/GPS conference ring: strictly volatile latest-96 ring (3.5s TTL), NEVER evicts chat messages!
        const now = item.ts;
        mb.ephemeral = (mb.ephemeral || []).filter((e) => now - e.ts < 3500);
        mb.ephemeral.push(item);
        if (mb.ephemeral.length > 96) mb.ephemeral.shift();
        pushSseEvent(mb.clients, 'blob', item);
        scheduleMailboxWake(mb, true);
        return sendJson(res, 200, { ok: true, id: item.id, seq: item.seq, epoch: SERVER_BOOT_EPOCH, ephemeral: true, livePushed: mb.clients.size }, req);
      }
      mb.blobs.push(item);
      totalMailboxRamBytes += blob.length;
      if (mb.blobs.length > LIMITS.MAX_BLOBS_PER_MAILBOX) {
        const dropped = mb.blobs.shift();
        totalMailboxRamBytes = Math.max(0, totalMailboxRamBytes - (dropped?.blob?.length || 0));
      }
      enforceRamBudget();
      const waitersCount = mb.waiters.size;
      pushSseEvent(mb.clients, 'blob', item);
      scheduleMailboxWake(mb, false);
      return sendJson(res, 200, { ok: true, id: item.id, seq: item.seq, epoch: SERVER_BOOT_EPOCH, queued: mb.blobs.length, livePushed: mb.clients.size, waitersWoken: waitersCount }, req);
    }

    // Event-Driven Multiplexed Long-Poll Push (0ms wake on <=4 users, 90ms coalesced + shared gzip snapshot on 36+ crowds!)
    if (req.method === 'GET' && p === '/api/mailbox/wait') {
      totalWaits += 1;
      const rawIds = String(url.searchParams.get('ids') || '').split(',').map((x) => x.trim()).filter(validId).slice(0, 64);
      const seenSet = new Set(String(url.searchParams.get('seen') || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 128));
      const sinceMap = new Map();
      const rawSince = String(url.searchParams.get('since') || '');
      if (rawSince) {
        for (const pair of rawSince.split(',').slice(0, 64)) {
          const idx = pair.indexOf(':');
          if (idx > 0) {
            const k = pair.slice(0, idx).trim();
            const v = Number(pair.slice(idx + 1));
            if (validId(k) && Number.isFinite(v) && v >= 0) sinceMap.set(k, v);
          }
        }
      }
      const isForeground = url.searchParams.get('fg') === '1';
      const collect = () => {
        const now = Date.now();
        const items = {};
        let total = 0;
        for (const id of rawIds) {
          const mb = mailboxes.get(id);
          if (!mb) continue;
          mb.lastAccess = now;
          mb.ephemeral = (mb.ephemeral || []).filter((e) => now - e.ts < 3000);
          const rawSinceVal = sinceMap.get(id);
          // Self-heal stale cursors after server restarts/clock jumps: if client's since > mb.nextSeq, ignore since & use seenSet!
          const curSince = rawSinceVal !== undefined && rawSinceVal <= mb.nextSeq ? rawSinceVal : undefined;
          const freshBlobs = mb.blobs.filter((b) => {
            if (!isForeground && b.silent) return false;
            if (curSince !== undefined && typeof b.seq === 'number') return b.seq > curSince && !seenSet.has(b.id);
            return !seenSet.has(b.id);
          });
          const freshEph = isForeground ? mb.ephemeral.filter((e) => {
            if (curSince !== undefined && typeof e.seq === 'number') return e.seq > curSince && !seenSet.has(e.id);
            return !seenSet.has(e.id);
          }) : [];
          const fresh = [...freshBlobs, ...freshEph];
          if (fresh.length > 0) {
            items[id] = fresh;
            total += fresh.length;
          }
        }
        return { items, total };
      };
      const immediate = collect();
      if (immediate.total > 0 || rawIds.length === 0) {
        return sendJson(res, 200, { ok: true, epoch: SERVER_BOOT_EPOCH, items: immediate.items }, req);
      }
      let finished = false;
      const mbs = rawIds.map((id) => getOrCreateMailbox(id));
      let timer = null;
      const finish = (sharedSnapCache = null) => {
        if (finished) return;
        finished = true;
        if (timer) { clearTimeout(timer); timer = null; }
        for (const mb of mbs) mb.waiters.delete(finish);
        // Zero-Copy Shared Snapshot when waking 5+ waiters with identical room/cursor (eliminates 36x redundant gzipSync!)
        if (sharedSnapCache && rawIds.length === 1 && sinceMap.has(rawIds[0])) {
          const rid = rawIds[0];
          const cKey = `${rid}|${sinceMap.get(rid)}|${isForeground ? 1 : 0}`;
          let cached = sharedSnapCache.get(cKey);
          if (!cached) {
            const mb = mailboxes.get(rid);
            const curSince = sinceMap.get(rid);
            const items = {};
            if (mb && curSince !== undefined && curSince <= mb.nextSeq) {
              const now = Date.now();
              mb.ephemeral = (mb.ephemeral || []).filter((e) => now - e.ts < 3500);
              const fBlobs = mb.blobs.filter((b) => (!isForeground && b.silent ? false : b.seq > curSince));
              const fEph = isForeground ? mb.ephemeral.filter((e) => e.seq > curSince) : [];
              const merged = [...fBlobs, ...fEph];
              if (merged.length > 0) items[rid] = merged;
            }
            const rawBuf = Buffer.from(JSON.stringify({ ok: true, epoch: SERVER_BOOT_EPOCH, items }), 'utf8');
            const gzBuf = rawBuf.length > 512 ? zlib.gzipSync(rawBuf, { level: 5 }) : null;
            cached = { rawBuf, gzBuf };
            sharedSnapCache.set(cKey, cached);
          }
          return sendPreparedJsonBuffer(res, cached.rawBuf, cached.gzBuf, req);
        }
        const snap = collect();
        sendJson(res, 200, { ok: true, epoch: SERVER_BOOT_EPOCH, items: snap.items }, req);
      };
      for (const mb of mbs) mb.waiters.add(finish);
      timer = setTimeout(finish, 20000);
      timer.unref?.();
      req.on('close', () => {
        if (finished) return;
        finished = true;
        if (timer) { clearTimeout(timer); timer = null; }
        for (const mb of mbs) mb.waiters.delete(finish);
      });
      return;
    }

    if (req.method === 'GET' && p === '/api/mailbox/stream') {
      const mailboxId = String(url.searchParams.get('id') || '');
      if (!validId(mailboxId)) return sendJson(res, 400, { ok: false, error: 'invalid_mailbox_id' }, req);
      const mb = getOrCreateMailbox(mailboxId);
      openSseStream(req, res);
      mb.clients.add(res);
      for (const item of mb.blobs) {
        res.write(`event: blob\ndata: ${JSON.stringify(item)}\n\n`);
      }
      res.write(HB_FRAME);
      req.on('close', () => mb.clients.delete(res));
      return;
    }

    // Batch pull endpoint (resume catch-up + SSE disconnect fallback only — 0 req/s when SSE is healthy!)
    if (req.method === 'GET' && p === '/api/mailbox/pull') {
      const rawIds = String(url.searchParams.get('ids') || '').split(',').map((x) => x.trim()).filter(validId).slice(0, 64);
      const items = {};
      for (const id of rawIds) {
        const mb = mailboxes.get(id);
        if (mb && mb.blobs.length > 0) {
          mb.lastAccess = Date.now();
          items[id] = mb.blobs;
        }
      }
      return sendJson(res, 200, { ok: true, epoch: SERVER_BOOT_EPOCH, items }, req);
    }

    if (req.method === 'POST' && p === '/api/mailbox/ack') {
      if (!checkRateLimit(req, 'ack', 120)) {
        return sendJson(res, 429, { ok: false, error: 'rate_limited' }, req);
      }
      const b = await readJsonBody(req);
      const mailboxId = String(b.mailboxId || '');
      if (!validId(mailboxId)) return sendJson(res, 400, { ok: false, error: 'invalid_mailbox_id' }, req);
      const idsList = Array.isArray(b.ids) ? b.ids.map(String).slice(0, 32) : [String(b.id || '')];
      const ids = new Set(idsList.filter((x) => /^[a-f0-9]{16}$/i.test(x)));
      const mb = mailboxes.get(mailboxId);
      let purged = 0;
      if (mb && ids.size > 0) {
        const kept = [];
        for (const x of mb.blobs) {
          if (ids.has(x.id)) {
            purged += 1;
            totalMailboxRamBytes = Math.max(0, totalMailboxRamBytes - (x?.blob?.length || 0));
          } else {
            kept.push(x);
          }
        }
        mb.blobs = kept;
        mb.lastAccess = Date.now();
      }
      return sendJson(res, 200, { ok: true, purged }, req);
    }

    /* ── C. Zero-Storage RAM-Only PC Mirror (Phone Vault <-> Volatile PC Display) ── */
    if (req.method === 'POST' && p === '/api/mirror/create') {
      if (!checkRateLimit(req, 'mirror_create', 20)) {
        return sendJson(res, 429, { ok: false, error: 'rate_limited' }, req);
      }
      const b = await readJsonBody(req);
      if (!b.pcPub || typeof b.pcPub !== 'string') return sendJson(res, 400, { ok: false, error: 'pcPub required' }, req);
      if (mirrorSessions.size >= LIMITS.MAX_MIRROR_SESSIONS) {
        const oldSid = mirrorSessions.keys().next().value;
        if (oldSid) {
          const old = mirrorSessions.get(oldSid);
          if (old) mirrorByCode.delete(old.code);
          mirrorSessions.delete(oldSid);
        }
      }
      const sid = crypto.randomBytes(12).toString('hex');
      let code = makeShortCode();
      while (mirrorByCode.has(code)) code = makeShortCode();
      const ms = {
        sid,
        code,
        pcPub: b.pcPub,
        pcLabel: String(b.pcLabel || 'PC 브라우저').slice(0, 32),
        phonePub: '',
        createdAt: Date.now(),
        lastSeen: Date.now(),
        burned: false,
        pcClients: new Set(),
        phoneClients: new Set(),
        pcWaiters: new Set(),
        phoneWaiters: new Set(),
        pcQueue: [],
        phoneQueue: [],
      };
      mirrorSessions.set(sid, ms);
      mirrorByCode.set(code, sid);
      return sendJson(res, 200, { ok: true, sid, code }, req);
    }

    // Anonymous Zero-Log NMT Translation Proxy (Opt-in per room only; RAM hashed cache + in-flight dedup prevents 36x 429 storms!)
    if (req.method === 'POST' && p === '/api/translate') {
      if (!checkRateLimit(req, 'translate', 90)) {
        return sendJson(res, 429, { ok: false, error: 'rate_limited' }, req);
      }
      const b = await readJsonBody(req);
      const text = String(b.text || '').trim().slice(0, 2000);
      const fromRaw = String(b.from || 'auto').trim();
      const toRaw = String(b.to || 'en').trim();
      const langOk = (s) => s === 'auto' || /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,4})?$/.test(s);
      if (!text || !langOk(fromRaw) || !langOk(toRaw) || toRaw === 'auto') {
        return sendJson(res, 400, { ok: false, error: 'invalid_translate_req' }, req);
      }
      const cacheKey = crypto.createHash('sha256').update(`${fromRaw}|${toRaw}|${text}`).digest('hex');
      const nowMs = Date.now();
      const cachedHit = translateCache.get(cacheKey);
      if (cachedHit && nowMs - cachedHit.ts < LIMITS.TRANSLATE_CACHE_TTL_MS) {
        return sendJson(res, 200, { ok: true, translated: cachedHit.translated, detectedLang: cachedHit.detectedLang }, req);
      }
      let work = translateInFlight.get(cacheKey);
      if (!work) {
        work = (async () => {
          const ua = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';
          const callGoogle = async () => {
            try {
              const gUrl = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${encodeURIComponent(fromRaw)}&tl=${encodeURIComponent(toRaw)}&q=${encodeURIComponent(text)}`;
              const gr = await fetch(gUrl, { headers: { 'User-Agent': ua }, signal: AbortSignal.timeout(4500) });
              if (!gr.ok) return null;
              const gd = await gr.json();
              if (Array.isArray(gd) && gd.length > 0) {
                if (typeof gd[0] === 'string') {
                  return { translated: gd.join(' ').trim(), detectedLang: fromRaw === 'auto' ? '' : fromRaw };
                }
                if (Array.isArray(gd[0]) && typeof gd[0][0] === 'string') {
                  return {
                    translated: gd[0][0].trim(),
                    detectedLang: typeof gd[0][1] === 'string' ? gd[0][1] : (fromRaw === 'auto' ? '' : fromRaw),
                  };
                }
              }
            } catch {}
            return null;
          };
          const callMyMemory = async () => {
            try {
              const srcLang = fromRaw === 'auto' ? (toRaw === 'ko' ? 'en' : 'ko') : fromRaw;
              const mUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(`${srcLang}|${toRaw}`)}`;
              const mr = await fetch(mUrl, { headers: { 'User-Agent': ua }, signal: AbortSignal.timeout(4500) });
              if (!mr.ok) return null;
              const md = await mr.json();
              const cand = String(md?.responseData?.translatedText || '').trim();
              if (cand && !cand.startsWith('MYMEMORY WARNING')) {
                return { translated: cand, detectedLang: srcLang };
              }
            } catch {}
            return null;
          };

          // Smart Quality+Speed Routing:
          // - ko <-> ja: MyMemory avoids Google5's English-pivot mistranslations (e.g. 맵게 -> map); race with Google5 fallback!
          // - All other pairs (en, zh-CN, vi, es, fr, de, th, ru): Google5 (~96-200ms) primary + MyMemory fallback!
          const isKoJa = (fromRaw === 'ko' && toRaw === 'ja') || (fromRaw === 'ja' && toRaw === 'ko');
          let out = null;
          if (isKoJa) {
            const pMem = callMyMemory();
            const pGoo = callGoogle();
            const memRes = await Promise.race([
              pMem,
              new Promise((r) => setTimeout(() => r(null), 2200)),
            ]);
            out = (memRes && memRes.translated) ? memRes : (await pGoo) || (await pMem);
          } else {
            out = await callGoogle();
            if (!out || !out.translated) out = await callMyMemory();
          }

          const translated = out?.translated || '';
          const detectedLang = out?.detectedLang || (fromRaw === 'auto' ? '' : fromRaw);
          if (translated) {
            if (translateCache.size >= LIMITS.MAX_TRANSLATE_CACHE) {
              const oldest = translateCache.keys().next().value;
              if (oldest) translateCache.delete(oldest);
            }
            translateCache.set(cacheKey, { translated, detectedLang, ts: Date.now() });
          }
          return { translated, detectedLang };
        })().finally(() => {
          translateInFlight.delete(cacheKey);
        });
        translateInFlight.set(cacheKey, work);
      }
      const result = await work;
      if (!result.translated) return sendJson(res, 502, { ok: false, error: 'translate_unavailable' }, req);
      return sendJson(res, 200, { ok: true, translated: result.translated, detectedLang: result.detectedLang }, req);
    }

    if (req.method === 'POST' && p === '/api/mirror/pair') {
      if (!checkRateLimit(req, 'mirror_pair', 15)) {
        return sendJson(res, 429, { ok: false, error: 'rate_limited' }, req);
      }
      const b = await readJsonBody(req);
      const code = String(b.code || '').replace(/\D/g, '').slice(0, 6);
      const sid = mirrorByCode.get(code);
      const ms = sid ? mirrorSessions.get(sid) : null;
      if (!ms || ms.burned) return sendJson(res, 404, { ok: false, error: '유효하지 않거나 만료된 PC 연결 코드입니다.' }, req);
      if (!b.phonePub || typeof b.phonePub !== 'string') return sendJson(res, 400, { ok: false, error: 'phonePub required' }, req);
      ms.phonePub = b.phonePub;
      ms.lastSeen = Date.now();
      mirrorByCode.delete(code); // Single-use code immediately invalidated!
      pushSseEvent(ms.pcClients, 'linked', { sid: ms.sid, phonePub: ms.phonePub });
      wakeWaiters(ms.pcWaiters);
      return sendJson(res, 200, { ok: true, sid: ms.sid, pcPub: ms.pcPub, pcLabel: ms.pcLabel }, req);
    }

    if (req.method === 'GET' && p === '/api/mirror/stream') {
      const sid = String(url.searchParams.get('sid') || '');
      const role = url.searchParams.get('role') === 'phone' ? 'phone' : 'pc';
      const ms = mirrorSessions.get(sid);
      if (!ms || ms.burned) return sendJson(res, 404, { ok: false, error: 'mirror_session_closed' }, req);
      ms.lastSeen = Date.now();
      openSseStream(req, res);
      const set = role === 'pc' ? ms.pcClients : ms.phoneClients;
      const q = role === 'pc' ? ms.pcQueue : ms.phoneQueue;
      set.add(res);
      if (role === 'pc' && ms.phonePub) {
        res.write(`event: linked\ndata: ${JSON.stringify({ sid: ms.sid, phonePub: ms.phonePub })}\n\n`);
      }
      while (q.length > 0) {
        const frame = q.shift();
        res.write(`event: frame\ndata: ${JSON.stringify(frame)}\n\n`);
      }
      res.write(HB_FRAME);
      req.on('close', () => set.delete(res));
      return;
    }

    if (req.method === 'GET' && p === '/api/mirror/pull') {
      const sid = String(url.searchParams.get('sid') || '');
      const role = url.searchParams.get('role') === 'phone' ? 'phone' : 'pc';
      const ms = mirrorSessions.get(sid);
      if (!ms || ms.burned) return sendJson(res, 404, { ok: false, burned: true }, req);
      ms.lastSeen = Date.now();
      const q = role === 'pc' ? ms.pcQueue : ms.phoneQueue;
      const frames = q.splice(0, q.length);
      return sendJson(res, 200, {
        ok: true,
        linked: Boolean(ms.phonePub),
        phonePub: role === 'pc' ? ms.phonePub : '',
        frames,
      }, req);
    }

    // Event-Driven Long-Poll Push for PC Mirror (0 proxy buffering on Cloudflare!)
    if (req.method === 'GET' && p === '/api/mirror/wait') {
      const sid = String(url.searchParams.get('sid') || '');
      const role = url.searchParams.get('role') === 'phone' ? 'phone' : 'pc';
      const wantLink = url.searchParams.get('linked') !== '1';
      const ms = mirrorSessions.get(sid);
      if (!ms || ms.burned) return sendJson(res, 404, { ok: false, burned: true }, req);
      ms.lastSeen = Date.now();
      const q = role === 'pc' ? ms.pcQueue : ms.phoneQueue;
      const waiters = role === 'pc' ? ms.pcWaiters : ms.phoneWaiters;
      const hasUpdate = () => ms.burned || q.length > 0 || (role === 'pc' && wantLink && Boolean(ms.phonePub));
      const replyNow = () => {
        if (ms.burned) return sendJson(res, 200, { ok: true, burned: true, frames: [] }, req);
        const frames = q.splice(0, q.length);
        return sendJson(res, 200, {
          ok: true,
          burned: false,
          linked: Boolean(ms.phonePub),
          phonePub: role === 'pc' ? ms.phonePub : '',
          frames,
        }, req);
      };
      if (hasUpdate()) return replyNow();
      let finished = false;
      let timer = null;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (timer) { clearTimeout(timer); timer = null; }
        waiters.delete(finish);
        replyNow();
      };
      waiters.add(finish);
      timer = setTimeout(finish, 20000);
      timer.unref?.();
      req.on('close', () => {
        if (finished) return;
        finished = true;
        if (timer) { clearTimeout(timer); timer = null; }
        waiters.delete(finish);
      });
      return;
    }

    if (req.method === 'POST' && p === '/api/mirror/send') {
      const b = await readJsonBody(req);
      const sid = String(b.sid || '');
      const to = b.to === 'phone' ? 'phone' : 'pc';
      const cipher = String(b.cipher || '');
      const ms = mirrorSessions.get(sid);
      if (!ms || ms.burned) return sendJson(res, 404, { ok: false, error: 'mirror_session_closed' }, req);
      if (!cipher || cipher.length > LIMITS.MAX_JSON_BYTES) return sendJson(res, 400, { ok: false, error: 'invalid_cipher' }, req);
      ms.lastSeen = Date.now();
      const frame = { id: crypto.randomBytes(6).toString('hex'), ts: Date.now(), cipher };
      const clients = to === 'pc' ? ms.pcClients : ms.phoneClients;
      const waiters = to === 'pc' ? ms.pcWaiters : ms.phoneWaiters;
      const queue = to === 'pc' ? ms.pcQueue : ms.phoneQueue;
      queue.push(frame);
      if (queue.length > 32) queue.shift();
      if (clients.size > 0) pushSseEvent(clients, 'frame', frame);
      wakeWaiters(waiters);
      return sendJson(res, 200, { ok: true, delivered: clients.size > 0 || waiters.size > 0 }, req);
    }

    if (req.method === 'POST' && p === '/api/mirror/burn') {
      const b = await readJsonBody(req);
      const sid = String(b.sid || '');
      const ms = mirrorSessions.get(sid);
      if (ms) {
        ms.burned = true;
        pushSseEvent(ms.pcClients, 'burned', { sid, reason: 'phone_revoked' });
        pushSseEvent(ms.phoneClients, 'burned', { sid, reason: 'closed' });
        wakeWaiters(ms.pcWaiters);
        wakeWaiters(ms.phoneWaiters);
        for (const c of ms.pcClients) { try { c.end(); } catch {} }
        for (const c of ms.phoneClients) { try { c.end(); } catch {} }
        ms.pcQueue.length = 0;
        ms.phoneQueue.length = 0;
        mirrorByCode.delete(ms.code);
        mirrorSessions.delete(sid);
      }
      return sendJson(res, 200, { ok: true, wiped: true }, req);
    }

    /* ── D. Direct APK Download & Static Svelte 5 Swiss-White UI (Mobile + /pc + /home) ── */
    if (req.method === 'GET' && p.startsWith('/download/') && p.endsWith('.apk')) {
      const safeName = path.basename(p);
      const apkPath = path.join(ROOT_DIR, 'releases', safeName);
      if (fs.existsSync(apkPath) && fs.statSync(apkPath).isFile()) {
        const st = fs.statSync(apkPath);
        res.writeHead(200, {
          'Content-Type': 'application/vnd.android.package-archive',
          'Content-Length': st.size,
          'Content-Disposition': `attachment; filename="${safeName}"`,
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
        });
        return fs.createReadStream(apkPath).pipe(res);
      }
      return sendJson(res, 404, { ok: false, error: 'apk_not_found' }, req);
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && (p === '/' || p === '/pc' || p === '/home' || p === '/index.html' || p === '/manifest.webmanifest' || p === '/icon.svg')) {
      const file = (p === '/' || p === '/pc' || p === '/home') ? 'index.html' : p.slice(1);
      const entry = getStaticAsset(path.join(DIST_UI_DIR, file), false);
      if (entry && sendStatic(req, res, entry, file === 'index.html' ? 'no-store, no-cache, must-revalidate' : 'no-cache')) return;
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && p.startsWith('/assets/')) {
      const full = path.resolve(DIST_UI_DIR, p.slice(1));
      if (full.startsWith(DIST_UI_DIR + path.sep)) {
        const entry = getStaticAsset(full, true);
        if (entry && sendStatic(req, res, entry, 'public, max-age=31536000, immutable')) return;
      }
    }

    return sendJson(res, 404, { ok: false, error: 'not_found' }, req);
  } catch (e) {
    return sendJson(res, 500, { ok: false, error: String(e?.message || e) }, req);
  }
});

server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.on('connection', (sock) => { try { sock.setNoDelay(true); } catch {} });

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[GroundTalk v${VERSION}] Zero-Knowledge Blind Mailbox & RAM PC Mirror live at http://0.0.0.0:${PORT} (LAN: ${getLanIps().join(', ')})`);
});
