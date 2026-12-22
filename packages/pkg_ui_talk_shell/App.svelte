<script lang="ts">
  // 1. IN: GroundTalk v1.2.0 Shell (Touch-Only Auto-Flip NFC · Multi-Person Rooms · 5 Cognitive Fonts)
  import { onMount } from 'svelte';
  import { COGNITIVE_FONTS, talk } from './talk_store.svelte';
  import LandingView from './LandingView.svelte';
  import ChatPane from '../pkg_ui_talk_chat/ChatPane.svelte';
  import TouchPairModal from '../pkg_ui_talk_nfc/TouchPairModal.svelte';
  import PcMirrorModal from '../pkg_ui_talk_pc_mirror/PcMirrorModal.svelte';

  let mobileShowChat = $state(false);
  let showFontMenu = $state(false);
  let newGroupName = $state('');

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

  let roomList = $derived(talk.isPcMirrorMode ? talk.pcRooms : talk.rooms);
  let apkUrl = 'https://github.com/HoyongNa/GroundTalk/releases/latest/download/GroundTalk-v1.2.0-android.apk';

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

<!-- 3. OUT: Extreme-Readability Swiss-White Interface -->
{#if talk.showLanding}
  <LandingView
    {apkUrl}
    onStartApp={() => { talk.showLanding = false; }}
    onOpenPcMirror={() => { window.location.href = '/?mode=pc'; }}
  />
{:else if talk.isPcMirrorMode && !talk.pcLinked}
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
  <div class="relative flex h-full w-full flex-col overflow-hidden bg-white">
    <header class="gt-safe-top flex min-h-[56px] shrink-0 items-center justify-between border-b border-zinc-200 px-3.5 sm:px-4">
      <div class="flex items-center gap-2">
        <span class={`h-2.5 w-2.5 rounded-full ${talk.relayOnline ? 'bg-emerald-500' : 'bg-amber-400'}`}></span>
        <span class="text-[17px] font-extrabold tracking-tight text-zinc-950">GroundTalk</span>
      </div>
      <div class="flex items-center gap-1.5">
        <button
          type="button"
          onclick={() => { showFontMenu = !showFontMenu; }}
          class={`min-h-[40px] cursor-pointer rounded-xl border px-2.5 text-[13px] font-bold transition ${showFontMenu ? 'border-zinc-950 bg-zinc-950 text-white' : 'border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-50'}`}
        >글꼴 · 크기</button>

        {#if talk.isPcMirrorMode}
          <button
            type="button"
            onclick={() => talk.disconnectPcMirror()}
            class="min-h-[40px] cursor-pointer rounded-xl border border-rose-300 bg-rose-50 px-3 text-[13px] font-bold text-rose-700 hover:bg-rose-100"
          >끊기 · RAM 소거</button>
        {:else}
          <button
            type="button"
            onclick={() => { showFontMenu = false; talk.modal = 'pc_mirror'; }}
            class={`min-h-[40px] cursor-pointer rounded-xl border px-2.5 text-[13px] font-bold transition ${talk.mirrorLinked ? 'border-emerald-400 bg-emerald-50 text-emerald-800' : 'border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-50'}`}
          >{talk.mirrorLinked ? 'PC됨' : 'PC'}</button>
          <button
            type="button"
            onclick={() => { showFontMenu = false; talk.openAutoTouchPair(); }}
            class="min-h-[40px] cursor-pointer rounded-xl bg-zinc-950 px-3 text-[13.5px] font-bold text-white hover:bg-zinc-800"
          >+ NFC 터치</button>
        {/if}
      </div>
    </header>

    <!-- Cognitive Typography & Font Size Popover -->
    {#if showFontMenu}
      <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
      <div class="fixed inset-0 z-40" onclick={() => { showFontMenu = false; }}></div>
      <div class="fixed right-3 top-16 z-50 w-[min(330px,92vw)] rounded-2xl border border-zinc-200 bg-white/98 p-4 shadow-2xl backdrop-blur">
        <div class="mb-2 text-[12.5px] font-bold text-zinc-500">글자 크기</div>
        <div class="mb-4 grid grid-cols-3 gap-1.5">
          {#each [{ id: 'normal', lbl: '보통' }, { id: 'large', lbl: '크게' }, { id: 'xlarge', lbl: '아주 크게' }] as sz}
            <button
              type="button"
              onclick={() => talk.setFontScale(sz.id as 'normal' | 'large' | 'xlarge')}
              class={`min-h-[40px] cursor-pointer rounded-xl border text-[13.5px] font-bold transition ${talk.fontScale === sz.id ? 'border-zinc-950 bg-zinc-950 text-white' : 'border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50'}`}
            >{sz.lbl}</button>
          {/each}
        </div>
        <div class="mb-2 text-[12.5px] font-bold text-zinc-500">인지 가독성 글꼴 (5종)</div>
        <div class="space-y-1.5">
          {#each COGNITIVE_FONTS as f}
            <button
              type="button"
              onclick={() => talk.setFontFamily(f.id)}
              style={`font-family: ${f.family}; letter-spacing: ${f.letterSpacing};`}
              class={`flex w-full cursor-pointer flex-col rounded-xl border px-3 py-2 text-left transition ${talk.fontFamily === f.id ? 'border-zinc-950 bg-zinc-100' : 'border-zinc-200 bg-white hover:bg-zinc-50'}`}
            >
              <span class="text-[14.5px] font-bold text-zinc-950">{f.label}</span>
              <span class="text-[12px] text-zinc-500">{f.desc}</span>
            </button>
          {/each}
        </div>
      </div>
    {/if}

    <div class="flex min-h-0 flex-1">
      <aside class={`${mobileShowChat ? 'hidden md:flex' : 'flex'} w-full shrink-0 flex-col border-r border-zinc-200 bg-white md:w-[320px]`}>
        {#if !talk.isPcMirrorMode}
          <div class="flex items-center justify-between border-b border-zinc-100 px-3.5 py-2.5">
            <span class="text-[13px] font-bold text-zinc-500">내 대화방 ({roomList.length})</span>
            <button
              type="button"
              onclick={() => { talk.modal = 'new_group'; }}
              class="cursor-pointer rounded-lg border border-zinc-300 bg-white px-2.5 py-1 text-[12.5px] font-bold text-zinc-800 hover:bg-zinc-50"
            >+ 가족 · 모임방</button>
          </div>
        {/if}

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
                  <span class={`h-2.5 w-2.5 shrink-0 rounded-full ${room.kind === 'vault_me' ? 'bg-zinc-950' : (room.burned ? 'bg-zinc-300' : (room.kind === 'group_nfc' ? 'bg-sky-500' : 'bg-emerald-500'))}`}></span>
                  <span class="gt-ui-text truncate font-bold text-zinc-950">{room.name}</span>
                  {#if room.kind === 'group_nfc'}
                    <span class="shrink-0 rounded-md bg-sky-50 px-1.5 py-0.5 text-[11px] font-bold text-sky-700">모임</span>
                  {/if}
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

    <!-- New Trusted NFC Multi-Person Room Modal -->
    {#if talk.modal === 'new_group'}
      <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]" onclick={(e) => e.target === e.currentTarget && talk.closeModals()}>
        <div class="w-full max-w-[380px] rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl">
          <div class="mb-3 flex items-center justify-between">
            <h2 class="text-[18px] font-extrabold text-zinc-950">새 가족 · 모임방 만들기</h2>
            <button type="button" onclick={() => talk.closeModals()} class="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-[16px] font-bold text-zinc-600 hover:bg-zinc-100">✕</button>
          </div>
          <p class="mb-4 text-[14px] leading-relaxed text-zinc-600">
            방을 만든 뒤 폰을 맞대어(NFC 터치) 가족이나 지인을 초대할 수 있습니다. 초대받지 않은 사람은 절대 들어올 수 없습니다.
          </p>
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
            class="min-h-[48px] w-full cursor-pointer rounded-xl bg-zinc-950 text-[15px] font-bold text-white disabled:opacity-35"
          >방 만들고 NFC 초대 시작</button>
        </div>
      </div>
    {/if}
  {/if}
{/if}
