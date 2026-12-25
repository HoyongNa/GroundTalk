<script lang="ts">
  // 1. IN: GroundTalk v3.0.0 — Flagship Commercial Swiss-White CNC Shell
  import { onMount } from 'svelte';
  import { COGNITIVE_FONTS, talk } from './talk_store.svelte';
  import TalkIcons from './TalkIcons.svelte';
  import LandingView from './LandingView.svelte';
  import ChatPane from '../pkg_ui_talk_chat/ChatPane.svelte';
  import PcMirrorModal from '../pkg_ui_talk_pc_mirror/PcMirrorModal.svelte';
  import PhotoLightbox from '../pkg_ui_talk_stage/PhotoLightbox.svelte';
  import { buildQrSvg } from '../pkg_ui_talk_pc_mirror/build_qr_svg';

  let mobileShowChat = $state(false);
  let showMenu = $state(false);
  let backupModal = $state<'none' | 'export' | 'import'>('none');
  let backupPass = $state('');
  let backupFile = $state<File | null>(null);
  let backupBusy = $state(false);
  let backupRestoreInputEl = $state<HTMLInputElement | null>(null);
  let confirmDeleteRoomId = $state<string | null>(null);
  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let pressStartX = 0;
  let pressStartY = 0;
  let suppressNextClick = false;
  let firstNameDraft = $state(talk.myAlias === '나' ? '' : talk.myAlias);
  let myNameInput = $state(talk.myAlias || '');
  let lastSeenOpenSeq = 0;
  let lastRootBackAt = 0;

  function handleHierarchicalBack(): 'handled' | 'exit' {
    // 1. Photo Lightbox -> close photo viewer first
    if (talk.lightboxPhoto) {
      talk.closePhotoLightbox();
      return 'handled';
    }
    // 2. PC QR Camera Modal -> close scanner
    if (talk.modal !== 'none') {
      talk.closeModals();
      return 'handled';
    }
    // 2.5 Backup/Restore modal -> close
    if (backupModal !== 'none') {
      backupModal = 'none';
      backupPass = '';
      backupFile = null;
      return 'handled';
    }
    // 3. Settings ··· sheet -> close sheet
    if (showMenu) {
      showMenu = false;
      return 'handled';
    }
    // 4. Chat sub-overlays (room menu, inline rename, emoticon tray, NFC invite banner)
    if (mobileShowChat && talk.chatBackHandler && talk.chatBackHandler()) {
      return 'handled';
    }
    // 5. Home delete confirmation pill -> cancel
    if (confirmDeleteRoomId) {
      confirmDeleteRoomId = null;
      return 'handled';
    }
    // 6. Inside a chat room on mobile -> return smoothly to room list
    if (mobileShowChat) {
      talk.cancelRoomInvite();
      mobileShowChat = false;
      return 'handled';
    }
    // 7. Landing page -> enter app
    if (talk.showLanding) {
      talk.showLanding = false;
      return 'handled';
    }
    // 8. At Home Root -> 2-second double-back exit guard (never accidental exit!)
    const now = Date.now();
    if (now - lastRootBackAt < 2000) {
      lastRootBackAt = 0;
      return 'exit';
    }
    lastRootBackAt = now;
    talk.showToast('한 번 더 누르면 종료됩니다', 2000);
    return 'handled';
  }

  onMount(() => {
    talk.boot();
    (window as unknown as { __gtHandleBack?: () => 'handled' | 'exit' }).__gtHandleBack = handleHierarchicalBack;

    // Web/PWA browser Back button guard (keeps SPA inside app smoothly!)
    if (!talk.isNativeApk) {
      try { window.history.pushState({ gtRoot: 1 }, ''); } catch {}
      const onPop = () => {
        const res = handleHierarchicalBack();
        if (res === 'handled') {
          try { window.history.pushState({ gtRoot: 1 }, ''); } catch {}
        }
      };
      window.addEventListener('popstate', onPop);
      const vv = window.visualViewport;
      const syncVh = () => {
        if (!vv) return;
        const h = Math.round(vv.height);
        if (h >= 240) document.documentElement.style.setProperty('--gt-vh', `${h}px`);
      };
      if (vv) {
        syncVh();
        vv.addEventListener('resize', syncVh);
      }
      return () => {
        window.removeEventListener('popstate', onPop);
        vv?.removeEventListener('resize', syncVh);
      };
    } else {
      document.documentElement.style.setProperty('--gt-vh', '100%');
    }
  });

  $effect(() => {
    if (talk.roomOpenedSeq > lastSeenOpenSeq) {
      lastSeenOpenSeq = talk.roomOpenedSeq;
      mobileShowChat = true;
    }
  });

  $effect(() => {
    talk.isChatViewOpen = mobileShowChat || (typeof window !== 'undefined' && window.innerWidth >= 768 && Boolean(talk.activeRoomId));
    const allow = !mobileShowChat && !talk.needsNameSetup && !talk.showLanding && talk.modal === 'none' && !showMenu;
    talk.setAmbientNfcAllowed(allow);
  });

  let roomList = $derived(talk.sortRoomList(talk.isPcMirrorMode ? talk.pcRooms : talk.rooms));
  let pcQrSvg = $derived(
    talk.pcCode ? buildQrSvg(`https://hoyongna.github.io/talk/?pc=${talk.pcCode}`, 228) : ''
  );
  let apkUrl = 'https://github.com/HoyongNa/GroundTalk/releases/latest/download/GroundTalk-v3.9.0-android.apk';

  function openRoom(id: string) {
    if (suppressNextClick) { suppressNextClick = false; return; }
    if (confirmDeleteRoomId) { confirmDeleteRoomId = null; return; }
    talk.requestEnterRoom(id, () => {
      mobileShowChat = true;
    });
  }

  function startRowPress(id: string, e: PointerEvent) {
    if (talk.isPcMirrorMode) return;
    cancelRowPress();
    suppressNextClick = false;
    pressStartX = e.clientX;
    pressStartY = e.clientY;
    longPressTimer = setTimeout(() => {
      longPressTimer = null;
      suppressNextClick = true;
      confirmDeleteRoomId = id;
      try { navigator.vibrate?.(18); } catch {}
    }, 460);
  }

  function moveRowPress(e: PointerEvent) {
    if (!longPressTimer) return;
    if (Math.hypot(e.clientX - pressStartX, e.clientY - pressStartY) > 10) {
      cancelRowPress();
    }
  }

  function cancelRowPress() {
    if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
  }

  function confirmDeleteRoom(id: string) {
    confirmDeleteRoomId = null;
    talk.leaveRoom(id);
    talk.showToast('대화방이 삭제되었습니다');
  }

  function formatTime(ts: number): string {
    const d = new Date(ts);
    const h = d.getHours();
    const ampm = h < 12 ? '오전' : '오후';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${ampm} ${h12}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function avatarChar(name: string): string {
    const clean = (name || '').trim();
    return clean ? Array.from(clean)[0] : 'G';
  }

  function submitFirstName() {
    const n = firstNameDraft.trim();
    if (!n) return;
    myNameInput = n;
    talk.completeNameSetup(n);
  }
</script>

<!-- 3. OUT: Commercial Swiss-White Precision Interface -->
{#if talk.showLanding}
  <LandingView
    {apkUrl}
    onStartApp={() => { talk.showLanding = false; }}
    onOpenPcMirror={() => { window.location.href = '/?mode=pc'; }}
  />
{:else if !talk.isPcMirrorMode && talk.needsNameSetup}
  <!-- First-Launch Luxury Minimal Name Setup -->
  <div class="flex min-h-dvh flex-col items-center justify-center bg-white px-6">
    <div class="w-full max-w-[332px] text-center">
      <div class="mb-5 flex justify-center">
        <TalkIcons name="brand" size={44} />
      </div>
      <h1 class="text-[21px] font-extrabold tracking-tight text-[#111113]">GroundTalk</h1>
      <p class="mt-1.5 text-[14px] text-zinc-500">상대방에게 표시될 이름을 입력하세요</p>
      <input
        type="text"
        bind:value={firstNameDraft}
        maxlength="20"
        placeholder="이름을 입력하세요"
        onkeydown={(e) => e.key === 'Enter' && submitFirstName()}
        class="gt-composer-field mt-7 w-full px-4 py-3.5 text-center text-[17px] font-bold text-[#111113] outline-none"
      />
      <button
        type="button"
        disabled={!firstNameDraft.trim()}
        onclick={submitFirstName}
        class="mt-3 min-h-[50px] w-full cursor-pointer rounded-2xl bg-[#111113] text-[15.5px] font-bold text-white shadow-[0_4px_14px_rgba(17,17,19,0.18)] transition hover:bg-zinc-800 active:scale-[0.985] disabled:opacity-25"
      >시작하기</button>
    </div>
  </div>
{:else if talk.isPcMirrorMode && !talk.pcLinked}
  <!-- Commercial Single-QR PC Entry -->
  <div class="flex min-h-dvh flex-col items-center justify-center bg-[var(--gt-surface)] px-5">
    <div class="w-full max-w-[356px] rounded-3xl bg-white p-8 text-center shadow-[0_16px_48px_rgba(17,17,19,0.08)]" style="border: var(--gt-px) solid var(--gt-line-strong);">
      <div class="mb-6 flex items-center justify-center gap-2.5">
        <TalkIcons name="brand" size={26} />
        <span class="text-[18px] font-extrabold tracking-tight text-[#111113]">GroundTalk</span>
      </div>
      {#if talk.pcCode}
        <div class="mx-auto inline-flex items-center justify-center rounded-2xl bg-white p-3" style="border: var(--gt-px) solid var(--gt-line-strong);">
          {@html pcQrSvg}
        </div>
        <p class="mt-5 text-[14.5px] font-semibold text-[#111113]">카메라로 찍어 연결</p>
        <p class="mt-1 text-[12.5px] text-zinc-400">PC 저장 0B · 창을 닫으면 즉시 소거</p>
        <div class="mt-4 font-mono text-[13px] font-semibold tracking-[0.24em] text-zinc-400">
          {talk.pcCode.slice(0, 3)} {talk.pcCode.slice(3)}
        </div>
      {:else}
        <p class="my-6 text-[14.5px] text-zinc-600">{talk.pcWipedNotice || '연결이 종료되었습니다.'}</p>
        <button
          type="button"
          onclick={() => talk.startPcMirrorHost()}
          class="w-full cursor-pointer rounded-2xl bg-[#111113] py-3.5 text-[15px] font-bold text-white"
        >QR 다시 열기</button>
      {/if}
    </div>
  </div>
{:else}
  <div class="relative flex h-full w-full flex-col overflow-hidden bg-white">
    <!-- Auto-Update Ready Pill (Airy Light 1-Tap Apply!) -->
    {#if talk.apkUpdateVersion || talk.otaReadyVersion}
      <div class="gt-hairline-b flex shrink-0 items-center justify-between bg-blue-50/90 px-4 py-2 text-[12.5px] font-semibold text-blue-950">
        <span class="flex items-center gap-2">
          <TalkIcons name="update" size={14} class="text-blue-600" />
          <span>새 버전({talk.apkUpdateVersion || talk.otaReadyVersion}) 업데이트가 준비되었습니다</span>
        </span>
        <button
          type="button"
          onclick={() => talk.applyAutoUpdate()}
          class="cursor-pointer rounded-full bg-blue-600 px-3 py-1 text-[12px] font-semibold text-white hover:bg-blue-500"
        >지금 적용</button>
      </div>
    {/if}

    <!-- Single Minimal Airy Brand Header + One ··· Button -->
    <input
      bind:this={backupRestoreInputEl}
      type="file"
      accept=".gtbak,application/octet-stream,*/*"
      class="hidden"
      onchange={(e) => {
        const inp = e.currentTarget as HTMLInputElement;
        const f = inp.files?.[0];
        inp.value = '';
        if (!f) return;
        backupFile = f;
        backupPass = '';
        backupModal = 'import';
      }}
    />

    {#if backupModal !== 'none'}
      <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4 backdrop-blur-[1px]" onclick={(e) => e.target === e.currentTarget && (backupModal = 'none')}>
        <div class="gt-sheet w-full max-w-[304px] p-4">
          <div class="mb-2 flex items-center justify-between">
            <span class="text-[14px] font-bold text-slate-900">{backupModal === 'export' ? '암호화 전체 백업 (.gtbak)' : '암호화 백업 복원'}</span>
            <button
              type="button"
              onclick={() => { backupModal = 'none'; backupPass = ''; backupFile = null; }}
              aria-label="닫기"
              class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-slate-400 hover:bg-slate-100"
            >
              <TalkIcons name="close" size={14} />
            </button>
          </div>
          <p class="mb-3 text-[12px] leading-relaxed text-slate-500">
            {backupModal === 'export'
              ? '모든 대화방과 키를 AES-256-GCM으로 이중 암호화해 파일로 보관합니다. 암호를 잊으면 복구할 수 없습니다.'
              : `선택한 파일: ${backupFile?.name || ''}`}
          </p>
          <input
            type="password"
            bind:value={backupPass}
            placeholder="백업 암호 (4자 이상)"
            class="mb-3 w-full rounded-xl bg-[var(--gt-surface)] px-3 py-2.5 text-[14px] font-semibold text-slate-900 outline-none focus:bg-white"
            style="border: var(--gt-px) solid var(--gt-line-strong);"
          />
          {#if backupModal === 'export'}
            <div class="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={backupBusy || backupPass.trim().length < 4}
                onclick={async () => {
                  backupBusy = true;
                  const ok = await talk.exportEncryptedBackup(backupPass, undefined, false);
                  backupBusy = false;
                  if (ok) { backupModal = 'none'; backupPass = ''; }
                }}
                class="h-10 cursor-pointer rounded-xl bg-blue-600 text-[13px] font-bold text-white disabled:opacity-40"
              >파일 저장</button>
              <button
                type="button"
                disabled={backupBusy || backupPass.trim().length < 4}
                onclick={async () => {
                  backupBusy = true;
                  const ok = await talk.exportEncryptedBackup(backupPass, undefined, true);
                  backupBusy = false;
                  if (ok) { backupModal = 'none'; backupPass = ''; }
                }}
                class="h-10 cursor-pointer rounded-xl bg-[var(--gt-surface)] text-[13px] font-bold text-slate-800 disabled:opacity-40"
                style="border: var(--gt-px) solid var(--gt-line-strong);"
              >공유하기</button>
            </div>
          {:else}
            <button
              type="button"
              disabled={backupBusy || !backupFile || backupPass.trim().length < 4}
              onclick={async () => {
                if (!backupFile) return;
                backupBusy = true;
                const r = await talk.importEncryptedBackup(backupFile, backupPass);
                backupBusy = false;
                if (r.ok) { backupModal = 'none'; backupPass = ''; backupFile = null; }
              }}
              class="h-10 w-full cursor-pointer rounded-xl bg-blue-600 text-[13px] font-bold text-white disabled:opacity-40"
            >{backupBusy ? '복호화 중...' : '복원하기'}</button>
          {/if}
        </div>
      </div>
    {/if}

    <header class={`${mobileShowChat ? 'hidden md:flex' : 'flex'} gt-hairline-b h-[48px] shrink-0 items-center justify-between px-4`}>
      <div class="flex items-center gap-2.5">
        <TalkIcons name="brand" size={23} />
        <span class="text-[16.5px] font-bold tracking-tight text-slate-800">GroundTalk</span>
      </div>
      <button
        type="button"
        onclick={() => { showMenu = !showMenu; }}
        aria-label="설정"
        class="gt-icon-btn"
      >
        <TalkIcons name="dots" size={19} />
      </button>
    </header>

    <!-- Commercial Precision Settings Sheet (···) -->
    {#if showMenu}
      <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
      <div class="fixed inset-0 z-40" onclick={() => { showMenu = false; }}></div>
      <div class="gt-sheet fixed right-3 top-14 z-50 w-[min(316px,90vw)] p-4">
        <div class="mb-2 text-[11.5px] font-bold tracking-wide text-zinc-400">대화방 순서</div>
        <div class="gt-seg-track mb-4">
          <button
            type="button"
            onclick={() => talk.setRoomSortMode('importance')}
            class={`gt-seg-btn ${talk.roomSortMode === 'importance' ? 'active' : ''}`}
          >중요도 순</button>
          <button
            type="button"
            onclick={() => talk.setRoomSortMode('recent')}
            class={`gt-seg-btn ${talk.roomSortMode === 'recent' ? 'active' : ''}`}
          >최신순</button>
        </div>

        <div class="mb-2 text-[11.5px] font-bold tracking-wide text-zinc-400">글자 크기</div>
        <div class="gt-seg-track mb-4">
          {#each [{ id: 'normal', lbl: '보통' }, { id: 'large', lbl: '크게' }, { id: 'xlarge', lbl: '아주 크게' }] as sz}
            <button
              type="button"
              onclick={() => talk.setFontScale(sz.id as 'normal' | 'large' | 'xlarge')}
              class={`gt-seg-btn ${talk.fontScale === sz.id ? 'active' : ''}`}
            >{sz.lbl}</button>
          {/each}
        </div>

        <div class="mb-2 text-[11.5px] font-bold tracking-wide text-zinc-400">글꼴</div>
        <div class="space-y-0.5">
          {#each COGNITIVE_FONTS as f}
            <button
              type="button"
              onclick={() => talk.setFontFamily(f.id)}
              style={`font-family: ${f.family}; letter-spacing: ${f.letterSpacing};`}
              class={`flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-left transition ${talk.fontFamily === f.id ? 'bg-[var(--gt-surface)] font-bold text-[#111113]' : 'text-zinc-600 hover:bg-[var(--gt-surface)]/60'}`}
            >
              <span class="text-[14px]">{f.label}</span>
              {#if talk.fontFamily === f.id}
                <TalkIcons name="check" size={15} class="text-[#111113]" />
              {/if}
            </button>
          {/each}
        </div>

        {#if !talk.isPcMirrorMode}
          <div class="gt-hairline-t mt-3.5 pt-3.5">
            <div class="mb-1.5 text-[11.5px] font-bold tracking-wide text-zinc-400">내 이름</div>
            <input
              type="text"
              bind:value={myNameInput}
              oninput={() => talk.setMyAlias(myNameInput)}
              maxlength="20"
              placeholder="이름"
              class="w-full rounded-xl bg-[var(--gt-surface)] px-3 py-2 text-[14px] font-semibold text-[#111113] outline-none focus:bg-white"
              style="border: var(--gt-px) solid var(--gt-line-strong);"
            />
          </div>

          {#if talk.isNativeApk}
            <button
              type="button"
              onclick={() => { showMenu = false; talk.startNfcApkBeam(); }}
              class="mt-3 flex h-11 w-full cursor-pointer items-center justify-between rounded-xl bg-sky-50 px-3.5 text-[13.5px] font-bold text-sky-900 transition hover:bg-sky-100"
              style="border: var(--gt-px) solid rgba(2,132,199,0.22);"
            >
              <span class="flex items-center gap-2">
                <TalkIcons name="nfc" size={16} class="text-sky-600" />
                <span>NFC로 앱 보내기</span>
              </span>
              <span class="rounded-full bg-white px-2 py-0.5 text-[10.5px] font-bold text-sky-700">맞대서 설치</span>
            </button>
          {/if}

          <button
            type="button"
            onclick={() => { showMenu = false; talk.modal = 'pc_mirror'; }}
            class="mt-2 flex h-11 w-full cursor-pointer items-center justify-between rounded-xl bg-[var(--gt-surface)] px-3.5 text-[13.5px] font-bold text-[#111113] transition hover:bg-[var(--gt-surface-2)]"
            style="border: var(--gt-px) solid var(--gt-line-strong);"
          >
            <span class="flex items-center gap-2">
              <TalkIcons name="qr" size={16} />
              <span>{talk.mirrorLinked ? 'PC 연결됨' : 'PC 연결'}</span>
            </span>
            <span class={`h-2 w-2 rounded-full ${talk.mirrorLinked ? 'bg-emerald-500' : 'bg-zinc-300'}`}></span>
          </button>

          <div class="mt-2 grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onclick={() => { showMenu = false; backupPass = ''; backupModal = 'export'; }}
              class="flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[var(--gt-surface)] text-[12.5px] font-bold text-[#111113] transition hover:bg-[var(--gt-surface-2)]"
              style="border: var(--gt-px) solid var(--gt-line-strong);"
            >
              <TalkIcons name="download" size={14} />
              <span>전체 백업</span>
            </button>
            <button
              type="button"
              onclick={() => { showMenu = false; talk.markExternalPicker(); backupRestoreInputEl?.click(); }}
              class="flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[var(--gt-surface)] text-[12.5px] font-bold text-[#111113] transition hover:bg-[var(--gt-surface-2)]"
              style="border: var(--gt-px) solid var(--gt-line-strong);"
            >
              <TalkIcons name="attach" size={14} />
              <span>백업 복원</span>
            </button>
          </div>

          {#if talk.mirrorLinked}
            <button
              type="button"
              onclick={() => { showMenu = false; talk.lockPcRemote(); }}
              class="mt-2 flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#111113] text-[13px] font-bold text-white transition hover:bg-zinc-800"
            >
              <TalkIcons name="lock" size={14} />
              <span>PC 화면 즉시 잠금</span>
            </button>
          {/if}

          {#if talk.isNativeApk}
            <div class="gt-hairline-t mt-3.5 space-y-2 pt-3.5">
              <div class="text-[11.5px] font-bold tracking-wide text-slate-400">보안 · 연결</div>
              <button
                type="button"
                onclick={() => talk.setPrivacyScreen(!talk.privacyScreen)}
                class="flex w-full cursor-pointer items-center justify-between rounded-xl bg-[var(--gt-surface)] px-3 py-2.5 text-left"
                style="border: var(--gt-px) solid var(--gt-line);"
              >
                <span class="flex items-center gap-2 text-[13px] font-semibold text-slate-700">
                  <TalkIcons name="shield" size={15} />
                  <span>화면 보호 (캡처 차단)</span>
                </span>
                <span class={`inline-flex h-5 w-9 items-center rounded-full p-0.5 transition ${talk.privacyScreen ? 'bg-blue-600 justify-end' : 'bg-slate-300 justify-start'}`}>
                  <span class="h-4 w-4 rounded-full bg-white shadow-sm"></span>
                </span>
              </button>

              <button
                type="button"
                onclick={() => {
                  if (!talk.bleStatus.supported && !talk.bleStatus.permitted) {
                    talk.showToast('상단 업데이트(v3.5.0)를 적용하면 블루투스 직통을 사용할 수 있습니다', 3600);
                    talk.checkPersistentUpdateStatus().catch(() => {});
                  } else if (!talk.bleStatus.permitted) {
                    talk.requestBlePermission();
                  }
                }}
                class="flex w-full cursor-pointer items-center justify-between rounded-xl bg-[var(--gt-surface)] px-3 py-2.5 text-left"
                style="border: var(--gt-px) solid var(--gt-line);"
              >
                <span class="flex items-center gap-2 text-[13px] font-semibold text-slate-700">
                  <TalkIcons name="bluetooth" size={15} class={talk.bleStatus.active ? 'text-blue-600' : ''} />
                  <span>블루투스 직통</span>
                </span>
                <span class={`text-[11.5px] font-bold ${talk.bleStatus.active ? 'text-blue-600' : 'text-slate-400'}`}>
                  {!talk.bleStatus.supported ? '업데이트 필요' : !talk.bleStatus.permitted ? '권한 허용' : talk.bleStatus.active ? '자동 활성' : '블루투스 꺼짐'}
                </span>
              </button>

              <div
                class="flex w-full items-center justify-between rounded-xl bg-[var(--gt-surface)] px-3 py-2.5 text-left"
                style="border: var(--gt-px) solid var(--gt-line);"
              >
                <span class="flex items-center gap-2 text-[13px] font-semibold text-slate-700">
                  <TalkIcons name="wifi" size={15} class={talk.lanStatus.active ? 'text-blue-600' : ''} />
                  <span>Wi-Fi LAN 직통</span>
                </span>
                <span class={`text-[11.5px] font-bold ${talk.lanStatus.active ? 'text-blue-600' : 'text-slate-400'}`}>
                  {talk.lanStatus.active ? '자동 활성' : 'Wi-Fi 대기'}
                </span>
              </div>

              <div class="pt-1 text-right font-mono text-[10.5px] text-slate-400">
                GroundTalk v{talk.appVersion}
              </div>
            </div>
          {/if}
        {:else}
          <div class="gt-hairline-t mt-3.5 pt-3.5">
            <div class="mb-2 text-[11.5px] font-bold tracking-wide text-zinc-400">자리 비움 자동 잠금</div>
            <div class="gt-seg-track">
              {#each [{ s: 60, lbl: '60초' }, { s: 180, lbl: '3분' }, { s: 0, lbl: '끄기' }] as opt}
                <button
                  type="button"
                  onclick={() => talk.setPcAutoLockSec(opt.s)}
                  class={`gt-seg-btn ${talk.pcAutoLockSec === opt.s ? 'active' : ''}`}
                >{opt.lbl}</button>
              {/each}
            </div>
          </div>
          <button
            type="button"
            onclick={() => { showMenu = false; talk.disconnectPcMirror(); }}
            class="mt-3.5 h-11 w-full cursor-pointer rounded-xl bg-rose-50 text-[13.5px] font-bold text-rose-700 hover:bg-rose-100"
          >PC 연결 끊기</button>
        {/if}
      </div>
    {/if}

    {#if talk.nfcBeamActive && !talk.isPcMirrorMode}
      <div class="gt-hairline-b flex shrink-0 items-center justify-between gap-2 bg-sky-50 px-4 py-2 text-[12.5px] font-semibold text-sky-950">
        <span class="flex min-w-0 items-center gap-2">
          <span class="h-2 w-2 shrink-0 animate-pulse rounded-full bg-sky-500"></span>
          <span class="truncate">
            폰 뒷면을 맞대세요 · {talk.nfcBeamMode === 'lan' ? 'Wi-Fi 직통 설치' : '자동 설치'} (설치됨→채팅)
          </span>
        </span>
        <button
          type="button"
          onclick={() => talk.stopNfcApkBeam()}
          class="shrink-0 cursor-pointer rounded-lg bg-white px-2.5 py-1 text-[11.5px] font-bold text-sky-800 hover:bg-sky-100"
          style="border: var(--gt-px) solid rgba(2,132,199,0.22);"
        >완료</button>
      </div>
    {/if}

    <div class="flex min-h-0 flex-1">
      <aside class={`${mobileShowChat ? 'hidden md:flex' : 'flex'} md:gt-hairline-r w-full shrink-0 flex-col bg-white md:w-[320px]`}>
        {#if roomList.length === 0}
          <div class="flex flex-1 flex-col items-center justify-center px-8 text-center">
            <div class="relative mb-6 flex h-20 w-20 items-center justify-center rounded-3xl bg-[var(--gt-surface)] text-[#111113]" style="border: var(--gt-px) solid var(--gt-line-strong);">
              <TalkIcons name="nfc" size={30} />
              <span class="absolute -right-1 -top-1 flex h-3.5 w-3.5">
                <span class="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60"></span>
                <span class="relative inline-flex h-3.5 w-3.5 rounded-full bg-emerald-500"></span>
              </span>
            </div>
            <p class="text-[16px] font-bold tracking-tight text-[#111113]">
              {talk.isPcMirrorMode ? '대화방이 없습니다' : '폰 뒷면을 맞대면 대화방이 생깁니다'}
            </p>
            <p class="mt-1.5 text-[13px] text-zinc-400">
              종단간 암호화 · 서버 저장 0B
            </p>
          </div>
        {:else}
          <div class="flex-1 overflow-y-auto px-2.5 py-2">
            {#each roomList as room (room.id)}
              {@const last = room.messages[room.messages.length - 1]}
              {@const isActive = talk.activeRoom?.id === room.id}
              {@const isConfirming = confirmDeleteRoomId === room.id}
              {@const isSelfRoom = Boolean(room.isSelf)}
              {@const directMode = talk.isPcMirrorMode || isSelfRoom ? 'none' : talk.getRoomDirectMode(room.id)}
              {@const isBleLive = directMode !== 'none'}
              {@const isLockedRoom = !talk.isPcMirrorMode && Boolean('biometricLock' in room && room.biometricLock)}
              <div
                class={`mb-1 flex min-h-[64px] w-full items-center gap-2 rounded-2xl px-3 py-2 transition-all duration-300 ${isConfirming ? 'bg-rose-50/80' : isBleLive ? 'gt-ble-room-card' : isActive ? 'bg-slate-100/80' : 'bg-white hover:bg-slate-50/80'}`}
              >
                <button
                  type="button"
                  onclick={() => openRoom(room.id)}
                  onpointerdown={(e) => { if (!isSelfRoom) startRowPress(room.id, e); }}
                  onpointermove={moveRowPress}
                  onpointerup={cancelRowPress}
                  onpointerleave={cancelRowPress}
                  onpointercancel={cancelRowPress}
                  oncontextmenu={(e) => {
                    if (talk.isPcMirrorMode || isSelfRoom) return;
                    e.preventDefault();
                    cancelRowPress();
                    confirmDeleteRoomId = room.id;
                  }}
                  class="flex min-w-0 flex-1 cursor-pointer select-none items-center gap-3 text-left"
                  style="-webkit-touch-callout: none;"
                >
                  <div
                    class={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-[14.5px] font-bold transition-all duration-300 ${isBleLive ? 'gt-ble-avatar' : isSelfRoom ? 'bg-sky-50 text-sky-600' : isActive ? 'bg-blue-100/90 text-blue-800' : 'bg-slate-100/90 text-slate-700'}`}
                    style={isSelfRoom ? 'border: var(--gt-px) solid rgba(14,165,233,0.18);' : ''}
                  >
                    {#if isSelfRoom}
                      <TalkIcons name="note" size={18} />
                    {:else}
                      {avatarChar(room.name)}
                    {/if}
                    {#if isBleLive}
                      <span class="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-white shadow-sm">
                        <span class="h-2.5 w-2.5 animate-pulse rounded-full bg-sky-400"></span>
                      </span>
                    {/if}
                  </div>
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center justify-between gap-2">
                      <span class={`gt-ui-text flex min-w-0 items-center gap-1.5 truncate font-semibold ${isBleLive ? 'text-blue-950' : 'text-slate-800'}`}>
                        <span class="truncate">{room.name}</span>
                        {#if isSelfRoom}
                          <span class="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">나</span>
                        {/if}
                        {#if !talk.isPcMirrorMode && (talk.getRoomLivePeers(room.id).length > 0 || (talk.liveRoomId === room.id && (talk.liveCamSending || talk.liveAudioSending || talk.liveGpsSending)))}
                          <span class="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-600">
                            <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-500"></span>
                            <span>LIVE</span>
                          </span>
                        {/if}
                        {#if isLockedRoom}
                          <TalkIcons name="lock" size={12} class="shrink-0 text-slate-400" />
                        {/if}
                        {#if directMode === 'lan' || directMode === 'both'}
                          <TalkIcons name="wifi" size={13} class="shrink-0 text-blue-600" />
                        {/if}
                        {#if directMode === 'ble' || directMode === 'both'}
                          <TalkIcons name="bluetooth" size={13} class="shrink-0 text-blue-600" />
                        {/if}
                      </span>
                      {#if !isConfirming}
                        <span class={`shrink-0 text-[11px] font-medium ${isBleLive ? 'text-blue-600/80' : 'text-slate-400'}`}>{formatTime(room.updatedAt)}</span>
                      {/if}
                    </div>
                    <div class="mt-0.5 flex items-center justify-between gap-2">
                      <span class={`truncate text-[13px] ${isBleLive ? 'text-blue-800/80' : 'text-slate-400'}`}>
                        {isLockedRoom ? '지문 인증으로 열람' : (last?.text || (isSelfRoom ? '메모 · PC 파일 전송' : '새 대화방'))}
                      </span>
                      {#if room.unread > 0 && !isConfirming}
                        <span class={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold text-white ${isBleLive ? 'bg-blue-600' : 'bg-sky-500'}`}>{room.unread}</span>
                      {:else if !isConfirming && !isSelfRoom && last?.sender === 'me'}
                        {#if last.readBy && last.readBy.length > 0}
                          <span class="shrink-0 text-[10.5px] font-bold text-blue-600">✓✓ 읽음</span>
                        {:else if last.deliveredBy && last.deliveredBy.length > 0}
                          <span class="shrink-0 text-[10.5px] font-semibold text-sky-600">✓ 수신</span>
                        {:else if last.sendState === 'sending'}
                          <span class="shrink-0 text-[10.5px] font-medium text-slate-400">전송중…</span>
                        {:else if last.sendState === 'failed'}
                          <span class="shrink-0 text-[10.5px] font-bold text-rose-600">전송실패</span>
                        {:else if last.sendState === 'local_ok'}
                          <span class="shrink-0 text-[10.5px] font-semibold text-teal-600">근거리전송</span>
                        {:else}
                          <span class="shrink-0 text-[10.5px] font-medium text-slate-400">전송됨</span>
                        {/if}
                      {/if}
                    </div>
                  </div>
                </button>

                {#if !talk.isPcMirrorMode && isConfirming}
                  <div class="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onclick={() => confirmDeleteRoom(room.id)}
                      class="h-8 cursor-pointer rounded-xl bg-rose-600 px-3 text-[12px] font-bold text-white transition hover:bg-rose-700 active:scale-95"
                    >삭제</button>
                    <button
                      type="button"
                      onclick={() => { confirmDeleteRoomId = null; }}
                      class="h-8 cursor-pointer rounded-xl bg-white px-2.5 text-[12px] font-semibold text-zinc-600 hover:bg-zinc-100"
                      style="border: var(--gt-px) solid var(--gt-line-strong);"
                    >취소</button>
                  </div>
                {/if}
              </div>
            {/each}
          </div>
        {/if}
      </aside>

      <main class={`${mobileShowChat ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col bg-white`}>
        <ChatPane onBack={() => { mobileShowChat = false; }} />
      </main>
    </div>

    {#if talk.toastMsg}
      <div class="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-[#111113] px-5 py-2.5 text-[13px] font-semibold text-white shadow-[0_8px_24px_rgba(17,17,19,0.28)]">
        {talk.toastMsg}
      </div>
    {/if}
  </div>

  {#if !talk.isPcMirrorMode}
    <PcMirrorModal open={talk.modal === 'pc_mirror'} onClose={() => talk.closeModals()} />
  {/if}
  {#if !talk.isPcMirrorMode && talk.pendingPcLinkCode}
    <div class="fixed inset-0 z-[92] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
      <div class="w-full max-w-[340px] rounded-2xl bg-white p-5 shadow-2xl" style="border: var(--gt-px) solid var(--gt-line-strong);">
        <div class="mb-2 flex items-center gap-2 text-[#111113]">
          <TalkIcons name="lock" size={18} />
          <h3 class="text-[16px] font-extrabold tracking-tight">PC 연결 확인</h3>
        </div>
        <p class="text-[13px] leading-relaxed text-zinc-600">
          외부 링크에서 PC 미러 연결을 요청했습니다.<br />
          코드 <span class="font-mono font-bold text-[#111113]">{talk.pendingPcLinkCode}</span>가 내 PC 화면의 코드와 일치할 때만 연결해 주세요.
        </p>
        <p class="mt-2 text-[11.5px] text-zinc-400">지문 잠금 방은 보안상 PC에 전송되지 않습니다.</p>
        <div class="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            onclick={() => talk.cancelPendingPcLink()}
            class="h-10 cursor-pointer rounded-xl bg-[var(--gt-surface)] text-[13.5px] font-semibold text-zinc-700 hover:bg-zinc-200"
            style="border: var(--gt-px) solid var(--gt-line-strong);"
          >취소</button>
          <button
            type="button"
            onclick={() => talk.confirmPendingPcLink()}
            class="h-10 cursor-pointer rounded-xl bg-[#111113] text-[13.5px] font-bold text-white hover:bg-zinc-800"
          >연결하기</button>
        </div>
      </div>
    </div>
  {/if}
  <PhotoLightbox />

  <!-- PC Away Auto-Lock Privacy Curtain (Instant Shield on Window Switch / 60s Idle / Phone Remote Lock) -->
  {#if talk.isPcMirrorMode && talk.pcLinked && talk.pcAwayLocked}
    <div class="fixed inset-0 z-[90] flex flex-col items-center justify-center bg-white px-6 text-center">
      <div class="mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-[var(--gt-surface)] text-[#111113]" style="border: var(--gt-px) solid var(--gt-line-strong);">
        <TalkIcons name="lock" size={26} />
      </div>
      <h2 class="text-[19px] font-extrabold tracking-tight text-[#111113]">자리 비움 잠금</h2>
      <p class="mt-1.5 text-[13.5px] text-zinc-500">화면 보호를 위해 대화가 가려졌습니다</p>
      <div class="mt-6 flex items-center gap-2.5">
        <button
          type="button"
          onclick={() => talk.unlockPcAway()}
          class="h-11 cursor-pointer rounded-2xl bg-[#111113] px-6 text-[14px] font-bold text-white transition hover:bg-zinc-800"
        >계속 보기</button>
        <button
          type="button"
          onclick={() => talk.disconnectPcMirror('연결을 종료하고 RAM을 소거했습니다.')}
          class="h-11 cursor-pointer rounded-2xl bg-[var(--gt-surface)] px-5 text-[14px] font-semibold text-zinc-700 transition hover:bg-zinc-200"
          style="border: var(--gt-px) solid var(--gt-line-strong);"
        >연결 종료</button>
      </div>
    </div>
  {/if}

  <!-- Phone Hardware Biometric App Lock Shield -->
  {#if !talk.isPcMirrorMode && talk.appLocked}
    <div class="fixed inset-0 z-[95] flex flex-col items-center justify-center bg-white px-6 text-center">
      <div class="mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-[var(--gt-surface)] text-[#111113]" style="border: var(--gt-px) solid var(--gt-line-strong);">
        <TalkIcons name="lock" size={26} />
      </div>
      <h2 class="text-[19px] font-extrabold tracking-tight text-[#111113]">GroundTalk 잠금</h2>
      <p class="mt-1.5 text-[13.5px] text-zinc-500">지문 또는 얼굴 인증 후 대화를 열람합니다</p>
      <button
        type="button"
        onclick={() => talk.requestBiometricUnlock()}
        class="mt-6 h-12 cursor-pointer rounded-2xl bg-[#111113] px-7 text-[14.5px] font-bold text-white shadow-[0_4px_14px_rgba(17,17,19,0.18)] transition hover:bg-zinc-800 active:scale-95"
      >잠금 해제</button>
    </div>
  {:else if !talk.isPcMirrorMode && talk.privacyVeil}
    <div class="fixed inset-0 z-[94] flex items-center justify-center bg-white">
      <TalkIcons name="brand" size={44} />
    </div>
  {/if}
{/if}
