<script lang="ts">
  // 1. IN: GroundTalk v3.38.0 — Ultra-Clean Dual-File Notepad (commands.md / notepad.md) with Long-Press Copy / Line Copy / Paste Menu
  import { onMount, tick } from 'svelte';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';
  import {
    AGY_AUTO_CONTINUE_CMD,
    AGY_AUTO_INDEPENDENT_CMD,
    copyTextReliable,
    getNativePtyBridge,
    isShellCommandText,
    pasteTextReliable,
  } from './talk_ai_orchestrator';

  interface Props {
    roomId: string;
    heightPx: number;
    isSelfRoom: boolean;
    onRunCommand: (cmd: string) => void;
    onPromptText: (text: string) => void;
    onSaveToPhone: (title: string, content: string) => void;
  }
  let {
    roomId,
    heightPx,
    isSelfRoom,
    onRunCommand,
    onPromptText: _onPromptText,
    onSaveToPhone,
  }: Props = $props();

  const DEFAULT_COMMANDS_FILE = [
    '# GroundTalk Commands (Enter on any line to run · Long-press for Copy / Line Copy / Paste)',
    AGY_AUTO_INDEPENDENT_CMD,
    'agy --list',
    'agy --mode auto --dangerously-skip-permissions --resume <ID>',
    'agy off',
    AGY_AUTO_CONTINUE_CMD,
    'notes',
    'python3 --version',
    'mkvenv',
    'git status',
    'ls -la',
  ].join('\n');

  type NoteTab = 'commands' | 'memo';
  let activeTab = $state<NoteTab>('commands');
  let noteText = $state('');
  let prevNoteText = '';
  let cmdText = $state(DEFAULT_COMMANDS_FILE);
  let prevCmdText = DEFAULT_COMMANDS_FILE;
  let savedLabel = $state('');
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let lastLoadedRoom = $state('');
  let rootEl = $state<HTMLDivElement | null>(null);
  let editorEl = $state<HTMLTextAreaElement | null>(null);

  // Long-press floating menu state (ONLY: 복사 · 줄 복사 · 붙여넣기)
  let ctxMenu = $state<{ x: number; y: number } | null>(null);
  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let pressOrigin: { x: number; y: number } | null = null;

  let currentText = $derived(isSelfRoom && activeTab === 'commands' ? cmdText : noteText);

  function noteKey(rid: string): string {
    return `gt_top_notepad_v1_${rid}`;
  }
  const CMD_FILE_STORAGE_KEY = 'gt_commands_file_v1';

  function flashBadge(msg: string) {
    savedLabel = msg;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { savedLabel = ''; }, 1400);
  }

  function loadForRoom(rid: string) {
    try {
      const local = localStorage.getItem(noteKey(rid)) || '';
      const disk = isSelfRoom ? (getNativePtyBridge()?.notesSyncRead?.() || '') : '';
      const chosen = disk.trim().length > 0 && !local.trim() ? disk : local;
      noteText = chosen;
      prevNoteText = chosen;
      if (isSelfRoom && chosen !== disk) {
        getNativePtyBridge()?.notesSyncWrite?.(chosen);
      }
    } catch {
      noteText = '';
      prevNoteText = '';
    }
    if (isSelfRoom) {
      try {
        const diskCmds = getNativePtyBridge()?.commandsSyncRead?.() || '';
        const localCmds = localStorage.getItem(CMD_FILE_STORAGE_KEY) || '';
        const chosenCmds = diskCmds.trim() ? diskCmds : (localCmds.trim() ? localCmds : DEFAULT_COMMANDS_FILE);
        cmdText = chosenCmds;
        prevCmdText = chosenCmds;
        localStorage.setItem(CMD_FILE_STORAGE_KEY, chosenCmds);
        if (chosenCmds !== diskCmds) {
          getNativePtyBridge()?.commandsSyncWrite?.(chosenCmds);
        }
      } catch {
        cmdText = DEFAULT_COMMANDS_FILE;
        prevCmdText = DEFAULT_COMMANDS_FILE;
      }
    } else {
      activeTab = 'memo';
    }
  }

  function setCurrentText(next: string) {
    if (isSelfRoom && activeTab === 'commands') {
      cmdText = next;
      prevCmdText = next;
    } else {
      noteText = next;
      prevNoteText = next;
    }
  }

  function persistCurrent(showBadge = true) {
    try {
      if (isSelfRoom && activeTab === 'commands') {
        localStorage.setItem(CMD_FILE_STORAGE_KEY, cmdText);
        getNativePtyBridge()?.commandsSyncWrite?.(cmdText);
      } else {
        localStorage.setItem(noteKey(roomId), noteText);
        if (isSelfRoom) getNativePtyBridge()?.notesSyncWrite?.(noteText);
      }
      if (showBadge) flashBadge('저장됨');
    } catch {}
  }

  function getLineBoundsAtCaret(): { start: number; end: number; text: string } {
    const text = currentText;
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
    const text = currentText;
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
    const text = currentText;
    const el = editorEl;
    const s = el?.selectionStart ?? text.length;
    const e = el?.selectionEnd ?? s;
    const next = text.slice(0, s) + clip + text.slice(e);
    setCurrentText(next);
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
    const body = currentText.trim();
    if (!body) return;
    const title = isSelfRoom
      ? (activeTab === 'commands' ? 'GroundTalk_commands' : 'GroundTalk_MyMemo')
      : `GroundTalk_Note_${roomId.slice(-4)}`;
    onSaveToPhone(title, body);
  }

  function handleEditorInput(e: Event) {
    ctxMenu = null;
    const el = e.currentTarget as HTMLTextAreaElement;
    const cur = el.value;
    const prev = isSelfRoom && activeTab === 'commands' ? prevCmdText : prevNoteText;
    setCurrentText(cur);
    persistCurrent(false);

    // Android IME-safe Enter detection: pressing Enter on a command line runs it directly in terminal!
    if (isSelfRoom && cur.length === prev.length + 1) {
      const caret = el.selectionStart ?? cur.length;
      if (caret > 0 && cur[caret - 1] === '\n') {
        const before = cur.slice(0, caret - 1);
        const lastNl = before.lastIndexOf('\n');
        const finishedLine = before.slice(lastNl + 1).trim();
        if (finishedLine && !finishedLine.startsWith('#') && isShellCommandText(finishedLine)) {
          onRunCommand(finishedLine);
          flashBadge('터미널 실행');
        }
      }
    }
  }

  onMount(() => {
    const win = window as unknown as Record<string, unknown>;
    const prevNoteCb = win.__gtOnNotesFileChanged;
    const prevCmdCb = win.__gtOnCommandsFileChanged;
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
    win.__gtOnCommandsFileChanged = (diskCmds: string) => {
      if (typeof prevCmdCb === 'function') prevCmdCb(diskCmds);
      if (!isSelfRoom || typeof diskCmds !== 'string') return;
      if (diskCmds !== cmdText) {
        cmdText = diskCmds;
        prevCmdText = diskCmds;
        try { localStorage.setItem(CMD_FILE_STORAGE_KEY, diskCmds); } catch {}
        flashBadge('ID 저장됨');
      }
    };
    return () => {
      win.__gtOnNotesFileChanged = prevNoteCb;
      win.__gtOnCommandsFileChanged = prevCmdCb;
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

<!-- 3. OUT: Ultra-Clean Notepad (commands.md / notepad.md) + Long-Press Copy / Line Copy / Paste Popup -->
<div
  bind:this={rootEl}
  class="absolute inset-x-0 top-0 z-10 flex flex-col overflow-hidden bg-[#fafaf8] text-slate-800"
  style={`height: ${Math.max(0, Math.round(heightPx))}px;`}
>
  {#if heightPx > 36}
    <div class="gt-hairline-b flex shrink-0 items-center justify-between gap-1.5 bg-white/95 px-2.5 py-1.5">
      <div class="flex min-w-0 items-center gap-1">
        {#if isSelfRoom}
          <button
            type="button"
            onclick={() => { activeTab = 'commands'; ctxMenu = null; }}
            class={`cursor-pointer rounded-lg px-2 py-0.5 text-[11px] font-bold transition ${
              activeTab === 'commands' ? 'bg-slate-900 text-white' : 'text-slate-500 hover:bg-slate-100'
            }`}
          >commands.md</button>
          <button
            type="button"
            onclick={() => { activeTab = 'memo'; ctxMenu = null; }}
            class={`cursor-pointer rounded-lg px-2 py-0.5 text-[11px] font-bold transition ${
              activeTab === 'memo' ? 'bg-slate-900 text-white' : 'text-slate-500 hover:bg-slate-100'
            }`}
          >notepad.md</button>
        {:else}
          <TalkIcons name="note" size={14} class="text-amber-600" />
          <span class="text-[12px] font-bold text-slate-800">메모장</span>
        {/if}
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
      value={currentText}
      oninput={handleEditorInput}
      onblur={() => persistCurrent(true)}
      onclick={() => { if (ctxMenu) ctxMenu = null; }}
      ontouchstart={onEditorTouchStart}
      ontouchmove={onEditorTouchMove}
      ontouchend={cancelLongPressTimer}
      ontouchcancel={cancelLongPressTimer}
      oncontextmenu={onEditorContextMenu}
      spellcheck={false}
      placeholder={isSelfRoom && activeTab === 'commands'
        ? '명령어 파일 (~/notes/commands.md) · 길게 눌러 복사 · 줄 복사 · 붙여넣기'
        : '메모 파일 (~/notes/notepad.md) · 길게 눌러 복사 · 줄 복사 · 붙여넣기'}
      class={`min-h-0 flex-1 resize-none bg-transparent px-3.5 py-2.5 leading-[1.6] text-slate-800 outline-none placeholder:text-slate-400 ${
        isSelfRoom && activeTab === 'commands' ? 'font-mono text-[12px]' : 'text-[13px]'
      }`}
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
