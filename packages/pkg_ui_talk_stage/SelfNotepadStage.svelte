<script lang="ts">
  // 1. IN: GroundTalk v4.3.5 — Tight 18px Subtle Ruled Notebook + Spacious 3-Line Block Per Sentence + Auto-Migrate Existing Memos
  import { onMount, tick } from 'svelte';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';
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
    onRunCommand?: (cmd: string) => void;
    onSaveToPhone: (title: string, content: string) => void;
  }
  let {
    roomId,
    heightPx,
    isSelfRoom,
    onRunCommand,
    onSaveToPhone,
  }: Props = $props();

  const SEED_COMMANDS = [
    AGY_AUTO_FRESH_CMD,
    AGY_AUTO_CONTINUE_CMD,
    'agy --mode auto --dangerously-skip-permissions --resume <ID>',
    'agy off',
  ];

  // Spacious 3-line block per sentence: [Line 1: blank, Line 2: content, Line 3: blank, Line 4: blank, Line 5: next content...]
  const INITIAL_SELF_NOTE = `\n${SEED_COMMANDS.join('\n\n\n')}\n`;
  const LEGACY_SINGLE_SPACED_SEED = SEED_COMMANDS.join('\n');
  const LEGACY_DOUBLE_SPACED_SEED = SEED_COMMANDS.join('\n\n');
  const LEGACY_V433_SEED = `\n${SEED_COMMANDS.join('\n\n')}\n`;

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
    return `gt_top_notepad_v435_migrated_${rid}`;
  }

  /** Reformats any existing memo lines into the spacious [blank / content / blank / blank] 3-line block layout */
  function formatToSpaciousBlocks(raw: string): string {
    const entries = String(raw || '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    if (entries.length === 0) return '';
    return `\n${entries.join('\n\n\n')}\n`;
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
      // Upgrade untouched legacy seeds cleanly to 3-line block spacing
      if (
        isSelfRoom &&
        (!chosen.trim() ||
          chosen.includes('# GroundTalk AI 실행 명령어') ||
          chosen.trim() === LEGACY_SINGLE_SPACED_SEED ||
          chosen.trim() === LEGACY_DOUBLE_SPACED_SEED ||
          chosen === LEGACY_V433_SEED)
      ) {
        chosen = INITIAL_SELF_NOTE;
      } else if (chosen.trim().length > 0 && localStorage.getItem(migrateFlagKey(rid)) !== '1') {
        // One-time migration: apply [blank / content / blank / blank] layout to all existing user memos!
        chosen = formatToSpaciousBlocks(chosen);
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

  async function handleEditorInput(e: Event) {
    ctxMenu = null;
    const el = e.currentTarget as HTMLTextAreaElement;
    let cur = el.value;
    const prev = prevNoteText;

    // Spacious 3-line block per sentence: finishing a sentence with Enter inserts 2 empty ruled lines (below current + above next)
    let finishedLine = '';
    if (cur.length === prev.length + 1) {
      const caret = el.selectionStart ?? cur.length;
      if (caret > 0 && cur[caret - 1] === '\n') {
        const before = cur.slice(0, caret - 1);
        const lastNl = before.lastIndexOf('\n');
        finishedLine = before.slice(lastNl + 1).trim();
        const nextChar = cur[caret] ?? '';
        if (finishedLine.length > 0 && nextChar !== '\n') {
          cur = cur.slice(0, caret) + '\n\n' + cur.slice(caret);
          noteText = cur;
          prevNoteText = cur;
          persistCurrent(false);
          const nextPos = caret + 2;
          await tick();
          try { el.setSelectionRange(nextPos, nextPos); } catch {}
        } else {
          noteText = cur;
          prevNoteText = cur;
          persistCurrent(false);
        }
      } else {
        noteText = cur;
        prevNoteText = cur;
        persistCurrent(false);
      }
    } else {
      noteText = cur;
      prevNoteText = cur;
      persistCurrent(false);
    }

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
  class="absolute inset-x-0 top-0 z-10 flex flex-col overflow-hidden bg-[#fafaf8] text-slate-800"
  style={`height: ${Math.max(0, Math.round(heightPx))}px;`}
>
  {#if heightPx > 36}
    <div class="gt-hairline-b flex shrink-0 items-center justify-between gap-1.5 bg-white/95 px-2.5 py-1.5">
      <div class="flex min-w-0 items-center gap-1.5">
        <TalkIcons name="note" size={14} class="text-amber-600" />
        <span class="text-[12px] font-bold text-slate-800">메모장</span>
        {#if savedLabel}
          <span class="truncate rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">{savedLabel}</span>
        {/if}
      </div>

      <button
        type="button"
        onclick={handleSaveFile}
        class="inline-flex h-6.5 shrink-0 cursor-pointer items-center rounded-lg bg-[#111113] px-2.5 text-[10.5px] font-bold text-white transition hover:bg-zinc-800 active:scale-95"
        title="기기에 저장"
      >저장</button>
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
      style="background-image: repeating-linear-gradient(to bottom, transparent 0px, transparent 17px, rgba(15, 23, 42, 0.075) 17px, rgba(15, 23, 42, 0.075) 18px); background-size: 100% 18px; background-position: 0 8px; background-attachment: local;"
      class="min-h-0 flex-1 resize-none bg-transparent px-3.5 py-2 font-mono text-[12px] leading-[18px] text-slate-800 outline-none placeholder:font-sans placeholder:text-slate-400"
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
