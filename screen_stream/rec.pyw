import ctypes
import json
import socket
import sys
import time
import urllib.request
from pathlib import Path
import cv2
import numpy as np
from PySide6.QtCore import Qt, QThread, Signal, QPoint
from PySide6.QtGui import QAction, QImage, QPixmap
from PySide6.QtWidgets import QApplication, QInputDialog, QLabel, QMainWindow, QMenu

BASE_DIR = Path(__file__).resolve().parent
RECEIVER_CONFIG = BASE_DIR / "last_receiver.json"
DEFAULT_PORT = 8585
WDA_EXCLUDEFROMCAPTURE = 0x00000011


def protect_window_from_capture(hwnd, enable=True):
    if sys.platform == "win32":
        try:
            user32 = ctypes.windll.user32
            affinity = WDA_EXCLUDEFROMCAPTURE if enable else 0
            user32.SetWindowDisplayAffinity(int(hwnd), affinity)
        except Exception as e:
            print(f"Capture protection error: {e}")


def load_last_target():
    if RECEIVER_CONFIG.exists():
        try:
            with open(RECEIVER_CONFIG, "r", encoding="utf-8") as f:
                data = json.load(f)
            return str(data.get("target", "")).strip()
        except Exception:
            pass
    return ""


def save_last_target(target):
    try:
        with open(RECEIVER_CONFIG, "w", encoding="utf-8") as f:
            json.dump({"target": target}, f, indent=2)
    except Exception:
        pass


def normalize_stream_url(raw_input):
    target = raw_input.strip()
    if not target:
        return ""
    if target.startswith("http://") or target.startswith("https://"):
        if "/feed" not in target and target.count("/") <= 2:
            return target.rstrip("/") + "/feed"
        return target
    if ":" in target:
        return f"http://{target}/feed"
    return f"http://{target}:{DEFAULT_PORT}/feed"


class VideoThread(QThread):
    change_pixmap_signal = Signal(QImage)
    connection_status_signal = Signal(bool, str)

    def __init__(self, stream_url):
        super().__init__()
        self.stream_url = stream_url
        self._run_flag = True

    def set_url(self, stream_url):
        self.stream_url = stream_url

    def run(self):
        while self._run_flag:
            stream = None
            target_url = self.stream_url
            try:
                self.connection_status_signal.emit(False, "Connecting to stream...")
                req = urllib.request.Request(
                    target_url,
                    headers={
                        "User-Agent": "Mozilla/5.0",
                        "Cache-Control": "no-cache",
                    },
                )
                stream = urllib.request.urlopen(req, timeout=2.5)
                try:
                    raw_sock = stream.fp.raw._sock
                    raw_sock.settimeout(2.5)
                except Exception:
                    pass

                bytes_data = bytearray()
                connected_notified = False
                last_frame_time = time.monotonic()

                while self._run_flag and self.stream_url == target_url:
                    chunk = stream.read(16384)
                    if not chunk:
                        break
                    bytes_data.extend(chunk)

                    last_end = bytes_data.rfind(b"\xff\xd9")
                    if last_end != -1:
                        last_start = bytes_data.rfind(b"\xff\xd8", 0, last_end)
                        if last_start != -1:
                            jpg = bytes(bytes_data[last_start : last_end + 2])
                            del bytes_data[: last_end + 2]

                            frame = cv2.imdecode(
                                np.frombuffer(jpg, dtype=np.uint8), cv2.IMREAD_COLOR
                            )
                            if frame is not None:
                                last_frame_time = time.monotonic()
                                if not connected_notified:
                                    self.connection_status_signal.emit(True, "Connected")
                                    connected_notified = True

                                h, w, ch = frame.shape
                                bytes_per_line = ch * w
                                qt_img = QImage(
                                    frame.data, w, h, bytes_per_line, QImage.Format_BGR888
                                ).copy()
                                self.change_pixmap_signal.emit(qt_img)

                    if time.monotonic() - last_frame_time > 3.0:
                        break

                    if len(bytes_data) > 2_000_000:
                        bytes_data.clear()

            except (socket.timeout, TimeoutError, urllib.error.URLError, ConnectionError, Exception):
                pass
            finally:
                if stream is not None:
                    try:
                        stream.close()
                    except Exception:
                        pass

            if self._run_flag and self.stream_url == target_url:
                self.connection_status_signal.emit(
                    False, "Signal Lost - Auto-Reconnecting..."
                )
                for _ in range(10):
                    if not self._run_flag or self.stream_url != target_url:
                        break
                    time.sleep(0.1)

    def stop(self):
        self._run_flag = False
        self.wait(2000)


class OverlayWindow(QMainWindow):
    def __init__(self, raw_target, stream_url):
        super().__init__()
        self.raw_target = raw_target
        self.stream_url = stream_url
        self.stealth_enabled = True
        self.setWindowTitle("Secure Invisible Stream")

        self.setWindowFlags(
            Qt.WindowStaysOnTopHint | Qt.FramelessWindowHint | Qt.Tool
        )
        self.setAttribute(Qt.WA_TranslucentBackground)

        self.label = QLabel(self)
        self.label.setAlignment(Qt.AlignCenter)
        self.setCentralWidget(self.label)

        self.status_badge = QLabel("Connecting...", self)
        self.status_badge.setStyleSheet(
            "background-color: rgba(20, 20, 20, 215); "
            "color: #FFCC00; "
            "font-family: Segoe UI; "
            "font-size: 12px; "
            "font-weight: bold; "
            "padding: 6px 12px; "
            "border: 1px solid #FFCC00; "
            "border-radius: 6px;"
        )
        self.status_badge.adjustSize()
        self.status_badge.move(10, 10)
        self.status_badge.show()

        self.drag_position = QPoint()
        self.scale_factor = 1.0
        self.opacity_level = 1.0
        self.has_received_frame = False
        self.last_image = None

        self.resize(340, 80)

        self.thread = VideoThread(stream_url)
        self.thread.change_pixmap_signal.connect(self.update_image)
        self.thread.connection_status_signal.connect(self.update_status)
        self.thread.start()

    def showEvent(self, event):
        super().showEvent(event)
        protect_window_from_capture(self.winId(), self.stealth_enabled)

    def closeEvent(self, event):
        self.thread.stop()
        super().closeEvent(event)

    def update_status(self, is_connected, text):
        if is_connected:
            self.status_badge.hide()
        else:
            self.status_badge.setText(text)
            self.status_badge.adjustSize()
            if not self.has_received_frame:
                self.resize(max(340, self.status_badge.width() + 20), 60)
            self.status_badge.move(10, 10)
            self.status_badge.show()
            self.status_badge.raise_()

    def update_image(self, qt_img):
        self.has_received_frame = True
        self.last_image = qt_img
        self._render_pixmap(qt_img)

    def _render_pixmap(self, qt_img):
        pixmap = QPixmap.fromImage(qt_img)
        dpr = self.devicePixelRatioF()
        pixmap.setDevicePixelRatio(dpr)

        logical_w = int((qt_img.width() / dpr) * self.scale_factor)
        logical_h = int((qt_img.height() / dpr) * self.scale_factor)

        if self.scale_factor != 1.0:
            pixmap = pixmap.scaled(
                int(qt_img.width() * self.scale_factor),
                int(qt_img.height() * self.scale_factor),
                Qt.KeepAspectRatio,
                Qt.SmoothTransformation,
            )
            pixmap.setDevicePixelRatio(dpr)

        self.label.setPixmap(pixmap)
        self.resize(max(20, logical_w), max(20, logical_h))

    def clamp_to_screen(self):
        screen = self.screen() or QApplication.primaryScreen()
        if not screen:
            return
        geo = screen.availableGeometry()
        x = max(geo.left() - self.width() + 40, min(self.x(), geo.right() - 40))
        y = max(geo.top(), min(self.y(), geo.bottom() - 40))
        self.move(x, y)

    def set_scale(self, value):
        self.scale_factor = max(0.3, min(2.5, round(value, 2)))
        if self.last_image is not None:
            self._render_pixmap(self.last_image)

    def set_opacity(self, value):
        self.opacity_level = max(0.2, min(1.0, round(value, 1)))
        self.setWindowOpacity(self.opacity_level)

    def change_target(self):
        target_ip, ok = QInputDialog.getText(
            self,
            "Stream Connect",
            "Enter Sender Tailscale/LAN IP or full http://... URL:",
            text=self.raw_target,
        )
        if ok and target_ip.strip():
            self.raw_target = target_ip.strip()
            save_last_target(self.raw_target)
            self.stream_url = normalize_stream_url(self.raw_target)
            self.thread.set_url(self.stream_url)
            self.update_status(False, "Reconnecting...")

    def toggle_stealth(self):
        self.stealth_enabled = not self.stealth_enabled
        protect_window_from_capture(self.winId(), self.stealth_enabled)

    def contextMenuEvent(self, event):
        menu = QMenu(self)
        act_zin = QAction("Zoom In (+)", self)
        act_zin.triggered.connect(lambda: self.set_scale(self.scale_factor + 0.1))
        act_zout = QAction("Zoom Out (-)", self)
        act_zout.triggered.connect(lambda: self.set_scale(self.scale_factor - 0.1))
        act_z100 = QAction("Reset 1:1 Size (0)", self)
        act_z100.triggered.connect(lambda: self.set_scale(1.0))

        act_op_up = QAction("Opacity + (])", self)
        act_op_up.triggered.connect(lambda: self.set_opacity(self.opacity_level + 0.1))
        act_op_dn = QAction("Opacity - ([)", self)
        act_op_dn.triggered.connect(lambda: self.set_opacity(self.opacity_level - 0.1))

        act_stealth = QAction(
            f"Stealth Capture Protection: {'ON' if self.stealth_enabled else 'OFF'}", self
        )
        act_stealth.triggered.connect(self.toggle_stealth)

        act_reconn = QAction("Change IP / Reconnect (R)", self)
        act_reconn.triggered.connect(self.change_target)

        act_quit = QAction("Quit (Esc)", self)
        act_quit.triggered.connect(self.close)

        for a in (act_zin, act_zout, act_z100):
            menu.addAction(a)
        menu.addSeparator()
        for a in (act_op_up, act_op_dn, act_stealth):
            menu.addAction(a)
        menu.addSeparator()
        menu.addAction(act_reconn)
        menu.addAction(act_quit)
        menu.exec(event.globalPos())

    def wheelEvent(self, event):
        delta = event.angleDelta().y()
        if delta > 0:
            self.set_scale(self.scale_factor + 0.05)
        elif delta < 0:
            self.set_scale(self.scale_factor - 0.05)
        event.accept()

    def mousePressEvent(self, event):
        if event.button() == Qt.LeftButton:
            self.drag_position = (
                event.globalPosition().toPoint() - self.frameGeometry().topLeft()
            )
            event.accept()

    def mouseMoveEvent(self, event):
        if event.buttons() == Qt.LeftButton:
            self.move(event.globalPosition().toPoint() - self.drag_position)
            event.accept()

    def mouseReleaseEvent(self, event):
        if event.button() == Qt.LeftButton:
            self.clamp_to_screen()
            event.accept()

    def keyPressEvent(self, event):
        key = event.key()
        if key == Qt.Key_Escape:
            self.close()
        elif key in (Qt.Key_Plus, Qt.Key_Equal):
            self.set_scale(self.scale_factor + 0.05)
        elif key == Qt.Key_Minus:
            self.set_scale(self.scale_factor - 0.05)
        elif key == Qt.Key_0:
            self.set_scale(1.0)
        elif key == Qt.Key_BracketLeft:
            self.set_opacity(self.opacity_level - 0.1)
        elif key == Qt.Key_BracketRight:
            self.set_opacity(self.opacity_level + 0.1)
        elif key == Qt.Key_R:
            self.change_target()


def parse_cli_target():
    if "--url" in sys.argv:
        try:
            idx = sys.argv.index("--url")
            return sys.argv[idx + 1].strip()
        except Exception:
            pass
    if "--last" in sys.argv:
        return load_last_target()
    return ""


if __name__ == "__main__":
    app = QApplication(sys.argv)
    cli_target = parse_cli_target()
    saved_target = load_last_target()

    if cli_target:
        raw_target = cli_target
    else:
        raw_target, ok = QInputDialog.getText(
            None,
            "Stream Connect",
            "Enter Sender Tailscale/LAN IP or full http://... URL:",
            text=saved_target,
        )
        if not ok or not raw_target.strip():
            sys.exit(0)
        raw_target = raw_target.strip()

    save_last_target(raw_target)
    stream_url = normalize_stream_url(raw_target)
    viewer = OverlayWindow(raw_target, stream_url)
    viewer.show()
    sys.exit(app.exec())
