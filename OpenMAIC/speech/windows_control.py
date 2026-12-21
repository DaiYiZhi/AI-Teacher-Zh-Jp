"""One local controller per classroom directory, shared by both launchers."""
import ctypes
from ctypes import wintypes
import hashlib
import msvcrt
import os
import sys
import time


kernel = ctypes.WinDLL("kernel32", use_last_error=True)
user = ctypes.WinDLL("user32", use_last_error=True)
HANDLE = wintypes.HANDLE
DWORD = wintypes.DWORD
BOOL = wintypes.BOOL
EVENT_MODIFY_STATE = 0x0002
SYNCHRONIZE = 0x00100000
ERROR_ALREADY_EXISTS = 183
ERROR_FILE_NOT_FOUND = 2


def _api(lib, name, result, *args):
    fn = getattr(lib, name)
    fn.argtypes = args
    fn.restype = result
    return fn


create_event = _api(kernel, "CreateEventW", HANDLE, ctypes.c_void_p, BOOL, BOOL, wintypes.LPCWSTR)
open_event = _api(kernel, "OpenEventW", HANDLE, DWORD, BOOL, wintypes.LPCWSTR)
set_event = _api(kernel, "SetEvent", BOOL, HANDLE)
wait = _api(kernel, "WaitForSingleObject", DWORD, HANDLE, DWORD)
close = _api(kernel, "CloseHandle", BOOL, HANDLE)
console_window = _api(kernel, "GetConsoleWindow", wintypes.HWND)
show = _api(user, "ShowWindow", BOOL, wintypes.HWND, ctypes.c_int)
foreground = _api(user, "SetForegroundWindow", BOOL, wintypes.HWND)


def _name(root, action):
    key = hashlib.sha256(os.path.normcase(str(root.resolve())).encode()).hexdigest()[:24]
    return rf"Local\OpenMAIC.Classroom.{key}.{action}"


def _signal(root, action):
    handle = open_event(EVENT_MODIFY_STATE, False, _name(root, action))
    if not handle:
        if ctypes.get_last_error() == ERROR_FILE_NOT_FOUND:
            return False
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        if not set_event(handle):
            raise ctypes.WinError(ctypes.get_last_error())
        return True
    finally:
        close(handle)


def stop(root):
    """Never kill an unrelated process just because it owns a classroom port."""
    if not _signal(root, "stop"):
        print("此目录没有正在运行的课堂。", flush=True)
        return
    print("正在关闭本目录的英语、日语课堂和语音服务…", flush=True)
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        handle = open_event(SYNCHRONIZE, False, _name(root, "stop"))
        if not handle:
            if ctypes.get_last_error() == ERROR_FILE_NOT_FOUND:
                print("课堂已关闭。", flush=True)
                return
            raise ctypes.WinError(ctypes.get_last_error())
        close(handle)
        time.sleep(0.1)
    raise RuntimeError("课堂仍在清理，请查看课堂控制窗口。")


class Controller:
    def __init__(self, root):
        self.root = root
        self.events = {}

    @property
    def owner(self):
        return bool(self.events)

    def __enter__(self):
        try:
            for action in ("stop", "english", "japanese"):
                handle = create_event(None, action == "stop", False, _name(self.root, action))
                if not handle:
                    raise ctypes.WinError(ctypes.get_last_error())
                if action == "stop" and ctypes.get_last_error() == ERROR_ALREADY_EXISTS:
                    close(handle)
                    return self
                self.events[action] = handle
            self.title()
            print("AI 语言课堂 · 正在启动网页和本机语音服务…\n"
                  "请保留此窗口。关闭窗口或双击「关闭课堂.cmd」可停止两门课。", flush=True)
            return self
        except BaseException:
            self.__exit__()
            raise

    def __exit__(self, *exc):
        for handle in reversed(list(self.events.values())):
            close(handle)
        self.events.clear()

    def title(self):
        # Next.js changes the shared console title when its worker starts.
        kernel.SetConsoleTitleW("AI 语言课堂 · 控制窗口 · 按 Q 关闭全部课堂服务")

    def request(self, english):
        action = "english" if english else "japanese"
        for _ in range(20):
            if _signal(self.root, action):
                print("已通知本目录的课堂控制窗口。", flush=True)
                return
            time.sleep(0.05)
        raise RuntimeError("上次的课堂正在退出，请稍后再启动。")

    def stopping(self):
        if wait(self.events["stop"], 0) == 0:
            return True
        return bool(sys.stdin and sys.stdin.isatty() and msvcrt.kbhit()
                    and msvcrt.getwch() in ("q", "Q"))

    def requested_pages(self):
        for action in ("english", "japanese"):
            if wait(self.events[action], 0) == 0:
                hwnd = console_window()
                if not hwnd and kernel.AllocConsole():
                    sys.stdin = open("CONIN$", "r", encoding="utf-8")
                    sys.stdout = open("CONOUT$", "w", encoding="utf-8", buffering=1)
                    hwnd = console_window()
                if hwnd:
                    self.title()
                    show(hwnd, 9)  # SW_RESTORE
                    foreground(hwnd)
                yield action
