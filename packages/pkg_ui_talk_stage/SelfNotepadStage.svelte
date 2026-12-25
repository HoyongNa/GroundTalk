<script lang="ts">
  // 1. IN: GroundTalk v3.37.0 — Clean Dual-File Notepad (commands.md / notepad.md) with 1-Tap Whole-Line Copy & Native Android Clipboard
  import { onMount } from 'svelte';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';
  import {
    AGY_AUTO_CONTINUE_CMD,
    AGY_AUTO_INDEPENDENT_CMD,
    copyTextReliable,
    getNativePtyBridge,
    isShellCommandText,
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
    onPromptText,
    onSaveToPhone,
  }: Props = $props();

  const DEFAULT_COMMANDS_FILE = [
    '# GroundTalk Commands (Tap any line to copy · Enter or ▶ to run)',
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
  let lineCopyMode = $state(false);
  let copiedLineIdx = $state(-1);
  let noteText = $state('');
  let prevNoteText = '';
  let cmdText = $state(DEFAULT_COMMANDS_FILE);
  let prevCmdText = DEFAULT_COMMANDS_FILE;
  let savedLabel = $state('');
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let copiedRowTimer: ReturnType<typeof setTimeout> | null = null;
  let lastLoadedRoom = $state('');
  let editorEl = $state<HTMLTextAreaElement | null>(null);

  let currentText = $derived(isSelfRoom && activeTab === 'commands' ? cmdText : noteText);
  let parsedLines = $derived(
    currentText
      .split('\n')
      .map((raw, idx) => ({ idx, raw, trimmed: raw.trim() }))
      .filter((l) => l.trimmed.length > 0)
  );

  function noteKey(rid: string): string {
    return `gt_top_notepad_v1_${rid}`;
  }
  const CMD_FILE_STORAGE_KEY = 'gt_commands_file_v1';

  function flashBadge(msg: string) {
    savedLabel = msg;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { savedLabel = ''; }, 1500);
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

  function getActiveLineBounds(): { start: number; end: number; text: string } {
    const el = editorEl;
    const text = currentText;
    if (!text.trim()) return { start: 0, end: 0, text: '' };
    if (!el) {
      const first = text.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#')) || text.trim();
      return { start: 0, end: first.length, text: first };
    }
    const selStart = el.selectionStart ?? text.length;
    const selEnd = el.selectionEnd ?? selStart;
    if (selEnd > selStart) {
      return { start: selStart, end: selEnd, text: text.slice(selStart, selEnd) };
    }
    const start = text.lastIndexOf('\n', Math.max(0, selStart - 1)) + 1;
    const endIdx = text.indexOf('\n', selStart);
    const end = endIdx === -1 ? text.length : endIdx;
    return { start, end, text: text.slice(start, end) };
  }

  function handleRunCurrentLine() {
    const line = getActiveLineBounds().text.trim();
    if (!line || line.startsWith('#')) {
      flashBadge('명령어 줄 선택');
      return;
    }
    persistCurrent(false);
    if (isSelfRoom && isShellCommandText(line)) {
      onRunCommand(line);
      flashBadge('실행됨');
    } else {
      onPromptText(line);
      flashBadge('전송됨');
    }
  }

  function handleCopyLine() {
    const bounds = getActiveLineBounds();
    const txt = bounds.text.trim();
    if (!txt) {
      flashBadge('복사할 줄 없음');
      return;
    }
    // Select the whole line in the editor so user visually confirms the exact copied line!
    if (editorEl && bounds.end > bounds.start) {
      try {
        editorEl.focus({ preventScroll: true });
        editorEl.setSelectionRange(bounds.start, bounds.end);
      } catch {}
    }
    copyTextReliable(txt);
    try { navigator.vibrate?.(10); } catch {}
    flashBadge('줄 복사됨');
  }

  function handleCopyAll() {
    const txt = currentText.trim();
    if (!txt) return;
    copyTextReliable(txt);
    try { navigator.vibrate?.(10); } catch {}
    flashBadge('전체 복사됨');
  }

  function copySingleLineRow(lineText: string, idx: number) {
    const clean = lineText.trim();
    if (!clean) return;
    copyTextReliable(clean);
    try { navigator.vibrate?.(10); } catch {}
    copiedLineIdx = idx;
    if (copiedRowTimer) clearTimeout(copiedRowTimer);
    copiedRowTimer = setTimeout(() => { copiedLineIdx = -1; }, 1200);
    flashBadge('줄 복사됨');
  }

  function runSingleLineRow(lineText: string) {
    const clean = lineText.trim();
    if (!clean || clean.startsWith('#')) return;
    persistCurrent(false);
    if (isSelfRoom && isShellCommandText(clean)) {
      onRunCommand(clean);
      flashBadge('실행됨');
    } else {
      onPromptText(clean);
      flashBadge('전송됨');
    }
  }

  function handleSaveFile() {
    persistCurrent(true);
    const body = currentText.trim();
    if (!body) return;
    const title = isSelfRoom
      ? (activeTab === 'commands' ? 'GroundTalk_commands' : 'GroundTalk_MyMemo')
      : `GroundTalk_Note_${roomId.slice(-4)}`;
    onSaveToPhone(title, body);
  }

  function handleEditorInput(e: Event) {
    const el = e.currentTarget as HTMLTextAreaElement;
    const cur = el.value;
    const prev = isSelfRoom && activeTab === 'commands' ? prevCmdText : prevNoteText;
    if (isSelfRoom && activeTab === 'commands') {
      cmdText = cur;
      prevCmdText = cur;
    } else {
      noteText = cur;
      prevNoteText = cur;
    }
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
      if (saveTimer) clearTimeout(saveTimer);
      if (copiedRowTimer) clearTimeout(copiedRowTimer);
    };
  });

  $effect(() => {
    if (roomId && roomId !== lastLoadedRoom) {
      lastLoadedRoom = roomId;
      loadForRoom(roomId);
    }
  });
</script>

<!-- 3. OUT: Clean Dual-File Notepad with 1-Tap Whole-Line Copy Mode & Guaranteed Android Clipboard -->
<div
  class="absolute inset-x-0 top-0 z-10 flex flex-col overflow-hidden bg-[#fafaf8] text-slate-800"
  style={`height: ${Math.max(0, Math.round(heightPx))}px;`}
>
  {#if heightPx > 36}
    <div class="gt-hairline-b flex shrink-0 items-center justify-between gap-1 bg-white/95 px-2 py-1.5">
      <div class="flex min-w-0 items-center gap-1">
        {#if isSelfRoom}
          <button
            type="button"
            onclick={() => { activeTab = 'commands'; }}
            class={`cursor-pointer rounded-lg px-2 py-0.5 text-[11px] font-bold transition ${
              activeTab === 'commands' ? 'bg-slate-900 text-white' : 'text-slate-500 hover:bg-slate-100'
            }`}
          >commands.md</button>
          <button
            type="button"
            onclick={() => { activeTab = 'memo'; }}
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

      <div class="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onclick={() => { lineCopyMode = !lineCopyMode; }}
          class={`inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-lg px-2 text-[10.5px] font-bold transition active:scale-95 ${
            lineCopyMode ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
          title="한 줄씩 탭해서 전체 복사 / 편집 전환"
        >{lineCopyMode ? '편집' : '줄 선택'}</button>
        {#if !lineCopyMode}
          {#if isSelfRoom}
            <button
              type="button"
              onclick={handleRunCurrentLine}
              class="inline-flex h-6.5 cursor-pointer items-center rounded-lg bg-blue-600 px-2 text-[10.5px] font-bold text-white transition hover:bg-blue-500 active:scale-95"
              title="현재 커서 줄 실행"
            >▶</button>
          {/if}
          <button
            type="button"
            onclick={handleCopyLine}
            class="inline-flex h-6.5 cursor-pointer items-center rounded-lg bg-slate-100 px-2 text-[10.5px] font-semibold text-slate-700 hover:bg-slate-200 active:scale-95"
            title="커서가 있는 전체 줄 복사"
          >줄 복사</button>
        {:else}
          <button
            type="button"
            onclick={handleCopyAll}
            class="inline-flex h-6.5 cursor-pointer items-center rounded-lg bg-slate-100 px-2 text-[10.5px] font-semibold text-slate-700 hover:bg-slate-200 active:scale-95"
            title="파일 전체 복사"
          >전체</button>
        {/if}
        <button
          type="button"
          onclick={handleSaveFile}
          class="inline-flex h-6.5 cursor-pointer items-center rounded-lg bg-[#111113] px-2 text-[10.5px] font-bold text-white transition hover:bg-zinc-800 active:scale-95"
          title="기기에 저장"
        >저장</button>
      </div>
    </div>

    {#if lineCopyMode}
      <!-- Notion-Style 1-Tap Whole-Line Copy List -->
      <div class="min-h-0 flex-1 overflow-y-auto px-2.5 py-2 space-y-1">
        {#if parsedLines.length === 0}
          <div class="py-8 text-center text-[12px] text-slate-400">내용이 비어 있습니다 · 상단 "편집"을 눌러 작성하세요</div>
        {:else}
          {#each parsedLines as line (line.idx)}
            {@const isHeading = line.trimmed.startsWith('#')}
            {@const isCopied = copiedLineIdx === line.idx}
            <div
              class={`flex items-center gap-1.5 rounded-xl px-2.5 py-2 transition ${
                isCopied
                  ? 'bg-emerald-50 ring-1 ring-emerald-400/70'
                  : isHeading
                    ? 'bg-slate-100/75 text-slate-500'
                    : 'bg-white shadow-[0_1px_2px_rgba(15,23,42,0.05)] ring-1 ring-slate-200/80'
              }`}
            >
              <button
                type="button"
                onclick={() => copySingleLineRow(line.trimmed, line.idx)}
                class={`min-w-0 flex-1 cursor-pointer text-left leading-[1.45] break-all active:opacity-75 ${
                  isSelfRoom && activeTab === 'commands' ? 'font-mono text-[11.5px]' : 'text-[12.5px]'
                } ${isHeading ? 'font-semibold text-slate-500' : 'text-slate-800'}`}
                title="탭하여 이 줄 전체 복사"
              >
                {line.trimmed}
              </button>
              <button
                type="button"
                onclick={() => copySingleLineRow(line.trimmed, line.idx)}
                class={`shrink-0 cursor-pointer rounded-lg px-2 py-1 text-[10.5px] font-bold transition active:scale-95 ${
                  isCopied ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >{isCopied ? '복사됨 ✓' : '복사'}</button>
              {#if isSelfRoom && !isHeading}
                <button
                  type="button"
                  onclick={() => runSingleLineRow(line.trimmed)}
                  class="shrink-0 cursor-pointer rounded-lg bg-blue-600 px-2 py-1 text-[10.5px] font-bold text-white hover:bg-blue-500 active:scale-95"
                  title="바로 실행"
                >▶</button>
              {/if}
            </div>
          {/each}
        {/if}
      </div>
    {:else}
      <textarea
        bind:this={editorEl}
        value={currentText}
        oninput={handleEditorInput}
        onblur={() => persistCurrent(true)}
        spellcheck={false}
        placeholder={isSelfRoom && activeTab === 'commands'
          ? '명령어 파일 (~/notes/commands.md) · 줄 끝 Enter 또는 ▶ 실행 · "줄 선택"으로 1탭 줄 전체 복사'
          : '메모 파일 (~/notes/notepad.md) · "줄 선택"으로 1탭 줄 전체 복사'}
        class={`min-h-0 flex-1 resize-none bg-transparent px-3.5 py-2.5 leading-[1.6] text-slate-800 outline-none placeholder:text-slate-400 ${
          isSelfRoom && activeTab === 'commands' ? 'font-mono text-[12px]' : 'text-[13px]'
        }`}
      ></textarea>
    {/if}
  {/if}
</div>
