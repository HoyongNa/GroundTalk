<script lang="ts">
  // 1. IN: Single-Photo Interactive Pan/Zoom Background Stage (Model-Based GPU Direct-Write)
  import { talk } from '../pkg_ui_talk_shell/talk_store.svelte';

  interface Props { heightPct: number; }
  let { heightPct }: Props = $props();

  let fileInputEl = $state<HTMLInputElement | null>(null);
  let showOverlayControls = $state(false);
  let dragging = false;
  let moved = false;
  let startX = 0;
  let startY = 0;
  let basePanX = 0;
  let basePanY = 0;

  let activePtrs = new Map<number, { x: number; y: number }>();
  let pinchStartDist = 0;
  let pinchStartScale = 1;

  function onPhotoChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    talk.setBackgroundPhoto(f);
    showOverlayControls = false;
  }

  function onPointerDown(e: PointerEvent) {
    if (!talk.bgPhoto) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    activePtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePtrs.size === 2) {
      const pts = Array.from(activePtrs.values());
      pinchStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      pinchStartScale = talk.bgPhoto.scale;
      dragging = false;
      moved = true;
    } else if (activePtrs.size === 1) {
      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      basePanX = talk.bgPhoto.panX;
      basePanY = talk.bgPhoto.panY;
    }
  }

  function onPointerMove(e: PointerEvent) {
    if (!talk.bgPhoto || !activePtrs.has(e.pointerId)) return;
    activePtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePtrs.size === 2 && pinchStartDist > 0) {
      const pts = Array.from(activePtrs.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const nextScale = Math.max(1, Math.min(3.5, pinchStartScale * (dist / pinchStartDist)));
      talk.updateBackgroundPhotoTransform(talk.bgPhoto.panX, talk.bgPhoto.panY, nextScale, false);
      return;
    }
    if (!dragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
    const maxPan = 220 * talk.bgPhoto.scale;
    const nx = Math.max(-maxPan, Math.min(maxPan, basePanX + dx));
    const ny = Math.max(-maxPan, Math.min(maxPan, basePanY + dy));
    talk.updateBackgroundPhotoTransform(nx, ny, talk.bgPhoto.scale, false);
  }

  function onPointerUp(e: PointerEvent) {
    activePtrs.delete(e.pointerId);
    if (activePtrs.size === 0) {
      if (!moved && talk.bgPhoto) showOverlayControls = !showOverlayControls;
      if (moved && talk.bgPhoto) {
        talk.updateBackgroundPhotoTransform(talk.bgPhoto.panX, talk.bgPhoto.panY, talk.bgPhoto.scale, true);
      }
      dragging = false;
      pinchStartDist = 0;
    }
  }
</script>

<!-- 3. OUT: Top Photo Stage Curtain (Hidden at 0%, Strictly 1 Photo, Smooth 2D Drag & Pinch-Zoom) -->
<input
  bind:this={fileInputEl}
  type="file"
  accept="image/*"
  class="hidden"
  onchange={onPhotoChange}
/>

{#if heightPct > 0.2}
  <section
    style={`height: ${heightPct}%;`}
    class="relative w-full shrink-0 overflow-hidden bg-zinc-50 select-none"
  >
    {#if talk.bgPhoto}
      <!-- Single Draggable / Zoomable Photo Frame -->
      <div
        role="application"
        aria-label="사진 배경"
        onpointerdown={onPointerDown}
        onpointermove={onPointerMove}
        onpointerup={onPointerUp}
        onpointercancel={onPointerUp}
        class="relative flex h-full w-full touch-none items-center justify-center overflow-hidden bg-zinc-950"
      >
        <img
          src={talk.bgPhoto.dataUrl}
          alt="배경 사진"
          draggable="false"
          style={`transform: translate3d(${talk.bgPhoto.panX}px, ${talk.bgPhoto.panY}px, 0) scale(${talk.bgPhoto.scale});`}
          class="max-h-none max-w-none h-full w-full object-cover will-change-transform pointer-events-none"
        />
        {#if showOverlayControls}
          <div class="absolute right-3 top-3 flex items-center gap-1.5">
            <button
              type="button"
              onpointerdown={(e) => e.stopPropagation()}
              onclick={() => { showOverlayControls = false; talk.openBgPhotoLightbox(); }}
              class="cursor-pointer rounded-full bg-black/65 px-3 py-1.5 text-[12.5px] font-bold text-white backdrop-blur hover:bg-black/85"
            >크게 보기</button>
            <button
              type="button"
              onpointerdown={(e) => e.stopPropagation()}
              onclick={() => fileInputEl?.click()}
              class="cursor-pointer rounded-full bg-black/65 px-3 py-1.5 text-[12.5px] font-bold text-white backdrop-blur hover:bg-black/85"
            >변경</button>
            <button
              type="button"
              onpointerdown={(e) => e.stopPropagation()}
              onclick={() => { talk.clearBackgroundPhoto(); showOverlayControls = false; }}
              class="cursor-pointer rounded-full bg-black/65 px-3 py-1.5 text-[12.5px] font-bold text-white backdrop-blur hover:bg-rose-600"
            >지우기</button>
          </div>
        {/if}
      </div>
    {:else}
      <div class="flex h-full w-full flex-col items-center justify-center px-6 text-center">
        <button
          type="button"
          onclick={() => fileInputEl?.click()}
          class="min-h-[44px] cursor-pointer rounded-2xl border border-zinc-300 bg-white px-5 text-[14.5px] font-bold text-zinc-900 shadow-xs transition hover:border-zinc-900 active:scale-95"
        >사진 배경 올리기</button>
      </div>
    {/if}
  </section>
{/if}
