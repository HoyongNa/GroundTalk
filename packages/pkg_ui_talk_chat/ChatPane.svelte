<script lang="ts">
  // 1. IN: GroundTalk v3.0.0 — Flagship Split Chat (Top 50% Media │ Genuine 120Hz Ruckig+acados 0.35kg Bar │ Bottom 50% Text)
  import { onMount, tick } from 'svelte';
  import { ROOM_BG_PRESETS, TALK_EMOTICONS, formatTtlLabel, talk, type TalkEmoticon } from '../pkg_ui_talk_shell/talk_store.svelte';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';
  import PhotoBgStage from '../pkg_ui_talk_stage/PhotoBgStage.svelte';
  import TalkSplitterBar from '../pkg_ui_talk_stage/TalkSplitterBar.svelte';

  interface Props { onBack: () => void; }
  let { onBack }: Props = $props();

  let draft = $state('');
  let showEmoticons = $state(false);
  let showRoomMenu = $state(false);
  let editingName = $state(false);
  let nameDraft = $state('');
  let splitContainerEl = $state<HTMLDivElement | null>(null);
  let splitterRef = $state<{ glideTo: (r: number, v?: number) => void } | null>(null);
  let containerHeight = $state(560);
  let splitRatio = $state(0.5);
  let scrollEl = $state<HTMLDivElement | null>(null);
  let inputEl = $state<HTMLTextAreaElement | null>(null);
  let fileInputEl = $state<HTMLInputElement | null>(null);
  let bgPhotoInputEl = $state<HTMLInputElement | null>(null);
  let bgEditSlot = $state<'top' | 'bottom'>('top');

  let room = $derived(talk.activeRoom);
  let isBleLive = $derived(Boolean(room && !talk.isPcMirrorMode && talk.isRoomBleNearby(room.id)));
  let mediaItems = $derived(room ? room.messages.filter((m) => Boolean(m.file)) : []);
  let textItems = $derived(room ? room.messages.filter((m) => !m.file) : []);
  let hasText = $derived(draft.trim().length > 0);
  let usableHeight = $derived(Math.max(0, containerHeight - 28));
  let mediaHeightPx = $derived(
    splitRatio <= 0.01 ? 0 : Math.max(0, Math.min(Math.max(0, usableHeight - 64), usableHeight * splitRatio))
  );
  let bottomBg = $derived(room?.bottomBg || null);
  let isDarkBottom = $derived(bottomBg?.kind === 'color' && bottomBg.value.toLowerCase() === '#18181b');
  let isPhotoBottom = $derived(bottomBg?.kind === 'photo' && Boolean(bottomBg.value));
  let bottomBgStyle = $derived(() => {
    if (bottomBg?.kind === 'color' && bottomBg.value) return `background-color: ${bottomBg.value};`;
    if (bottomBg?.kind === 'photo' && bottomBg.value) {
      return `background-image: url(${bottomBg.value}); background-size: cover; background-position: center;`;
    }
    return '';
  });
  let currentSlotBg = $derived(bgEditSlot === 'top' ? (room?.topBg || null) : (room?.bottomBg || null));

  let multiPeer = $derived(() => {
    if (!room) return false;
    const ids = new Set(room.messages.filter((m) => m.sender === 'peer' && m.senderId).map((m) => m.senderId));
    return ids.size >= 2;
  });

  onMount(() => {
    talk.chatBackHandler = () => {
      if (showRoomMenu) { showRoomMenu = false; return true; }
      if (editingName) { editingName = false; return true; }
      if (showEmoticons) { showEmoticons = false; return true; }
      if (talk.inviteTargetRoomId) { talk.cancelRoomInvite(); return true; }
      return false;
    };
    return () => {
      talk.chatBackHandler = null;
    };
  });

  $effect(() => {
    const el = splitContainerEl;
    if (!el) return;
    const syncH = () => {
      const h = el.clientHeight;
      if (h > 60) containerHeight = h;
    };
    syncH();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncH) : null;
    ro?.observe(el);
    window.addEventListener('resize', syncH);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', syncH);
    };
  });

  $effect(() => {
    void showEmoticons;
    void talk.imeOpen;
    void talk.inviteTargetRoomId;
    tick().then(() => {
      requestAnimationFrame(() => {
        if (splitContainerEl && splitContainerEl.clientHeight > 60) {
          containerHeight = splitContainerEl.clientHeight;
        }
      });
    });
  });

  $effect(() => {
    void room?.id;
    editingName = false;
    showRoomMenu = false;
    showEmoticons = false;
  });

  let lastMediaCount = 0;
  $effect(() => {
    const c = mediaItems.length;
    if (c > lastMediaCount && splitRatio < 0.16) {
      splitterRef?.glideTo(0.5, 0);
    }
    lastMediaCount = c;
  });

  $effect(() => {
    void textItems.length;
    void talk.imeOpen;
    tick().then(() => {
      if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
      requestAnimationFrame(() => {
        if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
      });
    });
  });

  function beginRename() {
    if (!room || talk.isPcMirrorMode) return;
    showRoomMenu = false;
    nameDraft = room.name;
    editingName = true;
  }

  function saveRename() {
    if (!room) return;
    const clean = nameDraft.trim();
    if (clean) talk.renameRoom(room.id, clean);
    editingName = false;
  }

  async function submit() {
    const txt = draft.trim();
    if (!txt || !room) {
      inputEl?.focus({ preventScroll: true });
      return;
    }
    draft = '';
    showEmoticons = false;
    inputEl?.focus({ preventScroll: true });
    requestAnimationFrame(() => inputEl?.focus({ preventScroll: true }));
    await talk.sendMessage(txt, room.id);
  }

  async function sendSticker(em: TalkEmoticon) {
    if (!room) return;
    showEmoticons = false;
    await talk.sendMessage(`${em.glyph} ${em.caption}`, room.id, em.id);
  }

  function onFilePick(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f || !room) return;
    showEmoticons = false;
    if (splitRatio < 0.16) splitterRef?.glideTo(0.5, 0);
    talk.sendFile(f, room.id);
  }

  function onBgPhotoPick(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f || !room) return;
    showRoomMenu = false;
    talk.setRoomBackgroundPhoto(room.id, bgEditSlot, f);
  }

  function findEmoticon(id?: string): TalkEmoticon | null {
    if (!id) return null;
    return TALK_EMOTICONS.find((e) => e.id === id) || null;
  }

  function handleKey(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.innerWidth >= 768) {
      e.preventDefault();
      submit();
    }
  }

  function fmtTime(ts: number): string {
    const d = new Date(ts);
    const h = d.getHours();
    const ampm = h < 12 ? '오전' : '오후';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${ampm} ${h12}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
</script>

<input bind:this={fileInputEl} type="file" class="hidden" onchange={onFilePick} />
<input bind:this={bgPhotoInputEl} type="file" accept="image/*" class="hidden" onchange={onBgPhotoPick} />

<!-- 3. OUT: Flagship Commercial Split Conversation Interface -->
{#if room}
  <div class="relative flex h-full flex-col bg-white">
    {#if isBleLive}
      <div class="gt-ble-top-beam"></div>
    {/if}
    <div class={`${isBleLive ? 'gt-ble-header' : 'gt-hairline-b'} flex h-[52px] shrink-0 items-center justify-between gap-2 px-3 transition-colors duration-300 sm:px-5`}>
      <div class="flex min-w-0 flex-1 items-center gap-1.5">
        <button
          type="button"
          onclick={() => { talk.cancelRoomInvite(); onBack(); }}
          class="gt-icon-btn md:hidden"
          aria-label="뒤로"
        >
          <TalkIcons name="back" size={20} />
        </button>

        {#if editingName}
          <div class="flex min-w-0 flex-1 items-center gap-1.5">
            <input
              type="text"
              bind:value={nameDraft}
              maxlength="24"
              onkeydown={(e) => { if (e.key === 'Enter') saveRename(); if (e.key === 'Escape') editingName = false; }}
              class="min-w-0 flex-1 rounded-xl border border-[#111113] bg-white px-3 py-1.5 text-[15.5px] font-bold text-[#111113] outline-none"
            />
            <button
              type="button"
              onclick={saveRename}
              class="h-9 shrink-0 cursor-pointer rounded-xl bg-[#111113] px-3.5 text-[13px] font-semibold text-white"
            >저장</button>
          </div>
        {:else}
          <div class="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onclick={beginRename}
              disabled={talk.isPcMirrorMode}
              class={`min-w-0 truncate rounded-lg px-1.5 py-1 text-left text-[16.5px] font-bold tracking-tight transition hover:bg-[var(--gt-surface)] disabled:cursor-default ${isBleLive ? 'text-blue-950' : 'text-[#111113]'}`}
            >{room.name}</button>
            {#if isBleLive}
              <span class="inline-flex shrink-0 items-center gap-1 rounded-full bg-blue-100/90 px-2 py-0.5 text-[11px] font-bold text-blue-700 shadow-[0_0_12px_rgba(37,99,235,0.22)]">
                <TalkIcons name="bluetooth" size={11} />
                <span>직통</span>
              </span>
            {/if}
            {#if room.ttlMs && room.ttlMs > 0}
              <span class="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--gt-surface)] px-2 py-0.5 text-[11px] font-semibold text-zinc-600" style="border: var(--gt-px) solid var(--gt-line-strong);">
                <TalkIcons name="timer" size={11} />
                <span>{formatTtlLabel(room.ttlMs)}</span>
              </span>
            {/if}
          </div>
        {/if}
      </div>

      {#if !editingName}
        <div class="flex shrink-0 items-center gap-1.5">
          {#if !talk.isPcMirrorMode}
            <button
              type="button"
              onclick={() => talk.startRoomInviteNfc(room.id)}
              class={`gt-pill-btn ${talk.inviteTargetRoomId === room.id ? 'active' : ''}`}
            >
              <TalkIcons name="invite" size={14} />
              <span>{talk.inviteTargetRoomId === room.id ? '초대 대기중' : '초대하기'}</span>
            </button>
          {/if}
          <button
            type="button"
            onclick={() => { showRoomMenu = !showRoomMenu; }}
            aria-label="대화방 메뉴"
            class="gt-icon-btn"
          >
            <TalkIcons name="dots" size={18} />
          </button>
        </div>
      {/if}
    </div>

    {#if showRoomMenu}
      <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
      <div class="fixed inset-0 z-40" onclick={() => { showRoomMenu = false; }}></div>
      <div class="gt-sheet fixed right-3 top-14 z-50 w-[252px] p-2.5">
        {#if !talk.isPcMirrorMode}
          <button
            type="button"
            onclick={beginRename}
            class="flex w-full cursor-pointer items-center rounded-xl px-3 py-2 text-left text-[13.5px] font-semibold text-[#111113] transition hover:bg-[var(--gt-surface)]"
          >방 이름 변경</button>
        {/if}

        <!-- Per-Room Shared Top & Bottom Background Picker (Anyone in Room Can Change!) -->
        <div class={`${!talk.isPcMirrorMode ? 'gt-hairline-t mt-1.5 pt-2.5' : ''} px-2.5 pb-1`}>
          <div class="mb-2 grid grid-cols-2 gap-1 rounded-xl bg-[var(--gt-surface)] p-1" style="border: var(--gt-px) solid var(--gt-line);">
            <button
              type="button"
              onclick={() => { bgEditSlot = 'top'; }}
              class={`h-7 cursor-pointer rounded-lg text-[11.5px] font-bold transition ${bgEditSlot === 'top' ? 'bg-white text-[#111113] shadow-[0_1px_2px_rgba(17,17,19,0.09)]' : 'text-zinc-500 hover:text-[#111113]'}`}
            >상단 배경</button>
            <button
              type="button"
              onclick={() => { bgEditSlot = 'bottom'; }}
              class={`h-7 cursor-pointer rounded-lg text-[11.5px] font-bold transition ${bgEditSlot === 'bottom' ? 'bg-white text-[#111113] shadow-[0_1px_2px_rgba(17,17,19,0.09)]' : 'text-zinc-500 hover:text-[#111113]'}`}
            >하단 배경</button>
          </div>

          <div class="flex items-center justify-between gap-1.5 py-1">
            {#each ROOM_BG_PRESETS as p}
              {@const selected = (!p.color && !currentSlotBg) || (currentSlotBg?.kind === 'color' && currentSlotBg.value === p.color)}
              <button
                type="button"
                title={p.label}
                aria-label={`${bgEditSlot === 'top' ? '상단' : '하단'} 배경 ${p.label}`}
                onclick={() => { talk.setRoomBackgroundColor(room.id, bgEditSlot, p.color); }}
                class={`h-7 w-7 cursor-pointer rounded-full transition active:scale-90 ${selected ? 'ring-2 ring-[#111113] ring-offset-2' : 'hover:scale-105'}`}
                style={`background-color: ${p.color || (bgEditSlot === 'top' ? '#f7f7f9' : '#ffffff')}; border: var(--gt-px) solid var(--gt-line-strong);`}
              ></button>
            {/each}
          </div>

          <button
            type="button"
            onclick={() => { talk.markExternalPicker(); bgPhotoInputEl?.click(); }}
            class="mt-2 flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[var(--gt-surface)] text-[12px] font-semibold text-[#111113] transition hover:bg-[var(--gt-surface-2)]"
            style="border: var(--gt-px) solid var(--gt-line-strong);"
          >
            <TalkIcons name="photo" size={13} />
            <span>{bgEditSlot === 'top' ? '상단 사진 배경' : '하단 사진 배경'}</span>
          </button>
        </div>

        {#if !talk.isPcMirrorMode}
          <div class="gt-hairline-t my-1.5 px-2.5 pt-2 pb-1">
            <div class="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-bold text-zinc-400">
              <TalkIcons name="timer" size={12} />
              <span>자동 소거</span>
            </div>
            <div class="grid grid-cols-4 gap-1 rounded-xl bg-[var(--gt-surface)] p-1" style="border: var(--gt-px) solid var(--gt-line);">
              {#each [{ ms: 0, lbl: '끄기' }, { ms: 60000, lbl: '1분' }, { ms: 3600000, lbl: '1시간' }, { ms: 86400000, lbl: '24시간' }] as opt}
                <button
                  type="button"
                  onclick={() => { showRoomMenu = false; talk.setRoomTtl(room.id, opt.ms); }}
                  class={`h-7 cursor-pointer rounded-lg text-[11.5px] font-bold transition ${(room.ttlMs || 0) === opt.ms ? 'bg-white text-[#111113] shadow-[0_1px_2px_rgba(17,17,19,0.09)]' : 'text-zinc-500 hover:text-[#111113]'}`}
                >{opt.lbl}</button>
              {/each}
            </div>
          </div>

          <button
            type="button"
            onclick={() => { showRoomMenu = false; talk.leaveRoom(room.id); onBack(); }}
            class="gt-hairline-t mt-1 flex w-full cursor-pointer items-center rounded-xl px-3 py-2 text-left text-[13.5px] font-semibold text-rose-600 transition hover:bg-rose-50"
          >대화방 나가기</button>
        {/if}
      </div>
    {/if}

    {#if talk.inviteTargetRoomId === room.id}
      <div class="gt-hairline-b flex shrink-0 items-center justify-between bg-emerald-50/75 px-4 py-2 text-[13px] font-semibold text-emerald-950">
        <span class="flex items-center gap-2">
          <span class="h-2 w-2 animate-pulse rounded-full bg-emerald-500"></span>
          <span>초대할 분과 폰 뒷면을 맞대세요</span>
        </span>
        <button
          type="button"
          onclick={() => talk.cancelRoomInvite()}
          class="cursor-pointer rounded-lg px-2.5 py-1 text-[12px] font-bold text-emerald-800 hover:bg-emerald-100"
        >취소</button>
      </div>
    {/if}

    <!-- 50:50 Precision Split Canvas (Media Top │ Genuine Ruckig+acados Center Rail │ Text Bottom) -->
    <!-- Always stays visible even while typing so users can view photos & chat simultaneously -->
    <div bind:this={splitContainerEl} class="flex min-h-0 flex-1 flex-col overflow-hidden">
      <PhotoBgStage
        heightPx={mediaHeightPx}
        {mediaItems}
        topBg={room.topBg || null}
        onPickFile={() => { talk.markExternalPicker(); fileInputEl?.click(); }}
      />
      <TalkSplitterBar
        bind:this={splitterRef}
        ratio={splitRatio}
        {containerHeight}
        bleLive={isBleLive}
        onChangeRatio={(r) => { splitRatio = r; }}
      />

      <!-- Bottom 50%: Pure Text & Emoticons Stream (Per-Room Shared Bottom Background + Luminous BLE Aura) -->
      <div class={`relative flex min-h-0 flex-1 flex-col overflow-hidden transition-all duration-500 ${isBleLive && !bottomBg ? 'gt-ble-room-aura' : ''}`} style={bottomBgStyle()}>
        {#if isPhotoBottom}
          <div class="pointer-events-none absolute inset-0 bg-white/45 backdrop-blur-[1px]"></div>
        {/if}
        <div bind:this={scrollEl} class="relative z-10 min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 sm:px-6">
        {#each textItems as m (m.id)}
          {@const sticker = findEmoticon(m.stickerId)}
          <div class={`flex flex-col ${m.sender === 'me' ? 'items-end' : 'items-start'}`}>
            {#if m.sender === 'peer' && multiPeer() && m.senderName}
              <span class={`mb-1 px-1.5 text-[11.5px] font-semibold ${isDarkBottom ? 'text-zinc-300' : 'text-zinc-500'}`}>{m.senderName}</span>
            {/if}

            {#if sticker}
              <div
                class={`flex flex-col items-center rounded-3xl px-6 py-4 ${m.sender === 'me' ? (isBleLive ? 'gt-bubble-me-ble' : 'bg-[#111113] text-white') : 'bg-[var(--gt-surface)] text-[#111113]'}`}
                style={m.sender === 'me' ? '' : 'border: var(--gt-px) solid var(--gt-line-strong);'}
              >
                <span class="text-[50px] leading-none">{sticker.glyph}</span>
                <span class="mt-2 text-[15px] font-bold tracking-tight">{sticker.caption}</span>
              </div>
            {:else}
              <div class={`gt-msg-text max-w-[84%] px-4 py-2.5 whitespace-pre-wrap break-words ${m.sender === 'me' ? (isDarkBottom ? 'rounded-[18px_18px_5px_18px] bg-white text-[#111113]' : isBleLive ? 'gt-bubble-me-ble' : 'gt-bubble-me') : (isPhotoBottom ? 'rounded-[18px_18px_18px_5px] bg-white/95 text-[#111113] shadow-sm' : isBleLive ? 'rounded-[18px_18px_18px_5px] bg-white/95 text-[#111113] shadow-[0_2px_10px_rgba(37,99,235,0.08)]' : 'gt-bubble-peer')}`}>
                {m.text}
              </div>
            {/if}
            <span class={`mt-1 px-1.5 text-[11px] font-medium ${isDarkBottom ? 'text-zinc-400' : isPhotoBottom ? 'rounded-full bg-white/75 text-zinc-700' : 'text-zinc-400'}`}>{fmtTime(m.ts)}</span>
          </div>
        {/each}
        </div>
      </div>
    </div>

    {#if showEmoticons}
      <div class="gt-hairline-t shrink-0 bg-[var(--gt-surface)] px-3 py-3">
        <div class="grid grid-cols-4 gap-2 sm:grid-cols-5">
          {#each TALK_EMOTICONS as em (em.id)}
            <button
              type="button"
              onclick={() => sendSticker(em)}
              class="flex cursor-pointer flex-col items-center justify-center rounded-2xl bg-white py-2.5 transition active:scale-95"
              style="border: var(--gt-px) solid var(--gt-line-strong);"
            >
              <span class="text-[27px] leading-none">{em.glyph}</span>
              <span class="mt-1 text-[11px] font-semibold text-zinc-700">{em.caption}</span>
            </button>
          {/each}
        </div>
      </div>
    {/if}

    <!-- Commercial One-Hand Composer: Zero Bottom Gap + 0ms Isolated Input -->
    <div class={`${talk.isNativeApk ? '' : 'gt-safe-bottom'} gt-composer-bar gt-hairline-t shrink-0 bg-white px-2.5 py-1.5 sm:px-5`}>
      <div class="flex items-end gap-1.5">
        {#if !talk.isPcMirrorMode}
          <button
            type="button"
            disabled={talk.fileSending}
            onclick={() => { talk.markExternalPicker(); fileInputEl?.click(); }}
            aria-label="사진·파일 보내기"
            class="flex h-[40px] w-[40px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--gt-surface)] text-[#111113] transition hover:bg-[var(--gt-surface-2)] active:scale-95 disabled:opacity-40"
            style="border: var(--gt-px) solid var(--gt-line-strong);"
          >
            <TalkIcons name="attach" size={18} />
          </button>
        {/if}

        <textarea
          bind:this={inputEl}
          rows="1"
          bind:value={draft}
          onkeydown={handleKey}
          spellcheck={false}
          autocomplete="off"
          autocapitalize="off"
          enterkeyhint="send"
          placeholder="메시지"
          class="gt-composer-field gt-msg-text max-h-28 min-h-[40px] flex-1 resize-none px-3.5 py-1.5 !leading-[1.42] text-[#111113] outline-none"
        ></textarea>

        <button
          type="button"
          tabindex="-1"
          onpointerdown={(e) => { if (hasText) e.preventDefault(); }}
          onmousedown={(e) => { if (hasText) e.preventDefault(); }}
          onclick={() => {
            if (hasText) {
              submit();
            } else {
              showEmoticons = !showEmoticons;
              if (showEmoticons) inputEl?.blur();
            }
          }}
          aria-label={hasText ? '전송' : '이모티콘'}
          class={`flex h-[40px] w-[40px] shrink-0 cursor-pointer items-center justify-center rounded-full transition active:scale-95 ${
            hasText
              ? (isBleLive ? 'gt-ble-send-btn hover:brightness-105' : 'bg-[#111113] text-white shadow-[0_2px_8px_rgba(17,17,19,0.2)] hover:bg-zinc-800')
              : showEmoticons
                ? 'bg-[#111113] text-white'
                : 'bg-[var(--gt-surface)] text-[#111113] hover:bg-[var(--gt-surface-2)]'
          }`}
          style={hasText || showEmoticons ? '' : 'border: var(--gt-px) solid var(--gt-line-strong);'}
        >
          {#if hasText}
            <TalkIcons name="send" size={17} />
          {:else}
            <TalkIcons name="smile" size={19} />
          {/if}
        </button>
      </div>
    </div>
  </div>
{:else}
  <div class="hidden flex-1 flex-col items-center justify-center gap-2 bg-white text-[14px] font-medium text-zinc-400 md:flex">
    <TalkIcons name="brand" size={32} class="opacity-20" />
    <span>대화방을 선택하세요</span>
  </div>
{/if}
