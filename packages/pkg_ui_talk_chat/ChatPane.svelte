<script lang="ts">
  // 1. IN: Ultra-Clean Chat Pane (Inline Rename · Smart Emoticon/Send Single Button)
  import { tick } from 'svelte';
  import { TALK_EMOTICONS, talk, type TalkEmoticon } from '../pkg_ui_talk_shell/talk_store.svelte';

  interface Props { onBack: () => void; }
  let { onBack }: Props = $props();

  let draft = $state('');
  let showEmoticons = $state(false);
  let confirmBurn = $state(false);
  let editingName = $state(false);
  let nameDraft = $state('');
  let scrollEl = $state<HTMLDivElement | null>(null);

  let room = $derived(talk.activeRoom);
  let hasText = $derived(draft.trim().length > 0);

  $effect(() => {
    void room?.id;
    editingName = false;
    confirmBurn = false;
    showEmoticons = false;
  });

  $effect(() => {
    void room?.messages.length;
    tick().then(() => {
      if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
    });
  });

  function beginRename() {
    if (!room || room.kind === 'vault_me' || talk.isPcMirrorMode) return;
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
    if (!txt || !room || room.burned) return;
    draft = '';
    showEmoticons = false;
    await talk.sendMessage(txt, true, room.id);
  }

  async function sendSticker(em: TalkEmoticon) {
    if (!room || room.burned) return;
    showEmoticons = false;
    await talk.sendMessage(`${em.glyph} ${em.caption}`, true, room.id, em.id);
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

<!-- 3. OUT: Ultra-Clean Swiss-White Chat Pane -->
{#if room}
  <div class="flex h-full flex-col">
    <div class="flex min-h-[56px] shrink-0 items-center justify-between gap-2 border-b border-zinc-200 px-3 sm:px-5">
      <div class="flex min-w-0 flex-1 items-center gap-2">
        <button
          type="button"
          onclick={onBack}
          class="flex h-10 min-w-[40px] cursor-pointer items-center justify-center rounded-xl border border-zinc-200 text-[18px] font-bold text-zinc-800 hover:bg-zinc-100 md:hidden"
          aria-label="목록으로"
        >←</button>

        {#if editingName}
          <div class="flex min-w-0 flex-1 items-center gap-1.5">
            <input
              type="text"
              bind:value={nameDraft}
              maxlength="24"
              onkeydown={(e) => { if (e.key === 'Enter') saveRename(); if (e.key === 'Escape') editingName = false; }}
              class="min-w-0 flex-1 rounded-xl border border-zinc-900 bg-white px-3 py-1.5 text-[16px] font-bold text-zinc-950 outline-none"
            />
            <button
              type="button"
              onclick={saveRename}
              class="min-h-[36px] shrink-0 cursor-pointer rounded-xl bg-zinc-950 px-3 text-[13px] font-bold text-white"
            >저장</button>
          </div>
        {:else}
          <button
            type="button"
            onclick={beginRename}
            disabled={room.kind === 'vault_me' || talk.isPcMirrorMode}
            class="flex min-w-0 items-center gap-1.5 rounded-lg px-1 py-1 text-left transition hover:bg-zinc-50 disabled:cursor-default disabled:hover:bg-transparent"
            title={room.kind === 'vault_me' ? '' : '눌러서 이름 수정'}
          >
            <span class="truncate text-[17px] font-extrabold text-zinc-950">{room.name}</span>
            {#if room.kind !== 'vault_me' && !talk.isPcMirrorMode}
              <span class="shrink-0 text-[13px] text-zinc-400">✎</span>
            {/if}
          </button>
        {/if}
      </div>

      {#if room.kind !== 'vault_me' && !talk.isPcMirrorMode && !editingName}
        <div class="flex shrink-0 items-center gap-1.5">
          {#if !room.burned}
            <button
              type="button"
              onclick={() => talk.startRoomInviteNfc(room.id)}
              class={`min-h-[36px] cursor-pointer rounded-xl border px-2.5 text-[12.5px] font-bold transition ${talk.inviteTargetRoomId === room.id ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : 'border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-50'}`}
            >{talk.inviteTargetRoomId === room.id ? '초대 대기중' : '+ 초대'}</button>
          {/if}
          {#if room.burned}
            <button
              type="button"
              onclick={() => talk.deleteBurnedRoom(room.id)}
              class="min-h-[36px] cursor-pointer rounded-xl border border-zinc-300 px-2.5 text-[12.5px] font-bold text-zinc-700"
            >삭제</button>
          {:else if confirmBurn}
            <button
              type="button"
              onclick={() => { confirmBurn = false; talk.burnRoom(room.id); }}
              class="min-h-[36px] cursor-pointer rounded-xl bg-rose-600 px-2.5 text-[12.5px] font-bold text-white"
            >종료</button>
            <button
              type="button"
              onclick={() => { confirmBurn = false; }}
              class="min-h-[36px] cursor-pointer rounded-xl border border-zinc-300 px-2 text-[12.5px] text-zinc-700"
            >취소</button>
          {:else}
            <button
              type="button"
              onclick={() => { confirmBurn = true; }}
              class="min-h-[36px] cursor-pointer rounded-xl border border-zinc-200 px-2.5 text-[12.5px] font-semibold text-zinc-500 hover:border-rose-300 hover:text-rose-700"
            >조용히 종료</button>
          {/if}
        </div>
      {/if}
    </div>

    {#if talk.inviteTargetRoomId === room.id}
      <div class="flex shrink-0 items-center justify-between border-b border-emerald-200 bg-emerald-50/80 px-4 py-2 text-[13px] font-semibold text-emerald-900">
        <span class="flex items-center gap-2">
          <span class="h-2 w-2 animate-pulse rounded-full bg-emerald-500"></span>
          <span>초대할 분과 폰 뒷면을 맞대세요</span>
        </span>
        <button type="button" onclick={() => talk.cancelRoomInvite()} class="cursor-pointer rounded-lg px-2 py-0.5 text-[12px] font-bold text-emerald-800 hover:bg-emerald-100">취소</button>
      </div>
    {/if}

    <div bind:this={scrollEl} class="flex-1 space-y-4 overflow-y-auto px-4 py-5 sm:px-6">
      {#each room.messages as m (m.id)}
        {#if m.sender === 'system'}
          <div class="mx-auto max-w-[440px] rounded-2xl bg-zinc-50 px-4 py-2.5 text-center text-[13.5px] leading-relaxed text-zinc-600">
            {m.text}
          </div>
        {:else}
          {@const sticker = findEmoticon(m.stickerId)}
          <div class={`flex flex-col ${m.sender === 'me' ? 'items-end' : 'items-start'}`}>
            {#if m.sender === 'peer' && room.kind === 'group_nfc' && m.senderName}
              <span class="mb-1 px-1.5 text-[12.5px] font-bold text-zinc-600">{m.senderName}</span>
            {/if}

            {#if sticker}
              <div class={`flex flex-col items-center rounded-3xl border px-6 py-4 ${m.sender === 'me' ? 'border-zinc-900 bg-zinc-950 text-white' : 'border-zinc-200 bg-zinc-50 text-zinc-950'}`}>
                <span class="text-[52px] leading-none">{sticker.glyph}</span>
                <span class="mt-2 text-[16px] font-bold">{sticker.caption}</span>
              </div>
            {:else}
              <div class={`gt-msg-text max-w-[86%] rounded-2xl px-4 py-3 whitespace-pre-wrap break-words ${m.sender === 'me' ? 'bg-zinc-950 text-white' : 'border border-zinc-200 bg-zinc-50 text-zinc-950'}`}>
                {m.text}
              </div>
            {/if}
            <span class="mt-1 px-1.5 text-[12px] font-medium text-zinc-400">{fmtTime(m.ts)}</span>
          </div>
        {/if}
      {/each}
    </div>

    {#if !room.burned}
      {#if showEmoticons}
        <div class="shrink-0 border-t border-zinc-200 bg-zinc-50/90 px-3 py-3">
          <div class="grid grid-cols-4 gap-2 sm:grid-cols-5">
            {#each TALK_EMOTICONS as em (em.id)}
              <button
                type="button"
                onclick={() => sendSticker(em)}
                class="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-zinc-200 bg-white py-2.5 transition hover:border-zinc-900 active:scale-95"
              >
                <span class="text-[28px] leading-none">{em.glyph}</span>
                <span class="mt-1 text-[11.5px] font-bold text-zinc-700">{em.caption}</span>
              </button>
            {/each}
          </div>
        </div>
      {/if}

      <!-- Ultra-Clean 2-Element Composer: [Input] + [😊 Emoticon / 전송 Send] -->
      <div class="gt-safe-bottom shrink-0 border-t border-zinc-200 bg-white px-3 py-3 sm:px-5">
        <div class="flex items-end gap-2">
          <textarea
            rows="1"
            bind:value={draft}
            onkeydown={handleKey}
            placeholder={room.kind === 'vault_me' ? '나 혼자만의 비밀 메모...' : '메시지 입력...'}
            class="gt-msg-text max-h-32 min-h-[48px] flex-1 resize-none rounded-2xl border border-zinc-300 bg-white px-4 py-2.5 text-zinc-950 outline-none focus:border-zinc-950"
          ></textarea>
          {#if hasText}
            <button
              type="button"
              onclick={submit}
              class="min-h-[48px] min-w-[60px] shrink-0 cursor-pointer rounded-2xl bg-zinc-950 px-4 text-[15px] font-bold text-white transition active:scale-95"
            >전송</button>
          {:else}
            <button
              type="button"
              onclick={() => { showEmoticons = !showEmoticons; }}
              class={`flex min-h-[48px] min-w-[56px] shrink-0 cursor-pointer items-center justify-center rounded-2xl border text-[24px] transition active:scale-95 ${showEmoticons ? 'border-zinc-950 bg-zinc-950 text-white' : 'border-zinc-300 bg-zinc-50 hover:bg-zinc-100'}`}
              title="이모티콘"
              aria-label="이모티콘"
            >😊</button>
          {/if}
        </div>
      </div>
    {/if}
  </div>
{/if}
