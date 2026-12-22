<script lang="ts">
  // 1. IN: Official GroundTalk v2.0.0 Launch Page (Pure Minimal)
  interface Props {
    onStartApp: () => void;
    onOpenPcMirror: () => void;
    apkUrl: string;
  }
  let { onStartApp, onOpenPcMirror, apkUrl }: Props = $props();
</script>

<!-- 3. OUT: Pure Minimal Launch Page -->
<div class="min-h-dvh bg-white text-zinc-950">
  <header class="sticky top-0 z-20 border-b border-zinc-100 bg-white/95 backdrop-blur">
    <div class="mx-auto flex h-14 max-w-3xl items-center justify-between px-5">
      <span class="text-[17px] font-extrabold tracking-tight">GroundTalk</span>
      <div class="flex items-center gap-2">
        <button type="button" onclick={onOpenPcMirror} class="cursor-pointer rounded-xl border border-zinc-200 px-3 py-1.5 text-[13px] font-semibold text-zinc-700 hover:bg-zinc-50">PC</button>
        <button type="button" onclick={onStartApp} class="cursor-pointer rounded-xl bg-zinc-950 px-3.5 py-1.5 text-[13px] font-semibold text-white hover:bg-zinc-800">열기</button>
      </div>
    </div>
  </header>

  <main class="mx-auto max-w-3xl px-5 pb-20 pt-16 sm:pt-24">
    <section class="text-center">
      <h1 class="text-[32px] font-extrabold leading-[1.24] tracking-tight text-zinc-950 sm:text-[46px]">
        맞대면 열리는 대화.
      </h1>
      <p class="mx-auto mt-4 max-w-md text-[16px] leading-[1.7] text-zinc-500">
        폰 뒷면을 맞대면 대화방이 생깁니다.<br/>
        서버 저장 0바이트 · 종단간 암호화.
      </p>

      <div class="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
        <a
          href={apkUrl}
          class="w-full rounded-2xl bg-zinc-950 px-7 py-4 text-center text-[16px] font-bold text-white hover:bg-zinc-800 sm:w-auto"
        >Android 설치</a>
        <button
          type="button"
          onclick={onStartApp}
          class="w-full cursor-pointer rounded-2xl border border-zinc-300 bg-white px-7 py-3.5 text-[16px] font-bold text-zinc-950 hover:bg-zinc-50 sm:w-auto"
        >아이폰 · 웹 열기</button>
        <button
          type="button"
          onclick={onOpenPcMirror}
          class="w-full cursor-pointer rounded-2xl border border-zinc-200 bg-white px-6 py-4 text-[15px] font-semibold text-zinc-700 hover:bg-zinc-50 sm:w-auto"
        >PC 열기 (QR)</button>
      </div>
    </section>
  </main>

  <footer class="border-t border-zinc-100 py-8 text-center text-[13px] text-zinc-400">
    GroundTalk v3.0.0
  </footer>
</div>
