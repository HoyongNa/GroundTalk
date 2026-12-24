<script lang="ts">
  // 1. IN: Genuine Ground Studio 120Hz Error-State Ruckig+acados WASM 0.35kg Precision Splitter
  // Direct 1:1 physics port: Pixel-space p/v/a, 1-Euro anti-jitter + 1-frame OLED lead,
  // 8-slot 55ms takeoff velocity ring, physical v^2/(2*6400) stopping distance, exact finger-stop stay, 0.000px overshoot!
  import { onMount } from 'svelte';
  import {
    TALK_SPLIT_A_MAX,
    TALK_SPLIT_J_MAX,
    TALK_SPLIT_V_MAX,
    init_acados_talk_stage,
    reset_acados_talk_stage,
    step_acados_talk_stage,
    step_one_euro_talk,
    type OneEuroSlot,
  } from './step_acados_talk_stage';

  interface Props {
    ratio: number;
    topPx: number;
    containerHeight: number;
    bleLive?: boolean;
    surfaceColor?: string;
    isDark?: boolean;
    onChangeRatio: (next: number) => void;
  }
  let { ratio, topPx, containerHeight, bleLive = false, surfaceColor = '#ffffff', isDark = false, onChangeRatio }: Props = $props();

  let dragging = $state(false);
  let startY = 0;
  let startRatio = 0.5;
  let moved = false;
  let lastTs = 0;
  let rafId = 0;
  let dragRafId = 0;
  let pendingDragRatio: number | null = null;
  const ringY = new Float64Array(8);
  const ringT = new Float64Array(8);
  let ringHead = 0;
  let ringCount = 0;
  const euroSlot: OneEuroSlot = { xHat: 0, dxHat: 0, init: false };

  const MIN_R = 0.0;
  const MAX_R = 0.86;

  onMount(() => {
    init_acados_talk_stage();
    return () => stopGlide();
  });

  function stopGlide() {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (dragRafId) { cancelAnimationFrame(dragRafId); dragRafId = 0; }
    pendingDragRatio = null;
  }

  export function glideTo(targetRatio: number, initVelPx = 0) {
    stopGlide();
    const totalH = Math.max(100, containerHeight);
    const pMin = totalH * MIN_R;
    const pMax = totalH * MAX_R;
    const targetP = Math.max(pMin, Math.min(pMax, targetRatio * totalH));
    let p = ratio * totalH;
    let v = Math.max(-4200, Math.min(4200, initVelPx));
    let a = 0;
    const dir = targetP >= p ? 1 : -1;
    if (v * dir < 0) v = 0;
    let prevTs = performance.now();
    let frames = 0;

    reset_acados_talk_stage(TALK_SPLIT_A_MAX, TALK_SPLIT_V_MAX, TALK_SPLIT_J_MAX);

    const tick = (now: number) => {
      const dt = Math.max(0.004, Math.min(0.033, (now - prevTs) / 1000));
      prevTs = now;
      frames += 1;
      const out = step_acados_talk_stage(p, v, a, targetP, pMin, pMax, dt);
      p = out.p;
      v = out.v;
      a = out.a;
      onChangeRatio(Math.max(MIN_R, Math.min(MAX_R, p / totalH)));

      // Strict monotonic convergence lock -> 0.000px overshoot & zero LTPO end-jitter
      const reached = (dir > 0 && p >= targetP - 0.4) || (dir < 0 && p <= targetP + 0.4);
      if (reached || (Math.abs(targetP - p) < 0.6 && Math.abs(v) < 18) || frames >= 64) {
        onChangeRatio(targetP / totalH);
        rafId = 0;
        return;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function onPointerDown(e: PointerEvent) {
    stopGlide();
    dragging = true;
    moved = false;
    startY = e.clientY;
    startRatio = ratio;
    lastTs = performance.now();
    euroSlot.init = false;
    ringHead = 0;
    ringCount = 1;
    ringY[0] = e.clientY;
    ringT[0] = lastTs;
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch {}
  }

  function onPointerMove(e: PointerEvent) {
    if (!dragging) return;
    const now = performance.now();
    const dt = Math.max(0.004, (now - lastTs) / 1000);
    lastTs = now;
    const filtY = step_one_euro_talk(euroSlot, e.clientY, dt);
    const dy = filtY - startY;
    if (Math.abs(dy) > 4) moved = true;
    const totalH = Math.max(100, containerHeight);
    pendingDragRatio = Math.max(MIN_R, Math.min(MAX_R, startRatio + dy / totalH));
    // VSync-coalesce 240Hz raw touch onto 120Hz frame boundary (zero duplicate Svelte updates per VSync!)
    if (!dragRafId) {
      dragRafId = requestAnimationFrame(() => {
        dragRafId = 0;
        if (pendingDragRatio !== null) {
          const next = pendingDragRatio;
          pendingDragRatio = null;
          onChangeRatio(next);
        }
      });
    }
    ringHead = (ringHead + 1) & 7;
    ringY[ringHead] = filtY;
    ringT[ringHead] = now;
    if (ringCount < 8) ringCount += 1;
  }

  function onPointerUp() {
    if (!dragging) return;
    dragging = false;
    if (dragRafId) {
      cancelAnimationFrame(dragRafId);
      dragRafId = 0;
    }
    if (pendingDragRatio !== null) {
      onChangeRatio(pendingDragRatio);
      pendingDragRatio = null;
    }
    if (!moved) {
      // 1-Tap clean 3-detent cycle: 50% -> 82% (full media/video) -> 0% (full chat) -> 50%
      const snap = ratio < 0.20 ? 0.50 : ratio < 0.66 ? 0.82 : 0.0;
      glideTo(snap, 0);
      return;
    }
    const now = performance.now();
    let oldestIdx = ringHead;
    for (let k = 1; k < ringCount; k++) {
      const idx = (ringHead - k + 8) & 7;
      if (now - ringT[idx] <= 55) oldestIdx = idx;
    }
    let velPx = 0;
    if (oldestIdx !== ringHead) {
      const dt = Math.max(0.012, (ringT[ringHead] - ringT[oldestIdx]) / 1000);
      velPx = (ringY[ringHead] - ringY[oldestIdx]) / dt;
    }
    const totalH = Math.max(100, containerHeight);
    if (Math.abs(velPx) > 220) {
      // Exact Ground Studio physical stopping distance v^2 / (2 * 6400)
      const stopDist = (velPx * velPx) / (2 * 6400);
      let tgt = ratio + (Math.sign(velPx) * stopDist) / totalH;
      if (tgt < 0.09) tgt = 0.0;
      glideTo(Math.max(MIN_R, Math.min(MAX_R, tgt)), velPx);
    } else if (ratio < 0.06) {
      glideTo(0.0, 0);
    }
    // Slow release stays EXACTLY where your finger stopped!
  }
</script>

<!-- 3. OUT: Seamless Integrated Rising Curtain Top Lip (Zero Splitter Bar, 120Hz Ruckig+acados GPU) -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  role="separator"
  aria-label="대화 커튼 높이 조절"
  style={`transform: translate3d(0, ${Math.round(topPx)}px, 0); background: ${topPx <= 2 ? 'transparent' : surfaceColor};`}
  class={`gt-curtain-lip ${topPx <= 2 ? 'at-top' : ''} ${bleLive ? 'ble-live' : ''} ${isDark ? 'is-dark' : ''} ${dragging ? 'dragging' : ''}`}
  onpointerdown={onPointerDown}
  onpointermove={onPointerMove}
  onpointerup={onPointerUp}
  onpointercancel={onPointerUp}
>
  <span class="gt-curtain-pill"></span>
</div>
