"""Double-click entry point for the local archive on Windows."""
import hashlib
import json
import os
from pathlib import Path
import queue
import shutil
import subprocess
import sys
from threading import Thread
from time import monotonic, sleep
import tkinter as tk
from tkinter import filedialog, messagebox, ttk
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, build_opener
import venv
import webbrowser

from local_paths import CREATE_NO_WINDOW, archive_identity, default_root

HERE = Path(__file__).resolve().parent
PORT = 8765
URL = f"http://127.0.0.1:{PORT}"
MODES = {"accurate": "מדויק · כל פריים בקצב המלא", "balanced": "מאוזן · סריקה ראשונית ודיוק במקטעים",
         "fast": "מהיר · סריקה דלילה יותר"}
OPENER = build_opener(ProxyHandler({}))


def server_status(data_root, url=URL):
    """Tell our archive apart from another service on the selected port."""
    try:
        with OPENER.open(url + "/api/health", timeout=1.5) as response:
            value = json.load(response)
    except HTTPError:
        return "other-service"
    except (URLError, TimeoutError, OSError):
        return "closed"
    except (ValueError, UnicodeError):
        return "other-service"
    if not isinstance(value, dict) or value.get("service") != "movalyt-video-library":
        return "other-service"
    return "ready" if value.get("archive") == archive_identity(data_root) else "other-archive"


def check_requirements():
    missing = [command for command in ("node", "ffmpeg", "ffprobe") if not shutil.which(command)]
    if missing:
        raise RuntimeError("דרושה התקנה חד־פעמית של: " + ", ".join(missing))
    result = subprocess.check_output(["node", "--version"], timeout=12, creationflags=CREATE_NO_WINDOW)
    if int(result.decode().strip().lstrip("v").split(".")[0]) < 22:
        raise RuntimeError("דרוש Node.js גרסה 22 ומעלה.")


class Launcher:
    def __init__(self, window):
        self.window = window
        self.window.title("MOVALYT · מאגר וידאו")
        self.window.minsize(490, 305)
        self.messages = queue.Queue()
        self.settings = default_root().parent / "launcher.json"
        self.runtime = self.settings.parent / "Runtime"
        saved = self.read_settings()
        self.root = tk.StringVar(value=saved.get("data", str(default_root())))
        self.actions = tk.BooleanVar(value=saved.get("actions", True))
        self.mode = tk.StringVar(value=MODES.get(saved.get("mode"), MODES["accurate"]))
        self.status = tk.StringVar(value="בחרו מאגר ולחצו על פתיחה.")
        self.buttons = []

        body = ttk.Frame(window, padding=20)
        body.pack(fill="both", expand=True)
        body.columnconfigure(0, weight=1)
        ttk.Label(body, text="MOVALYT", font=("Segoe UI", 25, "bold")).grid(row=0, columnspan=2, sticky="e")
        ttk.Label(body, text="תיקיית המאגר המקומי").grid(row=1, columnspan=2, sticky="e", pady=(12, 4))
        ttk.Entry(body, textvariable=self.root, width=48).grid(row=2, column=0, sticky="ew", padx=(0, 6))
        self.add_button(body, "בחירת תיקייה", self.pick, row=2, column=1)
        ttk.Checkbutton(body, text="הפעלת מודל מקומי נוסף לרמזי תרגילים", variable=self.actions).grid(
            row=3, columnspan=2, sticky="e", pady=12)
        ttk.Label(body, text="מצב עיבוד לסרטונים חדשים").grid(row=4, columnspan=2, sticky="e")
        ttk.Combobox(body, textvariable=self.mode, values=list(MODES.values()), state="readonly", width=40).grid(
            row=5, columnspan=2, sticky="e", pady=(4, 12))
        self.add_button(body, "פתיחת המאגר", lambda: self.start(diagnostic=False), row=6, column=1)
        self.add_button(body, "בדיקת התקנה וחומרה", lambda: self.start(diagnostic=True), row=6, column=0, sticky="e")
        self.add_button(body, "בדיקת סרטון מורשה", self.pick_test, row=7, columnspan=2, sticky="e", pady=(8, 0))
        self.progress = ttk.Progressbar(body, mode="indeterminate")
        self.progress.grid(row=8, columnspan=2, sticky="ew", pady=12)
        ttk.Label(body, textvariable=self.status, wraplength=450, justify="right").grid(
            row=9, columnspan=2, sticky="e")
        self.window.after(150, self.poll)

    def add_button(self, parent, title, action, **position):
        button = ttk.Button(parent, text=title, command=action)
        button.grid(**position)
        self.buttons.append(button)

    def read_settings(self):
        try:
            value = json.loads(self.settings.read_text(encoding="utf-8"))
            return value if isinstance(value, dict) else {}
        except (OSError, ValueError):
            return {}

    def pick(self):
        selected = filedialog.askdirectory(initialdir=self.root.get(), title="תיקיית המאגר")
        if selected:
            self.root.set(selected)

    def pick_test(self):
        chosen = filedialog.askopenfilename(title="בחרו סרטון שאתם מורשים לעבד")
        if chosen:
            self.start(diagnostic=False, video=chosen)

    def start(self, diagnostic, video=None):
        if not self.root.get().strip():
            messagebox.showerror("MOVALYT", "בחרו תיקיית מאגר.")
            return
        data = Path(self.root.get()).expanduser().resolve()
        include_actions = self.actions.get()
        mode = next((name for name, title in MODES.items() if title == self.mode.get()), "accurate")
        for button in self.buttons:
            button.state(["disabled"])
        self.progress.start()
        self.status.set("בודק התקנה מקומית…")
        Thread(target=self.prepare, args=(data, include_actions, diagnostic, video, mode), daemon=True).start()

    def prepare(self, data, include_actions, diagnostic, video, mode):
        try:
            existing = server_status(data)
            if not diagnostic and video is None and existing == "ready":
                # A running archive keeps the mode it was started with until it is closed.
                self.messages.put(("open", URL))
                return
            if not diagnostic and video is None and existing != "closed":
                raise RuntimeError("כתובת המאגר תפוסה. המאגר המבוקש נשמר בנפרד.")
            check_requirements()
            if os.name == "nt" and (sys.version_info[:2] != (3, 12) or sys.maxsize <= 2**32):
                raise RuntimeError("דרוש Python 3.12 בגרסת 64 סיביות.")
            self.setup_or_open(data, include_actions, diagnostic, video, mode)
        except (OSError, RuntimeError, subprocess.SubprocessError, ValueError) as error:
            self.messages.put(("error", str(error)))

    def setup_or_open(self, data, include_actions, diagnostic, video, mode):
        self.settings.parent.mkdir(parents=True, exist_ok=True)
        self.settings.write_text(json.dumps({"data": str(data), "actions": include_actions, "mode": mode}),
                                 encoding="utf-8")
        executable = self.runtime / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
        if not executable.is_file():
            self.messages.put(("status", "יוצר סביבת Python מקומית…"))
            venv.EnvBuilder(with_pip=True).create(self.runtime)
        requirements = [HERE / "requirements.txt"]
        if include_actions:
            requirements.append(HERE / "requirements-actions.txt")
        signature = hashlib.sha256(b"".join(path.read_bytes() for path in requirements)).hexdigest()
        marker = self.runtime / "requirements.sha256"
        log_path = self.settings.parent / "launcher.log"
        with log_path.open("ab") as log:
            def run(*arguments):
                subprocess.run(
                    [str(executable), *map(str, arguments)], cwd=HERE, stdout=log, stderr=log,
                    check=True, timeout=300, creationflags=CREATE_NO_WINDOW,
                )

            if not marker.is_file() or marker.read_text(encoding="ascii") != signature:
                self.messages.put(("status", "מתקין חבילות Python לשימוש מקומי…"))
                run("-m", "pip", "install", *(item for path in requirements for item in ("-r", str(path))))
                marker.write_text(signature, encoding="ascii")
            args = [HERE / "server.py", "--data", data, "--actions", "auto" if include_actions else "off", "--mode", mode]
            environment = os.environ.copy()
            environment.setdefault("MOVALYT_ENCODER", "auto")
            if diagnostic:
                diagnostics = subprocess.run(
                    [str(executable), *map(str, args), "doctor"], capture_output=True, check=True,
                    cwd=HERE, env=environment, timeout=45, creationflags=CREATE_NO_WINDOW,
                    text=True, encoding="utf-8", errors="replace",
                )
                self.messages.put(("diagnostic", diagnostics.stdout.strip()))
                return
            self.messages.put(("status", "בודק את מודל השלד המקומי…"))
            run(*args, "setup")
            if include_actions:
                self.messages.put(("status", "בודק את מודל זיהוי התרגילים המקומי…"))
                run(*args, "setup-actions")
            if video is not None:
                self.messages.put(("status", "בודק ייבוא, עיבוד וניגון על סרטון מקומי…"))
                verified = subprocess.run(
                    [str(executable), *map(str, args), "verify-media", video], capture_output=True, check=True,
                    cwd=HERE, env=environment, timeout=300, creationflags=CREATE_NO_WINDOW,
                    text=True, encoding="utf-8", errors="replace",
                )
                self.messages.put(("diagnostic", verified.stdout.strip().splitlines()[-1]))
                return
            process = subprocess.Popen(
                [str(executable), *map(str, args), "serve", "--port", str(PORT)], cwd=HERE,
                stdout=log, stderr=log, stdin=subprocess.DEVNULL, env=environment, creationflags=CREATE_NO_WINDOW,
            )
            self.messages.put(("status", "ממתין לפתיחת המאגר…"))
            deadline = monotonic() + 30
            while process.poll() is None and monotonic() < deadline:
                if server_status(data) == "ready":
                    self.messages.put(("open", URL))
                    return
                sleep(.25)
            raise RuntimeError(f"השרת לא נפתח. יומן ההפעלה נשמר כאן: {log_path}")

    def poll(self):
        while True:
            try:
                kind, value = self.messages.get_nowait()
            except queue.Empty:
                break
            if kind == "status":
                self.status.set(value)
                continue
            self.progress.stop()
            for button in self.buttons:
                button.state(["!disabled"])
            if kind == "open":
                self.status.set("המאגר פועל בדפדפן. העיבוד ממשיך גם אם חלון ההפעלה נסגר.")
                webbrowser.open(value)
            elif kind == "error":
                self.status.set(value)
                messagebox.showerror("MOVALYT", value)
            else:
                self.status.set("בדיקת ההתקנה הסתיימה.")
                messagebox.showinfo("MOVALYT", json.dumps(json.loads(value), ensure_ascii=False, indent=2))
        self.window.after(150, self.poll)


if __name__ == "__main__":
    screen = tk.Tk()
    Launcher(screen)
    screen.mainloop()
