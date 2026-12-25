<script lang="ts">
  // 1. IN: GroundTalk v3.36.0 — Clean Dual-File Notepad (~/notes/notepad.md & ~/notes/commands.md, Zero Command-Chip Clutter)
  import { onMount } from 'svelte';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';
  import {
    AGY_AUTO_CONTINUE_CMD,
    AGY_AUTO_INDEPENDENT_CMD,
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
    '# GroundTalk Commands (Enter on any line or tap ▶ to run)',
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
  let editorEl = $state<HTMLTextAreaElement | null>(null);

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

  function getActiveLineText(): string {
    const el = editorEl;
    const text = currentText;
    if (!text.trim()) return '';
    if (!el) return text.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#')) || '';
    const caret = el.selectionStart ?? text.length;
    const start = text.lastIndexOf('\n', Math.max(0, caret - 1)) + 1;
    const endIdx = text.indexOf('\n', caret);
    const end = endIdx === -1 ? text.length : endIdx;
    return text.slice(start, end).trim();
  }

  function handleRunCurrentLine() {
    const line = getActiveLineText();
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

  function handleSaveFile() {
    persistCurrent(true);
    const body = currentText.trim();
    if (!body) return;
    const title = isSelfRoom
      ? (activeTab === 'commands' ? 'GroundTalk_commands' : 'GroundTalk_MyMemo')
      : `GroundTalk_Note_${roomId.slice(-4)}`;
    onSaveToPhone(title, body);
  }

  function handleCopy() {
    const line = getActiveLineText();
    const txt = line && !line.startsWith('#') ? line : currentText.trim();
    if (!txt) return;
    try { navigator.clipboard?.writeText(txt); } catch {}
    flashBadge('복사됨');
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
    };
  });

  $effect(() => {
    if (roomId && roomId !== lastLoadedRoom) {
      lastLoadedRoom = roomId;
      loadForRoom(roomId);
    }
  });
</script>

<!-- 3. OUT: Ultra-Clean Notepad with Embedded Command File (~/notes/commands.md & ~/notes/notepad.md) -->
<div
  class="absolute inset-x-0 top-0 z-10 flex flex-col overflow-hidden bg-[#fafaf8] text-slate-800"
  style={`height: ${Math.max(0, Math.round(heightPx))}px;`}
>
  {#if heightPx > 36}
    <div class="gt-hairline-b flex shrink-0 items-center justify-between gap-1.5 bg-white/95 px-2.5 py-1.5">
      <div class="flex min-w-0 items-center gap-1">
        {#if isSelfRoom}
          <button
            type="button"
            onclick={() => { activeTab = 'commands'; }}
            class={`cursor-pointer rounded-lg px-2 py-0.5 text-[11.5px] font-bold transition ${
              activeTab === 'commands' ? 'bg-slate-900 text-white' : 'text-slate-500 hover:bg-slate-100'
            }`}
          >commands.md</button>
          <button
            type="button"
            onclick={() => { activeTab = 'memo'; }}
            class={`cursor-pointer rounded-lg px-2 py-0.5 text-[11.5px] font-bold transition ${
              activeTab === 'memo' ? 'bg-slate-900 text-white' : 'text-slate-500 hover:bg-slate-100'
            }`}
          >notepad.md</button>
        {:else}
          <TalkIcons name="note" size={14} class="text-amber-600" />
          <span class="text-[12px] font-bold text-slate-800">메모장</span>
        {/if}
        {#if savedLabel}
          <span class="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">{savedLabel}</span>
        {/if}
      </div>

      <div class="flex shrink-0 items-center gap-1">
        {#if isSelfRoom}
          <button
            type="button"
            onclick={handleRunCurrentLine}
            class="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-lg bg-blue-600 px-2 text-[11px] font-bold text-white transition hover:bg-blue-500 active:scale-95"
            title="현재 커서 줄 실행"
          >▶ 실행</button>
        {/if}
        <button
          type="button"
          onclick={handleCopy}
          class="inline-flex h-6.5 cursor-pointer items-center rounded-lg bg-slate-100 px-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-200"
        >복사</button>
        <button
          type="button"
          onclick={handleSaveFile}
          class="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-lg bg-[#111113] px-2 text-[11px] font-bold text-white transition hover:bg-zinc-800 active:scale-95"
          title="기기에 저장"
        >저장</button>
      </div>
    </div>

    <textarea
      bind:this={editorEl}
      value={currentText}
      oninput={handleEditorInput}
      onblur={() => persistCurrent(true)}
      spellcheck={false}
      placeholder={isSelfRoom && activeTab === 'commands'
        ? '명령어 파일 (~/notes/commands.md) · 줄 끝에서 Enter 또는 ▶ 실행'
        : '메모 파일 (~/notes/notepad.md) · 자동 저장'}
      class={`min-h-0 flex-1 resize-none bg-transparent px-3.5 py-2.5 leading-[1.6] text-slate-800 outline-none placeholder:text-slate-400 ${
        isSelfRoom && activeTab === 'commands' ? 'font-mono text-[12px]' : 'text-[13px]'
      }`}
    ></textarea>
  {/if}
</div>
