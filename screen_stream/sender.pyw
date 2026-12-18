import asyncio
import ctypes
import json
import os
import socket
import sys
import threading
import time
import tkinter as tk
from ctypes import wintypes
from pathlib import Path
from tkinter import messagebox, ttk
import cv2
import mss
import numpy as np
from aiohttp import web

BASE_DIR = Path(__file__).resolve().parent
CONFIG_FILE = BASE_DIR / "last_region.json"
DEFAULT_PORT = 8585
WDA_EXCLUDEFROMCAPTURE = 0x00000011
DWMWA_EXTENDED_FRAME_BOUNDS = 9

# Measured exact ratios from Screenshot 1 (387x783) -> Screenshot 2 (387x348 at y=239)
PRESETS = {
    "hints_speaker_open": {
        "label": "Shiping Hints (Speaker Open - Exact Crop)",
        "top_pct": 239 / 783,      # ~30.52% (skips title + Speaker + Hints bar)
        "bottom_pct": 196 / 783,   # ~25.03% (skips Question Clipboard + bottom bar)
        "left_pct": 0.0,
        "right_pct": 0.0,
    },
    "hints_speaker_hidden": {
        "label": "Shiping Hints (Speaker Hidden)",
        "top_pct": 74 / 783,       # ~9.45% (skips title + Hints bar)
        "bottom_pct": 196 / 783,   # ~25.03%
        "left_pct": 0.0,
        "right_pct": 0.0,
    },
    "full_window": {
        "label": "Full Window",
        "top_pct": 0.0,
        "bottom_pct": 0.0,
        "left_pct": 0.0,
        "right_pct": 0.0,
    },
}


def setup_windows_environment():
    if sys.platform == "win32":
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except Exception:
            try:
                ctypes.windll.user32.SetProcessDPIAware()
            except Exception:
                pass
        try:
            ES_CONTINUOUS = 0x80000000
            ES_SYSTEM_REQUIRED = 0x00000001
            ES_DISPLAY_REQUIRED = 0x00000002
            ctypes.windll.kernel32.SetThreadExecutionState(
                ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED
            )
        except Exception:
            pass


setup_windows_environment()


def protect_tk_window(root):
    if sys.platform != "win32":
        return
    try:
        root.update_idletasks()
        hwnd = int(root.wm_frame(), 16) if root.wm_frame() else root.winfo_id()
        ctypes.windll.user32.SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)
    except Exception:
        pass


def get_window_rect(hwnd):
    if sys.platform != "win32" or not hwnd:
        return None
    user32 = ctypes.windll.user32
    if not user32.IsWindow(hwnd) or not user32.IsWindowVisible(hwnd) or user32.IsIconic(hwnd):
        return None
    rect = wintypes.RECT()
    try:
        dwmapi = ctypes.windll.dwmapi
        res = dwmapi.DwmGetWindowAttribute(
            wintypes.HWND(hwnd),
            ctypes.c_uint(DWMWA_EXTENDED_FRAME_BOUNDS),
            ctypes.byref(rect),
            ctypes.sizeof(rect),
        )
        if res == 0 and rect.right > rect.left and rect.bottom > rect.top:
            return {
                "left": int(rect.left),
                "top": int(rect.top),
                "width": int(rect.right - rect.left),
                "height": int(rect.bottom - rect.top),
            }
    except Exception:
        pass
    if user32.GetWindowRect(hwnd, ctypes.byref(rect)):
        w = int(rect.right - rect.left)
        h = int(rect.bottom - rect.top)
        if w > 20 and h > 20:
            return {"left": int(rect.left), "top": int(rect.top), "width": w, "height": h}
    return None


def list_visible_windows(exclude_hwnds=()):
    if sys.platform != "win32":
        return []
    user32 = ctypes.windll.user32
    results = []
    EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def callback(hwnd, _lparam):
        if hwnd in exclude_hwnds:
            return True
        if not user32.IsWindowVisible(hwnd) or user32.IsIconic(hwnd):
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        title = ""
        if length > 0:
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            title = buf.value.strip()
        rect = get_window_rect(hwnd)
        if not rect or rect["width"] < 80 or rect["height"] < 80:
            return True
        cls_buf = ctypes.create_unicode_buffer(128)
        user32.GetClassNameW(hwnd, cls_buf, 128)
        cls_name = cls_buf.value
        if cls_name in ("Progman", "WorkerW", "Shell_TrayWnd", "Windows.UI.Core.CoreWindow"):
            return True
        label = title if title else f"[{cls_name}]"
        results.append((int(hwnd), label, rect))
        return True

    user32.EnumWindows(EnumWindowsProc(callback), 0)
    return results


def find_window_by_hint(title_hint):
    windows = list_visible_windows()
    if title_hint:
        low = title_hint.lower()
        for hwnd, label, rect in windows:
            if low in label.lower():
                return hwnd, label, rect
    return None


def compute_crop_box(config, virtual_bounds):
    if config.get("mode") == "window":
        hwnd = config.get("hwnd")
        rect = get_window_rect(hwnd)
        if rect is None and config.get("window_title"):
            found = find_window_by_hint(config["window_title"])
            if found:
                hwnd, _, rect = found
                config["hwnd"] = hwnd
        if rect is None:
            return None
        top_px = int(round(rect["height"] * float(config.get("top_pct", 0.0)))) + int(config.get("pad_top", 0))
        bot_px = int(round(rect["height"] * float(config.get("bottom_pct", 0.0)))) + int(config.get("pad_bottom", 0))
        left_px = int(round(rect["width"] * float(config.get("left_pct", 0.0)))) + int(config.get("pad_left", 0))
        right_px = int(round(rect["width"] * float(config.get("right_pct", 0.0)))) + int(config.get("pad_right", 0))
        x = rect["left"] + left_px
        y = rect["top"] + top_px
        w = max(40, rect["width"] - left_px - right_px)
        h = max(40, rect["height"] - top_px - bot_px)
    else:
        x = int(config["left"]) + int(config.get("pad_left", 0))
        y = int(config["top"]) + int(config.get("pad_top", 0))
        w = max(40, int(config["width"]) - int(config.get("pad_left", 0)) - int(config.get("pad_right", 0)))
        h = max(40, int(config["height"]) - int(config.get("pad_top", 0)) - int(config.get("pad_bottom", 0)))

    vx, vy, vw, vh = virtual_bounds
    x = max(vx, min(x, vx + vw - 40))
    y = max(vy, min(y, vy + vh - 40))
    w = min(w, vx + vw - x)
    h = min(h, vy + vh - y)
    return {"left": int(x), "top": int(y), "width": int(max(40, w)), "height": int(max(40, h))}


class ScreenRegionSelector:
    def __init__(self):
        self.root = tk.Tk()
        self.root.attributes("-alpha", 0.3)
        self.root.attributes("-topmost", True)
        self.root.overrideredirect(True)

        v_left = self.root.winfo_vrootx()
        v_top = self.root.winfo_vrooty()
        v_width = self.root.winfo_vrootwidth()
        v_height = self.root.winfo_vrootheight()

        self.root.geometry(f"{v_width}x{v_height}+{v_left}+{v_top}")
        self.root.config(cursor="cross")

        self.v_left = v_left
        self.v_top = v_top

        self.canvas = tk.Canvas(self.root, cursor="cross", bg="black", highlightthickness=0)
        self.canvas.pack(fill="both", expand=True)
        self.canvas.create_text(
            v_width // 2,
            40,
            text="Drag to select exact crop area (ESC to cancel)",
            fill="#00FF88",
            font=("Segoe UI", 14, "bold"),
        )

        self.canvas.bind("<ButtonPress-1>", self.on_button_press)
        self.canvas.bind("<B1-Motion>", self.on_move_press)
        self.canvas.bind("<ButtonRelease-1>", self.on_button_release)
        self.root.bind("<Escape>", self.on_cancel)

        self.start_x = None
        self.start_y = None
        self.rect = None
        self.selected_region = None

    def on_cancel(self, _event=None):
        self.selected_region = None
        self.root.destroy()

    def on_button_press(self, event):
        self.start_x = event.x
        self.start_y = event.y
        self.rect = self.canvas.create_rectangle(
            self.start_x, self.start_y, self.start_x, self.start_y, outline="#00FF00", width=2
        )

    def on_move_press(self, event):
        if self.rect:
            self.canvas.coords(self.rect, self.start_x, self.start_y, event.x, event.y)

    def on_button_release(self, event):
        x1 = min(self.start_x, event.x)
        y1 = min(self.start_y, event.y)
        x2 = max(self.start_x, event.x)
        y2 = max(self.start_y, event.y)
        width = x2 - x1
        height = y2 - y1
        if width > 20 and height > 20:
            self.selected_region = {
                "mode": "region",
                "top": int(y1 + self.v_top),
                "left": int(x1 + self.v_left),
                "width": int(width),
                "height": int(height),
                "pad_top": 0,
                "pad_bottom": 0,
                "pad_left": 0,
                "pad_right": 0,
            }
        self.root.destroy()

    def get_region(self):
        self.root.mainloop()
        return self.selected_region


def load_saved_config():
    if CONFIG_FILE.exists():
        try:
            with open(CONFIG_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict) and ("mode" in data or ("left" in data and "top" in data)):
                if "mode" not in data:
                    data["mode"] = "region"
                return data
        except Exception:
            pass
    return None


def save_config(cfg):
    try:
        with open(CONFIG_FILE, "w", encoding="utf-8") as f:
            json.dump(cfg, f, indent=2)
    except Exception:
        pass


def get_tailscale_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("100.100.100.100", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return None


def get_lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


class StreamState:
    def __init__(self, config, port=DEFAULT_PORT):
        self.lock = threading.Lock()
        self.config = config
        self.port = port
        self.current_frame = None
        self.frame_id = 0
        self.active_box = {"left": 0, "top": 0, "width": 380, "height": 340}
        self.stop_event = threading.Event()
        self.viewers = 0
        self.quality = 82
        self.token = os.environ.get("SENDER_TOKEN", "").strip()

    def update_config(self, new_cfg):
        with self.lock:
            self.config = new_cfg
        save_config(new_cfg)

    def adjust_pad(self, key, delta):
        with self.lock:
            self.config[key] = int(self.config.get(key, 0)) + delta
            cfg_copy = dict(self.config)
        save_config(cfg_copy)


def make_status_frame(width, height, message="Waiting for Target Window / Reacquiring..."):
    w = max(320, width)
    h = max(180, height)
    img = np.zeros((h, w, 3), dtype=np.uint8)
    cv2.putText(
        img, message, (16, h // 2), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (0, 200, 255), 2, cv2.LINE_AA
    )
    _, encoded = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 65])
    return encoded.tobytes()


def capture_worker(state: StreamState):
    last_box = None
    fallback_frame = make_status_frame(380, 340)

    while not state.stop_event.is_set():
        try:
            with mss.mss() as sct:
                mon0 = sct.monitors[0]
                v_bounds = (mon0["left"], mon0["top"], mon0["width"], mon0["height"])
                while not state.stop_event.is_set():
                    t_start = time.perf_counter()
                    with state.lock:
                        cfg = dict(state.config)
                        quality = state.quality
                    box = compute_crop_box(cfg, v_bounds)
                    if box is None:
                        fb = fallback_frame
                        if last_box:
                            fb = make_status_frame(last_box["width"], last_box["height"], "Target window minimized/closed")
                        with state.lock:
                            state.current_frame = fb
                            state.frame_id += 1
                        time.sleep(0.35)
                        continue

                    last_box = box
                    img = np.array(sct.grab(box))
                    frame = cv2.cvtColor(img, cv2.COLOR_BGRA2BGR)
                    ok, encoded = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, quality])
                    if ok:
                        with state.lock:
                            state.active_box = box
                            state.current_frame = encoded.tobytes()
                            state.frame_id += 1

                    elapsed = time.perf_counter() - t_start
                    time.sleep(max(0.001, 0.020 - elapsed))
        except Exception:
            with state.lock:
                state.current_frame = fallback_frame
                state.frame_id += 1
            time.sleep(0.4)


def configure_socket_keepalive(sock):
    try:
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
        if sys.platform == "win32":
            sock.ioctl(socket.SIO_KEEPALIVE_VALS, (1, 3000, 1000))
    except Exception:
        pass


def check_token(request, expected):
    if not expected:
        return True
    tok = request.query.get("t", "") or request.headers.get("Authorization", "").removeprefix("Bearer ").strip()
    return tok == expected


async def handle_ping(request):
    state: StreamState = request.app["state"]
    if not check_token(request, state.token):
        return web.json_response({"status": "unauthorized"}, status=401)
    with state.lock:
        box = dict(state.active_box)
        viewers = state.viewers
    return web.json_response({"status": "alive", "box": box, "viewers": viewers})


async def video_feed(request):
    state: StreamState = request.app["state"]
    if not check_token(request, state.token):
        return web.Response(status=401, text="Unauthorized")

    response = web.StreamResponse(
        status=200,
        reason="OK",
        headers={
            "Content-Type": "multipart/x-mixed-replace; boundary=frame",
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Pragma": "no-cache",
            "Expires": "0",
        },
    )
    await response.prepare(request)

    transport = request.transport
    if transport is not None:
        sock = transport.get_extra_info("socket")
        if sock is not None:
            configure_socket_keepalive(sock)

    with state.lock:
        state.viewers += 1
    last_sent_id = -1
    try:
        while not state.stop_event.is_set():
            frame_data = None
            with state.lock:
                if state.frame_id != last_sent_id and state.current_frame is not None:
                    frame_data = state.current_frame
                    last_sent_id = state.frame_id

            if frame_data:
                payload = b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + frame_data + b"\r\n"
                await asyncio.wait_for(response.write(payload), timeout=2.5)
            await asyncio.sleep(0.010)
    except (asyncio.TimeoutError, ConnectionResetError, BrokenPipeError, Exception):
        pass
    finally:
        with state.lock:
            state.viewers = max(0, state.viewers - 1)
    return response


def run_http_server(state: StreamState):
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    app = web.Application()
    app["state"] = state
    app.router.add_get("/feed", video_feed)
    app.router.add_get("/ping", handle_ping)
    app.router.add_get("/healthz", handle_ping)

    runner = web.AppRunner(app)
    loop.run_until_complete(runner.setup())
    site = web.TCPSite(runner, "0.0.0.0", state.port, reuse_address=True)
    loop.run_until_complete(site.start())

    async def monitor_stop():
        while not state.stop_event.is_set():
            await asyncio.sleep(0.25)

    try:
        loop.run_until_complete(monitor_stop())
    finally:
        loop.run_until_complete(runner.cleanup())
        loop.close()


def choose_config_gui(saved_cfg):
    result = {"cfg": None}
    root = tk.Tk()
    root.title("Shiping Screen Crop Sender")
    root.geometry("500x430")
    root.resizable(False, False)
    root.attributes("-topmost", True)
    protect_tk_window(root)

    pad = {"padx": 14, "pady": 6}
    tk.Label(
        root,
        text="Choose What to Crop & Stream",
        font=("Segoe UI", 12, "bold"),
    ).pack(anchor="w", padx=14, pady=(12, 4))

    tk.Label(
        root,
        text="Screenshot 1 stays on your phone/desktop; Screenshot 2 (Hints only) streams to receiver.",
        fg="#555",
        wraplength=465,
        justify="left",
        font=("Segoe UI", 9),
    ).pack(anchor="w", padx=14, pady=(0, 8))

    # Window auto-crop frame
    win_frame = ttk.LabelFrame(root, text="1. Auto-Crop Window (Recommended: Hints Only)")
    win_frame.pack(fill="x", **pad)

    windows = list_visible_windows(exclude_hwnds=(root.winfo_id(),))
    win_labels = [f"{label}  ({r['width']}x{r['height']})" for _, label, r in windows]

    ttk.Label(win_frame, text="Target Window:").pack(anchor="w", padx=10, pady=(6, 2))
    win_var = tk.StringVar(value=win_labels[0] if win_labels else "")
    win_combo = ttk.Combobox(win_frame, textvariable=win_var, values=win_labels, state="readonly", width=62)
    win_combo.pack(padx=10, pady=(0, 6))

    def refresh_windows():
        nonlocal windows, win_labels
        windows = list_visible_windows(exclude_hwnds=(root.winfo_id(),))
        win_labels = [f"{label}  ({r['width']}x{r['height']})" for _, label, r in windows]
        win_combo["values"] = win_labels
        if win_labels:
            win_combo.current(0)

    preset_keys = list(PRESETS.keys())
    preset_labels = [PRESETS[k]["label"] for k in preset_keys]
    ttk.Label(win_frame, text="Crop Preset:").pack(anchor="w", padx=10, pady=(2, 2))
    preset_var = tk.StringVar(value=preset_labels[0])
    preset_combo = ttk.Combobox(win_frame, textvariable=preset_var, values=preset_labels, state="readonly", width=62)
    preset_combo.pack(padx=10, pady=(0, 8))

    btn_row = tk.Frame(win_frame)
    btn_row.pack(fill="x", padx=10, pady=(0, 8))

    def start_window_crop():
        idx = win_combo.current()
        if idx < 0 or idx >= len(windows):
            messagebox.showwarning("No Window", "Select a visible target window first.")
            return
        hwnd, label, _ = windows[idx]
        p_idx = max(0, preset_combo.current())
        pkey = preset_keys[p_idx]
        p = PRESETS[pkey]
        result["cfg"] = {
            "mode": "window",
            "hwnd": hwnd,
            "window_title": label,
            "preset": pkey,
            "top_pct": p["top_pct"],
            "bottom_pct": p["bottom_pct"],
            "left_pct": p["left_pct"],
            "right_pct": p["right_pct"],
            "pad_top": 0,
            "pad_bottom": 0,
            "pad_left": 0,
            "pad_right": 0,
        }
        root.destroy()

    ttk.Button(btn_row, text="Start Auto-Crop Stream", command=start_window_crop).pack(side="left")
    ttk.Button(btn_row, text="Refresh Windows", command=refresh_windows).pack(side="left", padx=8)

    # Manual drag & last saved
    other_frame = ttk.LabelFrame(root, text="2. Manual Drag Region / Last Saved")
    other_frame.pack(fill="x", **pad)

    def start_drag():
        root.withdraw()
        root.destroy()
        result["action"] = "drag"

    def start_last():
        result["cfg"] = saved_cfg
        root.destroy()

    row2 = tk.Frame(other_frame)
    row2.pack(fill="x", padx=10, pady=8)
    ttk.Button(row2, text="Drag Green Box on Screen...", command=start_drag).pack(side="left")
    if saved_cfg:
        desc = (
            f"Last: {saved_cfg.get('window_title', 'Region')}"
            if saved_cfg.get("mode") == "window"
            else f"Last: {saved_cfg.get('width')}x{saved_cfg.get('height')}"
        )
        ttk.Button(row2, text=f"Use {desc[:28]}", command=start_last).pack(side="left", padx=8)

    tk.Label(
        root,
        text="Tip: If capturing Shiping directly, turn Stealth Mode OFF in Shiping Settings -> Appearance,\n"
             "or open the Mobile view (?view=hints) in Chrome/Edge and select that window.",
        fg="#666",
        font=("Segoe UI", 8.5),
        justify="left",
    ).pack(anchor="w", padx=14, pady=(8, 4))

    root.mainloop()
    if result.get("action") == "drag":
        return ScreenRegionSelector().get_region()
    return result.get("cfg")


def run_live_control_window(state: StreamState):
    root = tk.Tk()
    root.title("Stream Active")
    root.geometry("390x235")
    root.resizable(False, False)
    root.attributes("-topmost", True)
    protect_tk_window(root)

    ts_ip = get_tailscale_ip()
    lan_ip = get_lan_ip()
    primary_ip = ts_ip or lan_ip
    stream_url = f"http://{primary_ip}:{state.port}/feed"

    tk.Label(root, text="LIVE CROP STREAM ACTIVE", fg="#0a8754", font=("Segoe UI", 10, "bold")).pack(
        anchor="w", padx=12, pady=(10, 2)
    )

    info_var = tk.StringVar(value="Starting capture...")
    tk.Label(root, textvariable=info_var, font=("Segoe UI", 9)).pack(anchor="w", padx=12)

    url_row = tk.Frame(root)
    url_row.pack(fill="x", padx=12, pady=6)
    url_entry = ttk.Entry(url_row)
    url_entry.insert(0, stream_url)
    url_entry.configure(state="readonly")
    url_entry.pack(side="left", fill="x", expand=True)

    def copy_url():
        root.clipboard_clear()
        root.clipboard_append(stream_url)
        root.update()

    ttk.Button(url_row, text="Copy", width=7, command=copy_url).pack(side="left", padx=(6, 0))

    if ts_ip and lan_ip and ts_ip != lan_ip:
        tk.Label(
            root,
            text=f"Tailscale: {ts_ip}   |   LAN Wi-Fi: {lan_ip}   |   Port: {state.port}",
            fg="#555",
            font=("Segoe UI", 8.5),
        ).pack(anchor="w", padx=12)

    # Fine-tune crop edges
    nudge = ttk.LabelFrame(root, text="Fine-Tune Crop Edges (±8px)")
    nudge.pack(fill="x", padx=12, pady=6)
    nr = tk.Frame(nudge)
    nr.pack(padx=6, pady=4)
    ttk.Button(nr, text="Top -", width=7, command=lambda: state.adjust_pad("pad_top", -8)).pack(side="left", padx=2)
    ttk.Button(nr, text="Top +", width=7, command=lambda: state.adjust_pad("pad_top", 8)).pack(side="left", padx=2)
    ttk.Button(nr, text="Bot -", width=7, command=lambda: state.adjust_pad("pad_bottom", -8)).pack(side="left", padx=2)
    ttk.Button(nr, text="Bot +", width=7, command=lambda: state.adjust_pad("pad_bottom", 8)).pack(side="left", padx=2)

    actions = tk.Frame(root)
    actions.pack(fill="x", padx=12, pady=(4, 8))

    def recrop():
        root.withdraw()
        new_cfg = ScreenRegionSelector().get_region()
        if new_cfg:
            state.update_config(new_cfg)
        root.deiconify()
        protect_tk_window(root)

    def stop_all():
        state.stop_event.set()
        root.destroy()

    ttk.Button(actions, text="Re-Crop Region", command=recrop).pack(side="left")
    ttk.Button(actions, text="Stop Stream", command=stop_all).pack(side="right")

    def refresh_status():
        if state.stop_event.is_set():
            return
        with state.lock:
            box = dict(state.active_box)
            viewers = state.viewers
        info_var.set(f"Box: {box['width']}x{box['height']} at ({box['left']}, {box['top']})  |  Viewers: {viewers}")
        root.after(500, refresh_status)

    root.protocol("WM_DELETE_WINDOW", stop_all)
    root.after(300, refresh_status)
    root.mainloop()


def parse_port():
    if "--port" in sys.argv:
        try:
            idx = sys.argv.index("--port")
            return int(sys.argv[idx + 1])
        except Exception:
            pass
    return DEFAULT_PORT


if __name__ == "__main__":
    port = parse_port()
    saved = load_saved_config()
    cfg = None
    if "--last" in sys.argv and saved:
        cfg = saved
    elif "--select" in sys.argv:
        cfg = ScreenRegionSelector().get_region()
    else:
        cfg = choose_config_gui(saved)

    if not cfg:
        sys.exit(0)

    save_config(cfg)
    stream_state = StreamState(cfg, port=port)

    t_cap = threading.Thread(target=capture_worker, args=(stream_state,), daemon=True)
    t_cap.start()
    t_srv = threading.Thread(target=run_http_server, args=(stream_state,), daemon=True)
    t_srv.start()

    try:
        run_live_control_window(stream_state)
    finally:
        stream_state.stop_event.set()
