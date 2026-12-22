#!/usr/bin/env node
/**
 * GroundTalk v1.4.0 — Automated Requirements Regression Gate
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const DIST = path.join(ROOT, 'dist_ui');
const ASSETS = path.join(DIST, 'assets');

const checks = [];
const failures = [];
function check(id, desc, ok, detail = '') {
  checks.push({ id, desc, ok, detail });
  if (!ok) failures.push(`[${id}] ${desc}${detail ? ` — ${detail}` : ''}`);
}

const files = fs.existsSync(ASSETS) ? fs.readdirSync(ASSETS) : [];
const jsFile = files.find((f) => f.endsWith('.js'));
const cssFile = files.find((f) => f.endsWith('.css'));
const jsTxt = jsFile ? fs.readFileSync(path.join(ASSETS, jsFile), 'utf8') : '';
const cssTxt = cssFile ? fs.readFileSync(path.join(ASSETS, cssFile), 'utf8') : '';
const htmlTxt = fs.existsSync(path.join(DIST, 'index.html')) ? fs.readFileSync(path.join(DIST, 'index.html'), 'utf8') : '';

check('GT-01', 'dist_ui JS & CSS built & referenced in index.html', Boolean(jsFile && cssFile && htmlTxt.includes(jsFile) && htmlTxt.includes(cssFile)), `${jsFile} / ${cssFile}`);
check('GT-02', 'Tailwind v4 CSS compiled cleanly (>8KB)', cssTxt.length > 8000, `${cssTxt.length}B`);
check('GT-03', 'Ultra-clean UI (no 6-digit password box, no +NFC modal button, no manual 봉인 button)',
  !jsTxt.includes('상대방 6자리 숫자 입력') && !jsTxt.includes('+ NFC 터치') && !jsTxt.includes('봉인 ON'));
check('GT-04', 'Mandatory v1.4.0 features present (Front Name Setup, Instant Wait Push, Ambient NFC, QR PC Camera Mirror, Emoticon/Send Single Button, 5 Fonts)',
  ['내 이름을 알려주세요', '/api/mailbox/wait', '/api/mirror/wait', '나 혼자만의 금고', '폰 뒷면을 맞대면 바로 대화방이 열립니다', '폰 카메라로 QR을 찍어 바로 연결', '+ 초대', '사랑해요', 'IBM 명료체', '넓은 자간', '조용히 종료', 'RAM 소거'].every((s) => jsTxt.includes(s)));
check('GT-05', 'Relay server writes 0 bytes to disk (no fs.writeFile/appendFile/sqlite)',
  !/fs\.writeFile|fs\.appendFile|fs\.createWriteStream|better-sqlite|sqlite3/i.test(fs.readFileSync(path.join(ROOT, 'packages/pkg_talk_blind_relay/serve_talk_hub.mjs'), 'utf8')));
check('GT-06', 'Julia SSOT & schedule.toml & REQUIREMENTS.md exist',
  fs.existsSync(path.join(ROOT, 'packages/pkg_talk_crypto_core/step_talk_ratchet.jl')) &&
  fs.existsSync(path.join(ROOT, '.work/schedule.toml')) &&
  fs.existsSync(path.join(ROOT, 'REQUIREMENTS.md')));

let c11Ok = false;
let c11Detail = '';
try {
  const bin = path.join(ROOT, '.work/aot/test_talk_core_arm64');
  if (fs.existsSync(bin)) {
    const out = execFileSync(bin, [], { encoding: 'utf8', timeout: 10000 }).trim();
    c11Ok = out.includes('GROUNDTALK_C11_PASS');
    c11Detail = out;
  }
} catch (e) {
  c11Detail = String(e.message);
}
check('GT-07', '0-GC C11 crypto core self-test PASS', c11Ok, c11Detail);

const pkgDirs = fs.readdirSync(path.join(ROOT, 'packages')).filter((d) => fs.existsSync(path.join(ROOT, 'packages', d, 'package.toml')));
check('GT-08', 'Flat 1-Depth ROS2 packages declared (>=7)', pkgDirs.length >= 7, `${pkgDirs.length} packages`);
const ktTxt = fs.readFileSync(path.join(ROOT, 'app/src/main/java/ai/groundstudio/talk/MainActivity.kt'), 'utf8');
check('GT-09', 'NFC ReaderMode silences platform buzz (FLAG_READER_NO_PLATFORM_SOUNDS)', ktTxt.includes('FLAG_READER_NO_PLATFORM_SOUNDS'));

for (const c of checks) {
  console.log(`${c.ok ? 'PASS' : 'FAIL'} [${c.id}] ${c.desc}${c.detail ? ` (${c.detail})` : ''}`);
}
if (failures.length > 0) {
  console.error(`\n[GROUNDTALK GATE FAILED] ${failures.length} failure(s)`);
  process.exit(1);
}
console.log(`\n[GROUNDTALK GATE PASSED] ${checks.length}/${checks.length} checks verified.`);
