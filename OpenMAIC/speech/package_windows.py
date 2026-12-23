"""Build the Windows x64 classroom ZIP. Run with the project's speech venv."""
import argparse
import hashlib
import importlib.metadata as metadata
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import sysconfig
import tempfile
import urllib.request
import zipfile

from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

from engine import _find_kokoro_files
from manage import FILES, HERE, MODELS, ROOT, valid

CACHE = ROOT / ".tools" / "portable-cache"
OUTPUT = ROOT.parent / "release" / "AI-Teacher-Zh-Jp-Windows-x64.zip"
ARCHIVE_ROOT = "语言课堂"
PYTHON_ZIP = "python-3.13.9-embed-amd64.zip"
NODE_ZIP = "node-v24.15.0-win-x64.zip"
DOWNLOADS = {
    PYTHON_ZIP: ("https://www.python.org/ftp/python/3.13.9/" + PYTHON_ZIP,
                 "91d828c2da3a029b41699e918674a0cb379c02cf20dab9c501306885f837402a"),
    NODE_ZIP: ("https://nodejs.org/dist/v24.15.0/" + NODE_ZIP,
               "cc5149eabd53779ce1e7bdc5401643622d0c7e6800ade18928a767e940bb0e62"),
    "SenseVoice-MODEL_LICENSE.txt": (
        "https://raw.githubusercontent.com/modelscope/FunASR/58830eca4012644aac0c3218c3ccc7d98f003fda/MODEL_LICENSE",
        "7dba975a2069691db4992b0592d70828b330d2f8a30a71450f4e152a554e84f8"),
    "Japanese-HuBERT-LICENSE.txt": (
        "https://huggingface.co/air-air/japanese-hubert-base-phoneme-ctc-v4-ONNX/resolve/a36617c5fbf7cfde02caa067716961c03cf4d87e/LICENSE",
        "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30"),
    "Japanese-HuBERT-README.md": (
        "https://huggingface.co/air-air/japanese-hubert-base-phoneme-ctc-v4-ONNX/raw/a36617c5fbf7cfde02caa067716961c03cf4d87e/README.md",
        "1c5cb53085c66ff8ac7ef78fd11fc815f831dfae4050bd7c15d2848dc216583d"),
}


def cached(name):
    url, digest = DOWNLOADS[name]
    dest = CACHE / name
    if valid(dest, digest):
        return dest
    temp = None
    try:
        with tempfile.NamedTemporaryFile(dir=CACHE, delete=False) as output:
            temp = Path(output.name)
            with urllib.request.urlopen(url, timeout=80) as source:
                shutil.copyfileobj(source, output, 1024 * 1024)
        if not valid(temp, digest):
            raise ValueError("Download integrity check failed: " + name)
        temp.replace(dest)
    finally:
        if temp:
            temp.unlink(missing_ok=True)
    return dest


def copy(src, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dest)


def package_dirs(modules):
    for child in sorted(modules.iterdir()):
        if child.name.startswith(".") or not child.is_dir():
            continue
        if child.name.startswith("@"):
            for item in sorted(child.iterdir()):
                if item.is_dir():
                    yield child.name + "/" + item.name, item
        else:
            yield child.name, child


def is_link(path):
    return path.is_symlink() or path.is_junction()


def copy_web_modules(traced, web):
    """Hoist traced package files. Nest version conflicts at the actual requesting package.

    pnpm's junctions in a Windows standalone build can point back to the
    builder's original drive. The archive contains real directories only.
    """
    modules = traced / "node_modules"
    payloads, defaults, dependencies = {}, {}, {}

    def original(path):
        resolved = path.resolve()
        if resolved.is_relative_to(traced):
            resolved = (ROOT / resolved.relative_to(traced)).resolve()
        return resolved

    for slot in sorted((modules / ".pnpm").iterdir()):
        siblings = slot / "node_modules"
        if not siblings.is_dir():
            continue
        siblings_list = list(package_dirs(siblings))
        for name, path in siblings_list:
            if is_link(path):
                continue
            key = original(path)
            payloads[key] = path
            defaults.setdefault(name, key)
            dependencies[key] = {alias: original(target) for alias, target in siblings_list if is_link(target)}
    for name, path in package_dirs(modules):
        key = original(path)
        if not is_link(path):
            payloads[key] = path
            dependencies.setdefault(key, {})
        if key not in payloads:
            raise ValueError(f"Traced package has no payload: {name} ({key})")
        defaults[name] = key

    def reject_nested_links(directory, names):
        for name in names:
            child = Path(directory) / name
            if is_link(child):
                raise ValueError(f"Unexpected nested link inside traced package: {child}")
        return []

    def emit(key, dest, visible):
        shutil.copytree(payloads[key], dest, dirs_exist_ok=True, ignore=reject_nested_links)
        overrides = {alias: target for alias, target in dependencies[key].items()
                     if visible.get(alias) != target}
        for alias, target in overrides.items():
            if target not in payloads:
                raise ValueError(f"Missing traced dependency {alias} of {key.name}")
            emit(target, dest / "node_modules" / alias, visible | overrides)

    for name, key in defaults.items():
        emit(key, web / "node_modules" / name, defaults)


def copy_web(bundle):
    traced = ROOT / ".next" / "standalone"
    web = bundle / "web"
    copy(traced / "package.json", web / "package.json")
    # Next serializes three absolute build-machine paths in the launch config.
    # Rebind these when the distributed server starts in its new directory.
    source = (traced / "server.js").read_text(encoding="utf-8").splitlines()
    for i, line in enumerate(source):
        if line.startswith("const nextConfig = "):
            config = json.loads(line.removeprefix("const nextConfig = ").rstrip(";"))
            for key in ("repoRoot", "outputFileTracingRoot"):
                config.pop(key, None)
            config.get("turbopack", {}).pop("root", None)
            source[i] = ("const nextConfig = " + json.dumps(config, separators=(",", ":"))
                         + "\nnextConfig.repoRoot = nextConfig.outputFileTracingRoot = dir;"
                         + "\nif (nextConfig.turbopack) nextConfig.turbopack.root = dir;")
            break
    else:
        raise ValueError("Unexpected Next standalone server format")
    (web / "server.js").write_text("\n".join(source) + "\n", encoding="utf-8")
    shutil.copytree(traced / ".next", web / ".next",
                    ignore=shutil.ignore_patterns("*.nft.json", "*.map", "cache", "dev", "diagnostics", "types"))
    shutil.copytree(ROOT / ".next" / "static", web / ".next" / "static", dirs_exist_ok=True)
    # Add application assets, not the workspace data, logs or provider configurations.
    for folder in ("lib", "skills", "packages"):
        shutil.copytree(traced / folder, web / folder)
    for folder in ("lib/prompts", "packages/@openmaic/generation/templates",
                   "packages/@openmaic/generation/snippets", "packages/@openmaic/generation/prompts-pbl"):
        for file in (ROOT / folder).rglob("*.md"):
            copy(file, web / file.relative_to(ROOT))
    public = subprocess.check_output(["git", "ls-files", "-z", "public"], cwd=ROOT).decode().split("\0")
    for name in filter(None, public):
        copy(ROOT / name, web / name)
    shutil.copytree(ROOT / "public/vendor/maic-importer", web / "public/vendor/maic-importer", dirs_exist_ok=True)
    copy_web_modules(traced, web)


def copy_python(bundle):
    runtime = bundle / "runtime" / "python"
    with zipfile.ZipFile(cached(PYTHON_ZIP)) as archive:
        archive.extractall(runtime)
    (runtime / "python313._pth").write_text(
        "python313.zip\n.\nLib/site-packages\n../../speech\n", encoding="ascii")
    site_dirs = [
        ROOT / "data/japanese-speech/venv/Lib/site-packages",
        ROOT.parent / "data/kokoro/site-packages",
        MODELS / "kokoro/site-packages",
    ]
    installed = {}
    for site in site_dirs:
        if not site.is_dir():
            continue
        for dist in metadata.distributions(path=[str(site)]):
            cname = canonicalize_name(dist.metadata["Name"])
            installed.setdefault(cname, (dist, site))
    queue = [Requirement(line) for line in (HERE / "requirements.txt").read_text().splitlines() if line.strip()]
    copied = set()
    while queue:
        req = queue.pop()
        if req.marker and not req.marker.evaluate():
            continue
        name = canonicalize_name(req.name)
        entry = installed.get(name)
        if not entry or not req.specifier.contains(entry[0].version, prereleases=True):
            raise ValueError(f"Speech environment does not satisfy {req}; run setup first")
        if name in copied:
            continue
        dist, site = entry
        copied.add(name)
        queue.extend(Requirement(dep) for dep in (dist.requires or []))
        for member in dist.files or []:
            rel = Path(member)
            if ".." in rel.parts or "__pycache__" in rel.parts or rel.suffix in (".pyc", ".pyo"):
                continue
            if rel.name == "direct_url.json" or rel.is_absolute() or "tests" in rel.parts:
                continue
            src_file = site / rel
            if not src_file.is_file():
                continue
            copy(src_file, runtime / "Lib" / "site-packages" / rel)
    return {name: installed[name][0].version for name in sorted(copied)}


def copy_vc_runtime(bundle, supplied):
    if supplied:
        redist = supplied.resolve()
    else:
        vs = Path(os.environ["ProgramFiles(x86)"]) / "Microsoft Visual Studio"
        candidates = [p for p in vs.glob("*/*/VC/Redist/MSVC/14.*/x64") if list(p.glob("Microsoft.VC*.CRT/msvcp140.dll"))]
        if not candidates:
            raise ValueError("Pass --vc-redist with the x64 Microsoft Visual C++ redistributable directory.")
        redist = max(candidates, key=lambda p: tuple(map(int, p.parent.name.split("."))))
    dlls = sorted([*redist.glob("Microsoft.VC*.CRT/*.dll"), *redist.glob("Microsoft.VC*.OpenMP/*.dll")])
    if not any(p.name.lower() == "msvcp140.dll" for p in dlls):
        raise ValueError("Missing x64 Microsoft C++ runtime")
    for dll in dlls:
        copy(dll, bundle / "runtime/python" / dll.name)
    (bundle / "licenses/Microsoft-VC.txt").write_text(
        "Microsoft Visual C++ Redistributable (x64) " + redist.parent.name +
        "\nCopyright Microsoft Corporation.\nhttps://aka.ms/vs/18/redistribution\n"
        "https://visualstudio.microsoft.com/license-terms/\n", encoding="utf-8")


def npm_notices(dest):
    seen = set()
    with dest.open("w", encoding="utf-8") as out:
        for slot in sorted((ROOT / "node_modules/.pnpm").iterdir()):
            modules = slot / "node_modules"
            if not modules.is_dir():
                continue
            for _, package in package_dirs(modules):
                manifest = package / "package.json"
                if is_link(package) or not manifest.is_file():
                    continue
                info = json.loads(manifest.read_text(encoding="utf-8-sig"))
                key = (info.get("name"), info.get("version"))
                if key in seen:
                    continue
                seen.add(key)
                out.write(f"\n=== {key[0]} {key[1]} | {info.get('license', '')} ===\n")
                for file in sorted(package.iterdir()):
                    if file.is_file() and file.name.upper().startswith(("LICENSE", "LICENCE", "NOTICE", "COPYING", "OFL")):
                        out.write(file.read_text(encoding="utf-8", errors="replace") + "\n")


def create_zip(output, vc_redist):
    CACHE.mkdir(parents=True, exist_ok=True)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".classroom-build-", dir=output.parent) as scratch:
        tmp = Path(scratch).resolve()
        tmp.relative_to(output.parent.resolve())
        bundle = tmp / ARCHIVE_ROOT
        (bundle / "licenses").mkdir(parents=True)
        print("Collecting portable web server...", flush=True)
        copy_web(bundle)
        print("Collecting embedded runtimes and speech models...", flush=True)
        versions = copy_python(bundle)
        copy_vc_runtime(bundle, vc_redist)
        with zipfile.ZipFile(cached(NODE_ZIP)) as archive:
            for name in ("node.exe", "LICENSE"):
                dest = bundle / "runtime/node" / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                with archive.open("node-v24.15.0-win-x64/" + name) as src, dest.open("wb") as out:
                    shutil.copyfileobj(src, out)
        for name, _, digest in FILES:
            if not valid(MODELS / name, digest):
                raise ValueError("Missing or incorrect model: " + name)
            copy(MODELS / name, bundle / "data/japanese-speech/models" / name)
        kokoro_model, kokoro_voices = _find_kokoro_files()
        if not kokoro_model or not kokoro_voices:
            raise ValueError("Missing Kokoro-82M weights (kokoro-v1.0.int8.onnx / voices-v1.0.bin)")
        copy(kokoro_model, bundle / "data/japanese-speech/models/kokoro" / kokoro_model.name)
        copy(kokoro_voices, bundle / "data/japanese-speech/models/kokoro" / kokoro_voices.name)
        (bundle / "licenses/Kokoro-82M-LICENSE.txt").write_text(
            "Kokoro-82M neural TTS weights by hexgrad (Apache License 2.0)\n"
            "https://huggingface.co/hexgrad/Kokoro-82M\n\n"
            "kokoro-onnx runtime wrapper by thewh1teagle (MIT License)\n"
            "https://github.com/thewh1teagle/kokoro-onnx\n\n"
            "misaki Japanese G2P by hexgrad (Apache License 2.0)\n"
            "unidic-lite dictionary (MIT / BSD / GPL, see runtime/python/Lib/site-packages/unidic_lite-*)\n",
            encoding="utf-8",
        )
        for name in ("server.py", "engine.py", "english_tts.py", "manage.py", "windows_control.py", "classroom.cmd",
                     "smoke.py", "mandarin-files.json"):
            copy(HERE / name, bundle / "speech" / name)
        for extension in ("md", "docx"):
            copy(ROOT / "public/course-outlines" / ("campus." + extension),
                 bundle / "课程大纲示例" / ("校园里的日语." + extension))
        workspace_root = ROOT.parent
        if (workspace_root / "curriculum" / "index.json").is_file() and (workspace_root / "tools" / "srs.py").is_file():
            print("Collecting JLPT N5-N1 260-unit curriculum and SRS tools...", flush=True)
            # Never include personal outlines, scratch files or local configuration.
            paths = subprocess.check_output(
                ["git", "ls-files", "-z", "--", "curriculum"], cwd=workspace_root
            ).decode("utf-8").split("\0")
            for path in filter(None, paths):
                if Path(path).suffix in (".json", ".md"):
                    copy(workspace_root / path, bundle / path)
            copy(workspace_root / "tools" / "srs.py", bundle / "tools" / "srs.py")
            if (workspace_root / "state" / "lessons" / "README.md").is_file():
                copy(workspace_root / "state" / "lessons" / "README.md", bundle / "state" / "lessons" / "README.md")
            for src_rel, dst_name in (
                ("curriculum/N4/lesson-01-explaining-and-asking-help.md", "N4-第1课-说明情况与礼貌求助.md"),
                ("curriculum/N5/lesson-01-self-introduction.md", "N5-第1课-初次见面与自我介绍.md"),
            ):
                src_guide = workspace_root / src_rel
                if src_guide.is_file():
                    copy(src_guide, bundle / "课程大纲示例" / dst_name)
            fresh_ledger = {
                "schema_version": 1,
                "updated_at": "",
                "config": {
                    "starting_level": "N4",
                    "current_unit": "N4-01",
                    "current_part": 1,
                    "gap_fill_levels": ["N5"],
                    "ladder_days": [1, 2, 4, 7, 15, 30, 60, 120],
                    "default_budget": {"vocab": 6, "grammar": 2, "kanji": 0},
                    "leech_lapse_threshold": 2,
                    "leech_hard_streak_threshold": 2,
                    "leech_clear_clean_days": 2,
                },
                "stats": {"lessons_completed": 0, "total_reviews": 0},
                "items": {},
            }
            (bundle / "state" / "ledger.json").parent.mkdir(parents=True, exist_ok=True)
            (bundle / "state" / "ledger.json").write_text(
                json.dumps(fresh_ledger, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
            )
            subprocess.run(
                [sys.executable, "-X", "utf8", str(bundle / "tools" / "srs.py"), "--root", str(bundle), "sync-docs"],
                check=True,
            )
        for launcher in ("启动日语课堂.cmd", "启动英语课堂.cmd", "关闭课堂.cmd"):
            copy(ROOT / launcher, bundle / launcher)
        copy(ROOT / "LICENSE", bundle / "licenses/OpenMAIC-LICENSE.txt")
        for name in DOWNLOADS:
            if not name.endswith(".zip"):
                copy(cached(name), bundle / "licenses" / name)
        npm_notices(bundle / "licenses/npm-notices.txt")
        (bundle / "使用说明.txt").write_text((HERE / "portable-readme.txt").read_text(encoding="utf-8"),
                                          encoding="utf-8-sig")
        (bundle / "licenses/runtime-versions.json").write_text(json.dumps(versions, indent=2), encoding="utf-8")
        archive_path = tmp / output.name
        print("Writing ZIP...", flush=True)
        with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=4) as archive:
            for base, dirs, files in os.walk(bundle):
                for name in sorted([*dirs, *files]):
                    if is_link(Path(base) / name):
                        raise ValueError("A link escaped the portable layout: " + str(Path(base) / name))
                for name in sorted(files):
                    file = Path(base) / name
                    relative = file.relative_to(bundle)
                    if (name.startswith(".env") or name in (".npmrc", ".netrc")
                            or (name.startswith("server-providers") and name.endswith((".yml", ".yaml")))
                            or relative.parts[:2] in (("web", "data"), ("data", "voice_ref"), ("data", "voice_clone"), ("data", "teacher"))
                            or name.startswith("classroom.sqlite")
                            or (relative.parts[0] == "state" and relative.as_posix() not in
                                ("state/ledger.json", "state/lessons/README.md"))):
                        raise ValueError(f"Unexpected local configuration or private data in bundle: {relative}")
                    archive.write(file, file.relative_to(tmp))
        with archive_path.open("rb") as f:
            digest = hashlib.file_digest(f, "sha256").hexdigest()
        archive_path.replace(output)
        output.with_suffix(".zip.sha256").write_text(f"{digest}  {output.name}\n", encoding="utf-8")
        print(f"{output}\n{output.stat().st_size:,} bytes\nSHA-256 {digest}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--use-existing-build", action="store_true")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--vc-redist", type=Path)
    args = parser.parse_args()
    if sysconfig.get_platform() != "win-amd64" or sys.version_info[:2] != (3, 13):
        sys.exit("Build this ZIP on Windows x64 with the project's Python 3.13 environment.")
    if not args.use_existing_build:
        node = shutil.which("node") or str(Path(os.environ["ProgramFiles"]) / "nodejs/node.exe")
        env = {**os.environ, "NEXT_TELEMETRY_DISABLED": "1", "OPENMAIC_PORTABLE_BUILD": "1",
               "TEACHER_PUBLIC_HOST": "", "TEACHER_ACCESS_ISSUER": "", "TEACHER_ACCESS_AUD": ""}
        subprocess.run([node, "node_modules/typescript/bin/tsc", "-p", "packages/@openmaic/generation/tsconfig.json"], cwd=ROOT, check=True)
        subprocess.run([node, "scripts/assert-vendor-maic-importer.mjs"], cwd=ROOT, check=True)
        subprocess.run([node, "node_modules/next/dist/bin/next", "build", "--webpack"], cwd=ROOT, env=env, check=True)
    create_zip(args.output.resolve(), args.vc_redist)
