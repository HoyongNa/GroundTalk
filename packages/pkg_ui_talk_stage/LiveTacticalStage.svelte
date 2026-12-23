<script lang="ts">
  // 1. IN: 4-Screen Direct P2P Video Conference Grid + Multi-Peer GroundBus Navigation Map (VWorld + OSM)
  import { onMount } from 'svelte';
  import { talk, type LivePeerState } from '../pkg_ui_talk_shell/talk_store.svelte';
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

  const PEER_PIN_COLORS = ['#EA580C', '#059669', '#7C3AED', '#E11D48'];

  let camPeers = $derived(talk.getRoomEnabledCamPeers(roomId));
  let gpsPeers = $derived(talk.getRoomEnabledGpsPeers(roomId));
  let selfCamActive = $derived(talk.liveCamSending && talk.liveRoomId === roomId);
  let selfGpsActive = $derived(talk.liveGpsSending && talk.liveRoomId === roomId);
  let selfAudActive = $derived(talk.liveAudioSending && talk.liveRoomId === roomId);
  let selfLoc = $derived(selfGpsActive ? talk.liveSelfLoc : null);

  let videoTiles = $derived.by<VideoTile[]>(() => {
    const out: VideoTile[] = camPeers.map((p) => ({
      id: p.senderId,
      isSelf: false,
      label: p.senderName,
      dataUrl: p.frameDataUrl,
      speaking: p.subAud && p.pubAud && p.voiceLevel > 0.12,
      peer: p,
    }));
    // Include self inside the 2x2 grid when <=3 peers; if 4 peers fill the quad grid, show self as floating PiP!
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

  let hasCam = $derived(videoTiles.length > 0 || selfCamActive);
  let hasGps = $derived(gpsPeers.length > 0 || Boolean(selfLoc));
  let spotlightId = $state<string>('');
  let viewPref = $state<'cam' | 'map'>('cam');
  let showMap = $derived(hasGps && (!hasCam || viewPref === 'map'));

  let activeTiles = $derived.by(() => {
    if (!spotlightId) return videoTiles;
    const hit = videoTiles.find((t) => t.id === spotlightId);
    return hit ? [hit] : videoTiles;
  });

  // GroundBus-Style 2D Mercator Dual-Tile Map Camera State (Korea VWorld Street/Bus-Stop + Global OSM)
  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let camLat = $state(37.5665);
  let camLon = $state(126.978);
  let camZoom = $state(16.0);
  let userPanned = $state(false);
  const tileCache = new Map<string, { img: HTMLImageElement; loaded: boolean }>();
  let drawRaf = 0;

  const pointers = new Map<number, { x: number; y: number }>();
  let lastPinchDist = 0;
  let lastPanX = 0;
  let lastPanY = 0;

  function isInsideKorea(lat: number, lon: number): boolean {
    return lat >= 33.0 && lat <= 38.9 && lon >= 124.5 && lon <= 131.2;
  }

  function mercatorProject(lat: number, lon: number, zoom: number): [number, number] {
    const scale = 256 * Math.pow(2, zoom);
    const x = ((lon + 180) / 360) * scale;
    const rad = (Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 180;
    const y = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * scale;
    return [x, y];
  }

  function mercatorUnproject(wx: number, wy: number, zoom: number): [number, number] {
    const scale = 256 * Math.pow(2, zoom);
    const lon = (wx / scale) * 360 - 180;
    const n = Math.PI - (2 * Math.PI * wy) / scale;
    const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
    return [lat, lon];
  }

  function isKoreaTile(z: number, tx: number, ty: number): boolean {
    const n = 1 << z;
    const lon = ((tx + 0.5) / n) * 360 - 180;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + 0.5)) / n))) * 180) / Math.PI;
    return isInsideKorea(lat, lon);
  }

  function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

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

  let primaryVector = $derived.by(() => {
    if (!selfLoc || gpsPeers.length === 0 || !gpsPeers[0].loc) return null;
    const v = haversineAndBearing(selfLoc.lat, selfLoc.lon, gpsPeers[0].loc.lat, gpsPeers[0].loc.lon);
    return { ...v, name: gpsPeers[0].senderName };
  });

  function fitCameraToPositions() {
    userPanned = false;
    const pts: Array<{ lat: number; lon: number }> = [];
    if (selfLoc) pts.push({ lat: selfLoc.lat, lon: selfLoc.lon });
    for (const p of gpsPeers) {
      if (p.loc) pts.push({ lat: p.loc.lat, lon: p.loc.lon });
    }
    if (pts.length === 0) return;
    if (pts.length === 1) {
      camLat = pts[0].lat;
      camLon = pts[0].lon;
      camZoom = 16.4;
    } else {
      let minLat = pts[0].lat, maxLat = pts[0].lat, minLon = pts[0].lon, maxLon = pts[0].lon;
      for (const pt of pts) {
        if (pt.lat < minLat) minLat = pt.lat;
        if (pt.lat > maxLat) maxLat = pt.lat;
        if (pt.lon < minLon) minLon = pt.lon;
        if (pt.lon > maxLon) maxLon = pt.lon;
      }
      camLat = (minLat + maxLat) / 2;
      camLon = (minLon + maxLon) / 2;
      const spanM = haversineAndBearing(minLat, minLon, maxLat, maxLon).distM;
      if (spanM < 120) camZoom = 17.0;
      else if (spanM < 350) camZoom = 16.2;
      else if (spanM < 900) camZoom = 15.2;
      else if (spanM < 2500) camZoom = 14.0;
      else if (spanM < 8000) camZoom = 12.6;
      else camZoom = 11.2;
    }
    scheduleDraw();
  }

  function scheduleDraw() {
    if (drawRaf) return;
    drawRaf = requestAnimationFrame(() => {
      drawRaf = 0;
      drawMap();
    });
  }

  function drawMap() {
    const canvas = canvasEl;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 2, 3);
    const tileScale = Math.min(2.0, Math.max(1.0, dpr / 1.45));
    const rect = canvas.getBoundingClientRect();
    const twPx = Math.max(1, Math.round(rect.width * dpr));
    const thPx = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== twPx || canvas.height !== thPx) {
      canvas.width = twPx;
      canvas.height = thPx;
    }
    if (canvas.width < 2 || canvas.height < 2) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    const cssW = canvas.width / dpr;
    const cssH = canvas.height / dpr;
    const halfW = cssW * 0.5;
    const halfH = cssH * 0.5;

    ctx.fillStyle = '#eef3f8';
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.05)';
    ctx.lineWidth = 1;
    for (let gx = (halfW % 32); gx < cssW; gx += 32) {
      ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, cssH); ctx.stroke();
    }
    for (let gy = (halfH % 32); gy < cssH; gy += 32) {
      ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(cssW, gy); ctx.stroke();
    }

    const [cwx, cwy] = mercatorProject(camLat, camLon, camZoom);
    const tz = Math.max(3, Math.min(18, Math.floor(camZoom)));
    const tpx = Math.pow(2, camZoom - tz) * 256 * tileScale;
    const maxTile = (1 << tz) - 1;
    const zf = Math.pow(2, tz - camZoom);
    const ctxIdx = (cwx * zf) / 256;
    const ctyIdx = (cwy * zf) / 256;
    const hx = Math.ceil(halfW / tpx) + 1;
    const hy = Math.ceil(halfH / tpx) + 1;

    const getTile = (z: number, tx: number, ty: number): HTMLImageElement | null => {
      const inKr = z >= 9 && isKoreaTile(z, tx, ty);
      const key = `${inKr ? 'kr' : 'gl'}_${z}_${tx}_${ty}`;
      let entry = tileCache.get(key);
      if (!entry) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        entry = { img, loaded: false };
        tileCache.set(key, entry);
        if (tileCache.size > 120) {
          const first = tileCache.keys().next().value;
          if (first) tileCache.delete(first);
        }
        img.onload = () => { entry!.loaded = true; scheduleDraw(); };
        img.src = inKr
          ? `https://xdworld.vworld.kr/2d/Base/service/${z}/${tx}/${ty}.png`
          : `https://tile.openstreetmap.org/${z}/${tx}/${ty}.png`;
      }
      return entry.loaded ? entry.img : null;
    };

    for (let ty = Math.max(0, Math.floor(ctyIdx) - hy); ty <= Math.min(maxTile, Math.floor(ctyIdx) + hy); ty++) {
      for (let txRaw = Math.floor(ctxIdx) - hx; txRaw <= Math.floor(ctxIdx) + hx; txRaw++) {
        const tx = ((txRaw % (maxTile + 1)) + (maxTile + 1)) % (maxTile + 1);
        const sx = halfW + (txRaw - ctxIdx) * tpx;
        const sy = halfH + (ty - ctyIdx) * tpx;
        const img = getTile(tz, tx, ty);
        if (img) ctx.drawImage(img, sx, sy, tpx + 0.6, tpx + 0.6);
      }
    }

    const toScreen = (lat: number, lon: number): [number, number] => {
      const [wx, wy] = mercatorProject(lat, lon, camZoom);
      return [halfW + (wx - cwx) * tileScale, halfH + (wy - cwy) * tileScale];
    };

    // Multi-peer dashed vector lines + colored pins
    gpsPeers.forEach((peer, idx) => {
      if (!peer.loc) return;
      const color = PEER_PIN_COLORS[idx % PEER_PIN_COLORS.length];
      const [px, py] = toScreen(peer.loc.lat, peer.loc.lon);
      if (selfLoc) {
        const [ux, uy] = toScreen(selfLoc.lat, selfLoc.lon);
        ctx.beginPath(); ctx.moveTo(ux, uy); ctx.lineTo(px, py);
        ctx.strokeStyle = 'rgba(255,255,255,0.88)'; ctx.lineWidth = 4.5; ctx.setLineDash([]); ctx.stroke();
        ctx.strokeStyle = color; ctx.lineWidth = 2.4; ctx.setLineDash([6, 5]); ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.fillStyle = `${color}33`; ctx.beginPath(); ctx.arc(px, py, 18, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = color; ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.arc(px, py, 8.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      const distTxt = selfLoc ? ` ${fmtDist(haversineAndBearing(selfLoc.lat, selfLoc.lon, peer.loc.lat, peer.loc.lon).distM)}` : '';
      const lbl = `${peer.senderName.slice(0, 8)}${distTxt}`;
      ctx.font = '700 10.5px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      const lw = ctx.measureText(lbl).width + 12;
      ctx.fillStyle = '#0F172A';
      roundRect(ctx, px - lw / 2, py - 33, lw, 19, 6);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(lbl, px, py - 20);
    });

    if (selfLoc) {
      const [ux, uy] = toScreen(selfLoc.lat, selfLoc.lon);
      ctx.fillStyle = 'rgba(37,99,235,0.20)'; ctx.beginPath(); ctx.arc(ux, uy, 17, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(ux, uy, 8, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#2563EB'; ctx.beginPath(); ctx.arc(ux, uy, 5.4, 0, Math.PI * 2); ctx.fill();
    }

    ctx.restore();
  }

  function onMapPointerDown(e: PointerEvent) {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      lastPanX = e.clientX;
      lastPanY = e.clientY;
    } else if (pointers.size === 2) {
      const pts = Array.from(pointers.values());
      lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
  }

  function onMapPointerMove(e: PointerEvent) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const dpr = Math.min(window.devicePixelRatio || 2, 3);
    const tileScale = Math.min(2.0, Math.max(1.0, dpr / 1.45));
    if (pointers.size === 1) {
      const dx = e.clientX - lastPanX;
      const dy = e.clientY - lastPanY;
      lastPanX = e.clientX;
      lastPanY = e.clientY;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        userPanned = true;
        const [cwx, cwy] = mercatorProject(camLat, camLon, camZoom);
        const [nLat, nLon] = mercatorUnproject(cwx - dx / tileScale, cwy - dy / tileScale, camZoom);
        camLat = nLat;
        camLon = nLon;
        scheduleDraw();
      }
    } else if (pointers.size === 2) {
      const pts = Array.from(pointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (lastPinchDist > 10 && dist > 10) {
        userPanned = true;
        camZoom = Math.max(9, Math.min(18, camZoom + Math.log2(dist / lastPinchDist)));
        scheduleDraw();
      }
      lastPinchDist = dist;
    }
  }

  function onMapPointerUp(e: PointerEvent) {
    pointers.delete(e.pointerId);
    if (pointers.size === 1) {
      const only = Array.from(pointers.values())[0];
      lastPanX = only.x;
      lastPanY = only.y;
    }
    lastPinchDist = 0;
  }

  $effect(() => {
    void selfLoc?.ts;
    void gpsPeers.map((p) => p.lastGpsTs).join(',');
    void showMap;
    void heightPx;
    if (showMap) {
      if (!userPanned) fitCameraToPositions();
      else scheduleDraw();
    }
  });

  onMount(() => {
    if (showMap) fitCameraToPositions();
    return () => { if (drawRaf) cancelAnimationFrame(drawRaf); };
  });
</script>

<!-- 3. OUT: Dynamic-Height 4-Screen P2P Conference Grid & Multi-Peer GroundBus Map Above Rising Curtain -->
<div
  class="relative z-10 flex w-full shrink-0 flex-col overflow-hidden bg-slate-950 pb-[20px] text-white"
  style={heightPx > 0 ? `height: ${heightPx}px;` : 'height: 50%;'}
>
  {#if showMap}
    <div class="relative min-h-0 flex-1 overflow-hidden bg-[#eef3f8]">
      <canvas
        bind:this={canvasEl}
        onpointerdown={onMapPointerDown}
        onpointermove={onMapPointerMove}
        onpointerup={onMapPointerUp}
        onpointercancel={onMapPointerUp}
        class="h-full w-full touch-none"
      ></canvas>

      <div class="pointer-events-none absolute left-2.5 top-2.5 flex items-center gap-1.5 rounded-full bg-white/92 px-2.5 py-1 text-[11.5px] font-bold text-slate-800 shadow-[0_2px_10px_rgba(15,23,42,0.12)] backdrop-blur-md">
        <span class="h-2 w-2 animate-pulse rounded-full bg-blue-600"></span>
        {#if gpsPeers.length > 1}
          <span>{gpsPeers.length}명 위치 표시 중</span>
        {:else if primaryVector}
          <span>{primaryVector.name} · {primaryVector.cardinal} {fmtDist(primaryVector.distM)}</span>
        {:else if gpsPeers.length === 1}
          <span>{gpsPeers[0].senderName} 위치</span>
        {:else}
          <span>내 위치 공유 중</span>
        {/if}
      </div>

      <div class="absolute right-2.5 top-2.5 flex items-center gap-1.5">
        {#if hasCam}
          <button
            type="button"
            onclick={() => { viewPref = 'cam'; }}
            class="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-slate-900/85 px-2.5 text-[11px] font-bold text-white shadow-sm backdrop-blur-md"
          >
            <TalkIcons name="video" size={12} />
            <span>화상 ({videoTiles.length})</span>
          </button>
        {/if}
      </div>

      <div class="absolute bottom-2.5 left-2.5 flex items-center gap-1">
        <button
          type="button"
          onclick={() => { camZoom = Math.min(18, camZoom + 0.8); userPanned = true; scheduleDraw(); }}
          class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-white/92 text-[14px] font-bold text-slate-700 shadow-sm"
        >+</button>
        <button
          type="button"
          onclick={() => { camZoom = Math.max(9, camZoom - 0.8); userPanned = true; scheduleDraw(); }}
          class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-white/92 text-[14px] font-bold text-slate-700 shadow-sm"
        >−</button>
        <button
          type="button"
          onclick={fitCameraToPositions}
          class="h-7 cursor-pointer rounded-lg bg-white/92 px-2 text-[11px] font-semibold text-slate-700 shadow-sm"
        >맞춤</button>
      </div>

      {#if hasCam && videoTiles.length > 0}
        <button
          type="button"
          onclick={() => { viewPref = 'cam'; }}
          class="absolute bottom-2.5 right-2.5 h-20 w-28 cursor-pointer overflow-hidden rounded-xl border-2 border-white bg-black shadow-lg"
          title="화상 화면 보기"
        >
          <img src={videoTiles[0].dataUrl} alt="화상 미리보기" class="h-full w-full object-cover" />
        </button>
      {/if}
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

      <!-- Top-Right Map Toggle When GPS Is Also Active -->
      {#if hasGps}
        <button
          type="button"
          onclick={() => { viewPref = 'map'; }}
          class="absolute left-2.5 top-2.5 inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-sky-600/90 px-2.5 text-[11px] font-bold text-white shadow-sm backdrop-blur-md"
        >
          <TalkIcons name="pin" size={12} />
          <span>지도</span>
        </button>
      {/if}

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
