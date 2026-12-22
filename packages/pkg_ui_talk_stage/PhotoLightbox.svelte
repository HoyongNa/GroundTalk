<script lang="ts">
  // 1. IN: Commercial Full-Screen Interactive Photo Lightbox (Pinch-Zoom 1x..5x · Double-Tap · Save · Export)
  import { talk } from '../pkg_ui_talk_shell/talk_store.svelte';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';

  let item = $derived(talk.lightboxPhoto);
  let scale = $state(1);
  let panX = $state(0);
  let panY = $state(0);
  let lastTapAt = 0;

  let ptrs = new Map<number, { x: number; y: number }>();
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let basePanX = 0;
  let basePanY = 0;
  let pinchDist = 0;
  let pinchScale = 1;

  $effect(() => {
    void item?.dataUrl;
    scale = 1;
    panX = 0;
    panY = 0;
    ptrs.clear();
    dragging = false;
  });

  function onPointerDown(e: PointerEvent) {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 2) {
      const a = Array.from(ptrs.values());
      pinchDist = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) || 1;
      pinchScale = scale;
      dragging = false;
    } else if (ptrs.size === 1) {
      const now = Date.now();
      if (now - lastTapAt < 280) {
        if (scale > 1.15) { scale = 1; panX = 0; panY = 0; }
        else { scale = 2.5; panX = 0; panY = 0; }
        lastTapAt = 0;
        dragging = false;
        return;
      }
      lastTapAt = now;
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      basePanX = panX;
      basePanY = panY;
    }
  }

  function onPointerMove(e: PointerEvent) {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 2 && pinchDist > 0) {
      const a = Array.from(ptrs.values());
      const d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
      scale = Math.max(1, Math.min(5, pinchScale * (d / pinchDist)));
      if (scale <= 1.02) { panX = 0; panY = 0; }
      return;
    }
    if (!dragging || scale <= 1.02) return;
    const lim = 280 * scale;
    panX = Math.max(-lim, Math.min(lim, basePanX + (e.clientX - startX)));
    panY = Math.max(-lim, Math.min(lim, basePanY + (e.clientY - startY)));
  }

  function onPointerUp(e: PointerEvent) {
    ptrs.delete(e.pointerId);
    if (ptrs.size === 0) {
      dragging = false;
      pinchDist = 0;
    }
  }
</script>

<!-- 3. OUT: Pure Black Flagship Zoom Viewer -->
{#if item}
  <div class="fixed inset-0 z-50 flex flex-col bg-[#09090b] text-white select-none">
    <div class="gt-safe-top flex h-14 shrink-0 items-center justify-between px-4">
      <span class="truncate text-[13.5px] font-medium text-white/75">{item.file.name}</span>
      <button
        type="button"
        onclick={() => talk.closePhotoLightbox()}
        aria-label="닫기"
        class="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-white/12 text-white transition hover:bg-white/22"
      >
        <TalkIcons name="close" size={18} />
      </button>
    </div>

    <div
      role="application"
      aria-label="사진 크게 보기"
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={onPointerUp}
      onpointercancel={onPointerUp}
      class="relative flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden"
    >
      <img
        src={item.dataUrl}
        alt={item.file.name}
        draggable="false"
        style={`transform: translate3d(${panX}px, ${panY}px, 0) scale(${scale});`}
        class="max-h-full max-w-full object-contain will-change-transform pointer-events-none"
      />
    </div>

    <div class="gt-safe-bottom flex shrink-0 items-center justify-center gap-2.5 bg-[#09090b]/85 px-4 py-3.5 backdrop-blur">
      <button
        type="button"
        onclick={() => talk.saveReceivedFile(item.file)}
        class="inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-white/14 px-4 text-[14.5px] font-semibold text-white transition hover:bg-white/22 active:scale-95"
      >
        <TalkIcons name="download" size={16} />
        <span>저장</span>
      </button>
      <button
        type="button"
        onclick={() => talk.exportFile(item.file)}
        class="inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-white px-4 text-[14.5px] font-bold text-[#111113] transition hover:bg-zinc-200 active:scale-95"
      >
        <TalkIcons name="share" size={16} />
        <span>내보내기</span>
      </button>
    </div>
  </div>
{/if}
