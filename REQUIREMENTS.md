# GroundTalk v1.0.0 — 요구사항 정본 (`REQUIREMENTS.md`)

1. **GTALK-01 · 구조적 1:1 전용 (그룹방 원천 금지)**: 프로토콜과 UI 모두에 단체방/오픈채팅 기능을 두지 않는다.
2. **GTALK-02 · 중앙 저장 0바이트 (Zero-Knowledge Blind Mailbox)**: 서버는 계정·전화번호·대화 평문을 일체 저장하지 않으며, 오직 RAM 임시 암호문 Blob만 보관 후 수신 ACK 즉시 파기한다.
3. **GTALK-03 · 대면 개통 (NFC Proof-of-Presence + 90초 1회용 코드)**: 물리 RTT ≤ 8ms NFC 거리 바운딩 및 90초 1회용 ECDH 키 교환으로 일방적 연락/스팸/피싱을 0%로 차단한다.
4. **GTALK-04 · 나 혼자만의 금고 (`vault_me`)**: 로컬 기기 AES-256-GCM 암호화 전용 비밀 공간(외부 전송 0바이트).
5. **GTALK-05 · 합의 봉인 (`SHA-256` 해시체인) & 조용히 종료 (`Burn`)**: 메시지 위변조 불가 해시체인 봉인 및 키 영구 파기(일방 연락 영구 차단).
6. **GTALK-06 · 무흔적 RAM 전용 PC 미러 (`/pc`)**: PC 하드디스크·localStorage·IndexedDB 저장 `0 B`, 폰이 유일한 금고, 창 닫기/5분 미사용/폰 끊기 즉시 RAM 백지 소거.
7. **GTALK-07 · 0-GC Julia→C11 코어 & 다중접속 5원칙**: `step_talk_ratchet.jl` → `gs_talk_core.c` (`0-GC`, ARM64 실측 통과) + 단일 SSE + 8초 19B 하트비트 + RAM 사전 gzip + 100 동시 요청 부하 검증.
