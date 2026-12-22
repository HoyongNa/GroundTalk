<script lang="ts">
  // 1. IN: GroundTalk Extreme-Readability Shell (Phone Vault, iPhone PWA, PC RAM Mirror, Official Landing)
  import { onMount } from 'svelte';
  import { talk } from './talk_store.svelte';
  import LandingView from './LandingView.svelte';
  import ChatPane from '../pkg_ui_talk_chat/ChatPane.svelte';
  import TouchPairModal from '../pkg_ui_talk_nfc/TouchPairModal.svelte';
  import PcMirrorModal from '../pkg_ui_talk_pc_mirror/PcMirrorModal.svelte';

  let mobileShowChat = $state(false);

  onMount(() => {
    talk.boot();
    // Smooth iOS Safari & Android soft-keyboard viewport sync
    const vv = window.visualViewport;
    const syncVh = () => {
      if (!vv) return;
      const h = Math.round(vv.height);
      if (h >= 240) document.documentElement.style.setProperty('--gt-vh', `${h}px`);
    };
    if (vv) {
      syncVh();
      vv.addEventListener('resize', syncVh);
      return () => vv.removeEventListener('resize', syncVh);
    }
  });

  let roomList = $derived(talk.isPcMirrorMode ? talk.pcRooms : talk.rooms);
  let fontLabel = $derived(talk.fontScale === 'normal' ? '글자 보통' : (talk.fontScale === 'large' ? '글자 크게' : '글자 아주크게'));
  let apkUrl = 'https://github.com/HoyongNa/GroundTalk/releases/latest/download/GroundTalk-v1.1.1-android.apk';

  function openRoom(id: string) {
    talk.selectRoom(id);
    mobileShowChat = true;
  }

  function formatTime(ts: number): string {
    const d = new Date(ts);
    const h = d.getHours();
    const ampm = h < 12 ? '오전' : '오후';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${ampm} ${h12}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
</script>

<!-- 3. OUT: Extreme-Readability Swiss-White Interface -->
{#if talk.showLanding}
  <LandingView
    {apkUrl}
    onStartApp={() => { talk.showLanding = false; }}
    onOpenPcMirror={() => { window.location.href = '/?mode=pc'; }}
  />
{:else if talk.isPcMirrorMode && !talk.pcLinked}
  <!-- Zero-Storage RAM-Only PC Mirror Lock / Pairing Screen -->
  <div class="flex min-h-dvh flex-col items-center justify-center bg-white px-5">
    <div class="w-full max-w-[400px] rounded-2xl border border-zinc-200 bg-white p-8 text-center shadow-[0_12px_36px_rgba(0,0,0,0.06)]">
      <div class="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-zinc-950">
        <span class="h-4 w-4 rounded-full border-2 border-white bg-emerald-400"></span>
      </div>
      <h1 class="text-[20px] font-bold tracking-tight text-zinc-950">GroundTalk · PC 미러</h1>
      <p class="mt-2 text-[14.5px] leading-relaxed text-zinc-600">
        PC 저장 <strong class="text-zinc-950">0바이트</strong> · RAM 전용 화면<br/>
        폰에서 <strong>[PC 미러]</strong>를 눌러 아래 숫자를 입력하세요.
      </p>

      {#if talk.pcCode}
        <div class="my-6 rounded-2xl border-2 border-zinc-200 bg-zinc-50 py-5 font-mono text-[38px] font-extrabold tracking-[0.26em] text-zinc-950">
          {talk.pcCode.slice(0, 3)} {talk.pcCode.slice(3)}
        </div>
        <div class="flex items-center justify-center gap-2 text-[13.5px] font-medium text-zinc-600">
          <span class="h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-500"></span>
          <span>스마트폰 연결 대기 중</span>
        </div>
      {:else}
        <div class="my-6 rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-[14.5px] leading-relaxed text-zinc-700">
          {talk.pcWipedNotice || '세션이 종료되어 PC 메모리가 완전 소거되었습니다.'}
        </div>
        <button
          type="button"
          onclick={() => talk.startPcMirrorHost()}
          class="w-full cursor-pointer rounded-xl bg-zinc-950 py-3.5 text-[15px] font-bold text-white hover:bg-zinc-800"
        >새 연결 코드 발급</button>
      {/if}
    </div>
  </div>
{:else}
  <div class="flex h-full w-full flex-col overflow-hidden bg-white">
    <!-- High-Contrast Minimal Top Bar (48px+ touch-friendly) -->
    <header class="gt-safe-top flex min-h-[56px] shrink-0 items-center justify-between border-b border-zinc-200 px-4">
      <div class="flex items-center gap-2.5">
        <span class={`h-2.5 w-2.5 rounded-full ${talk.relayOnline ? 'bg-emerald-500' : 'bg-amber-400'}`}></span>
        <span class="text-[17px] font-extrabold tracking-tight text-zinc-950">GroundTalk</span>
      </div>
      <div class="flex items-center gap-1.5">
        <button
          type="button"
          onclick={() => talk.cycleFontScale()}
          class="min-h-[40px] cursor-pointer rounded-xl border border-zinc-300 bg-white px-2.5 text-[13px] font-bold text-zinc-800 hover:bg-zinc-50"
        >{fontLabel}</button>

        {#if talk.isPcMirrorMode}
          <button
            type="button"
            onclick={() => talk.disconnectPcMirror()}
            class="min-h-[40px] cursor-pointer rounded-xl border border-rose-300 bg-rose-50 px-3 text-[13px] font-bold text-rose-700 hover:bg-rose-100"
          >끊기 · RAM 소거</button>
        {:else}
          <button
            type="button"
            onclick={() => { talk.modal = 'pc_mirror'; }}
            class={`min-h-[40px] cursor-pointer rounded-xl border px-3 text-[13px] font-bold transition ${talk.mirrorLinked ? 'border-emerald-400 bg-emerald-50 text-emerald-800' : 'border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-50'}`}
          >{talk.mirrorLinked ? 'PC 연결됨' : 'PC 미러'}</button>
          <button
            type="button"
            onclick={() => { talk.modal = 'pair'; }}
            class="min-h-[40px] cursor-pointer rounded-xl bg-zinc-950 px-3.5 text-[13.5px] font-bold text-white hover:bg-zinc-800"
          >+ 대면 연결</button>
        {/if}
      </div>
    </header>

    <!-- 2-Column Responsive 1:1 Workspace (Extreme Readability · Zero Groups) -->
    <div class="flex min-h-0 flex-1">
      <aside class={`${mobileShowChat ? 'hidden md:flex' : 'flex'} w-full shrink-0 flex-col border-r border-zinc-200 bg-white md:w-[320px]`}>
        <div class="flex-1 overflow-y-auto p-3">
          {#each roomList as room (room.id)}
            {@const last = room.messages[room.messages.length - 1]}
            {@const isActive = talk.activeRoom?.id === room.id}
            <button
              type="button"
              onclick={() => openRoom(room.id)}
              class={`mb-2 flex min-h-[76px] w-full cursor-pointer flex-col justify-center rounded-2xl border px-4 py-3 text-left transition ${isActive ? 'border-zinc-900 bg-zinc-100/80' : 'border-zinc-200/80 bg-white hover:bg-zinc-50'}`}
            >
              <div class="flex items-center justify-between gap-2">
                <div class="flex min-w-0 items-center gap-2">
                  <span class={`h-2.5 w-2.5 shrink-0 rounded-full ${room.kind === 'vault_me' ? 'bg-zinc-950' : (room.burned ? 'bg-zinc-300' : 'bg-emerald-500')}`}></span>
                  <span class="gt-ui-text truncate font-bold text-zinc-950">{room.name}</span>
                </div>
                <span class="shrink-0 text-[12.5px] font-medium text-zinc-500">{formatTime(room.updatedAt)}</span>
              </div>
              <div class="mt-1.5 flex items-center justify-between gap-2">
                <span class="truncate text-[14.5px] text-zinc-600">
                  {room.burned ? '연결 종료됨 (암호키 파기)' : (last?.text || '대화 시작하기')}
                </span>
                {#if room.unread > 0}
                  <span class="shrink-0 rounded-full bg-zinc-950 px-2 py-0.5 text-[12px] font-bold text-white">{room.unread}</span>
                {/if}
              </div>
            </button>
          {/each}
        </div>

        <div class="gt-safe-bottom border-t border-zinc-200/80 px-4 py-2.5 text-[12.5px] text-zinc-500">
          {talk.isPcMirrorMode ? 'PC RAM 전용 · 창 닫으면 흔적 0B' : `${talk.hwSecurityLabel} · 서버 저장 0B`}
        </div>
      </aside>

      <main class={`${mobileShowChat ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col bg-white`}>
        <ChatPane onBack={() => { mobileShowChat = false; }} />
      </main>
    </div>
  </div>

  {#if !talk.isPcMirrorMode}
    <TouchPairModal open={talk.modal === 'pair'} onClose={() => talk.closeModals()} />
    <PcMirrorModal open={talk.modal === 'pc_mirror'} onClose={() => talk.closeModals()} />
  {/if}
{/if}
