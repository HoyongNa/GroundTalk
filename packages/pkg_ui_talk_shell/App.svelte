<script lang="ts">
  // 1. IN: GroundTalk v2.1.0 — Model-Based Ruckig+acados Photo Stage + Pure Minimal Shell
  import { onMount } from 'svelte';
  import { COGNITIVE_FONTS, talk } from './talk_store.svelte';
  import LandingView from './LandingView.svelte';
  import ChatPane from '../pkg_ui_talk_chat/ChatPane.svelte';
  import PcMirrorModal from '../pkg_ui_talk_pc_mirror/PcMirrorModal.svelte';
  import PhotoBgStage from '../pkg_ui_talk_stage/PhotoBgStage.svelte';
  import PhotoLightbox from '../pkg_ui_talk_stage/PhotoLightbox.svelte';
  import { buildQrSvg } from '../pkg_ui_talk_pc_mirror/build_qr_svg';
  import {
    STAGE_MAX_PCT,
    STAGE_MIN_PCT,
    init_acados_talk_stage,
    reset_acados_talk_stage,
    step_acados_talk_stage,
  } from '../pkg_ui_talk_stage/step_acados_talk_stage';

  let mobileShowChat = $state(false);
  let showMenu = $state(false);
  let firstNameDraft = $state(talk.myAlias === '나' ? '' : talk.myAlias);
  let myNameInput = $state(talk.myAlias || '');
  let lastSeenOpenSeq = 0;

  // Model-Based 120Hz Ruckig+acados 0.35kg Center 50:50 Photo Stage Splitter!
  let shellEl = $state<HTMLDivElement | null>(null);
  let stagePct = $state<number>(50);
  let effectiveStagePct = $derived(talk.imeOpen ? 0 : stagePct);
  let draggingBar = false;
  let barMoved = false;
  let dragStartY = 0;
  let dragStartPct = 0;
  let lastY = 0;
  let lastT = 0;
  let velPctPerSec = 0;
  let rafId = 0;
  let animTarget = 0;

  onMount(() => {
    talk.boot();
    init_acados_talk_stage();
    if (talk.isNativeApk) {
      document.documentElement.style.setProperty('--gt-vh', '100%');
      return () => { if (rafId) cancelAnimationFrame(rafId); };
    }
    const vv = window.visualViewport;
    const syncVh = () => {
      if (!vv) return;
      const h = Math.round(vv.height);
      if (h >= 240) document.documentElement.style.setProperty('--gt-vh', `${h}px`);
    };
    if (vv) {
      syncVh();
      vv.addEventListener('resize', syncVh);
      return () => {
        vv.removeEventListener('resize', syncVh);
        if (rafId) cancelAnimationFrame(rafId);
      };
    }
    return () => { if (rafId) cancelAnimationFrame(rafId); };
  });

  function animateStageTo(targetPct: number, initVel = 0) {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    animTarget = Math.max(STAGE_MIN_PCT, Math.min(STAGE_MAX_PCT, targetPct));
    reset_acados_talk_stage(stagePct, initVel);
    let prev = performance.now();
    const tick = (now: number) => {
      const dt = Math.max(0.004, Math.min(0.032, (now - prev) / 1000));
      prev = now;
      const next = step_acados_talk_stage(stagePct, animTarget, dt);
      stagePct = next;
      if (Math.abs(animTarget - next) < 0.08) {
        stagePct = animTarget;
        rafId = 0;
        return;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function onBarDown(e: PointerEvent) {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    draggingBar = true;
    barMoved = false;
    dragStartY = e.clientY;
    dragStartPct = stagePct;
    lastY = e.clientY;
    lastT = performance.now();
    velPctPerSec = 0;
  }

  function onBarMove(e: PointerEvent) {
    if (!draggingBar) return;
    const h = Math.max(280, shellEl?.clientHeight || window.innerHeight);
    const dy = e.clientY - dragStartY;
    if (Math.abs(dy) > 5) barMoved = true;
    const next = Math.max(STAGE_MIN_PCT, Math.min(STAGE_MAX_PCT, dragStartPct + (dy / h) * 100));
    const now = performance.now();
    const dt = Math.max(4, now - lastT) / 1000;
    velPctPerSec = (((e.clientY - lastY) / h) * 100) / dt;
    lastY = e.clientY;
    lastT = now;
    stagePct = next;
  }

  function onBarUp() {
    if (!draggingBar) return;
    draggingBar = false;
    if (!barMoved) {
      animateStageTo(stagePct < 15 ? 50 : 0, 0);
      return;
    }
    const projected = stagePct + velPctPerSec * 0.14;
    if (projected < 16) animateStageTo(0, velPctPerSec);
    else if (projected > 62) animateStageTo(74, velPctPerSec);
    else animateStageTo(Math.max(24, Math.min(62, stagePct)), velPctPerSec);
  }

  $effect(() => {
    if (talk.roomOpenedSeq > lastSeenOpenSeq) {
      lastSeenOpenSeq = talk.roomOpenedSeq;
      mobileShowChat = true;
    }
  });

  $effect(() => {
    const allow = !mobileShowChat && !talk.needsNameSetup && !talk.showLanding && talk.modal === 'none' && !showMenu;
    talk.setAmbientNfcAllowed(allow);
  });

  let roomList = $derived(talk.isPcMirrorMode ? talk.pcRooms : talk.rooms);
  let pcQrSvg = $derived(
    talk.pcCode ? buildQrSvg(`https://hoyongna.github.io/talk/?pc=${talk.pcCode}`, 232) : ''
  );
  let apkUrl = 'https://github.com/HoyongNa/GroundTalk/releases/latest/download/GroundTalk-v2.2.0-android.apk';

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

  function submitFirstName() {
    const n = firstNameDraft.trim();
    if (!n) return;
    myNameInput = n;
    talk.completeNameSetup(n);
  }
</script>

<!-- 3. OUT: Pure Minimal Model-Based Split Interface -->
{#if talk.showLanding}
  <LandingView
    {apkUrl}
    onStartApp={() => { talk.showLanding = false; }}
    onOpenPcMirror={() => { window.location.href = '/?mode=pc'; }}
  />
{:else if !talk.isPcMirrorMode && talk.needsNameSetup}
  <div class="flex min-h-dvh flex-col items-center justify-center bg-white px-6">
    <div class="w-full max-w-[340px] text-center">
      <div class="mb-7 text-[20px] font-extrabold tracking-tight text-zinc-950">GroundTalk</div>
      <input
        type="text"
        bind:value={firstNameDraft}
        maxlength="20"
        placeholder="이름을 입력하세요"
        onkeydown={(e) => e.key === 'Enter' && submitFirstName()}
        class="w-full rounded-2xl border border-zinc-300 bg-white px-4 py-3.5 text-center text-[18px] font-bold text-zinc-950 outline-none focus:border-zinc-950"
      />
      <button
        type="button"
        disabled={!firstNameDraft.trim()}
        onclick={submitFirstName}
        class="mt-3 min-h-[50px] w-full cursor-pointer rounded-2xl bg-zinc-950 text-[15.5px] font-bold text-white transition hover:bg-zinc-800 disabled:opacity-25"
      >시작</button>
    </div>
  </div>
{:else if talk.isPcMirrorMode && !talk.pcLinked}
  <div class="flex min-h-dvh flex-col items-center justify-center bg-white px-5">
    <div class="w-full max-w-[340px] text-center">
      <div class="mb-6 text-[19px] font-extrabold tracking-tight text-zinc-950">GroundTalk</div>
      {#if talk.pcCode}
        <div class="mx-auto inline-flex items-center justify-center rounded-2xl border border-zinc-200 bg-white p-3">
          {@html pcQrSvg}
        </div>
        <p class="mt-5 text-[14.5px] font-semibold text-zinc-700">카메라로 찍어 연결</p>
        <div class="mt-3 font-mono text-[13px] tracking-[0.22em] text-zinc-400">
          {talk.pcCode.slice(0, 3)} {talk.pcCode.slice(3)}
        </div>
      {:else}
        <p class="my-6 text-[14.5px] text-zinc-600">{talk.pcWipedNotice || '연결이 종료되었습니다.'}</p>
        <button
          type="button"
          onclick={() => talk.startPcMirrorHost()}
          class="w-full cursor-pointer rounded-2xl bg-zinc-950 py-3.5 text-[15px] font-bold text-white"
        >QR 다시 열기</button>
      {/if}
    </div>
  </div>
{:else}
  <div bind:this={shellEl} class="relative flex h-full w-full flex-col overflow-hidden bg-white">
    <!-- Top 50% Photo Stage Curtain + Center 120Hz Ruckig+acados Splitter (Auto-hides while typing!) -->
    {#if !talk.isPcMirrorMode && !talk.imeOpen}
      <PhotoBgStage heightPct={effectiveStagePct} />
      <!-- Ground Studio CNC Hairline 0.35kg Ruckig+acados Center Splitter Bar -->
      <div
        role="slider"
        tabindex="0"
        aria-label="사진 배경 슬라이드"
        aria-valuemin={0}
        aria-valuemax={76}
        aria-valuenow={Math.round(effectiveStagePct)}
        onpointerdown={onBarDown}
        onpointermove={onBarMove}
        onpointerup={onBarUp}
        onpointercancel={onBarUp}
        class="flex h-[24px] w-full shrink-0 cursor-ns-resize touch-none items-center justify-center border-y border-zinc-200/80 bg-zinc-50/80 select-none"
      >
        <span class="h-[3.5px] w-12 rounded-full bg-zinc-300 transition hover:bg-zinc-500"></span>
      </div>
    {/if}

    <!-- Bottom Conversation Area (100% Visible Initially!) -->
    <div class="flex min-h-0 flex-1 flex-col">
      <!-- Single Minimal Header: Title + One ··· Menu -->
      <header class={`${mobileShowChat ? 'hidden md:flex' : 'flex'} min-h-[48px] shrink-0 items-center justify-between border-b border-zinc-100 px-4`}>
        <div class="flex items-center gap-2">
          <span class={`h-2 w-2 rounded-full ${talk.relayOnline ? 'bg-emerald-500' : 'bg-zinc-300'}`}></span>
          <span class="text-[17px] font-extrabold tracking-tight text-zinc-950">GroundTalk</span>
        </div>
        <button
          type="button"
          onclick={() => { showMenu = !showMenu; }}
          aria-label="설정"
          class="flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl text-[20px] font-bold tracking-widest text-zinc-800 transition hover:bg-zinc-100"
        >···</button>
      </header>

      <!-- Single Settings Popover (···) -->
      {#if showMenu}
        <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
        <div class="fixed inset-0 z-40" onclick={() => { showMenu = false; }}></div>
        <div class="fixed right-3 top-14 z-50 w-[min(312px,90vw)] rounded-2xl border border-zinc-200 bg-white/98 p-4 shadow-2xl backdrop-blur">
          <div class="mb-2 text-[12px] font-bold text-zinc-400">글자 크기</div>
          <div class="mb-4 grid grid-cols-3 gap-1.5">
            {#each [{ id: 'normal', lbl: '보통' }, { id: 'large', lbl: '크게' }, { id: 'xlarge', lbl: '아주 크게' }] as sz}
              <button
                type="button"
                onclick={() => talk.setFontScale(sz.id as 'normal' | 'large' | 'xlarge')}
                class={`min-h-[38px] cursor-pointer rounded-xl border text-[13px] font-bold transition ${talk.fontScale === sz.id ? 'border-zinc-950 bg-zinc-950 text-white' : 'border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50'}`}
              >{sz.lbl}</button>
            {/each}
          </div>

          <div class="mb-2 text-[12px] font-bold text-zinc-400">글꼴</div>
          <div class="space-y-1">
            {#each COGNITIVE_FONTS as f}
              <button
                type="button"
                onclick={() => talk.setFontFamily(f.id)}
                style={`font-family: ${f.family}; letter-spacing: ${f.letterSpacing};`}
                class={`flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-left transition ${talk.fontFamily === f.id ? 'bg-zinc-100 font-bold text-zinc-950' : 'text-zinc-700 hover:bg-zinc-50'}`}
              >
                <span class="text-[14px]">{f.label}</span>
                {#if talk.fontFamily === f.id}
                  <span class="text-[12px] text-zinc-950">✓</span>
                {/if}
              </button>
            {/each}
          </div>

          {#if !talk.isPcMirrorMode}
            <div class="mt-4 border-t border-zinc-100 pt-3.5">
              <div class="mb-1.5 text-[12px] font-bold text-zinc-400">내 이름</div>
              <input
                type="text"
                bind:value={myNameInput}
                oninput={() => talk.setMyAlias(myNameInput)}
                maxlength="20"
                placeholder="이름"
                class="w-full rounded-xl border border-zinc-200 px-3 py-2 text-[14.5px] font-semibold text-zinc-950 outline-none focus:border-zinc-900"
              />
            </div>

            <button
              type="button"
              onclick={() => { showMenu = false; talk.modal = 'pc_mirror'; }}
              class="mt-3 flex min-h-[42px] w-full cursor-pointer items-center justify-between rounded-xl border border-zinc-200 px-3.5 text-[14px] font-bold text-zinc-900 hover:bg-zinc-50"
            >
              <span>{talk.mirrorLinked ? 'PC 연결됨' : 'PC 연결 (QR)'}</span>
              <span class={`h-2 w-2 rounded-full ${talk.mirrorLinked ? 'bg-emerald-500' : 'bg-zinc-300'}`}></span>
            </button>
          {:else}
            <button
              type="button"
              onclick={() => { showMenu = false; talk.disconnectPcMirror(); }}
              class="mt-4 min-h-[42px] w-full cursor-pointer rounded-xl bg-rose-50 text-[14px] font-bold text-rose-700 hover:bg-rose-100"
            >PC 연결 끊기</button>
          {/if}
        </div>
      {/if}

      <div class="flex min-h-0 flex-1">
        <aside class={`${mobileShowChat ? 'hidden md:flex' : 'flex'} w-full shrink-0 flex-col bg-white md:w-[320px] md:border-r md:border-zinc-100`}>
          {#if roomList.length === 0}
            <div class="flex flex-1 flex-col items-center justify-center px-8 text-center">
              <div class="mb-5 flex h-16 w-16 items-center justify-center rounded-full border border-zinc-200">
                <span class="h-3 w-3 animate-pulse rounded-full bg-zinc-900"></span>
              </div>
              <p class="text-[16px] font-semibold text-zinc-800">
                {talk.isPcMirrorMode ? '대화방이 없습니다' : '폰 뒷면을 맞대면 대화방이 생깁니다'}
              </p>
            </div>
          {:else}
            <div class="flex-1 overflow-y-auto px-3 py-2">
              {#each roomList as room (room.id)}
                {@const last = room.messages[room.messages.length - 1]}
                {@const isActive = talk.activeRoom?.id === room.id}
                <button
                  type="button"
                  onclick={() => openRoom(room.id)}
                  class={`mb-1 flex min-h-[68px] w-full cursor-pointer flex-col justify-center rounded-2xl px-4 py-3 text-left transition ${isActive ? 'bg-zinc-100' : 'bg-white hover:bg-zinc-50'}`}
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="gt-ui-text truncate font-bold text-zinc-950">{room.name}</span>
                    <span class="shrink-0 text-[12px] text-zinc-400">{formatTime(room.updatedAt)}</span>
                  </div>
                  <div class="mt-1 flex items-center justify-between gap-2">
                    <span class="truncate text-[14px] text-zinc-500">
                      {last?.text || '새 대화방'}
                    </span>
                    {#if room.unread > 0}
                      <span class="shrink-0 rounded-full bg-zinc-950 px-2 py-0.5 text-[11px] font-bold text-white">{room.unread}</span>
                    {/if}
                  </div>
                </button>
              {/each}
            </div>
          {/if}
        </aside>

        <main class={`${mobileShowChat ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col bg-white`}>
          <ChatPane onBack={() => { mobileShowChat = false; }} />
        </main>
      </div>
    </div>

    {#if talk.toastMsg}
      <div class="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-zinc-950 px-5 py-2.5 text-[13.5px] font-bold text-white shadow-xl">
        {talk.toastMsg}
      </div>
    {/if}
  </div>

  {#if !talk.isPcMirrorMode}
    <PcMirrorModal open={talk.modal === 'pc_mirror'} onClose={() => talk.closeModals()} />
  {/if}
  <PhotoLightbox />
{/if}
