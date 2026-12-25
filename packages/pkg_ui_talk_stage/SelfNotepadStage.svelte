<script lang="ts">
  // 1. IN: GroundTalk v3.27.0 — Swipeable Top Notepad & Frequently-Used Command Pad (Mobile Dev Notes + Prompting)
  import { onMount } from 'svelte';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';
  import {
    AGY_AUTO_CONTINUE_CMD,
    AGY_AUTO_FRESH_CMD,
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

  const DEFAULT_CMDS = [AGY_AUTO_INDEPENDENT_CMD, 'notes', 'python3 --version', 'mkvenv', 'git status', 'ls -la', AGY_AUTO_CONTINUE_CMD];
  const CMD_STORAGE_KEY = 'gt_dev_freq_cmds_v1';

  let noteText = $state('');
  let prevNoteText = '';
  let freqCmds = $state<string[]>([...DEFAULT_CMDS]);
  let addingCmd = $state(false);
  let newCmdDraft = $state('');
  let savedLabel = $state('');
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let lastLoadedRoom = $state('');

  function noteKey(rid: string): string {
    return `gt_top_notepad_v1_${rid}`;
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
    try {
      const raw = localStorage.getItem(CMD_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const cleaned = parsed
            .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            .map((c) => (c.trim() === 'agy' ? AGY_AUTO_CONTINUE_CMD : c.trim()));
          if (!cleaned.includes(AGY_AUTO_INDEPENDENT_CMD)) cleaned.unshift(AGY_AUTO_INDEPENDENT_CMD);
          freqCmds = Array.from(new Set(cleaned)).slice(0, 24);
        }
      }
    } catch {}
  }

  function persistNoteNow(showBadge = true) {
    try {
      localStorage.setItem(noteKey(roomId), noteText);
      if (isSelfRoom) {
        getNativePtyBridge()?.notesSyncWrite?.(noteText);
      }
      if (showBadge) {
        savedLabel = '저장됨';
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => { savedLabel = ''; }, 1400);
      }
    } catch {}
  }

  function persistCmds(next: string[]) {
    freqCmds = next;
    try { localStorage.setItem(CMD_STORAGE_KEY, JSON.stringify(next)); } catch {}
  }

  function addFreqCommand() {
    const clean = newCmdDraft.trim();
    if (!clean) { addingCmd = false; return; }
    const next = [clean, ...freqCmds.filter((c) => c !== clean)].slice(0, 24);
    persistCmds(next);
    newCmdDraft = '';
    addingCmd = false;
  }

  function removeFreqCommand(cmd: string) {
    persistCmds(freqCmds.filter((c) => c !== cmd));
  }

  function copyFreqCommand(cmd: string) {
    try { navigator.clipboard?.writeText(cmd); } catch {}
    savedLabel = '복사됨';
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { savedLabel = ''; }, 1200);
  }

  function handleSaveFile() {
    persistNoteNow(true);
    const body = noteText.trim() || freqCmds.join('\n');
    if (!body) return;
    onSaveToPhone(isSelfRoom ? 'GroundTalk_MyMemo' : `GroundTalk_Note_${roomId.slice(-4)}`, body);
  }

  function handleCopy() {
    const txt = noteText.trim();
    if (!txt) return;
    try { navigator.clipboard?.writeText(txt); } catch {}
    savedLabel = '복사됨';
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { savedLabel = ''; }, 1200);
  }

  function handleNoteInput(e: Event) {
    const el = e.currentTarget as HTMLTextAreaElement;
    const cur = noteText;
    const prev = prevNoteText;
    prevNoteText = cur;
    persistNoteNow(false);

    // Android IME-safe Enter detection: if user just finished a line with Enter and it's a command -> run in terminal!
    if (isSelfRoom && cur.length === prev.length + 1) {
      const caret = el.selectionStart ?? cur.length;
      if (caret > 0 && cur[caret - 1] === '\n') {
        const before = cur.slice(0, caret - 1);
        const lastNl = before.lastIndexOf('\n');
        const finishedLine = before.slice(lastNl + 1).trim();
        if (finishedLine && isShellCommandText(finishedLine)) {
          onRunCommand(finishedLine);
          savedLabel = '터미널 실행';
          if (saveTimer) clearTimeout(saveTimer);
          saveTimer = setTimeout(() => { savedLabel = ''; }, 1400);
        }
      }
    }
  }

  function handlePromptSend() {
    const txt = noteText.trim();
    if (!txt) return;
    persistNoteNow(false);
    onPromptText(txt);
  }

  onMount(() => {
    const win = window as unknown as Record<string, unknown>;
    const prevCb = win.__gtOnNotesFileChanged;
    win.__gtOnNotesFileChanged = (diskContent: string) => {
      if (typeof prevCb === 'function') prevCb(diskContent);
      if (!isSelfRoom || typeof diskContent !== 'string') return;
      if (diskContent !== noteText) {
        noteText = diskContent;
        prevNoteText = diskContent;
        try { localStorage.setItem(noteKey(roomId), diskContent); } catch {}
        savedLabel = '터미널 동기화';
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => { savedLabel = ''; }, 1600);
      }
    };
    return () => {
      win.__gtOnNotesFileChanged = prevCb;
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

<!-- 3. OUT: Clean Mobile Notepad & Frequently-Used Command Pad -->
<div
  class="absolute inset-x-0 top-0 z-10 flex flex-col overflow-hidden bg-[#fafaf8] text-slate-800"
  style={`height: ${Math.max(0, Math.round(heightPx))}px;`}
>
  {#if heightPx > 36}
    <!-- Header Action Strip -->
    <div class="gt-hairline-b flex shrink-0 items-center justify-between gap-1.5 bg-white/95 px-2.5 py-1.5">
      <div class="flex items-center gap-1.5">
        <TalkIcons name="note" size={14} class="text-amber-600" />
        <span class="text-[12px] font-bold text-slate-800">메모장</span>
        {#if isSelfRoom}
          <span class="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-slate-500">~/notes/notepad.md</span>
        {/if}
        {#if savedLabel}
          <span class="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">{savedLabel}</span>
        {/if}
      </div>
      <div class="flex items-center gap-1">
        {#if noteText.trim()}
          <button
            type="button"
            onclick={handlePromptSend}
            class="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-lg bg-blue-600 px-2 text-[11px] font-bold text-white transition hover:bg-blue-500 active:scale-95"
            title={isSelfRoom ? '메모 내용을 AI/터미널 프롬프트로 바로 보내기' : '입력창으로 보내기'}
          >
            <TalkIcons name="send" size={11} />
            <span>{isSelfRoom ? '프롬프트' : '입력'}</span>
          </button>
          <button
            type="button"
            onclick={handleCopy}
            class="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-lg bg-slate-100 px-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-200"
          >복사</button>
        {/if}
        <button
          type="button"
          onclick={handleSaveFile}
          class="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-lg bg-[#111113] px-2 text-[11px] font-bold text-white transition hover:bg-zinc-800 active:scale-95"
          title="메모 기기에 저장 (.txt)"
        >
          <TalkIcons name="download" size={11} />
          <span>저장</span>
        </button>
      </div>
    </div>

    <!-- Frequently-Used Command Chips (1-Tap Copy + Quick Run) -->
    <div data-no-stage-swipe="1" class="gt-hairline-b flex shrink-0 items-center gap-1 overflow-x-auto bg-white/75 px-2.5 py-1.5">
      {#each freqCmds as cmd (cmd)}
        <div class="inline-flex shrink-0 items-center overflow-hidden rounded-lg bg-slate-900 text-emerald-200">
          <button
            type="button"
            onclick={() => copyFreqCommand(cmd)}
            class="inline-flex cursor-pointer items-center gap-1 px-2 py-1 font-mono text-[11px] font-semibold transition hover:bg-slate-800 active:scale-95"
            title="탭하여 명령어 복사"
          >
            <span>{cmd}</span>
            <TalkIcons name="copy" size={10} class="opacity-65" />
          </button>
          <button
            type="button"
            onclick={() => onRunCommand(cmd)}
            aria-label="바로 실행"
            title="터미널에 바로 입력"
            class="cursor-pointer border-l border-white/10 px-1.5 py-1 text-[10px] font-bold text-sky-300 hover:bg-sky-600 hover:text-white"
          >▶</button>
          <button
            type="button"
            onclick={() => removeFreqCommand(cmd)}
            aria-label="명령어 삭제"
            class="cursor-pointer border-l border-white/10 px-1 py-1 text-[10px] text-slate-400 hover:bg-rose-600 hover:text-white"
          >×</button>
        </div>
      {/each}

      {#if addingCmd}
        <form
          class="inline-flex shrink-0 items-center gap-1"
          onsubmit={(e) => { e.preventDefault(); addFreqCommand(); }}
        >
          <input
            type="text"
            bind:value={newCmdDraft}
            placeholder="명령어..."
            class="h-6.5 w-28 rounded-lg bg-white px-2 font-mono text-[11px] text-slate-900 outline-none"
            style="border: var(--gt-px) solid var(--gt-line-strong);"
          />
          <button
            type="submit"
            class="h-6.5 cursor-pointer rounded-lg bg-emerald-600 px-2 text-[11px] font-bold text-white"
          >추가</button>
        </form>
      {:else}
        <button
          type="button"
          onclick={() => { addingCmd = true; }}
          class="inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-0.5 rounded-lg bg-white px-2 text-[11px] font-bold text-slate-600 hover:bg-slate-100"
          style="border: var(--gt-px) solid var(--gt-line-strong);"
          title="자주 쓰는 명령어 추가"
        >+ 명령어</button>
      {/if}
    </div>

    <!-- Clean Mobile Notepad Textarea (Auto-Saved Locally · Commands Auto-Run on Enter) -->
    <textarea
      bind:value={noteText}
      oninput={handleNoteInput}
      onblur={() => persistNoteNow(true)}
      spellcheck={false}
      placeholder="명령어 입력 후 Enter → 터미널 자동 실행 · 메모는 자동 저장"
      class="min-h-0 flex-1 resize-none bg-transparent px-3.5 py-2.5 text-[13px] leading-[1.55] text-slate-800 outline-none placeholder:text-slate-400"
    ></textarea>
  {/if}
</div>
