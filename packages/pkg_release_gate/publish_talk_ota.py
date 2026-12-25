#!/usr/bin/env python3
"""
GroundTalk Signed OTA Publisher (`publish_talk_ota.py`)
Single source of truth for syncing `dist_ui/` + signing `talk/relay.json`
on `HoyongNa/hoyongna.github.io`, matching `MainActivity.kt:verifyOtaManifestSignature()`.
Never leaves `otaSig` stale or `talk/assets/*` missing.
"""
import argparse
import base64
import hashlib
import json
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request

ROOT = pathlib.Path("/data/data/com.termux/files/home/ground_studio_mobile/GroundTalk")
MAIN_KT = ROOT / "app/src/main/java/ai/groundstudio/talk/MainActivity.kt"
DIST_DIR = ROOT / "dist_ui"
PRIV_KEY = pathlib.Path("/data/data/com.termux/files/home/.config/groundtalk/ota_ecdsa_p256_priv.pem")


def extract_pinned_pub_pem() -> str:
    txt = MAIN_KT.read_text(encoding="utf-8")
    m = re.search(r'PINNED_OTA_ECDSA_PUB_B64\s*=\s*"([^"]+)"', txt)
    if not m:
        raise RuntimeError("PINNED_OTA_ECDSA_PUB_B64 not found in MainActivity.kt")
    b64 = m.group(1)
    return "-----BEGIN PUBLIC KEY-----\n" + "\n".join(b64[i : i + 64] for i in range(0, len(b64), 64)) + "\n-----END PUBLIC KEY-----\n"


def canonical_payload(manifest: dict) -> str:
    ver = str(manifest.get("version", "")).strip()
    apk_code = int(manifest.get("apkVersionCode", 0))
    apk_sha = str(manifest.get("apkSha256", "")).strip().lower()
    ui_hash = str(manifest.get("uiHash", "")).strip()
    hashes = manifest.get("uiAssetHashes", {})
    pairs = sorted(f"{k}={str(v).strip().lower()}" for k, v in hashes.items())
    return f"{ver}|{apk_code}|{apk_sha}|{ui_hash}|{','.join(pairs)}"


def verify_live(base_url: str = "https://hoyongna.github.io/talk/") -> None:
    manifest_url = f"{base_url}relay.json?_t={int(__import__('time').time())}"
    raw = urllib.request.urlopen(manifest_url, timeout=15).read().decode("utf-8")
    m = json.loads(raw)
    pub_pem = extract_pinned_pub_pem()
    canon = canonical_payload(m)
    sig_b64 = str(m.get("otaSig", "")).strip()
    assert sig_b64, "otaSig missing in live relay.json"
    with tempfile.NamedTemporaryFile("w") as fp, tempfile.NamedTemporaryFile("wb") as fm, tempfile.NamedTemporaryFile("wb") as fs:
        fp.write(pub_pem)
        fp.flush()
        fm.write(canon.encode("utf-8"))
        fm.flush()
        fs.write(base64.b64decode(sig_b64))
        fs.flush()
        r = subprocess.run(["openssl", "dgst", "-sha256", "-verify", fp.name, "-signature", fs.name, fm.name], capture_output=True, text=True)
        if r.returncode != 0:
            raise RuntimeError(f"LIVE otaSig verification FAILED: {r.stderr.strip()}")
    for rel in m.get("uiAssets", []):
        data = urllib.request.urlopen(f"{base_url}{rel}?_v={m['uiHash']}", timeout=15).read()
        got = hashlib.sha256(data).hexdigest()
        exp = str(m["uiAssetHashes"][rel]).lower()
        if got != exp:
            raise RuntimeError(f"LIVE hash mismatch for {rel}: got={got} exp={exp}")
    print(f"LIVE VERIFY OK: version={m['version']} apkVersionCode={m['apkVersionCode']} assets={len(m['uiAssets'])} otaSig=Verified OK")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--verify-only", action="store_true")
    ap.add_argument("--version-name", default="")
    ap.add_argument("--version-code", type=int, default=0)
    ap.add_argument("--apk-url", default="")
    ap.add_argument("--apk-sha256", default="")
    ap.add_argument("--relay-url", default="")
    args = ap.parse_args()

    if args.verify_only:
        verify_live()
        return 0

    with tempfile.TemporaryDirectory(prefix="gt_pages_") as td:
        subprocess.run(["git", "clone", "--depth", "1", "https://github.com/HoyongNa/hoyongna.github.io.git", td], check=True)
        talk_dir = pathlib.Path(td) / "talk"
        relay_path = talk_dir / "relay.json"
        j = json.loads(relay_path.read_text(encoding="utf-8"))

        assets_dst = talk_dir / "assets"
        if assets_dst.exists():
            shutil.rmtree(assets_dst)
        shutil.copytree(DIST_DIR / "assets", assets_dst)
        for name in ("index.html", "icon.svg", "manifest.webmanifest", "install.html"):
            if (DIST_DIR / name).exists():
                shutil.copy2(DIST_DIR / name, talk_dir / name)

        ui_assets = []
        ui_hashes = {}
        for p in sorted(talk_dir.rglob("*")):
            if p.is_file() and p.name != "relay.json":
                rel = p.relative_to(talk_dir).as_posix()
                ui_assets.append(rel)
                ui_hashes[rel] = hashlib.sha256(p.read_bytes()).hexdigest()
        ui_assets.sort()
        ui_hash = hashlib.sha256(",".join(f"{k}={ui_hashes[k]}" for k in sorted(ui_hashes)).encode()).hexdigest()[:12]

        ver_name = args.version_name or j.get("apkVersionName", "4.2.0")
        ver_code = args.version_code or int(j.get("apkVersionCode", 447))
        ver = f"v{ver_name}-{ui_hash}"

        j.update(
            {
                "service": "GroundTalk",
                "version": ver,
                "apkVersionCode": ver_code,
                "apkVersionName": ver_name,
                "apkUrl": args.apk_url or j["apkUrl"],
                "apkSha256": (args.apk_sha256 or j["apkSha256"]).lower(),
                "relayUrl": (args.relay_url or j["relayUrl"]).rstrip("/"),
                "uiHash": ui_hash,
                "uiVersion": ver,
                "uiAssets": ui_assets,
                "uiAssetHashes": ui_hashes,
                "otaSigAlg": "SHA256withECDSA",
            }
        )

        canon = canonical_payload(j)
        with tempfile.NamedTemporaryFile("wb") as fm, tempfile.NamedTemporaryFile("wb") as fs:
            fm.write(canon.encode("utf-8"))
            fm.flush()
            subprocess.run(["openssl", "dgst", "-sha256", "-sign", str(PRIV_KEY), "-out", fs.name, fm.name], check=True)
            sig_b64 = base64.b64encode(pathlib.Path(fs.name).read_bytes()).decode("ascii")
        j["otaSig"] = sig_b64
        j["otaSignature"] = sig_b64
        relay_path.write_text(json.dumps(j, indent=2) + "\n", encoding="utf-8")

        subprocess.run(["git", "-C", td, "add", "-A", "talk/"], check=True)
        subprocess.run(["git", "-C", td, "commit", "-m", f"chore(talk): publish GroundTalk {ver} (vc {ver_code}) signed OTA"], check=True)
        subprocess.run(["git", "-C", td, "push", "origin", "main"], check=True)
        print(f"PUSHED {ver} (vc {ver_code})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
