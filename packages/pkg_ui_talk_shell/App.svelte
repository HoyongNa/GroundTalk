<script lang="ts">
  // 1. IN: GroundTalk Store (Phone Vault or Zero-Storage PC RAM Mirror)
  import { onMount } from 'svelte';
  import { talk } from './talk_store.svelte';
  import ChatPane from '../pkg_ui_talk_chat/ChatPane.svelte';
  import TouchPairModal from '../pkg_ui_talk_nfc/TouchPairModal.svelte';
  import PcMirrorModal from '../pkg_ui_talk_pc_mirror/PcMirrorModal.svelte';

  let mobileShowChat = $state(false);

  onMount(() => {
    talk.boot();
  });

  let roomList = $derived(talk.isPcMirrorMode ? talk.pcRooms : talk.rooms);

  function openRoom(id: string) {
    talk.selectRoom(id);
    mobileShowChat = true;
  }

  function formatTime(ts: number): string {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
</script>

<!-- 3. OUT: Ultra-Minimal Swiss-White Shell -->
{#if talk.isPcMirrorMode && !talk.pcLinked}
  <!-- Zero-Storage RAM-Only PC Mirror Lock / Pairing Screen -->
  <div class="flex min-h-dvh flex-col items-center justify-center bg-white px-5">
    <div class="w-full max-w-[380px] rounded-2xl border border-zinc-200 bg-white p-7 text-center shadow-[0_12px_36px_rgba(0,0,0,0.06)]">
      <div class="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-950">
        <span class="h-3.5 w-3.5 rounded-full border-2 border-white bg-emerald-400"></span>
      </div>
      <h1 class="text-[17px] font-semibold tracking-tight text-zinc-950">GroundTalk · PC 미러</h1>
      <p class="mt-1 text-[12.5px] leading-relaxed text-zinc-500">
        PC 하드디스크 저장 <strong class="text-zinc-900">0바이트</strong> · RAM 전용 세션<br/>
        스마트폰 GroundTalk → <strong>PC 미러</strong>에서 아래 코드를 입력하세요.
      </p>

      {#if talk.pcCode}
        <div class="my-5 rounded-xl border border-zinc-200 bg-zinc-50 py-4 font-mono text-[32px] font-bold tracking-[0.26em] text-zinc-950">
          {talk.pcCode.slice(0, 3)} {talk.pcCode.slice(3)}
        </div>
        <div class="flex items-center justify-center gap-2 text-[11.5px] text-zinc-500">
          <span class="h-2 w-2 animate-pulse rounded-full bg-emerald-500"></span>
          <span>1회용 ECDH 세션키 대기 중</span>
        </div>
      {:else}
        <div class="my-5 rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-[12.5px] text-zinc-600">
          {talk.pcWipedNotice || '세션이 종료되어 PC RAM이 완전 소거되었습니다.'}
        </div>
        <button
          type="button"
          onclick={() => talk.startPcMirrorHost()}
          class="w-full cursor-pointer rounded-xl bg-zinc-950 py-2.5 text-[13px] font-semibold text-white hover:bg-zinc-800"
        >새 연결 코드 발급</button>
      {/if}
    </div>
  </div>
{:else}
  <div class="flex h-dvh w-full flex-col overflow-hidden bg-white">
    <!-- Single Minimal Top Bar -->
    <header class="flex h-12 shrink-0 items-center justify-between border-b border-zinc-200/80 px-4">
      <div class="flex items-center gap-2.5">
        <span class="h-2.5 w-2.5 rounded-full bg-emerald-500"></span>
        <span class="text-[14.5px] font-bold tracking-tight text-zinc-950">GroundTalk</span>
        <span class="hidden rounded-full border border-zinc-200 px-2 py-0.5 text-[10.5px] font-medium text-zinc-500 sm:inline">
          {talk.isPcMirrorMode ? 'PC RAM 미러 · 디스크 0B' : '1:1 전용 · 서버 저장 0B'}
        </span>
      </div>
      <div class="flex items-center gap-1.5">
        {#if talk.isPcMirrorMode}
          <button
            type="button"
            onclick={() => talk.disconnectPcMirror()}
            class="cursor-pointer rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[12px] font-semibold text-rose-700 hover:bg-rose-100"
          >연결 끊기 · RAM 소거</button>
        {:else}
          <button
            type="button"
            onclick={() => { talk.modal = 'pc_mirror'; }}
            class={`cursor-pointer rounded-lg border px-2.5 py-1 text-[12px] font-medium transition ${talk.mirrorLinked ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'}`}
          >{talk.mirrorLinked ? 'PC 연결됨' : 'PC 미러'}</button>
          <button
            type="button"
            onclick={() => { talk.modal = 'pair'; }}
            class="cursor-pointer rounded-lg bg-zinc-950 px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-zinc-800"
          >+ 대면 연결</button>
        {/if}
      </div>
    </header>

    <!-- 2-Column Responsive 1:1 Workspace (No Groups!) -->
    <div class="flex min-h-0 flex-1">
      <aside class={`${mobileShowChat ? 'hidden md:flex' : 'flex'} w-full shrink-0 flex-col border-r border-zinc-200/80 bg-white md:w-[270px]`}>
        <div class="flex-1 overflow-y-auto p-2">
          {#each roomList as room (room.id)}
            {@const last = room.messages[room.messages.length - 1]}
            {@const isActive = talk.activeRoom?.id === room.id}
            <button
              type="button"
              onclick={() => openRoom(room.id)}
              class={`mb-1 flex w-full cursor-pointer flex-col rounded-xl px-3 py-2.5 text-left transition ${isActive ? 'bg-zinc-100' : 'hover:bg-zinc-50'}`}
            >
              <div class="flex items-center justify-between gap-2">
                <div class="flex min-w-0 items-center gap-1.5">
                  <span class={`h-1.5 w-1.5 shrink-0 rounded-full ${room.kind === 'vault_me' ? 'bg-zinc-950' : (room.burned ? 'bg-zinc-300' : 'bg-emerald-500')}`}></span>
                  <span class="truncate text-[13.5px] font-semibold text-zinc-950">{room.name}</span>
                </div>
                <span class="shrink-0 font-mono text-[10.5px] text-zinc-400">{formatTime(room.updatedAt)}</span>
              </div>
              <div class="mt-0.5 flex items-center justify-between gap-2">
                <span class="truncate text-[12px] text-zinc-500">
                  {room.burned ? '연결 종료됨 (키 파기)' : (last?.text || '대화 시작')}
                </span>
                {#if room.unread > 0}
                  <span class="shrink-0 rounded-full bg-zinc-950 px-1.5 py-0.5 text-[10px] font-bold text-white">{room.unread}</span>
                {/if}
              </div>
            </button>
          {/each}
        </div>
      </aside>

      <main class={`${mobileShowChat ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col bg-white`}>
        <ChatPane onBack={() => { mobileShowChat = false; }} />
      </main>
    </div>
  </div>

  {#if !talk.isPcMirrorMode}
    <TouchPairModal open={talk.modal === 'pair'} onClose={() => { talk.modal = 'none'; }} />
    <PcMirrorModal open={talk.modal === 'pc_mirror'} onClose={() => { talk.modal = 'none'; }} />
  {/if}
{/if}
