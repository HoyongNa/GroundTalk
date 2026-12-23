<script lang="ts">
  // 1. IN: 1:1 Single-Room E2E Live Video Talk + 100% Offline Tactical GPS Radar (Top 50% Curtain)
  import { talk } from '../pkg_ui_talk_shell/talk_store.svelte';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';

  interface Props {
    roomId: string;
  }
  let { roomId }: Props = $props();

  let peerFrame = $derived(talk.livePeerFrame?.roomId === roomId ? talk.livePeerFrame : null);
  let peerLoc = $derived(talk.livePeerLoc?.roomId === roomId ? talk.livePeerLoc : null);
  let selfCamActive = $derived(talk.liveCamSending && talk.liveRoomId === roomId);
  let selfGpsActive = $derived(talk.liveGpsSending && talk.liveRoomId === roomId);
  let selfLoc = $derived(selfGpsActive ? talk.liveSelfLoc : null);

  function haversineAndBearing(lat1: number, lon1: number, lat2: number, lon2: number): { distM: number; bearingDeg: number; cardinal: string } {
    const R = 6371000;
    const toRad = (d: number) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    const distM = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const y = Math.sin(dLon) * Math.cos(toRad(lat2));
    const x =
      Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
      Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
    const bearingDeg = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
    const dirs = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
    const cardinal = dirs[Math.round(bearingDeg / 45) % 8];
    return { distM, bearingDeg, cardinal };
  }

  let vectorInfo = $derived.by(() => {
    if (!selfLoc || !peerLoc) return null;
    return haversineAndBearing(selfLoc.lat, selfLoc.lon, peerLoc.lat, peerLoc.lon);
  });

  let radarDot = $derived.by(() => {
    if (!vectorInfo) return { x: 50, y: 24 };
    const r = Math.min(34, Math.max(8, (Math.log10(Math.max(10, vectorInfo.distM)) - 1) * 12));
    const rad = ((vectorInfo.bearingDeg - 90) * Math.PI) / 180;
    return { x: 50 + r * Math.cos(rad), y: 50 + r * Math.sin(rad) };
  });

  function fmtDist(m: number): string {
    return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`;
  }

  function fmtCoord(v: number): string {
    return v.toFixed(5);
  }
</script>

<!-- 3. OUT: Top-Half Live E2E Video Talk + Offline GPS Tactical Radar -->
<div class="relative z-20 flex h-1/2 w-full flex-col overflow-hidden bg-slate-950/95 text-white">
  {#if peerFrame || selfCamActive}
    <!-- Primary Live Video Canvas (Peer Full Bleed, or Own Camera Preview When Only Sending) -->
    <div class="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-slate-950">
      {#if peerFrame}
        <img
          src={peerFrame.dataUrl}
          alt="실시간 카메라"
          class="h-full w-full object-contain"
        />
      {:else if talk.liveSelfFrame}
        <img
          src={talk.liveSelfFrame}
          alt="내 카메라 송출 중"
          class="h-full w-full object-contain opacity-90"
        />
      {:else}
        <div class="text-[12.5px] font-medium text-slate-400">카메라 연결 중...</div>
      {/if}

      <!-- Top-Left Live Status Pill -->
      <div class="absolute left-3 top-2.5 flex items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-md">
        <span class="h-2 w-2 animate-pulse rounded-full bg-rose-500"></span>
        <span>{peerFrame ? `${peerFrame.senderName} 실시간 영상` : '내 카메라 송출 중'}</span>
      </div>

      <!-- Top-Right Compact Controls (Flip Camera / Stop) -->
      <div class="absolute right-3 top-2.5 flex items-center gap-1.5">
        {#if selfCamActive}
          <button
            type="button"
            onclick={() => talk.flipLiveCamera()}
            aria-label="카메라 전환"
            class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md transition hover:bg-black/75 active:scale-95"
          >
            <TalkIcons name="flip" size={14} />
          </button>
        {/if}
        <button
          type="button"
          onclick={() => talk.stopAllLive(true)}
          class="h-7 cursor-pointer rounded-full bg-rose-600/90 px-2.5 text-[11px] font-bold text-white transition hover:bg-rose-500 active:scale-95"
        >종료</button>
      </div>

      <!-- Corner PiP Self Preview When Receiving Peer Video + Sending Simultaneously -->
      {#if peerFrame && selfCamActive && talk.liveSelfFrame}
        <div class="absolute bottom-2.5 right-3 h-20 w-28 overflow-hidden rounded-xl border border-white/25 bg-black shadow-lg">
          <img src={talk.liveSelfFrame} alt="내 화면" class="h-full w-full object-cover" />
        </div>
      {/if}
    </div>
  {:else}
    <!-- Pure Offline Tactical GPS Radar View (When GPS-Only Without Camera) -->
    <div class="relative flex min-h-0 flex-1 items-center justify-center gap-5 bg-gradient-to-b from-[#0b1526] to-[#10203a] px-5 py-3">
      <div class="relative h-28 w-28 shrink-0">
        <svg viewBox="0 0 100 100" class="h-full w-full">
          <circle cx="50" cy="50" r="44" fill="none" stroke="rgba(56,189,248,0.22)" stroke-width="1" />
          <circle cx="50" cy="50" r="28" fill="none" stroke="rgba(56,189,248,0.16)" stroke-width="1" />
          <circle cx="50" cy="50" r="12" fill="none" stroke="rgba(56,189,248,0.16)" stroke-width="1" />
          <line x1="50" y1="6" x2="50" y2="94" stroke="rgba(56,189,248,0.12)" stroke-width="0.8" />
          <line x1="6" y1="50" x2="94" y2="50" stroke="rgba(56,189,248,0.12)" stroke-width="0.8" />
          <circle cx="50" cy="50" r="3.2" fill="#ffffff" />
          {#if peerLoc}
            <line x1="50" y1="50" x2={radarDot.x} y2={radarDot.y} stroke="#38bdf8" stroke-width="1.3" stroke-dasharray="2 2" />
            <circle cx={radarDot.x} cy={radarDot.y} r="6.5" fill="rgba(56,189,248,0.28)" />
            <circle cx={radarDot.x} cy={radarDot.y} r="3.4" fill="#38bdf8" />
          {/if}
        </svg>
        <span class="absolute left-1/2 top-0.5 -translate-x-1/2 font-mono text-[9px] font-bold text-sky-300/80">N</span>
      </div>

      <div class="min-w-0 flex-1 space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="inline-flex items-center gap-1.5 text-[12px] font-bold text-sky-300">
            <span class="h-2 w-2 animate-pulse rounded-full bg-sky-400"></span>
            <span>실시간 위치 공유</span>
          </span>
          <button
            type="button"
            onclick={() => talk.stopAllLive(true)}
            class="h-6 cursor-pointer rounded-full bg-white/10 px-2.5 text-[11px] font-semibold text-white hover:bg-rose-600/90"
          >종료</button>
        </div>

        {#if vectorInfo}
          <div class="text-[20px] font-extrabold tracking-tight text-white">
            {vectorInfo.cardinal} {fmtDist(vectorInfo.distM)}
          </div>
        {:else if peerLoc}
          <div class="text-[15px] font-bold text-white">{peerLoc.senderName} 위치 수신 중</div>
        {:else}
          <div class="text-[14px] font-bold text-white">내 위치 송출 중</div>
        {/if}

        {#if peerLoc}
          <div class="font-mono text-[11px] text-sky-200/85">
            {fmtCoord(peerLoc.lat)}, {fmtCoord(peerLoc.lon)} (±{Math.round(peerLoc.acc)}m)
          </div>
          <a
            href={`geo:${peerLoc.lat},${peerLoc.lon}?q=${peerLoc.lat},${peerLoc.lon}`}
            class="inline-flex h-6 items-center gap-1 rounded-lg bg-sky-500/20 px-2 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/35"
          >
            <TalkIcons name="pin" size={11} />
            <span>지도에서 보기</span>
          </a>
        {:else if selfLoc}
          <div class="font-mono text-[11px] text-slate-300">
            내 좌표: {fmtCoord(selfLoc.lat)}, {fmtCoord(selfLoc.lon)} (±{Math.round(selfLoc.acc)}m)
          </div>
        {/if}
      </div>
    </div>
  {/if}

  <!-- Compact Bottom GPS Telemetry Strip When Both Camera AND GPS Are Active -->
  {#if (peerFrame || selfCamActive) && (peerLoc || selfLoc)}
    <div class="flex shrink-0 items-center justify-between gap-2 bg-slate-900/95 px-3 py-1.5 text-[11px] text-sky-200" style="border-top: 1px solid rgba(255,255,255,0.08);">
      <span class="flex min-w-0 items-center gap-1.5 truncate font-mono">
        <TalkIcons name="pin" size={12} class="shrink-0 text-sky-400" />
        {#if vectorInfo}
          <span class="font-sans font-bold text-white">{vectorInfo.cardinal} {fmtDist(vectorInfo.distM)}</span>
        {/if}
        {#if peerLoc}
          <span class="truncate">{fmtCoord(peerLoc.lat)}, {fmtCoord(peerLoc.lon)}</span>
        {:else if selfLoc}
          <span class="truncate">내 GPS {fmtCoord(selfLoc.lat)}, {fmtCoord(selfLoc.lon)}</span>
        {/if}
      </span>
      {#if peerLoc}
        <a
          href={`geo:${peerLoc.lat},${peerLoc.lon}?q=${peerLoc.lat},${peerLoc.lon}`}
          class="shrink-0 rounded-md bg-sky-500/25 px-2 py-0.5 font-sans text-[10.5px] font-semibold text-sky-200"
        >지도</a>
      {/if}
    </div>
  {/if}
</div>
