<script lang="ts">
  // 1. IN: Official GroundTalk v1.3.0 Business Launch Page
  interface Props {
    onStartApp: () => void;
    onOpenPcMirror: () => void;
    apkUrl: string;
  }
  let { onStartApp, onOpenPcMirror, apkUrl }: Props = $props();
</script>

<!-- 3. OUT: Swiss-White Product Launch Page -->
<div class="min-h-dvh bg-white text-zinc-950">
  <header class="sticky top-0 z-20 border-b border-zinc-200/80 bg-white/95 backdrop-blur">
    <div class="mx-auto flex h-14 max-w-4xl items-center justify-between px-5">
      <div class="flex items-center gap-2.5">
        <span class="flex h-6 w-6 items-center justify-center rounded-lg bg-zinc-950">
          <span class="h-2.5 w-2.5 rounded-full border-[1.5px] border-white bg-emerald-400"></span>
        </span>
        <span class="text-[16px] font-bold tracking-tight">GroundTalk</span>
      </div>
      <div class="flex items-center gap-2">
        <button type="button" onclick={onOpenPcMirror} class="cursor-pointer rounded-lg border border-zinc-200 px-3 py-1.5 text-[13px] font-semibold text-zinc-700 hover:bg-zinc-50">PC 미러</button>
        <button type="button" onclick={onStartApp} class="cursor-pointer rounded-lg bg-zinc-950 px-3.5 py-1.5 text-[13px] font-semibold text-white hover:bg-zinc-800">바로 시작</button>
      </div>
    </div>
  </header>

  <main class="mx-auto max-w-4xl px-5 pb-20 pt-14 sm:pt-20">
    <section class="text-center">
      <div class="inline-flex items-center gap-2 rounded-full border border-zinc-200 bg-zinc-50 px-3.5 py-1 text-[12.5px] font-semibold text-zinc-700">
        <span class="h-2 w-2 rounded-full bg-emerald-500"></span>
        <span>중앙 서버 저장 0바이트 · 오직 NFC 터치 개통 · 가족·1:1 전용</span>
      </div>
      <h1 class="mt-6 text-[32px] font-extrabold leading-[1.22] tracking-tight text-zinc-950 sm:text-[46px]">
        폰을 맞대면 바로 열리는,<br/>어디에도 남지 않는 대화.
      </h1>
      <p class="mx-auto mt-5 max-w-xl text-[16.5px] leading-[1.7] text-zinc-600 sm:text-[18px]">
        비밀번호도, 전화번호도, 스팸도 없습니다.<br/>
        실제로 만난 가족과 소중한 사람이 폰 뒷면을 1초 맞대어 여는 극한 가독성 보안 톡.
      </p>

      <div class="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
        <a
          href={apkUrl}
          class="w-full rounded-2xl bg-zinc-950 px-7 py-4 text-center text-[16px] font-bold text-white shadow-sm hover:bg-zinc-800 sm:w-auto"
        >Android 앱 설치 (120 KB)</a>
        <button
          type="button"
          onclick={onStartApp}
          class="w-full cursor-pointer rounded-2xl border-2 border-zinc-950 bg-white px-7 py-3.5 text-[16px] font-bold text-zinc-950 hover:bg-zinc-50 sm:w-auto"
        >아이폰 · 웹 바로 열기</button>
        <button
          type="button"
          onclick={onOpenPcMirror}
          class="w-full cursor-pointer rounded-2xl border border-zinc-300 bg-white px-6 py-4 text-[15px] font-semibold text-zinc-700 hover:bg-zinc-50 sm:w-auto"
        >무흔적 PC 미러 열기</button>
      </div>
      <p class="mt-3 text-[12.5px] text-zinc-400">
        Android 7.0+ 전 기종 (NFC 자동 맞대기) · 5종 인지 가독성 글꼴 · 가족 이모티콘 · 무흔적 PC 미러
      </p>
    </section>

    <section class="mt-16 grid gap-4 sm:grid-cols-2">
      <div class="rounded-2xl border border-zinc-200 p-6">
        <div class="text-[12px] font-bold tracking-wide text-emerald-700">01 · AMBIENT NFC TOUCH</div>
        <h2 class="mt-2 text-[19px] font-bold">버튼 없이, 맞대면 바로 대화방 생성</h2>
        <p class="mt-2 text-[15px] leading-[1.68] text-zinc-600">
          앱을 켜둔 상태로 두 폰의 뒷면만 가볍게 맞대세요. 보내기·받기 선택도, 비밀번호도 없이 양쪽 폰 모두에 1초 만에 암호화 대화방이 열립니다.
        </p>
      </div>
      <div class="rounded-2xl border border-zinc-200 p-6">
        <div class="text-[12px] font-bold tracking-wide text-emerald-700">02 · ZERO SERVER STORAGE</div>
        <h2 class="mt-2 text-[19px] font-bold">데이터센터 저장 0바이트</h2>
        <p class="mt-2 text-[15px] leading-[1.68] text-zinc-600">
          모든 대화와 '나 혼자만의 금고'는 내 기기 안에서만 암호화됩니다. 외부 서버에는 계정·전화번호·대화 내용이 일체 남지 않습니다.
        </p>
      </div>
      <div class="rounded-2xl border border-zinc-200 p-6">
        <div class="text-[12px] font-bold tracking-wide text-emerald-700">03 · COGNITIVE READABILITY</div>
        <h2 class="mt-2 text-[19px] font-bold">5종 인지 가독성 글꼴 & 가족 이모티콘</h2>
        <p class="mt-2 text-[15px] leading-[1.68] text-zinc-600">
          IBM 명료체·고운 돋움·명조 독서체·넓은 자간 난독방지 등 5종 글꼴과 3단 큰 글씨, 따뜻한 20종 가족 이모티콘을 제공합니다.
        </p>
      </div>
      <div class="rounded-2xl border border-zinc-200 p-6">
        <div class="text-[12px] font-bold tracking-wide text-emerald-700">04 · ZERO-TRACE PC MIRROR</div>
        <h2 class="mt-2 text-[19px] font-bold">QR 카메라 1스캔 · 흔적 없는 PC 미러</h2>
        <p class="mt-2 text-[15px] leading-[1.68] text-zinc-600">
          PC 화면을 열면 QR 코드 하나가 뜹니다. 폰 카메라로 찍으면 바로 연결되고, PC 디스크 저장은 0바이트입니다.
        </p>
      </div>
    </section>
  </main>

  <footer class="border-t border-zinc-200/80 py-8 text-center text-[13px] text-zinc-400">
    GroundTalk v1.3.0 · Zero-Server Ambient NFC E2E Protocol · Ground Studio
  </footer>
</div>
