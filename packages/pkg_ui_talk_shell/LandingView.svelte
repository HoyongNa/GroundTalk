<script lang="ts">
  // 1. IN: Official GroundTalk Business Launch Page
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
        <span>중앙 서버 저장 0바이트 · 단톡방 0개 · 1:1 대면 전용</span>
      </div>
      <h1 class="mt-6 text-[32px] font-extrabold leading-[1.22] tracking-tight text-zinc-950 sm:text-[46px]">
        어떤 서버에도 남지 않는,<br/>오직 둘만의 대화.
      </h1>
      <p class="mx-auto mt-5 max-w-xl text-[16.5px] leading-[1.7] text-zinc-600 sm:text-[18px]">
        전화번호도, 계정도, 단체방도 없습니다.<br/>
        실제로 만난 두 사람이 폰을 맞대어 여는 가장 깨끗하고 안전한 1:1 대화 공간.
      </p>

      <div class="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
        <button
          type="button"
          onclick={onStartApp}
          class="w-full cursor-pointer rounded-2xl bg-zinc-950 px-7 py-4 text-[16px] font-bold text-white shadow-sm hover:bg-zinc-800 sm:w-auto"
        >아이폰 · 웹 바로 열기</button>
        <a
          href={apkUrl}
          class="w-full rounded-2xl border-2 border-zinc-950 bg-white px-7 py-3.5 text-center text-[16px] font-bold text-zinc-950 hover:bg-zinc-50 sm:w-auto"
        >Android 앱 설치 (.apk)</a>
        <button
          type="button"
          onclick={onOpenPcMirror}
          class="w-full cursor-pointer rounded-2xl border border-zinc-300 bg-white px-6 py-4 text-[15px] font-semibold text-zinc-700 hover:bg-zinc-50 sm:w-auto"
        >무흔적 PC 미러 열기</button>
      </div>
      <p class="mt-3 text-[12.5px] text-zinc-400">
        Android 7.0+ 전 기종 (갤럭시 · 폴더블 · 태블릿) · iPhone Safari 홈 화면 앱 · Windows/Mac PC 지원
      </p>
    </section>

    <section class="mt-16 grid gap-4 sm:grid-cols-2">
      <div class="rounded-2xl border border-zinc-200 p-6">
        <div class="text-[12px] font-bold tracking-wide text-emerald-700">01 · TOUCH TO TRUST</div>
        <h2 class="mt-2 text-[19px] font-bold">폰을 맞대야 열리는 1:1</h2>
        <p class="mt-2 text-[15px] leading-[1.68] text-zinc-600">
          실제로 만난 사람끼리 NFC 터치 또는 90초 근접 코드로 연결합니다. 낯선 사람의 일방적 연락, 피싱, 스팸, 단톡방이 구조적으로 0%입니다.
        </p>
      </div>
      <div class="rounded-2xl border border-zinc-200 p-6">
        <div class="text-[12px] font-bold tracking-wide text-emerald-700">02 · ZERO SERVER STORAGE</div>
        <h2 class="mt-2 text-[19px] font-bold">데이터센터 저장 0바이트</h2>
        <p class="mt-2 text-[15px] leading-[1.68] text-zinc-600">
          모든 대화와 '나 혼자만의 금고'는 내 기기 안에서만 암호화됩니다. 오프라인 중계기도 수신 즉시 암호문을 영구 파기합니다.
        </p>
      </div>
      <div class="rounded-2xl border border-zinc-200 p-6">
        <div class="text-[12px] font-bold tracking-wide text-emerald-700">03 · ZERO-TRACE PC MIRROR</div>
        <h2 class="mt-2 text-[19px] font-bold">흔적 없는 RAM 전용 PC 연동</h2>
        <p class="mt-2 text-[15px] leading-[1.68] text-zinc-600">
          폰이 유일한 금고이고 PC는 RAM 화면만 보여줍니다. 회사·카페 PC에서 써도 디스크 저장 0B, 폰에서 끊는 순간 PC 화면이 백지로 소거됩니다.
        </p>
      </div>
      <div class="rounded-2xl border border-zinc-200 p-6">
        <div class="text-[12px] font-bold tracking-wide text-emerald-700">04 · SEAL & SILENT BURN</div>
        <h2 class="mt-2 text-[19px] font-bold">합의 봉인 & 조용한 종료</h2>
        <p class="mt-2 text-[15px] leading-[1.68] text-zinc-600">
          중요한 약속은 SHA-256 해시체인으로 위변조 불가 봉인하고, 관계를 정리할 땐 [조용히 종료] 한 번으로 양쪽 암호키를 영구 파기합니다.
        </p>
      </div>
    </section>

    <section class="mt-12 rounded-2xl border border-zinc-200 bg-zinc-50/70 p-6 sm:p-8">
      <h2 class="text-[19px] font-bold text-zinc-950">가족 · 소중한 사람과 30초 만에 시작하기</h2>
      <ol class="mt-4 space-y-2.5 text-[15px] leading-[1.65] text-zinc-700">
        <li><strong>1. 설치</strong> — Android는 위 APK를 1탭 설치, iPhone은 Safari에서 '공유 → 홈 화면에 추가'를 누르세요.</li>
        <li><strong>2. 대면 연결</strong> — 두 사람이 만나 <strong>[+ 대면 연결]</strong>을 눌러 폰을 맞대거나 6자리 코드를 입력하면 1:1 방이 열립니다.</li>
        <li><strong>3. 큰 글씨 & PC 연동</strong> — 상단 <strong>[글자 크기]</strong> 버튼으로 부모님도 편안하게 읽을 수 있고, PC에서도 6자리 코드로 무흔적 대화할 수 있습니다.</li>
      </ol>
    </section>
  </main>

  <footer class="border-t border-zinc-200/80 py-8 text-center text-[13px] text-zinc-400">
    GroundTalk v1.1.0 · Zero-Server 1:1 E2E Privacy Protocol · Ground Studio
  </footer>
</div>
