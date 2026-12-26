/**
 * GroundTalk v2.0.0 — Ultra-Minimal State Store
 * - Unified NFC room model: Every NFC touch creates a fresh E2E room.
 *   Touch on Home screen -> new room (even with the same person -> multiple named rooms!).
 *   Tap ··· -> "NFC로 사람 추가" inside any room -> invite 3rd/4th person seamlessly!
 * - Zero default "vault_me" room, zero "모임방" labels, zero visual clutter.
 * - Event-driven multiplexed long-poll (/api/mailbox/wait, /api/mirror/wait) for instant
 *   Cloudflare/5G delivery with zero proxy buffering.
 */
import {
  b64uToBytes,
  buildHashChainedPayload,
  bytesToB64u,
  createLiveReplayWindow,
  decodeMuLawChunk,
  decryptJson,
  deriveEpochChainKeyB64,
  deriveMirrorAesKey,
  deriveUnifiedRoomFromEcdh,
  encodeMuLawChunk,
  encryptJson,
  generateEcdhPair,
  generateFreshRoomKeys,
  generateLiveSessionKey,
  importAesKeyFromSecret,
  isLiveTelemetryBlob,
  openEncryptedBackup,
  openLiveFrame,
  openLiveFrameV2,
  openRatchetEnvelope,
  parseLiveV2SessionId,
  purgeLiveKeyCache,
  sanitizeRoomBgConfig,
  sealEncryptedBackup,
  sealLiveFrameV2,
  sealRatchetEnvelope,
  sha256Hex,
  verifyHashChainedPayload,
  type EphemeralKeyPair,
  type LiveReplayWindow,
  type LiveTelemetryPayload,
  type RoomBgConfig,
  type SenderRatchetState,
  type TalkFilePayload,
  type TalkWirePayload,
} from '../pkg_talk_webcrypto/talk_crypto';

import { computeRoomImportanceScore } from './room_importance';
import { chunkedBytesToBase64, externalizeRoomsForVault, hydrateRoomsFromBlobStore } from './talk_blob_store';
export type { RoomBgConfig };

export const ROOM_BG_PRESETS = [
  { id: 'default', label: '기본', color: '' },
  { id: 'sand', label: '샌드', color: '#f5f0e6' },
  { id: 'sage', label: '세이지', color: '#ebf2ec' },
  { id: 'sky', label: '스카이', color: '#ebf2fa' },
  { id: 'lavender', label: '라벤더', color: '#f2edf9' },
  { id: 'dark', label: '다크', color: '#18181b' },
] as const;

export type FontScaleLevel = 'normal' | 'large' | 'xlarge';
export type CognitiveFontId = 'gothic' | 'ibm' | 'gowun' | 'serif' | 'dyslexia';

export interface CognitiveFontSpec {
  id: CognitiveFontId;
  label: string;
  desc: string;
  family: string;
  letterSpacing: string;
  wordSpacing: string;
  lineHeight: string;
}

export const COGNITIVE_FONTS: CognitiveFontSpec[] = [
  {
    id: 'gothic',
    label: '고딕 기본',
    desc: '선명한 기본 서체',
    family: "'Pretendard', -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif",
    letterSpacing: '-0.01em',
    wordSpacing: '0em',
    lineHeight: '1.62',
  },
  {
    id: 'ibm',
    label: 'IBM 명료체',
    desc: '자모 구분이 또렷한 가독성 서체',
    family: "'IBM Plex Sans KR', 'Pretendard', 'Noto Sans KR', sans-serif",
    letterSpacing: '0em',
    wordSpacing: '0.02em',
    lineHeight: '1.66',
  },
  {
    id: 'gowun',
    label: '고운 돋움',
    desc: '부드럽고 편안한 한글 서체',
    family: "'Gowun Dodum', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif",
    letterSpacing: '0.01em',
    wordSpacing: '0.03em',
    lineHeight: '1.7',
  },
  {
    id: 'serif',
    label: '명조 독서체',
    desc: '긴 글 읽기 편한 서체',
    family: "'Noto Serif KR', Georgia, serif",
    letterSpacing: '0em',
    wordSpacing: '0.02em',
    lineHeight: '1.74',
  },
  {
    id: 'dyslexia',
    label: '넓은 자간',
    desc: '글자·단어 간격을 넓혀 눈 피로 최소화',
    family: "'IBM Plex Sans KR', 'Noto Sans KR', sans-serif",
    letterSpacing: '0.06em',
    wordSpacing: '0.16em',
    lineHeight: '1.84',
  },
];

export interface PeerLangSpec {
  code: string;
  flag: string;
  label: string;
  short: string;
  bcp47: string;
}

export const TALK_PEER_LANGS: PeerLangSpec[] = [
  { code: 'en', flag: '🇺🇸', label: '영어', short: 'EN', bcp47: 'en-US' },
  { code: 'ja', flag: '🇯🇵', label: '일본어', short: 'JA', bcp47: 'ja-JP' },
  { code: 'zh-CN', flag: '🇨🇳', label: '중국어', short: 'ZH', bcp47: 'zh-CN' },
  { code: 'vi', flag: '🇻🇳', label: '베트남어', short: 'VI', bcp47: 'vi-VN' },
  { code: 'es', flag: '🇪🇸', label: '스페인어', short: 'ES', bcp47: 'es-ES' },
  { code: 'fr', flag: '🇫🇷', label: '프랑스어', short: 'FR', bcp47: 'fr-FR' },
  { code: 'de', flag: '🇩🇪', label: '독일어', short: 'DE', bcp47: 'de-DE' },
  { code: 'th', flag: '🇹🇭', label: '태국어', short: 'TH', bcp47: 'th-TH' },
  { code: 'ru', flag: '🇷🇺', label: '러시아어', short: 'RU', bcp47: 'ru-RU' },
  { code: 'ko', flag: '🇰🇷', label: '한국어', short: 'KO', bcp47: 'ko-KR' },
];

export function getPeerLangSpec(code?: string): PeerLangSpec | null {
  if (!code) return null;
  return TALK_PEER_LANGS.find((l) => l.code === code) || null;
}

export interface TalkEmoticon {
  id: string;
  glyph: string;
  caption: string;
}

export const TALK_EMOTICONS: TalkEmoticon[] = [
  { id: 'love', glyph: '❤️', caption: '사랑해요' },
  { id: 'thanks', glyph: '🙏', caption: '고마워요' },
  { id: 'best', glyph: '👍', caption: '최고예요' },
  { id: 'happy', glyph: '😊', caption: '기분 좋아요' },
  { id: 'laugh', glyph: '😂', caption: '하하하' },
  { id: 'ok', glyph: '👌', caption: '알겠어요' },
  { id: 'hug', glyph: '🤗', caption: '안아드려요' },
  { id: 'cheer', glyph: '💪', caption: '힘내세요' },
  { id: 'flower', glyph: '💐', caption: '꽃길만 걸어요' },
  { id: 'coffee', glyph: '☕', caption: '차 한 잔 해요' },
  { id: 'meal', glyph: '🍚', caption: '식사하셨어요?' },
  { id: 'home', glyph: '🏠', caption: '잘 들어갔어요' },
  { id: 'sun', glyph: '☀️', caption: '좋은 아침!' },
  { id: 'moon', glyph: '🌙', caption: '잘 자요' },
  { id: 'pray', glyph: '🕊️', caption: '기도할게요' },
  { id: 'clap', glyph: '👏', caption: '축하해요!' },
  { id: 'sorry', glyph: '🙇', caption: '죄송해요' },
  { id: 'miss', glyph: '🥰', caption: '보고 싶어요' },
  { id: 'wait', glyph: '⏳', caption: '조금만요' },
  { id: 'smile', glyph: '😄', caption: '반가워요' },
];

export interface TalkMessage {
  id: string;
  sender: 'me' | 'peer';
  senderId?: string;
  senderName?: string;
  text: string;
  trText?: string;
  trLang?: string;
  trPending?: boolean;
  stickerId?: string;
  file?: TalkFilePayload;
  ts: number;
  seq: number;
  msgHash: string;
  prevHash: string;
  expiresAt?: number;
  sendState?: 'sending' | 'relay_ok' | 'local_ok' | 'failed';
  ephemeralProgress?: boolean;
  deliveredBy?: string[];
  readBy?: string[];
}

export interface BgPhotoState {
  dataUrl: string;
  panX: number;
  panY: number;
  scale: number;
}

export interface StagedAttachment {
  id: string;
  roomId: string;
  name: string;
  mime: string;
  size: number;
  dataB64: string;
  previewUrl?: string;
}

export interface LivePeerLoc {
  lat: number;
  lon: number;
  acc: number;
  speed: number | null;
  heading: number | null;
  ts: number;
}

export interface LivePeerState {
  roomId: string;
  senderId: string;
  senderName: string;
  pubCam: boolean;
  pubAud: boolean;
  pubGps: boolean;
  lastCamTs: number;
  lastAudTs: number;
  lastGpsTs: number;
  subCam: boolean;
  subAud: boolean;
  subGps: boolean;
  frameDataUrl: string;
  voiceLevel: number;
  loc: LivePeerLoc | null;
}

export interface TalkRoom {
  id: string;
  name: string;
  isSelf?: boolean;
  secretB64: string;
  mailboxId: string;
  safetyCode: string;
  sendSeq: number;
  lastHash: string;
  updatedAt: number;
  unread: number;
  ttlMs?: number;
  biometricLock?: boolean;
  fontScale?: FontScaleLevel;
  fontFamily?: CognitiveFontId;
  peerLang?: string;
  readIntervalsMs?: number[];
  topBg?: RoomBgConfig | null;
  bottomBg?: RoomBgConfig | null;
  ratchetSend?: SenderRatchetState;
  ratchetRecv?: Record<string, SenderRatchetState>;
  messages: TalkMessage[];
}

interface MirrorSnapshot {
  activeRoomId: string;
  rooms: Array<{
    id: string;
    name: string;
    isSelf?: boolean;
    updatedAt: number;
    unread: number;
    ttlMs?: number;
    fontScale?: FontScaleLevel;
    fontFamily?: CognitiveFontId;
    peerLang?: string;
    readIntervalsMs?: number[];
    topBg?: RoomBgConfig | null;
    bottomBg?: RoomBgConfig | null;
    messages: TalkMessage[];
  }>;
}

interface NativeBridge {
  getRelayUrl?: () => string;
  getHardwareStatus?: () => string;
  startHardwareNfcAuto?: (token: string) => void;
  startHardwareNfcHost?: (token: string) => void;
  startNfcApkBeam?: (token: string) => string;
  setNfcPubCommit?: (hex8: string) => void;
  stopHardwareNfc?: () => void;
  saveFileBase64?: (filename: string, mime: string, b64: string) => boolean;
  shareFileBase64?: (filename: string, mime: string, b64: string) => boolean;
  installApkBase64?: (filename: string, b64: string) => boolean;
  installDownloadedUpdate?: () => boolean;
  getAppVersionCode?: () => number;
  getPendingUpdateVersion?: () => string;
  reloadApp?: () => void;
  vibrateTap?: () => void;
  vibrateMessage?: () => void;
  notifyIncomingMessage?: (roomId: string, title: string, body: string) => void;
  clearRoomNotification?: (roomId: string) => void;
  syncMailboxWatch?: (relayUrl: string, idsCsv: string, seenCsv: string, roomMetaJson: string) => void;
  syncMailboxCursors?: (sinceCsv: string) => void;
  getBleStatus?: () => string;
  requestBlePermission?: () => void;
  sendBleBlob?: (mailboxId: string, blob: string) => boolean;
  sendBleBlobWithAck?: (mailboxId: string, blob: string, txId: string) => boolean;
  getNearbyBleRooms?: () => string;
  getLanStatus?: () => string;
  getNearbyLanRooms?: () => string;
  sendLanBlob?: (mailboxId: string, blob: string) => boolean;
  sendLanBlobWithAck?: (mailboxId: string, blob: string, txId: string) => boolean;
  getHardwareVaultSecret?: () => string;
  getPrivacyScreen?: () => boolean;
  setPrivacyScreen?: (enabled: boolean) => void;
  canUseBiometric?: () => boolean;
  openSecuritySettings?: () => void;
  requestBiometricUnlock?: () => void;
  setVoiceAudioMode?: (mode: string) => void;
  playRawVoiceMuLaw?: (b64u: string, sampleRate: number) => boolean;
  playPeerRawVoiceMuLaw?: (senderId: string, b64u: string, sampleRate: number) => boolean;
  openFastPhotoPicker?: (roomId: string) => boolean;
  speakText?: (text: string, bcp47: string) => boolean;
}

const VAULT_KEY_STORAGE = 'gt_device_vault_key_v1';
const VAULT_BLOB_STORAGE = 'gt_device_vault_blob_v2';
const BG_PHOTO_IDB_KEY = 'gt_bg_photo_v2';
const VAULT_IDB_KEY = 'gt_vault_blob_v2';
const MAX_SEND_FILE_BYTES = 8 * 1024 * 1024;
const MY_ALIAS_STORAGE = 'gt_my_alias_v1';

function openVaultDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    try {
      const req = indexedDB.open('groundtalk_vault_db', 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('kv')) req.result.createObjectStore('kv');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet(key: string): Promise<string | null> {
  const db = await openVaultDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('kv', 'readonly');
      const r = tx.objectStore('kv').get(key);
      r.onsuccess = () => resolve(typeof r.result === 'string' ? r.result : null);
      r.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet(key: string, val: string): Promise<void> {
  const db = await openVaultDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(val, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbDel(key: string): Promise<void> {
  const db = await openVaultDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function compressImageToDataUrl(file: File, maxDim = 1600, quality = 0.84): Promise<{ dataUrl: string; dataB64: string; mime: string; size: number }> {
  const drawAndEncode = (src: CanvasImageSource, srcW: number, srcH: number) => {
    const scale = Math.min(1, maxDim / Math.max(srcW || 1, srcH || 1));
    const w = Math.max(1, Math.round(srcW * scale));
    const h = Math.max(1, Math.round(srcH * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('canvas_err');
    ctx.drawImage(src, 0, 0, w, h);
    // Single-pass WebP encode (50% faster than double WebP+JPEG encode; strips all EXIF/GPS metadata!)
    const webpUrl = c.toDataURL('image/webp', quality);
    const useWebp = webpUrl.startsWith('data:image/webp');
    const dataUrl = useWebp ? webpUrl : c.toDataURL('image/jpeg', quality);
    const mime = useWebp ? 'image/webp' : 'image/jpeg';
    const dataB64 = dataUrl.split(',')[1] || '';
    const size = Math.round((dataB64.length * 3) / 4);
    return { dataUrl, dataB64, mime, size };
  };

  // Fast path: hardware off-main-thread decode (ZERO 12MB FileReader Base64 copy!)
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file);
      try {
        return drawAndEncode(bmp, bmp.width, bmp.height);
      } finally {
        bmp.close();
      }
    } catch {}
  }

  return new Promise((resolve, reject) => {
    const objUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      reject(new Error('이미지 변환 실패'));
    };
    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      try {
        resolve(drawAndEncode(img, img.width, img.height));
      } catch (e) {
        reject(e);
      }
    };
    img.src = objUrl;
  });
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('파일을 읽을 수 없습니다'));
    reader.onload = () => {
      const raw = String(reader.result || '');
      resolve(raw.includes(',') ? raw.split(',')[1] : raw);
    };
    reader.readAsDataURL(file);
  });
}
const MY_ALIAS_SET_STORAGE = 'gt_my_alias_set_v1';
const MY_DEVICE_ID_STORAGE = 'gt_my_device_id_v1';
const SEEN_BLOBS_STORAGE = 'gt_seen_blobs_v2';
const FONT_SCALE_STORAGE = 'gt_font_scale_v1';
const FONT_FAMILY_STORAGE = 'gt_font_family_v1';
const BIO_LOCK_STORAGE = 'gt_bio_lock_v1';
const BIO_GRACE_MS = 3 * 60 * 1000;
const DEFAULT_PUBLIC_RELAY = 'https://dec-hometown-kingdom-ali.trycloudflare.com';
const RELAY_DISCOVERY_URL = 'https://hoyongna.github.io/talk/relay.json';

export function formatTtlLabel(ttlMs?: number): string {
  if (!ttlMs || ttlMs <= 0) return '끄기';
  if (ttlMs <= 60_000) return '1분';
  if (ttlMs <= 3_600_000) return '1시간';
  return '24시간';
}

export function buildTypographyCssVars(scale: FontScaleLevel, familyId: CognitiveFontId): string {
  const sizeMap: Record<FontScaleLevel, { msg: string; ui: string }> = {
    normal: { msg: '16px', ui: '14.5px' },
    large: { msg: '19px', ui: '16px' },
    xlarge: { msg: '22.5px', ui: '18px' },
  };
  const sz = sizeMap[scale] || sizeMap.large;
  const font = COGNITIVE_FONTS.find((f) => f.id === familyId) || COGNITIVE_FONTS[0];
  return `--gt-msg-size: ${sz.msg}; --gt-ui-size: ${sz.ui}; --gt-font-family: ${font.family}; --gt-letter-spacing: ${font.letterSpacing}; --gt-word-spacing: ${font.wordSpacing}; --gt-line-height: ${font.lineHeight};`;
}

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
  activeRoomId = $state<string>('');
  modal = $state<'none' | 'pc_mirror'>('none');
  inviteTargetRoomId = $state<string | null>(null);
  relayBase = $state<string>(this.detectInitialRelayBase());
  relayOnline = $state<boolean>(false);

  toastMsg = $state<string>('');
  roomOpenedSeq = $state<number>(0);
  bgPhoto = $state<BgPhotoState | null>(null);
  stagedAttachments = $state<StagedAttachment[]>([]);
  fileSending = $state<boolean>(false);
  imeOpen = $state<boolean>(false);
  lightboxPhoto = $state<{ file: TalkFilePayload; dataUrl: string } | null>(null);
  otaReadyVersion = $state<string>('');
  apkUpdateVersion = $state<string>('');
  apkUpdateUrl = $state<string>('');
  chatBackHandler: (() => boolean) | null = null;

  // Stage 1 & 2 Privacy Shields (FLAG_SECURE, Per-Room Biometric Lock [Default OFF], PC Away Lock, Hardware Vault)
  appVersion = '4.3.1';
  nfcBeamActive = $state<boolean>(false);
  nfcBeamMode = $state<'lan' | 'web' | ''>('');
  myLang = $state<string>('ko');
  roomSortMode = $state<'importance' | 'recent'>(this.loadRoomSortMode());
  privacyScreen = $state<boolean>(true);
  canUseBiometric = $state<boolean>(false);
  hasNativeBiometricBridge = $state<boolean>(false);
  appLocked = $state<boolean>(false);
  privacyVeil = $state<boolean>(false);
  hardwareVaultBacked = $state<boolean>(false);
  pcAwayLocked = $state<boolean>(false);
  pcAutoLockSec = $state<number>(60);

  // Unpaired Direct Bluetooth (BLE GATT Mesh) + Same-Router High-Speed LAN Wi-Fi Direct
  bleNearbyRoomIds = $state<string[]>([]);
  bleStatus = $state<{ supported: boolean; enabled: boolean; permitted: boolean; active: boolean }>({
    supported: false,
    enabled: false,
    permitted: false,
    active: false,
  });
  lanNearbyRoomIds = $state<string[]>([]);
  lanStatus = $state<{ active: boolean; port: number; nearbyCount: number }>({
    active: false,
    port: 0,
    nearbyCount: 0,
  });

  // Multi-Party Direct P2P Conference & Per-Person Signal-Enable Matrix (Strictly Volatile RAM, 0B Disk)
  liveRoomId = $state<string>('');
  liveCamSending = $state<boolean>(false);
  liveCamFacing = $state<'environment' | 'user'>('user');
  liveGpsSending = $state<boolean>(false);
  liveAudioSending = $state<boolean>(false);
  liveAudioMode = $state<'earpiece' | 'speaker'>('speaker');
  liveAudioMuted = $state<boolean>(false);
  liveAudioStartedAt = $state<number>(0);
  liveSelfMicLevel = $state<number>(0);
  liveSelfFrame = $state<string>('');
  liveSelfLoc = $state<LivePeerLoc | null>(null);
  livePeers = $state<Record<string, LivePeerState>>({});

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
  pcActiveRoomId = $state<string>('');

  private deviceVaultKey: CryptoKey | null = null;
  private mailboxWaitAbort: AbortController | null = null;
  private mailboxWaitGen = 0;
  private seenBlobIds: string[] = this.loadSeenBlobs();
  private mailboxCursor = new Map<string, number>();
  private serverBootEpoch = 0;
  private roomSendQueues = new Map<string, Promise<unknown>>();
  private roomRecvQueues = new Map<string, Promise<unknown>>();
  private pendingRetries = new Map<string, { roomId: string; msgId: string; blob: string }>();
  private seenFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private clientTranslateCache = new Map<string, string>();
  private ackedDeliveredIds = new Set<string>();
  private ackedReadIds = new Set<string>();
  private processedBlobSigs: string[] = [];
  private processedBlobSigSet = new Set<string>();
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
  private pcAwayTimer: ReturnType<typeof setTimeout> | null = null;
  private ttlSweepTimer: ReturnType<typeof setInterval> | null = null;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private liveCamStream: MediaStream | null = null;
  private liveCamVideoEl: HTMLVideoElement | null = null;
  private liveCamCanvas: HTMLCanvasElement | null = null;
  private liveCamTimer: ReturnType<typeof setTimeout> | null = null;
  private liveGpsWatchId: number | null = null;
  private lastGpsSentAt = 0;
  private liveAudStream: MediaStream | null = null;
  private liveAudCapCtx: AudioContext | null = null;
  private liveAudCapSrc: MediaStreamAudioSourceNode | null = null;
  private liveAudCapProc: ScriptProcessorNode | null = null;
  private liveAudPlayCtx: AudioContext | null = null;
  private liveAudPlayCursors = new Map<string, number>();
  private liveAudVoiceTailUntil = 0;
  private myLiveSession: { roomId: string; lsid: string; keyB64: string; seq: number; createdAt: number; announcePromise?: Promise<void> } | null = null;
  private peerLiveSessions = new Map<string, { roomId: string; lsid: string; keyB64: string; senderId: string; replayWin: LiveReplayWindow; lastUsedAt: number }>();
  private roomRelayRxAt = new Map<string, number>();
  private lastBackgroundAt = 0;
  private pendingBioAction: 'none' | 'enable_room' | 'disable_room' | 'enter_room' | 'confirm_pc_link' = 'none';
  private pendingBioRoomId: string | null = null;
  private pendingEnterRoomId: string | null = null;
  private pendingEnterCallback: (() => void) | null = null;
  private suppressNextResumeLock = false;
  private appInBackground = false;
  private vaultReady = false;
  private pendingNotificationRoomId: string | null = null;
  private ephemeralSeenIds: string[] = [];
  private pendingLocalAcks = new Map<string, (ok: boolean) => void>();
  private lastLiveKeyReqAt = new Map<string, number>();
  isChatViewOpen = $state<boolean>(false);
  pendingPcLinkCode = $state<string | null>(null);

  activeRoom = $derived(
    this.isPcMirrorMode
      ? (this.pcRooms.find((r) => r.id === this.pcActiveRoomId) || this.pcRooms[0] || null)
      : (this.rooms.find((r) => r.id === this.activeRoomId) || null)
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

  private loadRoomSortMode(): 'importance' | 'recent' {
    try {
      const v = localStorage.getItem('gt_room_sort_v1');
      if (v === 'recent' || v === 'importance') return v;
    } catch {}
    return 'importance';
  }

  setRoomSortMode(mode: 'importance' | 'recent') {
    this.roomSortMode = mode;
    try { localStorage.setItem('gt_room_sort_v1', mode); } catch {}
    this.resortRooms();
  }

  private recordRoomReadInterval(room: TalkRoom, intervalMs: number) {
    if (room.isSelf || !Number.isFinite(intervalMs) || intervalMs < 0) return;
    const clamped = Math.min(72 * 3_600_000, Math.max(500, Math.round(intervalMs)));
    const arr = Array.isArray(room.readIntervalsMs) ? [...room.readIntervalsMs, clamped] : [clamped];
    if (arr.length > 16) arr.splice(0, arr.length - 16);
    room.readIntervalsMs = arr;
  }

  sortRoomList<T extends { isSelf?: boolean; updatedAt: number; unread: number; readIntervalsMs?: number[]; messages: Array<{ ts: number; sender: 'me' | 'peer' }> }>(list: T[]): T[] {
    const nowTs = Date.now();
    return [...list].sort((a, b) => {
      if (a.isSelf && !b.isSelf) return -1;
      if (!a.isSelf && b.isSelf) return 1;
      if (this.roomSortMode === 'recent') return (b.updatedAt || 0) - (a.updatedAt || 0);
      return computeRoomImportanceScore(b, nowTs) - computeRoomImportanceScore(a, nowTs);
    });
  }

  private resortRooms() {
    this.rooms = this.sortRoomList(this.rooms);
  }

  private loadSeenBlobs(): string[] {
    if (this.isPcMirrorMode) return [];
    try {
      const raw = JSON.parse(localStorage.getItem(SEEN_BLOBS_STORAGE) || '[]');
      return Array.isArray(raw) ? raw.slice(-128) : [];
    } catch {
      return [];
    }
  }

  private rememberSeenBlob(id: string, isEphemeral = false) {
    if (!id) return;
    if (isEphemeral) {
      // Keep ephemeral live-frame IDs strictly isolated so 20fps calls NEVER evict chat seenBlobIds!
      if (!this.ephemeralSeenIds.includes(id)) {
        this.ephemeralSeenIds.push(id);
        if (this.ephemeralSeenIds.length > 128) this.ephemeralSeenIds.shift();
      }
      return;
    }
    if (this.seenBlobIds.includes(id)) return;
    this.seenBlobIds.push(id);
    if (this.seenBlobIds.length > 128) this.seenBlobIds.shift();
    if (!this.isPcMirrorMode) {
      // Coalesce localStorage + native watcher sync behind 1.5s timer (eliminates 36-user burst disk/JNI storms!)
      if (!this.seenFlushTimer) {
        this.seenFlushTimer = setTimeout(() => {
          this.seenFlushTimer = null;
          try { localStorage.setItem(SEEN_BLOBS_STORAGE, JSON.stringify(this.seenBlobIds)); } catch {}
          this.syncNativeMailboxWatch();
        }, 1500);
      }
    }
  }

  private flushSeenBlobsNow() {
    if (this.seenFlushTimer) {
      clearTimeout(this.seenFlushTimer);
      this.seenFlushTimer = null;
    }
    if (!this.isPcMirrorMode) {
      try { localStorage.setItem(SEEN_BLOBS_STORAGE, JSON.stringify(this.seenBlobIds)); } catch {}
    }
  }

  private syncNativeMailboxWatch() {
    if (this.isPcMirrorMode) return;
    const native = this.getNative();
    if (!native?.syncMailboxWatch) return;
    try {
      const ids = Array.from(new Set(this.rooms.map((r) => r.mailboxId).filter(Boolean)));
      const meta: Record<string, { id: string; name: string }> = {};
      const sinceParts: string[] = [];
      for (const r of this.rooms) {
        if (r.mailboxId) {
          meta[r.mailboxId] = { id: r.id, name: r.name || 'GroundTalk' };
          const cur = this.mailboxCursor.get(r.mailboxId);
          if (cur !== undefined && cur > 0) sinceParts.push(`${r.mailboxId}:${cur}`);
        }
      }
      const base = this.relayBase || DEFAULT_PUBLIC_RELAY;
      native.syncMailboxWatch(
        base,
        ids.join(','),
        this.seenBlobIds.slice(-96).join(','),
        JSON.stringify(meta)
      );
      native.syncMailboxCursors?.(sinceParts.join(','));
    } catch {}
  }

  isRoomBleNearby(roomId?: string): boolean {
    if (!roomId || this.isPcMirrorMode) return false;
    return this.bleNearbyRoomIds.includes(roomId);
  }

  isRoomLanNearby(roomId?: string): boolean {
    if (!roomId || this.isPcMirrorMode) return false;
    return this.lanNearbyRoomIds.includes(roomId);
  }

  isRoomDirectNearby(roomId?: string): boolean {
    return this.isRoomLanNearby(roomId) || this.isRoomBleNearby(roomId);
  }

  getRoomDirectMode(roomId?: string): 'none' | 'ble' | 'lan' | 'both' {
    const lan = this.isRoomLanNearby(roomId);
    const ble = this.isRoomBleNearby(roomId);
    if (lan && ble) return 'both';
    if (lan) return 'lan';
    if (ble) return 'ble';
    return 'none';
  }

  requestBlePermission() {
    this.markExternalPicker();
    this.getNative()?.requestBlePermission?.();
  }

  private parseBleStatus(raw?: string) {
    if (!raw) return;
    try {
      const s = JSON.parse(raw) as Partial<typeof this.bleStatus>;
      this.bleStatus = {
        supported: Boolean(s.supported),
        enabled: Boolean(s.enabled),
        permitted: Boolean(s.permitted),
        active: Boolean(s.active),
      };
    } catch {}
  }

  private parseBleNearby(raw?: string) {
    if (!raw) return;
    try {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        this.bleNearbyRoomIds = arr.filter((x): x is string => typeof x === 'string' && x.length > 0);
      }
    } catch {}
  }

  private parseLanStatus(raw?: string) {
    if (!raw) return;
    try {
      const s = JSON.parse(raw) as Partial<typeof this.lanStatus>;
      this.lanStatus = {
        active: Boolean(s.active),
        port: Number(s.port || 0),
        nearbyCount: Number(s.nearbyCount || 0),
      };
    } catch {}
  }

  private parseLanNearby(raw?: string) {
    if (!raw) return;
    try {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        this.lanNearbyRoomIds = arr.filter((x): x is string => typeof x === 'string' && x.length > 0);
      }
    } catch {}
  }

  private enqueueRoomSend<T>(roomId: string, task: () => Promise<T>): Promise<T> {
    const prev = this.roomSendQueues.get(roomId) || Promise.resolve();
    const run = prev.catch(() => {}).then(task);
    this.roomSendQueues.set(roomId, run.catch(() => {}));
    return run;
  }

  private enqueueRoomRecv(roomId: string, task: () => Promise<void>): Promise<void> {
    const prev = this.roomRecvQueues.get(roomId) || Promise.resolve();
    const run = prev.catch(() => {}).then(task);
    this.roomRecvQueues.set(roomId, run.catch(() => {}));
    return run;
  }

  private setMessageSendState(roomId: string, msgId: string, sendState: 'sending' | 'relay_ok' | 'local_ok' | 'failed') {
    const rm = this.rooms.find((r) => r.id === roomId);
    if (!rm) return;
    let changed = false;
    rm.messages = rm.messages.map((m) => {
      if (m.id !== msgId || m.sendState === sendState) return m;
      changed = true;
      return { ...m, sendState };
    });
    if (changed) {
      this.rooms = [...this.rooms];
      this.schedulePersistVault();
      if (this.mirrorLinked) this.pushSnapshotToPc().catch(() => {});
    }
  }

  async retryFailedMessage(roomId: string, msgId: string) {
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room || room.isSelf) return;
    const key = `${roomId}:${msgId}`;
    const pending = this.pendingRetries.get(key);
    this.setMessageSendState(roomId, msgId, 'sending');
    if (pending) {
      const res = await this.deliverSealedBlob(room, pending.blob);
      if (res.relayOk) {
        this.pendingRetries.delete(key);
        this.setMessageSendState(roomId, msgId, 'relay_ok');
        this.showToast('재전송 완료', 1800);
      } else if (res.lanSent || res.bleSent) {
        this.pendingRetries.delete(key);
        this.setMessageSendState(roomId, msgId, 'local_ok');
        this.showToast('근거리 직결 재전송 완료', 1800);
      } else {
        this.setMessageSendState(roomId, msgId, 'failed');
        this.showToast('재전송 실패 · 인터넷 연결을 확인해 주세요', 2600);
      }
      return;
    }
    // Fallback if app restarted and raw blob is no longer in RAM: re-seal text OR file cleanly & preserve msg ID!
    const msg = room.messages.find((m) => m.id === msgId && m.sender === 'me');
    if (!msg) return;
    const kind = msg.file ? 'file' : (msg.stickerId ? 'sticker' : 'msg');
    const sealed = await this.enqueueRoomSend(room.id, async () => {
      const nextSeq = (room.sendSeq || 0) + 1;
      const payload = await buildHashChainedPayload(nextSeq, room.lastHash, msg.text, kind, {
        senderId: this.myDeviceId,
        senderName: this.myAlias || '나',
        trText: msg.trText,
        trLang: msg.trLang,
        stickerId: msg.stickerId,
        file: msg.file,
      });
      room.sendSeq = nextSeq;
      room.lastHash = payload.msgHash;
      room.messages = room.messages.map((m) =>
        m.id === msgId ? { ...m, id: payload.id, seq: nextSeq, msgHash: payload.msgHash, ts: payload.ts } : m
      );
      this.rooms = [...this.rooms];
      const s = await sealRatchetEnvelope(room.secretB64, room.mailboxId, this.myDeviceId, room.ratchetSend, payload);
      room.ratchetSend = s.nextState;
      return { payload, blob: s.blob };
    });
    const newId = sealed.payload.id;
    const newKey = `${roomId}:${newId}`;
    this.schedulePersistVault();
    const res = await this.deliverSealedBlob(room, sealed.blob);
    if (res.relayOk) {
      this.setMessageSendState(roomId, newId, 'relay_ok');
      this.showToast('재전송 완료', 1800);
    } else if (res.lanSent || res.bleSent) {
      this.setMessageSendState(roomId, newId, 'local_ok');
    } else {
      this.pendingRetries.set(newKey, { roomId, msgId: newId, blob: sealed.blob });
      this.setMessageSendState(roomId, newId, 'failed');
      this.showToast('재전송 실패 · 인터넷 연결을 확인해 주세요', 2600);
    }
  }

  private async flushPendingRetries() {
    if (this.pendingRetries.size === 0) return;
    const entries = Array.from(this.pendingRetries.entries());
    for (const [key, item] of entries) {
      const room = this.rooms.find((r) => r.id === item.roomId);
      if (!room) {
        this.pendingRetries.delete(key);
        continue;
      }
      this.setMessageSendState(item.roomId, item.msgId, 'sending');
      const res = await this.deliverSealedBlob(room, item.blob);
      if (res.relayOk) {
        this.pendingRetries.delete(key);
        this.setMessageSendState(item.roomId, item.msgId, 'relay_ok');
      } else if (res.lanSent || res.bleSent) {
        this.pendingRetries.delete(key);
        this.setMessageSendState(item.roomId, item.msgId, 'local_ok');
      } else {
        this.setMessageSendState(item.roomId, item.msgId, 'failed');
      }
    }
  }

  private waitForLocalTxAck(txId: string, timeoutMs = 2800): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingLocalAcks.delete(txId);
        resolve(false);
      }, timeoutMs);
      this.pendingLocalAcks.set(txId, (ok: boolean) => {
        clearTimeout(timer);
        this.pendingLocalAcks.delete(txId);
        resolve(ok);
      });
    });
  }

  private async deliverSealedBlob(
    room: TalkRoom,
    blob: string,
    opts?: { silent?: boolean }
  ): Promise<{ lanSent: boolean; bleSent: boolean; relayOk: boolean }> {
    let lanSent = false;
    let bleSent = false;
    let lanAckPromise: Promise<boolean> | null = null;
    let bleAckPromise: Promise<boolean> | null = null;
    const isSilent = Boolean(opts?.silent);
    const native = this.getNative();
    // Silent room-state updates (theme/ttl) prefer silent relay when online so background watchers never trigger "새 메시지" alerts;
    // still fall back to LAN/BLE when fully offline!
    if (!isSilent || !this.relayOnline) {
      // Happy-Eyeballs Multi-Path Racing: fire Real-ACK LAN TCP + Multi-Peer BLE + Blind Relay simultaneously!
      if (!this.isPcMirrorMode && this.isRoomLanNearby(room.id)) {
        try {
          if (native?.sendLanBlobWithAck) {
            const txId = `lan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            const ackP = this.waitForLocalTxAck(txId, 2800);
            if (native.sendLanBlobWithAck(room.mailboxId, blob, txId)) {
              lanAckPromise = ackP;
            } else {
              this.pendingLocalAcks.delete(txId);
            }
          } else {
            lanSent = Boolean(native?.sendLanBlob?.(room.mailboxId, blob));
          }
        } catch {}
      }
      if (!this.isPcMirrorMode && blob.length <= 245_000 && this.isRoomBleNearby(room.id)) {
        try {
          if (native?.sendBleBlobWithAck) {
            const txId = `ble_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            const ackP = this.waitForLocalTxAck(txId, 3500);
            if (native.sendBleBlobWithAck(room.mailboxId, blob, txId)) {
              bleAckPromise = ackP;
            } else {
              this.pendingLocalAcks.delete(txId);
            }
          } else {
            bleSent = Boolean(native?.sendBleBlob?.(room.mailboxId, blob));
          }
        } catch {}
      }
    }
    let relayOk = false;
    const postToRelay = async (): Promise<boolean> => {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 8000);
      try {
        const r = await fetch(this.apiUrl('/api/mailbox/drop'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mailboxId: room.mailboxId, blob, ...(isSilent ? { silent: true } : {}) }),
          signal: ac.signal,
        });
        if (r.ok) {
          this.relayOnline = true;
          try {
            const d = await r.json() as { id?: string; epoch?: number };
            if (d?.id) this.rememberSeenBlob(d.id);
            if (typeof d?.epoch === 'number' && d.epoch > 0) {
              if (this.serverBootEpoch && this.serverBootEpoch !== d.epoch) this.mailboxCursor.clear();
              this.serverBootEpoch = d.epoch;
            }
          } catch {}
          return true;
        }
      } catch {}
      finally {
        clearTimeout(timer);
      }
      return false;
    };
    // Only send to blind relay when within server RAM limit (12MB); huge LAN-direct files stay 100% phone-to-phone!
    if (blob.length <= 12 * 1024 * 1024) {
      relayOk = await postToRelay();
      if (!relayOk) {
        // Self-heal stale tunnel/Wi-Fi↔5G transition: rediscover relay once & retry immediately!
        await this.discoverLiveRelay();
        if (this.relayOnline) {
          relayOk = await postToRelay();
        }
        if (!relayOk) this.relayOnline = false;
      }
    }
    // Only verify real LAN/BLE ACKs when relay did not succeed (0ms overhead when relay already succeeded!)
    if (!relayOk) {
      if (lanAckPromise) lanSent = await lanAckPromise;
      if (!lanSent && bleAckPromise) bleSent = await bleAckPromise;
    }
    return { lanSent, bleSent, relayOk };
  }

  isLiveLocalOnly(roomId: string): boolean {
    if (this.isPcMirrorMode || !roomId) return false;
    if (!this.isRoomLanNearby(roomId)) return false;
    const lastRelay = this.roomRelayRxAt.get(roomId) || 0;
    return Date.now() - lastRelay >= 180_000;
  }

  private async announceLiveKeyControl(room: TalkRoom, lsid: string, keyB64: string | undefined, revoke: boolean) {
    if (!room.secretB64 || !room.mailboxId || room.isSelf) return;
    const blob = await this.enqueueRoomSend(room.id, async () => {
      const nextSeq = (room.sendSeq || 0) + 1;
      room.sendSeq = nextSeq;
      const payload = await buildHashChainedPayload(nextSeq, room.lastHash, revoke ? 'lkey:0' : 'lkey:1', 'live_key', {
        senderId: this.myDeviceId,
        senderName: this.myAlias || '나',
        liveSid: lsid,
        ...(keyB64 ? { liveKeyB64: keyB64 } : {}),
        ...(revoke ? { liveRevoke: true } : {}),
      });
      const sealed = await sealRatchetEnvelope(room.secretB64, room.mailboxId, this.myDeviceId, room.ratchetSend, payload);
      room.ratchetSend = sealed.nextState;
      room.lastHash = payload.msgHash;
      return sealed.blob;
    });
    // Prefer local LAN direct if all peers are local; otherwise silent relay + LAN so remote peers get the PFS key!
    const native = this.getNative();
    let lanSent = false;
    if (!this.isPcMirrorMode && this.isRoomLanNearby(room.id)) {
      try { lanSent = Boolean(native?.sendLanBlob?.(room.mailboxId, blob)); } catch {}
    }
    if (!lanSent || !this.isLiveLocalOnly(room.id)) {
      await this.deliverSealedBlob(room, blob, { silent: true });
    }
  }

  private async sealRoomLiveFrame(room: TalkRoom, payload: LiveTelemetryPayload): Promise<string> {
    const now = Date.now();
    // Auto-rotate ephemeral PFS session key on new room or every 5 minutes (300s)
    if (!this.myLiveSession || this.myLiveSession.roomId !== room.id || now - this.myLiveSession.createdAt > 300_000) {
      const prev = this.myLiveSession;
      const fresh = generateLiveSessionKey();
      const nextSess: { roomId: string; lsid: string; keyB64: string; seq: number; createdAt: number; announcePromise?: Promise<void> } = {
        roomId: room.id,
        lsid: fresh.lsid,
        keyB64: fresh.keyB64,
        seq: 0,
        createdAt: now,
      };
      this.myLiveSession = nextSess;
      nextSess.announcePromise = this.announceLiveKeyControl(room, fresh.lsid, fresh.keyB64, false).catch(() => {});
      if (prev) {
        purgeLiveKeyCache(prev.lsid);
        const prevRoom = this.rooms.find((r) => r.id === prev.roomId);
        if (prevRoom) this.announceLiveKeyControl(prevRoom, prev.lsid, undefined, true).catch(() => {});
      }
    }
    const sess = this.myLiveSession;
    if (sess.announcePromise) {
      await sess.announcePromise;
      sess.announcePromise = undefined;
    }
    sess.seq += 1;
    return sealLiveFrameV2(sess.keyB64, sess.lsid, room.mailboxId, sess.seq, payload);
  }

  private revokeMyLiveSession() {
    const prev = this.myLiveSession;
    this.myLiveSession = null;
    if (!prev) return;
    purgeLiveKeyCache(prev.lsid);
    const room = this.rooms.find((r) => r.id === prev.roomId);
    if (room) {
      this.announceLiveKeyControl(room, prev.lsid, undefined, true).catch(() => {});
    }
  }

  private deliverLiveBlob(room: TalkRoom, blob: string) {
    if (this.isPcMirrorMode || room.isSelf || !room.mailboxId) return;
    const native = this.getNative();
    const lanNearby = this.isRoomLanNearby(room.id);
    const bleNearby = this.isRoomBleNearby(room.id);
    let lanSent = false;
    if (lanNearby) {
      try { lanSent = Boolean(native?.sendLanBlob?.(room.mailboxId, blob)); } catch {}
    }
    if (!lanSent && bleNearby && blob.length <= 28_000) {
      try { native?.sendBleBlob?.(room.mailboxId, blob); } catch {}
    }
    // Strict Local-First Security: when same-Wi-Fi LAN direct is active and no remote relay-only peer is present,
    // send ZERO bytes to external Cloudflare/blind-relay servers!
    const needRelay = !lanSent || !this.isLiveLocalOnly(room.id);
    if (needRelay && blob.length <= 120_000) {
      fetch(this.apiUrl('/api/mailbox/drop'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailboxId: room.mailboxId, blob, ephemeral: true }),
      }).then((r) => (r.ok ? r.json() : null)).then((d: { id?: string; seq?: number } | null) => {
        if (d?.id) this.rememberSeenBlob(d.id, true);
      }).catch(() => {});
    }
  }

  private async sendLiveStopSignal(roomId: string, media: 'cam' | 'gps' | 'aud' | 'all') {
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room || room.isSelf || !room.secretB64 || !room.mailboxId) return;
    try {
      const blob = await this.sealRoomLiveFrame(room, {
        kind: 'live_stop',
        senderId: this.myDeviceId,
        senderName: this.myAlias || '나',
        ts: Date.now(),
        media,
      });
      this.deliverLiveBlob(room, blob);
    } catch {}
  }

  private ensureAudioPlayCtx(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!this.liveAudPlayCtx || this.liveAudPlayCtx.state === 'closed') {
      this.liveAudPlayCtx = new Ctx();
      this.liveAudPlayCursors.clear();
    }
    if (this.liveAudPlayCtx.state === 'suspended') {
      this.liveAudPlayCtx.resume().catch(() => {});
    }
    return this.liveAudPlayCtx;
  }

  private hasAnyEnabledAudioInAnyRoom(): boolean {
    if (this.liveAudioSending) return true;
    for (const p of Object.values(this.livePeers)) {
      if (p.subAud && p.pubAud) return true;
    }
    return false;
  }

  getRoomLivePeers(roomId: string): LivePeerState[] {
    return Object.values(this.livePeers)
      .filter((p) => p.roomId === roomId && (p.pubCam || p.pubAud || p.pubGps || p.subCam || p.subAud || p.subGps))
      .sort((a, b) => a.senderName.localeCompare(b.senderName));
  }

  getRoomEnabledCamPeers(roomId: string): LivePeerState[] {
    return Object.values(this.livePeers)
      .filter((p) => p.roomId === roomId && p.subCam && Boolean(p.frameDataUrl))
      .slice(0, 4);
  }

  getRoomEnabledGpsPeers(roomId: string): LivePeerState[] {
    return Object.values(this.livePeers)
      .filter((p) => p.roomId === roomId && p.subGps && Boolean(p.loc));
  }

  getRoomEnabledAudPeers(roomId: string): LivePeerState[] {
    return Object.values(this.livePeers)
      .filter((p) => p.roomId === roomId && p.subAud && p.pubAud);
  }

  togglePeerSignal(roomId: string, senderId: string, kind: 'cam' | 'aud' | 'gps') {
    const key = `${roomId}:${senderId}`;
    const peer = this.livePeers[key];
    if (!peer) return;
    const next: LivePeerState = { ...peer };
    if (kind === 'cam') next.subCam = !next.subCam;
    else if (kind === 'gps') next.subGps = !next.subGps;
    else if (kind === 'aud') {
      next.subAud = !next.subAud;
      if (next.subAud) {
        this.ensureAudioPlayCtx();
        if (!this.liveAudioStartedAt) this.liveAudioStartedAt = Date.now();
        this.getNative()?.setVoiceAudioMode?.(this.liveAudioMode || 'speaker');
      }
    }
    this.livePeers = { ...this.livePeers, [key]: next };
    if (kind === 'aud' && !next.subAud && !this.hasAnyEnabledAudioInAnyRoom()) {
      this.liveAudioStartedAt = 0;
      this.getNative()?.setVoiceAudioMode?.('off');
    }
  }

  setAllPeersSignal(roomId: string, enabled: boolean) {
    let changed = false;
    const copy = { ...this.livePeers };
    for (const [k, p] of Object.entries(copy)) {
      if (p.roomId !== roomId) continue;
      if (enabled) {
        copy[k] = {
          ...p,
          subCam: p.pubCam ? true : p.subCam,
          subAud: p.pubAud ? true : p.subAud,
          subGps: p.pubGps ? true : p.subGps,
        };
      } else {
        copy[k] = { ...p, subCam: false, subAud: false, subGps: false };
      }
      changed = true;
    }
    if (!changed) return;
    this.livePeers = copy;
    if (enabled && this.hasAnyEnabledAudioInAnyRoom()) {
      this.ensureAudioPlayCtx();
      if (!this.liveAudioStartedAt) this.liveAudioStartedAt = Date.now();
      this.getNative()?.setVoiceAudioMode?.(this.liveAudioMode || 'speaker');
    } else if (!enabled && !this.hasAnyEnabledAudioInAnyRoom()) {
      this.liveAudioStartedAt = 0;
      this.getNative()?.setVoiceAudioMode?.('off');
    }
  }

  setLiveAudioMode(mode: 'earpiece' | 'speaker') {
    this.liveAudioMode = mode;
    if (this.hasAnyEnabledAudioInAnyRoom()) {
      this.getNative()?.setVoiceAudioMode?.(mode);
    }
    this.showToast(mode === 'earpiece' ? '수화기(전화) 모드 · 귀에 대면 화면이 꺼집니다' : '스피커 모드');
  }

  private playPeerRawAudio(senderId: string, audB64: string, sampleRate: number) {
    if (this.liveAudioMuted || !audB64) return;
    const sr = Math.max(8000, Math.min(24000, sampleRate || 12000));
    const native = this.getNative();
    if (native?.playPeerRawVoiceMuLaw) {
      if (native.playPeerRawVoiceMuLaw(senderId, audB64, sr)) return;
    } else if (native?.playRawVoiceMuLaw) {
      if (native.playRawVoiceMuLaw(audB64, sr)) return;
    }
    const ulawBytes = b64uToBytes(audB64);
    if (ulawBytes.length === 0) return;
    const ctx = this.ensureAudioPlayCtx();
    if (!ctx) return;
    try {
      const pcm = decodeMuLawChunk(ulawBytes);
      const buf = ctx.createBuffer(1, pcm.length, sr);
      buf.getChannelData(0).set(pcm);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      const now = ctx.currentTime;
      let cursor = this.liveAudPlayCursors.get(senderId) ?? 0;
      if (cursor < now + 0.008 || cursor > now + 0.30) {
        cursor = now + 0.025;
      }
      src.start(cursor);
      this.liveAudPlayCursors.set(senderId, cursor + buf.duration);
    } catch {}
  }

  async startLiveAudio(roomId: string, mode?: 'earpiece' | 'speaker') {
    if (this.isPcMirrorMode) return;
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room || room.isSelf) return;
    if (this.liveRoomId && this.liveRoomId !== roomId) {
      this.stopMyOutgoingLive(true);
    }
    const nextMode: 'earpiece' | 'speaker' = mode || this.liveAudioMode || 'speaker';
    this.stopLiveAudio(false);
    this.liveRoomId = roomId;
    this.liveAudioMode = nextMode;
    this.getNative()?.setVoiceAudioMode?.(nextMode);
    this.ensureAudioPlayCtx();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
        video: false,
      });
      this.liveAudStream = stream;
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) throw new Error('no_audio_ctx');
      const capCtx = new Ctx();
      if (capCtx.state === 'suspended') await capCtx.resume();
      this.liveAudCapCtx = capCtx;
      const src = capCtx.createMediaStreamSource(stream);
      this.liveAudCapSrc = src;

      const TARGET_SR = 12000;
      // 60ms chunks on same-router LAN Wi-Fi (~85ms E2E call latency!), 80ms over remote 5G/relay
      const CHUNK_SAMPLES = this.isRoomLanNearby(roomId) ? 720 : 960;
      const ratio = capCtx.sampleRate / TARGET_SR;
      const accum = new Float32Array(CHUNK_SAMPLES);
      let accumIdx = 0;
      let phase = 0;

      // Silent sink keeps ScriptProcessor ticking with zero local mic loopback echo
      const zeroGain = capCtx.createGain();
      zeroGain.gain.value = 0;
      const proc = capCtx.createScriptProcessor(1024, 1, 1);
      this.liveAudCapProc = proc;

      proc.onaudioprocess = (ev) => {
        if (!this.liveAudioSending || this.liveRoomId !== roomId) return;
        const input = ev.inputBuffer.getChannelData(0);
        while (phase < input.length) {
          const idx0 = Math.floor(phase);
          const idx1 = Math.min(input.length - 1, idx0 + 1);
          const frac = phase - idx0;
          accum[accumIdx++] = input[idx0] * (1 - frac) + input[idx1] * frac;
          phase += ratio;
          if (accumIdx >= CHUNK_SAMPLES) {
            const chunk = accum.slice(0, CHUNK_SAMPLES);
            accumIdx = 0;
            let sumSq = 0;
            for (let i = 0; i < chunk.length; i++) sumSq += chunk[i] * chunk[i];
            const rms = Math.sqrt(sumSq / chunk.length);
            const lvl = Math.min(1, rms * 7.5);
            this.liveSelfMicLevel = lvl;
            const now = Date.now();
            if (rms >= 0.004) this.liveAudVoiceTailUntil = now + 420;
            if (now <= this.liveAudVoiceTailUntil) {
              const ulaw = encodeMuLawChunk(chunk);
              const audB64 = bytesToB64u(ulaw);
              const rm = this.rooms.find((r) => r.id === roomId);
              if (rm && rm.secretB64) {
                this.sealRoomLiveFrame(rm, {
                  kind: 'live_aud',
                  senderId: this.myDeviceId,
                  senderName: this.myAlias || '나',
                  ts: now,
                  audB64,
                  sr: TARGET_SR,
                  rms: Math.round(lvl * 100) / 100,
                }).then((blob) => {
                  if (this.liveAudioSending && this.liveRoomId === roomId) {
                    this.deliverLiveBlob(rm, blob);
                  }
                }).catch(() => {});
              }
            }
          }
        }
        phase -= input.length;
      };

      src.connect(proc);
      proc.connect(zeroGain);
      zeroGain.connect(capCtx.destination);
      this.liveAudioSending = true;
      if (!this.liveAudioStartedAt) this.liveAudioStartedAt = Date.now();
      this.liveAudVoiceTailUntil = Date.now() + 600;
      this.showToast(nextMode === 'earpiece' ? '수화기 통화 시작 · 귀에 대고 말씀하세요' : '스피커 실시간 음성 시작');
    } catch {
      this.stopLiveAudio(false);
      this.showToast('마이크 권한을 허용해 주세요');
    }
  }

  toggleLiveAudioMute() {
    this.liveAudioMuted = !this.liveAudioMuted;
    this.showToast(this.liveAudioMuted ? '상대 음성 음소거' : '상대 음성 켜짐');
  }

  stopLiveAudio(sendSignal = true) {
    const rid = this.liveRoomId;
    const wasSending = this.liveAudioSending;
    this.liveAudioSending = false;
    this.liveSelfMicLevel = 0;
    try { this.liveAudCapProc?.disconnect(); } catch {}
    try { this.liveAudCapSrc?.disconnect(); } catch {}
    this.liveAudCapProc = null;
    this.liveAudCapSrc = null;
    if (this.liveAudCapCtx) {
      try { this.liveAudCapCtx.close(); } catch {}
      this.liveAudCapCtx = null;
    }
    if (this.liveAudStream) {
      for (const tr of this.liveAudStream.getTracks()) {
        try { tr.stop(); } catch {}
      }
      this.liveAudStream = null;
    }
    if (!this.hasAnyEnabledAudioInAnyRoom()) {
      this.liveAudioStartedAt = 0;
      this.getNative()?.setVoiceAudioMode?.('off');
    }
    if (sendSignal && wasSending && rid) {
      this.sendLiveStopSignal(rid, 'aud').catch(() => {});
    }
    if (!this.liveCamSending && !this.liveGpsSending) {
      this.liveRoomId = '';
      this.revokeMyLiveSession();
    }
  }

  async startLiveCamera(roomId: string) {
    if (this.isPcMirrorMode) return;
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room || room.isSelf) return;
    if (this.liveRoomId && this.liveRoomId !== roomId) {
      this.stopMyOutgoingLive(true);
    }
    this.stopLiveCamera(false);
    this.liveRoomId = roomId;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: this.liveCamFacing },
          width: { ideal: 640 },
          height: { ideal: 360 },
        },
        audio: false,
      });
      this.liveCamStream = stream;
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.srcObject = stream;
      await v.play();
      this.liveCamVideoEl = v;
      this.liveCamCanvas = document.createElement('canvas');
      this.liveCamSending = true;
      this.showToast('실시간 카메라 전송 시작');
      this.pumpLiveCameraFrame(roomId);
    } catch {
      this.stopLiveCamera(false);
      this.showToast('카메라 권한을 허용해 주세요');
    }
  }

  private pumpLiveCameraFrame(roomId: string) {
    if (!this.liveCamSending || this.liveRoomId !== roomId) return;
    const room = this.rooms.find((r) => r.id === roomId);
    const v = this.liveCamVideoEl;
    const c = this.liveCamCanvas;
    if (!room || !v || !c || !room.secretB64) return;

    const isLan = this.isRoomLanNearby(roomId);
    const isBleOnly = !isLan && this.isRoomBleNearby(roomId) && !this.relayOnline;
    const multiPeers = this.getRoomLivePeers(roomId).length >= 2;
    const targetW = isBleOnly ? 220 : multiPeers ? (isLan ? 380 : 320) : isLan ? 540 : 400;
    const quality = isBleOnly ? 0.36 : multiPeers ? 0.44 : isLan ? 0.54 : 0.45;
    const intervalMs = isBleOnly ? 1100 : multiPeers ? (isLan ? 200 : 380) : isLan ? 150 : 320;

    const runStep = async () => {
      if (!this.liveCamSending || this.liveRoomId !== roomId) return;
      try {
        if (v.videoWidth > 0 && v.videoHeight > 0) {
          const scale = Math.min(1, targetW / v.videoWidth);
          const w = Math.max(160, Math.round(v.videoWidth * scale));
          const h = Math.max(90, Math.round(v.videoHeight * scale));
          if (c.width !== w || c.height !== h) {
            c.width = w;
            c.height = h;
          }
          const ctx = c.getContext('2d');
          if (ctx) {
            ctx.drawImage(v, 0, 0, w, h);
            const webp = c.toDataURL('image/webp', quality);
            const dataUrl = webp.startsWith('data:image/webp') ? webp : c.toDataURL('image/jpeg', quality);
            const mime = dataUrl.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg';
            const frameB64 = dataUrl.split(',')[1] || '';
            this.liveSelfFrame = dataUrl;
            if (frameB64) {
              const blob = await this.sealRoomLiveFrame(room, {
                kind: 'live_cam',
                senderId: this.myDeviceId,
                senderName: this.myAlias || '나',
                ts: Date.now(),
                frameB64,
                mime,
                w,
                h,
              });
              this.deliverLiveBlob(room, blob);
            }
          }
        }
      } catch {}
      if (this.liveCamSending && this.liveRoomId === roomId) {
        this.liveCamTimer = setTimeout(() => this.pumpLiveCameraFrame(roomId), intervalMs);
      }
    };
    runStep();
  }

  async flipLiveCamera() {
    if (!this.liveCamSending || !this.liveRoomId) return;
    const rid = this.liveRoomId;
    this.liveCamFacing = this.liveCamFacing === 'environment' ? 'user' : 'environment';
    await this.startLiveCamera(rid);
  }

  stopLiveCamera(sendSignal = true) {
    const rid = this.liveRoomId;
    const wasSending = this.liveCamSending;
    this.liveCamSending = false;
    if (this.liveCamTimer) { clearTimeout(this.liveCamTimer); this.liveCamTimer = null; }
    if (this.liveCamStream) {
      for (const tr of this.liveCamStream.getTracks()) {
        try { tr.stop(); } catch {}
      }
      this.liveCamStream = null;
    }
    this.liveCamVideoEl = null;
    this.liveCamCanvas = null;
    this.liveSelfFrame = '';
    if (sendSignal && wasSending && rid) {
      this.sendLiveStopSignal(rid, 'cam').catch(() => {});
    }
    if (!this.liveGpsSending && !this.liveAudioSending) {
      this.liveRoomId = '';
      this.revokeMyLiveSession();
    }
  }

  startLiveGps(roomId: string) {
    if (this.isPcMirrorMode) return;
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room || room.isSelf) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      this.showToast('이 기기에서 GPS 위치를 사용할 수 없습니다');
      return;
    }
    if (this.liveRoomId && this.liveRoomId !== roomId) {
      this.stopMyOutgoingLive(true);
    }
    this.stopLiveGps(false);
    this.liveRoomId = roomId;
    this.liveGpsSending = true;
    this.lastGpsSentAt = 0;
    this.showToast('실시간 위치 공유 시작');

    const pushPos = async (pos: GeolocationPosition) => {
      if (!this.liveGpsSending || this.liveRoomId !== roomId) return;
      const now = Date.now();
      const loc = {
        lat: pos.coords.latitude,
        lon: pos.coords.longitude,
        acc: pos.coords.accuracy || 0,
        speed: pos.coords.speed,
        heading: pos.coords.heading,
        ts: now,
      };
      this.liveSelfLoc = loc;
      if (now - this.lastGpsSentAt < 2200) return;
      this.lastGpsSentAt = now;
      const rm = this.rooms.find((r) => r.id === roomId);
      if (!rm || !rm.secretB64) return;
      try {
        const blob = await this.sealRoomLiveFrame(rm, {
          kind: 'live_loc',
          senderId: this.myDeviceId,
          senderName: this.myAlias || '나',
          ts: now,
          lat: loc.lat,
          lon: loc.lon,
          acc: loc.acc,
          speed: loc.speed,
          heading: loc.heading,
        });
        this.deliverLiveBlob(rm, blob);
      } catch {}
    };

    try {
      this.liveGpsWatchId = navigator.geolocation.watchPosition(
        (pos) => { pushPos(pos); },
        () => {
          this.stopLiveGps(false);
          this.showToast('위치 권한을 허용해 주세요');
        },
        { enableHighAccuracy: true, maximumAge: 1500, timeout: 15000 }
      );
    } catch {
      this.stopLiveGps(false);
      this.showToast('GPS 시작 실패');
    }
  }

  stopLiveGps(sendSignal = true) {
    const rid = this.liveRoomId;
    const wasSending = this.liveGpsSending;
    this.liveGpsSending = false;
    if (this.liveGpsWatchId !== null) {
      try { navigator.geolocation?.clearWatch(this.liveGpsWatchId); } catch {}
      this.liveGpsWatchId = null;
    }
    this.liveSelfLoc = null;
    if (sendSignal && wasSending && rid) {
      this.sendLiveStopSignal(rid, 'gps').catch(() => {});
    }
    if (!this.liveCamSending && !this.liveAudioSending) {
      this.liveRoomId = '';
      this.revokeMyLiveSession();
    }
  }

  stopMyOutgoingLive(sendSignal = true) {
    const rid = this.liveRoomId;
    const hadAny = this.liveCamSending || this.liveGpsSending || this.liveAudioSending;
    this.stopLiveCamera(false);
    this.stopLiveGps(false);
    this.stopLiveAudio(false);
    this.liveRoomId = '';
    if (sendSignal && hadAny && rid) {
      this.sendLiveStopSignal(rid, 'all').then(() => this.revokeMyLiveSession()).catch(() => this.revokeMyLiveSession());
    } else {
      this.revokeMyLiveSession();
    }
  }

  stopAllLive(sendSignal = true) {
    const rid = this.liveRoomId || this.activeRoomId;
    this.stopMyOutgoingLive(sendSignal);
    if (rid) this.setAllPeersSignal(rid, false);
    this.liveAudioStartedAt = 0;
    this.getNative()?.setVoiceAudioMode?.('off');
  }

  private openRoomFromNotification(roomId: string) {
    if (this.isPcMirrorMode || !roomId) return;
    if (!this.vaultReady) {
      this.pendingNotificationRoomId = roomId;
      return;
    }
    const target = this.rooms.find((r) => r.id === roomId);
    if (!target) return;
    this.showLanding = false;
    this.modal = 'none';
    this.getNative()?.clearRoomNotification?.(roomId);
    this.requestEnterRoom(roomId, () => {
      this.roomOpenedSeq += 1;
    });
  }

  private notifyPeerMessage(room: TalkRoom, payload: TalkWirePayload) {
    if (this.isPcMirrorMode) return;
    const native = this.getNative();
    const viewingSameRoom = !this.appInBackground && this.isChatViewOpen && this.activeRoomId === room.id;

    if (viewingSameRoom) {
      // Zero vibration & zero banner when already actively viewing this exact open chat room!
      return;
    }

    let preview = '새 메시지가 도착했습니다';
    if (!room.biometricLock) {
      if (payload.file?.mime?.startsWith('image/')) {
        preview = '사진을 보냈습니다';
      } else if (payload.file) {
        preview = `파일: ${payload.file.name || '첨부파일'}`;
      } else if (payload.stickerId) {
        const st = TALK_EMOTICONS.find((e) => e.id === payload.stickerId);
        preview = st ? `${st.glyph} ${st.caption}` : '이모티콘';
      } else if (payload.text) {
        preview = payload.text.slice(0, 80);
      }
    }

    const title = room.name || 'GroundTalk';
    if (native?.notifyIncomingMessage) {
      native.notifyIncomingMessage(room.id, title, preview);
      return;
    }

    // Web/PWA fallback: silent heads-up notification + SMS double-pulse vibration (ZERO sound)
    try { navigator.vibrate?.([140, 90, 140]); } catch {}
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const n = new Notification(title, { body: preview, silent: true, tag: room.id });
        n.onclick = () => {
          try { window.focus(); } catch {}
          this.openRoomFromNotification(room.id);
          n.close();
        };
      }
    } catch {}
  }

  /** Fires the same talk-style heads-up notification + SMS 2-step vibration when AI finishes a task */
  notifyAiTaskCompleted(roomId: string, replyText: string, senderLabel = 'AI') {
    if (this.isPcMirrorMode) return;
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) return;
    const isAway =
      this.appInBackground ||
      !this.isChatViewOpen ||
      this.activeRoomId !== roomId ||
      (typeof document !== 'undefined' && document.hidden);

    if (isAway) {
      room.unread = (room.unread || 0) + 1;
      this.rooms = [...this.rooms];
      this.schedulePersistVault();
    }

    const cleanPreview = String(replyText || '')
      .replace(/```[\s\S]*?```/g, '[코드]')
      .replace(/[*#`>_]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
    const preview = room.biometricLock
      ? 'AI 작업이 완료되었습니다'
      : (cleanPreview || 'AI 작업이 완료되었습니다');
    const title = `${room.name || '내 메모'} · ${senderLabel}`;
    const native = this.getNative();
    if (native?.notifyIncomingMessage) {
      native.notifyIncomingMessage(room.id, title, preview);
      return;
    }
    try { native?.vibrateMessage?.(); } catch {}
    try { navigator.vibrate?.([140, 90, 140]); } catch {}
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const n = new Notification(title, { body: preview, silent: true, tag: `${room.id}_ai` });
        n.onclick = () => {
          try { window.focus(); } catch {}
          this.openRoomFromNotification(room.id);
          n.close();
        };
      }
    } catch {}
  }

  setFontScale(next: FontScaleLevel) {
    this.fontScale = next;
    this.applyTypographyCss();
    if (!this.isPcMirrorMode) {
      try { localStorage.setItem(FONT_SCALE_STORAGE, next); } catch {}
    }
  }

  setFontFamily(next: CognitiveFontId) {
    this.fontFamily = next;
    this.applyTypographyCss();
    if (!this.isPcMirrorMode) {
      try { localStorage.setItem(FONT_FAMILY_STORAGE, next); } catch {}
    }
  }

  async setRoomTypography(roomId: string, patch: { fontScale?: FontScaleLevel | null; fontFamily?: CognitiveFontId | null }) {
    if (this.isPcMirrorMode) {
      if (!this.pcLinked || !this.mirrorAesKey || !this.mirrorSid) return;
      this.touchPcActivity();
      const target = this.pcRooms.find((r) => r.id === roomId);
      if (target) {
        if ('fontScale' in patch) target.fontScale = patch.fontScale || undefined;
        if ('fontFamily' in patch) target.fontFamily = patch.fontFamily || undefined;
        this.pcRooms = [...this.pcRooms];
      }
      const cipher = await encryptJson(this.mirrorAesKey, { cmd: 'room_typo', roomId, ...patch });
      await fetch(this.apiUrl('/api/mirror/send'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sid: this.mirrorSid, to: 'phone', cipher }),
      }).catch(() => {});
      return;
    }
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) return;
    if ('fontScale' in patch) room.fontScale = patch.fontScale || undefined;
    if ('fontFamily' in patch) room.fontFamily = patch.fontFamily || undefined;
    this.rooms = [...this.rooms];
    this.schedulePersistVault();
    if (this.mirrorLinked) this.pushSnapshotToPc().catch(() => {});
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
    try { return localStorage.getItem(MY_ALIAS_STORAGE) || ''; } catch { return ''; }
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
    this.ensureAmbientNfcSession(true);
  }

  setMyAlias(name: string) {
    const clean = name.trim().slice(0, 20);
    this.myAlias = clean;
    if (!this.isPcMirrorMode && clean) {
      try {
        localStorage.setItem(MY_ALIAS_STORAGE, clean);
        localStorage.setItem(MY_ALIAS_SET_STORAGE, '1');
      } catch {}
    }
  }

  showToast(msg: string, durationMs = 2600) {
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
    if (!room || !clean) return;
    room.name = clean;
    this.rooms = [...this.rooms];
    this.syncNativeMailboxWatch();
    this.persistVault().catch(() => {});
  }

  leaveRoom(roomId: string) {
    if (this.isPcMirrorMode) return;
    const target = this.rooms.find((r) => r.id === roomId);
    if (target?.isSelf) {
      target.messages = [];
      target.updatedAt = Date.now();
      this.rooms = [...this.rooms];
      this.persistVault().catch(() => {});
      this.showToast('메모를 비웠습니다');
      return;
    }
    if (this.liveRoomId === roomId) {
      this.stopLiveSession(true);
    }
    if (target?.mailboxId) {
      this.mailboxCursor.delete(target.mailboxId);
    }
    for (const k of Array.from(this.pendingRetries.keys())) {
      if (k.startsWith(`${roomId}:`)) this.pendingRetries.delete(k);
    }
    this.stagedAttachments = this.stagedAttachments.filter((a) => a.roomId !== roomId);
    this.rooms = this.rooms.filter((r) => r.id !== roomId);
    if (this.activeRoomId === roomId) {
      this.activeRoomId = '';
      this.isChatViewOpen = false;
    }
    if (this.inviteTargetRoomId === roomId) this.inviteTargetRoomId = null;
    this.getNative()?.clearRoomNotification?.(roomId);
    this.syncNativeMailboxWatch();
    this.connectAllMailboxes();
    this.persistVault().catch(() => {});
  }

  async deleteMessage(roomId: string, msgId: string) {
    if (!roomId || !msgId) return;
    if (this.isPcMirrorMode) {
      if (!this.pcLinked || !this.mirrorAesKey || !this.mirrorSid) return;
      this.touchPcActivity();
      const target = this.pcRooms.find((r) => r.id === roomId);
      if (target) {
        target.messages = target.messages.filter((m) => m.id !== msgId);
        this.pcRooms = [...this.pcRooms];
      }
      const cipher = await encryptJson(this.mirrorAesKey, { cmd: 'del_msg', roomId, msgId });
      await fetch(this.apiUrl('/api/mirror/send'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sid: this.mirrorSid, to: 'phone', cipher }),
      }).catch(() => {});
      return;
    }
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) return;
    room.messages = room.messages.filter((m) => m.id !== msgId);
    this.rooms = [...this.rooms];
    this.schedulePersistVault();
    if (this.mirrorLinked) this.pushSnapshotToPc().catch(() => {});
  }

  async toggleNoteCheckbox(roomId: string, msgId: string, lineIdx: number) {
    const applyToggle = (txt: string): string => {
      const lines = txt.split('\n');
      if (lineIdx < 0 || lineIdx >= lines.length) return txt;
      const ln = lines[lineIdx];
      if (/^\s*[-*]\s*\[\s\]\s*/.test(ln)) {
        lines[lineIdx] = ln.replace(/^(\s*[-*]\s*)\[\s\]/, '$1[x]');
      } else if (/^\s*[-*]\s*\[[xX]\]\s*/.test(ln)) {
        lines[lineIdx] = ln.replace(/^(\s*[-*]\s*)\[[xX]\]/, '$1[ ]');
      }
      return lines.join('\n');
    };
    if (this.isPcMirrorMode) {
      if (!this.pcLinked || !this.mirrorAesKey || !this.mirrorSid) return;
      this.touchPcActivity();
      const target = this.pcRooms.find((r) => r.id === roomId);
      const m = target?.messages.find((x) => x.id === msgId);
      if (m) {
        m.text = applyToggle(m.text);
        this.pcRooms = [...this.pcRooms];
      }
      const cipher = await encryptJson(this.mirrorAesKey, { cmd: 'toggle_check', roomId, msgId, lineIdx });
      await fetch(this.apiUrl('/api/mirror/send'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sid: this.mirrorSid, to: 'phone', cipher }),
      }).catch(() => {});
      return;
    }
    const room = this.rooms.find((r) => r.id === roomId);
    const m = room?.messages.find((x) => x.id === msgId);
    if (!room || !m) return;
    m.text = applyToggle(m.text);
    room.updatedAt = Date.now();
    this.rooms = [...this.rooms];
    this.schedulePersistVault();
    if (this.mirrorLinked) this.pushSnapshotToPc().catch(() => {});
  }

  async boot() {
    this.applyTypographyCss();
    const native = this.getNative();
    if (native) {
      try { this.privacyScreen = native.getPrivacyScreen ? Boolean(native.getPrivacyScreen()) : true; } catch {}
      this.hasNativeBiometricBridge = typeof native.canUseBiometric === 'function';
      try { this.canUseBiometric = Boolean(native.canUseBiometric?.()); } catch {}
      try { this.parseBleStatus(native.getBleStatus?.()); } catch {}
      try { this.parseBleNearby(native.getNearbyBleRooms?.()); } catch {}
      try { this.parseLanStatus(native.getLanStatus?.()); } catch {}
      try { this.parseLanNearby(native.getNearbyLanRooms?.()); } catch {}
    }

    if (typeof window !== 'undefined') {
      const w = window as unknown as {
        __gtOnNativeNfcCode?: (tok: string, pubCommit?: string) => void;
        __gtOnNativeNfcServed?: (tok: string) => void;
        __gtOnNativeNfcNdefServed?: (tok: string) => void;
        __gtOnNativeNfcStatus?: (msg: string) => void;
        __gtOnAppResume?: () => void;
        __gtOnAppBackground?: () => void;
        __gtOnBiometricResult?: (ok: boolean) => void;
        __gtOnDeepLinkPcCode?: (code: string) => void;
        __gtOnOpenRoomFromNotification?: (roomId: string) => void;
        __gtOnBleNearby?: (idsJson: string) => void;
        __gtOnBleStatus?: (statusJson: string) => void;
        __gtOnBleBlob?: (mailboxId: string, blob: string) => void;
        __gtOnLanBlobRef?: (mailboxId: string, refId: string) => void;
        __gtOnLocalTxAck?: (txId: string, ok: boolean) => void;
        __gtOnLanNearby?: (idsJson: string) => void;
        __gtOnLanStatus?: (statusJson: string) => void;
        __gtOnImeState?: (open: boolean) => void;
        __gtOnOtaUpdated?: (ver: string) => void;
        __gtOnApkUpdateReady?: (ver: string) => void;
        __gtClearUpdateBanner?: () => void;
      };
      w.__gtOnImeState = (open: boolean) => {
        this.imeOpen = Boolean(open);
      };
      w.__gtClearUpdateBanner = () => {
        this.apkUpdateVersion = '';
        this.apkUpdateUrl = '';
        this.otaReadyVersion = '';
      };
      w.__gtOnOtaUpdated = (ver: string) => {
        this.otaReadyVersion = ver || '최신';
        this.showToast(`새 UI 업데이트(${this.otaReadyVersion}) 준비됨`, 5000);
      };
      w.__gtOnApkUpdateReady = (ver: string) => {
        this.apkUpdateVersion = ver || '최신';
      };
      w.__gtOnNativeNfcStatus = () => {};
      w.__gtOnNativeNfcServed = (tok: string) => {
        this.nfcBeamActive = false;
        this.showToast('연결 중...', 6000);
        this.startHostStatusBurstPoll(tok || this.activePairToken);
      };
      w.__gtOnNativeNfcNdefServed = (tok: string) => {
        this.showToast('NFC 전달됨 · 미설치 폰은 설치 시작, 설치된 폰은 자동 연결', 4200);
        const target = tok || this.activePairToken;
        if (target) this.startHostStatusBurstPoll(target);
      };
      w.__gtOnNativeNfcCode = (tok: string, pubCommit?: string) => {
        if (Date.now() < this.nfcCooldownUntil) return;
        if (tok && tok.length === 6 && tok !== this.activePairToken) {
          this.completeTouchJoin(tok, pubCommit || '');
        }
      };
      w.__gtOnAppBackground = () => {
        if (this.isPcMirrorMode) return;
        this.appInBackground = true;
        this.privacyVeil = true;
        this.lastBackgroundAt = Date.now();
        // Flush pending seen IDs & vault synchronously before handing off to native watcher (Zero Self-Notify!)
        this.flushSeenBlobsNow();
        if (this.persistTimer) this.persistVault().catch(() => {});
        // Release camera/GPS if app backgrounds without active voice call (prevents battery/sensor leak!)
        if (!this.liveAudioSending && (this.liveVideoSending || this.liveLocSending)) {
          this.stopMyOutgoingLive(true);
        }
        // Hand off single long-poll cleanly to native background watcher (Zero Dual-Poll Storm)
        this.syncNativeMailboxWatch();
        this.mailboxWaitGen += 1;
        this.mailboxWaitAbort?.abort();
        this.mailboxWaitAbort = null;
      };
      w.__gtOnBiometricResult = (ok: boolean) => {
        const action = this.pendingBioAction;
        const bioRid = this.pendingBioRoomId;
        this.pendingBioAction = 'none';
        this.pendingBioRoomId = null;
        if (action === 'confirm_pc_link') {
          const code = this.pendingPcLinkCode;
          this.pendingPcLinkCode = null;
          if (ok && code) {
            this.linkPcByCode(code);
          } else {
            this.showToast('PC 연결이 취소되었습니다');
          }
          return;
        }
        if (action === 'enable_room' && bioRid) {
          if (ok) {
            const rm = this.rooms.find((r) => r.id === bioRid);
            if (rm) {
              rm.biometricLock = true;
              this.rooms = [...this.rooms];
              this.persistVault().catch(() => {});
              this.showToast(`'${rm.name}' 지문 잠금이 켜졌습니다`);
            }
          } else {
            this.showToast('본인 인증이 취소되었습니다');
          }
          return;
        }
        if (action === 'disable_room' && bioRid) {
          if (ok) {
            const rm = this.rooms.find((r) => r.id === bioRid);
            if (rm) {
              rm.biometricLock = false;
              this.rooms = [...this.rooms];
              this.appLocked = false;
              this.persistVault().catch(() => {});
              this.showToast(`'${rm.name}' 지문 잠금이 꺼졌습니다`);
            }
          } else {
            this.showToast('본인 인증 후 해제할 수 있습니다');
          }
          return;
        }
        if (action === 'enter_room') {
          const rid = this.pendingEnterRoomId;
          const cb = this.pendingEnterCallback;
          this.pendingEnterRoomId = null;
          this.pendingEnterCallback = null;
          if (ok && rid) {
            this.appLocked = false;
            this.lastBackgroundAt = 0;
            this.selectRoom(rid);
            cb?.();
          }
          return;
        }
        if (ok) {
          this.appLocked = false;
          this.lastBackgroundAt = 0;
        }
      };
      w.__gtOnAppResume = () => {
        this.appInBackground = false;
        this.privacyVeil = false;
        if (!this.isPcMirrorMode) {
          const skipLock = this.suppressNextResumeLock || (this.liveAudioSending && this.liveVoiceMode === 'earpiece');
          this.suppressNextResumeLock = false;
          // Re-check device lock capability on resume (e.g. right after user sets fingerprint/PIN in Settings!)
          const n = this.getNative();
          if (n && typeof n.canUseBiometric === 'function') {
            this.hasNativeBiometricBridge = true;
            try { this.canUseBiometric = Boolean(n.canUseBiometric()); } catch {}
          }
          const curRoom = this.rooms.find((r) => r.id === this.activeRoomId);
          const curRoomLocked = Boolean(curRoom?.biometricLock);
          if (!skipLock && curRoomLocked && this.canUseBiometric && this.isChatViewOpen && this.lastBackgroundAt > 0) {
            this.appLocked = true;
            this.requestBiometricUnlock();
          } else if (this.appLocked) {
            this.requestBiometricUnlock();
          }
          if (this.isChatViewOpen && curRoom) {
            this.getNative()?.clearRoomNotification?.(curRoom.id);
            if (curRoom.unread > 0) {
              curRoom.unread = 0;
              this.resortRooms();
              this.schedulePersistVault();
            }
            if (!curRoom.isSelf) this.sendReadReceiptsForRoom(curRoom).catch(() => {});
          }
          this.checkPersistentUpdateStatus().catch(() => {});
          this.sweepExpiredMessages();
          this.syncNativeMailboxWatch();
          this.connectAllMailboxes();
          this.flushPendingRetries().catch(() => {});
          if (!this.inviteTargetRoomId && !this.needsNameSetup && this.ambientNfcAllowed) {
            this.ensureAmbientNfcSession(true);
          }
        }
      };
      w.__gtOnDeepLinkPcCode = (code: string) => {
        const clean = String(code || '').replace(/\D/g, '').slice(0, 6);
        if (clean.length === 6 && !this.isPcMirrorMode) {
          // SEC-C2: Never auto-exfiltrate vault via 1-click gtalk://pc deep link! Require explicit confirmation.
          this.pendingPcLinkCode = clean;
        }
      };
      w.__gtOnOpenRoomFromNotification = (roomId: string) => {
        if (roomId && !this.isPcMirrorMode) {
          this.openRoomFromNotification(roomId);
        }
      };
      w.__gtOnBleNearby = (idsJson: string) => {
        if (!this.isPcMirrorMode) this.parseBleNearby(idsJson);
      };
      w.__gtOnBleStatus = (statusJson: string) => {
        if (!this.isPcMirrorMode) this.parseBleStatus(statusJson);
      };
      w.__gtOnLanNearby = (idsJson: string) => {
        if (!this.isPcMirrorMode) this.parseLanNearby(idsJson);
      };
      w.__gtOnLanStatus = (statusJson: string) => {
        if (!this.isPcMirrorMode) this.parseLanStatus(statusJson);
      };
      w.__gtOnBleBlob = (mailboxId: string, blob: string) => {
        if (this.isPcMirrorMode || !mailboxId || !blob) return;
        const room = this.rooms.find((r) => r.mailboxId === mailboxId);
        if (room) {
          this.enqueueRoomRecv(room.id, () => this.handleIncomingBlob(room.id, blob, 'local')).catch(() => {});
        }
      };
      w.__gtOnLanBlobRef = (mailboxId: string, refId: string) => {
        if (this.isPcMirrorMode || !mailboxId || !refId) return;
        const room = this.rooms.find((r) => r.mailboxId === mailboxId);
        if (!room) return;
        fetch(`/__lan_blob/${encodeURIComponent(refId)}`, { cache: 'no-store' })
          .then((r) => (r.ok ? r.text() : ''))
          .then((blob) => {
            if (blob) {
              this.enqueueRoomRecv(room.id, () => this.handleIncomingBlob(room.id, blob, 'local')).catch(() => {});
            }
          })
          .catch(() => {});
      };
      w.__gtOnLocalTxAck = (txId: string, ok: boolean) => {
        const resolver = this.pendingLocalAcks.get(txId);
        if (resolver) resolver(Boolean(ok));
      };
      w.__gtOnFastPhotoPicked = (roomId: string, filename: string, mime: string, b64: string) => {
        if (this.isPcMirrorMode || !roomId || !b64) return;
        this.stagePreparedPhoto(roomId, filename || 'photo.webp', mime || 'image/webp', b64);
      };

      document.addEventListener('visibilitychange', () => {
        if (this.isPcMirrorMode && this.pcLinked && document.hidden && this.pcAutoLockSec > 0) {
          this.pcAwayLocked = true;
        } else if (!this.isPcMirrorMode) {
          this.appInBackground = document.hidden;
          if (document.hidden) {
            this.privacyVeil = true;
            this.lastBackgroundAt = Date.now();
          } else {
            this.privacyVeil = false;
            this.discoverLiveRelay().then(() => {
              this.connectAllMailboxes();
              this.flushPendingRetries().catch(() => {});
            }).catch(() => {});
          }
        }
      });
      window.addEventListener('online', () => {
        if (!this.isPcMirrorMode) {
          this.discoverLiveRelay().then(() => {
            this.connectAllMailboxes();
            this.flushPendingRetries().catch(() => {});
          }).catch(() => {});
        }
      });
      window.addEventListener('blur', () => {
        if (this.isPcMirrorMode && this.pcLinked && this.pcAutoLockSec > 0) {
          this.pcAwayLocked = true;
        }
      });
    }

    await this.discoverLiveRelay();
    if (this.isNativeApk && !this.isPcMirrorMode) {
      this.checkPersistentUpdateStatus().catch(() => {});
    }

    if (this.isPcMirrorMode) {
      this.installPcActivityListeners();
      await this.startPcMirrorHost();
      return;
    }
    await this.initLocalEncryptedVault();
    this.vaultReady = true;
    this.syncNativeMailboxWatch();
    this.startTtlSweeper();
    this.connectAllMailboxes();
    if (this.pendingNotificationRoomId) {
      const targetRid = this.pendingNotificationRoomId;
      this.pendingNotificationRoomId = null;
      this.openRoomFromNotification(targetRid);
    }
    if (this.appLocked) {
      this.requestBiometricUnlock();
    }

    if (typeof window !== 'undefined') {
      const qs = new URLSearchParams(window.location.search);
      const pcParam = (qs.get('pc') || '').replace(/\D/g, '').slice(0, 6);
      if (pcParam.length === 6) {
        this.showLanding = false;
        try { window.history.replaceState({}, '', window.location.pathname); } catch {}
        // SEC-C2: Require explicit user confirmation before linking PC mirror!
        this.pendingPcLinkCode = pcParam;
      }
    }

    if (!this.needsNameSetup && this.ambientNfcAllowed) {
      this.ensureAmbientNfcSession(false);
    }
  }

  private async discoverLiveRelay() {
    const tryHealth = async (base: string) => {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 5000);
      try {
        const r = await fetch(`${base}/health`, { cache: 'no-store', signal: ac.signal });
        if (!r.ok) return false;
        const d = await r.json();
        if (d?.ok) {
          this.relayBase = base;
          this.relayOnline = true;
          if (typeof d.bootEpoch === 'number' && d.bootEpoch > 0) {
            if (this.serverBootEpoch && this.serverBootEpoch !== d.bootEpoch) this.mailboxCursor.clear();
            this.serverBootEpoch = d.bootEpoch;
          }
          this.syncNativeMailboxWatch();
          return true;
        }
      } catch {}
      finally {
        clearTimeout(timer);
      }
      return false;
    };
    if (await tryHealth(this.relayBase)) return;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 5000);
    try {
      const r = await fetch(`${RELAY_DISCOVERY_URL}?_t=${Date.now()}`, { cache: 'no-store', signal: ac.signal });
      if (r.ok) {
        const cfg = await r.json();
        if (cfg?.relayUrl) {
          const clean = String(cfg.relayUrl).replace(/\/+$/, '');
          if (await tryHealth(clean)) return;
        }
      }
    } catch {}
    finally {
      clearTimeout(timer);
    }
    this.relayOnline = false;
  }

  private async ensureVaultKey(): Promise<{ key: CryptoKey; legacyKey: CryptoKey | null }> {
    const hwSecret = this.getNative()?.getHardwareVaultSecret?.() || '';
    const legacySecret = localStorage.getItem(VAULT_KEY_STORAGE) || '';
    if (this.deviceVaultKey) return { key: this.deviceVaultKey, legacyKey: null };

    if (hwSecret) {
      this.hardwareVaultBacked = true;
      this.deviceVaultKey = await importAesKeyFromSecret(hwSecret, 'LOCAL_HW_VAULT_V2');
      const legacyKey = legacySecret ? await importAesKeyFromSecret(legacySecret, 'LOCAL_VAULT_V1') : null;
      return { key: this.deviceVaultKey, legacyKey };
    }

    let secret = legacySecret;
    if (!secret) {
      secret = bytesToB64u(crypto.getRandomValues(new Uint8Array(32)));
      localStorage.setItem(VAULT_KEY_STORAGE, secret);
    }
    this.deviceVaultKey = await importAesKeyFromSecret(secret, 'LOCAL_VAULT_V1');
    return { key: this.deviceVaultKey, legacyKey: null };
  }

  private async initLocalEncryptedVault() {
    const { key, legacyKey } = await this.ensureVaultKey();
    const idbSaved = await idbGet(VAULT_IDB_KEY);
    const saved = idbSaved || localStorage.getItem(VAULT_BLOB_STORAGE);
    let loaded: TalkRoom[] = [];
    let migratedFromLegacy = false;
    if (saved) {
      let dec = await decryptJson<{ rooms: TalkRoom[] }>(key, saved);
      if (!dec && legacyKey) {
        dec = await decryptJson<{ rooms: TalkRoom[] }>(legacyKey, saved);
        if (dec) migratedFromLegacy = true;
      }
      if (dec && Array.isArray(dec.rooms)) {
        const now = Date.now();
        const filtered = dec.rooms
          .filter((r) => r && r.id && (r.isSelf || (r.mailboxId && r.secretB64)))
          .map((r) => ({
            ...r,
            messages: (r.messages || []).filter((m) => !m.expiresAt || m.expiresAt > now),
          }));
        loaded = await hydrateRoomsFromBlobStore(key, legacyKey, filtered);
      }
      if (!idbSaved && !migratedFromLegacy) {
        await idbSet(VAULT_IDB_KEY, saved);
        try { localStorage.removeItem(VAULT_BLOB_STORAGE); } catch {}
      }
    }
    let addedSelf = false;
    if (!loaded.some((r) => r.isSelf || r.id === 'rm_self_note')) {
      const selfRoom: TalkRoom = {
        id: 'rm_self_note',
        name: '내 메모',
        isSelf: true,
        secretB64: '',
        mailboxId: '',
        safetyCode: 'LOCAL',
        sendSeq: 0,
        lastHash: 'SELF_GENESIS',
        updatedAt: Date.now(),
        unread: 0,
        ttlMs: 0,
        biometricLock: false,
        messages: [],
      };
      loaded = [selfRoom, ...loaded];
      addedSelf = true;
    } else {
      loaded = loaded.map((r) => (r.id === 'rm_self_note' ? { ...r, isSelf: true } : r));
    }
    let cleanedStaleProgress = false;
    const isStaleAiProgressBubble = (m: TalkMessage): boolean => {
      if (m.ephemeralProgress) return true;
      if (!m.id?.startsWith('ai_msg_')) return false;
      const t = String(m.text || '').trim();
      if (!t) return true;
      if (/^(💭|⚡)?\s*(생각 중\.\.\.|세션\([^)]*\)\s*이어서 분석 중\.\.\.|새 독립 agy 세션 분석 중\.\.\.|이전 작업 (자동 )?중단|답변 작성 중\.\.\.)/.test(t) && !t.includes('──────────')) {
        return true;
      }
      if (/⏱\s*\d+초 진행 중$/.test(t) && !t.includes('──────────')) return true;
      return false;
    };
    loaded = loaded.map((r) => {
      if (!r.isSelf && r.id !== 'rm_self_note') return r;
      const filtered = r.messages.filter((m) => !isStaleAiProgressBubble(m));
      if (filtered.length !== r.messages.length) cleanedStaleProgress = true;
      return { ...r, isSelf: true, messages: filtered };
    });
    this.rooms = loaded;
    this.activeRoomId = '';
    if (addedSelf || cleanedStaleProgress) {
      this.schedulePersistVault();
    }

    const bgBlob = await idbGet(BG_PHOTO_IDB_KEY);
    if (bgBlob) {
      let bg = await decryptJson<BgPhotoState>(key, bgBlob);
      if (!bg && legacyKey) {
        bg = await decryptJson<BgPhotoState>(legacyKey, bgBlob);
        if (bg) {
          await idbSet(BG_PHOTO_IDB_KEY, await encryptJson(key, bg));
        }
      }
      if (bg?.dataUrl) this.bgPhoto = bg;
    }

    if (migratedFromLegacy || (this.hardwareVaultBacked && localStorage.getItem(VAULT_KEY_STORAGE))) {
      await this.persistVault();
      try {
        localStorage.removeItem(VAULT_KEY_STORAGE);
        localStorage.removeItem(VAULT_BLOB_STORAGE);
      } catch {}
    }
  }

  private schedulePersistVault() {
    if (this.isPcMirrorMode) return;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persistVault().catch(() => {});
    }, 320);
  }

  private async persistVault() {
    if (this.isPcMirrorMode) return;
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    const { key } = await this.ensureVaultKey();
    // Strip ephemeral in-progress AI bubbles so reopening the app NEVER shows ghost "분석 중..." status!
    const persistableRooms = this.rooms.map((r) =>
      r.isSelf ? { ...r, messages: r.messages.filter((m) => !m.ephemeralProgress) } : r
    );
    // Phase 3: Externalize >16KB photos/files into content-addressed encrypted IDB blobs (<1ms vault save!)
    const slimRooms = await externalizeRoomsForVault(key, persistableRooms);
    const blob = await encryptJson(key, { rooms: slimRooms });
    await idbSet(VAULT_IDB_KEY, blob);
    if (this.mirrorLinked) this.pushSnapshotToPc().catch(() => {});
  }

  setPrivacyScreen(enabled: boolean) {
    this.privacyScreen = enabled;
    this.getNative()?.setPrivacyScreen?.(enabled);
    this.showToast(enabled ? '화면 캡처·미리보기 차단 켜짐' : '화면 보호 꺼짐');
  }

  markExternalPicker() {
    this.suppressNextResumeLock = true;
  }

  requestEnterRoom(roomId: string, onGranted: () => void) {
    const room = this.rooms.find((r) => r.id === roomId);
    if (this.isPcMirrorMode || !this.canUseBiometric || !room?.biometricLock) {
      this.selectRoom(roomId);
      onGranted();
      return;
    }
    this.pendingBioAction = 'enter_room';
    this.pendingEnterRoomId = roomId;
    this.pendingEnterCallback = onGranted;
    this.getNative()?.requestBiometricUnlock?.();
  }

  setRoomBiometricLock(roomId: string, enabled: boolean) {
    const native = this.getNative();
    if (!native || typeof native.canUseBiometric !== 'function') {
      this.showToast('상단 업데이트(v3.5.0)를 적용하면 지문 잠금을 사용할 수 있습니다', 3600);
      this.checkPersistentUpdateStatus().catch(() => {});
      return;
    }
    try { this.canUseBiometric = Boolean(native.canUseBiometric()); } catch {}
    if (!this.canUseBiometric) {
      this.showToast('휴대폰 설정에서 지문 또는 화면 잠금을 먼저 등록해 주세요', 3600);
      if (native.openSecuritySettings) {
        this.markExternalPicker();
        native.openSecuritySettings();
      }
      return;
    }
    this.pendingBioRoomId = roomId;
    this.pendingBioAction = enabled ? 'enable_room' : 'disable_room';
    native.requestBiometricUnlock?.();
  }

  requestBiometricUnlock() {
    if (!this.canUseBiometric) {
      this.appLocked = false;
      return;
    }
    this.pendingBioAction = 'none';
    this.getNative()?.requestBiometricUnlock?.();
  }

  setPcAutoLockSec(sec: number) {
    this.pcAutoLockSec = sec;
    this.touchPcActivity();
    this.showToast(sec > 0 ? `자리 비움 자동 잠금: ${sec >= 60 ? `${Math.round(sec / 60)}분` : `${sec}초`}` : '자리 비움 자동 잠금 꺼짐');
  }

  unlockPcAway() {
    this.pcAwayLocked = false;
    this.touchPcActivity();
  }

  async lockPcRemote() {
    if (!this.mirrorLinked || !this.mirrorAesKey || !this.mirrorSid) return;
    const cipher = await encryptJson(this.mirrorAesKey, { kind: 'lock' });
    await fetch(this.apiUrl('/api/mirror/send'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sid: this.mirrorSid, to: 'pc', cipher }),
    }).catch(() => {});
    this.showToast('PC 화면을 즉시 잠갔습니다');
  }

  private startTtlSweeper() {
    if (this.ttlSweepTimer) clearInterval(this.ttlSweepTimer);
    this.ttlSweepTimer = setInterval(() => this.sweepExpiredMessages(), 5000);
  }

  private sweepExpiredMessages() {
    const now = Date.now();
    // Sweep stale live peer sensor flags (no frame for >6.5s -> dim pub flag, keep user sub* enable intact!)
    let liveChanged = false;
    const nextPeers = { ...this.livePeers };
    for (const [k, p] of Object.entries(nextPeers)) {
      let dirty = false;
      const np = { ...p };
      if (np.pubCam && now - np.lastCamTs > 6500) { np.pubCam = false; np.frameDataUrl = ''; dirty = true; }
      if (np.pubAud && now - np.lastAudTs > 6500) { np.pubAud = false; np.voiceLevel = 0; dirty = true; }
      if (np.pubGps && now - np.lastGpsTs > 12000) { np.pubGps = false; dirty = true; }
      if (dirty) {
        nextPeers[k] = np;
        liveChanged = true;
      }
    }
    if (liveChanged) {
      this.livePeers = nextPeers;
      if (!this.hasAnyEnabledAudioInAnyRoom()) {
        this.liveAudioStartedAt = 0;
        this.getNative()?.setVoiceAudioMode?.('off');
      }
    }

    let changed = false;
    for (const r of this.rooms) {
      const before = r.messages.length;
      if (before === 0) continue;
      const kept = r.messages.filter((m) => !m.expiresAt || m.expiresAt > now);
      if (kept.length !== before) {
        r.messages = kept;
        changed = true;
      }
    }
    if (changed) {
      this.rooms = [...this.rooms];
      this.persistVault().catch(() => {});
    }
  }

  async setRoomTtl(roomId: string, ttlMs: number) {
    if (this.isPcMirrorMode) return;
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) return;
    const cleanTtl = ttlMs > 0 ? ttlMs : 0;
    room.ttlMs = cleanTtl;
    this.rooms = [...this.rooms];
    this.showToast(cleanTtl > 0 ? `자동 소거: ${formatTtlLabel(cleanTtl)} 후 삭제` : '자동 소거 꺼짐');
    if (room.isSelf) {
      await this.persistVault();
      return;
    }

    const blob = await this.enqueueRoomSend(room.id, async () => {
      const nextSeq = room.sendSeq + 1;
      const payload = await buildHashChainedPayload(nextSeq, room.lastHash, `ttl:${cleanTtl}`, 'ttl', {
        senderId: this.myDeviceId,
        senderName: this.myAlias || '나',
        ttlMs: cleanTtl,
      });
      room.sendSeq = nextSeq;
      room.lastHash = payload.msgHash;
      const sealed = await sealRatchetEnvelope(room.secretB64, room.mailboxId, this.myDeviceId, room.ratchetSend, payload);
      room.ratchetSend = sealed.nextState;
      return sealed.blob;
    });
    await this.persistVault();
    await this.deliverSealedBlob(room, blob, { silent: true });
  }

  async setRoomBackgroundColor(roomId: string, slot: 'top' | 'bottom', colorHex: string) {
    const bg: RoomBgConfig | null = colorHex ? { kind: 'color', value: colorHex } : null;
    await this.applyAndBroadcastRoomBg(roomId, slot, bg);
  }

  async setRoomBackgroundPhoto(roomId: string, slot: 'top' | 'bottom', file: File) {
    if (!file) return;
    try {
      const comp = await compressImageToDataUrl(file, 1200, 0.78);
      await this.applyAndBroadcastRoomBg(roomId, slot, { kind: 'photo', value: comp.dataUrl });
    } catch {
      this.showToast('배경 사진을 불러오지 못했습니다');
    }
  }

  private async applyAndBroadcastRoomBg(roomId: string, slot: 'top' | 'bottom', bg: RoomBgConfig | null) {
    if (this.isPcMirrorMode) {
      if (!this.pcLinked || !this.mirrorAesKey || !this.mirrorSid) return;
      this.touchPcActivity();
      const target = this.pcRooms.find((r) => r.id === roomId);
      if (target) {
        if (slot === 'top') target.topBg = bg;
        else target.bottomBg = bg;
        this.pcRooms = [...this.pcRooms];
      }
      const cipher = await encryptJson(this.mirrorAesKey, { cmd: 'theme', roomId, slot, bg });
      await fetch(this.apiUrl('/api/mirror/send'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sid: this.mirrorSid, to: 'phone', cipher }),
      }).catch(() => {});
      return;
    }

    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) return;
    if (slot === 'top') room.topBg = bg;
    else room.bottomBg = bg;
    this.rooms = [...this.rooms];
    const slotLabel = slot === 'top' ? '상단 배경' : '하단 배경';
    this.showToast(bg ? `${slotLabel}이 적용되었습니다` : `${slotLabel}이 초기화되었습니다`);
    if (room.isSelf) {
      await this.persistVault();
      return;
    }

    const blob = await this.enqueueRoomSend(room.id, async () => {
      const nextSeq = room.sendSeq + 1;
      const payload = await buildHashChainedPayload(nextSeq, room.lastHash, `theme:${slot}`, 'theme', {
        senderId: this.myDeviceId,
        senderName: this.myAlias || '나',
        bgSlot: slot,
        bg,
      });
      room.sendSeq = nextSeq;
      room.lastHash = payload.msgHash;
      const sealed = await sealRatchetEnvelope(room.secretB64, room.mailboxId, this.myDeviceId, room.ratchetSend, payload);
      room.ratchetSend = sealed.nextState;
      return sealed.blob;
    });
    await this.persistVault();
    await this.deliverSealedBlob(room, blob, { silent: true });
  }

  async setBackgroundPhoto(file: File) {
    if (this.isPcMirrorMode) return;
    try {
      const { dataUrl } = await compressImageToDataUrl(file, 1600, 0.88);
      await this.setBackgroundPhotoFromDataUrl(dataUrl);
      this.showToast('사진이 상단에 올라갔습니다');
    } catch {
      this.showToast('사진을 불러오지 못했습니다');
    }
  }

  async setBackgroundPhotoFromDataUrl(dataUrl: string) {
    if (this.isPcMirrorMode || !dataUrl) return;
    this.bgPhoto = { dataUrl, panX: 0, panY: 0, scale: 1 };
    try {
      const { key } = await this.ensureVaultKey();
      await idbSet(BG_PHOTO_IDB_KEY, await encryptJson(key, this.bgPhoto));
    } catch {}
  }

  openPhotoLightbox(file: TalkFilePayload) {
    if (!file?.dataB64) return;
    this.lightboxPhoto = {
      file,
      dataUrl: `data:${file.mime || 'image/jpeg'};base64,${file.dataB64}`,
    };
  }

  openBgPhotoLightbox() {
    if (!this.bgPhoto?.dataUrl) return;
    const parts = this.bgPhoto.dataUrl.split(',');
    const mimeMatch = (parts[0] || '').match(/data:([^;]+)/);
    const mime = mimeMatch?.[1] || 'image/jpeg';
    const dataB64 = parts[1] || '';
    const size = Math.round((dataB64.length * 3) / 4);
    this.lightboxPhoto = {
      file: { name: 'GroundTalk_photo.jpg', mime, size, dataB64 },
      dataUrl: this.bgPhoto.dataUrl,
    };
  }

  closePhotoLightbox() {
    this.lightboxPhoto = null;
  }

  async checkPersistentUpdateStatus() {
    if (!this.isNativeApk || this.isPcMirrorMode) return;
    const native = this.getNative();
    const pendingVer = native?.getPendingUpdateVersion?.() || '';
    if (pendingVer) {
      this.apkUpdateVersion = pendingVer;
    }
    const localCode = native?.getAppVersionCode ? Number(native.getAppVersionCode()) : 310;
    try {
      const r = await fetch(`${RELAY_DISCOVERY_URL}?_t=${Date.now()}`, { cache: 'no-store' });
      if (!r.ok) return;
      const cfg = await r.json() as { version?: string; apkVersionCode?: number; apkUrl?: string };
      const remoteCode = Number(cfg?.apkVersionCode || 0);
      if (remoteCode > localCode) {
        this.apkUpdateVersion = String(cfg?.version || '최신');
        if (cfg?.apkUrl) this.apkUpdateUrl = String(cfg.apkUrl);
      } else if (remoteCode > 0 && localCode >= remoteCode) {
        this.apkUpdateVersion = '';
        this.apkUpdateUrl = '';
        this.otaReadyVersion = '';
      }
    } catch {}
  }

  confirmPendingPcLink() {
    const code = this.pendingPcLinkCode;
    if (!code) return;
    const hasLocked = this.rooms.some((r) => r.biometricLock);
    if (hasLocked && this.canUseBiometric && this.getNative()?.authenticateBiometric) {
      this.pendingBioAction = 'confirm_pc_link';
      this.getNative()?.authenticateBiometric?.('PC 연결 본인 확인');
      return;
    }
    this.pendingPcLinkCode = null;
    this.linkPcByCode(code);
  }

  cancelPendingPcLink() {
    this.pendingPcLinkCode = null;
  }

  applyAutoUpdate() {
    const native = this.getNative();
    if (this.apkUpdateVersion) {
      const launched = Boolean(native?.installDownloadedUpdate?.());
      if (launched) return;
      if (this.apkUpdateUrl && (/^https:\/\//i.test(this.apkUpdateUrl) || /^http:\/\/127\.0\.0\.1(?::\d+)?\//i.test(this.apkUpdateUrl))) {
        try { window.location.href = this.apkUpdateUrl; } catch {}
        return;
      }
      this.showToast('업데이트 파일을 준비 중입니다. 잠시 후 다시 눌러주세요');
      this.checkPersistentUpdateStatus().catch(() => {});
      return;
    }
    if (this.otaReadyVersion) {
      this.otaReadyVersion = '';
      if (native?.reloadApp) native.reloadApp();
      else window.location.reload();
    }
  }

  updateBackgroundPhotoTransform(panX: number, panY: number, scale: number, persist: boolean) {
    if (!this.bgPhoto) return;
    this.bgPhoto = { ...this.bgPhoto, panX, panY, scale };
    if (persist && !this.isPcMirrorMode) {
      this.ensureVaultKey()
        .then(({ key }) => encryptJson(key, this.bgPhoto))
        .then((b) => idbSet(BG_PHOTO_IDB_KEY, b))
        .catch(() => {});
    }
  }

  async clearBackgroundPhoto() {
    this.bgPhoto = null;
    await idbDel(BG_PHOTO_IDB_KEY);
  }

  selectRoom(roomId: string) {
    if (this.isPcMirrorMode) {
      this.pcActiveRoomId = roomId;
      return;
    }
    this.activeRoomId = roomId;
    this.getNative()?.clearRoomNotification?.(roomId);
    if (!this.isNativeApk && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try { Notification.requestPermission().catch(() => {}); } catch {}
    }
    const r = this.rooms.find((x) => x.id === roomId);
    if (r && r.unread > 0) {
      // Measure how quickly I opened & read this room's latest unread peer message!
      const unreadPeerMsgs = r.messages.filter((m) => m.sender === 'peer').slice(-Math.min(5, r.unread));
      if (unreadPeerMsgs.length > 0) {
        const delayMs = Date.now() - unreadPeerMsgs[unreadPeerMsgs.length - 1].ts;
        this.recordRoomReadInterval(r, delayMs);
      }
      r.unread = 0;
      this.resortRooms();
      this.persistVault().catch(() => {});
    }
    if (r && !r.isSelf) {
      this.sendReadReceiptsForRoom(r).catch(() => {});
    }
  }

  private async sendReceiptPacket(room: TalkRoom, rcptType: 'delivered' | 'read', ids: string[]) {
    if (this.isPcMirrorMode || room.isSelf || !room.secretB64 || !room.mailboxId || ids.length === 0) return;
    const batch = ids.slice(-32);
    const blob = await this.enqueueRoomSend(room.id, async () => {
      const nextSeq = (room.sendSeq || 0) + 1;
      room.sendSeq = nextSeq;
      const payload = await buildHashChainedPayload(nextSeq, room.lastHash, `rcpt:${rcptType}`, 'receipt', {
        senderId: this.myDeviceId,
        senderName: this.myAlias || '나',
        rcptType,
        rcptIds: batch,
      });
      const sealed = await sealRatchetEnvelope(room.secretB64, room.mailboxId, this.myDeviceId, room.ratchetSend, payload);
      room.ratchetSend = sealed.nextState;
      room.lastHash = payload.msgHash;
      return sealed.blob;
    });
    this.schedulePersistVault();
    await this.deliverSealedBlob(room, blob, { silent: true });
  }

  async sendReadReceiptsForRoom(room: TalkRoom) {
    if (this.isPcMirrorMode || room.isSelf) return;
    const toAck: string[] = [];
    for (const m of room.messages.slice(-40)) {
      if (m.sender === 'peer' && m.id && !this.ackedReadIds.has(m.id)) {
        this.ackedReadIds.add(m.id);
        this.ackedDeliveredIds.add(m.id);
        toAck.push(m.id);
      }
    }
    if (toAck.length > 0) {
      await this.sendReceiptPacket(room, 'read', toAck);
    }
  }

  /* ── Real-Time Event-Driven Multiplexed Long-Poll (Zero Cloudflare Buffering) ── */
  private connectAllMailboxes() {
    if (this.isPcMirrorMode) return;
    this.mailboxWaitAbort?.abort();
    this.mailboxWaitAbort = null;
    const gen = ++this.mailboxWaitGen;
    const activeIds = this.rooms.map((r) => r.mailboxId).filter(Boolean);
    if (activeIds.length === 0) return;

    const runLoop = async () => {
      let consecutiveFails = 0;
      while (gen === this.mailboxWaitGen) {
        const ids = Array.from(new Set(this.rooms.map((r) => r.mailboxId).filter(Boolean)));
        if (ids.length === 0) return;
        const ac = new AbortController();
        this.mailboxWaitAbort = ac;
        try {
          const sinceParts: string[] = [];
          for (const mbId of ids) {
            const cur = this.mailboxCursor.get(mbId);
            if (cur !== undefined && cur > 0) sinceParts.push(`${mbId}:${cur}`);
          }
          const needLegacySeen = sinceParts.length < ids.length;
          // Always send recent seen IDs (32 when cursor active, 64 otherwise) so server restart epoch resets never replay duplicates!
          const seenParam = this.seenBlobIds.slice(needLegacySeen ? -64 : -32).join(',');
          const sinceParam = sinceParts.join(',');
          const qs = `ids=${encodeURIComponent(ids.join(','))}&fg=1${sinceParam ? `&since=${encodeURIComponent(sinceParam)}` : ''}${seenParam ? `&seen=${encodeURIComponent(seenParam)}` : ''}`;
          // 28s client timeout prevents half-open TCP hangs on Wi-Fi <-> 5G handoff (server returns at 20s)
          const waitTimer = setTimeout(() => ac.abort(), 28_000);
          let res: Response;
          try {
            res = await fetch(this.apiUrl(`/api/mailbox/wait?${qs}`), {
              cache: 'no-store',
              signal: ac.signal,
            });
          } finally {
            clearTimeout(waitTimer);
          }
          if (gen !== this.mailboxWaitGen) return;
          if (res.ok) {
            consecutiveFails = 0;
            this.relayOnline = true;
            const d = await res.json() as { ok: boolean; epoch?: number; items?: Record<string, Array<{ id: string; seq?: number; blob: string }>> };
            if (typeof d?.epoch === 'number' && d.epoch > 0) {
              if (this.serverBootEpoch && this.serverBootEpoch !== d.epoch) {
                this.mailboxCursor.clear();
              }
              this.serverBootEpoch = d.epoch;
            }
            if (d?.ok && d.items) {
              for (const [mbId, list] of Object.entries(d.items)) {
                const room = this.rooms.find((r) => r.mailboxId === mbId);
                if (!room) continue;
                let maxSeq = this.mailboxCursor.get(mbId) || 0;
                for (const item of list) {
                  if (typeof item.seq === 'number' && item.seq > maxSeq) maxSeq = item.seq;
                  const isEph = isLiveTelemetryBlob(item.blob);
                  this.rememberSeenBlob(item.id, isEph);
                  this.enqueueRoomRecv(room.id, () => this.handleIncomingBlob(room.id, item.blob, 'relay')).catch(() => {});
                }
                if (maxSeq > 0) this.mailboxCursor.set(mbId, maxSeq);
              }
            }
          } else {
            consecutiveFails += 1;
            if (consecutiveFails >= 2) await this.discoverLiveRelay();
            await new Promise((r) => setTimeout(r, 1500));
          }
        } catch (e) {
          if (gen !== this.mailboxWaitGen) return;
          if ((e as Error)?.name !== 'AbortError') {
            consecutiveFails += 1;
            if (consecutiveFails >= 2) await this.discoverLiveRelay();
            await new Promise((r) => setTimeout(r, 1800));
          }
        }
      }
    };
    runLoop();
  }

  private async handleIncomingBlob(roomId: string, blob: string, source: 'local' | 'relay' = 'relay') {
    if (!blob) return;
    // Synchronous 0.001ms multi-path race deduplication (BEFORE first await -> zero double decrypt/render/vibrate!)
    const sig = `${roomId}:${blob.length}:${blob.slice(0, 64)}:${blob.slice(-32)}`;
    if (this.processedBlobSigSet.has(sig)) return;
    this.processedBlobSigSet.add(sig);
    this.processedBlobSigs.push(sig);
    if (this.processedBlobSigs.length > 256) {
      const old = this.processedBlobSigs.shift();
      if (old) this.processedBlobSigSet.delete(old);
    }

    const room = this.rooms.find((r) => r.id === roomId);
    if (!room || !room.secretB64) return;

    // Fast-path: Hardened GTL.2. (Ephemeral PFS + Padded + Hidden senderId + 64-frame Replay Bitmap) with legacy GTL. OTA fallback
    if (isLiveTelemetryBlob(blob)) {
      let live: LiveTelemetryPayload | null = null;
      const v2Sid = parseLiveV2SessionId(blob);
      if (v2Sid) {
        const sess = this.peerLiveSessions.get(v2Sid);
        if (!sess || sess.roomId !== roomId) {
          // COM-H3: Late-joiner auto-heal — request broadcaster to re-announce current PFS live_key immediately!
          const reqKey = `${roomId}:${v2Sid}`;
          const lastReq = this.lastLiveKeyReqAt.get(reqKey) || 0;
          if (Date.now() - lastReq > 10_000) {
            this.lastLiveKeyReqAt.set(reqKey, Date.now());
            this.requestPeerLiveKey(room, v2Sid).catch(() => {});
          }
          return;
        }
        sess.lastUsedAt = Date.now();
        live = await openLiveFrameV2(sess.keyB64, room.mailboxId, blob, sess.replayWin);
      } else {
        live = await openLiveFrame(room.secretB64, room.mailboxId, blob);
      }
      if (!live || live.senderId === this.myDeviceId) return;
      if (source === 'relay') this.roomRelayRxAt.set(roomId, Date.now());
      const key = `${roomId}:${live.senderId}`;
      const now = live.ts || Date.now();
      const prev: LivePeerState = this.livePeers[key] || {
        roomId,
        senderId: live.senderId,
        senderName: live.senderName || room.name,
        pubCam: false,
        pubAud: false,
        pubGps: false,
        lastCamTs: 0,
        lastAudTs: 0,
        lastGpsTs: 0,
        subCam: false,
        subAud: false,
        subGps: false,
        frameDataUrl: '',
        voiceLevel: 0,
        loc: null,
      };
      const next: LivePeerState = { ...prev, senderName: live.senderName || prev.senderName };
      if (live.kind === 'live_stop') {
        if (live.media === 'cam' || live.media === 'all') { next.pubCam = false; next.frameDataUrl = ''; }
        if (live.media === 'gps' || live.media === 'all') { next.pubGps = false; next.loc = null; }
        if (live.media === 'aud' || live.media === 'all') { next.pubAud = false; next.voiceLevel = 0; }
        this.livePeers = { ...this.livePeers, [key]: next };
        if (!this.hasAnyEnabledAudioInAnyRoom()) {
          this.liveAudioStartedAt = 0;
          this.getNative()?.setVoiceAudioMode?.('off');
        }
        return;
      }
      if (live.kind === 'live_cam' && live.frameB64) {
        next.pubCam = true;
        next.lastCamTs = now;
        next.frameDataUrl = `data:${live.mime || 'image/jpeg'};base64,${live.frameB64}`;
        this.livePeers = { ...this.livePeers, [key]: next };
      } else if (live.kind === 'live_loc' && typeof live.lat === 'number' && typeof live.lon === 'number') {
        next.pubGps = true;
        next.lastGpsTs = now;
        next.loc = {
          lat: live.lat,
          lon: live.lon,
          acc: live.acc || 0,
          speed: live.speed ?? null,
          heading: live.heading ?? null,
          ts: now,
        };
        this.livePeers = { ...this.livePeers, [key]: next };
      } else if (live.kind === 'live_aud' && live.audB64) {
        next.pubAud = true;
        next.lastAudTs = now;
        next.voiceLevel = typeof live.rms === 'number' ? live.rms : 0.4;
        this.livePeers = { ...this.livePeers, [key]: next };
        // Pure Enable Signal: ONLY play audio for peers whose subAud enable toggle is ON!
        if (next.subAud) {
          if (!this.liveAudioStartedAt) {
            this.liveAudioStartedAt = Date.now();
            this.getNative()?.setVoiceAudioMode?.(this.liveAudioMode || 'speaker');
          }
          this.playPeerRawAudio(live.senderId, live.audB64, live.sr || 12000);
        }
      }
      return;
    }

    const opened = await openRatchetEnvelope<TalkWirePayload>(room.secretB64, room.mailboxId, room.ratchetRecv, blob);
    if (!opened) return;
    const { payload, senderId, nextRecvState } = opened;
    const okHash = await verifyHashChainedPayload(payload);
    if (!okHash) return;

    if (payload.senderId && payload.senderId === this.myDeviceId) return;
    if (source === 'relay') this.roomRelayRxAt.set(roomId, Date.now());

    if (senderId && nextRecvState) {
      room.ratchetRecv = { ...(room.ratchetRecv || {}), [senderId]: nextRecvState };
    }

    // COM-H3: Late-joiner live_key request — re-announce current PFS session key immediately!
    if (payload.kind === 'live_key_req') {
      room.lastHash = payload.msgHash;
      if (this.myLiveSession && this.myLiveSession.roomId === roomId) {
        this.announceLiveKeyControl(room, this.myLiveSession.lsid, this.myLiveSession.keyB64, false).catch(() => {});
      }
      this.schedulePersistVault();
      return;
    }

    // SEC-C3: Post-Compromise Security (PCS) DH Epoch Rotation — mix fresh ephemeral ECDH pub entropy into peer chain!
    if (payload.kind === 'dh_ratchet' && payload.dhEpoch && payload.dhPubB64 && senderId) {
      room.lastHash = payload.msgHash;
      const curState = room.ratchetRecv?.[senderId];
      const nextCk = await deriveEpochChainKeyB64(
        room.secretB64,
        senderId,
        curState?.ckB64 || '',
        payload.dhPubB64,
        payload.dhEpoch
      );
      room.ratchetRecv = {
        ...(room.ratchetRecv || {}),
        [senderId]: { seq: 0, ckB64: nextCk, epoch: payload.dhEpoch, skipped: {} },
      };
      this.schedulePersistVault();
      return;
    }

    // Ephemeral RAM-Only Live PFS Session Key Distribution / Revocation (ZERO disk storage, ZERO false alerts!)
    if (payload.kind === 'live_key' && payload.liveSid) {
      room.lastHash = payload.msgHash;
      if (payload.liveRevoke) {
        this.peerLiveSessions.delete(payload.liveSid);
        purgeLiveKeyCache(payload.liveSid);
      } else if (payload.liveKeyB64) {
        if (this.peerLiveSessions.size >= 32) {
          const oldest = this.peerLiveSessions.keys().next().value;
          if (oldest) {
            this.peerLiveSessions.delete(oldest);
            purgeLiveKeyCache(oldest);
          }
        }
        this.peerLiveSessions.set(payload.liveSid, {
          roomId,
          lsid: payload.liveSid,
          keyB64: payload.liveKeyB64,
          senderId: payload.senderId || senderId || '',
          replayWin: createLiveReplayWindow(),
          lastUsedAt: Date.now(),
        });
      }
      this.schedulePersistVault();
      return;
    }

    if (payload.kind === 'ttl') {
      const nextTtl = payload.ttlMs && payload.ttlMs > 0 ? payload.ttlMs : 0;
      room.ttlMs = nextTtl;
      room.lastHash = payload.msgHash;
      this.rooms = [...this.rooms];
      this.showToast(nextTtl > 0 ? `${room.name}: 자동 소거 ${formatTtlLabel(nextTtl)}` : `${room.name}: 자동 소거 꺼짐`);
      await this.persistVault();
      return;
    }

    if (payload.kind === 'theme' && payload.bgSlot) {
      const safeBg = sanitizeRoomBgConfig(payload.bg);
      if (payload.bgSlot === 'top') room.topBg = safeBg;
      else room.bottomBg = safeBg;
      room.lastHash = payload.msgHash;
      this.rooms = [...this.rooms];
      const slotLabel = payload.bgSlot === 'top' ? '상단 배경' : '하단 배경';
      const who = payload.senderName && payload.senderName !== '나' ? `${payload.senderName}님이 ` : '';
      this.showToast(`${who}${slotLabel}을 변경했습니다`);
      await this.persistVault();
      return;
    }

    if (payload.kind === 'room_fork' && payload.forkSecretB64 && payload.forkMailboxId) {
      room.lastHash = payload.msgHash;
      const forkName = (payload.forkRoomName || `${room.name} 그룹`).slice(0, 24);
      const genesisHash = await sha256Hex(`GT_ROOM_GEN:${payload.forkSecretB64}`);
      const existing = this.rooms.find((r) => r.mailboxId === payload.forkMailboxId);
      if (!existing) {
        const id = `rm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const cloned: TalkRoom = {
          id,
          name: forkName,
          secretB64: payload.forkSecretB64,
          mailboxId: payload.forkMailboxId,
          safetyCode: payload.forkSafetyCode || '000 000',
          sendSeq: 0,
          lastHash: genesisHash,
          updatedAt: Date.now(),
          unread: 1,
          ttlMs: 0,
          biometricLock: false,
          messages: [],
        };
        this.rooms = [cloned, ...this.rooms];
        this.syncNativeMailboxWatch();
        this.connectAllMailboxes();
        await this.persistVault();
        this.showToast(`'${forkName}' 단체방이 생성되었습니다`, 3600);
        this.notifyPeerMessage(cloned, { ...payload, text: `${payload.senderName || room.name}님이 새 단체방을 복제했습니다` });
      }
      return;
    }

    // TCP-Style E2E Delivery & Read Receipts (delivered -> read + subtle read notification!)
    if (payload.kind === 'receipt' && payload.rcptType && Array.isArray(payload.rcptIds) && payload.rcptIds.length > 0) {
      room.lastHash = payload.msgHash;
      const who = (payload.senderName && payload.senderName !== '나' ? payload.senderName : room.name) || '상대방';
      const idSet = new Set(payload.rcptIds);
      let newlyDelivered = 0;
      let newlyRead = 0;
      room.messages = room.messages.map((m) => {
        if (m.sender !== 'me' || !idSet.has(m.id)) return m;
        const del = Array.isArray(m.deliveredBy) ? [...m.deliveredBy] : [];
        const rd = Array.isArray(m.readBy) ? [...m.readBy] : [];
        if (!del.includes(who)) {
          del.push(who);
          newlyDelivered += 1;
        }
        if (payload.rcptType === 'read' && !rd.includes(who)) {
          rd.push(who);
          newlyRead += 1;
          this.recordRoomReadInterval(room, Date.now() - m.ts);
        }
        return { ...m, deliveredBy: del, readBy: rd };
      });
      if (newlyDelivered > 0 || newlyRead > 0) {
        this.resortRooms();
        this.schedulePersistVault();
        if (this.mirrorLinked) this.pushSnapshotToPc().catch(() => {});
        if (newlyRead > 0) {
          this.getNative()?.vibrateTap?.();
          this.showToast(`✓✓ ${who}님이 읽었습니다`, 2400);
        } else if (newlyDelivered > 0 && this.activeRoomId === room.id && this.isChatViewOpen) {
          this.showToast(`✓ ${who}님에게 도착했습니다`, 1800);
        }
      }
      return;
    }

    if (room.messages.some((m) => m.id === payload.id)) return;

    const expiresAt = room.ttlMs && room.ttlMs > 0 ? Date.now() + room.ttlMs : undefined;
    room.lastHash = payload.msgHash;
    room.updatedAt = payload.ts;
    const viewingThisRoom = !this.appInBackground && this.isChatViewOpen && this.activeRoomId === room.id;
    if (!viewingThisRoom) room.unread += 1;
    const incomingMsg: TalkMessage = {
      id: payload.id,
      sender: 'peer',
      senderId: payload.senderId,
      senderName: payload.senderName || room.name,
      text: payload.text,
      trText: payload.trText,
      trLang: payload.trLang,
      stickerId: payload.stickerId,
      file: payload.file,
      ts: payload.ts,
      seq: payload.seq,
      msgHash: payload.msgHash,
      prevHash: payload.prevHash,
      expiresAt,
    };
    room.messages = [...room.messages, incomingMsg];
    // Re-sort room cleanly by Importance (or Recency) — NEVER block render/wait-loop on IndexedDB flush!
    this.resortRooms();
    this.notifyPeerMessage(room, payload);
    // TCP-Style Automatic Receipt ACK: send 'read' immediately if actively viewing this room, else 'delivered'!
    if (!room.isSelf && payload.id) {
      if (viewingThisRoom && !this.ackedReadIds.has(payload.id)) {
        this.ackedReadIds.add(payload.id);
        this.ackedDeliveredIds.add(payload.id);
        this.sendReceiptPacket(room, 'read', [payload.id]).catch(() => {});
      } else if (!this.ackedDeliveredIds.has(payload.id)) {
        this.ackedDeliveredIds.add(payload.id);
        this.sendReceiptPacket(room, 'delivered', [payload.id]).catch(() => {});
      }
    }
    // Auto-translate incoming foreign message into myLang when peerLang is active and not yet translated into myLang
    if (
      !room.isSelf &&
      room.peerLang &&
      room.peerLang !== this.myLang &&
      payload.text &&
      !payload.stickerId &&
      !payload.file &&
      payload.trLang !== this.myLang
    ) {
      const targetMsgId = payload.id;
      this.translateText(payload.text, 'auto', this.myLang).then((tr) => {
        if (!tr || tr.toLowerCase() === payload.text.trim().toLowerCase()) return;
        const rm = this.rooms.find((r) => r.id === room.id);
        if (rm) {
          rm.messages = rm.messages.map((m) =>
            m.id === targetMsgId ? { ...m, trText: tr, trLang: this.myLang, trPending: false } : m
          );
          this.rooms = [...this.rooms];
          this.schedulePersistVault();
          if (this.mirrorLinked) this.pushSnapshotToPc().catch(() => {});
        }
      }).catch(() => {});
    }
    this.schedulePersistVault();
  }

  upsertSelfStreamMessage(
    roomId: string,
    msgId: string,
    text: string,
    senderName = 'agy',
    persistNow = false
  ): string {
    const room = this.rooms.find((r) => r.id === roomId && r.isSelf);
    if (!room) return msgId;
    const nowTs = Date.now();
    const idx = room.messages.findIndex((m) => m.id === msgId);
    if (idx >= 0) {
      const nextMsgs = [...room.messages];
      nextMsgs[idx] = { ...nextMsgs[idx], text, senderName, ts: nowTs, ephemeralProgress: !persistNow };
      room.messages = nextMsgs;
    } else {
      room.sendSeq += 1;
      room.messages = [
        ...room.messages,
        {
          id: msgId,
          sender: 'peer',
          senderId: 'agy_auto',
          senderName,
          text,
          ts: nowTs,
          seq: room.sendSeq,
          msgHash: '',
          prevHash: room.lastHash,
          ephemeralProgress: !persistNow,
        },
      ];
    }
    room.updatedAt = nowTs;
    this.rooms = [...this.rooms];
    if (persistNow) {
      this.schedulePersistVault();
      if (this.mirrorLinked) this.pushSnapshotToPc().catch(() => {});
    }
    return msgId;
  }

  addSelfSummaryPhoto(roomId: string, filePayload: TalkFilePayload, senderName = 'agy'): string {
    const room = this.rooms.find((r) => r.id === roomId && r.isSelf);
    if (!room) return '';
    const nowTs = Date.now();
    const id = `flow_${nowTs}_${Math.random().toString(36).slice(2, 6)}`;
    room.sendSeq += 1;
    room.updatedAt = nowTs;
    room.messages = [
      ...room.messages,
      {
        id,
        sender: 'peer',
        senderId: 'agy_auto',
        senderName,
        text: `진행 흐름 요약 (${senderName})`,
        file: filePayload,
        ts: nowTs,
        seq: room.sendSeq,
        msgHash: '',
        prevHash: room.lastHash,
      },
    ];
    this.rooms = [...this.rooms];
    this.schedulePersistVault();
    if (this.mirrorLinked) this.pushSnapshotToPc().catch(() => {});
    return id;
  }

  async sendMessage(rawText: string, targetRoomId?: string, stickerId?: string) {
    const text = rawText.trim();
    if (!text && !stickerId) return;

    if (this.isPcMirrorMode) {
      if (!this.pcLinked || !this.mirrorAesKey || !this.mirrorSid) return;
      this.touchPcActivity();
      const rid = targetRoomId || this.pcActiveRoomId;
      const cipher = await encryptJson(this.mirrorAesKey, { cmd: 'send', roomId: rid, text, stickerId });
      await fetch(this.apiUrl('/api/mirror/send'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sid: this.mirrorSid, to: 'phone', cipher }),
      });
      return;
    }

    const room = this.rooms.find((r) => r.id === (targetRoomId || this.activeRoomId));
    if (!room) return;

    // 0-ms Optimistic Frame-0 Render: show bubble immediately BEFORE async crypto & IndexedDB!
    const kind = stickerId ? 'sticker' : 'msg';
    const nowTs = Date.now();
    const tempId = bytesToB64u(crypto.getRandomValues(new Uint8Array(8)));
    const expiresAt = room.ttlMs && room.ttlMs > 0 ? nowTs + room.ttlMs : undefined;
    room.updatedAt = nowTs;
    const willTranslate = Boolean(room.peerLang && room.peerLang !== this.myLang && text && !stickerId);
    const optimisticMsg: TalkMessage = {
      id: tempId,
      sender: 'me',
      senderId: this.myDeviceId,
      senderName: this.myAlias || '나',
      text,
      trPending: willTranslate,
      trLang: willTranslate ? room.peerLang : undefined,
      stickerId,
      ts: nowTs,
      seq: room.sendSeq + 1,
      msgHash: '',
      prevHash: room.lastHash,
      expiresAt,
      sendState: room.isSelf ? undefined : 'sending',
    };
    room.messages = [...room.messages, optimisticMsg];
    this.resortRooms();

    // Self Note Room: 100% local StrongBox-encrypted vault + Solo Travel Translator!
    if (room.isSelf) {
      room.sendSeq += 1;
      this.schedulePersistVault();
      if (this.mirrorLinked) this.pushSnapshotToPc().catch(() => {});
      if (willTranslate && room.peerLang) {
        const targetLang = room.peerLang;
        this.translateText(text, this.myLang, targetLang).then((tr) => {
          const rm = this.rooms.find((r) => r.id === room.id);
          if (!rm) return;
          if (!tr) {
            rm.messages = rm.messages.map((m) => (m.id === tempId ? { ...m, trPending: false } : m));
            this.rooms = [...this.rooms];
            this.showToast('번역 실패 · 인터넷 연결을 확인해 주세요');
            return;
          }
          rm.messages = rm.messages.map((m) =>
            m.id === tempId ? { ...m, trText: tr, trLang: targetLang, trPending: false } : m
          );
          this.rooms = [...this.rooms];
          this.schedulePersistVault();
          if (this.mirrorLinked) this.pushSnapshotToPc().catch(() => {});
        }).catch(() => {
          const rm = this.rooms.find((r) => r.id === room.id);
          if (rm) {
            rm.messages = rm.messages.map((m) => (m.id === tempId ? { ...m, trPending: false } : m));
            this.rooms = [...this.rooms];
          }
        });
      }
      return;
    }

    let trText: string | undefined;
    let trLang: string | undefined;
    if (willTranslate && room.peerLang) {
      const tr = await this.translateText(text, this.myLang, room.peerLang);
      if (tr && tr.toLowerCase() !== text.toLowerCase()) {
        trText = tr;
        trLang = room.peerLang;
      }
    }

    const { payload, blob } = await this.enqueueRoomSend(room.id, async () => {
      const nextSeq = (room.sendSeq || 0) + 1;
      room.sendSeq = nextSeq;
      const p = await buildHashChainedPayload(nextSeq, room.lastHash, text, kind, {
        senderId: this.myDeviceId,
        senderName: this.myAlias || '나',
        trText,
        trLang,
        stickerId,
      });
      const rmLive = this.rooms.find((r) => r.id === room.id);
      if (rmLive) {
        rmLive.messages = rmLive.messages.map((m) =>
          m.id === tempId
            ? { ...m, id: p.id, seq: nextSeq, ts: p.ts, msgHash: p.msgHash, trText, trLang, trPending: false }
            : m
        );
        rmLive.lastHash = p.msgHash;
        this.rooms = [...this.rooms];
      } else {
        room.lastHash = p.msgHash;
      }
      const sealed = await sealRatchetEnvelope(room.secretB64, room.mailboxId, this.myDeviceId, room.ratchetSend, p);
      room.ratchetSend = sealed.nextState;
      return { payload: p, blob: sealed.blob };
    });

    // COM-C5: Persist ratchetSend BEFORE network transmit so a sudden crash NEVER reuses seq!
    await this.persistVault().catch(() => {});
    // SEC-C3: Automatic Post-Compromise Security (PCS) DH Epoch Rotation every 32 sent messages!
    if (room.ratchetSend && room.ratchetSend.seq > 0 && room.ratchetSend.seq % 32 === 0) {
      this.rotateRoomDhRatchetEpoch(room).catch(() => {});
    }
    // Fire 3-path race (Real-ACK LAN TCP + Multi-Peer BLE + Blind Relay) & report HONEST delivery status!
    this.deliverSealedBlob(room, blob).then(({ lanSent, bleSent, relayOk }) => {
      const retryKey = `${room.id}:${payload.id}`;
      if (relayOk) {
        this.pendingRetries.delete(retryKey);
        this.setMessageSendState(room.id, payload.id, 'relay_ok');
      } else if (lanSent || bleSent) {
        this.pendingRetries.delete(retryKey);
        this.setMessageSendState(room.id, payload.id, 'local_ok');
      } else {
        this.pendingRetries.set(retryKey, { roomId: room.id, msgId: payload.id, blob });
        this.setMessageSendState(room.id, payload.id, 'failed');
        this.showToast('전송 실패 · 네트워크를 확인해 주세요', 3200);
      }
    }).catch(() => {
      const retryKey = `${room.id}:${payload.id}`;
      this.pendingRetries.set(retryKey, { roomId: room.id, msgId: payload.id, blob });
      this.setMessageSendState(room.id, payload.id, 'failed');
      this.showToast('전송 실패 · 네트워크를 확인해 주세요', 3200);
    });
  }

  async translateText(text: string, from: string, to: string): Promise<string | null> {
    const clean = text.trim();
    if (!clean || !to || from === to) return null;
    const ck = `${from || 'auto'}|${to}|${clean}`;
    const hit = this.clientTranslateCache.get(ck);
    if (hit) return hit;
    let out: string | null = null;
    // Anonymous Zero-Log NMT Proxy ONLY (/api/translate, 4.5s timeout — NEVER leaks victim IP directly to 3rd parties!)
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 4500);
    try {
      const r = await fetch(this.apiUrl('/api/translate'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clean.slice(0, 2000), from: from || 'auto', to }),
        signal: ac.signal,
      });
      if (r.ok) {
        const d = (await r.json()) as { ok?: boolean; translated?: string };
        if (d?.ok && d.translated) out = d.translated.trim();
      }
    } catch {}
    finally {
      clearTimeout(timer);
    }
    if (out) {
      if (this.clientTranslateCache.size >= 64) {
        const oldest = this.clientTranslateCache.keys().next().value;
        if (oldest) this.clientTranslateCache.delete(oldest);
      }
      this.clientTranslateCache.set(ck, out);
    }
    return out;
  }

  speakTranslatedText(text: string, langCode?: string) {
    const clean = text.trim();
    if (!clean) return;
    const spec = getPeerLangSpec(langCode);
    const bcp47 = spec?.bcp47 || langCode || 'en-US';
    // 1. Primary on Android APK: Native android.speech.tts.TextToSpeech (works reliably in WebView!)
    const native = this.getNative();
    if (native?.speakText) {
      try {
        if (native.speakText(clean, bcp47)) return;
      } catch {}
    }
    // 2. Web / PC Chrome fallback: Web Speech API
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(clean);
        u.lang = bcp47;
        u.rate = 0.94;
        window.speechSynthesis.speak(u);
        return;
      } catch {}
    }
    this.showToast('상단 업데이트(v3.19.0)를 적용하면 음성 듣기가 동작합니다', 3000);
  }

  setRoomPeerLang(roomId: string, langCode: string) {
    if (this.isPcMirrorMode) return;
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) return;
    const clean = (langCode || '').trim();
    room.peerLang = clean || undefined;
    this.rooms = [...this.rooms];
    this.schedulePersistVault();
    if (this.mirrorLinked) this.pushSnapshotToPc().catch(() => {});
    const spec = getPeerLangSpec(clean);
    this.showToast(spec ? `${spec.flag} ${spec.label} 자동 번역 켜짐` : '자동 번역 꺼짐');
  }

  private deliverExportedText(filename: string, mime: string, textContent: string, share = false) {
    const bytes = new TextEncoder().encode(textContent);
    const b64 = chunkedBytesToBase64(bytes);
    const native = this.getNative();
    if (share && native?.shareFileBase64) {
      native.shareFileBase64(filename, mime, b64);
      return;
    }
    if (native?.saveFileBase64) {
      const ok = native.saveFileBase64(filename, mime, b64);
      this.showToast(ok ? `다운로드 폴더에 저장됨: ${filename}` : '파일 저장 실패');
      return;
    }
    const blob = new Blob([bytes], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    this.showToast(`저장됨: ${filename}`);
  }

  async exportEncryptedBackup(passphrase: string, roomId?: string, share = false): Promise<boolean> {
    if (this.isPcMirrorMode) return false;
    // SEC-C5: Never silently export biometric-locked rooms from unauthenticated Home bulk backup!
    const allTargets = roomId ? this.rooms.filter((r) => r.id === roomId) : this.rooms;
    const targets = roomId ? allTargets : allTargets.filter((r) => !r.biometricLock);
    const skippedLocked = !roomId ? allTargets.length - targets.length : 0;
    if (targets.length === 0) {
      this.showToast(skippedLocked > 0 ? '지문 잠금 방은 각 방에 입장해 개별 백업해 주세요' : '백업할 대화방이 없습니다');
      return false;
    }
    if (skippedLocked > 0) {
      this.showToast(`지문 잠금 방 ${skippedLocked}개는 보안상 제외하고 백업합니다`, 3000);
    }
    try {
      const payload = {
        schema: 'gt_backup_v1',
        exportedAt: Date.now(),
        alias: this.myAlias || '',
        rooms: targets,
      };
      const sealedText = await sealEncryptedBackup(passphrase, payload);
      const d = new Date();
      const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
      const tag = roomId ? targets[0].name.replace(/[^\w가-힣-]+/g, '_').slice(0, 16) : 'All';
      const filename = `GroundTalk_${tag}_${stamp}.gtbak`;
      this.deliverExportedText(filename, 'application/octet-stream', sealedText, share);
      return true;
    } catch (e) {
      this.showToast(e instanceof Error ? e.message : '암호화 백업 실패');
      return false;
    }
  }

  exportRoomText(roomId: string, share = false) {
    const room = this.isPcMirrorMode
      ? this.pcRooms.find((r) => r.id === roomId)
      : this.rooms.find((r) => r.id === roomId);
    if (!room) return;
    const lines: string[] = [`=== GroundTalk 대화 기록: ${room.name} ===`, ''];
    for (const m of room.messages) {
      const d = new Date(m.ts);
      const ts = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      const who = m.sender === 'me' ? (this.myAlias || '나') : (m.senderName || room.name);
      const body = m.file ? `[첨부: ${m.file.name}]` : m.text;
      lines.push(`[${ts}] ${who}: ${body}`);
      if (m.trText) lines.push(`  (${(m.trLang || '').toUpperCase()}) ${m.trText}`);
    }
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const safeName = room.name.replace(/[^\w가-힣-]+/g, '_').slice(0, 16) || 'chat';
    this.deliverExportedText(`GroundTalk_${safeName}_${stamp}.txt`, 'text/plain; charset=utf-8', lines.join('\n'), share);
  }

  saveMemoTextFile(title: string, content: string) {
    const clean = content.trim();
    if (!clean) return;
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
    const safeTitle = title.replace(/[^\w가-힣-]+/g, '_').slice(0, 24) || 'GroundTalk_Memo';
    this.deliverExportedText(`${safeTitle}_${stamp}.txt`, 'text/plain; charset=utf-8', clean, false);
  }

  async importEncryptedBackup(file: File, passphrase: string): Promise<{ ok: boolean; roomCount: number; msgCount: number }> {
    if (this.isPcMirrorMode) return { ok: false, roomCount: 0, msgCount: 0 };
    try {
      const rawText = await file.text();
      const data = await openEncryptedBackup<{ schema?: string; rooms?: TalkRoom[] }>(passphrase, rawText);
      if (!data || data.schema !== 'gt_backup_v1' || !Array.isArray(data.rooms)) {
        this.showToast('암호가 틀리거나 올바른 백업 파일(.gtbak)이 아닙니다');
        return { ok: false, roomCount: 0, msgCount: 0 };
      }
      let restoredRooms = 0;
      let restoredMsgs = 0;
      const merged = [...this.rooms];
      for (const src of data.rooms) {
        if (!src || !src.id || !Array.isArray(src.messages)) continue;
        const existing = merged.find((r) => (src.isSelf && r.isSelf) || (src.mailboxId && r.mailboxId === src.mailboxId) || r.id === src.id);
        if (existing) {
          const seenIds = new Set(existing.messages.map((m) => m.id));
          let added = 0;
          for (const m of src.messages) {
            if (m && m.id && !seenIds.has(m.id)) {
              existing.messages.push(m);
              seenIds.add(m.id);
              added += 1;
            }
          }
          if (added > 0) {
            existing.messages.sort((a, b) => a.ts - b.ts);
            existing.updatedAt = Math.max(existing.updatedAt || 0, src.updatedAt || 0);
            restoredMsgs += added;
          }
          if (!existing.peerLang && src.peerLang) existing.peerLang = src.peerLang;
        } else {
          merged.push({ ...src, unread: 0 });
          restoredRooms += 1;
          restoredMsgs += src.messages.length;
        }
      }
      merged.sort((a, b) => {
        if (a.isSelf && !b.isSelf) return -1;
        if (!a.isSelf && b.isSelf) return 1;
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      });
      this.rooms = merged;
      await this.persistVault();
      this.syncNativeMailboxWatch();
      this.connectAllMailboxes();
      if (this.mirrorLinked) this.pushSnapshotToPc().catch(() => {});
      this.showToast(`복원 완료 (대화방 +${restoredRooms}, 메시지 +${restoredMsgs})`, 3600);
      return { ok: true, roomCount: restoredRooms, msgCount: restoredMsgs };
    } catch {
      this.showToast('백업 파일 복원 실패');
      return { ok: false, roomCount: 0, msgCount: 0 };
    }
  }

  openFastPhotoPicker(roomId: string): boolean {
    if (this.isPcMirrorMode || !roomId) return false;
    const native = this.getNative();
    if (!native?.openFastPhotoPicker) return false;
    this.markExternalPicker();
    try {
      return Boolean(native.openFastPhotoPicker(roomId));
    } catch {
      return false;
    }
  }

  getRoomStagedAttachments(roomId: string): StagedAttachment[] {
    return this.stagedAttachments.filter((a) => a.roomId === roomId);
  }

  removeStagedAttachment(id: string) {
    this.stagedAttachments = this.stagedAttachments.filter((a) => a.id !== id);
  }

  stagePreparedPhoto(roomId: string, filename: string, mime: string, dataB64: string) {
    if (!roomId || !dataB64) return;
    const size = Math.round((dataB64.length * 3) / 4);
    const id = `stg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const cleanMime = mime || 'image/webp';
    const item: StagedAttachment = {
      id,
      roomId,
      name: filename.slice(0, 80),
      mime: cleanMime,
      size,
      dataB64,
      previewUrl: cleanMime.startsWith('image/') ? `data:${cleanMime};base64,${dataB64}` : undefined,
    };
    // Cap staged queue at 6 per room to keep RAM tight
    const others = this.stagedAttachments.filter((a) => a.roomId !== roomId);
    const cur = this.stagedAttachments.filter((a) => a.roomId === roomId).slice(-5);
    this.stagedAttachments = [...others, ...cur, item];
  }

  async stageFile(rawFile: File, targetRoomId?: string) {
    const roomId = targetRoomId || (this.isPcMirrorMode ? this.pcActiveRoomId : this.activeRoomId);
    if (!roomId) return;
    if (this.isPcMirrorMode) {
      if (!this.pcLinked || !this.mirrorAesKey || !this.mirrorSid) {
        this.showToast('PC가 연결되어 있지 않습니다');
        return;
      }
      if (rawFile.size > MAX_SEND_FILE_BYTES && !rawFile.type.startsWith('image/')) {
        this.showToast('PC에서는 최대 8MB 이하 파일만 보낼 수 있습니다');
        return;
      }
    } else {
      const room = this.rooms.find((r) => r.id === roomId);
      if (!room) return;
      const isLanDirect = !room.isSelf && this.isRoomLanNearby(room.id);
      const maxFileBytes = room.isSelf ? 24 * 1024 * 1024 : (isLanDirect ? 48 * 1024 * 1024 : MAX_SEND_FILE_BYTES);
      if (rawFile.size > maxFileBytes && !rawFile.type.startsWith('image/')) {
        this.showToast(room.isSelf ? '내 메모는 최대 24MB 이하 파일을 저장할 수 있습니다' : isLanDirect ? 'Wi-Fi 직통 최대 48MB 이하 파일만 보낼 수 있습니다' : '최대 8MB 이하 파일만 보낼 수 있습니다 (같은 Wi-Fi 직통 시 48MB)');
        return;
      }
    }
    this.fileSending = true;
    try {
      if (rawFile.type.startsWith('image/')) {
        const comp = await compressImageToDataUrl(rawFile, 1600, 0.84);
        const ext = comp.mime === 'image/webp' ? '.webp' : '.jpg';
        const name = (rawFile.name || 'photo').replace(/\.[^.]+$/, '') + ext;
        this.stagePreparedPhoto(roomId, name, comp.mime, comp.dataB64);
      } else {
        const dataB64 = await readFileAsBase64(rawFile);
        this.stagePreparedPhoto(
          roomId,
          rawFile.name.slice(0, 80) || 'file',
          rawFile.type || 'application/octet-stream',
          dataB64
        );
      }
    } catch (e) {
      this.showToast(e instanceof Error ? e.message : '파일 준비 실패');
    } finally {
      this.fileSending = false;
    }
  }

  async sendStagedAttachments(roomId: string) {
    const items = this.stagedAttachments.filter((a) => a.roomId === roomId);
    if (items.length === 0) return;
    // Clear staged tray immediately for crisp 0ms feedback
    this.stagedAttachments = this.stagedAttachments.filter((a) => a.roomId !== roomId);
    this.fileSending = true;
    try {
      if (this.isPcMirrorMode) {
        if (!this.pcLinked || !this.mirrorAesKey || !this.mirrorSid) {
          this.showToast('PC가 연결되어 있지 않습니다');
          return;
        }
        this.touchPcActivity();
        for (const it of items) {
          const filePayload: TalkFilePayload = { name: it.name, mime: it.mime, size: it.size, dataB64: it.dataB64 };
          const cipher = await encryptJson(this.mirrorAesKey, { cmd: 'file', roomId, file: filePayload });
          const r = await fetch(this.apiUrl('/api/mirror/send'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sid: this.mirrorSid, to: 'phone', cipher }),
          });
          if (!r.ok) throw new Error('전송 용량 초과');
        }
        this.showToast('휴대폰으로 안전하게 전송했습니다');
        return;
      }
      const room = this.rooms.find((r) => r.id === roomId);
      if (!room) return;
      for (const it of items) {
        const filePayload: TalkFilePayload = { name: it.name, mime: it.mime, size: it.size, dataB64: it.dataB64 };
        if (it.previewUrl) {
          await this.setBackgroundPhotoFromDataUrl(it.previewUrl);
        }
        await this.commitPreparedFile(room, filePayload);
      }
    } catch (e) {
      this.showToast(e instanceof Error ? e.message : '파일 전송 실패');
    } finally {
      this.fileSending = false;
    }
  }

  async sendPreparedPhoto(roomId: string, filename: string, mime: string, dataB64: string) {
    if (this.isPcMirrorMode || !dataB64) return;
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) return;
    this.fileSending = true;
    try {
      const size = Math.round((dataB64.length * 3) / 4);
      const filePayload: TalkFilePayload = { name: filename.slice(0, 80), mime, size, dataB64 };
      await this.setBackgroundPhotoFromDataUrl(`data:${mime};base64,${dataB64}`);
      await this.commitPreparedFile(room, filePayload);
    } catch (e) {
      this.showToast(e instanceof Error ? e.message : '사진 전송 실패');
    } finally {
      this.fileSending = false;
    }
  }

  async sendFile(rawFile: File, targetRoomId?: string) {
    if (this.isPcMirrorMode) {
      if (!this.pcLinked || !this.mirrorAesKey || !this.mirrorSid) {
        this.showToast('PC가 연결되어 있지 않습니다');
        return;
      }
      if (rawFile.size > MAX_SEND_FILE_BYTES && !rawFile.type.startsWith('image/')) {
        this.showToast('PC에서는 최대 8MB 이하 파일만 보낼 수 있습니다');
        return;
      }
      this.touchPcActivity();
      this.fileSending = true;
      try {
        let filePayload: TalkFilePayload;
        if (rawFile.type.startsWith('image/')) {
          const comp = await compressImageToDataUrl(rawFile, 1600, 0.82);
          const ext = comp.mime === 'image/webp' ? '.webp' : '.jpg';
          filePayload = {
            name: (rawFile.name || 'clipboard_image').replace(/\.[^.]+$/, '') + ext,
            mime: comp.mime,
            size: comp.size,
            dataB64: comp.dataB64,
          };
        } else {
          const dataB64 = await readFileAsBase64(rawFile);
          filePayload = {
            name: rawFile.name.slice(0, 80) || 'file',
            mime: rawFile.type || 'application/octet-stream',
            size: rawFile.size,
            dataB64,
          };
        }
        const rid = targetRoomId || this.pcActiveRoomId;
        const cipher = await encryptJson(this.mirrorAesKey, { cmd: 'file', roomId: rid, file: filePayload });
        const r = await fetch(this.apiUrl('/api/mirror/send'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sid: this.mirrorSid, to: 'phone', cipher }),
        });
        if (!r.ok) throw new Error('전송 용량 초과');
        this.showToast('휴대폰으로 안전하게 전송했습니다');
      } catch (e) {
        this.showToast(e instanceof Error ? e.message : '파일 전송 실패');
      } finally {
        this.fileSending = false;
      }
      return;
    }
    const room = this.rooms.find((r) => r.id === (targetRoomId || this.activeRoomId));
    if (!room) return;
    const isLanDirect = !room.isSelf && this.isRoomLanNearby(room.id);
    const maxFileBytes = room.isSelf ? 24 * 1024 * 1024 : (isLanDirect ? 48 * 1024 * 1024 : MAX_SEND_FILE_BYTES);
    if (rawFile.size > maxFileBytes && !rawFile.type.startsWith('image/')) {
      this.showToast(room.isSelf ? '내 메모는 최대 24MB 이하 파일을 저장할 수 있습니다' : isLanDirect ? 'Wi-Fi 직통 최대 48MB 이하 파일만 보낼 수 있습니다' : '최대 8MB 이하 파일만 보낼 수 있습니다 (같은 Wi-Fi 직통 시 48MB)');
      return;
    }
    this.fileSending = true;
    try {
      let filePayload: TalkFilePayload;
      if (rawFile.type.startsWith('image/')) {
        const comp = await compressImageToDataUrl(rawFile, 1600, 0.82);
        const ext = comp.mime === 'image/webp' ? '.webp' : '.jpg';
        filePayload = {
          name: (rawFile.name || 'photo').replace(/\.[^.]+$/, '') + ext,
          mime: comp.mime,
          size: comp.size,
          dataB64: comp.dataB64,
        };
        await this.setBackgroundPhotoFromDataUrl(comp.dataUrl);
      } else {
        const dataB64 = await readFileAsBase64(rawFile);
        filePayload = {
          name: rawFile.name.slice(0, 80) || 'file',
          mime: rawFile.type || 'application/octet-stream',
          size: rawFile.size,
          dataB64,
        };
      }
      await this.commitPreparedFile(room, filePayload);
    } catch (e) {
      this.showToast(e instanceof Error ? e.message : '파일 전송 실패');
    } finally {
      this.fileSending = false;
    }
  }

  private async commitPreparedFile(room: TalkRoom, filePayload: TalkFilePayload) {
    const label = filePayload.mime.startsWith('image/') ? '사진' : `파일: ${filePayload.name}`;
    const nextSeq = room.sendSeq + 1;
    const nowTs = Date.now();
    const expiresAt = room.ttlMs && room.ttlMs > 0 ? nowTs + room.ttlMs : undefined;

    if (room.isSelf) {
      room.sendSeq = nextSeq;
      room.updatedAt = nowTs;
      room.messages = [
        ...room.messages,
        {
          id: bytesToB64u(crypto.getRandomValues(new Uint8Array(8))),
          sender: 'me',
          senderId: this.myDeviceId,
          senderName: this.myAlias || '나',
          text: label,
          file: filePayload,
          ts: nowTs,
          seq: nextSeq,
          msgHash: '',
          prevHash: room.lastHash,
          expiresAt,
        },
      ];
      this.rooms = [room, ...this.rooms.filter((r) => r.id !== room.id)];
      await this.persistVault();
      return;
    }

    const { payload, blob } = await this.enqueueRoomSend(room.id, async () => {
      const p = await buildHashChainedPayload(nextSeq, room.lastHash, label, 'file', {
        senderId: this.myDeviceId,
        senderName: this.myAlias || '나',
        file: filePayload,
      });
      room.sendSeq = nextSeq;
      room.lastHash = p.msgHash;
      room.updatedAt = p.ts;
      room.messages = [
        ...room.messages,
        {
          id: p.id,
          sender: 'me',
          senderId: this.myDeviceId,
          senderName: this.myAlias || '나',
          text: p.text,
          file: filePayload,
          ts: p.ts,
          seq: p.seq,
          msgHash: p.msgHash,
          prevHash: p.prevHash,
          expiresAt,
          sendState: 'sending',
        },
      ];
      const sealed = await sealRatchetEnvelope(room.secretB64, room.mailboxId, this.myDeviceId, room.ratchetSend, p);
      room.ratchetSend = sealed.nextState;
      return { payload: p, blob: sealed.blob };
    });
    this.rooms = [room, ...this.rooms.filter((r) => r.id !== room.id)];
    await this.persistVault();

    const { lanSent, bleSent, relayOk } = await this.deliverSealedBlob(room, blob);
    if (relayOk) {
      this.setMessageSendState(room.id, payload.id, 'relay_ok');
    } else if (lanSent || bleSent) {
      this.setMessageSendState(room.id, payload.id, 'local_ok');
    } else {
      this.pendingRetries.set(`${room.id}:${payload.id}`, { roomId: room.id, msgId: payload.id, blob });
      this.setMessageSendState(room.id, payload.id, 'failed');
      throw new Error('전송 실패 (네트워크 또는 용량 확인)');
    }
  }

  installReceivedApk(file: TalkFilePayload) {
    const native = this.getNative();
    if (native?.installApkBase64) {
      this.markExternalPicker();
      const ok = native.installApkBase64(file.name, file.dataB64);
      if (!ok) this.showToast('설치 파일을 열 수 없습니다');
      return;
    }
    this.saveReceivedFile(file);
    this.showToast('다운로드 폴더에 저장됨 · 상단 업데이트 후 바로 설치 가능', 3600);
  }

  saveReceivedFile(file: TalkFilePayload) {
    const native = this.getNative();
    if (native?.saveFileBase64) {
      const ok = native.saveFileBase64(file.name, file.mime, file.dataB64);
      this.showToast(ok ? `다운로드 폴더에 저장됨 (${file.name})` : '저장 실패');
      return;
    }
    try {
      const bin = atob(file.dataB64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: file.mime || 'application/octet-stream' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name || 'file';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch {
      this.showToast('파일 저장 실패');
    }
  }

  async exportFile(file: TalkFilePayload) {
    const native = this.getNative();
    if (native?.shareFileBase64) {
      this.markExternalPicker();
      const ok = native.shareFileBase64(file.name, file.mime, file.dataB64);
      if (!ok) this.showToast('내보내기 실패');
      return;
    }
    try {
      const bin = atob(file.dataB64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const f = new File([bytes], file.name || 'file', { type: file.mime || 'application/octet-stream' });
      const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
      if (typeof nav.share === 'function' && (!nav.canShare || nav.canShare({ files: [f] }))) {
        await nav.share({ files: [f], title: file.name });
        return;
      }
      this.saveReceivedFile(file);
    } catch {
      // User cancelled share sheet
    }
  }

  /* ── Quiet Ambient NFC (Home -> New Room | Inside Room Invite -> Add Member!) ── */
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
      if (!this.isPcMirrorMode && !this.inviteTargetRoomId && this.ambientNfcAllowed && !this.needsNameSetup) {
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
      const pubCommit = (await sha256Hex(this.pairKeyPair.pubB64)).slice(0, 8);
      try { native?.setNfcPubCommit?.(pubCommit); } catch {}
      if (native?.startHardwareNfcAuto) native.startHardwareNfcAuto(token);

      const es = new EventSource(this.apiUrl(`/api/pair/stream?code=${encodeURIComponent(token)}`));
      this.pairEs = es;
      es.addEventListener('paired', async (ev: MessageEvent) => {
        try {
          const data = JSON.parse(ev.data) as { peerPub: string; peerLabel: string };
          await this.finalizeHostNewRoom(token, data.peerPub, data.peerLabel);
        } catch {}
      });

      this.ambientRefreshTimer = setTimeout(() => {
        if (this.activePairToken === token && !this.inviteTargetRoomId && this.ambientNfcAllowed) {
          this.ensureAmbientNfcSession(true);
        }
      }, 120 * 1000);
    } catch {}
  }

  private startHostStatusBurstPoll(token: string) {
    if (!token || this.handledPairTokens.has(token)) return;
    if (this.pairPollTimer) { clearInterval(this.pairPollTimer); this.pairPollTimer = null; }
    const deadline = Date.now() + 15000;
    const probe = async () => {
      if (this.handledPairTokens.has(token) || Date.now() > deadline) {
        if (this.pairPollTimer) { clearInterval(this.pairPollTimer); this.pairPollTimer = null; }
        if (!this.handledPairTokens.has(token) && !this.inviteTargetRoomId && this.ambientNfcAllowed) {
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
            await this.finalizeHostNewRoom(token, d.peerPub, d.peerLabel);
          }
        }
      } catch {}
    };
    probe();
    this.pairPollTimer = setInterval(probe, 250);
  }

  private pickDefaultRoomName(peerLabel: string): string {
    const t = String(peerLabel || '').trim();
    if (t && t !== '나' && t !== '상대방') {
      const sameCount = this.rooms.filter((r) => r.name === t || r.name.startsWith(`${t} `)).length;
      return sameCount === 0 ? t : `${t} ${sameCount + 1}`;
    }
    return `대화 ${this.rooms.length + 1}`;
  }

  private async finalizeHostNewRoom(token: string, peerPub: string, peerLabel: string) {
    if (!token || this.handledPairTokens.has(token) || !this.pairKeyPair) return;
    this.handledPairTokens.add(token);
    this.clearPairWatchers();
    this.activePairToken = '';
    this.getNative()?.stopHardwareNfc?.();

    const derived = await deriveUnifiedRoomFromEcdh(this.pairKeyPair.privKey, peerPub);
    const name = this.pickDefaultRoomName(peerLabel);
    await this.openNewRoom(name, derived);
    this.showToast(`'${name}' 대화방이 열렸습니다`);
    this.scheduleAmbientRestart(2400);
  }

  async cloneRoomForGroup(roomId: string) {
    if (this.isPcMirrorMode) return;
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room || room.isSelf || !room.secretB64 || !room.mailboxId) return;

    const fresh = await generateFreshRoomKeys();
    const baseName = room.name.replace(/\s*그룹(\s*\d+)?$/, '').trim() || room.name;
    const dupCount = this.rooms.filter((r) => r.name.startsWith(`${baseName} 그룹`)).length;
    const forkName = (dupCount === 0 ? `${baseName} 그룹` : `${baseName} 그룹 ${dupCount + 1}`).slice(0, 24);

    const blob = await this.enqueueRoomSend(room.id, async () => {
      const nextSeq = room.sendSeq + 1;
      const payload = await buildHashChainedPayload(nextSeq, room.lastHash, `fork:${forkName}`, 'room_fork', {
        senderId: this.myDeviceId,
        senderName: this.myAlias || '나',
        forkRoomName: forkName,
        forkSecretB64: fresh.secretB64,
        forkMailboxId: fresh.mailboxId,
        forkSafetyCode: fresh.safetyCode,
      });
      room.sendSeq = nextSeq;
      room.lastHash = payload.msgHash;
      const sealed = await sealRatchetEnvelope(room.secretB64, room.mailboxId, this.myDeviceId, room.ratchetSend, payload);
      room.ratchetSend = sealed.nextState;
      return sealed.blob;
    });

    await this.openNewRoom(forkName, fresh);
    const { lanSent, bleSent, relayOk } = await this.deliverSealedBlob(room, blob);
    if (!lanSent && !bleSent && !relayOk) {
      this.showToast(`'${forkName}' 생성됨 (상대 전달 지연 — 네트워크 확인)`, 4000);
    } else {
      this.showToast(`'${forkName}' 복제 완료 · 상대방에도 방이 생성됩니다`, 4200);
    }
    // Immediately arm NFC room invite on the newly cloned group room for 1-touch friend introduction!
    if (this.activeRoomId) {
      this.startRoomInviteNfc(this.activeRoomId).catch(() => {});
    }
  }

  async startNfcApkBeam() {
    if (this.isPcMirrorMode) return;
    const native = this.getNative();
    if (!native?.startNfcApkBeam) {
      this.showToast('NFC 앱 전송은 Android 앱(v4.3.0+)에서 지원됩니다', 3000);
      return;
    }
    try {
      if (!this.activePairToken) {
        await this.ensureAmbientNfcSession(true);
      }
      const raw = native.startNfcApkBeam(this.activePairToken || '');
      const res = JSON.parse(raw || '{}') as { ok?: boolean; mode?: 'lan' | 'web'; error?: string };
      if (!res.ok) {
        this.showToast('휴대폰 상단에서 NFC(기본 모드)를 켜주세요', 3000);
        return;
      }
      this.nfcBeamActive = true;
      this.nfcBeamMode = res.mode === 'lan' ? 'lan' : 'web';
      this.showToast(
        res.mode === 'lan'
          ? '설치할 폰 뒷면에 맞대세요 (Wi-Fi 직통 1~2초)'
          : '설치할 폰 뒷면에 맞대세요 (5G 자동 설치)',
        3200
      );
    } catch {
      this.showToast('NFC 앱 전송 준비 실패');
    }
  }

  stopNfcApkBeam() {
    this.nfcBeamActive = false;
    this.nfcBeamMode = '';
    this.ensureAmbientNfcSession(true).catch(() => {});
  }

  cancelRoomInvite() {
    this.inviteTargetRoomId = null;
    this.clearPairWatchers();
    this.activePairToken = '';
    this.getNative()?.stopHardwareNfc?.();
    if (this.ambientNfcAllowed) this.ensureAmbientNfcSession(true);
  }

  async startRoomInviteNfc(roomId: string) {
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) return;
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
      if (native?.startHardwareNfcHost) native.startHardwareNfcHost(token);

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
    const ratchetSnap: Record<string, SenderRatchetState> = { ...(room.ratchetRecv || {}) };
    if (room.ratchetSend) {
      ratchetSnap[this.myDeviceId] = { seq: room.ratchetSend.seq, ckB64: room.ratchetSend.ckB64 };
    }
    const cipher = await encryptJson(handoffKey, {
      roomName: room.name,
      secretB64: room.secretB64,
      mailboxId: room.mailboxId,
      safetyCode: room.safetyCode,
      ttlMs: room.ttlMs || 0,
      topBg: room.topBg || null,
      bottomBg: room.bottomBg || null,
      ratchetRecv: ratchetSnap,
    });
    await fetch(this.apiUrl('/api/pair/room-key'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: token, cipher }),
    });
    const who = peerLabel && peerLabel !== '나' ? peerLabel : '상대방';
    this.showToast(`${who}님이 대화방에 추가되었습니다`);
    this.scheduleAmbientRestart(2400);
  }

  private async requestPeerLiveKey(room: TalkRoom, missingSid: string) {
    if (!room.secretB64 || !room.mailboxId || room.isSelf) return;
    const blob = await this.enqueueRoomSend(room.id, async () => {
      const nextSeq = (room.sendSeq || 0) + 1;
      room.sendSeq = nextSeq;
      const payload = await buildHashChainedPayload(nextSeq, room.lastHash, `lreq:${missingSid}`, 'live_key_req', {
        senderId: this.myDeviceId,
        senderName: this.myAlias || '나',
        liveSid: missingSid,
      });
      const sealed = await sealRatchetEnvelope(room.secretB64, room.mailboxId, this.myDeviceId, room.ratchetSend, payload);
      room.ratchetSend = sealed.nextState;
      room.lastHash = payload.msgHash;
      return sealed.blob;
    });
    await this.deliverSealedBlob(room, blob, { silent: true });
  }

  private async rotateRoomDhRatchetEpoch(room: TalkRoom) {
    if (!room.secretB64 || !room.mailboxId || room.isSelf || !room.ratchetSend) return;
    const ep = `dh_${Date.now().toString(36)}_${bytesToB64u(crypto.getRandomValues(new Uint8Array(4)))}`;
    const eph = await generateEcdhPair();
    const blob = await this.enqueueRoomSend(room.id, async () => {
      const prevCk = room.ratchetSend?.ckB64 || '';
      const nextSeq = (room.sendSeq || 0) + 1;
      room.sendSeq = nextSeq;
      const payload = await buildHashChainedPayload(nextSeq, room.lastHash, `dh:${ep}`, 'dh_ratchet', {
        senderId: this.myDeviceId,
        senderName: this.myAlias || '나',
        dhPubB64: eph.pubB64,
        dhEpoch: ep,
      });
      const sealed = await sealRatchetEnvelope(room.secretB64, room.mailboxId, this.myDeviceId, room.ratchetSend, payload);
      const nextEpochCk = await deriveEpochChainKeyB64(room.secretB64, this.myDeviceId, prevCk, eph.pubB64, ep);
      room.ratchetSend = { seq: 0, ckB64: nextEpochCk, epoch: ep };
      room.lastHash = payload.msgHash;
      return sealed.blob;
    });
    await this.persistVault().catch(() => {});
    await this.deliverSealedBlob(room, blob, { silent: true });
  }

  private async completeTouchJoin(token: string, expectedPubCommit = '') {
    if (!token || this.handledPairTokens.has(token)) return;
    this.handledPairTokens.add(token);
    this.clearPairWatchers();
    this.activePairToken = '';
    this.inviteTargetRoomId = null;
    this.getNative()?.stopHardwareNfc?.();
    this.showToast('연결 중...', 6000);

    try {
      const kp = await generateEcdhPair();
      const r = await fetch(this.apiUrl('/api/pair/join'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: token, pubKey: kp.pubB64, label: this.myAlias || '나', nfcVerified: true }),
      });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || '연결 실패');
      // SEC-H1: Verify physical NFC ECDH public-key commitment (blocks relay MITM on pairing!)
      if (expectedPubCommit && expectedPubCommit.length === 8 && d.peerPub) {
        const actualCommit = (await sha256Hex(String(d.peerPub))).slice(0, 8);
        if (actualCommit !== expectedPubCommit.toLowerCase()) {
          throw new Error('NFC 공개키 검증 불일치 (중간자 차단됨)');
        }
      }

      if (d.inviteKind === 'room') {
        const handoffKey = await deriveMirrorAesKey(kp.privKey, d.peerPub);
        let done = false;
        const finishRoomCipher = async (cipher: string) => {
          if (done || !cipher) return;
          done = true;
          this.clearPairWatchers();
          const info = await decryptJson<{
            roomName: string;
            secretB64: string;
            mailboxId: string;
            safetyCode: string;
            ttlMs?: number;
            topBg?: RoomBgConfig | null;
            bottomBg?: RoomBgConfig | null;
            ratchetRecv?: Record<string, SenderRatchetState>;
          }>(handoffKey, cipher);
          if (info) {
            const genesisHash = await sha256Hex(`GT_ROOM_GEN:${info.secretB64}`);
            await this.openNewRoom(
              info.roomName || `대화 ${this.rooms.length + 1}`,
              {
                secretB64: info.secretB64,
                mailboxId: info.mailboxId,
                safetyCode: info.safetyCode,
                genesisHash,
              },
              { ttlMs: info.ttlMs || 0, topBg: info.topBg || null, bottomBg: info.bottomBg || null, ratchetRecv: info.ratchetRecv }
            );
            this.showToast(`'${info.roomName}' 대화방에 참여했습니다`);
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

      const derived = await deriveUnifiedRoomFromEcdh(kp.privKey, d.peerPub);
      const name = this.pickDefaultRoomName(d.peerLabel);
      await this.openNewRoom(name, derived);
      this.showToast(`'${name}' 대화방이 열렸습니다`);
      this.scheduleAmbientRestart(2400);
    } catch (e) {
      this.showToast(e instanceof Error ? e.message : '다시 맞대어 주세요');
      this.scheduleAmbientRestart(1500);
    }
  }

  private async openNewRoom(
    roomName: string,
    derived: { secretB64: string; mailboxId: string; safetyCode: string; genesisHash: string },
    extra?: { ttlMs?: number; topBg?: RoomBgConfig | null; bottomBg?: RoomBgConfig | null; ratchetRecv?: Record<string, SenderRatchetState> }
  ) {
    // Only deduplicate identical cryptographic mailboxId (same exact touch); new touch = new room!
    const existing = this.rooms.find((r) => r.mailboxId === derived.mailboxId);
    if (existing) {
      this.activeRoomId = existing.id;
      this.roomOpenedSeq += 1;
      return;
    }
    const id = `rm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const room: TalkRoom = {
      id,
      name: roomName,
      secretB64: derived.secretB64,
      mailboxId: derived.mailboxId,
      safetyCode: derived.safetyCode,
      sendSeq: 0,
      lastHash: derived.genesisHash,
      updatedAt: Date.now(),
      unread: 0,
      ttlMs: extra?.ttlMs || 0,
      topBg: extra?.topBg || null,
      bottomBg: extra?.bottomBg || null,
      ratchetRecv: extra?.ratchetRecv,
      messages: [],
    };
    this.rooms = [room, ...this.rooms];
    this.activeRoomId = id;
    this.roomOpenedSeq += 1;
    this.syncNativeMailboxWatch();
    this.connectAllMailboxes();
    await this.persistVault();
  }

  closeModals() {
    this.modal = 'none';
  }

  /* ── Phone-Side: Link & Revoke Zero-Storage RAM PC Mirror ── */
  async linkPcByCode(rawCode: string) {
    const code = rawCode.replace(/\D/g, '').slice(0, 6);
    if (code.length !== 6) {
      this.mirrorError = '6자리 숫자를 입력해 주세요.';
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
      this.mirrorPcLabel = d.pcLabel || 'PC';
      this.mirrorLinked = true;

      this.startPhoneMirrorWaitLoop(d.sid);
      await this.pushSnapshotToPc();
      this.modal = 'none';
      this.showToast('PC 연결됨');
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
          if (r.status === 404) { this.clearPhoneMirrorState(); return; }
          if (r.ok) {
            const d = await r.json() as { ok: boolean; burned?: boolean; frames?: Array<{ cipher: string }> };
            if (d.burned) { this.clearPhoneMirrorState(); return; }
            if (d.frames && this.mirrorAesKey) {
              for (const f of d.frames) {
                const cmd = await decryptJson<{
                  cmd: string;
                  roomId?: string;
                  msgId?: string;
                  lineIdx?: number;
                  text?: string;
                  stickerId?: string;
                  file?: TalkFilePayload;
                  slot?: 'top' | 'bottom';
                  bg?: RoomBgConfig | null;
                  fontScale?: FontScaleLevel | null;
                  fontFamily?: CognitiveFontId | null;
                }>(this.mirrorAesKey, f.cipher);
                if (cmd?.cmd === 'send' && (cmd.text || cmd.stickerId)) {
                  await this.sendMessage(cmd.text || '', cmd.roomId, cmd.stickerId);
                } else if (cmd?.cmd === 'file' && cmd.file && cmd.roomId) {
                  const rm = this.rooms.find((x) => x.id === cmd.roomId);
                  if (rm) await this.commitPreparedFile(rm, cmd.file).catch(() => {});
                } else if (cmd?.cmd === 'del_msg' && cmd.roomId && cmd.msgId) {
                  await this.deleteMessage(cmd.roomId, cmd.msgId);
                } else if (cmd?.cmd === 'toggle_check' && cmd.roomId && cmd.msgId && typeof cmd.lineIdx === 'number') {
                  await this.toggleNoteCheckbox(cmd.roomId, cmd.msgId, cmd.lineIdx);
                } else if (cmd?.cmd === 'theme' && cmd.roomId && cmd.slot) {
                  await this.applyAndBroadcastRoomBg(cmd.roomId, cmd.slot, cmd.bg || null);
                } else if (cmd?.cmd === 'room_typo' && cmd.roomId) {
                  await this.setRoomTypography(cmd.roomId, {
                    ...('fontScale' in cmd ? { fontScale: cmd.fontScale ?? null } : {}),
                    ...('fontFamily' in cmd ? { fontFamily: cmd.fontFamily ?? null } : {}),
                  });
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
    // SEC-C5: Exclude biometricLock rooms from volatile PC mirror; FN-C1: cap inline file bytes so snapshot NEVER exceeds 14MB!
    let budgetB64 = 4_500_000;
    const safeRooms = this.rooms
      .filter((r) => !r.biometricLock)
      .map((r) => ({
        id: r.id,
        name: r.name,
        isSelf: Boolean(r.isSelf),
        updatedAt: r.updatedAt,
        unread: r.unread,
        ttlMs: r.ttlMs,
        fontScale: r.fontScale,
        fontFamily: r.fontFamily,
        peerLang: r.peerLang,
        readIntervalsMs: r.readIntervalsMs,
        topBg: sanitizeRoomBgConfig(r.topBg),
        bottomBg: sanitizeRoomBgConfig(r.bottomBg),
        messages: r.messages.slice(-80).map((m) => {
          if (!m.file?.dataB64) return m;
          const sz = m.file.dataB64.length;
          if (sz <= 350_000 && budgetB64 >= sz) {
            budgetB64 -= sz;
            return m;
          }
          return { ...m, file: { ...m.file, dataB64: '' } };
        }),
      }));
    const snap: MirrorSnapshot = {
      activeRoomId: safeRooms.some((r) => r.id === this.activeRoomId) ? this.activeRoomId : (safeRooms[0]?.id || ''),
      rooms: safeRooms,
    };
    const cipher = await encryptJson(this.mirrorAesKey, { kind: 'snapshot', snap });
    const res = await fetch(this.apiUrl('/api/mirror/send'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sid: this.mirrorSid, to: 'pc', cipher }),
    }).catch(() => null);
    if (res && !res.ok) {
      this.showToast('PC 동기화 크기 제한 초과 — 일부 첨부 제외됨', 2400);
    }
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

  /* ── PC-Side: Strictly Volatile RAM-Only Mirror Display (0B Disk) ── */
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
            this.wipePcRam(true, '연결이 종료되었습니다.');
            return;
          }
          if (res.ok) {
            const data = await res.json() as { ok: boolean; burned?: boolean; linked?: boolean; phonePub?: string; frames?: Array<{ cipher: string }> };
            if (data.burned) {
              this.wipePcRam(true, '연결이 종료되었습니다.');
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
                if (msg?.kind === 'lock') {
                  this.pcAwayLocked = true;
                } else if (msg?.kind === 'snapshot' && msg.snap) {
                  this.pcRooms = msg.snap.rooms;
                  if (!this.pcRooms.some((x) => x.id === this.pcActiveRoomId)) {
                    this.pcActiveRoomId = msg.snap.activeRoomId || this.pcRooms[0]?.id || '';
                  }
                  if (!this.pcAwayLocked) this.touchPcActivity();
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

  private installPcActivityListeners() {
    if (typeof window === 'undefined') return;
    let lastTouch = 0;
    const onAct = () => {
      if (!this.pcLinked || this.pcAwayLocked) return;
      const now = Date.now();
      if (now - lastTouch < 1500) return;
      lastTouch = now;
      this.touchPcActivity();
    };
    window.addEventListener('pointerdown', onAct, { passive: true });
    window.addEventListener('keydown', onAct, { passive: true });
    window.addEventListener('mousemove', onAct, { passive: true });
    window.addEventListener('wheel', onAct, { passive: true });
  }

  private touchPcActivity() {
    if (!this.isPcMirrorMode || !this.pcLinked) return;
    if (this.pcAwayTimer) clearTimeout(this.pcAwayTimer);
    if (this.pcAutoLockSec > 0) {
      this.pcAwayTimer = setTimeout(() => {
        if (this.pcLinked) this.pcAwayLocked = true;
      }, this.pcAutoLockSec * 1000);
    }
    if (this.pcIdleTimer) clearTimeout(this.pcIdleTimer);
    this.pcIdleTimer = setTimeout(() => {
      this.disconnectPcMirror('미사용으로 연결이 종료되었습니다.');
    }, 5 * 60 * 1000);
  }

  async disconnectPcMirror(notice = '연결이 종료되었습니다.') {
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
    if (this.pcAwayTimer) { clearTimeout(this.pcAwayTimer); this.pcAwayTimer = null; }
    if (this.pcIdleTimer) { clearTimeout(this.pcIdleTimer); this.pcIdleTimer = null; }
    this.pcAwayLocked = false;
    this.mirrorWaitGen += 1;
    this.mirrorWaitAbort?.abort();
    this.mirrorWaitAbort = null;
    this.mirrorAesKey = null;
    this.pcKeyPair = null;
    this.mirrorSid = '';
    this.pcLinked = false;
    this.pcRooms = [];
    this.pcActiveRoomId = '';
    if (showNotice) this.pcWipedNotice = notice;
  }
}

export const talk = new GroundTalkStore();
