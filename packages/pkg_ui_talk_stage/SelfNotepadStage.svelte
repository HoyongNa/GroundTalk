<script lang="ts">
  // 1. IN: GroundTalk v4.5.2 — Swipeable Multi-Page Ruled Notepad (16px Rule × 2 = 32px Pitch) + Single Unified 금고 Button
  import { onMount, tick } from 'svelte';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';
  import MemoVaultModal from './MemoVaultModal.svelte';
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
  const INITIAL_SELF_NOTE = SEED_COMMANDS.join('\n');
  const MAX_PAGES = 12;

  let pages = $state<string[]>(['', '', '']);
  let pageIdx = $state<number>(0);
  let noteText = $state('');
  let prevNoteText = '';
  let savedLabel = $state('');
  let vaultOpen = $state(false);
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let lastLoadedRoom = $state('');
  let rootEl = $state<HTMLDivElement | null>(null);
  let editorEl = $state<HTMLTextAreaElement | null>(null);

  // Long-press floating menu (ONLY: 복사 · 줄 복사 · 붙여넣기)
  let ctxMenu = $state<{ x: number; y: number } | null>(null);
  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let pressOrigin: { x: number; y: number } | null = null;

  function noteKey(rid: string): string { return `gt_top_notepad_v1_${rid}`; }
  function pagesKey(rid: string): string { return `gt_top_notepad_pages_v1_${rid}`; }
  function pageIdxKey(rid: string): string { return `gt_top_notepad_pageidx_v1_${rid}`; }
  function migrateFlagKey(rid: string): string { return `gt_top_notepad_v436_purelines_${rid}`; }

  /** Strips legacy fake blank lines (\n\n / \n\n\n) back to clean 1-line-per-entry text for visual ruled rendering */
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
      let page0 = local.trim() ? local : disk;
      if (isSelfRoom && (!page0.trim() || page0.includes('# GroundTalk AI 실행 명령어'))) {
        page0 = INITIAL_SELF_NOTE;
      } else if (page0.trim().length > 0 && localStorage.getItem(migrateFlagKey(rid)) !== '1') {
        page0 = collapseLegacyBlankLines(page0);
      }
      localStorage.setItem(migrateFlagKey(rid), '1');

      let loadedPages: string[] = [page0, '', ''];
      const rawPages = localStorage.getItem(pagesKey(rid));
      if (rawPages) {
        try {
          const arr = JSON.parse(rawPages) as unknown;
          if (Array.isArray(arr) && arr.length >= 1) {
            loadedPages = arr.map((x) => (typeof x === 'string' ? x : '')).slice(0, MAX_PAGES);
            loadedPages[0] = page0;
            while (loadedPages.length < 3) loadedPages.push('');
          }
        } catch {}
      }

      const savedIdx = Number(localStorage.getItem(pageIdxKey(rid)) || 0);
      const safeIdx = Number.isFinite(savedIdx) ? Math.max(0, Math.min(loadedPages.length - 1, savedIdx)) : 0;

      pages = loadedPages;
      pageIdx = safeIdx;
      noteText = loadedPages[safeIdx] || '';
      prevNoteText = noteText;

      localStorage.setItem(noteKey(rid), page0);
      localStorage.setItem(pagesKey(rid), JSON.stringify(loadedPages));
      if (isSelfRoom && page0 !== disk) {
        getNativePtyBridge()?.notesSyncWrite?.(page0);
      }
    } catch {
      const p0 = isSelfRoom ? INITIAL_SELF_NOTE : '';
      pages = [p0, '', ''];
      pageIdx = 0;
      noteText = p0;
      prevNoteText = p0;
    }
  }

  function persistCurrent(showBadge = true) {
    try {
      const nextPages = [...pages];
      nextPages[pageIdx] = noteText;
      pages = nextPages;
      localStorage.setItem(pagesKey(roomId), JSON.stringify(nextPages));
      localStorage.setItem(pageIdxKey(roomId), String(pageIdx));
      if (pageIdx === 0) {
        localStorage.setItem(noteKey(roomId), noteText);
        if (isSelfRoom) getNativePtyBridge()?.notesSyncWrite?.(noteText);
      }
      if (showBadge) flashBadge('저장됨');
    } catch {}
  }

  function switchToPage(idx: number) {
    const target = Math.max(0, Math.min(pages.length - 1, idx));
    if (target === pageIdx) return;
    persistCurrent(false);
    ctxMenu = null;
    pageIdx = target;
    noteText = pages[target] || '';
    prevNoteText = noteText;
    try { localStorage.setItem(pageIdxKey(roomId), String(target)); } catch {}
    flashBadge(`${target + 1}쪽`);
  }

  function addNewPage(initialText = '') {
    persistCurrent(false);
    if (pages.length >= MAX_PAGES) {
      flashBadge(`최대 ${MAX_PAGES}쪽`);
      return;
    }
    const nextPages = [...pages, initialText];
    pages = nextPages;
    pageIdx = nextPages.length - 1;
    noteText = initialText;
    prevNoteText = initialText;
    try {
      localStorage.setItem(pagesKey(roomId), JSON.stringify(nextPages));
      localStorage.setItem(pageIdxKey(roomId), String(pageIdx));
    } catch {}
    flashBadge(`${pageIdx + 1}쪽 추가`);
  }

  /** Called by ChatPane.finishTopSwipe when swiping horizontally on Notepad */
  export function handleHorizontalSwipe(dir: 'next' | 'prev'): boolean {
    if (vaultOpen) return true;
    if (dir === 'next') {
      if (pageIdx < pages.length - 1) {
        switchToPage(pageIdx + 1);
        return true;
      }
      if (noteText.trim().length > 0 && pages.length < MAX_PAGES) {
        addNewPage('');
        return true;
      }
      return true;
    }
    // dir === 'prev' (swipe right)
    if (pageIdx > 0) {
      switchToPage(pageIdx - 1);
      return true;
    }
    return false; // Let ChatPane flip back to 사진/파일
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
    if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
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
    if (!clip) { flashBadge('클립보드 비어 있음'); return; }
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

  function handleOpenVaultButton() {
    persistCurrent(false);
    ctxMenu = null;
    const title = noteText
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.length > 0)
      ?.slice(0, 28) || (isSelfRoom ? `GroundTalk 메모 ${pageIdx + 1}` : `메모 ${pageIdx + 1}`);
    const openedNative = getNativePtyBridge()?.openGroundBoxVault?.(title, noteText, isSelfRoom ? 'command' : 'memo');
    if (openedNative) {
      try { navigator.vibrate?.(12); } catch {}
      return;
    }
    // Fallback when GroundBox APK is not installed yet (or on older GroundTalk APK before v4.5.3)
    vaultOpen = true;
  }

  function handleArchiveToGroundBox(title: string, body: string) {
    const clean = body.trim();
    if (!clean) return;
    const ok = getNativePtyBridge()?.archiveToGroundBox?.(title, clean, isSelfRoom ? 'command' : 'memo');
    if (ok) {
      try { navigator.vibrate?.(12); } catch {}
      flashBadge('GroundBox 전송');
    } else {
      onSaveToPhone(title, clean);
      flashBadge('파일 저장됨');
    }
  }

  function handleEditorInput(e: Event) {
    ctxMenu = null;
    const el = e.currentTarget as HTMLTextAreaElement;
    const cur = el.value;
    const prev = prevNoteText;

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

    if (isSelfRoom && onRunCommand && finishedLine && !finishedLine.startsWith('#') && isShellCommandText(finishedLine)) {
      onRunCommand(finishedLine);
      flashBadge('실행됨');
    }
  }

  onMount(() => {
    const win = window as unknown as Record<string, unknown>;
    const prevNoteCb = win.__gtOnNotesFileChanged;
    const prevGbRetCb = win.__gtOnGroundBoxMemoReturned;
    win.__gtOnGroundBoxMemoReturned = (retTitle: string, retBody: string) => {
      if (typeof prevGbRetCb === 'function') prevGbRetCb(retTitle, retBody);
      if (typeof retBody !== 'string' || !retBody.trim()) return;
      noteText = retBody;
      prevNoteText = retBody;
      persistCurrent(false);
      flashBadge(`금고에서 불러옴`);
    };
    win.__gtOnNotesFileChanged = (diskContent: string) => {
      if (typeof prevNoteCb === 'function') prevNoteCb(diskContent);
      if (!isSelfRoom || typeof diskContent !== 'string') return;
      if (diskContent !== pages[0]) {
        const nextPages = [...pages];
        nextPages[0] = diskContent;
        pages = nextPages;
        try {
          localStorage.setItem(noteKey(roomId), diskContent);
          localStorage.setItem(pagesKey(roomId), JSON.stringify(nextPages));
        } catch {}
        if (pageIdx === 0) {
          noteText = diskContent;
          prevNoteText = diskContent;
          flashBadge('동기화됨');
        }
      }
    };
    return () => {
      win.__gtOnNotesFileChanged = prevNoteCb;
      win.__gtOnGroundBoxMemoReturned = prevGbRetCb;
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

<!-- 3. OUT: Swipeable Multi-Page Ruled Notepad + Single Unified 금고 Button -->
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
        <span class={`text-[12px] font-bold ${isDarkTop ? 'text-slate-100' : 'text-slate-800'}`}>
          메모 {pageIdx + 1}/{pages.length}
        </span>

        <!-- Subtle 1-Tap Page Switcher Pills (Also Swipe Left/Right Anywhere!) -->
        <div data-no-stage-swipe="1" class="flex items-center gap-0.5 pl-0.5">
          {#each pages as _, pi}
            <button
              type="button"
              onclick={() => switchToPage(pi)}
              aria-label={`메모 ${pi + 1}쪽`}
              class={`flex h-5 min-w-[18px] cursor-pointer items-center justify-center rounded-md px-1 text-[10px] font-bold transition ${
                pi === pageIdx
                  ? (isDarkTop ? 'bg-white text-zinc-900' : 'bg-[#111113] text-white')
                  : (isDarkTop ? 'text-slate-400 hover:bg-white/10' : 'text-slate-400 hover:bg-slate-100')
              }`}
            >{pi + 1}</button>
          {/each}
          {#if pages.length < MAX_PAGES}
            <button
              type="button"
              onclick={() => addNewPage('')}
              aria-label="새 메모장 추가"
              class={`flex h-5 w-5 cursor-pointer items-center justify-center rounded-md text-[12px] font-bold transition ${isDarkTop ? 'text-slate-400 hover:bg-white/10' : 'text-slate-400 hover:bg-slate-100'}`}
            >+</button>
          {/if}
        </div>

        {#if savedLabel}
          <span class="truncate rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">{savedLabel}</span>
        {/if}
      </div>

      <!-- Single Clean Unified Vault Button -> Launches GroundBox Directly (with Built-In Fallback) -->
      <button
        type="button"
        data-no-stage-swipe="1"
        onclick={handleOpenVaultButton}
        class={`inline-flex h-6.5 shrink-0 cursor-pointer items-center rounded-lg px-2.5 text-[11px] font-bold transition active:scale-95 ${isDarkTop ? 'bg-white text-zinc-900 hover:bg-zinc-200' : 'bg-[#111113] text-white hover:bg-zinc-800'}`}
        title="GroundBox 금고 열기 (저장 · 불러오기)"
      >금고</button>
    </div>

    <textarea
      bind:this={editorEl}
      value={noteText}
      oninput={handleEditorInput}
      onblur={() => persistCurrent(false)}
      onclick={() => { if (ctxMenu) ctxMenu = null; }}
      ontouchstart={onEditorTouchStart}
      ontouchmove={onEditorTouchMove}
      ontouchend={cancelLongPressTimer}
      ontouchcancel={cancelLongPressTimer}
      oncontextmenu={onEditorContextMenu}
      spellcheck={false}
      placeholder={pageIdx === 0 ? '메모 작성 · 옆으로 넘겨 다른 메모장 보기' : `메모 ${pageIdx + 1}쪽 · 옆으로 넘기거나 금고에서 불러오기`}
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

<MemoVaultModal
  open={vaultOpen}
  currentText={noteText}
  pageNumber={pageIdx + 1}
  onClose={() => { vaultOpen = false; }}
  onLoadIntoCurrent={(txt, title) => {
    noteText = txt;
    prevNoteText = txt;
    persistCurrent(false);
    flashBadge(`불러옴: ${title.slice(0, 10)}`);
  }}
  onLoadIntoNewPage={(txt, title) => {
    addNewPage(txt);
    flashBadge(`새 쪽: ${title.slice(0, 10)}`);
  }}
  onSendToGroundBox={handleArchiveToGroundBox}
  onExportTextFile={onSaveToPhone}
/>
