<script lang="ts">
  // 1. IN: GroundTalk v3.39.0 — Ultra-Clean Path-Free Notepad with Long-Press Copy / Line Copy / Paste Menu
  import { onMount, tick } from 'svelte';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';
  import {
    copyTextReliable,
    getNativePtyBridge,
    pasteTextReliable,
  } from './talk_ai_orchestrator';

  interface Props {
    roomId: string;
    heightPx: number;
    isSelfRoom: boolean;
    onSaveToPhone: (title: string, content: string) => void;
  }
  let {
    roomId,
    heightPx,
    isSelfRoom,
    onSaveToPhone,
  }: Props = $props();

  let noteText = $state('');
  let savedLabel = $state('');
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let lastLoadedRoom = $state('');
  let rootEl = $state<HTMLDivElement | null>(null);
  let editorEl = $state<HTMLTextAreaElement | null>(null);

  // Long-press floating menu state (ONLY: 복사 · 줄 복사 · 붙여넣기)
  let ctxMenu = $state<{ x: number; y: number } | null>(null);
  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let pressOrigin: { x: number; y: number } | null = null;

  function noteKey(rid: string): string {
    return `gt_top_notepad_v1_${rid}`;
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
      const chosen = disk.trim().length > 0 && !local.trim() ? disk : local;
      noteText = chosen;
      if (isSelfRoom && chosen !== disk) {
        getNativePtyBridge()?.notesSyncWrite?.(chosen);
      }
    } catch {
      noteText = '';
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

  function handleEditorInput(e: Event) {
    ctxMenu = null;
    noteText = (e.currentTarget as HTMLTextAreaElement).value;
    persistCurrent(false);
  }

  onMount(() => {
    const win = window as unknown as Record<string, unknown>;
    const prevNoteCb = win.__gtOnNotesFileChanged;
    win.__gtOnNotesFileChanged = (diskContent: string) => {
      if (typeof prevNoteCb === 'function') prevNoteCb(diskContent);
      if (!isSelfRoom || typeof diskContent !== 'string') return;
      if (diskContent !== noteText) {
        noteText = diskContent;
        try { localStorage.setItem(noteKey(roomId), diskContent); } catch {}
        flashBadge('동기화됨');
      }
    };
    const onNotepadSync = (ev: Event) => {
      const detail = (ev as CustomEvent<{ roomId?: string; content?: string }>).detail;
      if (!detail || detail.roomId !== roomId || typeof detail.content !== 'string') return;
      if (detail.content !== noteText) {
        noteText = detail.content;
        flashBadge('명령어 준비됨');
      }
    };
    window.addEventListener('gt:notepad-sync', onNotepadSync);
    return () => {
      win.__gtOnNotesFileChanged = prevNoteCb;
      window.removeEventListener('gt:notepad-sync', onNotepadSync);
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

<!-- 3. OUT: Pure Clean Path-Free Notepad + Long-Press Copy / Line Copy / Paste Popup -->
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
      placeholder="메모를 입력하세요 · 길게 눌러 복사 · 줄 복사 · 붙여넣기"
      class="min-h-0 flex-1 resize-none bg-transparent px-3.5 py-2.5 text-[13px] leading-[1.6] text-slate-800 outline-none placeholder:text-slate-400"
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
