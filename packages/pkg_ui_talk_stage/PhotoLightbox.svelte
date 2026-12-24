<script lang="ts">
  // 1. IN: Commercial Full-Screen Interactive Photo Lightbox
  // 120Hz C11 WASM 3-State Singer CA-Kalman Observer + Dual OLED VSync Lead Compensator + Ruckig+acados Zoom
  import { talk } from '../pkg_ui_talk_shell/talk_store.svelte';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';
  import {
    OBS_SLOT_PAN_X,
    OBS_SLOT_PAN_Y,
    OBS_SLOT_PINCH_SCALE,
    init_acados_talk_stage,
    predict_phase_lead_talk,
    reset_acados_talk_stage,
    reset_kalman_observer_talk,
    step_acados_talk_stage,
    step_kalman_observer_talk,
  } from './step_acados_talk_stage';

  let item = $derived(talk.lightboxPhoto);
  let scale = $state(1);
  let panX = $state(0);
  let panY = $state(0);
  let lastTapAt = 0;
  let lastMoveTs = 0;
  let zoomRafId = 0;

  function stopZoomGlide() {
    if (zoomRafId) { cancelAnimationFrame(zoomRafId); zoomRafId = 0; }
  }

  function glideZoomTo(targetScale: number) {
    stopZoomGlide();
    init_acados_talk_stage();
    reset_acados_talk_stage(18000, 3200, 900000);
    let p = scale * 100;
    let v = 0;
    let a = 0;
    const targetP = targetScale * 100;
    const dir = targetP >= p ? 1 : -1;
    const startPanX = panX;
    const startPanY = panY;
    const totalDist = Math.max(1, Math.abs(targetP - p));
    let prevTs = performance.now();
    let frames = 0;
    const step = (now: number) => {
      const dt = Math.max(0.004, Math.min(0.033, (now - prevTs) / 1000));
      prevTs = now;
      frames += 1;
      const out = step_acados_talk_stage(p, v, a, targetP, 100, 500, dt);
      p = out.p; v = out.v; a = out.a;
      // Glide-Phase Lead Compensator: monotonic-guarded OLED VSync presentation lead (0.000px overshoot)
      const pLead = predict_phase_lead_talk(p, v, a, targetP, dir, 100, 500, Math.min(0.0085, dt * 0.85));
      scale = pLead / 100;
      const progress = Math.min(1, Math.abs(pLead - targetP) / totalDist);
      if (targetScale <= 1.05) {
        panX = startPanX * progress;
        panY = startPanY * progress;
      }
      if (Math.abs(targetP - p) < 0.8 || frames >= 48) {
        scale = targetScale;
        if (targetScale <= 1.05) { panX = 0; panY = 0; }
        zoomRafId = 0;
        return;
      }
      zoomRafId = requestAnimationFrame(step);
    };
    zoomRafId = requestAnimationFrame(step);
  }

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
    stopZoomGlide();
    scale = 1;
    panX = 0;
    panY = 0;
    ptrs.clear();
    dragging = false;
    return () => stopZoomGlide();
  });

  function onPointerDown(e: PointerEvent) {
    stopZoomGlide();
    init_acados_talk_stage();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    lastMoveTs = performance.now();
    if (ptrs.size === 2) {
      const a = Array.from(ptrs.values());
      pinchDist = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) || 1;
      pinchScale = scale;
      dragging = false;
      reset_kalman_observer_talk(OBS_SLOT_PINCH_SCALE);
      step_kalman_observer_talk(OBS_SLOT_PINCH_SCALE, scale * 100, 1 / 120, 0.0072, 100, 500);
    } else if (ptrs.size === 1) {
      const now = Date.now();
      if (now - lastTapAt < 280) {
        glideZoomTo(scale > 1.15 ? 1 : 2.5);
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
      const lim = 280 * scale;
      reset_kalman_observer_talk(OBS_SLOT_PAN_X);
      reset_kalman_observer_talk(OBS_SLOT_PAN_Y);
      step_kalman_observer_talk(OBS_SLOT_PAN_X, panX, 1 / 120, 0.0072, -lim, lim);
      step_kalman_observer_talk(OBS_SLOT_PAN_Y, panY, 1 / 120, 0.0072, -lim, lim);
    }
  }

  function onPointerMove(e: PointerEvent) {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = performance.now();
    const dt = Math.max(0.0005, Math.min(0.05, (now - lastMoveTs) / 1000));
    lastMoveTs = now;
    if (ptrs.size === 2 && pinchDist > 0) {
      const a = Array.from(ptrs.values());
      const d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
      const rawScalePct = Math.max(100, Math.min(500, pinchScale * (d / pinchDist) * 100));
      const obsS = step_kalman_observer_talk(OBS_SLOT_PINCH_SCALE, rawScalePct, dt, 0.0072, 100, 500);
      scale = obsS.pred / 100;
      if (scale <= 1.02) { panX = 0; panY = 0; }
      return;
    }
    if (!dragging || scale <= 1.02) return;
    const lim = 280 * scale;
    const rawPanX = Math.max(-lim, Math.min(lim, basePanX + (e.clientX - startX)));
    const rawPanY = Math.max(-lim, Math.min(lim, basePanY + (e.clientY - startY)));
    panX = step_kalman_observer_talk(OBS_SLOT_PAN_X, rawPanX, dt, 0.0072, -lim, lim).pred;
    panY = step_kalman_observer_talk(OBS_SLOT_PAN_Y, rawPanY, dt, 0.0072, -lim, lim).pred;
  }

  function onPointerUp(e: PointerEvent) {
    ptrs.delete(e.pointerId);
    if (ptrs.size === 0) {
      dragging = false;
      pinchDist = 0;
    }
  }
</script>

<!-- 3. OUT: Pure Black Flagship Zoom Viewer (GPU-Direct, Zero backdrop-filter Readback) -->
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

    <div class="gt-safe-bottom flex shrink-0 items-center justify-center gap-2.5 bg-[#09090b]/95 px-4 py-3.5">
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
