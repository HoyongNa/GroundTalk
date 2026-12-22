import {
  buildHashChainedPayload,
  bytesToB64u,
  decryptJson,
  deriveMirrorAesKey,
  derivePeerChannelKeys,
  encryptJson,
  generateEcdhPair,
  importAesKeyFromSecret,
  sha256Hex,
  verifyHashChainedPayload,
  type EphemeralKeyPair,
  type TalkWirePayload,
} from '../pkg_talk_webcrypto/talk_crypto';

export interface TalkMessage {
  id: string;
  sender: 'me' | 'peer' | 'system';
  text: string;
  ts: number;
  seq: number;
  sealed: boolean;
  msgHash: string;
  prevHash: string;
}

export interface TalkRoom {
  id: string;
  kind: 'vault_me' | 'peer_1to1';
  name: string;
  secretB64: string;
  sendMailboxId: string;
  recvMailboxId: string;
  safetyCode: string;
  nfcVerified: boolean;
  burned: boolean;
  sendSeq: number;
  lastHash: string;
  updatedAt: number;
  unread: number;
  messages: TalkMessage[];
}

interface MirrorSnapshot {
  rooms: Array<{
    id: string;
    kind: 'vault_me' | 'peer_1to1';
    name: string;
    safetyCode: string;
    nfcVerified: boolean;
    burned: boolean;
    updatedAt: number;
    unread: number;
    messages: TalkMessage[];
  }>;
  activeRoomId: string;
}

const VAULT_KEY_STORAGE = 'gt_device_vault_key_v1';
const VAULT_BLOB_STORAGE = 'gt_device_vault_blob_v1';
const MY_ALIAS_STORAGE = 'gt_my_alias_v1';

class GroundTalkStore {
  isPcMirrorMode = typeof window !== 'undefined' && (window.location.pathname === '/pc' || new URLSearchParams(window.location.search).get('mode') === 'pc');

  myAlias = $state<string>(this.loadMyAlias());
  rooms = $state<TalkRoom[]>([]);
  activeRoomId = $state<string>('vault_me');
  modal = $state<'none' | 'pair' | 'pc_mirror'>('none');
  statusNote = $state<string>('');
  lanIps = $state<string[]>([]);
  port = $state<number>(8798);

  // Touch / NFC pairing state
  pairCode = $state<string>('');
  pairBusy = $state<boolean>(false);
  pairStatus = $state<string>('');
  nfcSupported = typeof window !== 'undefined' && 'NDEFReader' in window;

  // Phone-side PC mirror link state
  mirrorSid = $state<string>('');
  mirrorLinked = $state<boolean>(false);
  mirrorPcLabel = $state<string>('');
  mirrorBusy = $state<boolean>(false);
  mirrorError = $state<string>('');

  // PC-side Zero-Storage RAM-Only state
  pcCode = $state<string>('');
  pcLinked = $state<boolean>(false);
  pcWipedNotice = $state<string>('');
  pcRooms = $state<MirrorSnapshot['rooms']>([]);
  pcActiveRoomId = $state<string>('vault_me');

  private deviceVaultKey: CryptoKey | null = null;
  private mailboxSources = new Map<string, EventSource>();
  private pairEs: EventSource | null = null;
  private pairKeyPair: EphemeralKeyPair | null = null;
  private mirrorEs: EventSource | null = null;
  private mirrorAesKey: CryptoKey | null = null;
  private pcKeyPair: EphemeralKeyPair | null = null;
  private pcIdleTimer: ReturnType<typeof setTimeout> | null = null;

  activeRoom = $derived(
    this.isPcMirrorMode
      ? (this.pcRooms.find((r) => r.id === this.pcActiveRoomId) || this.pcRooms[0] || null)
      : (this.rooms.find((r) => r.id === this.activeRoomId) || this.rooms[0] || null)
  );

  private loadMyAlias(): string {
    if (this.isPcMirrorMode) return '';
    try {
      return localStorage.getItem(MY_ALIAS_STORAGE) || '나';
    } catch {
      return '나';
    }
  }

  setMyAlias(name: string) {
    const clean = name.trim().slice(0, 20) || '나';
    this.myAlias = clean;
    if (!this.isPcMirrorMode) {
      try { localStorage.setItem(MY_ALIAS_STORAGE, clean); } catch {}
    }
  }

  async boot() {
    this.fetchHubMeta().catch(() => {});
    if (this.isPcMirrorMode) {
      await this.startPcMirrorHost();
      return;
    }
    await this.initLocalEncryptedVault();
    this.connectAllMailboxes();
  }

  private async fetchHubMeta() {
    const r = await fetch('/health', { cache: 'no-store' });
    const d = await r.json();
    if (d?.ok) {
      this.lanIps = Array.isArray(d.lanIps) ? d.lanIps : [];
      this.port = Number(d.port || 8798);
    }
  }

  private async ensureVaultKey(): Promise<CryptoKey> {
    if (this.deviceVaultKey) return this.deviceVaultKey;
    let secret = localStorage.getItem(VAULT_KEY_STORAGE) || '';
    if (!secret) {
      secret = bytesToB64u(crypto.getRandomValues(new Uint8Array(32)));
      localStorage.setItem(VAULT_KEY_STORAGE, secret);
    }
    this.deviceVaultKey = await importAesKeyFromSecret(secret, 'LOCAL_VAULT_V1');
    return this.deviceVaultKey;
  }

  private async initLocalEncryptedVault() {
    const key = await this.ensureVaultKey();
    const saved = localStorage.getItem(VAULT_BLOB_STORAGE);
    let loaded: TalkRoom[] = [];
    if (saved) {
      const dec = await decryptJson<{ rooms: TalkRoom[] }>(key, saved);
      if (dec && Array.isArray(dec.rooms)) loaded = dec.rooms;
    }
    if (!loaded.some((r) => r.id === 'vault_me')) {
      const genesis = await sha256Hex(`GT_ME_VAULT:${Date.now()}`);
      loaded.unshift({
        id: 'vault_me',
        kind: 'vault_me',
        name: '나 혼자만의 금고',
        secretB64: '',
        sendMailboxId: '',
        recvMailboxId: '',
        safetyCode: 'LOCAL 0B',
        nfcVerified: true,
        burned: false,
        sendSeq: 0,
        lastHash: genesis,
        updatedAt: Date.now(),
        unread: 0,
        messages: [
          {
            id: 'welcome_me',
            sender: 'system',
            text: '이 공간의 모든 기록은 내 기기 내부에만 AES-256-GCM으로 암호화 저장됩니다. 외부 서버 전송은 0바이트입니다.',
            ts: Date.now(),
            seq: 0,
            sealed: false,
            msgHash: genesis,
            prevHash: genesis,
          },
        ],
      });
    }
    this.rooms = loaded;
    this.activeRoomId = loaded[0]?.id || 'vault_me';
    await this.persistVault();
  }

  private async persistVault() {
    if (this.isPcMirrorMode) return;
    const key = await this.ensureVaultKey();
    const blob = await encryptJson(key, { rooms: this.rooms });
    localStorage.setItem(VAULT_BLOB_STORAGE, blob);
    if (this.mirrorLinked) this.pushSnapshotToPc().catch(() => {});
  }

  selectRoom(roomId: string) {
    if (this.isPcMirrorMode) {
      this.pcActiveRoomId = roomId;
      return;
    }
    this.activeRoomId = roomId;
    const r = this.rooms.find((x) => x.id === roomId);
    if (r && r.unread > 0) {
      r.unread = 0;
      this.rooms = [...this.rooms];
      this.persistVault().catch(() => {});
    }
  }

  /* ── 1:1 Blind Mailbox Real-Time SSE Sync ── */
  private connectAllMailboxes() {
    for (const r of this.rooms) {
      if (r.kind === 'peer_1to1' && !r.burned && r.recvMailboxId) {
        this.subscribeMailbox(r);
      }
    }
  }

  private subscribeMailbox(room: TalkRoom) {
    if (this.mailboxSources.has(room.id) || room.burned || !room.recvMailboxId) return;
    const es = new EventSource(`/api/mailbox/stream?id=${encodeURIComponent(room.recvMailboxId)}`);
    es.addEventListener('blob', async (ev: MessageEvent) => {
      try {
        const item = JSON.parse(ev.data) as { id: string; blob: string };
        await this.handleIncomingBlob(room.id, item.id, item.blob);
      } catch {}
    });
    this.mailboxSources.set(room.id, es);
  }

  private async handleIncomingBlob(roomId: string, blobId: string, blob: string) {
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room || room.burned || !room.secretB64) return;
    const aes = await importAesKeyFromSecret(room.secretB64, 'CHANNEL_MSG_V1');
    const payload = await decryptJson<TalkWirePayload>(aes, blob);
    if (!payload) return;
    const okHash = await verifyHashChainedPayload(payload);
    if (!okHash) return;

    // Immediately purge ciphertext from blind relay RAM (Zero-Retention!)
    fetch('/api/mailbox/ack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mailboxId: room.recvMailboxId, ids: [blobId] }),
    }).catch(() => {});

    if (room.messages.some((m) => m.id === payload.id)) return;

    if (payload.kind === 'burn') {
      room.burned = true;
      room.secretB64 = '';
      room.messages = [
        ...room.messages,
        {
          id: payload.id,
          sender: 'system',
          text: '상대방이 1:1 연결을 조용히 종료했습니다. 암호화 키가 영구 파기되었습니다.',
          ts: payload.ts,
          seq: payload.seq,
          sealed: false,
          msgHash: payload.msgHash,
          prevHash: payload.prevHash,
        },
      ];
      const es = this.mailboxSources.get(room.id);
      es?.close();
      this.mailboxSources.delete(room.id);
    } else {
      room.lastHash = payload.msgHash;
      room.updatedAt = payload.ts;
      if (this.activeRoomId !== room.id) room.unread += 1;
      room.messages = [
        ...room.messages,
        {
          id: payload.id,
          sender: 'peer',
          text: payload.text,
          ts: payload.ts,
          seq: payload.seq,
          sealed: payload.sealed,
          msgHash: payload.msgHash,
          prevHash: payload.prevHash,
        },
      ];
    }
    this.rooms = [...this.rooms];
    await this.persistVault();
  }

  async sendMessage(rawText: string, sealed = false, targetRoomId?: string) {
    const text = rawText.trim();
    if (!text) return;

    // In PC Mirror Mode: encrypt command to Phone Vault (PC never holds peer keys!)
    if (this.isPcMirrorMode) {
      if (!this.pcLinked || !this.mirrorAesKey || !this.mirrorSid) return;
      this.touchPcActivity();
      const rid = targetRoomId || this.pcActiveRoomId;
      const cipher = await encryptJson(this.mirrorAesKey, { cmd: 'send', roomId: rid, text, sealed });
      await fetch('/api/mirror/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sid: this.mirrorSid, to: 'phone', cipher }),
      });
      return;
    }

    const room = this.rooms.find((r) => r.id === (targetRoomId || this.activeRoomId));
    if (!room || room.burned) return;

    const nextSeq = room.sendSeq + 1;
    const payload = await buildHashChainedPayload(nextSeq, room.lastHash, text, sealed, 'msg');
    room.sendSeq = nextSeq;
    room.lastHash = payload.msgHash;
    room.updatedAt = payload.ts;
    room.messages = [
      ...room.messages,
      {
        id: payload.id,
        sender: 'me',
        text: payload.text,
        ts: payload.ts,
        seq: payload.seq,
        sealed: payload.sealed,
        msgHash: payload.msgHash,
        prevHash: payload.prevHash,
      },
    ];
    this.rooms = [...this.rooms];
    await this.persistVault();

    // Me-Only Vault NEVER leaves the device!
    if (room.kind === 'vault_me') return;

    const aes = await importAesKeyFromSecret(room.secretB64, 'CHANNEL_MSG_V1');
    const blob = await encryptJson(aes, payload);
    await fetch('/api/mailbox/drop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mailboxId: room.sendMailboxId, blob }),
    });
  }

  async burnRoom(roomId: string) {
    if (this.isPcMirrorMode) return;
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room || room.kind === 'vault_me' || room.burned) return;

    try {
      const nextSeq = room.sendSeq + 1;
      const payload = await buildHashChainedPayload(nextSeq, room.lastHash, 'BURN', false, 'burn');
      const aes = await importAesKeyFromSecret(room.secretB64, 'CHANNEL_MSG_V1');
      const blob = await encryptJson(aes, payload);
      await fetch('/api/mailbox/drop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailboxId: room.sendMailboxId, blob }),
      });
    } catch {}

    const es = this.mailboxSources.get(room.id);
    es?.close();
    this.mailboxSources.delete(room.id);

    room.burned = true;
    room.secretB64 = '';
    room.sendMailboxId = '';
    room.recvMailboxId = '';
    room.messages = [
      ...room.messages,
      {
        id: `burn_${Date.now()}`,
        sender: 'system',
        text: '연결을 조용히 종료했습니다. 이 방의 암호화 키가 영구 파기되어 더 이상 메시지가 오갈 수 없습니다.',
        ts: Date.now(),
        seq: room.sendSeq + 1,
        sealed: false,
        msgHash: room.lastHash,
        prevHash: room.lastHash,
      },
    ];
    this.rooms = [...this.rooms];
    await this.persistVault();
  }

  deleteBurnedRoom(roomId: string) {
    if (this.isPcMirrorMode || roomId === 'vault_me') return;
    this.rooms = this.rooms.filter((r) => r.id !== roomId);
    if (this.activeRoomId === roomId) this.activeRoomId = 'vault_me';
    this.persistVault().catch(() => {});
  }

  /* ── NFC / Face-to-Face 1:1 Pairing (Zero-Server Permanent Identity) ── */
  async startPairHost(myName: string, nfcMode = false) {
    this.pairBusy = true;
    this.pairStatus = '';
    this.pairEs?.close();
    try {
      this.setMyAlias(myName);
      this.pairKeyPair = await generateEcdhPair();
      const r = await fetch('/api/pair/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pubKey: this.pairKeyPair.pubB64, label: this.myAlias, nfcMode }),
      });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || '코드 생성 실패');
      this.pairCode = d.code;
      this.pairStatus = nfcMode ? '상대방 폰 뒷면과 1초간 맞대거나 6자리 코드를 보여주세요.' : '상대방이 90초 안에 이 6자리 코드를 입력하면 1:1 암호화 방이 열립니다.';

      // Attempt real Web NFC tag write/broadcast if on Android Chrome
      if (nfcMode && this.nfcSupported) {
        try {
          const NdefCtor = (window as unknown as { NDEFReader: new () => { write: (m: unknown) => Promise<void> } }).NDEFReader;
          const ndef = new NdefCtor();
          ndef.write({ records: [{ recordType: 'text', data: `GROUNDTALK:${d.code}` }] }).catch(() => {});
        } catch {}
      }

      const es = new EventSource(`/api/pair/stream?code=${encodeURIComponent(d.code)}`);
      this.pairEs = es;
      es.addEventListener('paired', async (ev: MessageEvent) => {
        try {
          const data = JSON.parse(ev.data) as { peerPub: string; peerLabel: string; nfcVerified: boolean };
          es.close();
          this.pairEs = null;
          if (!this.pairKeyPair) return;
          const derived = await derivePeerChannelKeys(this.pairKeyPair.privKey, data.peerPub, 'initiator');
          await this.createPairedRoom(data.peerLabel || '상대방', derived, data.nfcVerified);
          this.pairCode = '';
          this.pairStatus = '';
          this.modal = 'none';
        } catch {}
      });
    } catch (e) {
      this.pairStatus = e instanceof Error ? e.message : String(e);
    } finally {
      this.pairBusy = false;
    }
  }

  async joinPairByCode(rawCode: string, myName: string, nfcVerified = false) {
    const code = rawCode.replace(/\D/g, '').slice(0, 6);
    if (code.length !== 6) {
      this.pairStatus = '6자리 대면 코드를 정확히 입력해 주세요.';
      return;
    }
    this.pairBusy = true;
    this.pairStatus = '';
    try {
      this.setMyAlias(myName);
      const kp = await generateEcdhPair();
      const r = await fetch('/api/pair/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, pubKey: kp.pubB64, label: this.myAlias, nfcVerified }),
      });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || '연결 실패');
      const derived = await derivePeerChannelKeys(kp.privKey, d.peerPub, 'responder');
      await this.createPairedRoom(d.peerLabel || '상대방', derived, Boolean(d.nfcVerified || nfcVerified));
      this.pairCode = '';
      this.pairStatus = '';
      this.modal = 'none';
    } catch (e) {
      this.pairStatus = e instanceof Error ? e.message : String(e);
    } finally {
      this.pairBusy = false;
    }
  }

  async scanNfcPair(myName: string) {
    if (!this.nfcSupported) {
      this.pairStatus = '이 브라우저에서는 Web NFC 대신 6자리 대면 코드를 사용해 주세요.';
      return;
    }
    try {
      this.pairStatus = 'NFC 수신 대기 중 — 상대방 폰을 뒷면에 가까이 대어 주세요...';
      const NdefCtor = (window as unknown as {
        NDEFReader: new () => {
          scan: () => Promise<void>;
          onreading: ((ev: { message: { records: Array<{ data: DataView }> } }) => void) | null;
        };
      }).NDEFReader;
      const ndef = new NdefCtor();
      await ndef.scan();
      ndef.onreading = (ev) => {
        for (const rec of ev.message.records) {
          const txt = new TextDecoder().decode(rec.data);
          const m = txt.match(/GROUNDTALK:(\d{6})/);
          if (m) {
            this.joinPairByCode(m[1], myName, true);
            break;
          }
        }
      };
    } catch {
      this.pairStatus = 'NFC 권한이 필요하거나 기기에서 비활성화되어 있습니다. 6자리 대면 코드로 바로 연결할 수 있습니다.';
    }
  }

  private async createPairedRoom(
    peerName: string,
    derived: { secretB64: string; sendMailboxId: string; recvMailboxId: string; safetyCode: string; genesisHash: string },
    nfcVerified: boolean
  ) {
    const id = `peer_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const room: TalkRoom = {
      id,
      kind: 'peer_1to1',
      name: peerName,
      secretB64: derived.secretB64,
      sendMailboxId: derived.sendMailboxId,
      recvMailboxId: derived.recvMailboxId,
      safetyCode: derived.safetyCode,
      nfcVerified,
      burned: false,
      sendSeq: 0,
      lastHash: derived.genesisHash,
      updatedAt: Date.now(),
      unread: 0,
      messages: [
        {
          id: `sys_${Date.now()}`,
          sender: 'system',
          text: `${nfcVerified ? 'NFC 대면 인증' : '1회용 대면 코드'}으로 1:1 종단간 암호화 방이 열렸습니다. 보안 지문: ${derived.safetyCode}`,
          ts: Date.now(),
          seq: 0,
          sealed: false,
          msgHash: derived.genesisHash,
          prevHash: derived.genesisHash,
        },
      ],
    };
    this.rooms = [this.rooms[0], room, ...this.rooms.slice(1)];
    this.activeRoomId = id;
    this.subscribeMailbox(room);
    await this.persistVault();
  }

  /* ── Phone-Side: Link & Revoke Zero-Storage RAM PC Mirror ── */
  async linkPcByCode(rawCode: string) {
    const code = rawCode.replace(/\D/g, '').slice(0, 6);
    if (code.length !== 6) {
      this.mirrorError = 'PC 화면에 표시된 6자리 코드를 입력해 주세요.';
      return;
    }
    this.mirrorBusy = true;
    this.mirrorError = '';
    try {
      const kp = await generateEcdhPair();
      const r = await fetch('/api/mirror/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, phonePub: kp.pubB64 }),
      });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || 'PC 연결 실패');

      this.mirrorAesKey = await deriveMirrorAesKey(kp.privKey, d.pcPub);
      this.mirrorSid = d.sid;
      this.mirrorPcLabel = d.pcLabel || 'PC 브라우저';
      this.mirrorLinked = true;

      this.mirrorEs?.close();
      const es = new EventSource(`/api/mirror/stream?sid=${encodeURIComponent(d.sid)}&role=phone`);
      this.mirrorEs = es;
      es.addEventListener('frame', async (ev: MessageEvent) => {
        if (!this.mirrorAesKey) return;
        try {
          const f = JSON.parse(ev.data) as { cipher: string };
          const cmd = await decryptJson<{ cmd: string; roomId?: string; text?: string; sealed?: boolean }>(this.mirrorAesKey, f.cipher);
          if (cmd?.cmd === 'send' && cmd.text) {
            await this.sendMessage(cmd.text, Boolean(cmd.sealed), cmd.roomId);
          }
        } catch {}
      });
      es.addEventListener('burned', () => {
        this.clearPhoneMirrorState();
      });

      await this.pushSnapshotToPc();
      this.modal = 'none';
    } catch (e) {
      this.mirrorError = e instanceof Error ? e.message : String(e);
    } finally {
      this.mirrorBusy = false;
    }
  }

  private async pushSnapshotToPc() {
    if (!this.mirrorLinked || !this.mirrorAesKey || !this.mirrorSid) return;
    const snap: MirrorSnapshot = {
      activeRoomId: this.activeRoomId,
      rooms: this.rooms.map((r) => ({
        id: r.id,
        kind: r.kind,
        name: r.name,
        safetyCode: r.safetyCode,
        nfcVerified: r.nfcVerified,
        burned: r.burned,
        updatedAt: r.updatedAt,
        unread: r.unread,
        messages: r.messages.slice(-80),
      })),
    };
    const cipher = await encryptJson(this.mirrorAesKey, { kind: 'snapshot', snap });
    await fetch('/api/mirror/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sid: this.mirrorSid, to: 'pc', cipher }),
    });
  }

  async revokePcMirror() {
    const sid = this.mirrorSid;
    this.clearPhoneMirrorState();
    if (sid) {
      await fetch('/api/mirror/burn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sid }),
      }).catch(() => {});
    }
  }

  private clearPhoneMirrorState() {
    this.mirrorEs?.close();
    this.mirrorEs = null;
    this.mirrorAesKey = null;
    this.mirrorSid = '';
    this.mirrorLinked = false;
    this.mirrorPcLabel = '';
  }

  /* ── PC-Side: Strictly Volatile RAM-Only Mirror Display (0B Disk!) ── */
  async startPcMirrorHost() {
    this.wipePcRam(false);
    this.pcWipedNotice = '';
    this.pcKeyPair = await generateEcdhPair();
    const r = await fetch('/api/mirror/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pcPub: this.pcKeyPair.pubB64, pcLabel: navigator.platform || 'PC' }),
    });
    const d = await r.json();
    if (!d.ok) return;
    this.mirrorSid = d.sid;
    this.pcCode = d.code;

    const es = new EventSource(`/api/mirror/stream?sid=${encodeURIComponent(d.sid)}&role=pc`);
    this.mirrorEs = es;
    es.addEventListener('linked', async (ev: MessageEvent) => {
      if (!this.pcKeyPair) return;
      try {
        const data = JSON.parse(ev.data) as { phonePub: string };
        this.mirrorAesKey = await deriveMirrorAesKey(this.pcKeyPair.privKey, data.phonePub);
        this.pcLinked = true;
        this.pcCode = '';
        this.touchPcActivity();
      } catch {}
    });
    es.addEventListener('frame', async (ev: MessageEvent) => {
      if (!this.mirrorAesKey) return;
      try {
        const f = JSON.parse(ev.data) as { cipher: string };
        const msg = await decryptJson<{ kind: string; snap?: MirrorSnapshot }>(this.mirrorAesKey, f.cipher);
        if (msg?.kind === 'snapshot' && msg.snap) {
          this.pcRooms = msg.snap.rooms;
          if (!this.pcRooms.some((x) => x.id === this.pcActiveRoomId)) {
            this.pcActiveRoomId = msg.snap.activeRoomId || this.pcRooms[0]?.id || 'vault_me';
          }
          this.touchPcActivity();
        }
      } catch {}
    });
    es.addEventListener('burned', () => {
      this.wipePcRam(true, '스마트폰에서 PC 연결을 종료했습니다. PC 메모리가 즉시 소거되었습니다.');
    });

    window.addEventListener('beforeunload', () => {
      if (this.mirrorSid) {
        navigator.sendBeacon('/api/mirror/burn', JSON.stringify({ sid: this.mirrorSid }));
      }
      this.wipePcRam(false);
    });
  }

  private touchPcActivity() {
    if (!this.isPcMirrorMode || !this.pcLinked) return;
    if (this.pcIdleTimer) clearTimeout(this.pcIdleTimer);
    this.pcIdleTimer = setTimeout(() => {
      this.disconnectPcMirror('5분간 입력이 없어 보안을 위해 PC 메모리를 자동 소거했습니다.');
    }, 5 * 60 * 1000);
  }

  async disconnectPcMirror(notice = 'PC 연결을 종료하고 RAM의 모든 대화 기록을 즉시 소거했습니다.') {
    const sid = this.mirrorSid;
    this.wipePcRam(true, notice);
    if (sid) {
      await fetch('/api/mirror/burn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sid }),
      }).catch(() => {});
    }
  }

  private wipePcRam(showNotice: boolean, notice = '') {
    if (this.pcIdleTimer) { clearTimeout(this.pcIdleTimer); this.pcIdleTimer = null; }
    this.mirrorEs?.close();
    this.mirrorEs = null;
    this.mirrorAesKey = null;
    this.pcKeyPair = null;
    this.mirrorSid = '';
    this.pcLinked = false;
    this.pcRooms = [];
    this.pcActiveRoomId = 'vault_me';
    if (showNotice) this.pcWipedNotice = notice;
  }
}

export const talk = new GroundTalkStore();
