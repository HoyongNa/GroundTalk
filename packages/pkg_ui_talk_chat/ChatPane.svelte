<script lang="ts">
  // 1. IN: Extreme-Readability 1:1 & Multi-Person NFC Chat + Emoticon Tray
  import { tick } from 'svelte';
  import { TALK_EMOTICONS, talk, type TalkEmoticon } from '../pkg_ui_talk_shell/talk_store.svelte';

  interface Props { onBack: () => void; }
  let { onBack }: Props = $props();

  let draft = $state('');
  let sealNext = $state(false);
  let showEmoticons = $state(false);
  let confirmBurn = $state(false);
  let inspectedHashId = $state<string | null>(null);
  let scrollEl = $state<HTMLDivElement | null>(null);

  let room = $derived(talk.activeRoom);

  $effect(() => {
    void room?.messages.length;
    tick().then(() => {
      if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
    });
  });

  async function submit() {
    const txt = draft.trim();
    if (!txt || !room || room.burned) return;
    const s = sealNext;
    draft = '';
    sealNext = false;
    showEmoticons = false;
    await talk.sendMessage(txt, s, room.id);
  }

  async function sendSticker(em: TalkEmoticon) {
    if (!room || room.burned) return;
    showEmoticons = false;
    await talk.sendMessage(`${em.glyph} ${em.caption}`, sealNext, room.id, em.id);
    sealNext = false;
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

<!-- 3. OUT: High-Contrast, Generous-Spacing Chat Pane + Emoticons + NFC Invite -->
{#if room}
  <div class="flex h-full flex-col">
    <div class="flex min-h-[56px] shrink-0 items-center justify-between gap-2 border-b border-zinc-200 px-3 sm:px-5">
      <div class="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onclick={onBack}
          class="flex h-10 min-w-[40px] cursor-pointer items-center justify-center rounded-xl border border-zinc-200 text-[18px] font-bold text-zinc-800 hover:bg-zinc-100 md:hidden"
          aria-label="목록으로"
        >←</button>
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <span class="truncate text-[17px] font-extrabold text-zinc-950">{room.name}</span>
            <span class="shrink-0 rounded-lg bg-zinc-100 px-2 py-0.5 text-[11.5px] font-semibold text-zinc-700">
              {room.kind === 'vault_me' ? '내 기기' : (room.kind === 'group_nfc' ? 'NFC 모임' : 'NFC 1:1')}
            </span>
          </div>
        </div>
      </div>

      {#if room.kind !== 'vault_me' && !talk.isPcMirrorMode}
        <div class="flex shrink-0 items-center gap-1.5">
          {#if !room.burned}
            <button
              type="button"
              onclick={() => talk.openNfcInviteForRoom(room.id)}
              class="min-h-[38px] cursor-pointer rounded-xl border border-zinc-900 bg-white px-2.5 text-[12.5px] font-bold text-zinc-950 hover:bg-zinc-50"
            >+ NFC 초대</button>
          {/if}
          {#if room.burned}
            <button
              type="button"
              onclick={() => talk.deleteBurnedRoom(room.id)}
              class="min-h-[38px] cursor-pointer rounded-xl border border-zinc-300 px-2.5 text-[12.5px] font-bold text-zinc-700"
            >방 삭제</button>
          {:else if confirmBurn}
            <button
              type="button"
              onclick={() => { confirmBurn = false; talk.burnRoom(room.id); }}
              class="min-h-[38px] cursor-pointer rounded-xl bg-rose-600 px-2.5 text-[12.5px] font-bold text-white"
            >종료 확정</button>
            <button
              type="button"
              onclick={() => { confirmBurn = false; }}
              class="min-h-[38px] cursor-pointer rounded-xl border border-zinc-300 px-2 text-[12.5px] text-zinc-700"
            >취소</button>
          {:else}
            <button
              type="button"
              onclick={() => { confirmBurn = true; }}
              class="min-h-[38px] cursor-pointer rounded-xl border border-zinc-300 px-2.5 text-[12.5px] font-semibold text-zinc-600 hover:border-rose-400 hover:text-rose-700"
            >조용히 종료</button>
          {/if}
        </div>
      {/if}
    </div>

    <div bind:this={scrollEl} class="flex-1 space-y-4 overflow-y-auto px-4 py-5 sm:px-6">
      {#each room.messages as m (m.id)}
        {#if m.sender === 'system'}
          <div class="mx-auto max-w-[460px] rounded-2xl border border-zinc-200/80 bg-zinc-50 px-4 py-3 text-center text-[14px] leading-relaxed font-medium text-zinc-700">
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
              <div class={`gt-msg-text max-w-[86%] rounded-2xl px-4 py-3 whitespace-pre-wrap break-words ${m.sender === 'me' ? 'bg-zinc-950 text-white' : 'border border-zinc-300 bg-zinc-50 text-zinc-950'}`}>
                {m.text}
                {#if m.sealed}
                  <button
                    type="button"
                    onclick={() => { inspectedHashId = inspectedHashId === m.id ? null : m.id; }}
                    class={`mt-2 block w-full cursor-pointer border-t pt-1.5 text-left text-[12.5px] font-semibold ${m.sender === 'me' ? 'border-white/20 text-emerald-300' : 'border-zinc-300 text-emerald-800'}`}
                  >
                    약속 봉인됨 · 위변조 불가 {inspectedHashId === m.id ? `(#${m.seq} ${m.msgHash.slice(0, 14)}...)` : ''}
                  </button>
                {/if}
              </div>
            {/if}
            <span class="mt-1 px-1.5 text-[12px] font-medium text-zinc-500">{fmtTime(m.ts)}</span>
          </div>
        {/if}
      {/each}
    </div>

    {#if !room.burned}
      <!-- Joyful High-Readability Family Emoticon Tray -->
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

      <div class="gt-safe-bottom shrink-0 border-t border-zinc-200 bg-white px-3 py-3 sm:px-5">
        <div class="flex items-end gap-1.5 sm:gap-2">
          <button
            type="button"
            onclick={() => { showEmoticons = !showEmoticons; }}
            class={`flex min-h-[46px] min-w-[46px] shrink-0 cursor-pointer items-center justify-center rounded-xl border text-[22px] transition ${showEmoticons ? 'border-zinc-950 bg-zinc-100' : 'border-zinc-300 bg-white hover:bg-zinc-50'}`}
            title="이모티콘"
          >😊</button>
          <button
            type="button"
            onclick={() => { sealNext = !sealNext; }}
            class={`min-h-[46px] shrink-0 cursor-pointer rounded-xl border px-2.5 text-[12.5px] font-bold transition ${sealNext ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : 'border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50'}`}
          >{sealNext ? '봉인 ON' : '봉인'}</button>
          <textarea
            rows="1"
            bind:value={draft}
            onkeydown={handleKey}
            placeholder={room.kind === 'vault_me' ? '나 혼자만의 비밀 메모...' : '메시지 입력...'}
            class="gt-msg-text max-h-32 min-h-[46px] flex-1 resize-none rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-zinc-950 outline-none focus:border-zinc-950"
          ></textarea>
          <button
            type="button"
            onclick={submit}
            disabled={!draft.trim()}
            class="min-h-[46px] shrink-0 cursor-pointer rounded-xl bg-zinc-950 px-4 text-[15px] font-bold text-white disabled:cursor-not-allowed disabled:opacity-35"
          >전송</button>
        </div>
      </div>
    {/if}
  </div>
{/if}
