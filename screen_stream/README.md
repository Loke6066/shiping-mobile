# Flexible Screen Crop Streamer (`sender.pyw` & `rec.pyw`)

## 1. Sender (Your Windows PC)
Double-click `sender.pyw` (or run `python sender.pyw`):
- **Option 1 (Auto-Crop Hints Only - Screenshot 1 -> Screenshot 2):**
  Pick your Shiping window (or browser/phone-mirror window showing Screenshot 1) and choose **Shiping Hints (Speaker Open - Exact Crop)**. It automatically crops **only the Hints area** (Screenshot 2), excluding the top bar, Speaker box, Question Clipboard, and bottom bar, and tracks the window even if you move it.
  - Note: If capturing the Electron Shiping window directly, turn **Stealth Mode OFF** in Shiping `Settings -> Appearance` (otherwise Windows hides Electron pixels from capture), **OR** open the Mobile view (`http://127.0.0.1:8790/?view=hints#t=...`) in Chrome/Edge and select that window!
- **Option 2 (Manual Drag Region):**
  Click **Drag Green Box on Screen...** to draw an exact capture rectangle on any monitor.
- **Fine-Tune:**
  Use **Top +/-** and **Bot +/-** buttons in the active stream controller to adjust crop borders live by 8px.

CLI shortcuts:
- `python sender.pyw --last` (auto-start with saved region/preset)
- `python sender.pyw --select` (open drag selector immediately)
- `python sender.pyw --port 8585` (custom port)

## 2. Receiver (Other Laptop)
Copy `rec.pyw` to the receiver laptop and double-click `rec.pyw`:
- Enter the sender's **Tailscale IP** (`100.x.y.z`), **LAN Wi-Fi IP** (`192.168.x.x`), or full URL (`http://...:8585/feed`).
- The receiver window is always-on-top, frameless, and protected from screen capture (`WDA_EXCLUDEFROMCAPTURE`).
- Controls:
  - **Drag** with left mouse button to move
  - **Mouse Wheel** or **`+`/`-`** to zoom (`0` resets 1:1)
  - **`[` / `]`** to adjust opacity
  - **`R`** or **Right-Click** to change IP / toggle stealth / quit
  - **`Esc`** to close
