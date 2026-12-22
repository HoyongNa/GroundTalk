<script lang="ts">
  // 1. IN: GroundTalk v2.1.0 — One-Hand All-Visible Chat Pane (E2E File/Photo + Emoticon/Send + Inline NFC Add)
  import { tick } from 'svelte';
  import { TALK_EMOTICONS, talk, type TalkEmoticon } from '../pkg_ui_talk_shell/talk_store.svelte';

  interface Props { onBack: () => void; }
  let { onBack }: Props = $props();

  let draft = $state('');
  let showEmoticons = $state(false);
  let showRoomMenu = $state(false);
  let editingName = $state(false);
  let nameDraft = $state('');
  let scrollEl = $state<HTMLDivElement | null>(null);
  let fileInputEl = $state<HTMLInputElement | null>(null);

  let room = $derived(talk.activeRoom);
  let hasText = $derived(draft.trim().length > 0);

  let multiPeer = $derived(() => {
    if (!room) return false;
    const ids = new Set(room.messages.filter((m) => m.sender === 'peer' && m.senderId).map((m) => m.senderId));
    return ids.size >= 2;
  });

  $effect(() => {
    void room?.id;
    editingName = false;
    showRoomMenu = false;
    showEmoticons = false;
  });

  $effect(() => {
    void room?.messages.length;
    tick().then(() => {
      if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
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
    if (!txt || !room) return;
    draft = '';
    showEmoticons = false;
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
    talk.sendFile(f, room.id);
  }

  function findEmoticon(id?: string): TalkEmoticon | null {
    if (!id) return null;
    return TALK_EMOTICONS.find((e) => e.id === id) || null;
  }

  function formatBytes(n: number): string {
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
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

<!-- 3. OUT: Pure Minimal One-Hand All-Visible Chat Screen -->
{#if room}
  <div class="relative flex h-full flex-col bg-white">
    <div class="flex min-h-[48px] shrink-0 items-center justify-between gap-2 border-b border-zinc-100 px-3 sm:px-5">
      <div class="flex min-w-0 flex-1 items-center gap-1.5">
        <button
          type="button"
          onclick={() => { talk.cancelRoomInvite(); onBack(); }}
          class="flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl text-[20px] font-bold text-zinc-800 hover:bg-zinc-100 md:hidden"
          aria-label="뒤로"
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
            disabled={talk.isPcMirrorMode}
            class="min-w-0 truncate rounded-lg px-1 py-1 text-left text-[17px] font-extrabold text-zinc-950 transition hover:bg-zinc-50 disabled:cursor-default"
          >{room.name}</button>
        {/if}
      </div>

      {#if !talk.isPcMirrorMode && !editingName}
        <div class="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onclick={() => talk.startRoomInviteNfc(room.id)}
            class={`min-h-[34px] cursor-pointer rounded-xl border px-2.5 text-[12.5px] font-bold transition ${talk.inviteTargetRoomId === room.id ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : 'border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50'}`}
          >+ 사람</button>
          <button
            type="button"
            onclick={() => { showRoomMenu = !showRoomMenu; }}
            aria-label="메뉴"
            class="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl text-[18px] font-bold tracking-widest text-zinc-700 hover:bg-zinc-100"
          >···</button>
        </div>
      {/if}
    </div>

    {#if showRoomMenu}
      <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
      <div class="fixed inset-0 z-40" onclick={() => { showRoomMenu = false; }}></div>
      <div class="fixed right-3 top-20 z-50 w-[176px] rounded-2xl border border-zinc-200 bg-white/98 p-1.5 shadow-2xl backdrop-blur">
        <button
          type="button"
          onclick={beginRename}
          class="flex w-full cursor-pointer items-center rounded-xl px-3.5 py-2.5 text-left text-[14px] font-semibold text-zinc-900 hover:bg-zinc-100"
        >방 이름 바꾸기</button>
        <button
          type="button"
          onclick={() => { showRoomMenu = false; talk.leaveRoom(room.id); onBack(); }}
          class="flex w-full cursor-pointer items-center rounded-xl px-3.5 py-2.5 text-left text-[14px] font-semibold text-rose-600 hover:bg-rose-50"
        >방 나가기</button>
      </div>
    {/if}

    {#if talk.inviteTargetRoomId === room.id}
      <div class="flex shrink-0 items-center justify-between border-b border-zinc-100 bg-zinc-50 px-4 py-2 text-[13px] font-semibold text-zinc-800">
        <span class="flex items-center gap-2">
          <span class="h-2 w-2 animate-pulse rounded-full bg-emerald-500"></span>
          <span>추가할 분과 폰 뒷면을 맞대세요</span>
        </span>
        <button type="button" onclick={() => talk.cancelRoomInvite()} class="cursor-pointer rounded-lg px-2 py-0.5 text-[12px] font-bold text-zinc-500 hover:bg-zinc-200">취소</button>
      </div>
    {/if}

    <div bind:this={scrollEl} class="flex-1 space-y-3.5 overflow-y-auto px-4 py-4 sm:px-6">
      {#each room.messages as m (m.id)}
        {@const sticker = findEmoticon(m.stickerId)}
        <div class={`flex flex-col ${m.sender === 'me' ? 'items-end' : 'items-start'}`}>
          {#if m.sender === 'peer' && multiPeer() && m.senderName}
            <span class="mb-1 px-1.5 text-[12px] font-bold text-zinc-500">{m.senderName}</span>
          {/if}

          {#if sticker}
            <div class={`flex flex-col items-center rounded-3xl border px-6 py-4 ${m.sender === 'me' ? 'border-zinc-900 bg-zinc-950 text-white' : 'border-zinc-200 bg-zinc-50 text-zinc-950'}`}>
              <span class="text-[52px] leading-none">{sticker.glyph}</span>
              <span class="mt-2 text-[15.5px] font-bold">{sticker.caption}</span>
            </div>
          {:else if m.file}
            {#if m.file.mime.startsWith('image/')}
              <button
                type="button"
                onclick={() => m.file && talk.openPhotoLightbox(m.file)}
                class="max-w-[76%] cursor-pointer overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-50 text-left transition active:scale-[0.98]"
                title="눌러서 크게 보기"
              >
                <img
                  src={`data:${m.file.mime};base64,${m.file.dataB64}`}
                  alt={m.file.name}
                  class="max-h-[240px] w-full object-cover"
                />
              </button>
            {:else}
              <div class={`flex max-w-[88%] flex-col gap-2 rounded-2xl border px-4 py-3 ${m.sender === 'me' ? 'border-zinc-900 bg-zinc-950 text-white' : 'border-zinc-200 bg-zinc-50 text-zinc-950'}`}>
                <div class="flex items-center gap-2.5">
                  <span class="text-[20px] leading-none">📎</span>
                  <div class="min-w-0 flex-1">
                    <div class="truncate text-[14.5px] font-bold">{m.file.name}</div>
                    <div class={`text-[12px] ${m.sender === 'me' ? 'text-zinc-400' : 'text-zinc-500'}`}>
                      {formatBytes(m.file.size)}
                    </div>
                  </div>
                </div>
                <div class="flex items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    onclick={() => m.file && talk.saveReceivedFile(m.file)}
                    class={`flex-1 cursor-pointer rounded-xl py-1.5 text-[12.5px] font-bold ${m.sender === 'me' ? 'bg-white/15 text-white hover:bg-white/25' : 'bg-white border border-zinc-200 text-zinc-900 hover:bg-zinc-100'}`}
                  >저장</button>
                  <button
                    type="button"
                    onclick={() => m.file && talk.exportFile(m.file)}
                    class={`flex-1 cursor-pointer rounded-xl py-1.5 text-[12.5px] font-bold ${m.sender === 'me' ? 'bg-white text-zinc-950 hover:bg-zinc-200' : 'bg-zinc-950 text-white hover:bg-zinc-800'}`}
                  >내보내기</button>
                </div>
              </div>
            {/if}
          {:else}
            <div class={`gt-msg-text max-w-[85%] rounded-2xl px-4 py-2.5 whitespace-pre-wrap break-words ${m.sender === 'me' ? 'bg-zinc-950 text-white' : 'bg-zinc-100 text-zinc-950'}`}>
              {m.text}
            </div>
          {/if}
          <span class="mt-1 px-1.5 text-[11.5px] text-zinc-400">{fmtTime(m.ts)}</span>
        </div>
      {/each}
    </div>

    {#if showEmoticons}
      <div class="shrink-0 border-t border-zinc-100 bg-zinc-50/90 px-3 py-3">
        <div class="grid grid-cols-4 gap-2 sm:grid-cols-5">
          {#each TALK_EMOTICONS as em (em.id)}
            <button
              type="button"
              onclick={() => sendSticker(em)}
              class="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-zinc-200/80 bg-white py-2.5 transition hover:border-zinc-900 active:scale-95"
            >
              <span class="text-[28px] leading-none">{em.glyph}</span>
              <span class="mt-1 text-[11.5px] font-bold text-zinc-700">{em.caption}</span>
            </button>
          {/each}
        </div>
      </div>
    {/if}

    <!-- One-Hand All-Visible Bottom Bar: [+] File + [Input] + [😊 / 전송] -->
    <div class="gt-safe-bottom shrink-0 border-t border-zinc-100 bg-white px-3 py-2.5 sm:px-5">
      <div class="flex items-end gap-2">
        {#if !talk.isPcMirrorMode}
          <button
            type="button"
            disabled={talk.fileSending}
            onclick={() => fileInputEl?.click()}
            aria-label="파일 보내기"
            class="flex min-h-[46px] min-w-[46px] shrink-0 cursor-pointer items-center justify-center rounded-2xl border border-zinc-200 bg-zinc-50 text-[22px] font-semibold text-zinc-800 transition hover:bg-zinc-100 active:scale-95 disabled:opacity-40"
          >{talk.fileSending ? '…' : '+'}</button>
        {/if}
        <textarea
          rows="1"
          bind:value={draft}
          onkeydown={handleKey}
          placeholder="메시지"
          class="gt-msg-text max-h-32 min-h-[46px] flex-1 resize-none rounded-2xl border border-zinc-200 bg-zinc-50/60 px-4 py-2.5 text-zinc-950 outline-none focus:border-zinc-900 focus:bg-white"
        ></textarea>
        {#if hasText}
          <button
            type="button"
            onclick={submit}
            class="min-h-[46px] min-w-[58px] shrink-0 cursor-pointer rounded-2xl bg-zinc-950 px-4 text-[15px] font-bold text-white transition active:scale-95"
          >전송</button>
        {:else}
          <button
            type="button"
            onclick={() => { showEmoticons = !showEmoticons; }}
            class={`flex min-h-[46px] min-w-[52px] shrink-0 cursor-pointer items-center justify-center rounded-2xl border text-[23px] transition active:scale-95 ${showEmoticons ? 'border-zinc-950 bg-zinc-950 text-white' : 'border-zinc-200 bg-zinc-50 hover:bg-zinc-100'}`}
            aria-label="이모티콘"
          >😊</button>
        {/if}
      </div>
    </div>
  </div>
{:else}
  <div class="hidden flex-1 items-center justify-center bg-white text-[14.5px] text-zinc-400 md:flex">
    대화방을 선택하세요
  </div>
{/if}
