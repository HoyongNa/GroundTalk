<script lang="ts">
  // 1. IN: Instant Camera QR Scanner for Zero-Storage PC Mirror
  import jsQR from 'jsqr';
  import { talk } from '../pkg_ui_talk_shell/talk_store.svelte';

  interface Props { open: boolean; onClose: () => void; }
  let { open, onClose }: Props = $props();

  let videoEl = $state<HTMLVideoElement | null>(null);
  let showManual = $state(false);
  let manualCode = $state('');
  let camError = $state('');
  let camReady = $state(false);

  let stream: MediaStream | null = null;
  let rafId = 0;
  let scanning = false;
  let startSeq = 0;
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;

  function extractPcCode(raw: string): string {
    const s = String(raw || '').trim();
    const m = s.match(/(?:[?&](?:pc|c)=|gtalk:\/\/pc\?c=)(\d{6})/i);
    if (m) return m[1];
    const digits = s.replace(/\D/g, '');
    return digits.length === 6 ? digits : '';
  }

  function stopCamera() {
    startSeq += 1;
    scanning = false;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (stream) {
      for (const t of stream.getTracks()) t.stop();
      stream = null;
    }
    if (videoEl) videoEl.srcObject = null;
    camReady = false;
  }

  async function startCamera() {
    stopCamera();
    const mySeq = ++startSeq;
    camError = '';
    if (!navigator.mediaDevices?.getUserMedia) {
      camError = '이 기기에서 카메라를 열 수 없습니다.';
      showManual = true;
      return;
    }
    try {
      const acquired = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 720 }, height: { ideal: 720 } },
        audio: false,
      });
      // Prevent camera hardware leak if modal closed while getUserMedia was pending!
      if (mySeq !== startSeq || !open || !videoEl) {
        for (const t of acquired.getTracks()) t.stop();
        return;
      }
      stream = acquired;
      videoEl.srcObject = stream;
      await videoEl.play();
      if (mySeq !== startSeq || !open) {
        stopCamera();
        return;
      }
      camReady = true;
      scanning = true;

      type Detector = { detect: (src: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>> };
      const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
      const detector = BD ? new BD({ formats: ['qr_code'] }) : null;
      if (!canvas) {
        canvas = document.createElement('canvas');
        ctx = canvas.getContext('2d', { willReadFrequently: true });
      }

      let lastTick = 0;
      const loop = async (now: number) => {
        if (!scanning || !videoEl) return;
        if (now - lastTick >= 140 && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
          lastTick = now;
          let found = '';
          if (detector) {
            try {
              const res = await detector.detect(videoEl);
              if (res?.[0]?.rawValue) found = res[0].rawValue;
            } catch {}
          }
          if (!found && canvas && ctx) {
            const w = Math.min(480, videoEl.videoWidth);
            const h = Math.round((videoEl.videoHeight / videoEl.videoWidth) * w);
            canvas.width = w;
            canvas.height = h;
            ctx.drawImage(videoEl, 0, 0, w, h);
            const img = ctx.getImageData(0, 0, w, h);
            const qr = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
            if (qr?.data) found = qr.data;
          }
          const code = extractPcCode(found);
          if (code) {
            stopCamera();
            await talk.linkPcByCode(code);
            if (talk.mirrorLinked) onClose();
            else if (open && !showManual) startCamera();
            return;
          }
        }
        rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);
    } catch {
      camError = '카메라 권한이 필요합니다. 아래 숫자로도 연결할 수 있습니다.';
      showManual = true;
    }
  }

  $effect(() => {
    if (open && !talk.mirrorLinked && !showManual) {
      startCamera();
      return () => stopCamera();
    } else {
      stopCamera();
    }
  });
</script>

<!-- 3. OUT: Ultra-Clean QR Camera Scanner & Zero-Storage PC Mirror Control -->
{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]" onclick={(e) => e.target === e.currentTarget && onClose()}>
    <div class="w-full max-w-[380px] rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl">
      <div class="mb-3 flex items-center justify-between">
        <h2 class="text-[17px] font-extrabold text-zinc-950">PC 연결</h2>
        <button type="button" onclick={onClose} class="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-[16px] font-bold text-zinc-600 hover:bg-zinc-100">✕</button>
      </div>

      {#if talk.mirrorLinked}
        <div class="rounded-2xl border border-emerald-300 bg-emerald-50 p-4">
          <div class="flex items-center gap-2 text-[15px] font-bold text-emerald-950">
            <span class="h-2.5 w-2.5 rounded-full bg-emerald-500"></span>
            <span>PC 연결됨 ({talk.mirrorPcLabel})</span>
          </div>
          <p class="mt-2 text-[13.5px] leading-relaxed text-emerald-900">
            PC 디스크 저장 0바이트 · 연결을 끊으면 PC 화면이 즉시 지워집니다.
          </p>
        </div>
        <button
          type="button"
          onclick={() => { talk.revokePcMirror(); onClose(); }}
          class="mt-4 min-h-[48px] w-full cursor-pointer rounded-xl bg-rose-600 text-[15px] font-bold text-white hover:bg-rose-700"
        >PC 연결 끊기 · 메모리 소거</button>
      {:else}
        {#if !showManual}
          <div class="relative mx-auto aspect-square w-full max-w-[290px] overflow-hidden rounded-2xl bg-zinc-950">
            <video bind:this={videoEl} playsinline muted class="h-full w-full object-cover"></video>
            <div class="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div class="h-48 w-48 rounded-2xl border-2 border-white/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]"></div>
            </div>
            {#if !camReady}
              <div class="absolute inset-0 flex items-center justify-center text-[13.5px] font-medium text-white/80">
                카메라 여는 중...
              </div>
            {/if}
          </div>
          <p class="mt-3 text-center text-[14px] font-medium text-zinc-700">
            PC 화면의 QR 코드를 비추면 바로 연결됩니다
          </p>
          <button
            type="button"
            onclick={() => { showManual = true; }}
            class="mt-2 block w-full cursor-pointer py-1.5 text-center text-[12.5px] font-semibold text-zinc-400 hover:text-zinc-700"
          >숫자로 직접 입력</button>
        {:else}
          {#if camError}
            <p class="mb-3 text-[13px] text-zinc-600">{camError}</p>
          {/if}
          <div class="flex gap-2">
            <input
              type="text"
              inputmode="numeric"
              maxlength="6"
              bind:value={manualCode}
              placeholder="6자리 숫자"
              class="min-w-0 flex-1 rounded-xl border border-zinc-300 px-3.5 py-3 font-mono text-[18px] font-bold tracking-widest outline-none focus:border-zinc-950"
            />
            <button
              type="button"
              disabled={talk.mirrorBusy || manualCode.replace(/\D/g, '').length !== 6}
              onclick={async () => { await talk.linkPcByCode(manualCode); if (talk.mirrorLinked) onClose(); }}
              class="min-h-[48px] cursor-pointer rounded-xl bg-zinc-950 px-5 text-[15px] font-bold text-white disabled:opacity-35"
            >연결</button>
          </div>
          <button
            type="button"
            onclick={() => { showManual = false; }}
            class="mt-2.5 block w-full cursor-pointer py-1.5 text-center text-[12.5px] font-semibold text-zinc-500 hover:text-zinc-900"
          >카메라로 QR 찍기</button>
        {/if}

        {#if talk.mirrorError}
          <div class="mt-3 rounded-xl bg-rose-50 px-3.5 py-2.5 text-[13px] text-rose-700">{talk.mirrorError}</div>
        {/if}
      {/if}
    </div>
  </div>
{/if}
