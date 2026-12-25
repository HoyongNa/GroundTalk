// 1. IN: GroundTalk v3.40.0 — Visual AI Progress Flow Summary Image Renderer (Canvas -> WebP)
import type { TalkFilePayload } from '../pkg_talk_webcrypto/talk_crypto';

export interface AiFlowSummaryInput {
  providerLabel: string;
  conversationId?: string;
  prompt: string;
  steps: string[];
  answer: string;
  durationSec?: number;
  ts?: number;
}

function cleanLine(raw: string): string {
  return String(raw || '')
    .replace(/```[\s\S]*?```/g, '[코드]')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/^[\s▸•\-*#]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number): string[] {
  const clean = String(text || '').replace(/\r/g, '').trim();
  if (!clean) return [];
  const out: string[] = [];
  const paragraphs = clean.split('\n').map((p) => p.trim()).filter(Boolean);
  for (const para of paragraphs) {
    let line = '';
    for (const ch of para) {
      const cand = line + ch;
      if (ctx.measureText(cand).width > maxW && line.length > 0) {
        out.push(line);
        line = ch;
        if (out.length >= maxLines) {
          out[maxLines - 1] = out[maxLines - 1].slice(0, -1) + '…';
          return out;
        }
      } else {
        line = cand;
      }
    }
    if (line) {
      out.push(line);
      if (out.length >= maxLines) {
        if (paragraphs.indexOf(para) < paragraphs.length - 1) {
          out[maxLines - 1] = out[maxLines - 1].slice(0, -1) + '…';
        }
        return out;
      }
    }
  }
  return out;
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function pickStepAccent(label: string): { bg: string; dot: string; fg: string } {
  if (label.includes('수정') || label.includes('작성')) {
    return { bg: '#fffbeb', dot: '#d97706', fg: '#92400e' };
  }
  if (label.includes('읽기') || label.includes('탐색') || label.includes('검색')) {
    return { bg: '#f0f9ff', dot: '#0284c7', fg: '#075985' };
  }
  if (label.includes('답변') || label.includes('완료') || label.includes('✓')) {
    return { bg: '#ecfdf5', dot: '#059669', fg: '#065f46' };
  }
  return { bg: '#f5f3ff', dot: '#7c3aed', fg: '#5b21b6' };
}

function selectFlowSteps(rawSteps: string[]): string[] {
  const cleaned = rawSteps
    .map(cleanLine)
    .filter((s) => s.length > 0 && !s.startsWith('세션 ID:'));
  if (cleaned.length === 0) return ['요청 분석 및 컨텍스트 확인', '최종 답변 생성 완료'];
  if (cleaned.length <= 6) return cleaned;
  const skipped = cleaned.length - 5;
  return [...cleaned.slice(0, 3), `… 중간 진행 ${skipped}단계 생략 …`, ...cleaned.slice(-2)];
}

function extractSummaryLines(answer: string): string {
  const lines = String(answer || '')
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => cleanLine(l))
    .filter((l) => l.length > 0 && !l.startsWith('[코드]'));
  return lines.slice(0, 6).join('\n') || '(답변 완료)';
}

function drawFlowArrow(ctx: CanvasRenderingContext2D, cx: number, y1: number, y2: number) {
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(cx, y1);
  ctx.lineTo(cx, y2 - 7);
  ctx.stroke();
  ctx.fillStyle = '#64748b';
  ctx.beginPath();
  ctx.moveTo(cx, y2);
  ctx.lineTo(cx - 6, y2 - 9);
  ctx.lineTo(cx + 6, y2 - 9);
  ctx.closePath();
  ctx.fill();
}

// 2. CORE: Render Crisp Swiss-White AI Progress Flow Diagram into TalkFilePayload
export function render_ai_flow_summary(input: AiFlowSummaryInput): TalkFilePayload | null {
  if (typeof document === 'undefined') return null;
  const W = 960;
  const PAD = 34;
  const INNER_W = W - PAD * 2;
  const FONT = "'Pretendard', 'IBM Plex Sans KR', 'Noto Sans KR', -apple-system, sans-serif";
  const MONO = "'JetBrains Mono', ui-monospace, monospace";

  const probe = document.createElement('canvas');
  probe.width = W;
  probe.height = 100;
  const pCtx = probe.getContext('2d');
  if (!pCtx) return null;

  pCtx.font = `600 24px ${FONT}`;
  const promptLines = wrapText(pCtx, cleanLine(input.prompt) || 'AI 요청', INNER_W - 56, 3);
  const flowSteps = selectFlowSteps(input.steps);
  pCtx.font = `500 22px ${FONT}`;
  const answerLines = wrapText(pCtx, extractSummaryLines(input.answer), INNER_W - 56, 5);

  const headerH = 92;
  const promptBoxH = 52 + Math.max(1, promptLines.length) * 34;
  const stepItemH = 52;
  const stepGap = 12;
  const flowBoxH = 58 + flowSteps.length * stepItemH + Math.max(0, flowSteps.length - 1) * stepGap + 18;
  const answerBoxH = 52 + Math.max(1, answerLines.length) * 32 + 12;
  const arrowH = 34;
  const footerH = 64;
  const totalH = Math.min(1680, PAD + headerH + 18 + promptBoxH + arrowH + flowBoxH + arrowH + answerBoxH + 22 + footerH + PAD);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = totalH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Background
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, W, totalH);

  // Main Card Shell
  roundRectPath(ctx, 16, 16, W - 32, totalH - 32, 28);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.stroke();

  let y = PAD + 4;
  const shortId = input.conversationId ? input.conversationId.slice(0, 8) : '';
  const ts = input.ts || Date.now();
  const d = new Date(ts);
  const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const durStr = typeof input.durationSec === 'number' && input.durationSec > 0 ? `${input.durationSec.toFixed(1)}s` : '';

  // Header Band
  roundRectPath(ctx, PAD, y, INNER_W, headerH, 20);
  ctx.fillStyle = '#0f172a';
  ctx.fill();

  ctx.fillStyle = '#38bdf8';
  ctx.beginPath();
  ctx.arc(PAD + 28, y + 34, 7, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = `700 26px ${FONT}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText('AI 진행 흐름 요약', PAD + 46, y + 43);

  ctx.font = `600 18px ${FONT}`;
  ctx.fillStyle = '#94a3b8';
  const subMeta = `${input.providerLabel}${durStr ? ` · ${durStr}` : ''} · ${input.steps.length || flowSteps.length}단계 · ${timeStr}`;
  ctx.fillText(subMeta, PAD + 46, y + 74);

  if (shortId) {
    const idLabel = `ID ${shortId}`;
    ctx.font = `700 20px ${MONO}`;
    const pillW = Math.min(260, ctx.measureText(idLabel).width + 32);
    roundRectPath(ctx, PAD + INNER_W - pillW - 18, y + 22, pillW, 46, 14);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText(idLabel, PAD + INNER_W - pillW - 2, y + 52);
  }
  y += headerH + 18;

  // Block 1: User Request
  roundRectPath(ctx, PAD, y, INNER_W, promptBoxH, 20);
  ctx.fillStyle = '#eff6ff';
  ctx.fill();
  ctx.strokeStyle = '#bfdbfe';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.font = `700 18px ${FONT}`;
  ctx.fillStyle = '#1d4ed8';
  ctx.fillText('01 요청', PAD + 24, y + 32);

  ctx.font = `600 24px ${FONT}`;
  ctx.fillStyle = '#0f172a';
  promptLines.forEach((ln, idx) => {
    ctx.fillText(ln, PAD + 24, y + 66 + idx * 34);
  });
  y += promptBoxH;

  drawFlowArrow(ctx, W / 2, y + 4, y + arrowH - 4);
  y += arrowH;

  // Block 2: Progress Pipeline
  roundRectPath(ctx, PAD, y, INNER_W, flowBoxH, 20);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.font = `700 18px ${FONT}`;
  ctx.fillStyle = '#475569';
  ctx.fillText(`02 진행 흐름 (${Math.max(input.steps.length, flowSteps.length)}단계)`, PAD + 24, y + 34);

  let sy = y + 52;
  flowSteps.forEach((st, idx) => {
    const acc = pickStepAccent(st);
    const ix = PAD + 22;
    const iw = INNER_W - 44;
    roundRectPath(ctx, ix, sy, iw, stepItemH, 14);
    ctx.fillStyle = acc.bg;
    ctx.fill();

    // Number circle
    ctx.fillStyle = acc.dot;
    ctx.beginPath();
    ctx.arc(ix + 24, sy + stepItemH / 2, 13, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = `700 15px ${MONO}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(String(idx + 1), ix + (idx + 1 >= 10 ? 15 : 19), sy + stepItemH / 2 + 5);

    ctx.font = `600 20px ${FONT}`;
    ctx.fillStyle = acc.fg;
    const clipped = wrapText(ctx, st, iw - 68, 1)[0] || st;
    ctx.fillText(clipped, ix + 50, sy + stepItemH / 2 + 7);

    if (idx < flowSteps.length - 1) {
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ix + 24, sy + stepItemH);
      ctx.lineTo(ix + 24, sy + stepItemH + stepGap);
      ctx.stroke();
    }
    sy += stepItemH + stepGap;
  });
  y += flowBoxH;

  drawFlowArrow(ctx, W / 2, y + 4, y + arrowH - 4);
  y += arrowH;

  // Block 3: Final Summary Result
  roundRectPath(ctx, PAD, y, INNER_W, answerBoxH, 20);
  ctx.fillStyle = '#ecfdf5';
  ctx.fill();
  ctx.strokeStyle = '#a7f3d0';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.font = `700 18px ${FONT}`;
  ctx.fillStyle = '#047857';
  ctx.fillText('03 요약 결과', PAD + 24, y + 32);

  ctx.font = `500 22px ${FONT}`;
  ctx.fillStyle = '#064e3b';
  answerLines.forEach((ln, idx) => {
    ctx.fillText(ln, PAD + 24, y + 66 + idx * 32);
  });
  y += answerBoxH + 20;

  // Footer Resume Bar
  roundRectPath(ctx, PAD, y, INNER_W, footerH, 16);
  ctx.fillStyle = '#f1f5f9';
  ctx.fill();
  ctx.font = `600 17px ${MONO}`;
  ctx.fillStyle = '#334155';
  const footTxt = input.conversationId
    ? `RESUME ID: ${input.conversationId}  ·  메모장 자동 준비됨`
    : `${input.providerLabel} 세션 요약 · 메모장에 다음 명령어 자동 준비됨`;
  const clippedFoot = wrapText(ctx, footTxt, INNER_W - 36, 1)[0] || footTxt;
  ctx.fillText(clippedFoot, PAD + 18, y + 38);

  // 3. OUT: Encode to Lightweight WebP (PNG fallback)
  const webp = canvas.toDataURL('image/webp', 0.88);
  const useWebp = webp.startsWith('data:image/webp');
  const dataUrl = useWebp ? webp : canvas.toDataURL('image/png');
  const mime = useWebp ? 'image/webp' : 'image/png';
  const ext = useWebp ? 'webp' : 'png';
  const dataB64 = dataUrl.split(',')[1] || '';
  if (!dataB64) return null;
  const size = Math.round((dataB64.length * 3) / 4);
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
  return {
    name: `AI_Flow_${shortId || input.providerLabel}_${stamp}.${ext}`,
    mime,
    size,
    dataB64,
  };
}
