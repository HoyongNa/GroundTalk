#!/usr/bin/env python3
"""Ground Studio Mobile v7.4.0 — Standalone Linux + Python Venv Runtime Bundler.

Downloads official arm64-v8a binaries from the Termux stable repository:
  bash, busybox, python (3.x + stdlib + venv), python-ensurepip-wheels (pip),
  git, curl, ca-certificates + exact transitive shared libraries.

Packages them into Android-14/15/16 (targetSdk 34, SELinux W^X) legal layout:
  1. Executables  -> app/src/main/jniLibs/arm64-v8a/libgs_<name>.so
  2. Python C-ext -> app/src/main/jniLibs/arm64-v8a/libpyext_<clean>.so
  3. Shared libs  -> app/src/main/jniLibs/arm64-v8a/lib<clean>.so (SONAME & DT_NEEDED patched via patchelf)
  4. Python stdlib + ensurepip wheels -> app/src/main/assets/runtime/python_stdlib.zip
  5. TLS CA bundle + symlink manifest -> app/src/main/assets/runtime/{cacert.pem,runtime_manifest.json}

Enforces 100% ELF DT_NEEDED closure + zero Termux RPATH + zero libtermux.so!
"""
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
JNILIBS_DIR = ROOT / "app" / "src" / "main" / "jniLibs" / "arm64-v8a"
ASSETS_RT_DIR = ROOT / "app" / "src" / "main" / "assets" / "runtime"
WORK_DIR = ROOT / ".work" / "android_runtime_bundle"
CACHE_DIR = WORK_DIR / "deb_cache"
STAGE_DIR = WORK_DIR / "stage"

REPO_BASE = "https://packages.termux.dev/apt/termux-main"
PACKAGES_URL = f"{REPO_BASE}/dists/stable/main/binary-aarch64/Packages"

ROOT_PACKAGES = [
    "bash",
    "busybox",
    "python",
    "python-ensurepip-wheels",
    "git",
    "curl",
    "ca-certificates",
    "libc++",
    "libandroid-glob",
]

SKIP_PACKAGES = {
    "termux-tools",
    "termux-exec",
    "termux-licenses",
    "termux-am",
    "termux-am-socket",
    "termux-keyring",
    "less",
    "dpkg",
    "apt",
    "mandoc",
    "debianutils",
    "dos2unix",
    "ed",
    "diffutils",
    "patch",
    "perl",
    "openssh",
    "openssh-sftp-server",
    "libllvm",
    "clang",
    "coreutils",
    "findutils",
    "gawk",
    "sed",
    "tar",
    "grep",
    "gzip",
    "unzip",
    "procps",
    "psmisc",
    "net-tools",
    "inetutils",
    "nano",
    "vim",
}

# Standard Android NDK / Bionic libraries guaranteed present on all arm64-v8a devices (API 26+)
ANDROID_SYSTEM_LIBS = {
    "libc.so",
    "libm.so",
    "libdl.so",
    "liblog.so",
    "libandroid.so",
    "libstdc++.so",
    "libz.so",
    "libOpenSLES.so",
    "libEGL.so",
    "libGLESv2.so",
    "libjnigraphics.so",
    "libmediandk.so",
    "libnativewindow.so",
    "libsync.so",
    "libvulkan.so",
}

BUSY_APPLETS = [
    "ls", "cat", "cp", "mv", "rm", "mkdir", "rmdir", "touch", "pwd", "echo",
    "printf", "head", "tail", "grep", "egrep", "fgrep", "sed", "awk", "cut",
    "sort", "uniq", "wc", "tr", "find", "xargs", "tar", "gzip", "gunzip",
    "unzip", "chmod", "chown", "ln", "readlink", "realpath", "basename",
    "dirname", "env", "which", "whoami", "id", "uname", "date", "sleep",
    "ps", "top", "kill", "df", "du", "free", "clear", "reset", "less", "more",
    "vi", "diff", "tee", "seq", "yes", "true", "false", "test", "[", "expr",
    "md5sum", "sha256sum", "base64", "hexdump", "od", "stat", "mktemp",
    "ping", "nc", "wget", "uptime", "hostname", "nproc", "nohup", "timeout",
    "watch", "killall", "pkill", "pgrep", "xargs", "wc", "sort", "uniq",
]


def run_cmd(cmd: list[str], check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, check=check, capture_output=True, text=True)


def fetch_url(url: str, dest: Path) -> None:
    if dest.exists() and dest.stat().st_size > 0:
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": "GroundStudioMobileBuilder/7.4"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        tmp = dest.with_suffix(dest.suffix + ".tmp")
        with open(tmp, "wb") as f:
            shutil.copyfileobj(resp, f)
        tmp.replace(dest)


def parse_packages_index(raw_text: str) -> dict[str, dict[str, str]]:
    pkgs: dict[str, dict[str, str]] = {}
    cur: dict[str, str] = {}
    last_key = ""
    for line in raw_text.splitlines():
        if not line.strip():
            if "Package" in cur:
                pkgs[cur["Package"]] = cur
            cur = {}
            last_key = ""
            continue
        if line.startswith((" ", "\t")) and last_key:
            cur[last_key] += "\n" + line.strip()
        elif ":" in line:
            k, v = line.split(":", 1)
            cur[k.strip()] = v.strip()
            last_key = k.strip()
    if "Package" in cur:
        pkgs[cur["Package"]] = cur
    return pkgs


def resolve_packages(index: dict[str, dict[str, str]], roots: list[str]) -> list[str]:
    selected: list[str] = []
    seen: set[str] = set()
    queue: list[str] = list(roots)
    while queue:
        pkg = queue.pop(0)
        if pkg in seen or pkg in SKIP_PACKAGES:
            continue
        meta = index.get(pkg)
        if not meta:
            continue
        seen.add(pkg)
        selected.append(pkg)
        for field in ("Pre-Depends", "Depends"):
            raw = meta.get(field, "")
            if not raw:
                continue
            for item in raw.split(","):
                alts = [a.strip() for a in item.split("|")]
                chosen = None
                for alt in alts:
                    name = re.sub(r"\s*\(.*?\)", "", alt).split(":")[0].strip()
                    if not name or name in SKIP_PACKAGES:
                        continue
                    if name in index:
                        chosen = name
                        break
                if chosen and chosen not in seen:
                    queue.append(chosen)
    return selected


def is_elf(path: Path) -> bool:
    try:
        with open(path, "rb") as f:
            return f.read(4) == b"\x7fELF"
    except OSError:
        return False


def get_elf_needed(path: Path) -> list[str]:
    res = run_cmd(["patchelf", "--print-needed", str(path)], check=False)
    if res.returncode != 0:
        return []
    return [ln.strip() for ln in res.stdout.splitlines() if ln.strip()]


def normalize_lib_soname(orig_name: str) -> str:
    """Convert any Linux SONAME (e.g. libcrypto.so.3, libpython3.14.so.1.0) into Android-legal lib*.so."""
    if orig_name in ANDROID_SYSTEM_LIBS:
        return orig_name
    if re.match(r"^lib[A-Za-z0-9_+-]+\.so$", orig_name):
        return orig_name
    stem = orig_name
    if not stem.startswith("lib"):
        stem = "lib" + stem
    if ".so." in stem:
        left, right = stem.split(".so.", 1)
        clean_left = re.sub(r"[^A-Za-z0-9_+-]", "_", left)
        clean_right = re.sub(r"[^A-Za-z0-9_+-]", "_", right)
        return f"{clean_left}_{clean_right}.so"
    stem = re.sub(r"\.so$", "", stem)
    clean = re.sub(r"[^A-Za-z0-9_+-]", "_", stem)
    return f"{clean}.so"


def normalize_pyext_name(orig_name: str) -> str:
    stem = re.sub(r"\.so.*$", "", orig_name)
    clean = re.sub(r"[^A-Za-z0-9_]", "_", stem).strip("_")
    return f"libpyext_{clean}.so"


def find_real_lib(usr_lib: Path, soname: str) -> Path | None:
    cand = usr_lib / soname
    if cand.exists() or cand.is_symlink():
        real = cand.resolve()
        if real.is_file() and is_elf(real):
            return real
    # Fallback: search subdirs (e.g. usr/lib/openssl or usr/lib/...)
    for hit in usr_lib.rglob(soname):
        real = hit.resolve()
        if real.is_file() and is_elf(real):
            return real
    return None


def main() -> None:
    if shutil.which("patchelf") is None:
        print("[ERROR] patchelf not found. Install with: sudo apt-get install -y patchelf", file=sys.stderr)
        sys.exit(1)
    if shutil.which("dpkg-deb") is None:
        print("[ERROR] dpkg-deb not found.", file=sys.stderr)
        sys.exit(1)

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    if STAGE_DIR.exists():
        shutil.rmtree(STAGE_DIR)
    STAGE_DIR.mkdir(parents=True, exist_ok=True)

    idx_path = CACHE_DIR / "Packages"
    print(f"[1/6] Downloading Termux aarch64 package index...")
    fetch_url(PACKAGES_URL, idx_path)
    index = parse_packages_index(idx_path.read_text(encoding="utf-8", errors="ignore"))
    selected = resolve_packages(index, ROOT_PACKAGES)
    print(f"[2/6] Resolved {len(selected)} packages: {', '.join(selected)}")

    for pkg in selected:
        meta = index[pkg]
        rel_fn = meta["Filename"]
        deb_name = Path(rel_fn).name
        deb_dest = CACHE_DIR / deb_name
        fetch_url(f"{REPO_BASE}/{rel_fn}", deb_dest)
        run_cmd(["dpkg-deb", "-x", str(deb_dest), str(STAGE_DIR)])

    usr_dir = STAGE_DIR / "data" / "data" / "com.termux" / "files" / "usr"
    usr_bin = usr_dir / "bin"
    usr_lib = usr_dir / "lib"

    # Detect exact python3.X version
    py_dirs = sorted(p for p in usr_lib.glob("python3.*") if p.is_dir())
    if not py_dirs:
        print("[ERROR] Python stdlib directory not found in extracted stage!", file=sys.stderr)
        sys.exit(1)
    py_dir = py_dirs[-1]
    py_ver = py_dir.name.replace("python", "")
    print(f"[3/6] Detected Python {py_ver} at {py_dir}")

    # Prepare clean output dirs
    if JNILIBS_DIR.exists():
        shutil.rmtree(JNILIBS_DIR)
    JNILIBS_DIR.mkdir(parents=True, exist_ok=True)
    if ASSETS_RT_DIR.exists():
        shutil.rmtree(ASSETS_RT_DIR)
    ASSETS_RT_DIR.mkdir(parents=True, exist_ok=True)

    # Track all generated ELFs and canonical library mappings
    generated_execs: list[Path] = []
    generated_exts: list[Path] = []
    bin_symlinks: dict[str, str] = {}
    git_core_symlinks: dict[str, str] = {}
    dynload_symlinks: dict[str, str] = {}

    def copy_exec(src_rel: str, out_lib_name: str) -> Path:
        src = (usr_dir / src_rel).resolve()
        if not src.is_file() or not is_elf(src):
            raise RuntimeError(f"Expected ELF executable missing: {usr_dir / src_rel}")
        dst = JNILIBS_DIR / out_lib_name
        shutil.copy2(src, dst)
        dst.chmod(0o755)
        generated_execs.append(dst)
        return dst

    copy_exec("bin/bash", "libgs_bash.so")
    bin_symlinks["bash"] = "libgs_bash.so"
    bin_symlinks["sh"] = "libgs_bash.so"

    copy_exec("bin/busybox", "libgs_busybox.so")
    bin_symlinks["busybox"] = "libgs_busybox.so"

    copy_exec(f"bin/python{py_ver}", "libgs_python3.so")
    bin_symlinks["python3"] = "libgs_python3.so"
    bin_symlinks["python"] = "libgs_python3.so"
    bin_symlinks[f"python{py_ver}"] = "libgs_python3.so"

    copy_exec("bin/git", "libgs_git.so")
    bin_symlinks["git"] = "libgs_git.so"

    copy_exec("libexec/git-core/git-remote-http", "libgs_git_remote_http.so")
    for gh in ("git-remote-http", "git-remote-https", "git-remote-ftp", "git-remote-ftps"):
        git_core_symlinks[gh] = "libgs_git_remote_http.so"

    copy_exec("bin/curl", "libgs_curl.so")
    bin_symlinks["curl"] = "libgs_curl.so"

    # Copy Python C extensions (lib-dynload/*.so)
    dynload_dir = py_dir / "lib-dynload"
    if dynload_dir.is_dir():
        for ext_so in sorted(dynload_dir.glob("*.so")):
            real_ext = ext_so.resolve()
            if not is_elf(real_ext):
                continue
            mapped = normalize_pyext_name(ext_so.name)
            dst = JNILIBS_DIR / mapped
            shutil.copy2(real_ext, dst)
            dst.chmod(0o755)
            generated_exts.append(dst)
            dynload_symlinks[ext_so.name] = mapped

    # Recursively discover all transitive DT_NEEDED shared libraries
    # Map real_file_path -> canonical mapped_soname, and orig_soname -> canonical mapped_soname
    real_to_mapped: dict[Path, str] = {}
    soname_alias_map: dict[str, str] = {}
    scan_queue: list[Path] = list(generated_execs) + list(generated_exts)
    scanned: set[Path] = set()

    print(f"[4/6] Resolving transitive ELF shared library closure...")
    while scan_queue:
        cur_elf = scan_queue.pop(0)
        if cur_elf in scanned:
            continue
        scanned.add(cur_elf)
        for dep in get_elf_needed(cur_elf):
            if dep in ANDROID_SYSTEM_LIBS:
                continue
            if dep in soname_alias_map:
                continue
            real_lib = find_real_lib(usr_lib, dep)
            if real_lib is None:
                raise RuntimeError(f"Unresolved DT_NEEDED '{dep}' required by {cur_elf.name}")
            if real_lib in real_to_mapped:
                soname_alias_map[dep] = real_to_mapped[real_lib]
            else:
                mapped_name = normalize_lib_soname(dep)
                # Ensure unique filename if two distinct real libs collide
                while (JNILIBS_DIR / mapped_name).exists() and mapped_name not in real_to_mapped.values():
                    mapped_name = mapped_name[:-3] + "_x.so"
                dst = JNILIBS_DIR / mapped_name
                shutil.copy2(real_lib, dst)
                dst.chmod(0o755)
                real_to_mapped[real_lib] = mapped_name
                soname_alias_map[dep] = mapped_name
                scan_queue.append(dst)

    # Patch SONAME, DT_NEEDED, and strip Termux RPATH on EVERY generated .so in JNILIBS_DIR
    print(f"[5/6] Patching {len(list(JNILIBS_DIR.glob('*.so')))} ELF binaries with patchelf...")
    exec_names = {p.name for p in generated_execs}
    for elf_path in sorted(JNILIBS_DIR.glob("*.so")):
        run_cmd(["patchelf", "--remove-rpath", str(elf_path)], check=False)
        if elf_path.name not in exec_names:
            run_cmd(["patchelf", "--set-soname", elf_path.name, str(elf_path)])
        for dep in get_elf_needed(elf_path):
            if dep in ANDROID_SYSTEM_LIBS:
                continue
            new_dep = soname_alias_map.get(dep)
            if new_dep and new_dep != dep:
                run_cmd(["patchelf", "--replace-needed", dep, new_dep, str(elf_path)])

    # Strict 100% ELF Closure Verification Gate
    all_packaged = {p.name for p in JNILIBS_DIR.glob("*.so")}
    assert "libtermux.so" not in all_packaged, "libtermux.so must NEVER be packaged!"
    for elf_path in sorted(JNILIBS_DIR.glob("*.so")):
        rpath = run_cmd(["patchelf", "--print-rpath", str(elf_path)], check=False).stdout.strip()
        if "/data/data/com.termux" in rpath:
            raise RuntimeError(f"Termux RPATH leaked in {elf_path.name}: {rpath}")
        for dep in get_elf_needed(elf_path):
            if dep not in ANDROID_SYSTEM_LIBS and dep not in all_packaged:
                raise RuntimeError(f"ELF closure broken: {elf_path.name} needs missing '{dep}'")

    # Pack Python stdlib + ensurepip pip wheel into assets/runtime/python_stdlib.zip
    print(f"[6/6] Packing Python {py_ver} stdlib + venv + ensurepip wheels & CA bundle...")
    stdlib_zip = ASSETS_RT_DIR / "python_stdlib.zip"
    skip_dirs = {"lib-dynload", "__pycache__", "test", "tkinter", "turtledemo", "idlelib", "pydoc_data"}
    file_count = 0
    with zipfile.ZipFile(stdlib_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for root_str, dirs, files in os.walk(py_dir):
            root_p = Path(root_str)
            rel_root = root_p.relative_to(py_dir)
            # Prune unwanted directories
            dirs[:] = [
                d for d in sorted(dirs)
                if d not in skip_dirs and not (d == "test" and rel_root.name in ("unittest", "ctypes", "sqlite3", "email", "json", "distutils"))
            ]
            for fn in sorted(files):
                if fn.endswith((".pyc", ".pyo")):
                    continue
                if rel_root.as_posix() == "ensurepip/_bundled" and fn.startswith("setuptools"):
                    continue
                full_p = root_p / fn
                if not full_p.is_file():
                    continue
                arc = (rel_root / fn).as_posix()
                # Preserve PYTHONHOME inside venv activate scripts so standalone Android venv finds stdlib!
                if arc == "venv/scripts/common/activate":
                    txt = full_p.read_text(encoding="utf-8", errors="ignore")
                    txt = txt.replace(
                        'unset PYTHONHOME',
                        '# Ground Studio Mobile: keep PYTHONHOME pointing to embedded $PREFIX',
                    )
                    zf.writestr(arc, txt.encode("utf-8"))
                else:
                    zf.write(full_p, arc)
                file_count += 1

    cert_src = usr_dir / "etc" / "tls" / "cert.pem"
    if cert_src.exists():
        shutil.copy2(cert_src.resolve(), ASSETS_RT_DIR / "cacert.pem")

    manifest = {
        "pyVer": py_ver,
        "binSymlinks": bin_symlinks,
        "dynloadSymlinks": dynload_symlinks,
        "gitCoreSymlinks": git_core_symlinks,
        "busyboxApplets": sorted(set(BUSY_APPLETS)),
    }
    (ASSETS_RT_DIR / "runtime_manifest.json").write_text(
        json.dumps(manifest, indent=2, sort_keys=True), encoding="utf-8"
    )

    jni_bytes = sum(p.stat().st_size for p in JNILIBS_DIR.glob("*.so"))
    asset_bytes = sum(p.stat().st_size for p in ASSETS_RT_DIR.iterdir() if p.is_file())
    print(
        f"STANDALONE_RUNTIME_BUNDLE_PASS: "
        f"jniLibs={len(all_packaged)} ELFs ({jni_bytes / 1e6:.2f} MB), "
        f"python_stdlib={file_count} files ({stdlib_zip.stat().st_size / 1e6:.2f} MB), "
        f"assets_total={asset_bytes / 1e6:.2f} MB, ELF_CLOSURE=100%"
    )


if __name__ == "__main__":
    main()
