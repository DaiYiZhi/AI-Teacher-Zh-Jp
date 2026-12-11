"""Install and launch the local Japanese classroom from this checkout."""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
DATA = ROOT / "data" / "japanese-speech"
MODELS = DATA / "models"
ENV = DATA / "venv"
WEB_SERVER = ROOT / "web" / "server.js"
PORTABLE = WEB_SERVER.is_file() or (ROOT / "runtime" / "python").is_dir()
PYTHON = (ROOT / "runtime" / "python" / "python.exe" if PORTABLE
          else ENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python"))
SENSE = "csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07"
PHONES = "air-air/japanese-hubert-base-phoneme-ctc-v4-ONNX/resolve/a36617c5fbf7cfde02caa067716961c03cf4d87e"
MANDARIN = "csukuangfj/vits-melo-tts-zh_en/resolve/a0d5c6a264c0ef92d70d8661d8cc502d79627cd6"
FILES = (
    ("model.int8.onnx", SENSE + "/model.int8.onnx", "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51"),
    ("tokens.txt", SENSE + "/tokens.txt", "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc"),
    ("model_q4.onnx", PHONES + "/onnx/model_q4.onnx", "0151f5bd899a86aab0d34c06dba74689e60a95e6dce0a6642b6c005b74aef630"),
    ("vocab.json", PHONES + "/vocab.json", "9c5c09049b351bf19479c84c646c69dd3f6fa12c2030b4318215ba4458211b05"),
) + tuple(("mandarin/" + name, MANDARIN + "/" + name, digest) for name, digest in
          json.loads((HERE / "mandarin-files.json").read_text(encoding="utf-8")).items())
BASE = "http://127.0.0.1:18765"


def valid(path, digest):
    if not path.is_file():
        return False
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest() == digest


def download():
    MODELS.mkdir(parents=True, exist_ok=True)
    endpoint = os.getenv("HF_ENDPOINT", "https://huggingface.co").rstrip("/")
    failures = []
    for name, remote, digest in FILES:
        target = MODELS / name
        if valid(target, digest):
            print("Ready:", name, flush=True)
            continue
        print("Downloading:", name, flush=True)
        temp = None
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(prefix=target.name + ".", suffix=".part", dir=target.parent, delete=False) as out:
                temp = Path(out.name)
                with urllib.request.urlopen(endpoint + "/" + remote, timeout=40) as response:
                    shutil.copyfileobj(response, out, length=1024 * 1024)
            if not valid(temp, digest):
                raise ValueError("download failed integrity check")
            temp.replace(target)
        except (ValueError, OSError) as exc:
            failures.append(f"{name}: {exc}")
        finally:
            if temp:
                temp.unlink(missing_ok=True)
    if failures:
        raise RuntimeError("\n".join(failures))


def install():
    import venv
    if not PYTHON.is_file():
        venv.EnvBuilder(with_pip=True).create(ENV)
    subprocess.run([str(PYTHON), "-m", "pip", "install", "--disable-pip-version-check",
                    "--retries", "2", "--timeout", "20", "-r", str(HERE / "requirements.txt")], check=True)


def check():
    missing = [name for name, _, digest in FILES if not valid(MODELS / name, digest)]
    if missing:
        raise RuntimeError("Missing or invalid model files: " + ", ".join(missing))
    if not PYTHON.is_file():
        raise RuntimeError("Missing speech Python environment. Run setup.")
    subprocess.run([str(PYTHON), "-X", "utf8", str(HERE / "smoke.py")], cwd=ROOT, check=True)


def start(open_browser=True):
    models_ready = all(valid(MODELS / name, digest) for name, _, digest in FILES)
    if PORTABLE:
        node = ROOT / "runtime" / "node" / "node.exe"
        if not models_ready or not all(p.is_file() for p in (PYTHON, node, WEB_SERVER)):
            raise RuntimeError("便携包文件缺失或损坏，请完整解压原 ZIP 后再启动。")
        web_command = [str(node), str(WEB_SERVER)]
        web_root = WEB_SERVER.parent
    else:
        if not models_ready:
            download()
        if not PYTHON.is_file() or subprocess.run(
                [str(PYTHON), "-c", "import sherpa_onnx, onnxruntime, pyopenjtalk, scipy"],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode:
            install()
            check()
        node = shutil.which("node") or str(Path(os.getenv("ProgramFiles", "")) / "nodejs" / "node.exe")
        next_cli = ROOT / "node_modules" / "next" / "dist" / "bin" / "next"
        if not Path(node).is_file() or not next_cli.is_file():
            raise RuntimeError("源码版需要 Node 和项目依赖。同学可直接用 Windows x64 便携包。")
        web_command = [node, str(next_cli), "dev", "--webpack", "--hostname", "127.0.0.1", "--port", "3000"]
        web_root = ROOT
    children = []
    try:
        speech = subprocess.Popen([str(PYTHON), "-X", "utf8", str(HERE / "server.py")], cwd=ROOT)
        children.append(speech)
        # Auto-launch optional local RTX GPU speech server (Qwen3-1.7B / CosyVoice 3 / Fish S1-mini / F5-TTS / Kokoro / Clone).
        vc_root = ROOT.parent / "data" / "voice_clone"
        clone_py = vc_root / "env" / ("python.exe" if os.name == "nt" else "bin/python")
        gpu_model_markers = (
            vc_root / "models" / "Qwen3-TTS-12Hz-1.7B-CustomVoice" / "model.safetensors",
            vc_root / "models" / "Fun-CosyVoice3-0.5B" / "llm.pt",
            vc_root / "models" / "openaudio-s1-mini" / "model.pth",
            vc_root / "models" / "F5-TTS" / "F5TTS_v1_Base" / "model_1250000.safetensors",
            vc_root / "models" / "Qwen3-TTS-12Hz-0.6B-Base" / "config.json",
            ROOT.parent / "data" / "kokoro" / "kokoro-v1.0.fp16.onnx",
        )
        clone_script = HERE / "clone_server.py"
        if clone_py.is_file() and clone_script.is_file() and any(p.is_file() for p in gpu_model_markers):
            clone_proc = subprocess.Popen([str(clone_py), "-X", "utf8", str(clone_script)], cwd=ROOT)
            children.append(clone_proc)
        # System proxies can handle model downloads. Both managed services use loopback.
        local = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        for _ in range(120):
            if speech.poll() is not None:
                raise RuntimeError("语音服务启动失败，请查看上方错误。若端口 18765 已被占用，请先关闭旧课堂。")
            try:
                with local.open(BASE + "/health", timeout=1) as response:
                    if json.load(response).get("service") == "openmaic-japanese-speech":
                        break
            except OSError:
                pass
            time.sleep(0.5)
        else:
            raise RuntimeError("Speech service did not become ready.")
        env = {
            **os.environ,
            "JAPANESE_SPEECH_URL": BASE + "/v1",
            "ASR_FUNASR_BASE_URL": BASE + "/v1",
            "ASR_FUNASR_MODELS": "sensevoice",
            "TTS_LEMONADE_BASE_URL": BASE + "/v1",
            "ASR_LEMONADE_BASE_URL": BASE + "/v1",
        }
        env.setdefault("ALLOW_LOCAL_NETWORKS", "true")
        env.setdefault("ALLOW_PROXY_FAKE_IP", "true")
        if (ROOT / "curriculum" / "index.json").is_file():
            env.setdefault("JP_CURRICULUM_ROOT", str(ROOT))
        elif (ROOT.parent / "curriculum" / "index.json").is_file():
            env.setdefault("JP_CURRICULUM_ROOT", str(ROOT.parent))
        if PORTABLE:
            env.update(HOSTNAME="127.0.0.1", PORT="3000", NODE_ENV="production", NEXT_TELEMETRY_DISABLED="1")
            env["OPENMAIC_GENERATION_RESOURCES_DIR"] = str(web_root / "packages" / "@openmaic" / "generation")
            env.pop("NODE_PATH", None)
            env.pop("NODE_OPTIONS", None)
        web = subprocess.Popen(web_command, cwd=web_root, env=env)
        children.append(web)
        page = "http://127.0.0.1:3000/japanese"
        deadline = time.monotonic() + 120
        while time.monotonic() < deadline:
            if web.poll() is not None or speech.poll() is not None:
                raise RuntimeError("课堂启动失败，请查看上方错误并确认端口 3000 和 18765 可用。")
            try:
                with local.open("http://127.0.0.1:3000/api/server-providers", timeout=3) as response:
                    if "japanese-local" in json.load(response).get("pronunciation", {}):
                        break
            except (OSError, ValueError):
                pass
            time.sleep(0.5)
        else:
            raise RuntimeError("课堂网页未就绪，请查看上方服务日志。")
        print(f"日语课堂已就绪：{page}\n保留此窗口。按 Ctrl+C 结束课堂。", flush=True)
        if open_browser:
            import webbrowser
            webbrowser.open(page)
        while speech.poll() is None and web.poll() is None:
            time.sleep(0.5)
        if speech.poll() is not None or web.returncode:
            raise RuntimeError("A classroom service stopped. See its output above.")
    finally:
        for child in reversed(children):
            if child.poll() is None:
                child.terminate()
            try:
                child.wait(timeout=8)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["setup", "download", "check", "start"])
    parser.add_argument("--no-browser", action="store_true", help="start without opening a browser")
    args = parser.parse_args()
    command = args.action
    try:
        if PORTABLE and command in ("setup", "download"):
            check()
        elif command == "setup":
            download()
            install()
            check()
        elif command == "download":
            download()
        elif command == "check":
            check()
        else:
            start(open_browser=not args.no_browser)
    except KeyboardInterrupt:
        sys.exit(0)
    except (OSError, RuntimeError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))
