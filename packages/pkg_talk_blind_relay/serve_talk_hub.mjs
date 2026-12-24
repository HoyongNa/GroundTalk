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
const VERSION = '3.16.3';

const LIMITS = Object.freeze({
  MAX_JSON_BYTES: 14 * 1024 * 1024,
  MAX_MAILBOXES: 512,
  MAX_BLOBS_PER_MAILBOX: 64,
  MAX_BLOB_BYTES: 13 * 1024 * 1024,
  MAX_TOTAL_RAM_BYTES: 96 * 1024 * 1024,
  MAILBOX_TTL_MS: 24 * 60 * 60 * 1000,
  MAX_PAIR_SESSIONS: 256,
  PAIR_TTL_MS: 180 * 1000,
  MAX_MIRROR_SESSIONS: 128,
  MIRROR_TTL_MS: 30 * 60 * 1000,
  SSE_HB_MS: 8000,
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
const mailboxes = new Map(); // mailboxId -> { blobs: [{id, ts, blob}], clients: Set<res>, waiters: Set<fn>, lastAccess }
let totalMailboxRamBytes = 0;

function enforceRamBudget() {
  while (totalMailboxRamBytes > LIMITS.MAX_TOTAL_RAM_BYTES && mailboxes.size > 0) {
    let evicted = false;
    for (const [id, mb] of mailboxes.entries()) {
      if (mb.blobs.length > 0) {
        const old = mb.blobs.shift();
        totalMailboxRamBytes = Math.max(0, totalMailboxRamBytes - (old?.blob?.length || 0));
        evicted = true;
        break;
      } else {
        mailboxes.delete(id);
      }
    }
    if (!evicted) break;
  }
}

function getOrCreateMailbox(id) {
  let mb = mailboxes.get(id);
  if (!mb) {
    if (mailboxes.size >= LIMITS.MAX_MAILBOXES) {
      const oldestKey = mailboxes.keys().next().value;
      if (oldestKey) mailboxes.delete(oldestKey);
    }
    mb = { blobs: [], ephemeral: [], clients: new Set(), waiters: new Set(), lastAccess: Date.now() };
    mailboxes.set(id, mb);
  }
  mb.lastAccess = Date.now();
  return mb;
}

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
    mb.blobs = mb.blobs.filter((b) => now - b.ts < LIMITS.MAILBOX_TTL_MS);
    for (const c of mb.clients) { try { c.write(HB_FRAME); } catch { mb.clients.delete(c); } }
    if (mb.blobs.length === 0 && mb.clients.size === 0 && now - mb.lastAccess > 60000) {
      mailboxes.delete(id);
    }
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
      return sendJson(res, 200, {
        ok: true,
        service: 'GroundTalk',
        version: VERSION,
        storageBytesOnDisk: 0,
        activeMailboxes: mailboxes.size,
        activeMirrorSessions: mirrorSessions.size,
        lanIps: getLanIps(),
        port: PORT,
      }, req);
    }

    /* ── A. Ephemeral 90s Touch Rendezvous (1:1 Auto-Flip & Multi-Person NFC Room Invite) ── */
    if (req.method === 'POST' && p === '/api/pair/create') {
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
      const b = await readJsonBody(req);
      const mailboxId = String(b.mailboxId || '');
      const blob = String(b.blob || '');
      if (!validId(mailboxId) || !blob || blob.length > LIMITS.MAX_BLOB_BYTES) {
        return sendJson(res, 400, { ok: false, error: 'invalid_blind_drop' }, req);
      }
      const mb = getOrCreateMailbox(mailboxId);
      const item = {
        id: crypto.randomBytes(8).toString('hex'),
        ts: Date.now(),
        blob,
        silent: Boolean(b.silent),
      };
      if (b.ephemeral) {
        // Ephemeral 4-party video/voice/GPS conference ring: strictly volatile latest-32 ring (3s TTL), NEVER evicts chat messages!
        const now = item.ts;
        mb.ephemeral = (mb.ephemeral || []).filter((e) => now - e.ts < 3000);
        mb.ephemeral.push(item);
        if (mb.ephemeral.length > 32) mb.ephemeral.shift();
        pushSseEvent(mb.clients, 'blob', item);
        wakeWaiters(mb.waiters);
        return sendJson(res, 200, { ok: true, id: item.id, ephemeral: true, livePushed: mb.clients.size }, req);
      }
      mb.blobs.push(item);
      totalMailboxRamBytes += blob.length;
      if (mb.blobs.length > LIMITS.MAX_BLOBS_PER_MAILBOX) {
        const dropped = mb.blobs.shift();
        totalMailboxRamBytes = Math.max(0, totalMailboxRamBytes - (dropped?.blob?.length || 0));
      }
      enforceRamBudget();
      pushSseEvent(mb.clients, 'blob', item);
      wakeWaiters(mb.waiters);
      return sendJson(res, 200, { ok: true, id: item.id, queued: mb.blobs.length, livePushed: mb.clients.size }, req);
    }

    // Event-Driven Multiplexed Long-Poll Push (0ms wake on message, 0 proxy buffering on Cloudflare/5G!)
    if (req.method === 'GET' && p === '/api/mailbox/wait') {
      const rawIds = String(url.searchParams.get('ids') || '').split(',').map((x) => x.trim()).filter(validId).slice(0, 32);
      const seenSet = new Set(String(url.searchParams.get('seen') || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 128));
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
          const freshBlobs = mb.blobs.filter((b) => !seenSet.has(b.id) && (isForeground || !b.silent));
          const freshEph = isForeground ? mb.ephemeral.filter((e) => !seenSet.has(e.id)) : [];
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
        return sendJson(res, 200, { ok: true, items: immediate.items }, req);
      }
      let finished = false;
      const mbs = rawIds.map((id) => getOrCreateMailbox(id));
      let timer = null;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (timer) { clearTimeout(timer); timer = null; }
        for (const mb of mbs) mb.waiters.delete(finish);
        const snap = collect();
        sendJson(res, 200, { ok: true, items: snap.items }, req);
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
      const rawIds = String(url.searchParams.get('ids') || '').split(',').map((x) => x.trim()).filter(validId).slice(0, 32);
      const items = {};
      for (const id of rawIds) {
        const mb = mailboxes.get(id);
        if (mb && mb.blobs.length > 0) {
          mb.lastAccess = Date.now();
          items[id] = mb.blobs;
        }
      }
      return sendJson(res, 200, { ok: true, items }, req);
    }

    if (req.method === 'POST' && p === '/api/mailbox/ack') {
      const b = await readJsonBody(req);
      const mailboxId = String(b.mailboxId || '');
      const ids = Array.isArray(b.ids) ? new Set(b.ids.map(String)) : new Set([String(b.id || '')]);
      const mb = mailboxes.get(mailboxId);
      let purged = 0;
      if (mb) {
        const before = mb.blobs.length;
        mb.blobs = mb.blobs.filter((x) => !ids.has(x.id));
        purged = before - mb.blobs.length;
        mb.lastAccess = Date.now();
      }
      return sendJson(res, 200, { ok: true, purged }, req);
    }

    /* ── C. Zero-Storage RAM-Only PC Mirror (Phone Vault <-> Volatile PC Display) ── */
    if (req.method === 'POST' && p === '/api/mirror/create') {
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

    if (req.method === 'POST' && p === '/api/mirror/pair') {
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
