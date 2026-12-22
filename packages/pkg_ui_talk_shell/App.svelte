<script lang="ts">
  // 1. IN: GroundTalk v1.3.0 Ultra-Minimal Shell (Ambient Touch NFC · QR PC Mirror · 5 Fonts)
  import { onMount } from 'svelte';
  import { COGNITIVE_FONTS, talk } from './talk_store.svelte';
  import LandingView from './LandingView.svelte';
  import ChatPane from '../pkg_ui_talk_chat/ChatPane.svelte';
  import PcMirrorModal from '../pkg_ui_talk_pc_mirror/PcMirrorModal.svelte';
  import { buildQrSvg } from '../pkg_ui_talk_pc_mirror/build_qr_svg';

  let mobileShowChat = $state(false);
  let showFontMenu = $state(false);
  let newGroupName = $state('');
  let firstNameDraft = $state(talk.myAlias === '나' ? '' : talk.myAlias);
  let myNameInput = $state(talk.myAlias || '나');
  let lastSeenOpenSeq = 0;

  onMount(() => {
    talk.boot();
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

  $effect(() => {
    if (talk.roomOpenedSeq > lastSeenOpenSeq) {
      lastSeenOpenSeq = talk.roomOpenedSeq;
      mobileShowChat = true;
    }
  });

  // Pause ambient NFC RF polling while inside a chat room or modal (zero buzz/battery drain!)
  $effect(() => {
    const allow = !mobileShowChat && !talk.needsNameSetup && !talk.showLanding && talk.modal === 'none';
    talk.setAmbientNfcAllowed(allow);
  });

  let roomList = $derived(talk.isPcMirrorMode ? talk.pcRooms : talk.rooms);
  let pcQrSvg = $derived(
    talk.pcCode ? buildQrSvg(`https://hoyongna.github.io/talk/?pc=${talk.pcCode}`, 232) : ''
  );
  let apkUrl = 'https://github.com/HoyongNa/GroundTalk/releases/latest/download/GroundTalk-v1.4.1-android.apk';

  function submitFirstName() {
    const n = firstNameDraft.trim();
    if (!n) return;
    myNameInput = n;
    talk.completeNameSetup(n);
  }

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

  function submitNewGroup() {
    const n = newGroupName.trim();
    if (!n) return;
    newGroupName = '';
    talk.createMultiPersonRoom(n);
    mobileShowChat = true;
  }
</script>

<!-- 3. OUT: Ultra-Clean Swiss-White Interface -->
{#if talk.showLanding}
  <LandingView
    {apkUrl}
    onStartApp={() => { talk.showLanding = false; }}
    onOpenPcMirror={() => { window.location.href = '/?mode=pc'; }}
  />
{:else if !talk.isPcMirrorMode && talk.needsNameSetup}
  <!-- Ultra-Clean Front Name Setup (Asked Once on First Launch) -->
  <div class="flex min-h-dvh flex-col items-center justify-center bg-white px-6">
    <div class="w-full max-w-[360px] text-center">
      <div class="mb-6 flex items-center justify-center gap-2">
        <span class="h-2.5 w-2.5 rounded-full bg-emerald-500"></span>
        <span class="text-[20px] font-extrabold tracking-tight text-zinc-950">GroundTalk</span>
      </div>
      <h1 class="text-[22px] font-extrabold tracking-tight text-zinc-950">
        내 이름을 알려주세요
      </h1>
      <p class="mt-2 text-[14.5px] leading-relaxed text-zinc-500">
        폰을 맞대면 상대방 대화방에 이 이름으로 표시됩니다.
      </p>
      <input
        type="text"
        bind:value={firstNameDraft}
        maxlength="20"
        placeholder="예: 호용, 엄마, 아빠"
        onkeydown={(e) => e.key === 'Enter' && submitFirstName()}
        class="mt-6 w-full rounded-2xl border border-zinc-300 bg-white px-4 py-3.5 text-center text-[18px] font-bold text-zinc-950 outline-none focus:border-zinc-950"
      />
      <button
        type="button"
        disabled={!firstNameDraft.trim()}
        onclick={submitFirstName}
        class="mt-3 min-h-[52px] w-full cursor-pointer rounded-2xl bg-zinc-950 text-[16px] font-bold text-white transition hover:bg-zinc-800 disabled:opacity-30"
      >시작하기</button>
    </div>
  </div>
{:else if talk.isPcMirrorMode && !talk.pcLinked}
  <!-- Ultra-Clean Single-QR PC Entry Screen (0B Disk, RAM-Only) -->
  <div class="flex min-h-dvh flex-col items-center justify-center bg-white px-5">
    <div class="w-full max-w-[360px] rounded-3xl border border-zinc-200 bg-white p-8 text-center shadow-[0_14px_40px_rgba(0,0,0,0.06)]">
      <div class="mb-5 flex items-center justify-center gap-2">
        <span class="h-2.5 w-2.5 rounded-full bg-emerald-500"></span>
        <span class="text-[19px] font-extrabold tracking-tight text-zinc-950">GroundTalk</span>
      </div>

      {#if talk.pcCode}
        <div class="mx-auto inline-flex items-center justify-center rounded-2xl border border-zinc-200 bg-white p-3">
          {@html pcQrSvg}
        </div>
        <p class="mt-5 text-[15px] font-bold text-zinc-900">
          폰 카메라로 QR을 찍어 바로 연결
        </p>
        <p class="mt-1.5 text-[13px] text-zinc-500">
          PC 저장 0바이트 · 창을 닫으면 메모리 즉시 소거
        </p>
        <div class="mt-4 font-mono text-[13px] font-semibold tracking-[0.22em] text-zinc-400">
          {talk.pcCode.slice(0, 3)} {talk.pcCode.slice(3)}
        </div>
      {:else}
        <div class="my-6 rounded-2xl bg-zinc-50 p-4 text-[14px] leading-relaxed text-zinc-700">
          {talk.pcWipedNotice || '세션이 종료되어 PC 메모리가 소거되었습니다.'}
        </div>
        <button
          type="button"
          onclick={() => talk.startPcMirrorHost()}
          class="w-full cursor-pointer rounded-xl bg-zinc-950 py-3.5 text-[15px] font-bold text-white hover:bg-zinc-800"
        >새 QR 열기</button>
      {/if}
    </div>
  </div>
{:else}
  <div class="relative flex h-full w-full flex-col overflow-hidden bg-white">
    <header class="gt-safe-top flex min-h-[54px] shrink-0 items-center justify-between border-b border-zinc-200 px-4">
      <div class="flex items-center gap-2">
        <span class={`h-2.5 w-2.5 rounded-full ${talk.relayOnline ? 'bg-emerald-500' : 'bg-amber-400'}`}></span>
        <span class="text-[17px] font-extrabold tracking-tight text-zinc-950">GroundTalk</span>
      </div>
      <div class="flex items-center gap-1.5">
        <button
          type="button"
          onclick={() => { showFontMenu = !showFontMenu; }}
          class={`min-h-[38px] cursor-pointer rounded-xl border px-3 text-[13px] font-bold transition ${showFontMenu ? 'border-zinc-950 bg-zinc-950 text-white' : 'border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50'}`}
        >글꼴</button>

        {#if talk.isPcMirrorMode}
          <button
            type="button"
            onclick={() => talk.disconnectPcMirror()}
            class="min-h-[38px] cursor-pointer rounded-xl border border-rose-300 bg-rose-50 px-3 text-[13px] font-bold text-rose-700 hover:bg-rose-100"
          >끊기 · RAM 소거</button>
        {:else}
          <button
            type="button"
            onclick={() => { showFontMenu = false; talk.modal = 'pc_mirror'; }}
            class={`min-h-[38px] cursor-pointer rounded-xl border px-3 text-[13px] font-bold transition ${talk.mirrorLinked ? 'border-emerald-400 bg-emerald-50 text-emerald-800' : 'border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50'}`}
          >{talk.mirrorLinked ? 'PC됨' : 'PC'}</button>
        {/if}
      </div>
    </header>

    <!-- Cognitive Typography, Font Size & Optional Alias Popover -->
    {#if showFontMenu}
      <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
      <div class="fixed inset-0 z-40" onclick={() => { showFontMenu = false; }}></div>
      <div class="fixed right-3 top-16 z-50 w-[min(324px,92vw)] rounded-2xl border border-zinc-200 bg-white/98 p-4 shadow-2xl backdrop-blur">
        <div class="mb-2 text-[12px] font-bold text-zinc-500">글자 크기</div>
        <div class="mb-3.5 grid grid-cols-3 gap-1.5">
          {#each [{ id: 'normal', lbl: '보통' }, { id: 'large', lbl: '크게' }, { id: 'xlarge', lbl: '아주 크게' }] as sz}
            <button
              type="button"
              onclick={() => talk.setFontScale(sz.id as 'normal' | 'large' | 'xlarge')}
              class={`min-h-[38px] cursor-pointer rounded-xl border text-[13px] font-bold transition ${talk.fontScale === sz.id ? 'border-zinc-950 bg-zinc-950 text-white' : 'border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50'}`}
            >{sz.lbl}</button>
          {/each}
        </div>
        <div class="mb-2 text-[12px] font-bold text-zinc-500">글꼴 (5종)</div>
        <div class="space-y-1.5">
          {#each COGNITIVE_FONTS as f}
            <button
              type="button"
              onclick={() => talk.setFontFamily(f.id)}
              style={`font-family: ${f.family}; letter-spacing: ${f.letterSpacing};`}
              class={`flex w-full cursor-pointer flex-col rounded-xl border px-3 py-2 text-left transition ${talk.fontFamily === f.id ? 'border-zinc-950 bg-zinc-100' : 'border-zinc-200 bg-white hover:bg-zinc-50'}`}
            >
              <span class="text-[14px] font-bold text-zinc-950">{f.label}</span>
              <span class="text-[11.5px] text-zinc-500">{f.desc}</span>
            </button>
          {/each}
        </div>
        {#if !talk.isPcMirrorMode}
          <div class="mt-3.5 border-t border-zinc-100 pt-3">
            <div class="mb-1.5 text-[12px] font-bold text-zinc-500">내 표시 이름 (선택)</div>
            <input
              type="text"
              bind:value={myNameInput}
              oninput={() => talk.setMyAlias(myNameInput)}
              maxlength="20"
              placeholder="나"
              class="w-full rounded-xl border border-zinc-200 px-3 py-2 text-[14px] text-zinc-950 outline-none focus:border-zinc-900"
            />
          </div>
        {/if}
      </div>
    {/if}

    <div class="flex min-h-0 flex-1">
      <aside class={`${mobileShowChat ? 'hidden md:flex' : 'flex'} w-full shrink-0 flex-col border-r border-zinc-200 bg-white md:w-[320px]`}>
        {#if !talk.isPcMirrorMode}
          <div class="flex items-center justify-between border-b border-zinc-100 px-4 py-2.5">
            <span class="text-[13px] font-semibold text-zinc-500">대화방</span>
            <button
              type="button"
              onclick={() => { talk.modal = 'new_group'; }}
              class="cursor-pointer rounded-lg px-2 py-1 text-[12.5px] font-bold text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950"
            >+ 모임방</button>
          </div>
        {/if}

        <div class="flex-1 overflow-y-auto p-3">
          {#each roomList as room (room.id)}
            {@const last = room.messages[room.messages.length - 1]}
            {@const isActive = talk.activeRoom?.id === room.id}
            <button
              type="button"
              onclick={() => openRoom(room.id)}
              class={`mb-2 flex min-h-[72px] w-full cursor-pointer flex-col justify-center rounded-2xl border px-4 py-3 text-left transition ${isActive ? 'border-zinc-900 bg-zinc-100/75' : 'border-zinc-200/70 bg-white hover:bg-zinc-50'}`}
            >
              <div class="flex items-center justify-between gap-2">
                <div class="flex min-w-0 items-center gap-2">
                  <span class={`h-2 w-2 shrink-0 rounded-full ${room.kind === 'vault_me' ? 'bg-zinc-950' : (room.burned ? 'bg-zinc-300' : (room.kind === 'group_nfc' ? 'bg-sky-500' : 'bg-emerald-500'))}`}></span>
                  <span class="gt-ui-text truncate font-bold text-zinc-950">{room.name}</span>
                </div>
                <span class="shrink-0 text-[12px] font-medium text-zinc-400">{formatTime(room.updatedAt)}</span>
              </div>
              <div class="mt-1 flex items-center justify-between gap-2">
                <span class="truncate text-[14px] text-zinc-500">
                  {room.burned ? '종료됨' : (last?.text || '대화 시작')}
                </span>
                {#if room.unread > 0}
                  <span class="shrink-0 rounded-full bg-zinc-950 px-2 py-0.5 text-[11.5px] font-bold text-white">{room.unread}</span>
                {/if}
              </div>
            </button>
          {/each}
        </div>

        <!-- Always-On Quiet Ambient NFC Whisper -->
        <div class="gt-safe-bottom flex items-center gap-2 border-t border-zinc-100 px-4 py-3 text-[12.5px] font-medium text-zinc-500">
          <span class="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-500"></span>
          <span class="truncate">
            {talk.isPcMirrorMode ? 'PC RAM 전용 · 창 닫으면 흔적 0B' : talk.ambientNfcHint}
          </span>
        </div>
      </aside>

      <main class={`${mobileShowChat ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col bg-white`}>
        <ChatPane onBack={() => { mobileShowChat = false; }} />
      </main>
    </div>

    {#if talk.toastMsg}
      <div class="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-zinc-950 px-5 py-2.5 text-[13.5px] font-bold text-white shadow-xl">
        {talk.toastMsg}
      </div>
    {/if}
  </div>

  {#if !talk.isPcMirrorMode}
    <PcMirrorModal open={talk.modal === 'pc_mirror'} onClose={() => talk.closeModals()} />

    {#if talk.modal === 'new_group'}
      <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]" onclick={(e) => e.target === e.currentTarget && talk.closeModals()}>
        <div class="w-full max-w-[360px] rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl">
          <div class="mb-3 flex items-center justify-between">
            <h2 class="text-[17px] font-extrabold text-zinc-950">새 모임방</h2>
            <button type="button" onclick={() => talk.closeModals()} class="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-[16px] font-bold text-zinc-600 hover:bg-zinc-100">✕</button>
          </div>
          <input
            type="text"
            bind:value={newGroupName}
            maxlength="24"
            placeholder="예: 우리 가족방"
            onkeydown={(e) => e.key === 'Enter' && submitNewGroup()}
            class="mb-4 w-full rounded-xl border border-zinc-300 px-3.5 py-3 text-[16px] text-zinc-950 outline-none focus:border-zinc-950"
          />
          <button
            type="button"
            disabled={!newGroupName.trim()}
            onclick={submitNewGroup}
            class="min-h-[46px] w-full cursor-pointer rounded-xl bg-zinc-950 text-[15px] font-bold text-white disabled:opacity-35"
          >만들기</button>
        </div>
      </div>
    {/if}
  {/if}
{/if}
