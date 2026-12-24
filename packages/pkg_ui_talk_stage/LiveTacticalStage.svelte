<script lang="ts">
  // 1. IN: 4-Screen Direct P2P Video Conference Grid + Pure Map-Free GPS Coordinate Panel (ZERO External Map Tile Requests!)
  import { talk, type LivePeerLoc, type LivePeerState } from '../pkg_ui_talk_shell/talk_store.svelte';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';

  interface Props {
    roomId: string;
    heightPx?: number;
  }
  let { roomId, heightPx = 0 }: Props = $props();

  interface VideoTile {
    id: string;
    isSelf: boolean;
    label: string;
    dataUrl: string;
    speaking: boolean;
    peer?: LivePeerState;
  }

  interface GpsCardItem {
    id: string;
    isSelf: boolean;
    label: string;
    loc: LivePeerLoc;
    accent: string;
  }

  const PEER_ACCENTS = ['#EA580C', '#059669', '#7C3AED', '#E11D48'];

  let camPeers = $derived(talk.getRoomEnabledCamPeers(roomId));
  let gpsPeers = $derived(talk.getRoomEnabledGpsPeers(roomId));
  let selfCamActive = $derived(talk.liveCamSending && talk.liveRoomId === roomId);
  let selfGpsActive = $derived(talk.liveGpsSending && talk.liveRoomId === roomId);
  let selfAudActive = $derived(talk.liveAudioSending && talk.liveRoomId === roomId);
  let selfLoc = $derived(selfGpsActive ? talk.liveSelfLoc : null);
  let isLocalOnly = $derived(talk.isLiveLocalOnly(roomId));

  let videoTiles = $derived.by<VideoTile[]>(() => {
    const out: VideoTile[] = camPeers.map((p) => ({
      id: p.senderId,
      isSelf: false,
      label: p.senderName,
      dataUrl: p.frameDataUrl,
      speaking: p.subAud && p.pubAud && p.voiceLevel > 0.12,
      peer: p,
    }));
    if (selfCamActive && talk.liveSelfFrame && out.length < 4) {
      out.push({
        id: '__self__',
        isSelf: true,
        label: '나',
        dataUrl: talk.liveSelfFrame,
        speaking: selfAudActive && talk.liveSelfMicLevel > 0.12,
      });
    }
    return out;
  });

  let gpsItems = $derived.by<GpsCardItem[]>(() => {
    const out: GpsCardItem[] = [];
    gpsPeers.forEach((p, idx) => {
      if (p.loc) {
        out.push({
          id: p.senderId,
          isSelf: false,
          label: p.senderName,
          loc: p.loc,
          accent: PEER_ACCENTS[idx % PEER_ACCENTS.length],
        });
      }
    });
    if (selfLoc) {
      out.push({
        id: '__self__',
        isSelf: true,
        label: '내 위치',
        loc: selfLoc,
        accent: '#2563EB',
      });
    }
    return out;
  });

  let hasCam = $derived(videoTiles.length > 0 || selfCamActive);
  let hasGps = $derived(gpsItems.length > 0);
  let spotlightId = $state<string>('');
  let viewPref = $state<'cam' | 'gps'>('cam');
  let showGps = $derived(hasGps && (!hasCam || viewPref === 'gps'));

  let activeTiles = $derived.by(() => {
    if (!spotlightId) return videoTiles;
    const hit = videoTiles.find((t) => t.id === spotlightId);
    return hit ? [hit] : videoTiles;
  });

  // 2. CORE: Pure Local Haversine Math & Coordinate Formatting (0 External Requests)
  function haversineAndBearing(lat1: number, lon1: number, lat2: number, lon2: number): { distM: number; cardinal: string } {
    const R = 6371000;
    const toRad = (d: number) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    const distM = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const y = Math.sin(dLon) * Math.cos(toRad(lat2));
    const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) - Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
    const bearingDeg = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
    const dirs = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
    return { distM, cardinal: dirs[Math.round(bearingDeg / 45) % 8] };
  }

  function fmtDist(m: number): string {
    return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`;
  }

  function fmtCoord(loc: LivePeerLoc): string {
    return `${loc.lat.toFixed(6)}, ${loc.lon.toFixed(6)}`;
  }

  function fmtTime(ts: number): string {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
  }

  function copyCoords(item: GpsCardItem) {
    const text = fmtCoord(item.loc);
    navigator.clipboard?.writeText(text).catch(() => {});
    talk.showToast(`${item.label} 좌표 복사됨 (${text})`);
  }

  function openExternalMap(item: GpsCardItem) {
    const q = `${item.loc.lat.toFixed(6)},${item.loc.lon.toFixed(6)}`;
    window.open(`https://maps.google.com/?q=${encodeURIComponent(q)}`, '_blank', 'noopener,noreferrer');
  }
</script>

<!-- 3. OUT: Dynamic-Height 4-Screen P2P Video Grid & Map-Free Pure GPS Coordinates Panel -->
<div
  class="relative z-10 flex w-full shrink-0 flex-col overflow-hidden bg-slate-950 pb-[20px] text-white"
  style={heightPx > 0 ? `height: ${heightPx}px;` : 'height: 50%;'}
>
  {#if showGps}
    <div class="relative flex min-h-0 flex-1 flex-col overflow-y-auto bg-slate-50 px-3 py-2.5 text-slate-900">
      <div class="mb-2 flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5">
          <span class="h-2 w-2 animate-pulse rounded-full bg-emerald-500"></span>
          <span class="text-[12px] font-bold text-slate-800">실시간 GPS 좌표 (E2E · 외부 지도 요청 0건)</span>
        </div>
        <div class="flex items-center gap-1.5">
          {#if isLocalOnly}
            <span class="rounded-full bg-blue-50 px-2 py-0.5 text-[10.5px] font-bold text-blue-700">Wi-Fi 직결</span>
          {/if}
          {#if hasCam}
            <button
              type="button"
              onclick={() => { viewPref = 'cam'; }}
              class="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-slate-900 px-2.5 text-[11px] font-bold text-white"
            >
              <TalkIcons name="video" size={11} />
              <span>화상 ({videoTiles.length})</span>
            </button>
          {/if}
        </div>
      </div>

      <div class="flex flex-col gap-2">
        {#each gpsItems as item (item.id)}
          {@const vec = !item.isSelf && selfLoc ? haversineAndBearing(selfLoc.lat, selfLoc.lon, item.loc.lat, item.loc.lon) : null}
          <div class="rounded-2xl border border-slate-200/90 bg-white px-3.5 py-2.5 shadow-[0_2px_8px_rgba(15,23,42,0.04)]">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5">
                <span class="h-2.5 w-2.5 rounded-full" style={`background:${item.accent};`}></span>
                <span class="text-[13px] font-bold text-slate-900">{item.label}</span>
                {#if vec}
                  <span class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">{vec.cardinal} {fmtDist(vec.distM)}</span>
                {/if}
              </div>
              <span class="text-[11px] font-medium text-slate-400">±{Math.round(item.loc.acc)}m · {fmtTime(item.loc.ts)}</span>
            </div>

            <div class="mt-1.5 flex items-center justify-between gap-2">
              <code class="select-all font-mono text-[15px] font-bold tracking-tight text-slate-900">{fmtCoord(item.loc)}</code>
              <div class="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onclick={() => copyCoords(item)}
                  class="h-7 cursor-pointer rounded-lg bg-slate-100 px-2.5 text-[11.5px] font-bold text-slate-800 hover:bg-slate-200"
                >좌표 복사</button>
                <button
                  type="button"
                  onclick={() => openExternalMap(item)}
                  class="h-7 cursor-pointer rounded-lg bg-blue-600 px-2.5 text-[11.5px] font-bold text-white hover:bg-blue-700"
                >지도 열기</button>
              </div>
            </div>
          </div>
        {/each}
      </div>
    </div>
  {:else}
    <!-- 4-Screen Quad Video Conference Stage (1 / 2 / 3 / 4 Automatic Responsive Grid) -->
    <div class="relative min-h-0 flex-1 overflow-hidden bg-slate-950 p-1">
      <div class={`grid h-full w-full gap-1 ${activeTiles.length <= 1 ? 'grid-cols-1 grid-rows-1' : activeTiles.length === 2 ? 'grid-cols-2 grid-rows-1' : 'grid-cols-2 grid-rows-2'}`}>
        {#each activeTiles as tile (tile.id)}
          <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
          <div
            onclick={() => { spotlightId = spotlightId === tile.id ? '' : (videoTiles.length > 1 ? tile.id : ''); }}
            class={`relative min-h-0 min-w-0 cursor-pointer overflow-hidden rounded-xl bg-slate-900 ${tile.speaking ? 'ring-2 ring-emerald-400' : 'ring-1 ring-white/10'}`}
          >
            <img src={tile.dataUrl} alt={tile.label} class="h-full w-full object-cover" />
            <div class="pointer-events-none absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-full bg-black/58 px-2 py-0.5 text-[10.5px] font-bold text-white backdrop-blur-xs">
              <span class={`h-1.5 w-1.5 rounded-full ${tile.speaking ? 'animate-pulse bg-emerald-400' : 'bg-white/60'}`}></span>
              <span class="max-w-[90px] truncate">{tile.label}</span>
            </div>
            {#if !tile.isSelf && tile.peer}
              <div class="absolute right-1.5 top-1.5 flex items-center gap-1">
                {#if tile.peer.pubAud}
                  <button
                    type="button"
                    onclick={(e) => { e.stopPropagation(); talk.togglePeerSignal(roomId, tile.id, 'aud'); }}
                    class={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full backdrop-blur-md ${tile.peer.subAud ? 'bg-emerald-500/90 text-white' : 'bg-black/55 text-white/70'}`}
                    title={tile.peer.subAud ? '음성 끄기' : '음성 켜기'}
                  >
                    <TalkIcons name={tile.peer.subAud ? 'volume' : 'mic_off'} size={11} />
                  </button>
                {/if}
                <button
                  type="button"
                  onclick={(e) => { e.stopPropagation(); talk.togglePeerSignal(roomId, tile.id, 'cam'); if (spotlightId === tile.id) spotlightId = ''; }}
                  class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-black/55 text-white/80 backdrop-blur-md hover:bg-black/80"
                  title="이 사람 영상 끄기"
                >
                  <TalkIcons name="close" size={11} />
                </button>
              </div>
            {:else if tile.isSelf}
              <button
                type="button"
                onclick={(e) => { e.stopPropagation(); talk.flipLiveCamera(); }}
                aria-label="카메라 전환"
                class="absolute right-1.5 top-1.5 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md hover:bg-black/80"
              >
                <TalkIcons name="flip" size={12} />
              </button>
            {/if}
          </div>
        {/each}
      </div>

      <!-- Top-Left Pure GPS Coordinates Toggle + Local-Only Security Pill -->
      <div class="absolute left-2.5 top-2.5 flex items-center gap-1.5">
        {#if hasGps}
          <button
            type="button"
            onclick={() => { viewPref = 'gps'; }}
            class="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-sky-600/90 px-2.5 text-[11px] font-bold text-white shadow-sm backdrop-blur-md"
          >
            <TalkIcons name="pin" size={12} />
            <span>GPS 좌표</span>
          </button>
        {/if}
        {#if isLocalOnly}
          <span class="pointer-events-none inline-flex h-6 items-center rounded-full bg-emerald-600/85 px-2 text-[10px] font-bold text-white backdrop-blur-md">Wi-Fi 직결 · 외부 0B</span>
        {/if}
      </div>

      <!-- Floating Self PiP When 4 Peers Already Fill the 2x2 Quad Grid -->
      {#if camPeers.length >= 4 && selfCamActive && talk.liveSelfFrame}
        <button
          type="button"
          onclick={() => talk.flipLiveCamera()}
          class="absolute bottom-2.5 right-2.5 h-16 w-22 cursor-pointer overflow-hidden rounded-lg border border-white/40 bg-black shadow-lg"
          title="내 화면 (탭하면 카메라 전환)"
        >
          <img src={talk.liveSelfFrame} alt="내 화면" class="h-full w-full object-cover" />
        </button>
      {/if}
    </div>
  {/if}
</div>
