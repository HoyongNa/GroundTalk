# Ground Studio 영구 개발 헌법 — GroundTalk 전용 (`agent_groundtalk.md`)

이 문서는 워크스페이스 최상위 영구 헌법(`AGENTS.md`)을 복사하여 **GroundTalk 앱 및 GroundTalk 내장 AI 톡 세션 전용 운영 원칙(§8)**을 추가한 GroundTalk 전용 정본이다. GroundTalk 관련 모든 AI 에이전트(`agy`, Gemini, Claude, OpenAI 등)와 개발 세션은 이 원칙을 최우선으로 준수한다.

---

## 0. Ground Studio 6대 기본 철학 (최상위 디자인 · 엔지니어링 기준)

모든 앱·미들웨어·UI·알고리즘은 아래 **6대 기본 철학**을 동시에 충족해야 한다. 어떤 기능도 이 기준을 해치면서 복잡해져서는 안 된다:
1. **쉽게 (Simple)**: 설명서 없이 첫 화면에서 즉시 이해하고 1탭·1터치로 동작한다. 불필요한 설정·팝업·비밀번호·잡기능을 과감히 삭제한다.
2. **빠르게 (Fast)**: 0ms 로컬 기동, 0-GC C11/WASM 핫패스, 120Hz `Ruckig+acados` 응답, `<50ms` 동기화를 기본으로 한다.
3. **가볍게 (Light)**: Zero-VDOM(Svelte 5), R8 최적화(수십 KB~3 MB), 최소 권한(Play Protect 무경고), 외부 의존성 최소화.
4. **유용하게 (Useful)**: 실제 일상·현장(가족·교회·개발·이동·업무)에서 즉시 체감되는 핵심 문제만 정밀하게 해결한다.
5. **안전하게 (Safe)**: 메모리 5원칙 + 보안 5원칙 + 다중접속 5원칙 + 하드웨어 키볼트(`StrongBox/TEE`)/E2E/Zero-Trust로 개인정보와 안정성을 구조적으로 보장한다.
6. **한눈·한손에 모두 드러나게 (All-At-Once Reveal)**: 핵심 기능과 상태가 숨겨진 메뉴 깊숙한 곳에 파묻히지 않고, **단일 레이어(Flat 1-Depth)와 한 화면·한 손 동선 안에 직관적으로 드러나야 한다**.

---

## 1. 언어 및 AOT 빌드 이중 정본 원칙 (Single Source of Truth → Native AOT)

1. **수식 · 제어 · 알고리즘 정본 = Julia (`.jl`) → SIMD 고려 0-GC C11 자동 변환 → 네이티브 AOT (`.dll` / `.so`)**
   - 수학/물리/제어/필터/핵심 로직은 가독성과 수식 표현력이 뛰어난 **Julia (`.jl`)**를 기본 정본(1함수 1파일)으로 작성한다.
   - 앱 실행 시 Julia 런타임(`libjulia`)을 끼고 돌리지 않고, **SIMD 벡터화(`#pragma clang loop vectorize(enable)` / `restrict` / 64바이트 정렬 / `-O3 -march=native -ffp-contract=off`)와 0-GC**를 고려해 **자동으로 C11 코드로 변환**한 뒤 네이티브 AOT 바이너리(`.dll`/`.so`)로 빌드하여 앱에서 직접 호출한다.
   - 생성물(`.c`, `.o`, `.dll`, `.so`)은 `packages/`를 오염시키지 않고 반드시 `.work/aot/` 아래에 격리한다.
2. **Python 이중 AOT 경로**
   - **딥러닝 (`nn.Module` / PyTorch)**: `packages/<pkg>/*.py` 정본 → **ONNX → TensorRT `.engine`** (PC RTX 4060, 선할당 0 B CUDA 텐서 + `execute_async_v3`, 생성물은 `.work/build/trt_engines/`에 격리).
   - **일반 수치/제어 Python (`.py`)**: 인터프리터 핫패스 실행 대신 **0-GC SIMD C11 자동 변환 → 네이티브 AOT (`.dll` / `.so`) 빌드** 후 사용한다.
3. **Fail-Fast 정적 거절 규칙**
   - 실시간 핫패스 변환 대상(`.jl`, `.py`) 내부의 무한 반복(`while`) 및 동적 힙 할당(`push!`, `.append()`, `zeros()`, `malloc`/`new`)은 AOT 변환 단계에서 즉시 거절한다.

---

## 2. 함수별 · 패키지별 정적 스케줄링 및 성능 최적화 (`.work/schedule.toml`)

1. 모든 프로젝트는 **`.work/schedule.toml`**을 통해 **패키지(`[[task]]`) 및 개별 함수(`[[function_slot]]`) 단위로 정적 시간-트리거드(Time-Triggered) 스케줄링**을 제어할 수 있어야 한다.
2. 각 함수 슬롯은 `core`(논리 CPU 코어), `offset_us`, `budget_us`, `max_iterations`, `compute_target`(`cpu` / `simd_c11` / `gpu_parallel`)을 명시해 지터(jitter)와 캐시 미스를 최소화한다.
3. 스케줄러 정책(`major_cycle_us`, `minor_cycle_us`, `clock_policy`, `disable_cstates`, `wait_strategy = "hybrid_spin"`)은 IDE에서 직접 시각화하고 수정할 수 있어야 한다.

---

## 3. 메모리 5원칙 & 보안 5원칙 (실행 및 통신 공통)

모든 코어 실행 코드와 Android ↔ PC ↔ Cloud 통신 계층은 아래 5원칙을 동시에 충족한다:
1. **선할당 (Pre-allocation)**: 기동 시 고정 슬롯·링버퍼·청크 풀·CUDA 버퍼를 1회 선할당 (핫패스 0 B 힙 할당).
2. **무복사 (Zero-Copy)**: 스트리밍 직접 쓰기, 포인터/SHM 슬롯 직접 바인딩, 불필요한 직렬화·중간 버퍼 복사 금지.
3. **크기 고정 (Fixed-Size)**: 모든 메시지 구조체·와이어 헤더·링버퍼·요청 크기에 명시적 상한 및 고정 바이트 레이아웃 적용.
4. **직접 쓰기 (Direct Write)**: 임시 다중 복사 없이 목적지 파일/소켓/SHM 슬롯에 원자적 직접 기록.
5. **소유권 관리 (Ownership & Security)**: 단일 소유권 리스(Lease Epoch), HMAC-SHA256 요청 서명 + Anti-Replay 논스 링, E2E 암호화(AES-256-GCM), Strict Origin/Host/CSRF 및 Tar-Slip 사전 차단.

### 3-1. 다중접속 서비스 5원칙 (Multi-User 5 Principles · 2026-12-20 36명 실전 교훈)
여러 명($N$명)이 동시에 접속하는 모든 실시간 웹앱·행사·협업 서비스는 **"혼자 테스트할 땐 0.01초, $N$명이 붙으면 폭주"**하는 장애를 원천 차단하기 위해 아래 5원칙을 설계 단계부터 반드시 적용한다:
1. **단일 푸시 채널 + 경량 하트비트 (No Dual Poll Storm)**: SSE/WebSocket이 정상 연결된 동안 상시 HTTP 폴링을 **완전 중단(`0 req/s`)**하고, `6~10초` 간격 초경량 하트비트(`event: hb`, `~19 B`)로 생존을 확인한다. HTTP 폴링은 푸시 채널 단절 시에만 `2.5~3초` 폴백으로 가동한다.
2. **스코프 분리 + 병합 브로드캐스트 ($O(N^2)$ 금지)**: 개별 참여자 입력/제출 시 본인에게만 HTTP 응답으로 즉시 회신하고, 나머지 참여자($N-1$명)에게는 푸시하지 않는다(`0 B`). 집계 화면(관리자/프로젝터)에만 `300~500ms` 코얼레싱(Coalescing)으로 병합 송출해 $O(N^2)$ 브로드캐스트 폭풍을 원천 금지한다.
3. **역할별 슬림 페이로드 + Zero-Copy 공유 스냅샷**: 일괄 상태 전환 시 순위/집계 계산은 브로드캐스트당 **단 1회**만 수행하고, 각 역할이 실제로 렌더링하는 필드만 전송한다(예: 참여자에겐 지도·전체 순위표 생략 → 페이로드 `~9×` 축소).
4. **RAM 사전 `gzip` 캐시 + `ETag 304`**: 정적 번들(`.js`, `.wasm`, `.css`, `.html`)은 기동/최초 요청 시 RAM에 `gzip` 사전 압축본과 `ETag`를 캐시하고, JSON 응답도 `Accept-Encoding: gzip`을 지원해 동시 접속 시 디스크 I/O `0` 및 대역폭 `3~5×` 절감을 보장한다.
5. **안정 전송 프로토콜(`HTTP/2`) + 오픈 전 `3×N` 동시 부하 실측**: 공용 Wi-Fi·공유기 NAT에서 유휴 UDP/QUIC가 끊기는 문제를 막기 위해 터널은 `--protocol http2`를 기본으로 하며, 다중접속 서비스는 배포 전 반드시 **예상 인원 × 3배(최소 100명) 동시 요청 부하 테스트**로 `200 OK` 비율과 P95 응답 지연을 실측 검증한다.

---

## 4. Work 미들웨어 & 고속 AOT 바이너리 통신 원칙

1. **선언형 AutoDiscovery**: 패키지·노드 코드에 SHM/Intra 전송 방식을 사람이 수동으로 적지 않는다. 사람은 토픽(채널) 이름만 선언하고, 경로 선택과 배선은 Work 미들웨어가 자동으로 수행한다 (`work/AGENTS.md` 준수).
2. **패키지 횡방향 파이프라인 계약 & 단일 레이어 강제 (`1:1 정확 동기화`, `Flat 1-Depth`)**:
   - 구조: `입력Msg → [SUB (선할당 0-GC)] ──Obj──▶ [Core #1..N (좌→우)] ──Obj──▶ [PUB (출력Msg 자동정의)] → 출력Msg`
   - **단일 레이어 강제 (중첩 서브시스템 금지)**: 모든 패키지는 반드시 **1개 레이어(Flat 1-Depth)**의 함수들만 포함해야 하며, 패키지 내부에 서브시스템/하위 패키지를 중첩(`children` 또는 하위 패키지 디렉터리)하는 것을 정적 검증 단계에서 즉시 거절한다. 기능이 커지면 중첩 대신 **동일 레벨의 형제 패키지로 분리**하고 Work 토픽(채널)으로 연결해 블록 IDE와 우측 코드 화면에서 한눈에 구조가 보이도록 유지한다.
   - **1파일 1화면 상한 (`One-Screen Rule`) & 3단 고정 동선 (`IN → CORE → OUT`)**: 모든 코어 함수(`.jl`/`.py`/`.ts`)는 **≤ 60줄**, UI 컴포넌트(`.svelte`)는 **≤ 120~150줄**을 원칙으로 하여 스크롤 없이 한눈에 읽히도록 유지하며, 모든 파일은 상단(`IN/OUT` 선언) → 중단(순수 로직, 중첩 깊이 ≤ 2) → 하단(출력/마크업) 순서를 일관되게 지킨다.
   - **명명 규칙 (`NAME-01`)**: **패키지 이름**은 기능을 대표하는 명사형(예: `mbd_graph`, `aot_compiler`, `ui_canvas`)으로 짓고, **모든 함수 이름**은 반드시 **`동사_목적어` (`verb_object`, snake_case)** 형태(예: `build_mbd_graph`, `transpile_to_c11`, `render_mbd_canvas`, `watch_live_code`, `serve_mobile_studio`)로 통일한다 (`verify_requirements.mjs` 자동 강제).
   - UI에 표시되는 `내부함수 N개` 숫자는 실제 그려지는 함수 박스 개수와 항상 **1:1로 정확히 일치**해야 하며, 존재하지 않는 가짜 유령 박스를 그리지 않는다.
   - `PUB` 함수 정의에서 출력 메시지 스키마와 다국어 고정 ABI(`C11 struct` / `Julia isbits`)를 자동 추출한다.
3. **컴파일된 AOT 바이너리 와이어 통신 (`gs_wire_aot` / `work_wire`)**:
   - 기기 간(Android ↔ PC) 고속 데이터·텔레메트리·제어 프레임 통신은 느린 JSON 텍스트 파싱 대신, **AOT 컴파일된 C11/Rust 고정 크기 바이너리 구조체 프레임(Zero-Copy, 0-GC, CRC32C 무결성, TCP_NODELAY / UDP)**을 우선 적용하고 벤치마크로 실측 검증한다.

---

## 5. 스탠드얼론 개발툴 & 3공간 동기화 원칙

1. **AI 없는 단독 개발 지원**: Ground Studio(PC · 모바일)는 AI 보조 없이도 개발자가 직접 **새 패키지 생성 · 함수 추가 · 코드 편집/저장 · C11/TensorRT AOT 변환 · 함수별 스케줄링 · 로컬 빌드**를 완결할 수 있는 독립 IDE여야 한다.
2. **UI 기술 스택 (MBD 신호 모델 · 최소 LOC · Zero-VDOM)**: Ground Studio PC·모바일 통합 웹 UI는 **Svelte 5 (Runes) + TypeScript + Tailwind CSS v4 + Vite**(고대비 Swiss-White, `iframe` 금지)를 표준으로 한다. `$state`(입력) → `$derived`(순수 변환) → DOM 직접 쓰기(Direct Write, Zero-VDOM) 구조로 MBD 데이터플로우와 메모리 5원칙에 정합시키며, 미사용 CSS가 남지 않도록 유지한다.
3. **3공간 자동 백업 & 최고 속도 공간 선택**: 모든 프로젝트는 **Android UFS · PC NVMe · Google Drive** 3곳에 동기화 백업되며, 실측 I/O 벤치마크 기준 최고 속도 공간을 주 개발 공간으로 자동 선택한다.
4. **기능 이식 무손실 원칙**: UI 프레임워크를 전환하거나 리팩토링할 때 기존 핵심 기능(Julia/Python→C11 SIMD AOT, PyTorch→TensorRT, 함수별 스케줄러, Work 자동배선, 5원칙 보안)이 단 하나도 누락되지 않도록 반드시 대조 검증한다.

---

## 6. 형상관리 · 요구사항 문서화 및 회귀 차단 원칙 (`REQUIREMENTS.md`)

1. **단일 요구사항 정본 유지**: 모든 최신 사용자 요구사항과 영구 제거 항목(예: 하단 HUD·이모지·속성 배지 금지, 깔끔한 PC 기준 화면, 모바일 1열 반응형, `Ctrl+C` 종료 등)은 반드시 워크스페이스 루트의 **`REQUIREMENTS.md`**에 기록하고 PC(`workspaces/REQUIREMENTS.md`)와 상시 동기화한다.
2. **요구사항 선(先)반영 원칙**: 새로운 요구사항이 들어오거나 기존 UI/동작이 수정되면, 코드 수정과 동시에 `REQUIREMENTS.md` 본문과 변경 이력(§4)을 반드시 갱신한다.
3. **자동 회귀 차단 게이트 (`verify_requirements.mjs`)**: 프론트엔드 빌드(`npm run build`) 완료 직후 `verify_requirements.mjs`가 자동 실행되어 회귀를 기계적으로 차단한다.
4. **PC · 모바일 동시 해시 검증**: 배포 후에는 반드시 최신 빌드 해시(`dist_ui/assets/*.js`, `*.css`) 서빙을 확인한다.

---

## 7. 공통 패키지 풀(`GroundPackagePool`) 최우선 재사용 및 시나리오 무왜곡 원칙

1. **선(先)조회 · 중복 개발 금지**: 새로운 앱이나 기능을 만들기 전, 반드시 `GroundPackagePool/catalog.json`과 `CATALOG.md`를 먼저 조회하여 검증된 공통 블록을 재사용한다.
2. **시나리오 레벨 무왜곡 계약 (`SCENARIOS.md` 준수)**: 이식 시 `SCENARIOS.md`의 `MUST`/`NEVER` 불변식을 100% 보존한다.
3. **실전 교훈 역반영 (Pool Feedback Loop)**: 해결한 실전 버그·엣지 케이스는 `GroundPackagePool`에 즉시 역반영한다.
4. **비결합 라이브러리 구조 유지**: 각 블록이 독립적으로 열람·검증·복사 가능하도록 유지한다.

---

## 8. GroundTalk 전용 AI 톡 · 세션 · 메모장 · 사진 요약 운영 원칙 (`agent_groundtalk.md`)

GroundTalk의 `내 메모` 톡방과 내장 AI(`agy` / Gemini / Claude / OpenAI / 통합)는 아래 5대 규칙을 영구 준수한다:

1. **일반 대화방과 100% 동일한 말풍선 형식 (`Unified Talk Bubble`)**:
   - `내 메모`의 메시지는 별도의 노션 카드 박스 대신, 일반 대화방(가족·지인 톡)과 **동일한 좌/우 말풍선 레이아웃**(`나` = 우측 정렬 `gt-bubble-me`, `AI/상대` = 좌측 정렬 `gt-bubble-peer` + 발신자 라벨)으로 표시한다.
   - 체크박스(`- [ ]` / `- [x]`), URL 링크, 자동 번역, 길게 누르기(`복사 · 글꼴 · 삭제`)는 말풍선 내부·컨텍스트 메뉴에 자연스럽게 유지한다.
2. **세션 ID 명시적 노출 & 톡 대화 주체 자동 바인딩 (`Session Identity`)**:
   - `agy` 대화를 시작하거나 재개하면 발급/선택된 세션 ID(`conversationId`)가 즉시 **이 톡의 대화 주체**가 된다.
   - 상단 헤더(`ID <8자>` 복사 가능 배지), 상단 AI 바(`세션 ID` 명시 + 복사), 각 AI 말풍선 발신자 라벨(`agy · <8자 ID>`), 입력창 안내 문구(`agy(<8자 ID>)에게 말하기`)에 세션 ID를 명시적으로 드러낸다.
   - `agy 이어하기` 시 현재 대화 중인 세션 ID를 자동으로 반영해 이어가며, 저장된 세션 목록에도 각 세션의 ID를 명시적으로 표시한다.
3. **매 세션 종료 대비 메모장 자동 명령어 준비 (`Fail-Safe Notepad Resume`)**:
   - 새 대화를 시작하든 기존 세션을 이어가든, 유저가 **언제든지 대화를 종료할 수 있다는 가정**하에 상단 메모장(`SelfNotepadStage`) 상단 구분 블록에 다음 실행/이어하기 명령어(`agy --mode auto --dangerously-skip-permissions --resume <ID>`, `agy --mode auto --new-session`, `agy --list`, `agy off`)를 자동 준비한다.
   - 사용자가 메모장 아래쪽에 직접 적어둔 개인 메모·명령어는 단 1글자도 덮어쓰거나 삭제하지 않는다.
4. **사진 기능 기반 AI 진행 흐름 요약 자동 생성 (`Visual Flow Photo Summary`)**:
   - GroundTalk 상단 사진함(`PhotoBgStage`) 기능을 활용해, AI 작업 완료 시 **[요청 → 단계별 진행 흐름 → 핵심 요약 결과 → 이어하기 ID]**를 한눈에 볼 수 있는 고대비 요약 흐름도 이미지(Canvas → WebP)를 자동 생성해 사진함에 저장한다(상단 AI 바에서 ON/OFF 및 수동 스냅샷 가능).
5. **GroundTalk 전용 회귀 차단 게이트 준수**:
   - 수정 후 반드시 `GroundTalk/frontend`에서 `npm run build`를 실행해 `verify_requirements.mjs` 전 항목 PASS 및 TypeScript 오류 `0`건을 확인하고, `GroundTalk/REQUIREMENTS.md`와 루트 `REQUIREMENTS.md`를 함께 갱신한다.
