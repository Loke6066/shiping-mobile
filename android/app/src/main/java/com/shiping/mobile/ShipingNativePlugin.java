package com.shiping.mobile;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.ByteArrayOutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

@CapacitorPlugin(
    name = "ShipingNative",
    permissions = {
        @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone"),
        @Permission(strings = { Manifest.permission.CAMERA }, alias = "camera")
    }
)
public class ShipingNativePlugin extends Plugin {
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private WebView offscreenHintsView = null;
    private boolean offscreenReady = false;
    private String pendingDocumentHtml = null;
    private float pendingScrollRatio = 0f;
    private int streamPort = 8585;

    @Override
    public void load() {
        ShipingStreamService.setAudioListener(new ShipingStreamService.AudioChunkListener() {
            @Override
            public void onAudioChunk(String base64Pcm) {
                JSObject data = new JSObject();
                data.put("pcm", base64Pcm);
                data.put("source", "system");
                notifyListeners("audioChunk", data);
            }

            @Override
            public void onAudioError(String message) {
                JSObject data = new JSObject();
                data.put("message", message);
                notifyListeners("audioError", data);
            }
        });
    }

    @PluginMethod
    public void startAudioCapture(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "micPermissionCallback");
            return;
        }
        launchAudioCapture(call);
    }

    @PermissionCallback
    private void micPermissionCallback(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            launchAudioCapture(call);
        } else {
            call.reject("Microphone permission is required for voice listening");
        }
    }

    private void launchAudioCapture(PluginCall call) {
        String mode = call.getString("mode", "mic");
        if ("internal".equals(mode) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            MediaProjectionManager mpm = (MediaProjectionManager) getContext()
                .getSystemService(Context.MEDIA_PROJECTION_SERVICE);
            if (mpm != null) {
                startActivityForResult(call, mpm.createScreenCaptureIntent(), "projectionAudioResult");
                return;
            }
        }
        startAudioService("mic", Activity.RESULT_CANCELED, null);
        JSObject res = new JSObject();
        res.put("ok", true);
        res.put("mode", "mic");
        call.resolve(res);
    }

    @ActivityCallback
    private void projectionAudioResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
            startAudioService("internal", result.getResultCode(), result.getData());
            JSObject res = new JSObject();
            res.put("ok", true);
            res.put("mode", "internal");
            call.resolve(res);
        } else {
            // Fall back cleanly to Phone Mic if screen/audio cast prompt was declined
            startAudioService("mic", Activity.RESULT_CANCELED, null);
            JSObject res = new JSObject();
            res.put("ok", true);
            res.put("mode", "mic");
            res.put("fallback", true);
            call.resolve(res);
        }
    }

    private void startAudioService(String mode, int projCode, Intent projData) {
        Intent intent = new Intent(getContext(), ShipingStreamService.class);
        intent.setAction(ShipingStreamService.ACTION_START_AUDIO);
        intent.putExtra(ShipingStreamService.EXTRA_AUDIO_MODE, mode);
        intent.putExtra(ShipingStreamService.EXTRA_PROJ_CODE, projCode);
        if (projData != null) intent.putExtra(ShipingStreamService.EXTRA_PROJ_DATA, projData);
        ContextCompat.startForegroundService(getContext(), intent);
    }

    @PluginMethod
    public void stopAudioCapture(PluginCall call) {
        Intent intent = new Intent(getContext(), ShipingStreamService.class);
        intent.setAction(ShipingStreamService.ACTION_STOP_AUDIO);
        getContext().startService(intent);
        call.resolve();
    }

    @PluginMethod
    public void startStreamServer(PluginCall call) {
        streamPort = call.getInt("port", 8585);
        Intent intent = new Intent(getContext(), ShipingStreamService.class);
        intent.setAction(ShipingStreamService.ACTION_START_SERVER);
        intent.putExtra(ShipingStreamService.EXTRA_PORT, streamPort);
        ContextCompat.startForegroundService(getContext(), intent);
        mainHandler.post(this::ensureOffscreenHintsView);
        call.resolve(buildStreamStatus());
    }

    @PluginMethod
    public void stopStreamServer(PluginCall call) {
        Intent intent = new Intent(getContext(), ShipingStreamService.class);
        intent.setAction(ShipingStreamService.ACTION_STOP_SERVER);
        getContext().startService(intent);
        call.resolve();
    }

    @PluginMethod
    public void getStreamStatus(PluginCall call) {
        call.resolve(buildStreamStatus());
    }

    @PluginMethod
    public void updateHintsView(PluginCall call) {
        if (!ShipingStreamService.isServerRunning()) {
            call.resolve();
            return;
        }
        String html = call.getString("html", "");
        boolean dark = Boolean.TRUE.equals(call.getBoolean("dark", false));
        Double scrollObj = call.getDouble("scrollRatio", 0.0);
        float scrollRatio = scrollObj != null ? scrollObj.floatValue() : 0f;

        String bg = dark ? "#1e222a" : "#ffffff";
        String fg = dark ? "#eceff4" : "#1b1e24";
        String muted = dark ? "#9aa3b2" : "#6b7280";
        String border = dark ? "#333946" : "#e2e5ea";
        String codeBg = dark ? "#111318" : "#f5f6f8";

        String doc = "<!doctype html><html><head><meta charset='utf-8'>"
            + "<style>"
            + "html,body{margin:0;padding:0;background:" + bg + ";color:" + fg + ";font-family:sans-serif;font-size:15px;line-height:1.55;}"
            + ".wrap{padding:14px;}"
            + ".hint-card{border:1px solid " + border + ";border-radius:10px;padding:10px 12px;margin-bottom:10px;background:" + bg + ";}"
            + ".hint-q{font-size:12px;color:" + muted + ";margin-bottom:6px;}"
            + "pre,code{background:" + codeBg + ";border-radius:6px;padding:2px 5px;font-family:monospace;font-size:13px;white-space:pre-wrap;word-break:break-word;}"
            + "pre{padding:10px;overflow-x:hidden;}"
            + ".empty{padding:95px 18px;text-align:center;color:" + muted + ";font-size:16px;}"
            + "p{margin:6px 0;}ul,ol{margin:6px 0;padding-left:20px;}"
            + "</style></head><body><div class='wrap'>" + html + "</div></body></html>";

        mainHandler.post(() -> {
            ensureOffscreenHintsView();
            if (offscreenHintsView == null) return;
            pendingDocumentHtml = doc;
            pendingScrollRatio = Math.max(0f, Math.min(1f, scrollRatio));
            if (offscreenReady) {
                offscreenHintsView.loadDataWithBaseURL(null, doc, "text/html", "utf-8", null);
            }
        });
        call.resolve();
    }

    private void ensureOffscreenHintsView() {
        Activity activity = getActivity();
        if (activity == null || offscreenHintsView != null) return;

        float density = activity.getResources().getDisplayMetrics().density;
        int wPx = Math.round(400 * density);
        int hPx = Math.round(420 * density);

        WebView wv = new WebView(activity);
        WebSettings ws = wv.getSettings();
        ws.setJavaScriptEnabled(false);
        ws.setLoadsImagesAutomatically(false);
        wv.setBackgroundColor(Color.WHITE);
        wv.setFocusable(false);
        wv.setClickable(false);
        wv.setTranslationX(-10000f);

        wv.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                int contentH = Math.round(view.getContentHeight() * view.getScale());
                int maxScroll = Math.max(0, contentH - view.getHeight());
                view.scrollTo(0, Math.round(maxScroll * pendingScrollRatio));
                mainHandler.postDelayed(() -> captureWebViewFrame(view), 70);
            }
        });

        ViewGroup root = activity.findViewById(android.R.id.content);
        if (root != null) {
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(wPx, hPx);
            root.addView(wv, lp);
        }
        offscreenHintsView = wv;
        offscreenReady = true;
        if (pendingDocumentHtml != null) {
            wv.loadDataWithBaseURL(null, pendingDocumentHtml, "text/html", "utf-8", null);
        }
    }

    private void captureWebViewFrame(WebView view) {
        if (view.getWidth() <= 0 || view.getHeight() <= 0) return;
        try {
            Bitmap bmp = Bitmap.createBitmap(view.getWidth(), view.getHeight(), Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bmp);
            view.draw(canvas);
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.JPEG, 82, baos);
            bmp.recycle();
            ShipingStreamService.updateFrame(baos.toByteArray());
        } catch (Exception ignored) {}
    }

    @PluginMethod
    public void readClipboard(PluginCall call) {
        mainHandler.post(() -> {
            try {
                ClipboardManager cm = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                String text = "";
                if (cm != null && cm.hasPrimaryClip() && cm.getPrimaryClip() != null && cm.getPrimaryClip().getItemCount() > 0) {
                    CharSequence cs = cm.getPrimaryClip().getItemAt(0).coerceToText(getContext());
                    if (cs != null) text = cs.toString();
                }
                JSObject res = new JSObject();
                res.put("text", text);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Clipboard read failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void writeClipboard(PluginCall call) {
        String text = call.getString("text", "");
        mainHandler.post(() -> {
            try {
                ClipboardManager cm = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null) {
                    cm.setPrimaryClip(ClipData.newPlainText("Shiping", text));
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("Clipboard write failed: " + e.getMessage());
            }
        });
    }

    private JSObject buildStreamStatus() {
        List<String> allIps = new ArrayList<>();
        String tailscaleIp = "";
        try {
            for (NetworkInterface nif : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!nif.isUp() || nif.isLoopback()) continue;
                for (InetAddress addr : Collections.list(nif.getInetAddresses())) {
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress()) {
                        String ip = addr.getHostAddress();
                        if (ip != null && !ip.startsWith("169.254.")) {
                            allIps.add(ip);
                            if (tailscaleIp.isEmpty() && isTailscaleIp(ip)) {
                                tailscaleIp = ip;
                            }
                        }
                    }
                }
            }
        } catch (Exception ignored) {}

        JSObject res = new JSObject();
        res.put("running", ShipingStreamService.isServerRunning());
        res.put("viewers", ShipingStreamService.getViewerCount());
        res.put("port", streamPort);
        res.put("tailscaleIp", tailscaleIp);
        res.put("ips", new JSArray(allIps));
        return res;
    }

    private static boolean isTailscaleIp(String ip) {
        String[] parts = ip.split("\\.");
        if (parts.length != 4) return false;
        try {
            int a = Integer.parseInt(parts[0]);
            int b = Integer.parseInt(parts[1]);
            return a == 100 && b >= 64 && b <= 127;
        } catch (Exception e) {
            return false;
        }
    }
}
