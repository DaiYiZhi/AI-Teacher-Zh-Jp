"""Install and launch the local Japanese or English classroom from this checkout."""
import argparse
import ctypes
from contextlib import nullcontext
import hashlib
import json
import os
import shutil
import socket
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
PARAKEET_JA = "csukuangfj/sherpa-onnx-nemo-parakeet-tdt_ctc-0.6b-ja-35000-int8/resolve/bef18eb066808c90bd0f5df5be685767b0732de8"
FUNASR_NANO = "csukuangfj/sherpa-onnx-funasr-nano-int8-2025-12-30/resolve/6f16bd378457e13f36ccf3910df9017f96c346fb"
PHONES = "air-air/japanese-hubert-base-phoneme-ctc-v4-ONNX/resolve/a36617c5fbf7cfde02caa067716961c03cf4d87e"
MANDARIN = "csukuangfj/vits-melo-tts-zh_en/resolve/a0d5c6a264c0ef92d70d8661d8cc502d79627cd6"
FILES = (
    ("model.int8.onnx", SENSE + "/model.int8.onnx", "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51"),
    ("tokens.txt", SENSE + "/tokens.txt", "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc"),
    ("model_q4.onnx", PHONES + "/onnx/model_q4.onnx", "0151f5bd899a86aab0d34c06dba74689e60a95e6dce0a6642b6c005b74aef630"),
    ("vocab.json", PHONES + "/vocab.json", "9c5c09049b351bf19479c84c646c69dd3f6fa12c2030b4318215ba4458211b05"),
) + tuple(("mandarin/" + name, MANDARIN + "/" + name, digest) for name, digest in
          json.loads((HERE / "mandarin-files.json").read_text(encoding="utf-8")).items())
PARAKEET_FILES = (
    ("model.int8.onnx", PARAKEET_JA + "/model.int8.onnx", "3addd00ef5bd1742078389e540b77394e4a508bdf2f4c9ad1b4a76d93e76598e"),
    ("tokens.txt", PARAKEET_JA + "/tokens.txt", "732f64c53909f2620c713f4106b487d92e6f54a6915b3cd3d1dbd32f9f4f392a"),
)
FUNASR_NANO_FILES = (
    ("Qwen3-0.6B/merges.txt", FUNASR_NANO + "/Qwen3-0.6B/merges.txt", "8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5"),
    ("Qwen3-0.6B/vocab.json", FUNASR_NANO + "/Qwen3-0.6B/vocab.json", "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910"),
    ("Qwen3-0.6B/tokenizer.json", FUNASR_NANO + "/Qwen3-0.6B/tokenizer.json", "aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4"),
    ("embedding.int8.onnx", FUNASR_NANO + "/embedding.int8.onnx", "95e61cd0c9c3b9543339a4cf973c95c116815e745ccc1e0285cbd81f76d18644"),
    ("encoder_adaptor.int8.onnx", FUNASR_NANO + "/encoder_adaptor.int8.onnx", "f36dea2e30fbc33b5db1d7a7265cc976c5e5586c77b042d5adb1ad27c72db422"),
    ("llm.int8.onnx", FUNASR_NANO + "/llm.int8.onnx", "dfbf9aa3be41bccc257587f151e15c63fbe1b549f2b517f5ccd5bdce3bf4322a"),
)
BASE = "http://127.0.0.1:18765"
WEB = "http://127.0.0.1:3000"


def _create_windows_kill_job():
    """Create a Win32 Job Object so closing the console window kills every child & grandchild process."""
    if os.name != "nt":
        return None
    from ctypes import wintypes

    class _BasicLimit(ctypes.Structure):
        _fields_ = [
            ("PerProcessUserTimeLimit", ctypes.c_int64),
            ("PerJobUserTimeLimit", ctypes.c_int64),
            ("LimitFlags", wintypes.DWORD),
            ("MinimumWorkingSetSize", ctypes.c_size_t),
            ("MaximumWorkingSetSize", ctypes.c_size_t),
            ("ActiveProcessLimit", wintypes.DWORD),
            ("Affinity", ctypes.c_size_t),
            ("PriorityClass", wintypes.DWORD),
            ("SchedulingClass", wintypes.DWORD),
        ]

    class _IoCounters(ctypes.Structure):
        _fields_ = [(f"c{i}", ctypes.c_uint64) for i in range(6)]

    class _ExtendedLimit(ctypes.Structure):
        _fields_ = [
            ("BasicLimitInformation", _BasicLimit),
            ("IoInfo", _IoCounters),
            ("ProcessMemoryLimit", ctypes.c_size_t),
            ("JobMemoryLimit", ctypes.c_size_t),
            ("PeakProcessMemoryUsed", ctypes.c_size_t),
            ("PeakJobMemoryUsed", ctypes.c_size_t),
        ]

    k32 = ctypes.windll.kernel32
    k32.CreateJobObjectW.restype = wintypes.HANDLE
    k32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    k32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    k32.CloseHandle.argtypes = [wintypes.HANDLE]
    job = k32.CreateJobObjectW(None, None)
    if not job:
        raise ctypes.WinError()
    info = _ExtendedLimit()
    info.BasicLimitInformation.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if not k32.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info)):
        error = ctypes.WinError()
        k32.CloseHandle(job)
        raise error
    return job


def _spawn(children, job, command, **options):
    proc = subprocess.Popen(command, stdin=subprocess.DEVNULL, **options)
    children.append(proc)
    if job and not ctypes.windll.kernel32.AssignProcessToJobObject(job, int(proc._handle)):
        raise ctypes.WinError()
    return proc


def _port_is_open(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.25)
        return sock.connect_ex(("127.0.0.1", port)) == 0


def _describe_port_conflicts():
    busy = [p for p in (3000, 18765) if _port_is_open(p)]
    if not busy:
        return ""
    details = []
    if os.name == "nt":
        try:
            net = subprocess.check_output(["netstat", "-ano"], text=True, errors="ignore", timeout=5)
            for port in busy:
                pid = ""
                for line in net.splitlines():
                    if "LISTENING" in line and f":{port} " in line:
                        parts = line.split()
                        if parts and parts[-1].isdigit():
                            pid = parts[-1]
                            break
                details.append(f"端口 {port}" + (f" (被 PID {pid} 占用)" if pid else " (已被占用)"))
        except Exception:
            details = [f"端口 {p}" for p in busy]
    else:
        details = [f"端口 {p}" for p in busy]
    return "、".join(details)


def _kill_process_tree(proc):
    if proc.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    else:
        proc.terminate()
    try:
        proc.wait(timeout=8)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()


def valid(path, digest):
    if not path.is_file():
        return False
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest() == digest


def _addon_dirs(subdir):
    return (MODELS / subdir, ROOT.parent / "data" / subdir)


def _addon_ready(subdir, entries):
    return any(
        all(valid(folder / name, digest) for name, _, digest in entries)
        for folder in _addon_dirs(subdir)
    )


def _addon_download_dir(subdir):
    for folder in _addon_dirs(subdir):
        try:
            folder.mkdir(parents=True, exist_ok=True)
            probe = folder / ".write_probe"
            probe.write_bytes(b"ok")
            probe.unlink(missing_ok=True)
            return folder
        except OSError:
            continue
    return ROOT.parent / "data" / subdir


def _download_manifest(target_root, entries, endpoint, failures, label_prefix=""):
    for name, remote, digest in entries:
        label = label_prefix + name
        target = target_root / name
        if valid(target, digest):
            print("Ready:", label, flush=True)
            continue
        print("Downloading:", label, flush=True)
        temp = None
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(prefix=target.name + ".", suffix=".part", dir=target.parent, delete=False) as out:
                temp = Path(out.name)
                with urllib.request.urlopen(endpoint + "/" + remote, timeout=60) as response:
                    shutil.copyfileobj(response, out, length=1024 * 1024)
            if not valid(temp, digest):
                raise ValueError("download failed integrity check")
            temp.replace(target)
        except (ValueError, OSError) as exc:
            failures.append(f"{label}: {exc}")
        finally:
            if temp:
                temp.unlink(missing_ok=True)


def download():
    MODELS.mkdir(parents=True, exist_ok=True)
    endpoint = os.getenv("HF_ENDPOINT", "https://huggingface.co").rstrip("/")
    failures = []
    _download_manifest(MODELS, FILES, endpoint, failures)
    for subdir, entries in (("parakeet-ja", PARAKEET_FILES), ("funasr-nano", FUNASR_NANO_FILES)):
        if _addon_ready(subdir, entries):
            for name, _, _ in entries:
                print(f"Ready: {subdir}/{name}", flush=True)
        else:
            _download_manifest(_addon_download_dir(subdir), entries, endpoint, failures, label_prefix=f"{subdir}/")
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


def _classroom_ready(local):
    try:
        with local.open(WEB + "/api/server-providers", timeout=3) as response:
            data = json.load(response)
        return isinstance(data, dict) and "japanese-local" in (data.get("pronunciation") or {})
    except (OSError, ValueError):
        return False


def start(open_browser=True, english=False):
    controller = nullcontext()
    if os.name == "nt":
        from windows_control import Controller
        controller = Controller(ROOT)
    with controller as control:
        if control and not control.owner:
            if open_browser:
                control.request(english)
            else:
                print("此目录的课堂已经启动。", flush=True)
            return
        _run_classroom(open_browser, english, control)


def _run_classroom(open_browser, english, control):
    import webbrowser
    page = WEB + ("/english" if english else "/japanese")
    title = "英语私教" if english else "日语课堂"
    local = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    conflicts = _describe_port_conflicts()
    if conflicts:
        if open_browser and not control and _classroom_ready(local):
            webbrowser.open(page)
            return
        raise RuntimeError(f"无法启动课堂：{conflicts}。请先关闭原目录的课堂或占用端口的程序。")

    def stopping():
        return control is not None and control.stopping()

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
    if stopping():
        return
    job = _create_windows_kill_job()
    children = []
    try:
        speech = _spawn(children, job, [str(PYTHON), "-X", "utf8", str(HERE / "server.py")], cwd=ROOT)
        # Auto-launch optional local RTX GPU speech server (SBV2 / Fish S2-Pro Q6_K / Fish S1-mini / F5-TTS / Kokoro FP16).
        vc_root = ROOT.parent / "data" / "voice_clone"
        clone_py = vc_root / "env" / ("python.exe" if os.name == "nt" else "bin/python")
        gpu_model_markers = (
            vc_root / "models" / "style-bert-vits2" / "bert" / "deberta-v2-large-japanese-char-wwm" / "config.json",
            vc_root / "models" / "s2-pro-gguf" / "fish-audio-s2-pro-Q5_K_M.gguf",
            vc_root / "models" / "s2-pro-gguf" / "fish-audio-s2-pro-Q4_K_M.gguf",
            vc_root / "models" / "s2-pro-gguf" / "fish-audio-s2-pro-Q6_K.gguf",
            vc_root / "models" / "openaudio-s1-mini" / "model.pth",
            vc_root / "models" / "F5-TTS" / "F5TTS_v1_Base" / "model_1250000.safetensors",
            ROOT.parent / "data" / "kokoro" / "kokoro-v1.0.fp16.onnx",
        )
        clone_script = HERE / "clone_server.py"
        if clone_py.is_file() and clone_script.is_file() and any(p.is_file() for p in gpu_model_markers):
            if _port_is_open(18766):
                raise RuntimeError("GPU 语音端口 18766 已被占用，请先关闭原服务。")
            _spawn(children, job, [str(clone_py), "-X", "utf8", str(clone_script)], cwd=ROOT)
        # System proxies can handle model downloads. Both managed services use loopback.
        for _ in range(120):
            if stopping():
                return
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
            "ASR_FUNASR_MODELS": "sensevoice,parakeet-ja,funasr-nano",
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
        web = _spawn(children, job, web_command, cwd=web_root, env=env)
        deadline = time.monotonic() + 120
        while time.monotonic() < deadline:
            if stopping():
                return
            if web.poll() is not None or speech.poll() is not None:
                raise RuntimeError("课堂启动失败，请查看上方错误并确认端口 3000 和 18765 可用。")
            if _classroom_ready(local):
                break
            time.sleep(0.5)
        else:
            raise RuntimeError("课堂网页未就绪，请查看上方服务日志。")
        print(f"\n{title}已就绪 {page}", flush=True)
        if control:
            control.title()
            print("英语和日语共用此窗口。按 Q、关闭窗口或双击「关闭课堂.cmd」可结束全部课堂服务。"
                  "\n只关网页会保留服务，方便继续上课。", flush=True)
        else:
            print("按 Ctrl+C 结束课堂。", flush=True)
        if open_browser:
            webbrowser.open(page)
        while speech.poll() is None and web.poll() is None:
            if stopping():
                print("正在关闭课堂…", flush=True)
                return
            if control:
                for requested in control.requested_pages():
                    print("课堂已在运行。按 Q 关闭网页和语音服务。", flush=True)
                    webbrowser.open(WEB + "/" + requested)
            time.sleep(0.25)
        if speech.poll() is not None or web.returncode:
            raise RuntimeError("A classroom service stopped. See its output above.")
    finally:
        if job:
            # Closing our only handle also ends any Next.js or venv grandchildren.
            ctypes.windll.kernel32.CloseHandle(job)
        for child in reversed(children):
            if job:
                try:
                    child.wait(timeout=3)
                    continue
                except subprocess.TimeoutExpired:
                    pass
            _kill_process_tree(child)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["setup", "download", "check", "start", "stop"])
    parser.add_argument("--no-browser", action="store_true", help="start without opening a browser")
    parser.add_argument("--english", action="store_true", help="open the English tutor instead of the Japanese classroom")
    args = parser.parse_args()
    command = args.action
    try:
        if command == "stop":
            if os.name != "nt":
                raise RuntimeError("请在启动课堂的终端按 Ctrl+C。")
            from windows_control import stop
            stop(ROOT)
        elif PORTABLE and command in ("setup", "download"):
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
            start(open_browser=not args.no_browser, english=args.english)
    except KeyboardInterrupt:
        sys.exit(0)
    except (OSError, RuntimeError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))
