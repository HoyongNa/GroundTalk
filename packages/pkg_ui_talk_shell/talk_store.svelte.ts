import {
  buildHashChainedPayload,
  bytesToB64u,
  decryptJson,
  deriveGroupMailboxId,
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
  senderName?: string;
  text: string;
  stickerId?: string;
  ts: number;
  seq: number;
  sealed: boolean;
  msgHash: string;
  prevHash: string;
}

export interface TalkRoom {
  id: string;
  kind: 'vault_me' | 'peer_1to1' | 'group_nfc';
  name: string;
  secretB64: string;
  sendMailboxId: string;
  recvMailboxId: string;
  safetyCode: string;
  nfcVerified: boolean;
  burned: boolean;
  memberCount?: number;
  sendSeq: number;
  lastHash: string;
  updatedAt: number;
  unread: number;
  messages: TalkMessage[];
}

interface MirrorSnapshot {
  rooms: Array<{
    id: string;
    kind: 'vault_me' | 'peer_1to1' | 'group_nfc';
    name: string;
    safetyCode: string;
    nfcVerified: boolean;
    burned: boolean;
    memberCount?: number;
    updatedAt: number;
    unread: number;
    messages: TalkMessage[];
  }>;
  activeRoomId: string;
}

export type FontScaleLevel = 'normal' | 'large' | 'xlarge';
export type CognitiveFontId = 'gothic' | 'ibm' | 'gowun' | 'serif' | 'wide';

export const COGNITIVE_FONTS: Array<{
  id: CognitiveFontId;
  label: string;
  desc: string;
  family: string;
  letterSpacing: string;
  wordSpacing: string;
  lineHeight: string;
}> = [
  {
    id: 'gothic',
    label: '고딕 기본',
    desc: '가장 깔끔하고 빠른 표준 가독성',
    family: '-apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Pretendard", "Malgun Gothic", sans-serif',
    letterSpacing: '-0.012em',
    wordSpacing: '0em',
    lineHeight: '1.68',
  },
  {
    id: 'ibm',
    label: 'IBM 명료체',
    desc: '자음·모음 구분이 또렷해 오독 최소화',
    family: '"IBM Plex Sans KR", -apple-system, BlinkMacSystemFont, sans-serif',
    letterSpacing: '0em',
    wordSpacing: '0.02em',
    lineHeight: '1.72',
  },
  {
    id: 'gowun',
    label: '고운 돋움 (편안체)',
    desc: '부드러운 곡선으로 장시간 눈 피로 감소',
    family: '"Gowun Dodum", "Apple SD Gothic Neo", sans-serif',
    letterSpacing: '0.005em',
    wordSpacing: '0.03em',
    lineHeight: '1.76',
  },
  {
    id: 'serif',
    label: '명조 독서체',
    desc: '책처럼 긴 문장 맥락 파악에 최적화',
    family: '"Noto Serif KR", "AppleMyungjo", Batang, serif',
    letterSpacing: '0em',
    wordSpacing: '0.02em',
    lineHeight: '1.78',
  },
  {
    id: 'wide',
    label: '넓은 자간 (난독방지)',
    desc: '글자·단어 간격을 넓혀 겹침 원천 차단',
    family: '"IBM Plex Sans KR", -apple-system, sans-serif',
    letterSpacing: '0.048em',
    wordSpacing: '0.16em',
    lineHeight: '1.88',
  },
];

export interface TalkEmoticon {
  id: string;
  glyph: string;
  caption: string;
}

export const TALK_EMOTICONS: TalkEmoticon[] = [
  { id: 'love', glyph: '❤️', caption: '사랑해요' },
  { id: 'thanks', glyph: '🙏', caption: '고마워요' },
  { id: 'best', glyph: '👍', caption: '최고예요' },
  { id: 'smile', glyph: '😄', caption: '하하하' },
  { id: 'cheer', glyph: '💪', caption: '화이팅!' },
  { id: 'meal', glyph: '🍚', caption: '식사하셨어요?' },
  { id: 'home', glyph: '🏠', caption: '집 도착했어요' },
  { id: 'morning', glyph: '☀️', caption: '좋은 아침!' },
  { id: 'night', glyph: '🌙', caption: '잘 자요' },
  { id: 'congrats', glyph: '🎉', caption: '축하해요' },
  { id: 'umbrella', glyph: '☂️', caption: '조심해서 가요' },
  { id: 'sorry', glyph: '😅', caption: '미안해요' },
  { id: 'ok', glyph: '👌', caption: '알겠어요' },
  { id: 'coffee', glyph: '☕', caption: '차 한잔해요' },
  { id: 'miss', glyph: '💛', caption: '보고 싶어요' },
  { id: 'health', glyph: '🌿', caption: '건강하세요' },
  { id: 'clap', glyph: '👏', caption: '잘했어요!' },
  { id: 'sparkle', glyph: '✨', caption: '힘내세요' },
  { id: 'wave', glyph: '👋', caption: '반가워요' },
  { id: 'hug', glyph: '🤗', caption: '안아드려요' },
];

interface NativeBridge {
  getRelayUrl?: () => string;
  getHardwareStatus?: () => string;
  startHardwareNfcAuto?: (token: string) => void;
  startHardwareNfcHost?: (token: string) => void;
  stopHardwareNfc?: () => void;
  vibrateTap?: () => void;
}

const VAULT_KEY_STORAGE = 'gt_device_vault_key_v1';
const VAULT_BLOB_STORAGE = 'gt_device_vault_blob_v1';
const MY_ALIAS_STORAGE = 'gt_my_alias_v1';
const MY_ALIAS_SET_STORAGE = 'gt_my_alias_set_v1';
const MY_DEVICE_ID_STORAGE = 'gt_my_device_id_v1';
const FONT_SCALE_STORAGE = 'gt_font_scale_v1';
const FONT_FAMILY_STORAGE = 'gt_font_family_v1';
const DEFAULT_PUBLIC_RELAY = 'https://profits-edition-granted-patches.trycloudflare.com';
const RELAY_DISCOVERY_URL = 'https://hoyongna.github.io/talk/relay.json';

class GroundTalkStore {
  isNativeApk = typeof window !== 'undefined' && typeof (window as unknown as { GroundTalkNative?: NativeBridge }).GroundTalkNative !== 'undefined';
  isPcMirrorMode = typeof window !== 'undefined' && (window.location.pathname.endsWith('/pc') || new URLSearchParams(window.location.search).get('mode') === 'pc');
  showLanding = $state<boolean>(
    typeof window !== 'undefined' && (window.location.pathname.endsWith('/home') || new URLSearchParams(window.location.search).get('view') === 'home')
  );

  fontScale = $state<FontScaleLevel>(this.loadFontScale());
  fontFamily = $state<CognitiveFontId>(this.loadFontFamily());
  myAlias = $state<string>(this.loadMyAlias());
  needsNameSetup = $state<boolean>(this.checkNeedsNameSetup());
  myDeviceId = this.loadMyDeviceId();
  rooms = $state<TalkRoom[]>([]);
  activeRoomId = $state<string>('vault_me');
  modal = $state<'none' | 'pair' | 'pc_mirror' | 'new_group'>('none');
  inviteTargetRoomId = $state<string | null>(null);
  relayBase = $state<string>(this.detectInitialRelayBase());
  relayOnline = $state<boolean>(false);
  hwSecurityLabel = $state<string>('종단간 암호화');
  lanIps = $state<string[]>([]);
  port = $state<number>(8798);

  // Always-on ambient NFC & sleek toast state (Zero modals, zero buttons!)
  ambientNfcHint = $state<string>('폰 뒷면을 맞대면 바로 대화방이 열립니다');
  toastMsg = $state<string>('');
  roomOpenedSeq = $state<number>(0);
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
  private mailboxWaitAbort: AbortController | null = null;
  private mailboxWaitGen = 0;
  private seenBlobIds: string[] = [];
  private pairEs: EventSource | null = null;
  private pairKeyPair: EphemeralKeyPair | null = null;
  private activePairToken = '';
  private pairPollTimer: ReturnType<typeof setInterval> | null = null;
  private ambientRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private handledPairTokens = new Set<string>();
  private nfcCooldownUntil = 0;
  private ambientNfcAllowed = true;
  private mirrorWaitAbort: AbortController | null = null;
  private mirrorWaitGen = 0;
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
    return 'large';
  }

  private loadFontFamily(): CognitiveFontId {
    if (this.isPcMirrorMode) return 'gothic';
    try {
      const v = localStorage.getItem(FONT_FAMILY_STORAGE) as CognitiveFontId | null;
      if (v && COGNITIVE_FONTS.some((f) => f.id === v)) return v;
    } catch {}
    return 'ibm';
  }

  setFontScale(next: FontScaleLevel) {
    this.fontScale = next;
    this.applyTypographyCss();
    if (!this.isPcMirrorMode) {
      try { localStorage.setItem(FONT_SCALE_STORAGE, next); } catch {}
    }
    this.getNative()?.vibrateTap?.();
  }

  setFontFamily(next: CognitiveFontId) {
    this.fontFamily = next;
    this.applyTypographyCss();
    if (!this.isPcMirrorMode) {
      try { localStorage.setItem(FONT_FAMILY_STORAGE, next); } catch {}
    }
    this.getNative()?.vibrateTap?.();
  }

  applyTypographyCss() {
    if (typeof document === 'undefined') return;
    const sizeMap: Record<FontScaleLevel, { msg: string; ui: string }> = {
      normal: { msg: '16px', ui: '14.5px' },
      large: { msg: '19px', ui: '16px' },
      xlarge: { msg: '22.5px', ui: '18px' },
    };
    const font = COGNITIVE_FONTS.find((f) => f.id === this.fontFamily) || COGNITIVE_FONTS[0];
    const root = document.documentElement.style;
    root.setProperty('--gt-msg-size', sizeMap[this.fontScale].msg);
    root.setProperty('--gt-ui-size', sizeMap[this.fontScale].ui);
    root.setProperty('--gt-font-family', font.family);
    root.setProperty('--gt-letter-spacing', font.letterSpacing);
    root.setProperty('--gt-word-spacing', font.wordSpacing);
    root.setProperty('--gt-line-height', font.lineHeight);
  }

  private loadMyAlias(): string {
    if (this.isPcMirrorMode) return '';
    try {
      return localStorage.getItem(MY_ALIAS_STORAGE) || '';
    } catch {
      return '';
    }
  }

  private loadMyDeviceId(): string {
    if (this.isPcMirrorMode) return 'pc_mirror';
    try {
      let id = localStorage.getItem(MY_DEVICE_ID_STORAGE);
      if (!id) {
        id = bytesToB64u(crypto.getRandomValues(new Uint8Array(6)));
        localStorage.setItem(MY_DEVICE_ID_STORAGE, id);
      }
      return id;
    } catch {
      return 'dev_local';
    }
  }

  private checkNeedsNameSetup(): boolean {
    if (this.isPcMirrorMode) return false;
    try {
      const done = localStorage.getItem(MY_ALIAS_SET_STORAGE) === '1';
      const alias = (localStorage.getItem(MY_ALIAS_STORAGE) || '').trim();
      return !done || !alias || alias === '나';
    } catch {
      return false;
    }
  }

  completeNameSetup(name: string) {
    const clean = name.trim().slice(0, 20);
    if (!clean) return;
    this.myAlias = clean;
    this.needsNameSetup = false;
    try {
      localStorage.setItem(MY_ALIAS_STORAGE, clean);
      localStorage.setItem(MY_ALIAS_SET_STORAGE, '1');
    } catch {}
    this.getNative()?.vibrateTap?.();
    this.ensureAmbientNfcSession(true);
  }

  setMyAlias(name: string) {
    const clean = name.trim().slice(0, 20) || '나';
    this.myAlias = clean;
    if (!this.isPcMirrorMode) {
      try {
        localStorage.setItem(MY_ALIAS_STORAGE, clean);
        if (clean !== '나') localStorage.setItem(MY_ALIAS_SET_STORAGE, '1');
      } catch {}
    }
  }

  showToast(msg: string, durationMs = 3200) {
    this.toastMsg = msg;
    if (this.toastTimer) clearTimeout(this.toastTimer);
    if (durationMs > 0) {
      this.toastTimer = setTimeout(() => {
        if (this.toastMsg === msg) this.toastMsg = '';
      }, durationMs);
    }
  }

  renameRoom(roomId: string, rawName: string) {
    if (this.isPcMirrorMode) return;
    const room = this.rooms.find((r) => r.id === roomId);
    const clean = rawName.trim().slice(0, 24);
    if (!room || room.kind === 'vault_me' || !clean) return;
    room.name = clean;
    this.rooms = [...this.rooms];
    this.persistVault().catch(() => {});
  }

  async boot() {
    this.applyTypographyCss();
    const native = this.getNative();
    if (native?.getHardwareStatus) {
      try {
        const st = JSON.parse(native.getHardwareStatus());
        if (st?.strongBox) this.hwSecurityLabel = 'StrongBox 보안칩';
        else if (st?.c11Ready) this.hwSecurityLabel = 'C11 보안 코어';
      } catch {}
    }

    if (typeof window !== 'undefined') {
      const w = window as unknown as {
        __gtOnNativeNfcCode?: (tok: string) => void;
        __gtOnNativeNfcServed?: (tok: string) => void;
        __gtOnNativeNfcStatus?: (msg: string) => void;
        __gtOnAppResume?: () => void;
        __gtOnDeepLinkPcCode?: (code: string) => void;
      };
      w.__gtOnNativeNfcStatus = (msg: string) => {
        if (msg) this.ambientNfcHint = msg;
      };
      w.__gtOnNativeNfcServed = (tok: string) => {
        // Our HCE chip just handed our token to the other phone!
        // Start instant 250ms dual-path confirmation alongside SSE so BOTH phones open the room in <300ms!
        this.showToast('NFC 연결 감지 · 대화방을 여는 중...', 8000);
        this.startHostStatusBurstPoll(tok || this.activePairToken);
      };
      w.__gtOnNativeNfcCode = (tok: string) => {
        if (Date.now() < this.nfcCooldownUntil) return;
        if (tok && tok.length === 6 && tok !== this.activePairToken) {
          this.completeTouchJoin(tok);
        }
      };
      w.__gtOnAppResume = () => {
        if (!this.isPcMirrorMode) {
          this.connectAllMailboxes();
          if (!this.inviteTargetRoomId && !this.needsNameSetup && this.ambientNfcAllowed) {
            this.ensureAmbientNfcSession(true);
          }
        }
      };
      w.__gtOnDeepLinkPcCode = (code: string) => {
        if (code && code.length === 6 && !this.isPcMirrorMode) {
          this.linkPcByCode(code);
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

    // Auto-link PC Mirror if opened from system camera QR link (?pc=123456)
    if (typeof window !== 'undefined') {
      const qs = new URLSearchParams(window.location.search);
      const pcParam = (qs.get('pc') || '').replace(/\D/g, '').slice(0, 6);
      if (pcParam.length === 6) {
        this.showLanding = false;
        try { window.history.replaceState({}, '', window.location.pathname); } catch {}
        this.linkPcByCode(pcParam);
      }
    }

    // Start Always-On Ambient NFC automatically — just touch backs anytime!
    this.ensureAmbientNfcSession(false);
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
            text: '여기에 적는 모든 기록은 내 휴대폰 안에서만 암호화되어 보관됩니다. 외부 서버 저장은 0바이트입니다.',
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

  /* ── Create New Multi-Person NFC Trusted Room (Family / Close Friends) ── */
  async createMultiPersonRoom(rawName: string) {
    const name = rawName.trim().slice(0, 24) || '우리 가족방';
    const secretB64 = bytesToB64u(crypto.getRandomValues(new Uint8Array(32)));
    const { mailboxId, safetyCode, genesisHash } = await deriveGroupMailboxId(secretB64);
    const id = `grp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const room: TalkRoom = {
      id,
      kind: 'group_nfc',
      name,
      secretB64,
      sendMailboxId: mailboxId,
      recvMailboxId: mailboxId,
      safetyCode,
      nfcVerified: true,
      burned: false,
      memberCount: 1,
      sendSeq: 0,
      lastHash: genesisHash,
      updatedAt: Date.now(),
      unread: 0,
      messages: [
        {
          id: `sys_${Date.now()}`,
          sender: 'system',
          text: `'${name}' 모임방이 열렸습니다. 상단 [+ NFC 초대]를 눌러 가족 폰을 맞대면 바로 초대됩니다.`,
          ts: Date.now(),
          seq: 0,
          sealed: false,
          msgHash: genesisHash,
          prevHash: genesisHash,
        },
      ],
    };
    this.rooms = [this.rooms[0], room, ...this.rooms.slice(1)];
    this.activeRoomId = id;
    this.roomOpenedSeq += 1;
    this.subscribeMailbox(room);
    await this.persistVault();
    this.modal = 'none';
    this.startRoomInviteNfc(id);
  }

  /* ── Blind Mailbox Real-Time Event-Driven Long-Poll Push (Zero Cloudflare Buffering!) ── */
  private connectAllMailboxes() {
    if (this.isPcMirrorMode) return;
    this.mailboxWaitAbort?.abort();
    this.mailboxWaitAbort = null;
    const gen = ++this.mailboxWaitGen;
    const activeIds = this.rooms
      .filter((r) => (r.kind === 'peer_1to1' || r.kind === 'group_nfc') && !r.burned && r.recvMailboxId)
      .map((r) => r.recvMailboxId);
    if (activeIds.length === 0) return;

    const runLoop = async () => {
      while (gen === this.mailboxWaitGen) {
        const ids = this.rooms
          .filter((r) => (r.kind === 'peer_1to1' || r.kind === 'group_nfc') && !r.burned && r.recvMailboxId)
          .map((r) => r.recvMailboxId);
        if (ids.length === 0) return;
        const ac = new AbortController();
        this.mailboxWaitAbort = ac;
        try {
          const seenParam = this.seenBlobIds.slice(-96).join(',');
          const qs = `ids=${encodeURIComponent(ids.join(','))}${seenParam ? `&seen=${encodeURIComponent(seenParam)}` : ''}`;
          const res = await fetch(this.apiUrl(`/api/mailbox/wait?${qs}`), {
            cache: 'no-store',
            signal: ac.signal,
          });
          if (gen !== this.mailboxWaitGen) return;
          if (res.ok) {
            const d = await res.json() as { ok: boolean; items?: Record<string, Array<{ id: string; blob: string }>> };
            if (d?.ok && d.items) {
              for (const [mbId, list] of Object.entries(d.items)) {
                const room = this.rooms.find((r) => r.recvMailboxId === mbId && !r.burned);
                if (!room) continue;
                for (const item of list) {
                  if (!this.seenBlobIds.includes(item.id)) {
                    this.seenBlobIds.push(item.id);
                    if (this.seenBlobIds.length > 128) this.seenBlobIds.shift();
                  }
                  await this.handleIncomingBlob(room.id, item.id, item.blob);
                }
              }
            }
          } else {
            await new Promise((r) => setTimeout(r, 1500));
          }
        } catch (e) {
          if (gen !== this.mailboxWaitGen) return;
          if ((e as Error)?.name !== 'AbortError') {
            await new Promise((r) => setTimeout(r, 1800));
          }
        }
      }
    };
    runLoop();
  }

  private subscribeMailbox(_room: TalkRoom) {
    this.connectAllMailboxes();
  }

  private async handleIncomingBlob(roomId: string, blobId: string, blob: string) {
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room || room.burned || !room.secretB64) return;
    const aes = await importAesKeyFromSecret(room.secretB64, 'CHANNEL_MSG_V1');
    const payload = await decryptJson<TalkWirePayload>(aes, blob);
    if (!payload) return;
    const okHash = await verifyHashChainedPayload(payload);
    if (!okHash) return;

    // 1:1 rooms purge from blind relay RAM immediately; multi-person rooms keep opaque TTL for other members
    if (room.kind === 'peer_1to1') {
      fetch(this.apiUrl('/api/mailbox/ack'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailboxId: room.recvMailboxId, ids: [blobId] }),
      }).catch(() => {});
    }

    if (payload.senderId && payload.senderId === this.myDeviceId) return;
    if (room.messages.some((m) => m.id === payload.id)) return;

    if (payload.kind === 'burn' && room.kind === 'peer_1to1') {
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
      this.connectAllMailboxes();
    } else {
      room.lastHash = payload.msgHash;
      room.updatedAt = payload.ts;
      if (this.activeRoomId !== room.id) room.unread += 1;
      room.messages = [
        ...room.messages,
        {
          id: payload.id,
          sender: 'peer',
          senderName: payload.senderName || (room.kind === 'peer_1to1' ? room.name : '멤버'),
          text: payload.text,
          stickerId: payload.stickerId,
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

  async sendMessage(rawText: string, sealed = false, targetRoomId?: string, stickerId?: string) {
    const text = rawText.trim();
    if (!text && !stickerId) return;

    if (this.isPcMirrorMode) {
      if (!this.pcLinked || !this.mirrorAesKey || !this.mirrorSid) return;
      this.touchPcActivity();
      const rid = targetRoomId || this.pcActiveRoomId;
      const cipher = await encryptJson(this.mirrorAesKey, { cmd: 'send', roomId: rid, text, sealed, stickerId });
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
    const kind = stickerId ? 'sticker' : 'msg';
    const payload = await buildHashChainedPayload(nextSeq, room.lastHash, text, sealed, kind, {
      senderId: this.myDeviceId,
      senderName: this.myAlias || '나',
      stickerId,
    });
    room.sendSeq = nextSeq;
    room.lastHash = payload.msgHash;
    room.updatedAt = payload.ts;
    room.messages = [
      ...room.messages,
      {
        id: payload.id,
        sender: 'me',
        senderName: this.myAlias || '나',
        text: payload.text,
        stickerId: payload.stickerId,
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

    if (room.kind === 'peer_1to1') {
      try {
        const nextSeq = room.sendSeq + 1;
        const payload = await buildHashChainedPayload(nextSeq, room.lastHash, 'BURN', false, 'burn', {
          senderId: this.myDeviceId,
          senderName: this.myAlias,
        });
        const aes = await importAesKeyFromSecret(room.secretB64, 'CHANNEL_MSG_V1');
        const blob = await encryptJson(aes, payload);
        await fetch(this.apiUrl('/api/mailbox/drop'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mailboxId: room.sendMailboxId, blob }),
        });
      } catch {}
    }

    room.burned = true;
    room.secretB64 = '';
    room.sendMailboxId = '';
    room.recvMailboxId = '';
    this.connectAllMailboxes();
    room.messages = [
      ...room.messages,
      {
        id: `burn_${Date.now()}`,
        sender: 'system',
        text: '대화방에서 나갔으며 암호화 키를 영구 파기했습니다.',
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

  /* ── Always-On Ambient Auto-Flip NFC (Zero Buttons · Zero Modals · Guaranteed 2-Way!) ── */
  private clearPairWatchers() {
    this.pairEs?.close();
    this.pairEs = null;
    if (this.pairPollTimer) { clearInterval(this.pairPollTimer); this.pairPollTimer = null; }
    if (this.ambientRefreshTimer) { clearTimeout(this.ambientRefreshTimer); this.ambientRefreshTimer = null; }
  }

  setAmbientNfcAllowed(allowed: boolean) {
    if (this.isPcMirrorMode) return;
    if (this.ambientNfcAllowed === allowed) return;
    this.ambientNfcAllowed = allowed;
    if (this.inviteTargetRoomId) return;
    if (!allowed) {
      this.clearPairWatchers();
      this.activePairToken = '';
      this.getNative()?.stopHardwareNfc?.();
    } else if (!this.needsNameSetup && Date.now() >= this.nfcCooldownUntil) {
      this.ensureAmbientNfcSession(false);
    }
  }

  private scheduleAmbientRestart(delayMs = 2400) {
    this.nfcCooldownUntil = Date.now() + delayMs;
    if (this.ambientRefreshTimer) clearTimeout(this.ambientRefreshTimer);
    this.ambientRefreshTimer = setTimeout(() => {
      if (!this.isPcMirrorMode && !this.inviteTargetRoomId && this.ambientNfcAllowed) {
        this.ensureAmbientNfcSession(true);
      }
    }, delayMs);
  }

  async ensureAmbientNfcSession(forceNew = false) {
    if (this.isPcMirrorMode || !this.ambientNfcAllowed || this.needsNameSetup) return;
    if (!forceNew && this.activePairToken && this.pairEs) return;
    this.inviteTargetRoomId = null;
    this.clearPairWatchers();

    try {
      this.pairKeyPair = await generateEcdhPair();
      const r = await fetch(this.apiUrl('/api/pair/create'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pubKey: this.pairKeyPair.pubB64,
          label: this.myAlias || '나',
          nfcMode: true,
          inviteKind: '1to1',
        }),
      });
      const d = await r.json();
      if (!d.ok || !d.code) return;
      const token = String(d.code);
      this.activePairToken = token;

      const native = this.getNative();
      if (native?.startHardwareNfcAuto) {
        native.startHardwareNfcAuto(token);
      }

      // Path 1: Real-time SSE
      const es = new EventSource(this.apiUrl(`/api/pair/stream?code=${encodeURIComponent(token)}`));
      this.pairEs = es;
      es.addEventListener('paired', async (ev: MessageEvent) => {
        try {
          const data = JSON.parse(ev.data) as { peerPub: string; peerLabel: string };
          await this.finalizeHost1to1Pair(token, data.peerPub, data.peerLabel);
        } catch {}
      });

      // Quietly renew ephemeral token every 120s (TTL is 180s) so ambient NFC never expires!
      this.ambientRefreshTimer = setTimeout(() => {
        if (this.activePairToken === token && !this.inviteTargetRoomId) {
          this.ensureAmbientNfcSession(true);
        }
      }, 120 * 1000);
    } catch {}
  }

  // Path 2: Instant 250ms burst confirmation the moment HCE serves our token!
  private startHostStatusBurstPoll(token: string) {
    if (!token || this.handledPairTokens.has(token)) return;
    if (this.pairPollTimer) { clearInterval(this.pairPollTimer); this.pairPollTimer = null; }
    const deadline = Date.now() + 15000;
    const probe = async () => {
      if (this.handledPairTokens.has(token) || Date.now() > deadline) {
        if (this.pairPollTimer) { clearInterval(this.pairPollTimer); this.pairPollTimer = null; }
        if (!this.handledPairTokens.has(token) && !this.inviteTargetRoomId) {
          this.ensureAmbientNfcSession(true);
        }
        return;
      }
      try {
        const r = await fetch(this.apiUrl(`/api/pair/status?code=${encodeURIComponent(token)}`), { cache: 'no-store' });
        if (!r.ok) return;
        const d = await r.json();
        if (d?.ok && d.paired && d.peerPub) {
          if (this.inviteTargetRoomId) {
            await this.finalizeHostRoomInvite(token, this.inviteTargetRoomId, d.peerPub, d.peerLabel);
          } else {
            await this.finalizeHost1to1Pair(token, d.peerPub, d.peerLabel);
          }
        }
      } catch {}
    };
    probe();
    this.pairPollTimer = setInterval(probe, 250);
  }

  private async finalizeHost1to1Pair(token: string, peerPub: string, peerLabel: string) {
    if (!token || this.handledPairTokens.has(token) || !this.pairKeyPair) return;
    this.handledPairTokens.add(token);
    this.clearPairWatchers();
    this.activePairToken = '';
    this.getNative()?.stopHardwareNfc?.();

    const derived = await derivePeerChannelKeys(this.pairKeyPair.privKey, peerPub, 'initiator');
    const cleanName = this.pickDefaultRoomName(peerLabel);
    await this.createPairedRoom(cleanName, derived, true);
    this.showToast(`NFC 연결됨 · '${cleanName}' 방이 열렸습니다`);
    this.scheduleAmbientRestart(2400);
  }

  private pickDefaultRoomName(peerLabel: string): string {
    const t = String(peerLabel || '').trim();
    if (t && t !== '나' && t !== '상대방') return t;
    const count = this.rooms.filter((r) => r.kind !== 'vault_me').length + 1;
    return `새 대화 ${count}`;
  }

  cancelRoomInvite() {
    this.inviteTargetRoomId = null;
    this.ensureAmbientNfcSession(true);
  }

  async startRoomInviteNfc(roomId: string) {
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room || room.kind === 'vault_me' || room.burned) return;

    if (room.kind === 'peer_1to1') {
      const newSecret = bytesToB64u(crypto.getRandomValues(new Uint8Array(32)));
      const { mailboxId, safetyCode } = await deriveGroupMailboxId(newSecret);
      room.kind = 'group_nfc';
      room.secretB64 = newSecret;
      room.sendMailboxId = mailboxId;
      room.recvMailboxId = mailboxId;
      room.safetyCode = safetyCode;
      room.memberCount = 2;
      this.connectAllMailboxes();
      this.rooms = [...this.rooms];
      await this.persistVault();
    }

    this.inviteTargetRoomId = roomId;
    this.clearPairWatchers();
    try {
      this.pairKeyPair = await generateEcdhPair();
      const r = await fetch(this.apiUrl('/api/pair/create'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pubKey: this.pairKeyPair.pubB64,
          label: this.myAlias || '나',
          nfcMode: true,
          inviteKind: 'room',
          roomName: room.name,
        }),
      });
      const d = await r.json();
      if (!d.ok || !d.code) return;
      const token = String(d.code);
      this.activePairToken = token;

      const native = this.getNative();
      if (native?.startHardwareNfcHost) {
        native.startHardwareNfcHost(token);
      }

      const es = new EventSource(this.apiUrl(`/api/pair/stream?code=${encodeURIComponent(token)}`));
      this.pairEs = es;
      es.addEventListener('paired', async (ev: MessageEvent) => {
        try {
          const data = JSON.parse(ev.data) as { peerPub: string; peerLabel: string };
          await this.finalizeHostRoomInvite(token, roomId, data.peerPub, data.peerLabel);
        } catch {}
      });
    } catch {}
  }

  private async finalizeHostRoomInvite(token: string, roomId: string, peerPub: string, peerLabel: string) {
    if (!token || this.handledPairTokens.has(token) || !this.pairKeyPair) return;
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) return;
    this.handledPairTokens.add(token);
    this.clearPairWatchers();
    this.activePairToken = '';
    this.inviteTargetRoomId = null;
    this.getNative()?.stopHardwareNfc?.();

    const handoffKey = await deriveMirrorAesKey(this.pairKeyPair.privKey, peerPub);
    const cipher = await encryptJson(handoffKey, {
      roomName: room.name,
      secretB64: room.secretB64,
      mailboxId: room.recvMailboxId,
      safetyCode: room.safetyCode,
      inviter: this.myAlias || '나',
    });
    await fetch(this.apiUrl('/api/pair/room-key'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: token, cipher }),
    });
    room.memberCount = (room.memberCount || 1) + 1;
    room.messages = [
      ...room.messages,
      {
        id: `inv_${Date.now()}`,
        sender: 'system',
        text: `${peerLabel && peerLabel !== '나' ? peerLabel : '새 멤버'}님이 NFC 터치로 방에 합류했습니다.`,
        ts: Date.now(),
        seq: room.sendSeq,
        sealed: false,
        msgHash: room.lastHash,
        prevHash: room.lastHash,
      },
    ];
    this.rooms = [...this.rooms];
    await this.persistVault();
    this.showToast('새 멤버가 NFC로 초대되었습니다');
    this.scheduleAmbientRestart(2400);
  }

  private async completeTouchJoin(token: string) {
    if (!token || this.handledPairTokens.has(token)) return;
    this.handledPairTokens.add(token);
    this.clearPairWatchers();
    this.activePairToken = '';
    this.inviteTargetRoomId = null;
    this.getNative()?.stopHardwareNfc?.();
    this.showToast('NFC 연결 감지 · 대화방을 여는 중...', 8000);

    try {
      const kp = await generateEcdhPair();
      const r = await fetch(this.apiUrl('/api/pair/join'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: token, pubKey: kp.pubB64, label: this.myAlias || '나', nfcVerified: true }),
      });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || 'NFC 연결 실패');

      if (d.inviteKind === 'room') {
        const handoffKey = await deriveMirrorAesKey(kp.privKey, d.peerPub);
        let done = false;
        const finishRoomCipher = async (cipher: string) => {
          if (done || !cipher) return;
          done = true;
          this.clearPairWatchers();
          const info = await decryptJson<{ roomName: string; secretB64: string; mailboxId: string; safetyCode: string; inviter: string }>(handoffKey, cipher);
          if (info) {
            await this.joinEncryptedMultiRoom(info);
            this.showToast(`'${info.roomName}' 모임방에 합류했습니다`);
          }
          this.scheduleAmbientRestart(2400);
        };

        const es = new EventSource(this.apiUrl(`/api/pair/stream?code=${encodeURIComponent(token)}`));
        this.pairEs = es;
        es.addEventListener('room_key', async (ev: MessageEvent) => {
          try {
            const payload = JSON.parse(ev.data) as { cipher: string };
            await finishRoomCipher(payload.cipher);
          } catch {}
        });

        // Dual-path poll for roomCipher as well!
        const deadline = Date.now() + 15000;
        this.pairPollTimer = setInterval(async () => {
          if (done || Date.now() > deadline) {
            if (this.pairPollTimer) { clearInterval(this.pairPollTimer); this.pairPollTimer = null; }
            if (!done) this.scheduleAmbientRestart(1500);
            return;
          }
          try {
            const sr = await fetch(this.apiUrl(`/api/pair/status?code=${encodeURIComponent(token)}`), { cache: 'no-store' });
            if (!sr.ok) return;
            const sd = await sr.json();
            if (sd?.ok && sd.roomCipher) await finishRoomCipher(sd.roomCipher);
          } catch {}
        }, 250);
        return;
      }

      const derived = await derivePeerChannelKeys(kp.privKey, d.peerPub, 'responder');
      const cleanName = this.pickDefaultRoomName(d.peerLabel);
      await this.createPairedRoom(cleanName, derived, true);
      this.showToast(`NFC 연결됨 · '${cleanName}' 방이 열렸습니다`);
      this.scheduleAmbientRestart(2400);
    } catch (e) {
      this.showToast(e instanceof Error ? e.message : '다시 맞대어 주세요');
      this.scheduleAmbientRestart(1500);
    }
  }

  private async joinEncryptedMultiRoom(info: { roomName: string; secretB64: string; mailboxId: string; safetyCode: string; inviter: string }) {
    const existing = this.rooms.find((r) => r.recvMailboxId === info.mailboxId);
    if (existing) {
      this.activeRoomId = existing.id;
      this.roomOpenedSeq += 1;
      return;
    }
    const genesisHash = await sha256Hex(`GT_GRP_GEN:${info.secretB64}`);
    const id = `grp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const room: TalkRoom = {
      id,
      kind: 'group_nfc',
      name: info.roomName || '모임방',
      secretB64: info.secretB64,
      sendMailboxId: info.mailboxId,
      recvMailboxId: info.mailboxId,
      safetyCode: info.safetyCode,
      nfcVerified: true,
      burned: false,
      memberCount: 2,
      sendSeq: 0,
      lastHash: genesisHash,
      updatedAt: Date.now(),
      unread: 0,
      messages: [
        {
          id: `sys_${Date.now()}`,
          sender: 'system',
          text: `'${info.roomName}' 모임방에 NFC로 합류했습니다. 상단 제목을 눌러 이름을 바꿀 수 있습니다.`,
          ts: Date.now(),
          seq: 0,
          sealed: false,
          msgHash: genesisHash,
          prevHash: genesisHash,
        },
      ],
    };
    this.rooms = [this.rooms[0], room, ...this.rooms.slice(1)];
    this.activeRoomId = id;
    this.roomOpenedSeq += 1;
    this.subscribeMailbox(room);
    this.getNative()?.vibrateTap?.();
    await this.persistVault();
  }

  closeModals() {
    this.modal = 'none';
  }

  private async createPairedRoom(
    peerName: string,
    derived: { secretB64: string; sendMailboxId: string; recvMailboxId: string; safetyCode: string; genesisHash: string },
    nfcVerified: boolean
  ) {
    const dup = this.rooms.find((r) => r.sendMailboxId && r.sendMailboxId === derived.sendMailboxId);
    if (dup) {
      this.activeRoomId = dup.id;
      this.roomOpenedSeq += 1;
      return;
    }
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
          text: `NFC 터치로 암호화 대화방이 열렸습니다. 상단 이름을 눌러 원하는 이름으로 바꿀 수 있습니다.`,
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
    this.roomOpenedSeq += 1;
    this.subscribeMailbox(room);
    this.getNative()?.vibrateTap?.();
    await this.persistVault();
  }

  /* ── Phone-Side: Link & Revoke Zero-Storage RAM PC Mirror ── */
  async linkPcByCode(rawCode: string) {
    const code = rawCode.replace(/\D/g, '').slice(0, 6);
    if (code.length !== 6) {
      this.mirrorError = 'PC 화면의 6자리 숫자를 입력해 주세요.';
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

      this.startPhoneMirrorWaitLoop(d.sid);
      await this.pushSnapshotToPc();
      this.modal = 'none';
      this.showToast('PC와 안전하게 연결되었습니다');
    } catch (e) {
      this.mirrorError = e instanceof Error ? e.message : String(e);
    } finally {
      this.mirrorBusy = false;
    }
  }

  private startPhoneMirrorWaitLoop(sid: string) {
    this.mirrorWaitAbort?.abort();
    const gen = ++this.mirrorWaitGen;
    const loop = async () => {
      while (gen === this.mirrorWaitGen && this.mirrorLinked && this.mirrorSid === sid) {
        const ac = new AbortController();
        this.mirrorWaitAbort = ac;
        try {
          const r = await fetch(this.apiUrl(`/api/mirror/wait?sid=${encodeURIComponent(sid)}&role=phone&linked=1`), {
            cache: 'no-store',
            signal: ac.signal,
          });
          if (gen !== this.mirrorWaitGen) return;
          if (r.status === 404) {
            this.clearPhoneMirrorState();
            return;
          }
          if (r.ok) {
            const d = await r.json() as { ok: boolean; burned?: boolean; frames?: Array<{ cipher: string }> };
            if (d.burned) {
              this.clearPhoneMirrorState();
              return;
            }
            if (d.frames && this.mirrorAesKey) {
              for (const f of d.frames) {
                const cmd = await decryptJson<{ cmd: string; roomId?: string; text?: string; sealed?: boolean; stickerId?: string }>(this.mirrorAesKey, f.cipher);
                if (cmd?.cmd === 'send' && (cmd.text || cmd.stickerId)) {
                  await this.sendMessage(cmd.text || '', true, cmd.roomId, cmd.stickerId);
                }
              }
            }
          } else {
            await new Promise((res) => setTimeout(res, 1500));
          }
        } catch (e) {
          if (gen !== this.mirrorWaitGen) return;
          if ((e as Error)?.name !== 'AbortError') await new Promise((res) => setTimeout(res, 1500));
        }
      }
    };
    loop();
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
        memberCount: r.memberCount,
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
    this.mirrorWaitGen += 1;
    this.mirrorWaitAbort?.abort();
    this.mirrorWaitAbort = null;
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
    const sid = String(d.sid);
    this.mirrorSid = sid;
    this.pcCode = d.code;

    const gen = ++this.mirrorWaitGen;
    const loop = async () => {
      while (gen === this.mirrorWaitGen && this.mirrorSid === sid) {
        const ac = new AbortController();
        this.mirrorWaitAbort = ac;
        try {
          const res = await fetch(
            this.apiUrl(`/api/mirror/wait?sid=${encodeURIComponent(sid)}&role=pc&linked=${this.pcLinked ? '1' : '0'}`),
            { cache: 'no-store', signal: ac.signal }
          );
          if (gen !== this.mirrorWaitGen) return;
          if (res.status === 404) {
            this.wipePcRam(true, '스마트폰에서 PC 연결을 종료했습니다. PC 메모리가 즉시 소거되었습니다.');
            return;
          }
          if (res.ok) {
            const data = await res.json() as { ok: boolean; burned?: boolean; linked?: boolean; phonePub?: string; frames?: Array<{ cipher: string }> };
            if (data.burned) {
              this.wipePcRam(true, '스마트폰에서 PC 연결을 종료했습니다. PC 메모리가 즉시 소거되었습니다.');
              return;
            }
            if (!this.pcLinked && data.linked && data.phonePub && this.pcKeyPair) {
              this.mirrorAesKey = await deriveMirrorAesKey(this.pcKeyPair.privKey, data.phonePub);
              this.pcLinked = true;
              this.pcCode = '';
              this.touchPcActivity();
            }
            if (data.frames && this.mirrorAesKey) {
              for (const f of data.frames) {
                const msg = await decryptJson<{ kind: string; snap?: MirrorSnapshot }>(this.mirrorAesKey, f.cipher);
                if (msg?.kind === 'snapshot' && msg.snap) {
                  this.pcRooms = msg.snap.rooms;
                  if (!this.pcRooms.some((x) => x.id === this.pcActiveRoomId)) {
                    this.pcActiveRoomId = msg.snap.activeRoomId || this.pcRooms[0]?.id || 'vault_me';
                  }
                  this.touchPcActivity();
                }
              }
            }
          } else {
            await new Promise((res2) => setTimeout(res2, 1500));
          }
        } catch (e) {
          if (gen !== this.mirrorWaitGen) return;
          if ((e as Error)?.name !== 'AbortError') await new Promise((res2) => setTimeout(res2, 1500));
        }
      }
    };
    loop();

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
    this.mirrorWaitGen += 1;
    this.mirrorWaitAbort?.abort();
    this.mirrorWaitAbort = null;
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
