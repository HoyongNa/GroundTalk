# GroundTalk v3.5.0 — 요구사항 정본 (`REQUIREMENTS.md`)

1. **GTALK-01 · Ground Studio 동일 고정 커튼(Stationary Curtain) 120Hz `Ruckig+acados` WASM 5:5 스플릿터**: 상단 사진·파일 레이어(`z-20`, GPU `clip-path`)와 하단 대화 레이어(`z-10`, 전체 높이 고정)가 모두 `position: absolute; inset: 0`으로 고정되고, 중앙 `22px` 스플릿터(`z-30`, GPU `translate3d`)만 움직여 스플릿터를 위아래로 드래그해도 상·하단 컨텐츠 이동량 **`0.000 px`**를 보장한다.
2. **GTALK-02 · 가볍고 산뜻한(Airy) 한손 원스크린 동선**: 무거운 검정 블록을 제거하고 연한 스카이-슬레이트 말풍선(`#eaf2ff`), 얇은 헤어라인, 산뜻한 48px 헤더를 적용하며 불필요한 표현(`나 혼자만의 금고`·`모임방`·`봉인`)을 전면 제거한다.
3. **GTALK-03 · 종단간 암호화 파일·사진 전송 & 방별 공유 상·하단 배경**: 최대 8MB 파일 및 WebP/EXIF 제거 사진을 Forward-Secrecy 래칫 + MPC 워터마크 + AES-256-GCM + SHA-256 해시체인으로 전송하며(서버 RAM 96MB LRU 상한 · 디스크 저장 `0 B`), 라이트박스 줌·저장·내보내기(`shareFileBase64`) 및 방별 상단·하단 배경 동기화를 지원한다.
4. **GTALK-04 · 단일 통합 무음 NFC 대화방 · StrongBox 하드웨어 금고 · 대화방별 지문 잠금(기본 OFF, 각 방 `···` 설정에서 개별 ON/OFF) · 영구 서명키(`GTALK_KEYSTORE_B64`) · 상단 자동업데이트 배너**.
5. **GTALK-05 · 기본 문자 방식 상단 알림 + 진동 전용(무음) & Zero-Knowledge 백그라운드 수신 감시**: 새 메시지 도착 시 소리(`setSound(null, null)`) 없이 Android `IMPORTANCE_HIGH` 헤즈업 알림 + SMS 2단 진동(`[0, 140, 90, 140]`)을 울리고(동일 방은 65ms 단일 진동), 잠금화면에서는 `VISIBILITY_PRIVATE`로 본문을 마스킹하며 백그라운드에서 네이티브 경량 롱폴 워처(`startBgMailboxWatcher`)가 단일 연결로 수신을 감시한다.
6. **GTALK-06 · 무등록(Unpaired) BLE 자동 직통 통신 & 밝게 빛나는 파란색 채팅방 UI**: OS 블루투스 등록·PIN 없이 5분 회전 프라이버시 비콘(`GT_BLE_V1`)으로 근접 자동 인식하여 오프라인에서도 E2E 암호화 메시지를 BLE GATT 청크 전송으로 송수신하며, 블루투스 직통 가능 방은 밝은 사파이어 블루로 빛난다. 모든 기본 기능은 100% 무료로 제공한다.
