<script lang="ts">
  // 1. IN: Stationary-Curtain Top Media & File Stage (0.000px Movement on Splitter Drag!)
  import { tick } from 'svelte';
  import { talk, type RoomBgConfig, type TalkMessage } from '../pkg_ui_talk_shell/talk_store.svelte';
  import { sanitizeRoomBgConfig } from '../pkg_talk_webcrypto/talk_crypto';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';
  import LiveTacticalStage from './LiveTacticalStage.svelte';

  interface Props {
    roomId: string;
    heightPx: number;
    containerHeight: number;
    mediaItems: TalkMessage[];
    topBg?: RoomBgConfig | null;
    onPickFile: () => void;
    onLongPressBg?: () => void;
  }
  let { roomId, heightPx, containerHeight, mediaItems, topBg = null, onPickFile, onLongPressBg }: Props = $props();

  let bgPressTimer: ReturnType<typeof setTimeout> | null = null;
  let bgPressStart = { x: 0, y: 0 };

  function cancelTopBgPress() {
    if (bgPressTimer) { clearTimeout(bgPressTimer); bgPressTimer = null; }
  }

  function onTopBgPointerDown(e: PointerEvent) {
    if (!onLongPressBg || e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement | null)?.closest('button, a, img, input')) return;
    cancelTopBgPress();
    bgPressStart = { x: e.clientX, y: e.clientY };
    bgPressTimer = setTimeout(() => {
      bgPressTimer = null;
      try { navigator.vibrate?.(16); } catch {}
      onLongPressBg();
    }, 460);
  }

  function onTopBgPointerMove(e: PointerEvent) {
    if (!bgPressTimer) return;
    if (Math.hypot(e.clientX - bgPressStart.x, e.clientY - bgPressStart.y) > 10) {
      cancelTopBgPress();
    }
  }

  function onTopBgContextMenu(e: MouseEvent) {
    if (!onLongPressBg) return;
    if ((e.target as HTMLElement | null)?.closest('button, a, img, input')) return;
    e.preventDefault();
    cancelTopBgPress();
    onLongPressBg();
  }

  let hasLiveOverlay = $derived(
    !talk.isPcMirrorMode && (
      (talk.liveRoomId === roomId && (talk.liveCamSending || talk.liveGpsSending)) ||
      talk.getRoomEnabledCamPeers(roomId).length > 0 ||
      talk.getRoomEnabledGpsPeers(roomId).length > 0
    )
  );

  let scrollEl = $state<HTMLDivElement | null>(null);
  let safeTopBg = $derived(sanitizeRoomBgConfig(topBg));
  let isDarkBg = $derived(safeTopBg?.kind === 'color' && safeTopBg.value.toLowerCase() === '#18181b');
  let isPhotoBg = $derived(safeTopBg?.kind === 'photo' && Boolean(safeTopBg.value));
  // Pure GPU clip-path behind the rising bottom chat curtain (z-10, 0.000px reflow)
  let clipBottomPx = $derived(Math.max(0, containerHeight - Math.max(0, heightPx + 22)));
  let sectionStyle = $derived(() => {
    const clip = `clip-path: inset(0px 0px ${clipBottomPx}px 0px);`;
    const pe = heightPx <= 2 ? ' pointer-events: none;' : '';
    if (safeTopBg?.kind === 'color' && safeTopBg.value) return `${clip}${pe} background-color: ${safeTopBg.value};`;
    if (safeTopBg?.kind === 'photo' && safeTopBg.value) {
      return `${clip}${pe} background-image: url(${safeTopBg.value}); background-size: cover; background-position: center;`;
    }
    return `${clip}${pe}`;
  });

  $effect(() => {
    void mediaItems.length;
    tick().then(() => {
      if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
      requestAnimationFrame(() => {
        if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
      });
    });
  });

  function isApkFile(file: { name: string; mime: string }): boolean {
    return file.name.toLowerCase().endsWith('.apk') || file.mime === 'application/vnd.android.package-archive';
  }

  function formatBytes(n: number): string {
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  function fmtTime(ts: number): string {
    const d = new Date(ts);
    const h = d.getHours();
    const ampm = h < 12 ? '오전' : '오후';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${ampm} ${h12}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
</script>

<!-- 3. OUT: Backdrop Media, Files & Live Conference Stage Behind the Rising Chat Curtain (z-10) -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<section
  style={sectionStyle()}
  onpointerdown={onTopBgPointerDown}
  onpointermove={onTopBgPointerMove}
  onpointerup={cancelTopBgPress}
  onpointercancel={cancelTopBgPress}
  oncontextmenu={onTopBgContextMenu}
  class="gt-gpu-curtain absolute inset-0 z-10 flex select-none flex-col overflow-hidden bg-[var(--gt-surface)]"
>
  {#if isPhotoBg}
    <div class="pointer-events-none absolute inset-0 bg-white/38 backdrop-blur-[1px]"></div>
  {/if}

  {#if hasLiveOverlay}
    <LiveTacticalStage {roomId} heightPx={Math.max(120, Math.round(heightPx + 20))} />
  {:else if mediaItems.length === 0}
    <!-- Gently centered inside the revealed backdrop area above the rising chat curtain -->
    <div
      class="relative z-10 flex flex-col items-center justify-center gap-2.5 px-6 text-center"
      style={`height: ${Math.max(110, Math.round(heightPx))}px;`}
    >
      <div class="flex h-10 w-10 items-center justify-center rounded-2xl bg-white/95 text-slate-400" style="border: var(--gt-px) solid var(--gt-line-strong);">
        <TalkIcons name="photo" size={18} />
      </div>
      <div class={`text-[13px] font-medium tracking-tight ${isDarkBg ? 'text-slate-300' : isPhotoBg ? 'rounded-full bg-white/80 px-3 py-1 text-slate-700' : 'text-slate-400'}`}>
        보낸 사진과 파일이 여기에 정리됩니다
      </div>
      <button
        type="button"
        onclick={onPickFile}
        class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-white px-3.5 text-[12.5px] font-semibold text-slate-700 transition hover:bg-slate-50 active:scale-95"
        style="border: var(--gt-px) solid var(--gt-line-strong);"
      >
        <TalkIcons name="attach" size={13} />
        <span>사진 · 파일 올리기</span>
      </button>
    </div>
  {:else}
    <!-- Airy Top Count Bar -->
    <div class={`relative z-10 flex h-8 shrink-0 items-center justify-between px-4 ${isPhotoBg ? 'bg-white/75 backdrop-blur-sm' : ''}`} style="border-bottom: var(--gt-px) solid var(--gt-line);">
      <span class={`text-[11.5px] font-medium tracking-tight ${isDarkBg ? 'text-slate-400' : 'text-slate-400'}`}>
        사진 · 파일 <span class={`font-mono font-semibold ${isDarkBg ? 'text-white' : 'text-slate-700'}`}>{mediaItems.length}</span>
      </span>
      <button
        type="button"
        onclick={onPickFile}
        class={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-0.5 text-[12px] font-semibold transition ${isDarkBg ? 'text-slate-200 hover:bg-white/10' : 'text-slate-500 hover:bg-white hover:text-slate-800'}`}
      >
        <TalkIcons name="attach" size={13} />
        <span>추가</span>
      </button>
    </div>

    <!-- Fixed Full-Height Media Stream (Constant Bottom Padding Allows Reaching Last Item at 50% Split) -->
    <div
      bind:this={scrollEl}
      class="relative z-10 min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pt-3 sm:px-6"
      style={`padding-bottom: ${Math.max(120, Math.round(containerHeight * 0.54))}px;`}
    >
      {#each mediaItems as m (m.id)}
        {#if m.file}
          <div class={`flex flex-col ${m.sender === 'me' ? 'items-end' : 'items-start'}`}>
            {#if m.file.mime.startsWith('image/')}
              <button
                type="button"
                onclick={() => m.file && talk.openPhotoLightbox(m.file)}
                class="group relative max-w-[82%] cursor-pointer overflow-hidden rounded-2xl bg-white shadow-[0_2px_12px_rgba(15,23,42,0.05)] transition active:scale-[0.985]"
                style="border: var(--gt-px) solid var(--gt-line-strong);"
                title="눌러서 크게 보기"
              >
                <img
                  src={`data:${m.file.mime};base64,${m.file.dataB64}`}
                  alt={m.file.name}
                  class="max-h-[220px] w-full bg-slate-900/[0.02] object-contain"
                />
              </button>
            {:else}
              <div
                class={`flex w-full max-w-[296px] flex-col gap-2.5 rounded-2xl p-3.5 ${m.sender === 'me' ? 'bg-[#eef4ff] text-slate-800' : 'bg-white text-slate-800'}`}
                style="border: var(--gt-px) solid var(--gt-line-strong);"
              >
                <div class="flex items-center gap-2.5">
                  <div class={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${m.sender === 'me' ? 'bg-white text-blue-600' : 'bg-slate-100 text-slate-600'}`}>
                    <TalkIcons name="file" size={17} />
                  </div>
                  <div class="min-w-0 flex-1">
                    <div class="truncate text-[13.5px] font-semibold tracking-tight">{m.file.name}</div>
                    <div class="mt-0.5 font-mono text-[11px] text-slate-400">
                      {formatBytes(m.file.size)}
                    </div>
                  </div>
                </div>
                <div class="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onclick={() => m.file && talk.saveReceivedFile(m.file)}
                    class="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-white text-[12px] font-semibold text-slate-700 transition hover:bg-slate-50"
                    style="border: var(--gt-px) solid var(--gt-line-strong);"
                  >
                    <TalkIcons name="download" size={13} />
                    <span>저장</span>
                  </button>
                  <button
                    type="button"
                    onclick={() => m.file && talk.exportFile(m.file)}
                    class="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-slate-800 text-[12px] font-semibold text-white transition hover:bg-slate-700"
                  >
                    <TalkIcons name="share" size={13} />
                    <span>내보내기</span>
                  </button>
                </div>
              </div>
            {/if}
            <div class="mt-1 flex items-center gap-1.5 px-1 text-[10.5px] font-medium text-slate-400">
              <span>{m.sender === 'me' ? '나' : (m.senderName || '상대')} · {fmtTime(m.ts)}</span>
              {#if m.sender === 'me'}
                {#if m.readBy && m.readBy.length > 0}
                  <span class="font-bold text-blue-600">✓✓ 읽음</span>
                {:else if m.deliveredBy && m.deliveredBy.length > 0}
                  <span class="font-semibold text-sky-600">✓ 수신</span>
                {:else if m.sendState === 'sending'}
                  <span>전송중…</span>
                {:else if m.sendState === 'failed'}
                  <button
                    type="button"
                    onclick={() => talk.retryFailedMessage(roomId, m.id)}
                    class="cursor-pointer rounded bg-rose-50 px-1.5 py-0.5 font-bold text-rose-600 hover:bg-rose-100"
                  >재전송</button>
                {/if}
              {/if}
              <button
                type="button"
                onclick={() => talk.deleteMessage(roomId, m.id)}
                class="cursor-pointer rounded px-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                title="삭제"
              >×</button>
            </div>
          </div>
        {/if}
      {/each}
    </div>
  {/if}
</section>
