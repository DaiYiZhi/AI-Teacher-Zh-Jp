"""Windows lifecycle checks that do not start a classroom or access real user ports."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch


@unittest.skipUnless(os.name == "nt", "Windows launcher")
class ControllerTests(unittest.TestCase):
    def test_shortcuts_reuse_one_session_and_stop_only_the_matching_folder(self):
        import windows_control as control
        with tempfile.TemporaryDirectory() as tmp, patch.object(control, "console_window", return_value=1), \
                patch.object(control, "show"), patch.object(control, "foreground"), \
                patch.object(control.Controller, "title"), patch.object(control.sys, "stdin", None):
            root = Path(tmp) / "语言课堂"
            with control.Controller(root) as owner, control.Controller(Path(tmp) / "copy") as other:
                self.assertTrue(owner.owner)
                self.assertTrue(other.owner)
                with control.Controller(root) as shortcut:
                    self.assertFalse(shortcut.owner)
                    shortcut.request(english=True)
                    shortcut.request(english=False)
                self.assertEqual(list(owner.requested_pages()), ["english", "japanese"])
                self.assertEqual(list(owner.requested_pages()), [])
                self.assertEqual(list(other.requested_pages()), [])
                done = threading.Event()

                def send_stop():
                    control.stop(root)
                    done.set()

                caller = threading.Thread(target=send_stop, daemon=True)
                caller.start()
                self.assertEqual(control.wait(owner.events["stop"], 3000), 0)
                self.assertTrue(owner.stopping())
                self.assertFalse(other.stopping())
            self.assertTrue(done.wait(3))
            with control.Controller(root) as reopened:
                self.assertTrue(reopened.owner)
                self.assertFalse(reopened.stopping())

    def test_q_stops_the_controller(self):
        import windows_control as control
        with tempfile.TemporaryDirectory() as tmp, patch.object(control.Controller, "title"), \
                patch.object(control.sys, "stdin") as terminal, \
                patch.object(control.msvcrt, "kbhit", return_value=True), \
                patch.object(control.msvcrt, "getwch", side_effect=["x", "Q"]), \
                control.Controller(Path(tmp)) as owner:
            terminal.isatty.return_value = True
            self.assertFalse(owner.stopping())
            self.assertTrue(owner.stopping())

    def test_closing_job_stops_child_and_grandchild(self):
        import windows_control as control
        import manage
        import ctypes
        from ctypes import wintypes

        job = manage._create_windows_kill_job()
        children = []
        handle = None
        try:
            child = manage._spawn(children, job, [
                sys.executable, "-c",
                "import subprocess,sys,time; time.sleep(.2); "
                "p=subprocess.Popen([sys.executable,'-c','import time; time.sleep(15)']); "
                "print(p.pid,flush=True); time.sleep(15)",
            ], stdout=subprocess.PIPE, creationflags=subprocess.CREATE_NO_WINDOW)
            with child.stdout:
                pid = int(child.stdout.readline())
            open_process = ctypes.windll.kernel32.OpenProcess
            open_process.restype = wintypes.HANDLE
            handle = open_process(control.SYNCHRONIZE, False, pid)
            self.assertTrue(handle)
            self.assertEqual(control.wait(handle, 0), 258)  # WAIT_TIMEOUT
        finally:
            control.close(job)
            try:
                for child in children:
                    child.wait(timeout=4)
                if handle:
                    self.assertEqual(control.wait(handle, 4000), 0)
            finally:
                if handle:
                    control.close(handle)


if __name__ == "__main__":
    unittest.main()
