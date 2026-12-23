# GroundTalk v3.6.0 — 요구사항 정본 (`REQUIREMENTS.md`)

1. **GTALK-01 · Ground Studio 동일 고정 커튼(Stationary Curtain) 120Hz `Ruckig+acados` WASM 5:5 스플릿터**: 상단 사진·파일 레이어(`z-20`, GPU `clip-path`)와 하단 대화 레이어(`z-10`, 전체 높이 고정)가 모두 `position: absolute; inset: 0`으로 고정되고, 중앙 `22px` 스플릿터(`z-30`, GPU `translate3d`)만 움직여 스플릿터를 위아래로 드래그해도 상·하단 컨텐츠 이동량 **`0.000 px`**를 보장한다.
2. **GTALK-02 · 가볍고 산뜻한(Airy) 한손 원스크린 동선**: 무거운 검정 블록을 제거하고 연한 스카이-슬레이트 말풍선(`#eaf2ff`), 얇은 헤어라인, 산뜻한 48px 헤더를 적용하며 불필요한 표현(`나 혼자만의 금고`·`모임방`·`봉인`)을 전면 제거한다.
3. **GTALK-03 · 종단간 암호화 파일·사진 전송 & 방별 공유 상·하단 배경**: 원격 릴레이 8MB / 같은 Wi-Fi LAN 직통 최대 **48MB** 파일·사진을 Forward-Secrecy 래칫 + MPC 워터마크 + AES-256-GCM + SHA-256 해시체인으로 전송하며(서버 RAM 96MB LRU 상한 · 디스크 저장 `0 B`), 라이트박스 줌·저장·내보내기(`shareFileBase64`) 및 방별 상단·하단 배경 동기화를 지원한다.
4. **GTALK-04 · 단일 통합 무음 NFC 대화방 · StrongBox 하드웨어 금고 · 대화방별 지문 잠금(기본 OFF, 각 방 `···` 설정에서 개별 ON/OFF) · 영구 서명키(`GTALK_KEYSTORE_B64`) · 상단 자동업데이트 배너**.
5. **GTALK-05 · 기본 문자 방식 상단 알림 + 진동 전용(무음) & Zero-Knowledge 백그라운드 수신 감시**: 새 메시지 도착 시 소리(`setSound(null, null)`) 없이 Android `IMPORTANCE_HIGH` 헤즈업 알림 + SMS 2단 진동(`[0, 140, 90, 140]`)을 울리고(동일 방은 65ms 단일 진동), 잠금화면에서는 `VISIBILITY_PRIVATE`로 본문을 마스킹하며 백그라운드에서 네이티브 경량 롱폴 워처(`startBgMailboxWatcher`)가 단일 연결로 수신을 감시한다.
6. **GTALK-06 · 터보 무등록(Unpaired) BLE 자동 직통 & 밝게 빛나는 파란색 채팅방 UI**: 1차 ADV 직접 ServiceData(`0xF19A`) 탑재 + 포그라운드 `SCAN_MODE_LOW_LATENCY`/`MATCH_MODE_AGGRESSIVE` + `WarmGattSession` 영구 링크 캐시(`CONNECTION_PRIORITY_HIGH`, MTU 517)로 0.2~0.5초 초고속 근접 연결 및 ~30~90ms 즉시 전송을 구현한다.
7. **GTALK-07 · 같은 공유기 LAN Wi-Fi 폰↔폰 초고속 직통 (`GroundTalkLanDirect`, 인터넷 `0%`)**: 같은 공유기 내 UDP `38798` 5분 회전 프라이버시 비콘(`<200ms` 탐색) + 폰↔폰 직통 TCP(`20~100 MB/s`, `TCP_NODELAY`, 최대 64 MB)로 외부 인터넷 없이도 대용량 사진·파일·영상을 초고속 송수신한다. 모든 기본 기능은 100% 무료로 제공한다.
