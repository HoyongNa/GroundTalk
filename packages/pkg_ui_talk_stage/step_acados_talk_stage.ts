// 120Hz Error-State Ruckig -> acados/HPIPM/BLASFEO WASM 0.35kg Photo Stage Splitter (0%..78%)
// Memory 5 Principles: Pre-alloc Float64Array, Zero-Copy WASM view, Fixed-Size, Direct-Write, Lease Epoch
import wasmUrl from './gs_acados_ui.wasm?url';

interface AcadosWasmExports {
  memory: WebAssembly.Memory;
  gs_acados_ui_init(dtSec: number, aMax: number, jMax: number): number;
  gs_acados_ui_reset(): void;
  gs_acados_ui_set_mass(massKg: number): void;
  gs_acados_ui_set_limits?(vMax: number, aMax: number, jMax: number): void;
  gs_acados_ui_out_ptr(): number;
  gs_acados_ui_step(p0: number, v0: number, a0: number, targetP: number, targetV: number, pMin: number, pMax: number, dtSec: number): number;
}

const SPLIT_V_MAX = 8000.0;
const SPLIT_A_MAX = 62857.0;
const SPLIT_J_MAX = 3800000.0;
export const STAGE_MIN_PCT = 0.0;
export const STAGE_MAX_PCT = 76.0;

let wasmExp: AcadosWasmExports | null = null;
let outView: Float64Array | null = null;
const kin = new Float64Array(3); // [p_scaled, v, a] 0-GC
let bootStarted = false;
let leaseEpoch = 0;

export async function init_acados_talk_stage(): Promise<boolean> {
  if (wasmExp && outView) return true;
  if (bootStarted) return Boolean(wasmExp);
  bootStarted = true;
  try {
    const res = await fetch(wasmUrl);
    if (!res.ok) return false;
    const { instance } = await WebAssembly.instantiate(await res.arrayBuffer(), {});
    const exp = instance.exports as unknown as AcadosWasmExports;
    if (typeof exp.gs_acados_ui_init !== 'function') return false;
    if (exp.gs_acados_ui_init(1 / 120, SPLIT_A_MAX, SPLIT_J_MAX) !== 0) return false;
    exp.gs_acados_ui_set_mass?.(0.35);
    exp.gs_acados_ui_set_limits?.(SPLIT_V_MAX, SPLIT_A_MAX, SPLIT_J_MAX);
    wasmExp = exp;
    outView = new Float64Array(exp.memory.buffer, exp.gs_acados_ui_out_ptr(), 12);
    return true;
  } catch {
    return false;
  }
}

export function reset_acados_talk_stage(pct: number, velPctPerSec = 0): number {
  leaseEpoch += 1;
  kin[0] = pct * 10.0;
  kin[1] = velPctPerSec * 10.0;
  kin[2] = 0;
  wasmExp?.gs_acados_ui_reset();
  wasmExp?.gs_acados_ui_set_limits?.(SPLIT_V_MAX, SPLIT_A_MAX, SPLIT_J_MAX);
  return leaseEpoch;
}

export function step_acados_talk_stage(curPct: number, targetPct: number, dtSec: number): number {
  const tgt = Math.max(STAGE_MIN_PCT, Math.min(STAGE_MAX_PCT, targetPct));
  const err = tgt - curPct;
  if (Math.abs(err) < 0.05) {
    kin[0] = tgt * 10.0;
    kin[1] = 0;
    kin[2] = 0;
    return tgt;
  }
  const dt = Math.min(0.032, Math.max(0.003, dtSec));
  let nextPct = curPct;
  if (wasmExp && outView) {
    wasmExp.gs_acados_ui_step(curPct * 10.0, kin[1], kin[2], tgt * 10.0, 0, STAGE_MIN_PCT * 10.0, STAGE_MAX_PCT * 10.0, dt);
    kin[0] = outView[0];
    kin[1] = outView[1];
    kin[2] = outView[2];
    nextPct = kin[0] / 10.0;
  } else {
    nextPct = curPct + err * (1 - Math.exp(-dt * 24));
  }
  // 1-frame OLED lead + strict monotonic lock (0.000px overshoot!)
  const leadDelta = Math.abs(kin[1]) > 35 ? (kin[1] * Math.min(0.0085, dt * 0.85)) / 10.0 : 0;
  const led = nextPct + leadDelta;
  const locked = err > 0 ? Math.min(tgt, Math.max(nextPct, led)) : Math.max(tgt, Math.min(nextPct, led));
  return Math.max(STAGE_MIN_PCT, Math.min(STAGE_MAX_PCT, locked));
}
