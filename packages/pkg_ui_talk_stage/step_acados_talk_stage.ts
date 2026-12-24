// GroundTalk v3.24.0 — 120Hz C11 WASM 3-State Singer CA-Kalman Observer + Dual Lead Compensator + Ruckig+acados MPC
// Direct 1:1 port of Ground Studio (`step_ui_kalman_observer.jl` -> C11 WASM + `gs_hw_clock_lead.c`):
//   1. Input Observer: 3-State Singer CA-Kalman [p_hat, v_hat, a_hat] + Mahalanobis spike gate (NIS > 36)
//   2. Drag Lead Compensator: Speed-gated 2nd-order OLED VSync lead (p + v*dt + 0.35*a*dt^2, 0.000px jitter at rest)
//   3. C2 Handoff: passes full (p_hat, v_hat, a_hat) directly into Ruckig+acados MPC on finger lift
//   4. Glide Lead Compensator: Monotonic-guarded OLED VSync presentation lead (0.000px overshoot, saves ~1 frame!)
import acadosWasmUrl from './gs_acados_ui.wasm?url';

interface AcadosWasmExports {
  memory: WebAssembly.Memory;
  gs_acados_ui_init(dtSec: number, aMax: number, jMax: number): number;
  gs_acados_ui_reset(): void;
  gs_acados_ui_set_mass(massKg: number): void;
  gs_acados_ui_set_limits?(vMax: number, aMax: number, jMax: number): void;
  gs_acados_ui_out_ptr(): number;
  gs_acados_ui_step(
    p0: number, v0: number, a0: number,
    targetP: number, targetV: number,
    pMin: number, pMax: number, dtSec: number
  ): number;
  gs_ui_obs_reset?(slot: number): void;
  gs_ui_obs_out_ptr?(): number;
  gs_ui_obs_step?(
    slot: number, zPx: number, dtSec: number, leadSec: number,
    pMin: number, pMax: number
  ): number;
  gs_predict_phase_lead_px?(
    pNext: number, vNext: number, aNext: number,
    targetP: number, dir: number, pMin: number, pMax: number, leadSec: number
  ): number;
}

export const TALK_SPLIT_V_MAX = 8000.0;
export const TALK_SPLIT_A_MAX = 62857.0;
export const TALK_SPLIT_J_MAX = 3800000.0;

// Pre-allocated C11 WASM observer channel indices (0-GC)
export const OBS_SLOT_CURTAIN_Y = 0;
export const OBS_SLOT_PAN_X = 1;
export const OBS_SLOT_PAN_Y = 2;
export const OBS_SLOT_PINCH_SCALE = 3;

let wasmExp: AcadosWasmExports | null = null;
let outView: Float64Array | null = null;
let obsOutView: Float64Array | null = null;
let bootStarted = false;

const outScratch = { p: 0, v: 0, a: 0, remSec: 0, backend: 'fallback' as 'acados_wasm' | 'fallback' };
const obsScratch = { pred: 0, p: 0, v: 0, a: 0, leadMs: 0, nis: 0, backend: 'fallback' as 'kalman_wasm' | 'fallback' };

// Pre-allocated 0-GC Singer CA-Kalman fallback slots (active only during first ~3ms before WASM finishes booting)
interface KalmanFbSlot {
  init: boolean; steps: number; consecOut: number;
  p: number; v: number; a: number;
  p00: number; p01: number; p02: number; p11: number; p12: number; p22: number;
}
const fbSlots: KalmanFbSlot[] = [0, 1, 2, 3].map(() => ({
  init: false, steps: 0, consecOut: 0,
  p: 0, v: 0, a: 0, p00: 1, p01: 0, p02: 0, p11: 2e5, p12: 0, p22: 1e7,
}));

export function init_acados_talk_stage(): void {
  if (bootStarted || typeof window === 'undefined' || typeof WebAssembly === 'undefined') return;
  bootStarted = true;
  (async () => {
    try {
      const resp = await fetch(acadosWasmUrl);
      if (!resp.ok) return;
      const buf = await resp.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(buf, {});
      const exp = instance.exports as unknown as AcadosWasmExports;
      if (typeof exp.gs_acados_ui_init !== 'function') return;
      if (exp.gs_acados_ui_init(1 / 120, TALK_SPLIT_A_MAX, TALK_SPLIT_J_MAX) !== 0) return;
      exp.gs_acados_ui_set_mass?.(0.35);
      exp.gs_acados_ui_set_limits?.(TALK_SPLIT_V_MAX, TALK_SPLIT_A_MAX, TALK_SPLIT_J_MAX);
      wasmExp = exp;
      outView = new Float64Array(exp.memory.buffer, exp.gs_acados_ui_out_ptr(), 8);
      if (typeof exp.gs_ui_obs_out_ptr === 'function') {
        obsOutView = new Float64Array(exp.memory.buffer, exp.gs_ui_obs_out_ptr(), 6);
      }
    } catch {
      // Deterministic 0-GC fallback remains active
    }
  })();
}

export function reset_acados_talk_stage(
  aMax = TALK_SPLIT_A_MAX,
  vMax = TALK_SPLIT_V_MAX,
  jMax = TALK_SPLIT_J_MAX
): void {
  if (!wasmExp) return;
  wasmExp.gs_acados_ui_reset();
  wasmExp.gs_acados_ui_set_mass?.(0.35);
  wasmExp.gs_acados_ui_set_limits?.(vMax, aMax, jMax);
}

export function step_acados_talk_stage(
  p0: number, v0: number, a0: number,
  targetP: number, pMin: number, pMax: number, dtSec: number
): typeof outScratch {
  const dt = Math.max(0.003, Math.min(0.033, dtSec));
  if (wasmExp && outView) {
    wasmExp.gs_acados_ui_step(p0, v0, a0, targetP, 0, pMin, pMax, dt);
    outScratch.p = Math.max(pMin, Math.min(pMax, outView[0]));
    outScratch.v = outView[1];
    outScratch.a = outView[2];
    outScratch.remSec = outView[6];
    outScratch.backend = 'acados_wasm';
    return outScratch;
  }
  const err = targetP - p0;
  const dist = Math.abs(err);
  if (dist < 0.35 && Math.abs(v0) < 12) {
    outScratch.p = targetP; outScratch.v = 0; outScratch.a = 0; outScratch.remSec = 0; outScratch.backend = 'fallback';
    return outScratch;
  }
  const dir = err >= 0 ? 1 : -1;
  const vMaxStop = Math.sqrt(2 * TALK_SPLIT_A_MAX * dist);
  const vNext = Math.min(TALK_SPLIT_V_MAX, vMaxStop) * dir;
  const pNext = Math.max(pMin, Math.min(pMax, p0 + vNext * dt));
  outScratch.p = pNext; outScratch.v = vNext; outScratch.a = (vNext - v0) / dt;
  outScratch.remSec = dist / Math.max(100, Math.abs(vNext)); outScratch.backend = 'fallback';
  return outScratch;
}

export function reset_kalman_observer_talk(slotId: number): void {
  const idx = slotId >= 0 && slotId < fbSlots.length ? slotId : 0;
  wasmExp?.gs_ui_obs_reset?.(idx);
  const s = fbSlots[idx];
  s.init = false; s.steps = 0; s.consecOut = 0;
  s.p = 0; s.v = 0; s.a = 0;
  s.p00 = 1; s.p01 = 0; s.p02 = 0; s.p11 = 2e5; s.p12 = 0; s.p22 = 1e7;
}

/**
 * Steps the 0-GC C11 WASM 3-State Singer CA-Kalman Observer + 2nd-Order OLED VSync Lead Compensator.
 * Returns pre-allocated scratch `{ pred, p, v, a, leadMs, nis, backend }` (0 B heap alloc).
 */
export function step_kalman_observer_talk(
  slotId: number, rawPx: number, dtSec: number, leadSec = 0.0072, pMin = -1e5, pMax = 1e5
): typeof obsScratch {
  const idx = slotId >= 0 && slotId < fbSlots.length ? slotId : 0;
  const dt = Math.max(0.0005, Math.min(0.05, dtSec));
  if (wasmExp?.gs_ui_obs_step && obsOutView) {
    const pred = wasmExp.gs_ui_obs_step(idx, rawPx, dt, leadSec, pMin, pMax);
    obsScratch.pred = pred;
    obsScratch.p = obsOutView[1];
    obsScratch.v = obsOutView[2];
    obsScratch.a = obsOutView[3];
    obsScratch.leadMs = obsOutView[4];
    obsScratch.nis = obsOutView[5];
    obsScratch.backend = 'kalman_wasm';
    return obsScratch;
  }
  // Exact 1:1 0-GC Singer CA-Kalman fallback before ~3ms WASM boot finishes
  const s = fbSlots[idx];
  const z = Math.max(pMin, Math.min(pMax, rawPx));
  if (!s.init) {
    s.init = true; s.steps = 1; s.consecOut = 0; s.p = z; s.v = 0; s.a = 0;
    s.p00 = 1; s.p01 = 0; s.p02 = 0; s.p11 = 2e5; s.p12 = 0; s.p22 = 1e7;
    obsScratch.pred = z; obsScratch.p = z; obsScratch.v = 0; obsScratch.a = 0;
    obsScratch.leadMs = 0; obsScratch.nis = 0; obsScratch.backend = 'fallback';
    return obsScratch;
  }
  if (s.steps === 1) {
    s.v = Math.max(-16000, Math.min(16000, (z - s.p) / dt));
    s.p = z; s.a = 0; s.steps = 2;
    obsScratch.pred = z; obsScratch.p = z; obsScratch.v = s.v; obsScratch.a = 0;
    obsScratch.leadMs = 0; obsScratch.nis = 0; obsScratch.backend = 'fallback';
    return obsScratch;
  }
  const dt2 = dt * dt, dt3 = dt2 * dt, dt4 = dt3 * dt, dt5 = dt4 * dt;
  const alphaA = Math.exp(-dt / 0.055);
  const pp = s.p + s.v * dt + 0.5 * s.a * dt2;
  const pv = s.v + s.a * dt;
  const pa = alphaA * s.a;
  const innov = z - pp;
  const absIn = Math.abs(innov);
  const man = Math.max(0, Math.min(1, (absIn - 1.2) / 10));
  const qj = 1.5e6 + (9.0e8 - 1.5e6) * man * man;
  const m00 = s.p00 + dt * s.p01 + 0.5 * dt2 * s.p02;
  const m01 = s.p01 + dt * s.p11 + 0.5 * dt2 * s.p12;
  const m02 = s.p02 + dt * s.p12 + 0.5 * dt2 * s.p22;
  const m11 = s.p11 + dt * s.p12;
  const m12 = s.p12 + dt * s.p22;
  const np00 = m00 + dt * m01 + 0.5 * dt2 * m02 + qj * (dt5 * 0.05);
  const np01 = m01 + dt * m11 + 0.5 * dt2 * m12 + qj * (dt4 * 0.125);
  const np02 = alphaA * m02 + qj * (dt3 / 6);
  const np11 = m11 + dt * m12 + qj * (dt3 / 3);
  const np12 = alphaA * m12 + qj * (dt2 * 0.5);
  const np22 = alphaA * alphaA * s.p22 + qj * dt;
  const rBase = 0.55;
  const nis = (innov * innov) / Math.max(1e-6, np00 + rBase);
  let rEff = rBase;
  if (s.steps >= 4 && nis > 36 && absIn > 18 && s.consecOut === 0) {
    rEff = rBase * (nis / 4); s.consecOut = 1;
  } else { s.consecOut = 0; }
  const sInv = 1 / Math.max(1e-6, np00 + rEff);
  const k0 = np00 * sInv, k1 = np01 * sInv, k2 = np02 * sInv;
  s.p = Math.max(pMin, Math.min(pMax, pp + k0 * innov));
  s.v = Math.max(-16000, Math.min(16000, pv + k1 * innov));
  s.a = Math.max(-16000, Math.min(16000, pa + k2 * innov));
  s.p00 = Math.max(1e-5, (1 - k0) * np00); s.p01 = (1 - k0) * np01; s.p02 = (1 - k0) * np02;
  s.p11 = Math.max(1e-4, np11 - k1 * np01); s.p12 = np12 - k1 * np02;
  s.p22 = Math.max(1e-3, np22 - k2 * np02); s.steps += 1;
  const vAbs = Math.abs(s.v);
  const gate = vAbs >= 205 ? 1 : (vAbs > 75 ? ((vAbs - 75) / 130) ** 2 * (3 - 2 * ((vAbs - 75) / 130)) : 0);
  const effLead = Math.max(0, Math.min(0.010, leadSec)) * gate;
  const shift = Math.max(-42, Math.min(42, s.v * effLead + 0.35 * s.a * effLead * effLead));
  const pred = Math.max(pMin, Math.min(pMax, s.p + shift));
  obsScratch.pred = pred; obsScratch.p = s.p; obsScratch.v = s.v; obsScratch.a = s.a;
  obsScratch.leadMs = effLead * 1000; obsScratch.nis = nis; obsScratch.backend = 'fallback';
  return obsScratch;
}

/**
 * Glide-Phase Lead Compensator: Monotonic-Guarded OLED VSync Presentation Lead (0.000px overshoot).
 */
export function predict_phase_lead_talk(
  pNext: number, vNext: number, aNext: number,
  targetP: number, dir: number, pMin: number, pMax: number, leadSec: number
): number {
  if (wasmExp?.gs_predict_phase_lead_px) {
    return wasmExp.gs_predict_phase_lead_px(pNext, vNext, aNext, targetP, dir, pMin, pMax, leadSec);
  }
  const pBase = Math.max(pMin, Math.min(pMax, pNext));
  const dtLead = Math.max(0, Math.min(0.010, leadSec));
  if (dtLead <= 1e-6 || Math.abs(vNext) < 25) return pBase;
  let pred = Math.max(pMin, Math.min(pMax, pBase + vNext * dtLead + 0.5 * aNext * dtLead * dtLead));
  if (dir > 0) {
    const hi = Math.min(targetP, pMax);
    if (pred < pBase) pred = pBase;
    if (pred > hi) pred = hi;
  } else if (dir < 0) {
    const lo = Math.max(targetP, pMin);
    if (pred > pBase) pred = pBase;
    if (pred < lo) pred = lo;
  }
  return pred;
}
