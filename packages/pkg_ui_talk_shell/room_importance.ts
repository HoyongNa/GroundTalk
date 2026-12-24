// 1. IN: Deterministic Room Importance Scorer (Read Interval Speed x Message Volume x Recency)
export interface RoomImportanceInput {
  isSelf?: boolean;
  updatedAt: number;
  unread: number;
  readIntervalsMs?: number[];
  messages: Array<{ ts: number; sender: 'me' | 'peer' }>;
}

// 2. CORE: Pure 0-GC-Friendly Importance Formula [0..100+]
export function computeRoomImportanceScore(room: RoomImportanceInput, nowTs = Date.now()): number {
  if (room.isSelf) return 1_000_000;

  // A. Read-Interval Responsiveness (shorter read interval -> much higher importance!)
  const samples = Array.isArray(room.readIntervalsMs) ? room.readIntervalsMs.filter((v) => Number.isFinite(v) && v >= 0) : [];
  let speedScore = 0.35; // neutral prior for brand-new rooms
  if (samples.length > 0) {
    const sorted = [...samples].sort((a, b) => a - b);
    const medianSec = sorted[Math.floor(sorted.length / 2)] / 1000;
    speedScore = 1 / (1 + medianSec / 180); // 30s -> 0.86, 3m -> 0.50, 30m -> 0.09
  }

  // B. Time-Weighted Message Volume (recent 24h x3, 7d x1.5, older x0.4)
  let weightedVol = 0;
  for (let i = 0; i < room.messages.length; i++) {
    const ageH = Math.max(0, (nowTs - room.messages[i].ts) / 3_600_000);
    weightedVol += ageH <= 24 ? 3.0 : ageH <= 168 ? 1.5 : 0.4;
  }
  const volumeScore = Math.min(1, Math.log1p(weightedVol) / Math.log1p(60));

  // C. Smooth Recency Decay (half-life ~25h) + Unread Attention Lift
  const lastTs = room.updatedAt || room.messages[room.messages.length - 1]?.ts || 0;
  const ageHours = lastTs > 0 ? Math.max(0, (nowTs - lastTs) / 3_600_000) : 720;
  const recencyScore = Math.exp(-ageHours / 36);
  const unreadBoost = room.unread > 0 ? Math.min(14, 5 + Math.log1p(room.unread) * 3.5) : 0;

  // 3. OUT: Composite Importance Score
  return 100 * (0.42 * speedScore + 0.36 * volumeScore + 0.22 * recencyScore) + unreadBoost;
}
