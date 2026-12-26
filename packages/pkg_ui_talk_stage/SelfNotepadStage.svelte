<script lang="ts">
  // 1. IN: GroundTalk v4.3.7 — Pure Visual 2-Row Decorative Ruled Notebook (16px Rule × 2 = 32px Pitch, pt-2 -> Exact 1 Empty Ruled Row Between Lines!)
  import { onMount, tick } from 'svelte';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';
  import type { RoomBgConfig } from '../pkg_ui_talk_shell/talk_store.svelte';
  import { sanitizeRoomBgConfig } from '../pkg_talk_webcrypto/talk_crypto';
  import {
    AGY_AUTO_CONTINUE_CMD,
    AGY_AUTO_FRESH_CMD,
    copyTextReliable,
    getNativePtyBridge,
    isShellCommandText,
    pasteTextReliable,
  } from './talk_ai_orchestrator';

  interface Props {
    roomId: string;
    heightPx: number;
    isSelfRoom: boolean;
    topBg?: RoomBgConfig | null;
    onRunCommand?: (cmd: string) => void;
    onSaveToPhone: (title: string, content: string) => void;
  }
  let {
    roomId,
    heightPx,
    isSelfRoom,
    topBg = null,
    onRunCommand,
    onSaveToPhone,
  }: Props = $props();

  let safeTopBg = $derived(sanitizeRoomBgConfig(topBg));
  let isDarkTop = $derived(safeTopBg?.kind === 'color' && safeTopBg.value.toLowerCase() === '#18181b');
  let isPhotoTop = $derived(safeTopBg?.kind === 'photo' && Boolean(safeTopBg.value));
  let stageBgStyle = $derived.by(() => {
    const base = `height: ${Math.max(0, Math.round(heightPx))}px;`;
    if (safeTopBg?.kind === 'color' && safeTopBg.value) return `${base} background-color: ${safeTopBg.value};`;
    if (safeTopBg?.kind === 'photo' && safeTopBg.value) {
      return `${base} background-image: url(${safeTopBg.value}); background-size: cover; background-position: center;`;
    }
    return `${base} background-color: #fafaf8;`;
  });

  const SEED_COMMANDS = [
    AGY_AUTO_FRESH_CMD,
    AGY_AUTO_CONTINUE_CMD,
    'agy --mode auto --dangerously-skip-permissions --resume <ID>',
    'agy off',
  ];

  // Pure single-newline text; visual 3-row ruled notebook (16px x 3 = 48px) renders decorative empty rows above & below each line!
  const INITIAL_SELF_NOTE = SEED_COMMANDS.join('\n');

  let noteText = $state('');
  let prevNoteText = '';
  let savedLabel = $state('');
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let lastLoadedRoom = $state('');
  let rootEl = $state<HTMLDivElement | null>(null);
  let editorEl = $state<HTMLTextAreaElement | null>(null);

  // Long-press floating menu (ONLY: 복사 · 줄 복사 · 붙여넣기)
  let ctxMenu = $state<{ x: number; y: number } | null>(null);
  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let pressOrigin: { x: number; y: number } | null = null;

  function noteKey(rid: string): string {
    return `gt_top_notepad_v1_${rid}`;
  }

  function migrateFlagKey(rid: string): string {
    return `gt_top_notepad_v436_purelines_${rid}`;
  }

  /** Strips legacy fake blank lines (\n\n / \n\n\n) back to clean 1-line-per-entry text for visual 3-row ruled rendering */
  function collapseLegacyBlankLines(raw: string): string {
    const entries = String(raw || '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    return entries.join('\n');
  }

  function flashBadge(msg: string) {
    savedLabel = msg;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { savedLabel = ''; }, 1400);
  }

  function loadForRoom(rid: string) {
    try {
      const local = localStorage.getItem(noteKey(rid)) || '';
      const disk = isSelfRoom ? (getNativePtyBridge()?.notesSyncRead?.() || '') : '';
      let chosen = local.trim() ? local : disk;
      if (isSelfRoom && (!chosen.trim() || chosen.includes('# GroundTalk AI 실행 명령어'))) {
        chosen = INITIAL_SELF_NOTE;
      } else if (chosen.trim().length > 0 && localStorage.getItem(migrateFlagKey(rid)) !== '1') {
        chosen = collapseLegacyBlankLines(chosen);
      }
      localStorage.setItem(migrateFlagKey(rid), '1');
      noteText = chosen;
      prevNoteText = chosen;
      localStorage.setItem(noteKey(rid), chosen);
      if (isSelfRoom && chosen !== disk) {
        getNativePtyBridge()?.notesSyncWrite?.(chosen);
      }
    } catch {
      noteText = isSelfRoom ? INITIAL_SELF_NOTE : '';
      prevNoteText = noteText;
    }
  }

  function persistCurrent(showBadge = true) {
    try {
      localStorage.setItem(noteKey(roomId), noteText);
      if (isSelfRoom) getNativePtyBridge()?.notesSyncWrite?.(noteText);
      if (showBadge) flashBadge('저장됨');
    } catch {}
  }

  function getLineBoundsAtCaret(): { start: number; end: number; text: string } {
    const text = noteText;
    if (!text) return { start: 0, end: 0, text: '' };
    const selStart = editorEl?.selectionStart ?? text.length;
    const start = text.lastIndexOf('\n', Math.max(0, selStart - 1)) + 1;
    const endIdx = text.indexOf('\n', selStart);
    const end = endIdx === -1 ? text.length : endIdx;
    return { start, end, text: text.slice(start, end) };
  }

  function openLongPressMenu(clientX: number, clientY: number) {
    const rect = rootEl?.getBoundingClientRect();
    const relX = rect ? clientX - rect.left : 140;
    const relY = rect ? clientY - rect.top : 72;
    const maxW = Math.max(220, (rect?.width ?? 320) - 18);
    const maxH = Math.max(80, (rect?.height ?? 200) - 44);
    const x = Math.max(105, Math.min(maxW - 105, relX));
    const y = Math.max(44, Math.min(maxH, relY - 46));
    ctxMenu = { x, y };
    try { navigator.vibrate?.(12); } catch {}
  }

  function cancelLongPressTimer() {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
    pressOrigin = null;
  }

  function onEditorTouchStart(e: TouchEvent) {
    if (e.touches.length !== 1) { cancelLongPressTimer(); return; }
    const t = e.touches[0];
    pressOrigin = { x: t.clientX, y: t.clientY };
    cancelLongPressTimer();
    const cx = t.clientX;
    const cy = t.clientY;
    longPressTimer = setTimeout(() => {
      longPressTimer = null;
      openLongPressMenu(cx, cy);
    }, 430);
  }

  function onEditorTouchMove(e: TouchEvent) {
    if (!pressOrigin || e.touches.length !== 1) return;
    const t = e.touches[0];
    if (Math.hypot(t.clientX - pressOrigin.x, t.clientY - pressOrigin.y) > 12) {
      cancelLongPressTimer();
    }
  }

  function onEditorContextMenu(e: MouseEvent) {
    e.preventDefault();
    cancelLongPressTimer();
    openLongPressMenu(e.clientX, e.clientY);
  }

  function handleMenuCopy() {
    ctxMenu = null;
    const text = noteText;
    const el = editorEl;
    const s = el?.selectionStart ?? 0;
    const e = el?.selectionEnd ?? s;
    const chosen = e > s ? text.slice(s, e) : getLineBoundsAtCaret().text.trim();
    if (!chosen) return;
    copyTextReliable(chosen);
    try { navigator.vibrate?.(10); } catch {}
    flashBadge('복사됨');
  }

  function handleMenuLineCopy() {
    ctxMenu = null;
    const bounds = getLineBoundsAtCaret();
    const lineTxt = bounds.text.trim();
    if (!lineTxt) return;
    if (editorEl && bounds.end > bounds.start) {
      try {
        editorEl.focus({ preventScroll: true });
        editorEl.setSelectionRange(bounds.start, bounds.end);
      } catch {}
    }
    copyTextReliable(lineTxt);
    try { navigator.vibrate?.(10); } catch {}
    flashBadge('줄 복사됨');
  }

  async function handleMenuPaste() {
    ctxMenu = null;
    const clip = await pasteTextReliable();
    if (!clip) {
      flashBadge('클립보드 비어 있음');
      return;
    }
    const text = noteText;
    const el = editorEl;
    const s = el?.selectionStart ?? text.length;
    const e = el?.selectionEnd ?? s;
    noteText = text.slice(0, s) + clip + text.slice(e);
    prevNoteText = noteText;
    persistCurrent(false);
    const nextPos = s + clip.length;
    await tick();
    if (editorEl) {
      try {
        editorEl.focus({ preventScroll: true });
        editorEl.setSelectionRange(nextPos, nextPos);
      } catch {}
    }
    try { navigator.vibrate?.(10); } catch {}
    flashBadge('붙여넣음');
  }

  function handleSaveFile() {
    ctxMenu = null;
    persistCurrent(true);
    const body = noteText.trim();
    if (!body) return;
    const title = isSelfRoom ? 'GroundTalk_MyMemo' : `GroundTalk_Note_${roomId.slice(-4)}`;
    onSaveToPhone(title, body);
  }

  function handleArchiveToGroundBox() {
    ctxMenu = null;
    persistCurrent(false);
    const body = noteText.trim();
    if (!body) {
      flashBadge('내용 없음');
      return;
    }
    const title = isSelfRoom ? 'GroundTalk 내 메모' : `GroundTalk 메모 (${roomId.slice(-4)})`;
    const ok = getNativePtyBridge()?.archiveToGroundBox?.(title, body, isSelfRoom ? 'command' : 'memo');
    if (ok) {
      try { navigator.vibrate?.(12); } catch {}
      flashBadge('GroundBox 전송됨');
    } else {
      onSaveToPhone(title, body);
      flashBadge('파일 저장됨');
    }
  }

  function handleEditorInput(e: Event) {
    ctxMenu = null;
    const el = e.currentTarget as HTMLTextAreaElement;
    const cur = el.value;
    const prev = prevNoteText;

    // Pure single Enter -> visually jumps cleanly to the next ruled text line across decorative empty rows!
    let finishedLine = '';
    if (cur.length === prev.length + 1) {
      const caret = el.selectionStart ?? cur.length;
      if (caret > 0 && cur[caret - 1] === '\n') {
        const before = cur.slice(0, caret - 1);
        const lastNl = before.lastIndexOf('\n');
        finishedLine = before.slice(lastNl + 1).trim();
      }
    }
    noteText = cur;
    prevNoteText = cur;
    persistCurrent(false);

    // Notepad doubles as a simple terminal: pressing Enter on any command line runs it cleanly!
    if (isSelfRoom && onRunCommand && finishedLine && !finishedLine.startsWith('#') && isShellCommandText(finishedLine)) {
      onRunCommand(finishedLine);
      flashBadge('실행됨');
    }
  }

  onMount(() => {
    const win = window as unknown as Record<string, unknown>;
    const prevNoteCb = win.__gtOnNotesFileChanged;
    win.__gtOnNotesFileChanged = (diskContent: string) => {
      if (typeof prevNoteCb === 'function') prevNoteCb(diskContent);
      if (!isSelfRoom || typeof diskContent !== 'string') return;
      if (diskContent !== noteText) {
        noteText = diskContent;
        prevNoteText = diskContent;
        try { localStorage.setItem(noteKey(roomId), diskContent); } catch {}
        flashBadge('동기화됨');
      }
    };
    return () => {
      win.__gtOnNotesFileChanged = prevNoteCb;
      cancelLongPressTimer();
      if (saveTimer) clearTimeout(saveTimer);
    };
  });

  $effect(() => {
    if (roomId && roomId !== lastLoadedRoom) {
      lastLoadedRoom = roomId;
      ctxMenu = null;
      loadForRoom(roomId);
    }
  });
</script>

<!-- 3. OUT: Pure Clean Notepad + Long-Press Copy / Line Copy / Paste Popup -->
<div
  bind:this={rootEl}
  class={`absolute inset-x-0 top-0 z-10 flex flex-col overflow-hidden ${isDarkTop ? 'text-slate-100' : 'text-slate-800'}`}
  style={stageBgStyle}
>
  {#if isPhotoTop}
    <div class="pointer-events-none absolute inset-0 bg-white/75 backdrop-blur-[1px]"></div>
  {/if}
  {#if heightPx > 36}
    <div class={`gt-hairline-b relative z-10 flex shrink-0 items-center justify-between gap-1.5 px-2.5 py-1.5 ${isDarkTop ? 'bg-zinc-900/90' : 'bg-white/95'}`}>
      <div class="flex min-w-0 items-center gap-1.5">
        <TalkIcons name="note" size={14} class="text-amber-600" />
        <span class={`text-[12px] font-bold ${isDarkTop ? 'text-slate-100' : 'text-slate-800'}`}>메모장</span>
        {#if savedLabel}
          <span class="truncate rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">{savedLabel}</span>
        {/if}
      </div>

      <div class="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onclick={handleArchiveToGroundBox}
          class={`inline-flex h-6.5 shrink-0 cursor-pointer items-center rounded-lg px-2 text-[10.5px] font-bold transition active:scale-95 ${isDarkTop ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30' : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'}`}
          title="GroundBox 안전 금고에 보관"
        >금고 보관</button>
        <button
          type="button"
          onclick={handleSaveFile}
          class={`inline-flex h-6.5 shrink-0 cursor-pointer items-center rounded-lg px-2.5 text-[10.5px] font-bold transition active:scale-95 ${isDarkTop ? 'bg-white text-zinc-900 hover:bg-zinc-200' : 'bg-[#111113] text-white hover:bg-zinc-800'}`}
          title="기기에 저장"
        >저장</button>
      </div>
    </div>

    <textarea
      bind:this={editorEl}
      value={noteText}
      oninput={handleEditorInput}
      onblur={() => persistCurrent(true)}
      onclick={() => { if (ctxMenu) ctxMenu = null; }}
      ontouchstart={onEditorTouchStart}
      ontouchmove={onEditorTouchMove}
      ontouchend={cancelLongPressTimer}
      ontouchcancel={cancelLongPressTimer}
      oncontextmenu={onEditorContextMenu}
      spellcheck={false}
      placeholder="메모 작성 · 길게 눌러 복사 · 줄 복사 · 붙여넣기"
      style={isDarkTop
        ? 'background-image: repeating-linear-gradient(to bottom, transparent 0px, transparent 15px, rgba(255, 255, 255, 0.12) 15px, rgba(255, 255, 255, 0.12) 16px); background-size: 100% 16px; background-position: 0 0; background-attachment: local; font-family: var(--gt-font-family);'
        : 'background-image: repeating-linear-gradient(to bottom, transparent 0px, transparent 15px, rgba(15, 23, 42, 0.085) 15px, rgba(15, 23, 42, 0.085) 16px); background-size: 100% 16px; background-position: 0 0; background-attachment: local; font-family: var(--gt-font-family);'}
      class={`relative z-10 min-h-0 flex-1 resize-none bg-transparent px-3.5 pt-[8px] pb-4 text-[12px] leading-[32px] outline-none placeholder:font-sans ${isDarkTop ? 'text-slate-100 placeholder:text-slate-400' : 'text-slate-800 placeholder:text-slate-400'}`}
    ></textarea>

    {#if ctxMenu}
      <!-- Floating Long-Press Action Pill: ONLY 복사 · 줄 복사 · 붙여넣기 -->
      <div
        data-no-stage-swipe="1"
        style={`left: ${Math.round(ctxMenu.x)}px; top: ${Math.round(ctxMenu.y)}px;`}
        class="absolute z-30 -translate-x-1/2 flex items-center overflow-hidden rounded-xl bg-[#141418] text-[12px] font-bold text-white shadow-xl ring-1 ring-white/15"
      >
        <button
          type="button"
          onmousedown={(e) => e.preventDefault()}
          ontouchstart={(e) => e.preventDefault()}
          onclick={handleMenuCopy}
          class="cursor-pointer px-3 py-2 transition hover:bg-white/10 active:bg-white/20"
        >복사</button>
        <span class="h-4 w-px bg-white/15"></span>
        <button
          type="button"
          onmousedown={(e) => e.preventDefault()}
          ontouchstart={(e) => e.preventDefault()}
          onclick={handleMenuLineCopy}
          class="cursor-pointer px-3 py-2 text-emerald-300 transition hover:bg-white/10 active:bg-white/20"
        >줄 복사</button>
        <span class="h-4 w-px bg-white/15"></span>
        <button
          type="button"
          onmousedown={(e) => e.preventDefault()}
          ontouchstart={(e) => e.preventDefault()}
          onclick={handleMenuPaste}
          class="cursor-pointer px-3 py-2 text-sky-300 transition hover:bg-white/10 active:bg-white/20"
        >붙여넣기</button>
      </div>
    {/if}
  {/if}
</div>
