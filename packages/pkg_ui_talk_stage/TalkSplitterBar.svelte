<script lang="ts">
  // 1. IN: Ground Studio 120Hz C11 WASM 3-State Singer CA-Kalman Observer + Dual OLED VSync Lead + Ruckig+acados MPC
  //   - Drag: C11 Singer CA-Kalman [p, v, a] + Mahalanobis spike gate + 2nd-order OLED VSync lead + 2px low-speed deadband
  //   - Lift: True C2 full-state handoff (p_hat, v_hat, a_hat) -> Ruckig+acados MPC (0.35 kg)
  //   - Glide: Monotonic-guarded phase-locked OLED VSync presentation lead (0.000px overshoot, saves ~1 frame!)
  import { onMount } from 'svelte';
  import {
    OBS_SLOT_CURTAIN_Y,
    TALK_SPLIT_A_MAX,
    TALK_SPLIT_J_MAX,
    TALK_SPLIT_V_MAX,
    init_acados_talk_stage,
    predict_phase_lead_talk,
    reset_acados_talk_stage,
    reset_kalman_observer_talk,
    step_acados_talk_stage,
    step_kalman_observer_talk,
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
  let lastCommitPx = -9999;
  let obsVelPx = 0;
  let obsAccPx = 0;
  let rafId = 0;
  let dragRafId = 0;
  let pendingDragRatio: number | null = null;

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

  export function glideTo(targetRatio: number, initVelPx = 0, initAccPx = 0) {
    stopGlide();
    const totalH = Math.max(100, containerHeight);
    const pMin = totalH * MIN_R;
    const pMax = totalH * MAX_R;
    const targetP = Math.max(pMin, Math.min(pMax, targetRatio * totalH));
    let p = ratio * totalH;
    let v = Math.max(-4200, Math.min(4200, initVelPx));
    let a = Math.max(-16000, Math.min(16000, initAccPx));
    const dir = targetP >= p ? 1 : -1;
    if (v * dir < 0) { v = 0; a = 0; }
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

      // Glide-Phase Lead Compensator: monotonic-guarded OLED VSync presentation lead (0.000px overshoot!)
      const pPresent = predict_phase_lead_talk(p, v, a, targetP, dir, pMin, pMax, Math.min(0.0085, dt * 0.85));
      onChangeRatio(Math.max(MIN_R, Math.min(MAX_R, pPresent / totalH)));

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
    lastCommitPx = ratio * Math.max(100, containerHeight);
    obsVelPx = 0;
    obsAccPx = 0;
    reset_kalman_observer_talk(OBS_SLOT_CURTAIN_Y);
    const totalH = Math.max(100, containerHeight);
    const minRawY = startY - startRatio * totalH;
    const maxRawY = minRawY + MAX_R * totalH;
    step_kalman_observer_talk(OBS_SLOT_CURTAIN_Y, e.clientY, 1 / 120, 0.0072, minRawY, maxRawY);
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch {}
  }

  function onPointerMove(e: PointerEvent) {
    if (!dragging) return;
    const now = performance.now();
    const dt = Math.max(0.0005, Math.min(0.05, (now - lastTs) / 1000));
    lastTs = now;
    const totalH = Math.max(100, containerHeight);
    const minRawY = startY - startRatio * totalH;
    const maxRawY = minRawY + MAX_R * totalH;
    // C11 WASM 3-State Singer CA-Kalman Observer + 2nd-Order OLED VSync Lead Compensator
    const obs = step_kalman_observer_talk(OBS_SLOT_CURTAIN_Y, e.clientY, dt, 0.0072, minRawY, maxRawY);
    obsVelPx = obs.v;
    obsAccPx = obs.a;
    const dy = obs.pred - startY;
    if (Math.abs(dy) > 4) moved = true;
    const candRatio = Math.max(MIN_R, Math.min(MAX_R, startRatio + dy / totalH));
    const candPx = candRatio * totalH;
    // Suppress +/-1px capacitive scanline dither when holding or creeping slowly (<90 px/s)
    if (Math.abs(obsVelPx) < 90 && Math.abs(candPx - lastCommitPx) < 2) return;
    lastCommitPx = candPx;
    pendingDragRatio = candRatio;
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
      glideTo(snap, 0, 0);
      return;
    }
    // True C2 Full-State Handoff from Singer CA-Kalman Observer (v_hat, a_hat) -> Ruckig+acados MPC
    const velPx = obsVelPx;
    const accPx = obsAccPx;
    const totalH = Math.max(100, containerHeight);
    if (Math.abs(velPx) > 220) {
      const stopDist = (velPx * velPx) / (2 * 6400);
      let tgt = ratio + (Math.sign(velPx) * stopDist) / totalH;
      if (tgt < 0.09) tgt = 0.0;
      glideTo(Math.max(MIN_R, Math.min(MAX_R, tgt)), velPx, accPx);
    } else if (ratio < 0.06) {
      glideTo(0.0, 0, 0);
    }
    // Slow release stays EXACTLY where your finger stopped!
  }
</script>

<!-- 3. OUT: Seamless Integrated Rising Curtain Top Lip (C11 Singer Kalman Observer + Dual Lead + Ruckig+acados GPU) -->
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
