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

export type FontScaleLevel = 'normal' | 'large' | 'xlarge';

interface NativeBridge {
  getRelayUrl?: () => string;
  getHardwareStatus?: () => string;
  startHardwareNfcHost?: (code: string) => void;
  startHardwareNfcReader?: () => void;
  startHardwareNfcPair?: (code: string) => void;
  stopHardwareNfc?: () => void;
  vibrateTap?: () => void;
}

const VAULT_KEY_STORAGE = 'gt_device_vault_key_v1';
const VAULT_BLOB_STORAGE = 'gt_device_vault_blob_v1';
const MY_ALIAS_STORAGE = 'gt_my_alias_v1';
const FONT_SCALE_STORAGE = 'gt_font_scale_v1';
const DEFAULT_PUBLIC_RELAY = 'https://profits-edition-granted-patches.trycloudflare.com';
const RELAY_DISCOVERY_URL = 'https://hoyongna.github.io/talk/relay.json';

class GroundTalkStore {
  isNativeApk = typeof window !== 'undefined' && typeof (window as unknown as { GroundTalkNative?: NativeBridge }).GroundTalkNative !== 'undefined';
  isPcMirrorMode = typeof window !== 'undefined' && (window.location.pathname.endsWith('/pc') || new URLSearchParams(window.location.search).get('mode') === 'pc');
  showLanding = $state<boolean>(
    typeof window !== 'undefined' && (window.location.pathname.endsWith('/home') || new URLSearchParams(window.location.search).get('view') === 'home')
  );

  fontScale = $state<FontScaleLevel>(this.loadFontScale());
  myAlias = $state<string>(this.loadMyAlias());
  rooms = $state<TalkRoom[]>([]);
  activeRoomId = $state<string>('vault_me');
  modal = $state<'none' | 'pair' | 'pc_mirror'>('none');
  relayBase = $state<string>(this.detectInitialRelayBase());
  relayOnline = $state<boolean>(false);
  hwSecurityLabel = $state<string>('종단간 암호화');
  lanIps = $state<string[]>([]);
  port = $state<number>(8798);

  // Touch / NFC pairing state
  pairCode = $state<string>('');
  pairBusy = $state<boolean>(false);
  pairStatus = $state<string>('');
  nfcSupported = typeof window !== 'undefined' && ('NDEFReader' in window || typeof (window as unknown as { GroundTalkNative?: NativeBridge }).GroundTalkNative !== 'undefined');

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

  private getNative(): NativeBridge | null {
    if (typeof window === 'undefined') return null;
    return (window as unknown as { GroundTalkNative?: NativeBridge }).GroundTalkNative || null;
  }

  private detectInitialRelayBase(): string {
    if (typeof window === 'undefined') return '';
    const nativeUrl = this.getNative()?.getRelayUrl?.();
    if (nativeUrl) return nativeUrl.replace(/\/+$/, '');
    const host = window.location.hostname;
    // When served from GitHub Pages or Android WebViewAssetLoader, use the live Blind Relay origin!
    if (host === 'appassets.androidplatform.net' || host.endsWith('github.io') || window.location.protocol === 'file:') {
      return DEFAULT_PUBLIC_RELAY;
    }
    return '';
  }

  apiUrl(endpoint: string): string {
    return `${this.relayBase}${endpoint}`;
  }

  private loadFontScale(): FontScaleLevel {
    if (this.isPcMirrorMode) return 'normal';
    try {
      const v = localStorage.getItem(FONT_SCALE_STORAGE);
      if (v === 'normal' || v === 'large' || v === 'xlarge') return v;
    } catch {}
    return 'large'; // Default to crisp, comfortable large readability for family!
  }

  cycleFontScale() {
    const order: FontScaleLevel[] = ['normal', 'large', 'xlarge'];
    const next = order[(order.indexOf(this.fontScale) + 1) % order.length];
    this.fontScale = next;
    this.applyFontScaleCss();
    if (!this.isPcMirrorMode) {
      try { localStorage.setItem(FONT_SCALE_STORAGE, next); } catch {}
    }
    this.getNative()?.vibrateTap?.();
  }

  applyFontScaleCss() {
    if (typeof document === 'undefined') return;
    const map: Record<FontScaleLevel, { msg: string; ui: string }> = {
      normal: { msg: '16px', ui: '14.5px' },
      large: { msg: '18.5px', ui: '16px' },
      xlarge: { msg: '21.5px', ui: '18px' },
    };
    document.documentElement.style.setProperty('--gt-msg-size', map[this.fontScale].msg);
    document.documentElement.style.setProperty('--gt-ui-size', map[this.fontScale].ui);
  }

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
    this.applyFontScaleCss();
    const native = this.getNative();
    if (native?.getHardwareStatus) {
      try {
        const st = JSON.parse(native.getHardwareStatus());
        if (st?.strongBox) this.hwSecurityLabel = 'StrongBox 하드웨어 보안칩';
        else if (st?.c11Ready) this.hwSecurityLabel = 'C11 0-GC 보안 코어';
      } catch {}
    }

    // Hooks for Android Native Hardware NFC tap & live status feedback
    if (typeof window !== 'undefined') {
      const w = window as unknown as {
        __gtOnNativeNfcCode?: (code: string) => void;
        __gtOnNativeNfcStatus?: (msg: string) => void;
      };
      w.__gtOnNativeNfcStatus = (msg: string) => {
        if (msg) this.pairStatus = msg;
      };
      w.__gtOnNativeNfcCode = (code: string) => {
        if (code && code.length === 6) {
          this.modal = 'pair';
          this.joinPairByCode(code, this.myAlias || '나', true);
        }
      };
    }

    await this.discoverLiveRelay();

    if (this.isPcMirrorMode) {
      await this.startPcMirrorHost();
      return;
    }
    await this.initLocalEncryptedVault();
    this.connectAllMailboxes();
  }

  private async discoverLiveRelay() {
    const tryHealth = async (base: string) => {
      try {
        const r = await fetch(`${base}/health`, { cache: 'no-store' });
        if (!r.ok) return false;
        const d = await r.json();
        if (d?.ok) {
          this.relayBase = base;
          this.relayOnline = true;
          this.lanIps = Array.isArray(d.lanIps) ? d.lanIps : [];
          this.port = Number(d.port || 8798);
          return true;
        }
      } catch {}
      return false;
    };

    if (await tryHealth(this.relayBase)) return;
    // Fallback: fetch latest live relay URL from static GitHub Pages registry (zero APK reinstall!)
    try {
      const r = await fetch(`${RELAY_DISCOVERY_URL}?_t=${Date.now()}`, { cache: 'no-store' });
      if (r.ok) {
        const cfg = await r.json();
        if (cfg?.relayUrl) {
          const clean = String(cfg.relayUrl).replace(/\/+$/, '');
          if (await tryHealth(clean)) return;
        }
      }
    } catch {}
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
        safetyCode: '내 기기 전용',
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
            text: '여기에 적는 모든 기록은 내 휴대폰 안에서만 암호화되어 보관됩니다. 외부 서버에는 한 글자도 저장되지 않습니다.',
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
    const es = new EventSource(this.apiUrl(`/api/mailbox/stream?id=${encodeURIComponent(room.recvMailboxId)}`));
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

    fetch(this.apiUrl('/api/mailbox/ack'), {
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
      this.getNative()?.vibrateTap?.();
    }
    this.rooms = [...this.rooms];
    await this.persistVault();
  }

  async sendMessage(rawText: string, sealed = false, targetRoomId?: string) {
    const text = rawText.trim();
    if (!text) return;

    if (this.isPcMirrorMode) {
      if (!this.pcLinked || !this.mirrorAesKey || !this.mirrorSid) return;
      this.touchPcActivity();
      const rid = targetRoomId || this.pcActiveRoomId;
      const cipher = await encryptJson(this.mirrorAesKey, { cmd: 'send', roomId: rid, text, sealed });
      await fetch(this.apiUrl('/api/mirror/send'), {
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

    if (room.kind === 'vault_me') return;

    const aes = await importAesKeyFromSecret(room.secretB64, 'CHANNEL_MSG_V1');
    const blob = await encryptJson(aes, payload);
    await fetch(this.apiUrl('/api/mailbox/drop'), {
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
      await fetch(this.apiUrl('/api/mailbox/drop'), {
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
        text: '연결을 조용히 종료했습니다. 이 대화방의 암호화 키가 영구 파기되어 더 이상 연락이 오가지 않습니다.',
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

  /* ── NFC / Face-to-Face 1:1 Pairing ── */
  async startPairHost(myName: string, nfcMode = false) {
    this.pairBusy = true;
    this.pairStatus = '';
    this.pairEs?.close();
    try {
      this.setMyAlias(myName);
      this.pairKeyPair = await generateEcdhPair();
      const r = await fetch(this.apiUrl('/api/pair/create'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pubKey: this.pairKeyPair.pubB64, label: this.myAlias, nfcMode }),
      });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || '코드 생성 실패');
      this.pairCode = d.code;
      this.pairStatus = '상대방 폰 뒷면과 맞대거나, 아래 큰 6자리 숫자를 상대 폰에 입력해 주세요.';

      // Native Android Hardware NFC HCE Card Mode (ReaderMode OFF, PreferredService ON!)
      const native = this.getNative();
      if (native?.startHardwareNfcHost) native.startHardwareNfcHost(d.code);
      else native?.startHardwareNfcPair?.(d.code);

      if (nfcMode && 'NDEFReader' in window) {
        try {
          const NdefCtor = (window as unknown as { NDEFReader: new () => { write: (m: unknown) => Promise<void> } }).NDEFReader;
          const ndef = new NdefCtor();
          ndef.write({ records: [{ recordType: 'text', data: `GROUNDTALK:${d.code}` }] }).catch(() => {});
        } catch {}
      }

      const es = new EventSource(this.apiUrl(`/api/pair/stream?code=${encodeURIComponent(d.code)}`));
      this.pairEs = es;
      es.addEventListener('paired', async (ev: MessageEvent) => {
        try {
          const data = JSON.parse(ev.data) as { peerPub: string; peerLabel: string; nfcVerified: boolean };
          es.close();
          this.pairEs = null;
          this.getNative()?.stopHardwareNfc?.();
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
      this.pairStatus = '6자리 숫자를 모두 입력해 주세요.';
      return;
    }
    this.pairBusy = true;
    this.pairStatus = '';
    try {
      this.setMyAlias(myName);
      const kp = await generateEcdhPair();
      const r = await fetch(this.apiUrl('/api/pair/join'), {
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
    this.setMyAlias(myName);
    const native = this.getNative();
    if (native?.startHardwareNfcReader) {
      this.pairCode = '';
      this.pairEs?.close();
      this.pairEs = null;
      this.pairStatus = 'NFC 읽기 대기 중 — 상대 폰([① NFC 열기] 화면) 뒷면 중앙에 1~2초 맞대세요.';
      native.startHardwareNfcReader();
      return;
    }
    if (native?.startHardwareNfcPair) {
      this.pairStatus = '상대방 폰 뒷면에 가까이 대어 주세요 (하드웨어 NFC 수신 대기 중)...';
      native.startHardwareNfcPair('');
      return;
    }
    if (!('NDEFReader' in window)) {
      this.pairStatus = '이 기기에서는 아래 6자리 대면 숫자로 바로 연결해 주세요.';
      return;
    }
    try {
      this.pairStatus = '상대방 폰 뒷면에 가까이 대어 주세요...';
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
      this.pairStatus = 'NFC를 켜거나 아래 6자리 숫자로 바로 연결해 주세요.';
    }
  }

  closeModals() {
    this.modal = 'none';
    this.pairCode = '';
    this.pairStatus = '';
    this.pairEs?.close();
    this.pairEs = null;
    this.getNative()?.stopHardwareNfc?.();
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
          text: `${peerName}님과 1:1 보안 대화방이 열렸습니다. 두 사람 외 누구도 볼 수 없습니다. (안심번호 ${derived.safetyCode})`,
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
    this.getNative()?.vibrateTap?.();
    await this.persistVault();
  }

  /* ── Phone-Side: Link & Revoke Zero-Storage RAM PC Mirror ── */
  async linkPcByCode(rawCode: string) {
    const code = rawCode.replace(/\D/g, '').slice(0, 6);
    if (code.length !== 6) {
      this.mirrorError = 'PC 화면의 6자리 숫자를 모두 입력해 주세요.';
      return;
    }
    this.mirrorBusy = true;
    this.mirrorError = '';
    try {
      const kp = await generateEcdhPair();
      const r = await fetch(this.apiUrl('/api/mirror/pair'), {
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
      const es = new EventSource(this.apiUrl(`/api/mirror/stream?sid=${encodeURIComponent(d.sid)}&role=phone`));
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
    await fetch(this.apiUrl('/api/mirror/send'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sid: this.mirrorSid, to: 'pc', cipher }),
    });
  }

  async revokePcMirror() {
    const sid = this.mirrorSid;
    this.clearPhoneMirrorState();
    if (sid) {
      await fetch(this.apiUrl('/api/mirror/burn'), {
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
    const r = await fetch(this.apiUrl('/api/mirror/create'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pcPub: this.pcKeyPair.pubB64, pcLabel: navigator.platform || 'PC' }),
    });
    const d = await r.json();
    if (!d.ok) return;
    this.mirrorSid = d.sid;
    this.pcCode = d.code;

    const es = new EventSource(this.apiUrl(`/api/mirror/stream?sid=${encodeURIComponent(d.sid)}&role=pc`));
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
        navigator.sendBeacon(this.apiUrl('/api/mirror/burn'), JSON.stringify({ sid: this.mirrorSid }));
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
      await fetch(this.apiUrl('/api/mirror/burn'), {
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
