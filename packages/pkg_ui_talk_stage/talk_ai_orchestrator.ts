// GroundTalk v3.39.0 — Headless Built-In Runtime & Direct Multi-AI Talk Controller
// Supports:
//   - Silent built-in headless runtime (zero visible terminal UI, zero path exposure)
//   - Local `agy` independent auto-session bridge (`agy`, 127.0.0.1:8760)
//   - Google Gemini (`gemini`), Anthropic Claude (`claude`), OpenAI (`openai`)
//   - Multi-AI Orchestration (`orchestrate`: fan-out 1 prompt across selected AIs)
//   - Automatic peer-language translation for natural-language AI prompts

export type AiToolId = 'off' | 'agy' | 'gemini' | 'claude' | 'openai' | 'orchestrate';
export type AiProviderId = 'agy' | 'gemini' | 'claude' | 'openai';

export interface AgySessionItem {
  id: string;
  title: string;
  modified: string;
}

export const AGY_AUTO_INDEPENDENT_CMD = 'agy --mode auto --new-session';
export const AGY_AUTO_CONTINUE_CMD = 'agy --mode auto --dangerously-skip-permissions --continue';
export const AGY_AUTO_FRESH_CMD = 'agy --mode auto --dangerously-skip-permissions';

export interface AgyStepEvent {
  id: number;
  kind: string;
  label: string;
  detail?: string;
  partialText?: string;
  elapsedSec?: number;
  conversationId?: string;
}

export interface AiKeyVault {
  geminiKey: string;
  claudeKey: string;
  openaiKey: string;
  geminiModel: string;
  claudeModel: string;
  openaiModel: string;
}

export interface AiOrchResult {
  provider: AiProviderId;
  label: string;
  ok: boolean;
  text: string;
  commands: string[];
}

export interface NativePtyBridge {
  ptyStart?: (rows: number, cols: number) => boolean;
  ptyWrite?: (text: string, newline: boolean) => boolean;
  ptyExecCaptureAsync?: (reqId: string, cmd: string) => boolean;
  ptyCtrlC?: () => boolean;
  ptyResize?: (rows: number, cols: number) => void;
  ptySnapshot?: () => string;
  ptyClear?: () => void;
  ptyRuntimeInfo?: () => string;
  notesSyncWrite?: (content: string) => boolean;
  notesSyncRead?: () => string;
  openExternalUrl?: (url: string) => boolean;
  openGroundBoxVault?: (title: string, body: string, kind: string) => boolean;
  archiveToGroundBox?: (title: string, body: string, kind: string) => boolean;
  commandsSyncWrite?: (content: string) => boolean;
  commandsSyncRead?: () => string;
  copyToClipboard?: (text: string) => boolean;
  pasteFromClipboard?: () => string;
  notesAppendMemoLog?: (sender: string, text: string) => boolean;
  agyBridgeProbe?: () => boolean;
  agyBridgeSnapshot?: () => string;
  agyBridgeSend?: (text: string, newline: boolean) => boolean;
  agyBridgeCtrlC?: () => boolean;
  agyBridgeLive?: () => string;
  agyListSessionsAsync?: (reqId: string) => boolean;
  agyRunAutoAsync?: (reqId: string, text: string, isLaunchCmd: boolean) => boolean;
  agyRunIndependentAsync?: (reqId: string, text: string, isLaunchCmd: boolean, freshSession: boolean, resumeId: string) => boolean;
  aiCallHttpsAsync?: (reqId: string, urlStr: string, headersJson: string, bodyJson: string) => boolean;
}

const KEYS_STORAGE_ID = 'gt_self_ai_keys_v1';
const ORCH_SET_STORAGE_ID = 'gt_self_ai_orch_v1';
const AGY_CONV_PREFIX = 'gt_agy_active_conv_v1_';
const FLOW_PHOTO_PREF_ID = 'gt_ai_flow_photo_v1';
const NOTEPAD_CMD_START = '── 다음 실행 명령어';
const NOTEPAD_CMD_END = '────────────────────';

export function formatAgySubject(convId?: string): string {
  const clean = String(convId || '').trim();
  return clean ? `agy · ${clean.slice(0, 8)}` : 'agy';
}

export function loadSavedAgyConvId(roomId: string): string {
  if (!roomId) return '';
  try {
    return (localStorage.getItem(`${AGY_CONV_PREFIX}${roomId}`) || '').trim();
  } catch {
    return '';
  }
}

export function saveAgyConvId(roomId: string, convId: string): void {
  if (!roomId) return;
  try {
    const clean = String(convId || '').trim();
    if (clean) localStorage.setItem(`${AGY_CONV_PREFIX}${roomId}`, clean);
    else localStorage.removeItem(`${AGY_CONV_PREFIX}${roomId}`);
  } catch {}
}

export function loadAutoFlowPhotoEnabled(): boolean {
  try {
    const v = localStorage.getItem(FLOW_PHOTO_PREF_ID);
    return v === null ? true : v === '1';
  } catch {
    return true;
  }
}

export function saveAutoFlowPhotoEnabled(on: boolean): void {
  try {
    localStorage.setItem(FLOW_PHOTO_PREF_ID, on ? '1' : '0');
  } catch {}
}

/** Builds a clean fail-safe next-run command block for the Notepad so users can exit anytime and resume safely */
export function buildPreparedSessionCommandsBlock(convId: string, prevConvId = ''): string {
  const cur = String(convId || '').trim();
  const prev = String(prevConvId || '').trim();
  const header = cur
    ? `${NOTEPAD_CMD_START} (세션 ID: ${cur.slice(0, 8)}) ──`
    : `${NOTEPAD_CMD_START} (새 대화 준비) ──`;
  const lines: string[] = [header];
  if (cur) {
    lines.push(`agy --mode auto --dangerously-skip-permissions --resume ${cur}`);
    lines.push('agy --mode auto --new-session');
  } else {
    lines.push('agy --mode auto --new-session');
    if (prev) {
      lines.push(`agy --mode auto --dangerously-skip-permissions --resume ${prev}`);
    }
  }
  lines.push('agy --list');
  lines.push('agy off');
  lines.push(NOTEPAD_CMD_END);
  return lines.join('\n');
}

/** Updates ONLY the auto-prepared command header in the room Notepad while 100% preserving user memos below */
export function syncSessionCommandsToNotepad(roomId: string, convId: string, prevConvId = ''): string {
  if (!roomId || typeof window === 'undefined') return '';
  const storageKey = `gt_top_notepad_v1_${roomId}`;
  let existing = '';
  try {
    existing = localStorage.getItem(storageKey) || '';
  } catch {}
  const block = buildPreparedSessionCommandsBlock(convId, prevConvId);
  const startIdx = existing.indexOf(NOTEPAD_CMD_START);
  let rest = existing;
  if (startIdx >= 0) {
    const endIdx = existing.indexOf(NOTEPAD_CMD_END, startIdx);
    if (endIdx >= 0) {
      const before = existing.slice(0, startIdx).trimEnd();
      const after = existing.slice(endIdx + NOTEPAD_CMD_END.length).replace(/^\n+/, '');
      rest = [before, after].filter(Boolean).join('\n\n');
    }
  }
  const merged = rest.trim().length > 0 ? `${block}\n\n${rest.trimStart()}` : `${block}\n`;
  try {
    localStorage.setItem(storageKey, merged);
    getNativePtyBridge()?.notesSyncWrite?.(merged);
    window.dispatchEvent(new CustomEvent('gt:notepad-sync', { detail: { roomId, content: merged } }));
  } catch {}
  return merged;
}

const DEFAULT_KEYS: AiKeyVault = {
  geminiKey: '',
  claudeKey: '',
  openaiKey: '',
  geminiModel: 'gemini-2.5-flash',
  claudeModel: 'claude-sonnet-4-20250514',
  openaiModel: 'gpt-4o-mini',
};

const SHELL_CMD_PREFIXES = new Set([
  'ls', 'll', 'cd', 'pwd', 'cat', 'echo', 'printf', 'mkdir', 'rm', 'rmdir', 'cp', 'mv', 'touch', 'chmod', 'chown', 'ln',
  'grep', 'egrep', 'fgrep', 'find', 'sed', 'awk', 'head', 'tail', 'wc', 'sort', 'uniq', 'cut', 'tr', 'tee', 'xargs', 'diff',
  'ps', 'top', 'kill', 'df', 'du', 'free', 'uname', 'uptime', 'id', 'whoami', 'date', 'cal', 'env', 'export', 'set', 'stat', 'file',
  'unset', 'which', 'clear', 'exit', 'history', 'help', 'ping', 'ip', 'ifconfig', 'netstat', 'curl', 'wget', 'toybox',
  'tar', 'gzip', 'gunzip', 'unzip', 'zip', 'sha256sum', 'md5sum', 'base64', 'getprop', 'pm', 'am', 'logcat', 'dumpsys', 'settings',
  'git', 'npm', 'npx', 'node', 'python', 'python3', 'pip', 'pip3', 'mkvenv', 'venv', 'clang', 'gcc', 'make', 'cmake', 'expr', 'seq', 'readlink',
  'sh', 'bash', 'zsh', 'notes', 'note', 'cmds', 'memolog', 'agy', 'gemini', 'claude', 'codex', 'openai', 'vi', 'nano', 'sleep', 'true', 'false', 'dirname', 'basename',
]);

export function getNativePtyBridge(): NativePtyBridge | null {
  if (typeof window === 'undefined') return null;
  const n = (window as unknown as { GroundTalkNative?: NativePtyBridge }).GroundTalkNative;
  return n && typeof n.ptyWrite === 'function' ? n : null;
}

/** 100% reliable clipboard copy: Android ClipboardManager -> navigator.clipboard -> execCommand fallback */
export function copyTextReliable(text: string): boolean {
  const payload = String(text ?? '');
  if (!payload) return false;
  let ok = false;
  try {
    const n = (window as unknown as { GroundTalkNative?: NativePtyBridge }).GroundTalkNative;
    if (n?.copyToClipboard && n.copyToClipboard(payload)) {
      ok = true;
    }
  } catch {}
  try {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(payload).catch(() => {});
      ok = true;
    }
  } catch {}
  if (!ok && typeof document !== 'undefined') {
    try {
      const ta = document.createElement('textarea');
      ta.value = payload;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, payload.length);
      ok = document.execCommand('copy');
      document.body.removeChild(ta);
    } catch {}
  }
  return ok;
}

/** 100% reliable clipboard paste: Android ClipboardManager -> navigator.clipboard.readText fallback */
export async function pasteTextReliable(): Promise<string> {
  try {
    const n = (window as unknown as { GroundTalkNative?: NativePtyBridge }).GroundTalkNative;
    if (n?.pasteFromClipboard) {
      const nativeTxt = n.pasteFromClipboard();
      if (typeof nativeTxt === 'string' && nativeTxt.length > 0) return nativeTxt;
    }
  } catch {}
  try {
    if (navigator.clipboard?.readText) {
      return (await navigator.clipboard.readText()) || '';
    }
  } catch {}
  return '';
}

export function loadAiKeyVault(): AiKeyVault {
  try {
    const raw = localStorage.getItem(KEYS_STORAGE_ID);
    if (!raw) return { ...DEFAULT_KEYS };
    const parsed = JSON.parse(raw) as Partial<AiKeyVault>;
    return {
      geminiKey: String(parsed.geminiKey || '').trim(),
      claudeKey: String(parsed.claudeKey || '').trim(),
      openaiKey: String(parsed.openaiKey || '').trim(),
      geminiModel: String(parsed.geminiModel || DEFAULT_KEYS.geminiModel).trim() || DEFAULT_KEYS.geminiModel,
      claudeModel: String(parsed.claudeModel || DEFAULT_KEYS.claudeModel).trim() || DEFAULT_KEYS.claudeModel,
      openaiModel: String(parsed.openaiModel || DEFAULT_KEYS.openaiModel).trim() || DEFAULT_KEYS.openaiModel,
    };
  } catch {
    return { ...DEFAULT_KEYS };
  }
}

export function saveAiKeyVault(vault: AiKeyVault): void {
  try {
    localStorage.setItem(KEYS_STORAGE_ID, JSON.stringify(vault));
  } catch {}
}

export function loadOrchProviders(): AiProviderId[] {
  try {
    const raw = localStorage.getItem(ORCH_SET_STORAGE_ID);
    if (!raw) return ['agy', 'gemini', 'claude', 'openai'];
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      const valid = arr.filter((x): x is AiProviderId =>
        x === 'agy' || x === 'gemini' || x === 'claude' || x === 'openai'
      );
      if (valid.length > 0) return valid;
    }
  } catch {}
  return ['agy', 'gemini', 'claude', 'openai'];
}

export function saveOrchProviders(list: AiProviderId[]): void {
  try {
    localStorage.setItem(ORCH_SET_STORAGE_ID, JSON.stringify(list));
  } catch {}
}

/** Detects whether user text is a raw shell/CLI command vs natural language prompt */
export function isShellCommandText(raw: string): boolean {
  const s = raw.trim();
  if (!s) return false;
  if (s.startsWith('!') && s.length > 1) return true;
  if (s.startsWith('/') || s.startsWith('./') || s.startsWith('../') || s.startsWith('~/') || s.startsWith('$ ')) {
    return true;
  }
  const first = s.split(/\s+/)[0].toLowerCase();
  if (SHELL_CMD_PREFIXES.has(first)) return true;
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(first)) return true;
  if (/[|;&><`]/.test(s) && !/[\uAC00-\uD7A3]/.test(s)) return true;
  return false;
}

export function normalizeShellCommand(raw: string): string {
  const s = raw.trim();
  if (s.startsWith('!')) return s.slice(1).trim();
  if (s.startsWith('$ ')) return s.slice(2).trim();
  if (s === 'll') return 'ls -la';
  return s;
}

export function isAgyLaunchCommand(raw: string): boolean {
  const cmd = normalizeShellCommand(raw);
  return /^agy(\s|$)/i.test(cmd) && !/^agy\s+off$/i.test(cmd);
}

export function isAgyListCommand(raw: string): boolean {
  const cmd = normalizeShellCommand(raw).toLowerCase();
  return cmd === 'agy --list' || cmd === 'agy list' || cmd === 'agy conversations list';
}

export function extractAgyResumeId(raw: string): string {
  const cmd = normalizeShellCommand(raw);
  const m = cmd.match(/(?:--resume|--conversation|-r)\s+([0-9a-f-]{8,40})/i);
  return m ? m[1].trim() : '';
}

export function isAgyIndependentCommand(raw: string): boolean {
  const cmd = normalizeShellCommand(raw).toLowerCase();
  return (
    cmd === 'agy --new' ||
    cmd === 'agy new' ||
    cmd.includes('--new-session') ||
    cmd.includes('--independent') ||
    Boolean(extractAgyResumeId(cmd)) ||
    cmd === 'agy --mode auto --new-session'
  );
}

/** Strips ANSI escape sequences for crisp high-contrast terminal display */
export function stripAnsiSequences(raw: string): string {
  return raw
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '');
}

/** Extracts runnable bash/sh command blocks from an AI response */
export function extractShellCommands(md: string): string[] {
  const cmds: string[] = [];
  const re = /```(?:sh|bash|shell|zsh)?\n([\s\S]*?)```/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(md)) !== null) {
    const block = m[1].trim();
    if (block && block.length <= 1200) cmds.push(block);
  }
  return cmds.slice(0, 4);
}

const pendingAiCalls = new Map<string, (res: { ok: boolean; status?: number; body?: string; error?: string }) => void>();
const pendingPtyCalls = new Map<string, (rawOut: string) => void>();
const pendingAgyCalls = new Map<string, (res: {
  ok: boolean;
  connected: boolean;
  independent?: boolean;
  conversationId?: string;
  activeConversationId?: string;
  sessions?: AgySessionItem[];
  totalSteps?: number;
  durationSec?: number;
  text: string;
}) => void>();
const pendingAgySteps = new Map<string, (step: AgyStepEvent) => void>();
let aiCallbackHooked = false;
let ptyCallbackHooked = false;
let agyCallbackHooked = false;
let aiReqSeq = 0;

function ensureAgyCallbackHook(): void {
  if (agyCallbackHooked || typeof window === 'undefined') return;
  agyCallbackHooked = true;
  (window as unknown as Record<string, unknown>).__gtOnAgyStep = (reqId: string, jsonStr: string) => {
    const cb = pendingAgySteps.get(reqId);
    if (!cb) return;
    try {
      const p = JSON.parse(jsonStr) as Partial<AgyStepEvent>;
      if (p && (p.label || p.partialText)) {
        cb({
          id: Number(p.id || 0),
          kind: String(p.kind || 'step'),
          label: String(p.label || ''),
          detail: p.detail ? String(p.detail) : undefined,
          partialText: typeof p.partialText === 'string' ? p.partialText : undefined,
          elapsedSec: typeof p.elapsedSec === 'number' ? p.elapsedSec : undefined,
          conversationId: typeof p.conversationId === 'string' ? p.conversationId : undefined,
        });
      }
    } catch {}
  };
  (window as unknown as Record<string, unknown>).__gtOnAgyResult = (reqId: string, jsonStr: string) => {
    const cb = pendingAgyCalls.get(reqId);
    pendingAgySteps.delete(reqId);
    if (!cb) return;
    pendingAgyCalls.delete(reqId);
    try {
      const p = JSON.parse(jsonStr) as {
        ok?: boolean;
        connected?: boolean;
        independent?: boolean;
        conversationId?: string;
        activeConversationId?: string;
        sessions?: AgySessionItem[];
        totalSteps?: number;
        durationSec?: number;
        text?: string;
      };
      cb({
        ok: Boolean(p.ok),
        connected: Boolean(p.connected),
        independent: Boolean(p.independent),
        conversationId: typeof p.conversationId === 'string' ? p.conversationId : undefined,
        activeConversationId: typeof p.activeConversationId === 'string' ? p.activeConversationId : undefined,
        sessions: Array.isArray(p.sessions) ? p.sessions : undefined,
        totalSteps: typeof p.totalSteps === 'number' ? p.totalSteps : undefined,
        durationSec: typeof p.durationSec === 'number' ? p.durationSec : undefined,
        text: String(p.text || ''),
      });
    } catch {
      cb({ ok: false, connected: false, text: 'agy 응답 파싱 실패' });
    }
  };
}

/** Lists saved agy conversation sessions (both structured items for 1-tap UI & plain text) */
export async function listAgySessionsBridge(): Promise<{
  ok: boolean;
  text: string;
  activeConversationId?: string;
  sessions?: AgySessionItem[];
}> {
  const native = getNativePtyBridge();
  if (!native?.agyListSessionsAsync) {
    return { ok: false, text: '세션 목록 조회는 Android 앱에서 실행됩니다.', sessions: [] };
  }
  ensureAgyCallbackHook();
  const reqId = `agyl_${Date.now()}_${++aiReqSeq}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingAgyCalls.delete(reqId);
      resolve({ ok: false, text: '세션 목록 응답 시간 초과', sessions: [] });
    }, 9000);
    pendingAgyCalls.set(reqId, (res) => {
      clearTimeout(timer);
      resolve({
        ok: res.ok,
        text: res.text,
        activeConversationId: res.activeConversationId,
        sessions: res.sessions || [],
      });
    });
    const started = native.agyListSessionsAsync?.(reqId);
    if (!started) {
      clearTimeout(timer);
      pendingAgyCalls.delete(reqId);
      resolve({ ok: false, text: '세션 목록 요청 실패', sessions: [] });
    }
  });
}

/** Runs an independent `agy --mode auto` session (supports --resume <ID>) with live intermediate step + partial text streaming */
export async function runAgyIndependentBridge(
  text: string,
  isLaunchCmd: boolean,
  freshSession: boolean,
  onStep?: (step: AgyStepEvent) => void,
  resumeId = ''
): Promise<{ ok: boolean; connected: boolean; independent?: boolean; conversationId?: string; totalSteps?: number; durationSec?: number; text: string }> {
  const clean = isLaunchCmd ? normalizeShellCommand(text) : text.trim();
  const native = getNativePtyBridge();
  if (!native?.agyRunIndependentAsync) {
    return runAgyAutoBridge(text, isLaunchCmd, onStep);
  }
  ensureAgyCallbackHook();
  const reqId = `agyi_${Date.now()}_${++aiReqSeq}`;
  // Never time out prematurely at 5 min while live heartbeats/steps are flowing (30 min ceiling + idle watchdog)!
  const timeoutMs = isLaunchCmd ? 12_000 : 1_805_000;
  let lastPartialSeen = '';
  return new Promise((resolve) => {
    let timer = setTimeout(() => {
      pendingAgyCalls.delete(reqId);
      pendingAgySteps.delete(reqId);
      resolve({
        ok: true,
        connected: true,
        independent: true,
        text: lastPartialSeen || '작업 응답 대기 시간을 초과했습니다. 이어하기를 눌러 최신 답변을 확인해 주세요.',
      });
    }, timeoutMs);
    pendingAgySteps.set(reqId, (step) => {
      if (step.partialText) lastPartialSeen = step.partialText;
      if (onStep) onStep(step);
    });
    pendingAgyCalls.set(reqId, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
    const started = native.agyRunIndependentAsync?.(reqId, clean, isLaunchCmd, freshSession, resumeId.trim());
    if (!started) {
      clearTimeout(timer);
      pendingAgyCalls.delete(reqId);
      pendingAgySteps.delete(reqId);
      resolve({ ok: false, connected: false, text: '독립 agy 실행 실패' });
    }
  });
}

/** Launches or talks to shared Ground Studio `agy` in auto mode via local :8760 bridge */
export async function runAgyAutoBridge(
  text: string,
  isLaunchCmd: boolean,
  onStep?: (step: AgyStepEvent) => void
): Promise<{ ok: boolean; connected: boolean; independent?: boolean; totalSteps?: number; durationSec?: number; text: string }> {
  const clean = isLaunchCmd ? normalizeShellCommand(text) : text.trim();
  const native = getNativePtyBridge();
  if (!native?.agyRunAutoAsync) {
    return { ok: false, connected: false, text: 'agy 자동 모드 브리지는 Android 앱에서 실행됩니다.' };
  }
  ensureAgyCallbackHook();
  const reqId = `agy_${Date.now()}_${++aiReqSeq}`;
  const timeoutMs = isLaunchCmd ? 12_000 : 125_000;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingAgyCalls.delete(reqId);
      pendingAgySteps.delete(reqId);
      resolve({ ok: true, connected: true, text: 'agy가 작업을 계속 진행 중입니다.' });
    }, timeoutMs);
    if (onStep) pendingAgySteps.set(reqId, onStep);
    pendingAgyCalls.set(reqId, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
    const started = native.agyRunAutoAsync?.(reqId, clean, isLaunchCmd);
    if (!started) {
      clearTimeout(timer);
      pendingAgyCalls.delete(reqId);
      pendingAgySteps.delete(reqId);
      resolve({ ok: false, connected: false, text: 'agy 자동 모드 실행 실패' });
    }
  });
}

function ensurePtyCallbackHook(): void {
  if (ptyCallbackHooked || typeof window === 'undefined') return;
  ptyCallbackHooked = true;
  (window as unknown as Record<string, unknown>).__gtOnPtyCmdResult = (reqId: string, rawOut: string) => {
    const cb = pendingPtyCalls.get(reqId);
    if (!cb) return;
    pendingPtyCalls.delete(reqId);
    cb(String(rawOut || ''));
  };
}

function cleanCapturedPtyOutput(cmd: string, rawOut: string): string {
  const clean = stripAnsiSequences(rawOut);
  const lines = clean.split('\n');
  const trimmedCmd = cmd.trim();
  const out: string[] = [];
  let skippedEcho = false;
  for (const rawLine of lines) {
    const ln = rawLine.replace(/^gt\$\s*/, '');
    if (!skippedEcho && (ln.trim() === trimmedCmd || rawLine.trim() === trimmedCmd)) {
      skippedEcho = true;
      continue;
    }
    if (/^gt\$\s*$/.test(rawLine.trim())) continue;
    out.push(rawLine);
  }
  while (out.length > 0 && out[0].trim() === '') out.shift();
  while (out.length > 0 && out[out.length - 1].trim() === '') out.pop();
  return out.join('\n').trim();
}

/** Runs a command silently in the headless built-in Android runtime and returns its clean response */
export async function execPtyCommandWithResponse(rawCmd: string): Promise<{ ok: boolean; output: string }> {
  const cmd = normalizeShellCommand(rawCmd);
  if (!cmd) return { ok: false, output: '' };
  const native = getNativePtyBridge();
  if (!native) {
    return { ok: false, output: '내장 실행 기능은 Android 앱에서 동작합니다.' };
  }
  native.ptyStart?.(22, 68);
  if (!native.ptyExecCaptureAsync) {
    const ok = Boolean(native.ptyWrite?.(cmd, true));
    return { ok, output: ok ? '(실행됨)' : '실행 실패' };
  }
  ensurePtyCallbackHook();
  const reqId = `pty_${Date.now()}_${++aiReqSeq}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingPtyCalls.delete(reqId);
      resolve({ ok: true, output: '(백그라운드에서 계속 실행 중입니다)' });
    }, 7000);
    pendingPtyCalls.set(reqId, (rawOut) => {
      clearTimeout(timer);
      const cleaned = cleanCapturedPtyOutput(cmd, rawOut);
      resolve({ ok: true, output: cleaned || '(완료)' });
    });
    const started = native.ptyExecCaptureAsync?.(reqId, cmd);
    if (!started) {
      clearTimeout(timer);
      pendingPtyCalls.delete(reqId);
      resolve({ ok: false, output: '실행 실패' });
    }
  });
}

function ensureAiCallbackHook(): void {
  if (aiCallbackHooked || typeof window === 'undefined') return;
  aiCallbackHooked = true;
  (window as unknown as Record<string, unknown>).__gtOnAiApiResult = (reqId: string, jsonStr: string) => {
    const cb = pendingAiCalls.get(reqId);
    if (!cb) return;
    pendingAiCalls.delete(reqId);
    try {
      cb(JSON.parse(jsonStr) as { ok: boolean; status?: number; body?: string; error?: string });
    } catch {
      cb({ ok: false, error: 'parse_error' });
    }
  };
}

async function postHttpsAi(
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>
): Promise<{ ok: boolean; status?: number; body?: string; error?: string }> {
  const native = getNativePtyBridge();
  if (native?.aiCallHttpsAsync) {
    ensureAiCallbackHook();
    const reqId = `ai_${Date.now()}_${++aiReqSeq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingAiCalls.delete(reqId);
        resolve({ ok: false, error: 'timeout' });
      }, 48_000);
      pendingAiCalls.set(reqId, (res) => {
        clearTimeout(timer);
        resolve(res);
      });
      const ok = native.aiCallHttpsAsync?.(reqId, url, JSON.stringify(headers), JSON.stringify(body));
      if (!ok) {
        clearTimeout(timer);
        pendingAiCalls.delete(reqId);
        resolve({ ok: false, error: 'native_bridge_unavailable' });
      }
    });
  }
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    const txt = await resp.text();
    return { ok: resp.ok, status: resp.status, body: txt };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

const SYSTEM_DEV_PROMPT =
  'You are an AI assistant embedded inside GroundTalk on Android. ' +
  'Be concise, direct, and helpful.';

export async function invokeSingleAiProvider(
  provider: AiProviderId,
  prompt: string,
  vault: AiKeyVault,
  _agyBridgeOnline: boolean
): Promise<AiOrchResult> {
  if (provider === 'agy') {
    const r = await runAgyIndependentBridge(prompt, false, false);
    return {
      provider: 'agy',
      label: 'agy',
      ok: r.ok,
      text: r.text,
      commands: extractShellCommands(r.text),
    };
  }

  if (provider === 'gemini') {
    if (!vault.geminiKey) {
      return {
        provider: 'gemini',
        label: 'Gemini',
        ok: false,
        text: 'Gemini API 키가 필요합니다. 상단 AI 바의 키 아이콘에서 입력해 주세요.',
        commands: [],
      };
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(vault.geminiModel)}:generateContent?key=${encodeURIComponent(vault.geminiKey)}`;
    const r = await postHttpsAi(url, {}, {
      systemInstruction: { parts: [{ text: SYSTEM_DEV_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
    });
    if (!r.ok || !r.body) {
      return { provider: 'gemini', label: 'Gemini', ok: false, text: `Gemini 오류 (${r.status || r.error || 'fail'})`, commands: [] };
    }
    try {
      const j = JSON.parse(r.body);
      const txt = j?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || '').join('') || '';
      return { provider: 'gemini', label: 'Gemini', ok: Boolean(txt), text: txt || '(empty)', commands: extractShellCommands(txt) };
    } catch {
      return { provider: 'gemini', label: 'Gemini', ok: false, text: 'Gemini 응답 파싱 실패', commands: [] };
    }
  }

  if (provider === 'claude') {
    if (!vault.claudeKey) {
      return {
        provider: 'claude',
        label: 'Claude',
        ok: false,
        text: 'Claude API 키가 필요합니다. 상단 AI 바의 키 아이콘에서 입력해 주세요.',
        commands: [],
      };
    }
    const r = await postHttpsAi(
      'https://api.anthropic.com/v1/messages',
      { 'x-api-key': vault.claudeKey, 'anthropic-version': '2023-06-01' },
      { model: vault.claudeModel, max_tokens: 1024, system: SYSTEM_DEV_PROMPT, messages: [{ role: 'user', content: prompt }] }
    );
    if (!r.ok || !r.body) {
      return { provider: 'claude', label: 'Claude', ok: false, text: `Claude 오류 (${r.status || r.error || 'fail'})`, commands: [] };
    }
    try {
      const j = JSON.parse(r.body);
      const txt = Array.isArray(j?.content) ? j.content.map((c: { text?: string }) => c.text || '').join('') : '';
      return { provider: 'claude', label: 'Claude', ok: Boolean(txt), text: txt || '(empty)', commands: extractShellCommands(txt) };
    } catch {
      return { provider: 'claude', label: 'Claude', ok: false, text: 'Claude 응답 파싱 실패', commands: [] };
    }
  }

  // OpenAI
  if (!vault.openaiKey) {
    return {
      provider: 'openai',
      label: 'OpenAI',
      ok: false,
      text: 'OpenAI API 키가 필요합니다. 상단 AI 바의 키 아이콘에서 입력해 주세요.',
      commands: [],
    };
  }
  const r = await postHttpsAi(
    'https://api.openai.com/v1/chat/completions',
    { Authorization: `Bearer ${vault.openaiKey}` },
    {
      model: vault.openaiModel,
      messages: [
        { role: 'system', content: SYSTEM_DEV_PROMPT },
        { role: 'user', content: prompt },
      ],
    }
  );
  if (!r.ok || !r.body) {
    return { provider: 'openai', label: 'OpenAI', ok: false, text: `OpenAI 오류 (${r.status || r.error || 'fail'})`, commands: [] };
  }
  try {
    const j = JSON.parse(r.body);
    const txt = j?.choices?.[0]?.message?.content || '';
    return { provider: 'openai', label: 'OpenAI', ok: Boolean(txt), text: txt || '(empty)', commands: extractShellCommands(txt) };
  } catch {
    return { provider: 'openai', label: 'OpenAI', ok: false, text: 'OpenAI 응답 파싱 실패', commands: [] };
  }
}

export async function runAiOrchestration(
  providers: AiProviderId[],
  prompt: string,
  vault: AiKeyVault,
  agyBridgeOnline: boolean
): Promise<AiOrchResult[]> {
  const ready = providers.filter((p) => {
    if (p === 'agy') return agyBridgeOnline;
    if (p === 'gemini') return Boolean(vault.geminiKey);
    if (p === 'claude') return Boolean(vault.claudeKey);
    if (p === 'openai') return Boolean(vault.openaiKey);
    return false;
  });
  const targets: AiProviderId[] = ready.length > 0 ? ready : [providers[0] || 'agy'];
  return Promise.all(targets.map((p) => invokeSingleAiProvider(p, prompt, vault, agyBridgeOnline)));
}
