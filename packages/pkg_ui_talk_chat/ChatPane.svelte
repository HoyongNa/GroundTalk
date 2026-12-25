<script lang="ts">
  // 1. IN: GroundTalk v3.0.0 — Flagship Split Chat (Top 50% Media │ Genuine 120Hz Ruckig+acados 0.35kg Bar │ Bottom 50% Text)
  import { onMount, tick } from 'svelte';
  import {
    COGNITIVE_FONTS,
    ROOM_BG_PRESETS,
    TALK_EMOTICONS,
    TALK_PEER_LANGS,
    buildTypographyCssVars,
    formatTtlLabel,
    getPeerLangSpec,
    talk,
    type CognitiveFontId,
    type FontScaleLevel,
    type TalkEmoticon,
  } from '../pkg_ui_talk_shell/talk_store.svelte';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';
  import PhotoBgStage from '../pkg_ui_talk_stage/PhotoBgStage.svelte';
  import SelfNotepadStage from '../pkg_ui_talk_stage/SelfNotepadStage.svelte';
  import SelfAiControlBar from '../pkg_ui_talk_stage/SelfAiControlBar.svelte';
  import TalkSplitterBar from '../pkg_ui_talk_stage/TalkSplitterBar.svelte';
  import { sanitizeRoomBgConfig } from '../pkg_talk_webcrypto/talk_crypto';
  import {
    copyTextReliable,
    execPtyCommandWithResponse,
    extractShellCommands,
    formatAgySubject,
    getNativePtyBridge,
    invokeSingleAiProvider,
    extractAgyResumeId,
    isAgyIndependentCommand,
    isAgyLaunchCommand,
    isAgyListCommand,
    listAgySessionsBridge,
    loadAiKeyVault,
    loadAutoFlowPhotoEnabled,
    loadOrchProviders,
    loadSavedAgyConvId,
    normalizeShellCommand,
    runAgyAutoBridge,
    runAgyIndependentBridge,
    runAiOrchestration,
    saveAgyConvId,
    saveAutoFlowPhotoEnabled,
    syncSessionCommandsToNotepad,
    type AgySessionItem,
    type AiKeyVault,
    type AiProviderId,
    type AiToolId,
  } from '../pkg_ui_talk_stage/talk_ai_orchestrator';
  import {
    render_ai_flow_summary,
    type AiFlowSummaryInput,
  } from '../pkg_ui_talk_stage/render_ai_flow_summary';

  interface Props { onBack: () => void; }
  let { onBack }: Props = $props();

  let draft = $state('');
  let showEmoticons = $state(false);
  let showRoomMenu = $state(false);
  let confirmLeaveRoom = $state(false);
  let lastRoomId = $state('');
  let showBgSheet = $state(false);
  let showLangSheet = $state(false);
  let showRoomBackupSheet = $state(false);
  let roomBackupPass = $state('');
  let roomBackupBusy = $state(false);
  let msgAction = $state<{ id: string; text: string; mode: 'actions' | 'font' } | null>(null);
  let editingName = $state(false);
  let bgPressTimer: ReturnType<typeof setTimeout> | null = null;
  let bgPressStart = { x: 0, y: 0 };
  let msgPressTimer: ReturnType<typeof setTimeout> | null = null;
  let msgPressStart = { x: 0, y: 0 };
  let nameDraft = $state('');
  let splitContainerEl = $state<HTMLDivElement | null>(null);
  let splitterRef = $state<{ glideTo: (r: number, v?: number) => void } | null>(null);
  let containerHeight = $state(560);
  let splitRatio = $state(0.5);
  let scrollEl = $state<HTMLDivElement | null>(null);
  let inputEl = $state<HTMLTextAreaElement | null>(null);
  let photoInputEl = $state<HTMLInputElement | null>(null);
  let fileInputEl = $state<HTMLInputElement | null>(null);
  let bgPhotoInputEl = $state<HTMLInputElement | null>(null);
  let bgEditSlot = $state<'top' | 'bottom'>('top');
  let fastPickerFiredAt = 0;

  let room = $derived(talk.activeRoom);
  let isSelfRoom = $derived(Boolean(room && room.isSelf));
  let directMode = $derived(room && !talk.isPcMirrorMode && !isSelfRoom ? talk.getRoomDirectMode(room.id) : 'none');
  let isBleLive = $derived(directMode !== 'none');
  let isRoomBioLocked = $derived(Boolean(room && !talk.isPcMirrorMode && 'biometricLock' in room && room.biometricLock));
  let roomLivePeers = $derived(room && !talk.isPcMirrorMode && !isSelfRoom ? talk.getRoomLivePeers(room.id) : []);
  let myOutgoingLive = $derived(
    Boolean(room && !talk.isPcMirrorMode && talk.liveRoomId === room.id && (talk.liveCamSending || talk.liveGpsSending || talk.liveAudioSending))
  );
  let hasAnyAudioEnabled = $derived(
    Boolean(
      room &&
      !talk.isPcMirrorMode &&
      ((talk.liveRoomId === room.id && talk.liveAudioSending) || talk.getRoomEnabledAudPeers(room.id).length > 0)
    )
  );
  let isVisualLiveInThisRoom = $derived(
    Boolean(
      room &&
      !talk.isPcMirrorMode &&
      ((talk.liveRoomId === room.id && (talk.liveCamSending || talk.liveGpsSending)) ||
        talk.getRoomEnabledCamPeers(room.id).length > 0 ||
        talk.getRoomEnabledGpsPeers(room.id).length > 0)
    )
  );
  type TopPaneId = 'media' | 'notepad';
  let showLiveMatrix = $state(false);
  let showAiBar = $state(false);
  let topPane = $state<TopPaneId>('media');
  let selfAiTool = $state<AiToolId>('off');
  let selfAgyOnline = $state(false);
  let selfAgyAutoConnected = $state(false);
  let selfAgyMode = $state<'off' | 'independent' | 'shared'>('off');
  let selfAgyConvId = $state('');
  let prevAgyConvId = $state('');
  let selfAgySessions = $state<AgySessionItem[]>([]);
  let loadingAgySessions = $state(false);
  let selfAiBusy = $state(false);
  let autoFlowPhoto = $state(loadAutoFlowPhotoEnabled());
  let lastFlowSummaryInput = $state<AiFlowSummaryInput | null>(null);
  let selfOrchProviders = $state<AiProviderId[]>(loadOrchProviders());
  let selfAiVault = $state<AiKeyVault>(loadAiKeyVault());
  let mouseSwipeStart: { x: number; y: number } | null = null;
  let touchSwipeStart: { x: number; y: number; fired: boolean } | null = null;

  let selfAiActiveLabel = $derived.by(() => {
    if (selfAiTool === 'agy') return 'agy';
    if (selfAiTool === 'gemini') return 'Gemini';
    if (selfAiTool === 'claude') return 'Claude';
    if (selfAiTool === 'openai') return 'OpenAI';
    if (selfAiTool === 'orchestrate') return 'AI 통합';
    return 'AI';
  });

  function bindActiveAgyConvId(nextId: string, roomIdOverride?: string) {
    const clean = String(nextId || '').trim();
    const rid = roomIdOverride || room?.id || '';
    if (selfAgyConvId && selfAgyConvId !== clean) {
      prevAgyConvId = selfAgyConvId;
    }
    selfAgyConvId = clean;
    if (rid) {
      saveAgyConvId(rid, clean);
      syncSessionCommandsToNotepad(rid, clean, prevAgyConvId);
    }
  }

  function handleCopyConvId(id: string) {
    const clean = String(id || '').trim();
    if (!clean) return;
    copyTextReliable(clean);
    talk.showToast(`세션 ID 복사됨: ${clean.slice(0, 8)}`);
  }

  function toggleAutoFlowPhoto() {
    autoFlowPhoto = !autoFlowPhoto;
    saveAutoFlowPhotoEnabled(autoFlowPhoto);
    talk.showToast(autoFlowPhoto ? '진행 흐름 사진 요약 켜짐' : '진행 흐름 사진 요약 꺼짐');
  }

  function publishAiFlowSummaryPhoto(roomId: string, summaryInput: AiFlowSummaryInput, force = false) {
    lastFlowSummaryInput = summaryInput;
    if (!force && !autoFlowPhoto) return;
    try {
      const payload = render_ai_flow_summary(summaryInput);
      if (!payload) return;
      const sender = summaryInput.conversationId
        ? formatAgySubject(summaryInput.conversationId)
        : summaryInput.providerLabel;
      talk.addSelfSummaryPhoto(roomId, payload, sender);
      talk.showToast('진행 흐름 요약 사진이 사진함에 저장됨');
    } catch {}
  }

  function isInsideNoSwipe(target: EventTarget | null): boolean {
    return Boolean((target as HTMLElement | null)?.closest('[data-no-stage-swipe]'));
  }

  function loadLastTopPane(rid: string): TopPaneId {
    try {
      const saved = localStorage.getItem(`gt_top_pane_v1_${rid}`);
      if (saved === 'notepad') return 'notepad';
      if (saved === 'media') return 'media';
    } catch {}
    return 'media';
  }

  function setTopPane(next: TopPaneId) {
    topPane = next;
    if (room?.id) {
      try { localStorage.setItem(`gt_top_pane_v1_${room.id}`, next); } catch {}
    }
    if (next !== 'media' && splitRatio < 0.28) {
      splitterRef?.glideTo(0.5, 0);
    }
  }

  function onTopStagePointerDown(e: PointerEvent) {
    if (e.pointerType !== 'mouse' || e.button !== 0 || isInsideNoSwipe(e.target)) return;
    mouseSwipeStart = { x: e.clientX, y: e.clientY };
  }

  function onTopStagePointerUp(e: PointerEvent) {
    if (e.pointerType !== 'mouse') return;
    const st = mouseSwipeStart;
    mouseSwipeStart = null;
    if (!st) return;
    finishTopSwipe(e.clientX - st.x, e.clientY - st.y);
  }

  function onTopStageTouchStart(e: TouchEvent) {
    if (e.touches.length !== 1 || isInsideNoSwipe(e.target)) {
      touchSwipeStart = null;
      return;
    }
    const t = e.touches[0];
    touchSwipeStart = { x: t.clientX, y: t.clientY, fired: false };
  }

  function onTopStageTouchMove(e: TouchEvent) {
    const st = touchSwipeStart;
    if (!st || st.fired || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - st.x;
    const dy = t.clientY - st.y;
    if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.25) {
      st.fired = true;
      finishTopSwipe(dx, dy);
    }
  }

  function onTopStageTouchEnd(e: TouchEvent) {
    const st = touchSwipeStart;
    touchSwipeStart = null;
    if (!st || st.fired) return;
    const t = e.changedTouches[0];
    if (!t) return;
    finishTopSwipe(t.clientX - st.x, t.clientY - st.y);
  }

  function finishTopSwipe(dx: number, dy: number) {
    if (Math.abs(dx) < 36 || Math.abs(dx) < Math.abs(dy) * 1.15) return;
    const order: TopPaneId[] = ['media', 'notepad'];
    const idx = order.indexOf(topPane);
    if (dx < 0 && idx < order.length - 1) {
      setTopPane(order[idx + 1]);
      try { navigator.vibrate?.(10); } catch {}
    } else if (dx > 0 && idx > 0) {
      setTopPane(order[idx - 1]);
      try { navigator.vibrate?.(10); } catch {}
    }
  }
  let liveBarVisible = $derived(
    Boolean(room && !talk.isPcMirrorMode && !isSelfRoom && (showLiveMatrix || myOutgoingLive || roomLivePeers.length > 0))
  );
  let dragFileOver = $state(false);
  let callClockNow = $state(Date.now());
  let mediaItems = $derived(room ? room.messages.filter((m) => Boolean(m.file)) : []);
  let textItems = $derived(room ? room.messages.filter((m) => !m.file) : []);
  let stagedItems = $derived(room ? talk.getRoomStagedAttachments(room.id) : []);
  let hasText = $derived(draft.trim().length > 0);
  let canSend = $derived(hasText || stagedItems.length > 0);
  let usableHeight = $derived(Math.max(0, containerHeight));
  let mediaHeightPx = $derived(
    splitRatio <= 0.01 ? 0 : Math.max(0, Math.min(Math.max(0, usableHeight - 52), usableHeight * splitRatio))
  );
  let bottomBg = $derived(sanitizeRoomBgConfig(room?.bottomBg));
  let isDarkBottom = $derived(bottomBg?.kind === 'color' && bottomBg.value.toLowerCase() === '#18181b');
  let isPhotoBottom = $derived(bottomBg?.kind === 'photo' && Boolean(bottomBg.value));
  $effect(() => {
    const rid = room?.id || '';
    if (rid !== lastRoomId) {
      lastRoomId = rid;
      draft = '';
      confirmLeaveRoom = false;
      showRoomMenu = false;
      if (rid) {
        topPane = loadLastTopPane(rid);
        if (room?.isSelf) {
          const restored = loadSavedAgyConvId(rid);
          selfAgyConvId = restored;
          syncSessionCommandsToNotepad(rid, restored, prevAgyConvId);
        }
      }
    }
  });
  let curtainLipColor = $derived.by(() => {
    if (bottomBg?.kind === 'color' && bottomBg.value) return bottomBg.value;
    if (isPhotoBottom) return 'rgba(255, 255, 255, 0.88)';
    if (isBleLive) return '#eff7ff';
    return '#ffffff';
  });
  let bottomBgStyle = $derived(() => {
    const topClip = Math.round(mediaHeightPx);
    const rad = topClip > 2 ? 20 : 0;
    const clip = `clip-path: inset(${topClip}px 0px 0px 0px round ${rad}px ${rad}px 0px 0px);`;
    if (bottomBg?.kind === 'color' && bottomBg.value) return `${clip} background-color: ${bottomBg.value};`;
    if (bottomBg?.kind === 'photo' && bottomBg.value) {
      return `${clip} background-image: url(${bottomBg.value}); background-size: cover; background-position: center;`;
    }
    return `${clip} background-color: #ffffff;`;
  });
  let currentSlotBg = $derived(bgEditSlot === 'top' ? (room?.topBg || null) : (room?.bottomBg || null));
  let effFontScale = $derived<FontScaleLevel>(room?.fontScale || talk.fontScale);
  let effFontFamily = $derived<CognitiveFontId>(room?.fontFamily || talk.fontFamily);
  let hasCustomTypo = $derived(Boolean(room?.fontScale || room?.fontFamily));
  let peerLangSpec = $derived(room ? getPeerLangSpec(room.peerLang) : null);
  let roomTypoStyle = $derived(buildTypographyCssVars(effFontScale, effFontFamily));

  let multiPeer = $derived(() => {
    if (!room) return false;
    const ids = new Set(room.messages.filter((m) => m.sender === 'peer' && m.senderId).map((m) => m.senderId));
    return ids.size >= 2;
  });

  onMount(() => {
    talk.chatBackHandler = () => {
      if (msgAction) { msgAction = null; return true; }
      if (showLangSheet) { showLangSheet = false; return true; }
      if (showRoomBackupSheet) { showRoomBackupSheet = false; return true; }
      if (showBgSheet) { showBgSheet = false; return true; }
      if (showRoomMenu) { showRoomMenu = false; return true; }
      if (editingName) { editingName = false; return true; }
      if (showEmoticons) { showEmoticons = false; return true; }
      if (showAiBar) { showAiBar = false; return true; }
      if (talk.inviteTargetRoomId) { talk.cancelRoomInvite(); return true; }
      return false;
    };
    const probeAgy = () => {
      const n = getNativePtyBridge();
      selfAgyOnline = Boolean(n?.agyBridgeProbe?.());
    };
    probeAgy();
    const agyProbeTimer = setInterval(() => {
      if (isSelfRoom) probeAgy();
    }, 3500);
    return () => {
      clearInterval(agyProbeTimer);
      talk.chatBackHandler = null;
      cancelBottomBgPress();
      cancelMsgPress();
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
    showBgSheet = false;
    showLangSheet = false;
    showRoomBackupSheet = false;
    msgAction = null;
    showEmoticons = false;
    showLiveMatrix = false;
    showAiBar = false;
  });

  function openBgSheet(slot: 'top' | 'bottom') {
    showRoomMenu = false;
    msgAction = null;
    bgEditSlot = slot;
    showBgSheet = true;
  }

  function openMsgAction(id: string, text: string, mode: 'actions' | 'font' = 'actions') {
    showRoomMenu = false;
    showBgSheet = false;
    msgAction = { id, text, mode };
  }

  function cancelBottomBgPress() {
    if (bgPressTimer) { clearTimeout(bgPressTimer); bgPressTimer = null; }
  }

  function onBottomBgPointerDown(e: PointerEvent) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement | null)?.closest('[data-msg-bubble], button, a, input, textarea')) return;
    cancelBottomBgPress();
    bgPressStart = { x: e.clientX, y: e.clientY };
    bgPressTimer = setTimeout(() => {
      bgPressTimer = null;
      try { navigator.vibrate?.(16); } catch {}
      openBgSheet('bottom');
    }, 460);
  }

  function onBottomBgPointerMove(e: PointerEvent) {
    if (!bgPressTimer) return;
    if (Math.hypot(e.clientX - bgPressStart.x, e.clientY - bgPressStart.y) > 10) cancelBottomBgPress();
  }

  function onBottomBgContextMenu(e: MouseEvent) {
    if ((e.target as HTMLElement | null)?.closest('[data-msg-bubble], button, a, input, textarea')) return;
    e.preventDefault();
    cancelBottomBgPress();
    openBgSheet('bottom');
  }

  function cancelMsgPress() {
    if (msgPressTimer) { clearTimeout(msgPressTimer); msgPressTimer = null; }
  }

  function onMsgPointerDown(e: PointerEvent, id: string, text: string) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement | null)?.closest('a, button')) return;
    cancelMsgPress();
    cancelBottomBgPress();
    msgPressStart = { x: e.clientX, y: e.clientY };
    msgPressTimer = setTimeout(() => {
      msgPressTimer = null;
      try { navigator.vibrate?.(16); } catch {}
      openMsgAction(id, text, 'actions');
    }, 460);
  }

  function onMsgPointerMove(e: PointerEvent) {
    if (!msgPressTimer) return;
    if (Math.hypot(e.clientX - msgPressStart.x, e.clientY - msgPressStart.y) > 10) cancelMsgPress();
  }

  function onMsgContextMenu(e: MouseEvent, id: string, text: string) {
    if ((e.target as HTMLElement | null)?.closest('a, button')) return;
    e.preventDefault();
    cancelMsgPress();
    openMsgAction(id, text, 'actions');
  }

  $effect(() => {
    if (!hasAnyAudioEnabled) return;
    callClockNow = Date.now();
    const id = setInterval(() => { callClockNow = Date.now(); }, 1000);
    return () => clearInterval(id);
  });

  function fmtCallDur(startedAt: number, nowTs: number): string {
    if (!startedAt) return '00:00';
    const sec = Math.max(0, Math.floor((nowTs - startedAt) / 1000));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  $effect(() => {
    if (isVisualLiveInThisRoom && splitRatio < 0.28) {
      splitterRef?.glideTo(0.5, 0);
    }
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

  const COMPOSER_MAX_PX = 148;

  function syncComposerHeight() {
    const el = inputEl;
    if (!el) return;
    el.style.height = 'auto';
    const sh = el.scrollHeight;
    const nextH = Math.min(COMPOSER_MAX_PX, Math.max(38, sh));
    el.style.height = `${nextH}px`;
    el.style.overflowY = sh > COMPOSER_MAX_PX ? 'auto' : 'hidden';
  }

  $effect(() => {
    void draft;
    void effFontScale;
    void effFontFamily;
    void room?.id;
    tick().then(syncComposerHeight);
  });

  async function submit() {
    const txt = draft.trim();
    const hasStaged = stagedItems.length > 0;
    if ((!txt && !hasStaged) || !room) {
      inputEl?.focus({ preventScroll: true });
      return;
    }
    draft = '';
    showEmoticons = false;
    tick().then(syncComposerHeight);
    if (txt) {
      inputEl?.focus({ preventScroll: true });
      requestAnimationFrame(() => {
        syncComposerHeight();
        inputEl?.focus({ preventScroll: true });
      });
    }
    if (hasStaged) {
      if (splitRatio < 0.16) splitterRef?.glideTo(0.5, 0);
      await talk.sendStagedAttachments(room.id);
    }
    if (txt) {
      if (isSelfRoom) {
        const lower = txt.toLowerCase();
        // Clean Terminal-Free Talk Routing:
        // 1. Explicit `agy off` / `agy --list` / `agy ...` launch or `!cmd` headless run
        // 2. Active AI mode -> every Talk message goes straight to the selected AI!
        // 3. AI OFF -> clean personal memo (or 1-word AI activator `gemini`/`claude`/`openai`)
        if (lower === 'agy off' || isAgyListCommand(txt) || isAgyLaunchCommand(txt) || txt.startsWith('!')) {
          await executeSelfMemoCommand(txt, room.id);
        } else if (selfAiTool !== 'off' || selfAgyAutoConnected) {
          await submitSelfAiMessage(txt, room.id);
        } else if (lower === 'gemini' || lower === 'claude' || lower === 'openai' || lower === 'codex') {
          await selectSelfAiTool(lower === 'codex' ? 'openai' : (lower as AiToolId));
        } else {
          await talk.sendMessage(txt, room.id);
          getNativePtyBridge()?.notesAppendMemoLog?.('me', txt);
        }
      } else {
        await talk.sendMessage(txt, room.id);
      }
    }
  }

  async function selectSelfAiTool(tool: AiToolId) {
    if (tool === 'off') {
      selfAiTool = 'off';
      selfAgyAutoConnected = false;
      selfAgyMode = 'off';
      talk.showToast('AI 꺼짐 · 일반 메모 모드');
      return;
    }
    if (tool === 'agy') {
      selfAiTool = 'agy';
      selfAgyMode = 'independent';
      selfAiBusy = true;
      try {
        const res = await runAgyIndependentBridge('agy --mode auto --new-session', true, !selfAgyConvId, undefined, selfAgyConvId);
        selfAgyOnline = res.connected;
        if (res.connected) {
          selfAgyAutoConnected = true;
          if (res.conversationId) {
            bindActiveAgyConvId(res.conversationId);
          } else if (room?.id) {
            syncSessionCommandsToNotepad(room.id, selfAgyConvId, prevAgyConvId);
          }
          talk.showToast(selfAgyConvId ? `agy 이어짐 (${selfAgyConvId.slice(0, 8)})` : 'agy 켜짐 · 바로 대화하세요');
        } else {
          selfAgyAutoConnected = false;
          talk.showToast('로컬 agy 미연결 · 다른 AI 또는 키 설정을 확인하세요', 2600);
        }
      } finally {
        selfAiBusy = false;
      }
      return;
    }
    selfAiTool = tool;
    selfAgyAutoConnected = false;
    const label = tool === 'orchestrate' ? 'AI 통합' : tool === 'gemini' ? 'Gemini' : tool === 'claude' ? 'Claude' : 'OpenAI';
    talk.showToast(`${label} 켜짐 · 바로 대화하세요`);
  }

  async function handleHeaderAiTap() {
    if (selfAiTool === 'off') {
      showAiBar = true;
      const online = Boolean(getNativePtyBridge()?.agyBridgeProbe?.());
      selfAgyOnline = online;
      if (online) {
        await selectSelfAiTool('agy');
      } else if (selfAiVault.geminiKey) {
        await selectSelfAiTool('gemini');
      } else if (selfAiVault.claudeKey) {
        await selectSelfAiTool('claude');
      } else if (selfAiVault.openaiKey) {
        await selectSelfAiTool('openai');
      }
    } else {
      showAiBar = !showAiBar;
    }
  }

  async function startFreshAgySession() {
    if (selfAgyConvId) prevAgyConvId = selfAgyConvId;
    bindActiveAgyConvId('');
    selfAiTool = 'agy';
    selfAgyMode = 'independent';
    selfAiBusy = true;
    try {
      const res = await runAgyIndependentBridge('agy --mode auto --new-session', true, true, undefined, '');
      selfAgyOnline = res.connected;
      if (res.connected) {
        selfAgyAutoConnected = true;
        if (res.conversationId) bindActiveAgyConvId(res.conversationId);
        talk.showToast('새 agy 대화 시작 · 메모장에 다음 명령어 준비됨');
      }
    } finally {
      selfAiBusy = false;
    }
  }

  async function loadSavedAgySessions() {
    loadingAgySessions = true;
    try {
      const lr = await listAgySessionsBridge();
      if (lr.ok) {
        selfAgySessions = lr.sessions || [];
        if (lr.activeConversationId && !selfAgyConvId) {
          bindActiveAgyConvId(lr.activeConversationId);
        }
      } else {
        selfAgySessions = [];
      }
    } finally {
      loadingAgySessions = false;
    }
  }

  async function resumeSavedAgySession(id: string, title: string) {
    bindActiveAgyConvId(id);
    selfAiTool = 'agy';
    selfAgyMode = 'independent';
    selfAiBusy = true;
    try {
      const res = await runAgyIndependentBridge(`agy --resume ${id}`, true, false, undefined, id);
      selfAgyOnline = res.connected;
      if (res.connected) {
        selfAgyAutoConnected = true;
        if (res.conversationId) bindActiveAgyConvId(res.conversationId);
        talk.showToast(`이어하기 (${id.slice(0, 8)}): ${(title || '세션').slice(0, 18)}`);
      }
    } finally {
      selfAiBusy = false;
    }
  }

  function stopRunningAi() {
    getNativePtyBridge()?.agyBridgeCtrlC?.();
    selfAiBusy = false;
    talk.showToast('AI 실행 중단 요청됨');
  }

  async function executeSelfMemoCommand(cmdRaw: string, roomId: string) {
    const clean = normalizeShellCommand(cmdRaw);
    const lower = clean.toLowerCase();

    if (lower === 'agy off') {
      selfAgyAutoConnected = false;
      selfAgyMode = 'off';
      selfAiTool = 'off';
      talk.upsertSelfStreamMessage(roomId, `agy_off_${Date.now()}`, 'AI를 껐습니다. 이제 일반 메모 모드로 동작합니다.', 'agy', true);
      return;
    }

    if (isAgyListCommand(clean)) {
      selfAiBusy = true;
      try {
        const lr = await listAgySessionsBridge();
        if (lr.sessions) selfAgySessions = lr.sessions;
        talk.upsertSelfStreamMessage(roomId, `agy_list_${Date.now()}`, lr.text, 'agy', true);
      } finally {
        selfAiBusy = false;
      }
      return;
    }

    if (isAgyLaunchCommand(clean)) {
      const resumeId = extractAgyResumeId(clean);
      const wantsIndependent = Boolean(resumeId) || isAgyIndependentCommand(clean) || !lower.includes('--continue');
      selfAiBusy = true;
      try {
        const res = wantsIndependent
          ? await runAgyIndependentBridge(clean, true, !resumeId, undefined, resumeId)
          : await runAgyAutoBridge(clean, true);
        selfAgyOnline = res.connected;
        if (res.connected) {
          selfAgyAutoConnected = true;
          selfAgyMode = wantsIndependent ? 'independent' : 'shared';
          selfAiTool = 'agy';
          if (res.conversationId) bindActiveAgyConvId(res.conversationId, roomId);
          else if (resumeId) bindActiveAgyConvId(resumeId, roomId);
          else syncSessionCommandsToNotepad(roomId, selfAgyConvId, prevAgyConvId);
        }
        talk.upsertSelfStreamMessage(roomId, `agy_boot_${Date.now()}`, res.text, formatAgySubject(selfAgyConvId), true);
      } finally {
        selfAiBusy = false;
      }
      return;
    }

    // Headless built-in shell execution (explicit `!cmd` or `실행` button on AI snippet)
    await talk.sendMessage(`$ ${clean}`, roomId);
    getNativePtyBridge()?.notesAppendMemoLog?.('cmd', `$ ${clean}`);
    selfAiBusy = true;
    try {
      const res = await execPtyCommandWithResponse(clean);
      await talk.sendMessage(res.output, roomId);
      getNativePtyBridge()?.notesAppendMemoLog?.('out', res.output);
    } finally {
      selfAiBusy = false;
    }
  }

  function runCommandInSelfTerminal(cmd: string) {
    if (!cmd.trim()) return;
    if (!isSelfRoom || !room) {
      draft = draft ? `${draft} ${cmd}` : cmd;
      inputEl?.focus({ preventScroll: true });
      return;
    }
    executeSelfMemoCommand(cmd, room.id);
  }

  async function submitSelfAiMessage(txt: string, roomId: string) {
    const clean = txt.trim();
    if (!clean) return;

    // Auto-translate natural language into room.peerLang (e.g. Korean -> English) if configured!
    let effectivePrompt = clean;
    const curRoom = talk.activeRoom;
    if (curRoom?.peerLang && curRoom.peerLang !== talk.myLang) {
      const tr = await talk.translateText(clean, talk.myLang, curRoom.peerLang);
      if (tr && tr.trim()) effectivePrompt = tr.trim();
    }

    await talk.sendMessage(clean, roomId);

    selfAiBusy = true;
    try {
      const activeTarget: AiToolId = (selfAiTool === 'off' && selfAgyAutoConnected) ? 'agy' : selfAiTool;
      if (activeTarget === 'agy') {
        const useIndependent = selfAgyMode !== 'shared';
        const getSenderLabel = () => formatAgySubject(selfAgyConvId);
        const progressMsgId = `agy_proc_${Date.now()}`;
        const answerMsgId = `agy_ans_${Date.now() + 1}`;
        const stepLines: string[] = [];
        let lastElapsed = 0;
        let currentStatus = '요청 수신 · 분석 시작';
        let hasStreamedAnswer = false;
        syncSessionCommandsToNotepad(roomId, selfAgyConvId, prevAgyConvId);
        const renderProgress = (done: boolean, sec?: number) => {
          const t = typeof sec === 'number' && sec > 0 ? sec : lastElapsed;
          const tTag = t > 0 ? ` · ${t.toFixed(1)}s` : '';
          const lbl = getSenderLabel();
          const head = done
            ? `✓ ${lbl} 작업 완료 (${stepLines.length}단계${tTag})`
            : `● ${lbl} 진행 중${tTag} — ${currentStatus}`;
          return stepLines.length > 0 ? `${head}\n${stepLines.join('\n')}` : head;
        };
        const scrollDown = () => {
          tick().then(() => { if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight; });
        };
        talk.upsertSelfStreamMessage(roomId, progressMsgId, renderProgress(false), getSenderLabel(), false);
        scrollDown();
        const onStep = (st: { kind?: string; label: string; partialText?: string; elapsedSec?: number; conversationId?: string }) => {
          if (st.conversationId && st.conversationId !== selfAgyConvId) {
            bindActiveAgyConvId(st.conversationId, roomId);
          }
          if (typeof st.elapsedSec === 'number') lastElapsed = st.elapsedSec;
          const curSender = getSenderLabel();
          if (st.kind === 'partial' && st.partialText) {
            currentStatus = '답변 작성 중';
            hasStreamedAnswer = true;
            talk.upsertSelfStreamMessage(roomId, progressMsgId, renderProgress(false), curSender, false);
            talk.upsertSelfStreamMessage(roomId, answerMsgId, st.partialText, curSender, false);
            scrollDown();
            return;
          }
          if (st.kind === 'heartbeat' || st.kind === 'session_id') {
            if (st.label) currentStatus = st.label;
            talk.upsertSelfStreamMessage(roomId, progressMsgId, renderProgress(false), curSender, false);
            return;
          }
          if (st.label) {
            currentStatus = st.label;
            const line = `▸ ${st.label}`;
            if (stepLines[stepLines.length - 1] !== line) {
              stepLines.push(line);
              if (stepLines.length > 24) stepLines.shift();
            }
            talk.upsertSelfStreamMessage(roomId, progressMsgId, renderProgress(false), curSender, false);
            scrollDown();
          }
        };
        const res = useIndependent
          ? await runAgyIndependentBridge(effectivePrompt, false, false, onStep, selfAgyConvId)
          : await runAgyAutoBridge(effectivePrompt, false, onStep);
        selfAgyOnline = res.connected;
        if (res.connected) {
          selfAgyAutoConnected = true;
          if (res.conversationId) bindActiveAgyConvId(res.conversationId, roomId);
          else syncSessionCommandsToNotepad(roomId, selfAgyConvId, prevAgyConvId);
          if (selfAgyMode === 'off') selfAgyMode = useIndependent ? 'independent' : 'shared';
        }
        const finalSender = getSenderLabel();
        if (stepLines.length > 0 || hasStreamedAnswer) {
          talk.upsertSelfStreamMessage(roomId, progressMsgId, renderProgress(true, res.durationSec), finalSender, true);
          talk.upsertSelfStreamMessage(roomId, answerMsgId, res.text, finalSender, true);
        } else {
          talk.upsertSelfStreamMessage(roomId, progressMsgId, res.text, finalSender, true);
        }
        publishAiFlowSummaryPhoto(roomId, {
          providerLabel: 'agy',
          conversationId: selfAgyConvId,
          prompt: clean,
          steps: stepLines,
          answer: res.text,
          durationSec: res.durationSec || lastElapsed,
        });
        scrollDown();
        getNativePtyBridge()?.notesAppendMemoLog?.(finalSender, res.text);
      } else if (activeTarget === 'orchestrate') {
        const results = await runAiOrchestration(selfOrchProviders, effectivePrompt, selfAiVault, selfAgyOnline);
        const orchSteps: string[] = [];
        for (const r of results) {
          orchSteps.push(`${r.label}: ${r.ok ? '응답 완료' : '오류'}`);
          talk.upsertSelfStreamMessage(roomId, `orch_${r.provider}_${Date.now()}`, r.text, r.label, true);
        }
        const mergedAns = results.map((r) => `${r.label}: ${r.text.split('\n')[0] || ''}`).join('\n');
        publishAiFlowSummaryPhoto(roomId, {
          providerLabel: 'AI 통합',
          prompt: clean,
          steps: orchSteps,
          answer: mergedAns,
        });
      } else if (activeTarget !== 'off') {
        const res = await invokeSingleAiProvider(activeTarget, effectivePrompt, selfAiVault, selfAgyOnline);
        talk.upsertSelfStreamMessage(roomId, `ai_${activeTarget}_${Date.now()}`, res.text, res.label, true);
        publishAiFlowSummaryPhoto(roomId, {
          providerLabel: res.label,
          prompt: clean,
          steps: [`${res.label} 모델 질의`, res.ok ? '응답 생성 완료' : '응답 오류'],
          answer: res.text,
        });
      }
    } finally {
      selfAiBusy = false;
    }
  }

  async function sendSticker(em: TalkEmoticon) {
    if (!room) return;
    showEmoticons = false;
    await talk.sendMessage(`${em.glyph} ${em.caption}`, room.id, em.id);
  }

  function triggerPhotoPickerFast(e?: PointerEvent) {
    if (!room || talk.fileSending) return;
    if (e && e.button !== 0 && e.pointerType === 'mouse') return;
    showEmoticons = false;
    if (splitRatio < 0.16) splitterRef?.glideTo(0.5, 0);
    // 0ms Native MediaStore.ACTION_PICK_IMAGES (no click release delay, no WebView IPC, no DocumentsUI!)
    if (talk.openFastPhotoPicker(room.id)) {
      fastPickerFiredAt = Date.now();
      return;
    }
    if (!e) {
      talk.markExternalPicker();
      photoInputEl?.click();
    }
  }

  function onAttachClick() {
    if (!room || talk.fileSending) return;
    if (Date.now() - fastPickerFiredAt < 650) return;
    showEmoticons = false;
    talk.markExternalPicker();
    photoInputEl?.click();
  }

  function onFilePick(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f || !room) return;
    showEmoticons = false;
    talk.stageFile(f, room.id);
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

  function handlePaste(e: ClipboardEvent) {
    if (!room) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.kind === 'file') {
        const f = it.getAsFile();
        if (f) {
          e.preventDefault();
          talk.stageFile(f, room.id);
          return;
        }
      }
    }
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    dragFileOver = false;
    if (!room) return;
    const f = e.dataTransfer?.files?.[0];
    if (f) {
      talk.stageFile(f, room.id);
    }
  }

  function copyNoteText(txt: string) {
    if (copyTextReliable(txt)) {
      talk.showToast('복사되었습니다');
    } else {
      talk.showToast('복사 실패');
    }
  }

  function parseNoteLine(line: string): { kind: 'todo' | 'done' | 'h1' | 'text'; body: string } {
    if (/^\s*[-*]\s*\[\s\]\s*/.test(line)) {
      return { kind: 'todo', body: line.replace(/^\s*[-*]\s*\[\s\]\s*/, '') };
    }
    if (/^\s*[-*]\s*\[[xX]\]\s*/.test(line)) {
      return { kind: 'done', body: line.replace(/^\s*[-*]\s*\[[xX]\]\s*/, '') };
    }
    if (/^#\s+/.test(line)) {
      return { kind: 'h1', body: line.replace(/^#\s+/, '') };
    }
    return { kind: 'text', body: line };
  }

  function splitTextLinks(txt: string): Array<{ text: string; isUrl: boolean }> {
    const parts = txt.split(/(https?:\/\/[^\s]+)/g);
    return parts.filter(Boolean).map((p) => ({ text: p, isUrl: /^https?:\/\/\S+$/.test(p) }));
  }

  function fmtTime(ts: number): string {
    const d = new Date(ts);
    const h = d.getHours();
    const ampm = h < 12 ? '오전' : '오후';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${ampm} ${h12}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
</script>

<input bind:this={photoInputEl} type="file" accept="image/*" class="hidden" onchange={onFilePick} />
<input bind:this={fileInputEl} type="file" class="hidden" onchange={onFilePick} />
<input bind:this={bgPhotoInputEl} type="file" accept="image/*" class="hidden" onchange={onBgPhotoPick} />

<!-- 3. OUT: Flagship Commercial Split Conversation Interface -->
{#if room}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="relative flex h-full flex-col bg-white"
    style={roomTypoStyle}
    ondragover={(e) => { e.preventDefault(); dragFileOver = true; }}
    ondragleave={() => { dragFileOver = false; }}
    ondrop={handleDrop}
  >
    {#if dragFileOver}
      <div class="pointer-events-none absolute inset-2 z-50 flex items-center justify-center rounded-2xl border-2 border-dashed border-sky-400 bg-sky-50/85 text-[15px] font-bold text-sky-700 backdrop-blur-xs">
        여기에 놓으면 암호화되어 바로 전송됩니다
      </div>
    {/if}
    {#if isBleLive}
      <div class="gt-ble-top-beam"></div>
    {/if}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class={`${isBleLive ? 'gt-ble-header' : 'gt-hairline-b'} flex h-[48px] shrink-0 items-center justify-between gap-2 px-3 transition-colors duration-300 sm:px-5`}
      onpointerdown={onTopStagePointerDown}
      onpointerup={onTopStagePointerUp}
      onpointercancel={() => { mouseSwipeStart = null; }}
      ontouchstart={onTopStageTouchStart}
      ontouchmove={onTopStageTouchMove}
      ontouchend={onTopStageTouchEnd}
      ontouchcancel={() => { touchSwipeStart = null; }}
    >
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
              class={`min-w-0 truncate rounded-lg px-1.5 py-1 text-left text-[16px] font-bold tracking-tight transition hover:bg-[var(--gt-surface)] disabled:cursor-default ${isBleLive ? 'text-blue-950' : 'text-slate-800'}`}
            >{room.name}</button>
            {#if isSelfRoom && selfAgyConvId && !talk.isPcMirrorMode}
              <button
                type="button"
                onclick={() => handleCopyConvId(selfAgyConvId)}
                class="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 font-mono text-[10.5px] font-bold text-sky-700 transition hover:bg-sky-100 active:scale-95"
                style="border: var(--gt-px) solid rgba(2,132,199,0.22);"
                title={`현재 대화 주체 세션 ID (눌러서 복사): ${selfAgyConvId}`}
              >
                <span class="h-1.5 w-1.5 rounded-full bg-sky-500"></span>
                <span>ID {selfAgyConvId.slice(0, 8)}</span>
              </button>
            {/if}
            {#if isRoomBioLocked}
              <TalkIcons name="lock" size={13} class="shrink-0 text-slate-400" />
            {/if}
            {#if isBleLive}
              <span class="inline-flex shrink-0 items-center gap-1 rounded-full bg-blue-100/90 px-2 py-0.5 text-[11px] font-bold text-blue-700 shadow-[0_0_12px_rgba(37,99,235,0.22)]">
                {#if directMode === 'lan' || directMode === 'both'}
                  <TalkIcons name="wifi" size={11} />
                {/if}
                {#if directMode === 'ble' || directMode === 'both'}
                  <TalkIcons name="bluetooth" size={11} />
                {/if}
                <span>{directMode === 'lan' || directMode === 'both' ? 'Wi-Fi 직통' : '직통'}</span>
              </span>
            {/if}
            {#if peerLangSpec}
              <button
                type="button"
                onclick={() => { if (!talk.isPcMirrorMode) showLangSheet = true; }}
                class="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700"
                title="상대 언어 자동 번역 설정"
              >
                <span>{peerLangSpec.flag}</span>
                <span>{peerLangSpec.label}</span>
              </button>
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
        <div class="flex shrink-0 items-center gap-1">
          {#if !talk.isPcMirrorMode && isSelfRoom}
            {#if selfAiBusy}
              <button
                type="button"
                onclick={stopRunningAi}
                class="inline-flex h-8 cursor-pointer items-center rounded-full bg-rose-500 px-2.5 text-[11.5px] font-bold text-white shadow-[0_2px_8px_rgba(244,63,94,0.22)] transition hover:bg-rose-600 active:scale-95"
              >중단</button>
            {/if}
            <button
              type="button"
              onclick={handleHeaderAiTap}
              class={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[12px] font-bold transition active:scale-95 ${
                selfAiTool !== 'off'
                  ? 'bg-sky-600 text-white shadow-[0_2px_8px_rgba(2,132,199,0.26)]'
                  : 'bg-[var(--gt-surface)] text-slate-700 hover:bg-[var(--gt-surface-2)]'
              }`}
              style={selfAiTool !== 'off' ? '' : 'border: var(--gt-px) solid var(--gt-line-strong);'}
              title="AI 켜기 · 전환"
            >
              <TalkIcons name={selfAiTool === 'off' ? 'agy' : selfAiTool} size={13} />
              <span>{selfAiActiveLabel}</span>
              {#if selfAiBusy}
                <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-white"></span>
              {/if}
            </button>
          {/if}
          {#if !talk.isPcMirrorMode && !isSelfRoom}
            <button
              type="button"
              onclick={() => { showLiveMatrix = !showLiveMatrix; }}
              class={`inline-flex h-8 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[12px] font-bold transition ${myOutgoingLive || isVisualLiveInThisRoom || hasAnyAudioEnabled ? 'bg-blue-600 text-white shadow-[0_2px_8px_rgba(37,99,235,0.24)]' : 'bg-[var(--gt-surface)] text-slate-700 hover:bg-[var(--gt-surface-2)]'}`}
              style={myOutgoingLive || isVisualLiveInThisRoom || hasAnyAudioEnabled ? '' : 'border: var(--gt-px) solid var(--gt-line-strong);'}
              title="센서공유 (카메라 · 음성 · GPS)"
            >
              <TalkIcons name="video" size={13} />
              <span>센서공유</span>
            </button>
            <button
              type="button"
              onclick={() => talk.startRoomInviteNfc(room.id)}
              class={`gt-pill-btn ${talk.inviteTargetRoomId === room.id ? 'active' : ''}`}
            >
              <TalkIcons name="invite" size={14} />
              <span>{talk.inviteTargetRoomId === room.id ? '대기중' : '초대'}</span>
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
      <div class="gt-sheet fixed right-3 top-14 z-50 max-h-[calc(100dvh-76px)] w-[264px] overflow-y-auto p-2.5">
        {#if !talk.isPcMirrorMode}
          <button
            type="button"
            onclick={() => { showRoomMenu = false; talk.markExternalPicker(); fileInputEl?.click(); }}
            class="flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-left text-[13.5px] font-semibold text-slate-700 transition hover:bg-[var(--gt-surface)]"
          >
            <span>파일 보내기</span>
            <TalkIcons name="attach" size={14} class="text-slate-400" />
          </button>
          <button
            type="button"
            onclick={beginRename}
            class="flex w-full cursor-pointer items-center rounded-xl px-3 py-2 text-left text-[13.5px] font-semibold text-slate-700 transition hover:bg-[var(--gt-surface)]"
          >방 이름 변경</button>
          <button
            type="button"
            onclick={() => { showRoomMenu = false; showLangSheet = true; }}
            class="flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-left text-[13.5px] font-semibold text-slate-700 transition hover:bg-[var(--gt-surface)]"
          >
            <span>{isSelfRoom ? '번역 언어 (여행용)' : '상대 언어 · 번역'}</span>
            <span class={`text-[11.5px] font-bold ${peerLangSpec ? 'text-indigo-600' : 'text-slate-400'}`}>
              {peerLangSpec ? `${peerLangSpec.flag} ${peerLangSpec.label}` : '끄기'}
            </span>
          </button>
          <button
            type="button"
            onclick={() => { showRoomMenu = false; roomBackupPass = ''; showRoomBackupSheet = true; }}
            class="flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-left text-[13.5px] font-semibold text-slate-700 transition hover:bg-[var(--gt-surface)]"
          >
            <span>기록 백업</span>
            <TalkIcons name="download" size={14} class="text-slate-400" />
          </button>
          {#if !isSelfRoom}
            <button
              type="button"
              onclick={() => { showRoomMenu = false; talk.cloneRoomForGroup(room.id); }}
              class="flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-left text-[13.5px] font-semibold text-blue-700 transition hover:bg-blue-50/70"
            >
              <span>방 복제 (단체방 만들기)</span>
              <TalkIcons name="copy" size={14} class="text-blue-600" />
            </button>
          {/if}
        {/if}

        {#if !talk.isPcMirrorMode}
          {#if !isSelfRoom}
            {@const menuAudOn = talk.liveAudioSending && talk.liveRoomId === room.id}
            {@const menuCamOn = talk.liveCamSending && talk.liveRoomId === room.id}
            {@const menuGpsOn = talk.liveGpsSending && talk.liveRoomId === room.id}
            <div class="gt-hairline-t my-1.5 px-2.5 pt-2.5 pb-1">
              <div class="mb-2 text-[11px] font-bold text-slate-400">센서공유</div>
              <div class="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onclick={() => {
                    showRoomMenu = false;
                    if (menuAudOn) talk.stopLiveAudio(true);
                    else talk.startLiveAudio(room.id, talk.liveAudioMode);
                  }}
                  class={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-[12px] font-semibold transition active:scale-95 ${menuAudOn ? 'bg-emerald-600 text-white shadow-[0_2px_8px_rgba(5,150,105,0.25)]' : 'bg-[var(--gt-surface)] text-slate-700 hover:bg-[var(--gt-surface-2)]'}`}
                  style={menuAudOn ? '' : 'border: var(--gt-px) solid var(--gt-line);'}
                >
                  <TalkIcons name="mic" size={16} />
                  <span>음성</span>
                </button>
                <button
                  type="button"
                  onclick={() => {
                    showRoomMenu = false;
                    if (menuCamOn) talk.stopLiveCamera(true);
                    else talk.startLiveCamera(room.id);
                  }}
                  class={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-[12px] font-semibold transition active:scale-95 ${menuCamOn ? 'bg-rose-500 text-white shadow-[0_2px_8px_rgba(244,63,94,0.25)]' : 'bg-[var(--gt-surface)] text-slate-700 hover:bg-[var(--gt-surface-2)]'}`}
                  style={menuCamOn ? '' : 'border: var(--gt-px) solid var(--gt-line);'}
                >
                  <TalkIcons name="video" size={16} />
                  <span>카메라</span>
                </button>
                <button
                  type="button"
                  onclick={() => {
                    showRoomMenu = false;
                    if (menuGpsOn) talk.stopLiveGps(true);
                    else talk.startLiveGps(room.id);
                  }}
                  class={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-[12px] font-semibold transition active:scale-95 ${menuGpsOn ? 'bg-sky-500 text-white shadow-[0_2px_8px_rgba(14,165,233,0.25)]' : 'bg-[var(--gt-surface)] text-slate-700 hover:bg-[var(--gt-surface-2)]'}`}
                  style={menuGpsOn ? '' : 'border: var(--gt-px) solid var(--gt-line);'}
                >
                  <TalkIcons name="pin" size={16} />
                  <span>GPS</span>
                </button>
              </div>
              {#if menuAudOn || hasAnyAudioEnabled}
                <div class="mt-2 grid grid-cols-2 gap-1 rounded-xl bg-[var(--gt-surface)] p-1" style="border: var(--gt-px) solid var(--gt-line);">
                  <button
                    type="button"
                    onclick={() => talk.setLiveAudioMode('earpiece')}
                    class={`h-7 cursor-pointer rounded-lg text-[11.5px] font-bold transition ${talk.liveAudioMode === 'earpiece' ? 'bg-white text-[#111113] shadow-[0_1px_2px_rgba(17,17,19,0.09)]' : 'text-zinc-500 hover:text-[#111113]'}`}
                  >수화기</button>
                  <button
                    type="button"
                    onclick={() => talk.setLiveAudioMode('speaker')}
                    class={`h-7 cursor-pointer rounded-lg text-[11.5px] font-bold transition ${talk.liveAudioMode === 'speaker' ? 'bg-white text-[#111113] shadow-[0_1px_2px_rgba(17,17,19,0.09)]' : 'text-zinc-500 hover:text-[#111113]'}`}
                  >스피커</button>
                </div>
              {/if}
            </div>
          {/if}

          {#if talk.isNativeApk}
            <div class="gt-hairline-t my-1.5 px-2.5 pt-2 pb-1">
              <button
                type="button"
                onclick={() => { showRoomMenu = false; talk.setRoomBiometricLock(room.id, !isRoomBioLocked); }}
                class="flex w-full cursor-pointer items-center justify-between rounded-xl bg-[var(--gt-surface)] px-2.5 py-2 text-left"
                style="border: var(--gt-px) solid var(--gt-line);"
              >
                <span class="flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-700">
                  <TalkIcons name="lock" size={13} />
                  <span>지문 잠금</span>
                </span>
                {#if !talk.hasNativeBiometricBridge}
                  <span class="text-[11px] font-semibold text-amber-600">업데이트 필요</span>
                {:else if !talk.canUseBiometric}
                  <span class="text-[11px] font-semibold text-slate-400">기기잠금 설정</span>
                {:else}
                  <span class={`inline-flex h-4.5 w-8 items-center rounded-full p-0.5 transition ${isRoomBioLocked ? 'bg-blue-600 justify-end' : 'bg-slate-300 justify-start'}`}>
                    <span class="h-3.5 w-3.5 rounded-full bg-white shadow-sm"></span>
                  </span>
                {/if}
              </button>
            </div>
          {/if}

          <div class="gt-hairline-t my-1.5 px-2.5 pt-2 pb-1">
            <div class="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-bold text-slate-400">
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

          {#if confirmLeaveRoom}
            <div class="gt-hairline-t mt-1 rounded-xl bg-rose-50/80 p-2">
              <div class="mb-1.5 text-[12px] font-bold text-rose-700">
                {isSelfRoom ? '내 메모를 모두 비울까요?' : '이 대화방을 나가고 기록을 지울까요?'}
              </div>
              <div class="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onclick={() => { confirmLeaveRoom = false; }}
                  class="h-8 cursor-pointer rounded-lg bg-white text-[12px] font-semibold text-slate-600"
                  style="border: var(--gt-px) solid var(--gt-line-strong);"
                >취소</button>
                <button
                  type="button"
                  onclick={() => { confirmLeaveRoom = false; showRoomMenu = false; talk.leaveRoom(room.id); if (!isSelfRoom) onBack(); }}
                  class="h-8 cursor-pointer rounded-lg bg-rose-600 text-[12px] font-bold text-white"
                >확인</button>
              </div>
            </div>
          {:else}
            <button
              type="button"
              onclick={() => { confirmLeaveRoom = true; }}
              class="gt-hairline-t mt-1 flex w-full cursor-pointer items-center rounded-xl px-3 py-2 text-left text-[13.5px] font-semibold text-rose-600 transition hover:bg-rose-50"
            >{isSelfRoom ? '메모 전체 비우기' : '대화방 나가기'}</button>
          {/if}
        {/if}
      </div>
    {/if}

    {#if !talk.isPcMirrorMode && isSelfRoom}
      <SelfAiControlBar
        open={showAiBar}
        activeTool={selfAiTool}
        agyOnline={selfAgyOnline}
        busy={selfAiBusy}
        sessions={selfAgySessions}
        activeConvId={selfAgyConvId}
        loadingSessions={loadingAgySessions}
        {autoFlowPhoto}
        canSnapshotFlow={Boolean(lastFlowSummaryInput)}
        onSelectTool={selectSelfAiTool}
        onStopAi={stopRunningAi}
        onNewAgySession={startFreshAgySession}
        onLoadSessions={loadSavedAgySessions}
        onResumeSession={resumeSavedAgySession}
        onCopyConvId={handleCopyConvId}
        onToggleAutoFlowPhoto={toggleAutoFlowPhoto}
        onCreateFlowSnapshot={() => {
          if (room && lastFlowSummaryInput) publishAiFlowSummaryPhoto(room.id, lastFlowSummaryInput, true);
        }}
        onOrchProvidersChange={(list) => { selfOrchProviders = list; }}
        onVaultChange={(v) => { selfAiVault = v; }}
        onCloseBar={() => { showAiBar = false; }}
      />
    {/if}

    {#if liveBarVisible}
      {@const isEarpiece = talk.liveAudioMode === 'earpiece'}
      {@const myCamOn = talk.liveCamSending && talk.liveRoomId === room.id}
      {@const myAudOn = talk.liveAudioSending && talk.liveRoomId === room.id}
      {@const myGpsOn = talk.liveGpsSending && talk.liveRoomId === room.id}
      <div class="gt-hairline-b shrink-0 space-y-1.5 bg-[var(--gt-surface)]/95 px-3 py-2 text-[11.5px]">
        <!-- Row 1: My Hardware PUB Enables (Pure ON/OFF — Zero Accept/Cancel Popups) -->
        <div class="flex flex-wrap items-center justify-between gap-1.5">
          <div class="flex flex-wrap items-center gap-1">
            <span class="mr-0.5 text-[10.5px] font-bold text-slate-400">내 송출</span>
            <button
              type="button"
              onclick={() => (myCamOn ? talk.stopLiveCamera(true) : talk.startLiveCamera(room.id))}
              class={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 font-bold transition ${myCamOn ? 'bg-rose-500 text-white' : 'bg-white text-slate-600'}`}
              style={myCamOn ? '' : 'border: var(--gt-px) solid var(--gt-line-strong);'}
            >
              <TalkIcons name="video" size={12} />
              <span>카메라</span>
            </button>
            <button
              type="button"
              onclick={() => (myAudOn ? talk.stopLiveAudio(true) : talk.startLiveAudio(room.id, talk.liveAudioMode))}
              class={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 font-bold transition ${myAudOn ? 'bg-emerald-600 text-white' : 'bg-white text-slate-600'}`}
              style={myAudOn ? '' : 'border: var(--gt-px) solid var(--gt-line-strong);'}
            >
              <TalkIcons name={myAudOn ? 'mic' : 'mic_off'} size={12} />
              <span>음성</span>
            </button>
            <button
              type="button"
              onclick={() => (myGpsOn ? talk.stopLiveGps(true) : talk.startLiveGps(room.id))}
              class={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 font-bold transition ${myGpsOn ? 'bg-sky-600 text-white' : 'bg-white text-slate-600'}`}
              style={myGpsOn ? '' : 'border: var(--gt-px) solid var(--gt-line-strong);'}
            >
              <TalkIcons name="pin" size={12} />
              <span>GPS</span>
            </button>
          </div>

          <div class="flex items-center gap-1">
            {#if hasAnyAudioEnabled}
              <button
                type="button"
                onclick={() => talk.setLiveAudioMode(isEarpiece ? 'speaker' : 'earpiece')}
                class={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2 text-[11px] font-bold transition ${isEarpiece ? 'bg-emerald-600 text-white' : 'bg-blue-600 text-white'}`}
                title={isEarpiece ? '스피커 모드로 전환' : '수화기(전화) 모드로 전환'}
              >
                <TalkIcons name={isEarpiece ? 'phone' : 'volume'} size={11} />
                <span>{isEarpiece ? '수화기' : '스피커'}</span>
                <span class="font-mono text-[10px] opacity-85">{fmtCallDur(talk.liveAudioStartedAt, callClockNow)}</span>
              </button>
            {/if}
            {#if showLiveMatrix && !myOutgoingLive && roomLivePeers.length === 0}
              <button
                type="button"
                onclick={() => { showLiveMatrix = false; }}
                class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-slate-400 hover:bg-slate-200/70"
                aria-label="닫기"
              >
                <TalkIcons name="close" size={12} />
              </button>
            {/if}
          </div>
        </div>

        <!-- Row 2: Per-Person Signal SUB Enables (Select Video / Voice / GPS Independently Per Person!) -->
        {#if roomLivePeers.length > 0}
          <div class="gt-hairline-t space-y-1 pt-1.5">
            <div class="flex items-center justify-between">
              <span class="text-[10.5px] font-bold text-slate-400">참여자 수신 선택 ({roomLivePeers.length}명)</span>
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  onclick={() => talk.setAllPeersSignal(room.id, true)}
                  class="cursor-pointer rounded-md bg-blue-50 px-1.5 py-0.5 text-[10.5px] font-bold text-blue-700 hover:bg-blue-100"
                >전체 켜기</button>
                <button
                  type="button"
                  onclick={() => talk.setAllPeersSignal(room.id, false)}
                  class="cursor-pointer rounded-md bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-slate-500 hover:bg-slate-200"
                >전체 끄기</button>
              </div>
            </div>
            {#each roomLivePeers as p (p.senderId)}
              <div class="flex items-center justify-between gap-2 rounded-xl bg-white px-2.5 py-1.5" style="border: var(--gt-px) solid var(--gt-line);">
                <div class="flex min-w-0 items-center gap-1.5">
                  <span class={`h-2 w-2 shrink-0 rounded-full ${p.pubAud && p.voiceLevel > 0.12 ? 'animate-pulse bg-emerald-500' : (p.pubCam || p.pubAud || p.pubGps) ? 'bg-blue-500' : 'bg-slate-300'}`}></span>
                  <span class="truncate text-[12px] font-bold text-slate-700">{p.senderName}</span>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onclick={() => talk.togglePeerSignal(room.id, p.senderId, 'cam')}
                    class={`inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-full px-2 text-[11px] font-bold transition ${p.subCam ? 'bg-rose-500 text-white' : p.pubCam ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-400'}`}
                  >
                    {#if p.pubCam && !p.subCam}<span class="h-1.5 w-1.5 rounded-full bg-rose-500"></span>{/if}
                    <span>영상</span>
                  </button>
                  <button
                    type="button"
                    onclick={() => talk.togglePeerSignal(room.id, p.senderId, 'aud')}
                    class={`inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-full px-2 text-[11px] font-bold transition ${p.subAud ? 'bg-emerald-600 text-white' : p.pubAud ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-400'}`}
                  >
                    {#if p.pubAud && !p.subAud}<span class="h-1.5 w-1.5 rounded-full bg-emerald-500"></span>{/if}
                    <span>음성</span>
                  </button>
                  <button
                    type="button"
                    onclick={() => talk.togglePeerSignal(room.id, p.senderId, 'gps')}
                    class={`inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-full px-2 text-[11px] font-bold transition ${p.subGps ? 'bg-sky-600 text-white' : p.pubGps ? 'bg-sky-50 text-sky-700' : 'bg-slate-100 text-slate-400'}`}
                  >
                    {#if p.pubGps && !p.subGps}<span class="h-1.5 w-1.5 rounded-full bg-sky-500"></span>{/if}
                    <span>GPS</span>
                  </button>
                </div>
              </div>
            {/each}
          </div>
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

    <!-- Seamless Integrated Rising Chat Curtain (Zero Splitter Bar — 120Hz Ruckig+acados GPU Curtain!) -->
    <div bind:this={splitContainerEl} class="relative min-h-0 flex-1 overflow-hidden bg-[var(--gt-surface)]">
      <!-- Backdrop Layer (z-10): Full-Height Wrapper (Zero Double-Clip on PhotoBgStage!) + Side-Swipe (사진/파일 <-> 메모장) -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="absolute inset-0 z-10 overflow-hidden"
        style="touch-action: pan-y;"
        onpointerdown={onTopStagePointerDown}
        onpointerup={onTopStagePointerUp}
        onpointercancel={() => { mouseSwipeStart = null; }}
        ontouchstart={onTopStageTouchStart}
        ontouchmove={onTopStageTouchMove}
        ontouchend={onTopStageTouchEnd}
        ontouchcancel={() => { touchSwipeStart = null; }}
      >
        {#if topPane === 'notepad'}
          <SelfNotepadStage
            roomId={room.id}
            heightPx={mediaHeightPx}
            {isSelfRoom}
            onSaveToPhone={(title, body) => talk.saveMemoTextFile(title, body)}
          />
        {:else}
          <PhotoBgStage
            roomId={room.id}
            heightPx={mediaHeightPx}
            {containerHeight}
            {mediaItems}
            topBg={room.topBg || null}
            onLongPressBg={() => openBgSheet('top')}
            onPickFile={() => {
              if (room && talk.openFastPhotoPicker(room.id)) return;
              talk.markExternalPicker();
              photoInputEl?.click();
            }}
          />
        {/if}

        {#if mediaHeightPx > 48}
          <!-- Ultra-Subtle Micro-Dot Swipe Indicator Positioned Just Above Curtain Rim (Media <-> Notepad) -->
          <div
            class="pointer-events-auto absolute left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 px-2 py-0.5"
            style={`top: ${Math.max(4, Math.round(mediaHeightPx - 16))}px;`}
          >
            <button
              type="button"
              onclick={() => setTopPane('media')}
              aria-label="파일"
              class={`h-1.5 cursor-pointer rounded-full transition-all ${topPane === 'media' ? 'w-3.5 bg-slate-500/80' : 'w-1.5 bg-slate-400/40'}`}
            ></button>
            <button
              type="button"
              onclick={() => setTopPane('notepad')}
              aria-label="메모장"
              class={`h-1.5 cursor-pointer rounded-full transition-all ${topPane === 'notepad' ? 'w-3.5 bg-amber-500/85' : 'w-1.5 bg-slate-400/40'}`}
            ></button>
          </div>
        {/if}
      </div>

      <!-- Rising Chat Curtain Layer (z-20): Dedicated 120Hz GPU Compositor Sheet (0.000px Bubble Shift on Drag!) -->
      <div class={`gt-gpu-curtain absolute inset-0 z-20 flex flex-col overflow-hidden transition-colors duration-300 ${isBleLive && !bottomBg ? 'gt-ble-room-aura' : ''}`} style={bottomBgStyle()}>
        {#if isPhotoBottom}
          <div class="pointer-events-none absolute inset-0 bg-white/45 backdrop-blur-[1px]"></div>
        {/if}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          bind:this={scrollEl}
          onpointerdown={onBottomBgPointerDown}
          onpointermove={onBottomBgPointerMove}
          onpointerup={cancelBottomBgPress}
          onpointercancel={cancelBottomBgPress}
          oncontextmenu={onBottomBgContextMenu}
          class="relative z-10 min-h-0 flex-1 overflow-y-auto px-4 sm:px-6"
        >
          <div
            class="flex min-h-full flex-col justify-end space-y-2.5 pb-4"
            style={`padding-top: ${Math.max(140, Math.round(containerHeight * 0.56))}px;`}
          >
            {#each textItems as m (m.id)}
              {@const sticker = findEmoticon(m.stickerId)}
              {@const noteCmds = isSelfRoom && !sticker ? extractShellCommands(m.text) : []}
              {@const hasTodoLines = isSelfRoom && !sticker && /^\s*[-*]\s*\[[\sxX]\]\s*/m.test(m.text)}
              <!-- Unified Commercial Chat Bubble Format (Identical for Normal Chats & My Memo AI Talk!) -->
              <div class={`gt-msg-row flex flex-col ${m.sender === 'me' ? 'items-end' : 'items-start'}`}>
                {#if m.sender === 'peer' && (multiPeer() || isSelfRoom) && m.senderName}
                  {#if isSelfRoom && m.senderName.startsWith('agy')}
                    <button
                      type="button"
                      onclick={() => handleCopyConvId(selfAgyConvId || m.senderName || '')}
                      class={`mb-1 inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-bold transition ${isDarkBottom ? 'text-sky-300 hover:bg-white/10' : 'text-sky-700 hover:bg-sky-50'}`}
                      title="대화 주체 세션 ID 복사"
                    >
                      <span class="h-1.5 w-1.5 rounded-full bg-sky-500"></span>
                      <span>{m.senderName}</span>
                    </button>
                  {:else}
                    <span class={`mb-1 px-1.5 text-[11px] font-medium ${isDarkBottom ? 'text-slate-300' : 'text-slate-400'}`}>{m.senderName}</span>
                  {/if}
                {/if}

                {#if sticker}
                  <div
                    class={`flex flex-col items-center rounded-3xl px-5 py-3.5 ${m.sender === 'me' ? (isBleLive ? 'gt-bubble-me-ble' : 'bg-[#eef4ff] text-slate-800') : 'bg-slate-100/80 text-slate-800'}`}
                    style={isBleLive && m.sender === 'me' ? '' : 'border: var(--gt-px) solid var(--gt-line);'}
                  >
                    <span class="text-[46px] leading-none">{sticker.glyph}</span>
                    <span class="mt-1.5 text-[14px] font-semibold tracking-tight">{sticker.caption}</span>
                  </div>
                {:else}
                  <!-- svelte-ignore a11y_no_static_element_interactions -->
                  <div
                    data-msg-bubble="1"
                    onpointerdown={(e) => onMsgPointerDown(e, m.id, m.text)}
                    onpointermove={onMsgPointerMove}
                    onpointerup={cancelMsgPress}
                    onpointercancel={cancelMsgPress}
                    oncontextmenu={(e) => onMsgContextMenu(e, m.id, m.text)}
                    style="-webkit-touch-callout: none;"
                    class={`gt-msg-text max-w-[84%] select-none px-3.5 py-2 whitespace-pre-wrap break-words ${m.sender === 'me' ? (isDarkBottom ? 'rounded-[18px_18px_6px_18px] bg-white text-slate-900' : isBleLive ? 'gt-bubble-me-ble' : 'gt-bubble-me') : (isPhotoBottom ? 'rounded-[18px_18px_18px_6px] bg-white/95 text-slate-800 shadow-sm' : isBleLive ? 'rounded-[18px_18px_18px_6px] bg-white/95 text-slate-800 shadow-[0_2px_10px_rgba(37,99,235,0.07)]' : 'gt-bubble-peer')}`}
                  >
                    {#if hasTodoLines}
                      <div class="space-y-1">
                        {#each m.text.split('\n') as rawLine, li}
                          {@const parsed = parseNoteLine(rawLine)}
                          {#if parsed.kind === 'todo' || parsed.kind === 'done'}
                            <button
                              type="button"
                              onclick={() => talk.toggleNoteCheckbox(room.id, m.id, li)}
                              class="flex w-full cursor-pointer items-start gap-2 text-left"
                            >
                              <span class={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[11px] font-bold transition ${parsed.kind === 'done' ? 'border-sky-500 bg-sky-500 text-white' : 'border-slate-300 bg-white'}`}>
                                {#if parsed.kind === 'done'}✓{/if}
                              </span>
                              <span class={`break-words ${parsed.kind === 'done' ? 'text-slate-400 line-through' : ''}`}>{parsed.body}</span>
                            </button>
                          {:else}
                            <div class="whitespace-pre-wrap break-words">{rawLine || '\u00A0'}</div>
                          {/if}
                        {/each}
                      </div>
                    {:else if m.trText && m.sender === 'peer' && m.trLang === talk.myLang}
                      <div>
                        {#each splitTextLinks(m.trText) as seg}
                          {#if seg.isUrl}
                            <a href={seg.text} target="_blank" rel="noopener noreferrer" class="break-all text-blue-600 underline decoration-blue-300 underline-offset-2">{seg.text}</a>
                          {:else}
                            {seg.text}
                          {/if}
                        {/each}
                      </div>
                      <div class="mt-1.5 flex items-center justify-between gap-2 border-t border-slate-200/80 pt-1 text-[0.82em] opacity-75">
                        <span class="min-w-0 break-words">{m.text}</span>
                        <button
                          type="button"
                          onclick={(e) => { e.stopPropagation(); talk.speakTranslatedText(m.text, room.peerLang || 'en'); }}
                          class="inline-flex h-5 shrink-0 cursor-pointer items-center gap-0.5 rounded bg-slate-100 px-1.5 text-[10.5px] font-bold text-slate-700 hover:bg-slate-200"
                        >
                          <TalkIcons name="volume" size={10} />
                          <span>듣기</span>
                        </button>
                      </div>
                    {:else}
                      {#each splitTextLinks(m.text) as seg}
                        {#if seg.isUrl}
                          <a
                            href={seg.text}
                            target="_blank"
                            rel="noopener noreferrer"
                            class={`break-all underline underline-offset-2 ${m.sender === 'me' && isBleLive && !isDarkBottom ? 'text-white decoration-white/75' : 'text-blue-600 decoration-blue-300'}`}
                          >{seg.text}</a>
                        {:else}
                          {seg.text}
                        {/if}
                      {/each}
                      {#if m.trText}
                        <div class={`mt-1.5 flex items-start justify-between gap-2 border-t pt-1 text-[0.84em] ${m.sender === 'me' && isBleLive && !isDarkBottom ? 'border-white/25 text-white/90' : 'border-slate-200/80 opacity-85'}`}>
                          <div class="min-w-0">
                            <span class="mr-1 font-mono text-[10px] font-bold uppercase opacity-70">{(m.trLang || '').split('-')[0]}</span>
                            <span>{m.trText}</span>
                          </div>
                          {#if isSelfRoom}
                            <button
                              type="button"
                              onclick={(e) => { e.stopPropagation(); talk.speakTranslatedText(m.trText || '', m.trLang); }}
                              class="inline-flex h-5 shrink-0 cursor-pointer items-center gap-0.5 rounded bg-white/80 px-1.5 text-[10.5px] font-bold text-indigo-700 hover:bg-indigo-100"
                            >
                              <TalkIcons name="volume" size={10} />
                              <span>듣기</span>
                            </button>
                          {/if}
                        </div>
                      {:else if m.trPending}
                        <div class="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600">
                          <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo-500"></span>
                          <span>번역 중...</span>
                        </div>
                      {/if}
                    {/if}
                  </div>
                {/if}
                <div class={`mt-1 flex items-center gap-1.5 px-1.5 text-[10.5px] font-medium ${isDarkBottom ? 'text-slate-400' : isPhotoBottom ? 'rounded-full bg-white/75 text-slate-600' : 'text-slate-400'}`}>
                  <span>{fmtTime(m.ts)}</span>
                  {#if isSelfRoom && noteCmds.length > 0}
                    <button
                      type="button"
                      onclick={() => runCommandInSelfTerminal(noteCmds[0])}
                      class="inline-flex h-5 cursor-pointer items-center gap-0.5 rounded-md bg-emerald-50 px-1.5 text-[10.5px] font-bold text-emerald-700 hover:bg-emerald-100"
                    >
                      <TalkIcons name="terminal" size={10} />
                      <span>실행</span>
                    </button>
                  {/if}
                  {#if m.sender === 'me' && !isSelfRoom}
                    {#if m.readBy && m.readBy.length > 0}
                      <span
                        class="font-bold text-blue-600"
                        title={`읽음: ${m.readBy.join(', ')}`}
                      >✓✓ {m.readBy.length > 1 ? `${m.readBy.length}명 읽음` : '읽음'}</span>
                    {:else if m.deliveredBy && m.deliveredBy.length > 0}
                      <span class="font-semibold text-sky-600" title={`수신: ${m.deliveredBy.join(', ')}`}>✓ 수신</span>
                    {:else if m.sendState === 'sending'}
                      <span class="animate-pulse opacity-65">전송중…</span>
                    {:else if m.sendState === 'failed'}
                      <button
                        type="button"
                        onclick={() => talk.retryFailedMessage(room.id, m.id)}
                        class="cursor-pointer rounded bg-rose-50 px-1.5 py-0.5 font-bold text-rose-600 transition hover:bg-rose-100 active:scale-95"
                      >전송실패 · 재전송</button>
                    {:else if m.sendState === 'local_ok'}
                      <span class="font-semibold text-teal-600">근거리전송</span>
                    {:else}
                      <span class="opacity-70">전송됨</span>
                    {/if}
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        </div>
      </div>

      <!-- Seamless Integrated Curtain Top Rim Handle (z-30, Zero Separate Bar!) -->
      <TalkSplitterBar
        bind:this={splitterRef}
        ratio={splitRatio}
        topPx={mediaHeightPx}
        {containerHeight}
        bleLive={isBleLive}
        surfaceColor={curtainLipColor}
        isDark={isDarkBottom}
        onChangeRatio={(r) => { splitRatio = r; }}
      />
    </div>

    {#if showLangSheet}
      <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/25 px-4 backdrop-blur-[1px]" onclick={(e) => e.target === e.currentTarget && (showLangSheet = false)}>
        <div class="gt-sheet w-full max-w-[292px] p-3.5">
          <div class="mb-2 flex items-center justify-between">
            <span class="text-[12.5px] font-bold text-slate-600">상대 언어 · 자동 번역</span>
            <button
              type="button"
              onclick={() => { showLangSheet = false; }}
              aria-label="닫기"
              class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-slate-400 hover:bg-slate-100"
            >
              <TalkIcons name="close" size={13} />
            </button>
          </div>
          <div class="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onclick={() => { talk.setRoomPeerLang(room.id, ''); showLangSheet = false; }}
              class={`flex h-9 cursor-pointer items-center justify-center rounded-xl text-[12.5px] font-bold transition ${!room.peerLang ? 'bg-[#111113] text-white' : 'bg-[var(--gt-surface)] text-slate-700 hover:bg-[var(--gt-surface-2)]'}`}
              style={!room.peerLang ? '' : 'border: var(--gt-px) solid var(--gt-line);'}
            >끄기</button>
            {#each TALK_PEER_LANGS.filter((l) => l.code !== talk.myLang) as lang (lang.code)}
              <button
                type="button"
                onclick={() => { talk.setRoomPeerLang(room.id, lang.code); showLangSheet = false; }}
                class={`flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl text-[12.5px] font-semibold transition ${room.peerLang === lang.code ? 'bg-indigo-600 text-white shadow-sm' : 'bg-[var(--gt-surface)] text-slate-700 hover:bg-[var(--gt-surface-2)]'}`}
                style={room.peerLang === lang.code ? '' : 'border: var(--gt-px) solid var(--gt-line);'}
              >
                <span>{lang.flag}</span>
                <span>{lang.label}</span>
              </button>
            {/each}
          </div>
          <p class="mt-2.5 text-center text-[10.5px] text-slate-400">설정한 방의 문장만 익명 번역 · 기본 꺼짐</p>
        </div>
      </div>
    {/if}

    {#if showRoomBackupSheet}
      <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/25 px-4 backdrop-blur-[1px]" onclick={(e) => e.target === e.currentTarget && (showRoomBackupSheet = false)}>
        <div class="gt-sheet w-full max-w-[292px] p-3.5">
          <div class="mb-2 flex items-center justify-between">
            <span class="text-[12.5px] font-bold text-slate-600">대화 기록 백업</span>
            <button
              type="button"
              onclick={() => { showRoomBackupSheet = false; roomBackupPass = ''; }}
              aria-label="닫기"
              class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-slate-400 hover:bg-slate-100"
            >
              <TalkIcons name="close" size={13} />
            </button>
          </div>
          <button
            type="button"
            onclick={() => { showRoomBackupSheet = false; talk.exportRoomText(room.id, false); }}
            class="flex h-9.5 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[var(--gt-surface)] text-[12.5px] font-bold text-slate-800 hover:bg-[var(--gt-surface-2)]"
            style="border: var(--gt-px) solid var(--gt-line-strong);"
          >
            <TalkIcons name="file" size={14} />
            <span>텍스트로 저장 (.txt)</span>
          </button>
          <div class="gt-hairline-t mt-3 pt-3">
            <div class="mb-1.5 text-[11px] font-bold text-slate-400">암호화 백업 (.gtbak · 복원 가능)</div>
            <input
              type="password"
              bind:value={roomBackupPass}
              placeholder="백업 암호 (4자 이상)"
              class="mb-2 w-full rounded-xl bg-[var(--gt-surface)] px-3 py-2 text-[13px] font-semibold text-slate-900 outline-none focus:bg-white"
              style="border: var(--gt-px) solid var(--gt-line-strong);"
            />
            <div class="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={roomBackupBusy || roomBackupPass.trim().length < 4}
                onclick={async () => {
                  roomBackupBusy = true;
                  const ok = await talk.exportEncryptedBackup(roomBackupPass, room.id, false);
                  roomBackupBusy = false;
                  if (ok) { showRoomBackupSheet = false; roomBackupPass = ''; }
                }}
                class="h-9 cursor-pointer rounded-xl bg-blue-600 text-[12.5px] font-bold text-white disabled:opacity-40"
              >저장</button>
              <button
                type="button"
                disabled={roomBackupBusy || roomBackupPass.trim().length < 4}
                onclick={async () => {
                  roomBackupBusy = true;
                  const ok = await talk.exportEncryptedBackup(roomBackupPass, room.id, true);
                  roomBackupBusy = false;
                  if (ok) { showRoomBackupSheet = false; roomBackupPass = ''; }
                }}
                class="h-9 cursor-pointer rounded-xl bg-[var(--gt-surface)] text-[12.5px] font-bold text-slate-800 disabled:opacity-40"
                style="border: var(--gt-px) solid var(--gt-line-strong);"
              >공유</button>
            </div>
          </div>
        </div>
      </div>
    {/if}

    {#if showBgSheet}
      <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/25 px-4 backdrop-blur-[1px]" onclick={(e) => e.target === e.currentTarget && (showBgSheet = false)}>
        <div class="gt-sheet w-full max-w-[276px] p-3.5">
          <div class="mb-2.5 flex items-center justify-between">
            <span class="text-[12px] font-bold text-slate-500">배경 변경</span>
            <button
              type="button"
              onclick={() => { showBgSheet = false; }}
              aria-label="닫기"
              class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-slate-400 hover:bg-slate-100"
            >
              <TalkIcons name="close" size={13} />
            </button>
          </div>
          <div class="mb-2.5 grid grid-cols-2 gap-1 rounded-xl bg-[var(--gt-surface)] p-1" style="border: var(--gt-px) solid var(--gt-line);">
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
          <div class="flex items-center justify-between gap-1.5 py-1.5">
            {#each ROOM_BG_PRESETS as p}
              {@const selected = (!p.color && !currentSlotBg) || (currentSlotBg?.kind === 'color' && currentSlotBg.value === p.color)}
              <button
                type="button"
                title={p.label}
                aria-label={`${bgEditSlot === 'top' ? '상단' : '하단'} 배경 ${p.label}`}
                onclick={() => { talk.setRoomBackgroundColor(room.id, bgEditSlot, p.color); showBgSheet = false; }}
                class={`h-8 w-8 cursor-pointer rounded-full transition active:scale-90 ${selected ? 'ring-2 ring-[#111113] ring-offset-2' : 'hover:scale-105'}`}
                style={`background-color: ${p.color || (bgEditSlot === 'top' ? '#f7f7f9' : '#ffffff')}; border: var(--gt-px) solid var(--gt-line-strong);`}
              ></button>
            {/each}
          </div>
          <button
            type="button"
            onclick={() => { showBgSheet = false; talk.markExternalPicker(); bgPhotoInputEl?.click(); }}
            class="mt-2.5 flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[var(--gt-surface)] text-[12.5px] font-semibold text-[#111113] transition hover:bg-[var(--gt-surface-2)]"
            style="border: var(--gt-px) solid var(--gt-line-strong);"
          >
            <TalkIcons name="photo" size={14} />
            <span>{bgEditSlot === 'top' ? '상단 사진 배경' : '하단 사진 배경'}</span>
          </button>
        </div>
      </div>
    {/if}

    {#if msgAction}
      <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/25 px-4 backdrop-blur-[1px]" onclick={(e) => e.target === e.currentTarget && (msgAction = null)}>
        {#if msgAction.mode === 'actions'}
          <div class="gt-sheet flex items-center gap-1.5 rounded-2xl p-2">
            <button
              type="button"
              onclick={() => { copyNoteText(msgAction!.text); msgAction = null; }}
              class="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl px-4 text-[13.5px] font-semibold text-slate-800 transition hover:bg-[var(--gt-surface)] active:scale-95"
            >
              <TalkIcons name="copy" size={15} />
              <span>복사</span>
            </button>
            <div class="h-5 w-px bg-slate-200"></div>
            <button
              type="button"
              onclick={() => { if (msgAction) msgAction = { ...msgAction, mode: 'font' }; }}
              class="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl px-4 text-[13.5px] font-semibold text-slate-800 transition hover:bg-[var(--gt-surface)] active:scale-95"
            >
              <span class="font-serif text-[15px] font-bold leading-none">가</span>
              <span>글꼴</span>
            </button>
            {#if isSelfRoom}
              <div class="h-5 w-px bg-slate-200"></div>
              <button
                type="button"
                onclick={() => { const mid = msgAction!.id; msgAction = null; talk.deleteMessage(room.id, mid); }}
                class="inline-flex h-10 cursor-pointer items-center gap-1 rounded-xl px-3.5 text-[13.5px] font-semibold text-rose-600 transition hover:bg-rose-50 active:scale-95"
              >삭제</button>
            {/if}
          </div>
        {:else}
          <div class="gt-sheet w-full max-w-[276px] p-3.5">
            <div class="mb-2 flex items-center justify-between">
              <span class="text-[12px] font-bold text-slate-500">이 방 글자 크기 · 글꼴</span>
              <div class="flex items-center gap-1.5">
                {#if hasCustomTypo}
                  <button
                    type="button"
                    onclick={() => talk.setRoomTypography(room.id, { fontScale: null, fontFamily: null })}
                    class="cursor-pointer rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-blue-600 hover:bg-blue-50"
                  >기본값</button>
                {/if}
                <button
                  type="button"
                  onclick={() => { msgAction = null; }}
                  aria-label="닫기"
                  class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-slate-400 hover:bg-slate-100"
                >
                  <TalkIcons name="close" size={13} />
                </button>
              </div>
            </div>
            <div class="mb-2.5 grid grid-cols-3 gap-1 rounded-xl bg-[var(--gt-surface)] p-1" style="border: var(--gt-px) solid var(--gt-line);">
              {#each [{ id: 'normal', lbl: '보통' }, { id: 'large', lbl: '크게' }, { id: 'xlarge', lbl: '아주 크게' }] as sz}
                <button
                  type="button"
                  onclick={() => talk.setRoomTypography(room.id, { fontScale: sz.id as FontScaleLevel })}
                  class={`h-7 cursor-pointer rounded-lg text-[11.5px] font-bold transition ${effFontScale === sz.id ? 'bg-white text-[#111113] shadow-[0_1px_2px_rgba(17,17,19,0.09)]' : 'text-zinc-500 hover:text-[#111113]'}`}
                >{sz.lbl}</button>
              {/each}
            </div>
            <div class="space-y-0.5">
              {#each COGNITIVE_FONTS as f}
                <button
                  type="button"
                  onclick={() => talk.setRoomTypography(room.id, { fontFamily: f.id })}
                  style={`font-family: ${f.family}; letter-spacing: ${f.letterSpacing};`}
                  class={`flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-left text-[13px] transition ${effFontFamily === f.id ? 'bg-[var(--gt-surface)] font-bold text-[#111113]' : 'text-zinc-600 hover:bg-[var(--gt-surface)]/60'}`}
                >
                  <span>{f.label}</span>
                  {#if effFontFamily === f.id}
                    <TalkIcons name="check" size={14} class="text-[#111113]" />
                  {/if}
                </button>
              {/each}
            </div>
          </div>
        {/if}
      </div>
    {/if}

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

    <!-- Commercial One-Hand Composer: Zero Bottom Gap + Staged Preview Tray + 0ms Isolated Input -->
    <div class={`${talk.isNativeApk ? '' : 'gt-safe-bottom'} gt-composer-bar gt-hairline-t shrink-0 bg-white px-2.5 py-1.5 sm:px-5`}>
      {#if stagedItems.length > 0}
        <div class="mb-2 flex items-center gap-2 overflow-x-auto pt-0.5 pb-0.5">
          {#each stagedItems as st (st.id)}
            {#if st.previewUrl}
              <div class="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-slate-100" style="border: var(--gt-px) solid var(--gt-line-strong);">
                <img src={st.previewUrl} alt={st.name} class="h-full w-full object-cover" />
                <button
                  type="button"
                  onclick={() => talk.removeStagedAttachment(st.id)}
                  aria-label="첨부 취소"
                  class="absolute right-0.5 top-0.5 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-xs"
                >
                  <TalkIcons name="close" size={10} />
                </button>
              </div>
            {:else}
              <div class="flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-[var(--gt-surface)] pl-2.5 pr-1.5 text-[12px] font-semibold text-slate-700" style="border: var(--gt-px) solid var(--gt-line-strong);">
                <TalkIcons name="file" size={14} class="text-slate-400" />
                <span class="max-w-[140px] truncate">{st.name}</span>
                <button
                  type="button"
                  onclick={() => talk.removeStagedAttachment(st.id)}
                  aria-label="첨부 취소"
                  class="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                >
                  <TalkIcons name="close" size={10} />
                </button>
              </div>
            {/if}
          {/each}
        </div>
      {/if}
      <div class="flex items-end gap-1.5">
        <button
          type="button"
          disabled={talk.fileSending}
          onpointerdown={triggerPhotoPickerFast}
          onclick={onAttachClick}
          aria-label="사진 보내기"
          class="flex h-[38px] w-[38px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--gt-surface)] text-slate-700 transition hover:bg-[var(--gt-surface-2)] active:scale-95 disabled:opacity-40"
          style="border: var(--gt-px) solid var(--gt-line-strong);"
        >
          <TalkIcons name="attach" size={18} />
        </button>

        <textarea
          bind:this={inputEl}
          rows="1"
          bind:value={draft}
          oninput={syncComposerHeight}
          onkeydown={handleKey}
          onpaste={handlePaste}
          spellcheck={false}
          autocomplete="off"
          autocapitalize="off"
          enterkeyhint="send"
          placeholder={stagedItems.length > 0 ? '메시지' : isSelfRoom ? (selfAiTool === 'agy' && selfAgyConvId ? `agy(${selfAgyConvId.slice(0, 8)})에게 말하기` : selfAiTool !== 'off' ? `${selfAiActiveLabel}에게 말하기` : '메모') : '메시지'}
          class="gt-composer-field gt-msg-text max-h-[148px] min-h-[38px] flex-1 resize-none overflow-y-hidden px-3.5 py-1.5 !leading-[1.42] text-slate-800 outline-none"
        ></textarea>

        <button
          type="button"
          tabindex="-1"
          onpointerdown={(e) => { if (canSend) e.preventDefault(); }}
          onmousedown={(e) => { if (canSend) e.preventDefault(); }}
          onclick={() => {
            if (canSend) {
              submit();
            } else {
              showEmoticons = !showEmoticons;
              if (showEmoticons) inputEl?.blur();
            }
          }}
          aria-label={canSend ? '전송' : '이모티콘'}
          class={`flex h-[38px] w-[38px] shrink-0 cursor-pointer items-center justify-center rounded-full transition active:scale-95 ${
            canSend
              ? (isBleLive ? 'gt-ble-send-btn hover:brightness-105' : 'bg-blue-600 text-white shadow-[0_2px_8px_rgba(37,99,235,0.24)] hover:bg-blue-500')
              : showEmoticons
                ? 'bg-slate-800 text-white'
                : 'bg-[var(--gt-surface)] text-slate-600 hover:bg-[var(--gt-surface-2)]'
          }`}
          style={canSend || showEmoticons ? '' : 'border: var(--gt-px) solid var(--gt-line-strong);'}
        >
          {#if canSend}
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
