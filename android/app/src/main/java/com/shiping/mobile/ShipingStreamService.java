package com.shiping.mobile;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.IBinder;
import android.util.Base64;
import androidx.core.app.NotificationCompat;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;

public class ShipingStreamService extends Service {
    public static final String ACTION_START_SERVER = "com.shiping.mobile.START_SERVER";
    public static final String ACTION_STOP_SERVER = "com.shiping.mobile.STOP_SERVER";
    public static final String ACTION_START_AUDIO = "com.shiping.mobile.START_AUDIO";
    public static final String ACTION_STOP_AUDIO = "com.shiping.mobile.STOP_AUDIO";

    public static final String EXTRA_PORT = "port";
    public static final String EXTRA_AUDIO_MODE = "audioMode";
    public static final String EXTRA_PROJ_CODE = "projCode";
    public static final String EXTRA_PROJ_DATA = "projData";

    private static final String CHANNEL_ID = "shiping_live_channel";
    private static final int NOTIF_ID = 8585;
    private static final int SAMPLE_RATE = 16000;

    public interface AudioChunkListener {
        void onAudioChunk(String base64Pcm);
        void onAudioError(String message);
    }

    private static volatile byte[] latestJpeg = null;
    private static volatile long frameSeq = 0;
    private static volatile boolean serverRunning = false;
    private static volatile boolean audioRunning = false;
    private static final AtomicInteger viewerCount = new AtomicInteger(0);
    private static volatile AudioChunkListener audioListener = null;

    private ServerSocket serverSocket = null;
    private Thread serverThread = null;
    private Thread audioThread = null;
    private AudioRecord audioRecord = null;
    private MediaProjection mediaProjection = null;

    public static void setAudioListener(AudioChunkListener listener) {
        audioListener = listener;
    }

    public static void updateFrame(byte[] jpegBytes) {
        if (jpegBytes == null || jpegBytes.length == 0) return;
        latestJpeg = jpegBytes;
        frameSeq++;
    }

    public static boolean isServerRunning() {
        return serverRunning;
    }

    public static boolean isAudioRunning() {
        return audioRunning;
    }

    public static int getViewerCount() {
        return viewerCount.get();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
        if (latestJpeg == null) {
            latestJpeg = makePlaceholderJpeg("Waiting for Hints...");
            frameSeq = 1;
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || intent.getAction() == null) {
            return START_NOT_STICKY;
        }
        String action = intent.getAction();
        if (ACTION_START_SERVER.equals(action)) {
            int port = intent.getIntExtra(EXTRA_PORT, 8585);
            promoteForeground(false, false);
            startMjpegServer(port);
        } else if (ACTION_STOP_SERVER.equals(action)) {
            stopMjpegServer();
            if (!audioRunning) stopSelf();
        } else if (ACTION_START_AUDIO.equals(action)) {
            String mode = intent.getStringExtra(EXTRA_AUDIO_MODE);
            boolean useInternal = "internal".equals(mode);
            int projCode = intent.getIntExtra(EXTRA_PROJ_CODE, Activity.RESULT_CANCELED);
            Intent projData = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                projData = intent.getParcelableExtra(EXTRA_PROJ_DATA, Intent.class);
            } else {
                @SuppressWarnings("deprecation")
                Intent legacy = intent.getParcelableExtra(EXTRA_PROJ_DATA);
                projData = legacy;
            }
            promoteForeground(!useInternal, useInternal);
            startNativeAudio(useInternal, projCode, projData);
        } else if (ACTION_STOP_AUDIO.equals(action)) {
            stopNativeAudio();
            if (!serverRunning) stopSelf();
        }
        return START_NOT_STICKY;
    }

    private void promoteForeground(boolean mic, boolean proj) {
        Notification notif = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Shiping Mobile Active")
            .setContentText(serverRunning ? "Hints stream (:8585) & voice ready" : "Live listening active")
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setOngoing(true)
            .build();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            int type = 0;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                type = ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC;
                if (mic) type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
                if (proj) type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION;
            } else {
                if (proj) type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION;
                if (mic && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
                }
            }
            startForeground(NOTIF_ID, notif, type);
        } else {
            startForeground(NOTIF_ID, notif);
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "Shiping Live Service",
                NotificationManager.IMPORTANCE_LOW
            );
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    private synchronized void startMjpegServer(int port) {
        if (serverRunning && serverThread != null && serverThread.isAlive()) return;
        serverRunning = true;
        serverThread = new Thread(() -> {
            try {
                serverSocket = new ServerSocket();
                serverSocket.setReuseAddress(true);
                serverSocket.bind(new InetSocketAddress("0.0.0.0", port));
                while (serverRunning && !serverSocket.isClosed()) {
                    try {
                        Socket client = serverSocket.accept();
                        new Thread(() -> handleClient(client), "ShipingMjpegClient").start();
                    } catch (Exception ignored) {
                        if (!serverRunning) break;
                    }
                }
            } catch (Exception ignored) {
                serverRunning = false;
            }
        }, "ShipingMjpegServer");
        serverThread.start();
    }

    private synchronized void stopMjpegServer() {
        serverRunning = false;
        if (serverSocket != null) {
            try {
                serverSocket.close();
            } catch (Exception ignored) {}
            serverSocket = null;
        }
    }

    private void handleClient(Socket client) {
        try {
            client.setTcpNoDelay(true);
            client.setSoTimeout(3000);
            BufferedReader reader = new BufferedReader(
                new InputStreamReader(client.getInputStream(), StandardCharsets.UTF_8)
            );
            String reqLine = reader.readLine();
            if (reqLine == null) {
                client.close();
                return;
            }
            // Drain HTTP headers
            String line;
            while ((line = reader.readLine()) != null && !line.isEmpty()) {
                // read until blank line
            }
            OutputStream out = client.getOutputStream();
            if (reqLine.startsWith("GET /ping") || reqLine.startsWith("GET /healthz")) {
                byte[] body = ("{\"status\":\"alive\",\"viewers\":" + viewerCount.get() + "}")
                    .getBytes(StandardCharsets.UTF_8);
                String hdr = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: "
                    + body.length + "\r\nConnection: close\r\n\r\n";
                out.write(hdr.getBytes(StandardCharsets.US_ASCII));
                out.write(body);
                out.flush();
                client.close();
                return;
            }
            if (!reqLine.startsWith("GET /feed")) {
                byte[] body = "Shiping Mobile Hints Stream: connect rec.pyw to /feed".getBytes(StandardCharsets.UTF_8);
                String hdr = "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: "
                    + body.length + "\r\nConnection: close\r\n\r\n";
                out.write(hdr.getBytes(StandardCharsets.US_ASCII));
                out.write(body);
                out.flush();
                client.close();
                return;
            }

            viewerCount.incrementAndGet();
            try {
                String hdr = "HTTP/1.1 200 OK\r\n"
                    + "Content-Type: multipart/x-mixed-replace; boundary=frame\r\n"
                    + "Cache-Control: no-cache, no-store, must-revalidate\r\n"
                    + "Pragma: no-cache\r\n"
                    + "Expires: 0\r\n"
                    + "Connection: close\r\n\r\n";
                out.write(hdr.getBytes(StandardCharsets.US_ASCII));
                out.flush();

                long lastSeq = -1;
                long lastSentAt = 0;
                while (serverRunning && !client.isClosed()) {
                    long seq = frameSeq;
                    long now = System.currentTimeMillis();
                    byte[] jpg = latestJpeg;
                    // Send new frame immediately, or keepalive every 900ms so rec.pyw watchdog stays happy
                    if (jpg != null && (seq != lastSeq || now - lastSentAt >= 900)) {
                        String partHdr = "--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
                            + jpg.length + "\r\n\r\n";
                        out.write(partHdr.getBytes(StandardCharsets.US_ASCII));
                        out.write(jpg);
                        out.write("\r\n".getBytes(StandardCharsets.US_ASCII));
                        out.flush();
                        lastSeq = seq;
                        lastSentAt = now;
                    }
                    Thread.sleep(60);
                }
            } finally {
                viewerCount.decrementAndGet();
            }
        } catch (Exception ignored) {
            // Client disconnected or timed out
        } finally {
            try {
                client.close();
            } catch (Exception ignored) {}
        }
    }

    private synchronized void startNativeAudio(boolean useInternal, int projCode, Intent projData) {
        stopNativeAudio();
        audioRunning = true;
        audioThread = new Thread(() -> {
            try {
                int minBuf = AudioRecord.getMinBufferSize(
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT
                );
                int bufSize = Math.max(minBuf * 2, 4096);

                if (useInternal && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && projData != null) {
                    MediaProjectionManager mpm = (MediaProjectionManager) getSystemService(MEDIA_PROJECTION_SERVICE);
                    if (mpm != null) {
                        mediaProjection = mpm.getMediaProjection(projCode, projData);
                    }
                    if (mediaProjection != null) {
                        AudioPlaybackCaptureConfiguration config =
                            new AudioPlaybackCaptureConfiguration.Builder(mediaProjection)
                                .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                                .addMatchingUsage(AudioAttributes.USAGE_GAME)
                                .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                                .build();
                        AudioFormat format = new AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(SAMPLE_RATE)
                            .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                            .build();
                        audioRecord = new AudioRecord.Builder()
                            .setAudioFormat(format)
                            .setBufferSizeInBytes(bufSize)
                            .setAudioPlaybackCaptureConfig(config)
                            .build();
                    }
                }

                if (audioRecord == null) {
                    // Use UNPROCESSED / MIC so phone speaker playback (e.g. YouTube) is NOT canceled out
                    int source = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N
                        ? MediaRecorder.AudioSource.UNPROCESSED
                        : MediaRecorder.AudioSource.MIC;
                    try {
                        audioRecord = new AudioRecord(
                            source,
                            SAMPLE_RATE,
                            AudioFormat.CHANNEL_IN_MONO,
                            AudioFormat.ENCODING_PCM_16BIT,
                            bufSize
                        );
                        if (audioRecord.getState() != AudioRecord.STATE_INITIALIZED) {
                            audioRecord.release();
                            audioRecord = null;
                        }
                    } catch (Exception ignored) {
                        audioRecord = null;
                    }
                    if (audioRecord == null) {
                        audioRecord = new AudioRecord(
                            MediaRecorder.AudioSource.MIC,
                            SAMPLE_RATE,
                            AudioFormat.CHANNEL_IN_MONO,
                            AudioFormat.ENCODING_PCM_16BIT,
                            bufSize
                        );
                    }
                }

                if (audioRecord.getState() != AudioRecord.STATE_INITIALIZED) {
                    throw new IllegalStateException("Microphone initialization failed");
                }

                audioRecord.startRecording();
                byte[] chunk = new byte[4096]; // 128ms @ 16kHz 16-bit mono
                while (audioRunning && audioRecord != null) {
                    int read = audioRecord.read(chunk, 0, chunk.length);
                    if (read > 0 && audioListener != null) {
                        String b64 = Base64.encodeToString(chunk, 0, read, Base64.NO_WRAP);
                        audioListener.onAudioChunk(b64);
                    } else if (read < 0) {
                        break;
                    }
                }
            } catch (SecurityException se) {
                if (audioListener != null) {
                    audioListener.onAudioError("Microphone permission denied: " + se.getMessage());
                }
            } catch (Exception e) {
                if (audioRunning && audioListener != null) {
                    audioListener.onAudioError("Audio capture failed: " + e.getMessage());
                }
            } finally {
                releaseAudioHardware();
                audioRunning = false;
            }
        }, "ShipingAudioCapture");
        audioThread.start();
    }

    private synchronized void stopNativeAudio() {
        audioRunning = false;
        releaseAudioHardware();
    }

    private void releaseAudioHardware() {
        if (audioRecord != null) {
            try {
                if (audioRecord.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) {
                    audioRecord.stop();
                }
            } catch (Exception ignored) {}
            try {
                audioRecord.release();
            } catch (Exception ignored) {}
            audioRecord = null;
        }
        if (mediaProjection != null) {
            try {
                mediaProjection.stop();
            } catch (Exception ignored) {}
            mediaProjection = null;
        }
    }

    private static byte[] makePlaceholderJpeg(String text) {
        Bitmap bmp = Bitmap.createBitmap(480, 320, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(bmp);
        c.drawColor(Color.WHITE);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setColor(Color.DKGRAY);
        p.setTextSize(22f);
        p.setTextAlign(Paint.Align.CENTER);
        c.drawText(text, 240f, 165f, p);
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        bmp.compress(Bitmap.CompressFormat.JPEG, 80, baos);
        bmp.recycle();
        return baos.toByteArray();
    }

    @Override
    public void onDestroy() {
        stopNativeAudio();
        stopMjpegServer();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
