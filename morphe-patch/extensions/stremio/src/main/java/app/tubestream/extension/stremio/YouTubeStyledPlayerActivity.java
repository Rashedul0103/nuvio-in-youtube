package app.tubestream.extension.stremio;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.PlayerView;
import androidx.media3.ui.SubtitleView;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * RECOMMENDED Default Player: Media3 ExoPlayer (~4.9 MB bundled AARs).
 * Supports HLS, MKV, multi-audio, .srt/.vtt subtitles, text size & sync delay controls,
 * screen lock, vertical brightness/volume swipes, next-episode countdown banner,
 * Stremio proxyHeaders forwarding (never logged), and external player (VLC / MX / mpv) fallback.
 */
public final class YouTubeStyledPlayerActivity extends Activity {
    private static final float[] SPEEDS = {0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 2.0f};
    private static final String[] SUB_SIZES = {"Small", "Normal", "Large"};
    private static final float[] SUB_SIZE_SP = {14f, 18f, 24f};

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private StremioClient client;

    private ExoPlayer player;
    private PlayerView playerView;
    private AudioManager audioManager;
    private DefaultHttpDataSource.Factory httpFactory;
    private LibraryStore libraryStore;
    private AddonStore addonStore;

    private String streamUrl;
    private String proxyHeadersJson;
    private String metaId;
    private String mediaType;
    private String videoId;
    private String title;
    private String poster;
    private String episodeLabel;
    private String nextVideoId;

    private boolean captionsActive = false;
    private boolean fullscreenLocked = true;
    private boolean screenLocked = false;
    private boolean nextBannerDismissed = false;
    private int nextCountdownSec = 8;
    private int subtitleSizeIdx = 1;
    private int subtitleDelayMs = 0;

    private float gestureStartY = 0f;
    private float gestureStartBrightness = 0.5f;
    private int gestureStartVolume = 0;
    private boolean gestureVerticalActive = false;
    private boolean gestureRightSide = false;

    private LinearLayout topBar;
    private Button unlockBtn;
    private TextView gestureHud;
    private LinearLayout nextBanner;
    private TextView nextBannerText;

    private final Runnable hideHudRunnable = () -> {
        if (gestureHud != null) gestureHud.setVisibility(View.GONE);
    };

    private final Runnable hideUnlockRunnable = () -> {
        if (unlockBtn != null && screenLocked) unlockBtn.setVisibility(View.GONE);
    };

    private final Runnable progressSaver = new Runnable() {
        @Override
        public void run() {
            saveCurrentPosition();
            main.postDelayed(this, 5000L);
        }
    };

    private final Runnable nextCountdownTick = new Runnable() {
        @Override
        public void run() {
            if (nextVideoId == null || nextVideoId.isEmpty() || nextBannerDismissed || !libraryStore.getAutoplayNext()) {
                hideNextBanner();
                return;
            }
            if (player != null && player.isPlaying()) {
                long dur = player.getDuration();
                long pos = player.getCurrentPosition();
                long remaining = dur - pos;
                if (dur > 30_000L && remaining > 0L && remaining <= 20_000L) {
                    if (nextBanner != null && nextBanner.getVisibility() != View.VISIBLE) {
                        nextCountdownSec = 8;
                        nextBanner.setVisibility(View.VISIBLE);
                    }
                    if (nextBannerText != null) {
                        nextBannerText.setText("Up next in " + nextCountdownSec + "s");
                    }
                    if (nextCountdownSec <= 0) {
                        hideNextBanner();
                        launchNextEpisode();
                        return;
                    }
                    nextCountdownSec--;
                } else if (nextBanner != null && nextBanner.getVisibility() == View.VISIBLE) {
                    hideNextBanner();
                }
            }
            main.postDelayed(this, 1000L);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);

        libraryStore = new LibraryStore(this);
        addonStore = AddonStore.getInstance(this);
        client = new StremioClient(this);
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);

        streamUrl = getIntent().getStringExtra("stream_url");
        proxyHeadersJson = getIntent().getStringExtra("proxy_headers");
        metaId = getIntent().getStringExtra("meta_id");
        mediaType = getIntent().getStringExtra("media_type");
        videoId = getIntent().getStringExtra("video_id");
        title = getIntent().getStringExtra("title");
        poster = getIntent().getStringExtra("poster");
        episodeLabel = getIntent().getStringExtra("episode_label");
        nextVideoId = getIntent().getStringExtra("next_video_id");

        if (streamUrl == null || (!streamUrl.startsWith("https://") && !streamUrl.startsWith("http://"))) {
            Toast.makeText(this, "Only direct HTTP/HTTPS streams are supported.", Toast.LENGTH_LONG).show();
            finish();
            return;
        }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        playerView = new PlayerView(this);
        playerView.setShowSubtitleButton(true);
        applySubtitleSize();
        root.addView(playerView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ));

        topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(dp(10), dp(10), dp(10), dp(10));
        rebuildOverlayBar();
        root.addView(topBar, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP
        ));

        // Transient HUD for brightness / volume vertical swipes
        gestureHud = new TextView(this);
        gestureHud.setTextColor(Color.WHITE);
        gestureHud.setTextSize(14f);
        gestureHud.setPadding(dp(16), dp(8), dp(16), dp(8));
        gestureHud.setBackground(pillBg(Color.argb(190, 12, 12, 16), 12));
        gestureHud.setVisibility(View.GONE);
        root.addView(gestureHud, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER
        ));

        // Screen-lock floating unlock button
        unlockBtn = new Button(this);
        unlockBtn.setText("🔒 Unlock");
        unlockBtn.setAllCaps(false);
        unlockBtn.setTextSize(12f);
        unlockBtn.setTextColor(Color.WHITE);
        unlockBtn.setPadding(dp(14), 0, dp(14), 0);
        unlockBtn.setBackground(pillBg(Color.argb(210, 20, 20, 26), 16));
        unlockBtn.setVisibility(View.GONE);
        unlockBtn.setOnClickListener(v -> setScreenLocked(false));
        FrameLayout.LayoutParams ulp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, dp(36), Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL
        );
        ulp.setMargins(0, 0, 0, dp(24));
        root.addView(unlockBtn, ulp);

        // Next-episode countdown banner
        nextBanner = new LinearLayout(this);
        nextBanner.setOrientation(LinearLayout.HORIZONTAL);
        nextBanner.setGravity(Gravity.CENTER_VERTICAL);
        nextBanner.setPadding(dp(14), dp(8), dp(10), dp(8));
        nextBanner.setBackground(pillBg(Color.argb(225, 16, 16, 20), 12));
        nextBanner.setVisibility(View.GONE);

        nextBannerText = new TextView(this);
        nextBannerText.setTextColor(Color.WHITE);
        nextBannerText.setTextSize(12f);
        nextBanner.addView(nextBannerText);

        Button cancelNext = new Button(this);
        cancelNext.setText("Cancel");
        cancelNext.setAllCaps(false);
        cancelNext.setTextSize(11f);
        cancelNext.setTextColor(Color.LTGRAY);
        cancelNext.setBackgroundColor(Color.TRANSPARENT);
        cancelNext.setOnClickListener(v -> {
            nextBannerDismissed = true;
            hideNextBanner();
        });
        nextBanner.addView(cancelNext);

        Button playNow = new Button(this);
        playNow.setText("Play now");
        playNow.setAllCaps(false);
        playNow.setTextSize(11f);
        playNow.setTextColor(Color.WHITE);
        playNow.setBackground(pillBg(Color.rgb(225, 29, 72), 10));
        playNow.setPadding(dp(10), 0, dp(10), 0);
        playNow.setOnClickListener(v -> {
            hideNextBanner();
            launchNextEpisode();
        });
        nextBanner.addView(playNow, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(30)));

        FrameLayout.LayoutParams nlp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.END
        );
        nlp.setMargins(0, 0, dp(16), dp(22));
        root.addView(nextBanner, nlp);

        setContentView(root);

        httpFactory = new DefaultHttpDataSource.Factory()
            .setUserAgent("TubeStream-Player/1.0")
            .setAllowCrossProtocolRedirects(true);
        applyProxyHeaders(proxyHeadersJson);

        player = new ExoPlayer.Builder(this)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(httpFactory))
            .build();
        playerView.setPlayer(player);

        long resumeMs = (libraryStore.getRememberProgress() && videoId != null)
            ? libraryStore.getPositionMs(videoId) : 0L;
        loadMediaItem(streamUrl, null, resumeMs);

        player.addListener(new Player.Listener() {
            @Override
            public void onPlayerError(PlaybackException error) {
                if (libraryStore.getAutoExternalOnError()) {
                    Toast.makeText(YouTubeStyledPlayerActivity.this, "Playback failed — opening in external player...", Toast.LENGTH_SHORT).show();
                    openInExternalPlayer();
                    return;
                }
                new AlertDialog.Builder(YouTubeStyledPlayerActivity.this)
                    .setTitle("Stream playback failed")
                    .setMessage("Error: " + error.getErrorCodeName() + ". You can retry or open this stream in VLC, MX Player, or mpv.")
                    .setPositiveButton("Open in external player", (d, w) -> openInExternalPlayer())
                    .setNeutralButton("Retry", (d, w) -> {
                        if (player != null) { player.prepare(); player.play(); }
                    })
                    .setNegativeButton("Close", (d, w) -> finish())
                    .show();
            }

            @Override
            public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_ENDED && videoId != null) {
                    hideNextBanner();
                    libraryStore.setWatched(videoId, true);
                    if (libraryStore.getRememberProgress()) {
                        libraryStore.saveProgress(buildProgressItem(0L, player.getDuration()));
                    }
                    if (libraryStore.getAutoplayNext() && nextVideoId != null && !nextVideoId.isEmpty() && !nextBannerDismissed) {
                        launchNextEpisode();
                    }
                }
            }
        });

        GestureDetector detector = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onSingleTapConfirmed(MotionEvent e) {
                if (screenLocked && unlockBtn != null) {
                    unlockBtn.setVisibility(View.VISIBLE);
                    main.removeCallbacks(hideUnlockRunnable);
                    main.postDelayed(hideUnlockRunnable, 2600L);
                    return true;
                }
                return false;
            }

            @Override
            public boolean onDoubleTap(MotionEvent e) {
                if (screenLocked || player == null) return true;
                boolean forward = e.getX() > (playerView.getWidth() / 2f);
                long stepMs = libraryStore.getDoubleTapSeekSec() * 1000L;
                player.seekTo(Math.max(0L, player.getCurrentPosition() + (forward ? stepMs : -stepMs)));
                showHud((forward ? "+" : "-") + libraryStore.getDoubleTapSeekSec() + "s");
                return true;
            }
        });

        playerView.setOnTouchListener((v, ev) -> {
            detector.onTouchEvent(ev);
            if (screenLocked) return true;
            if (ev.getActionMasked() == MotionEvent.ACTION_DOWN) {
                gestureStartY = ev.getY();
                gestureVerticalActive = false;
                gestureRightSide = ev.getX() > (v.getWidth() / 2f);
                float b = getWindow().getAttributes().screenBrightness;
                gestureStartBrightness = b < 0f ? 0.5f : b;
                gestureStartVolume = audioManager != null ? audioManager.getStreamVolume(AudioManager.STREAM_MUSIC) : 0;
            } else if (ev.getActionMasked() == MotionEvent.ACTION_MOVE) {
                float dy = gestureStartY - ev.getY();
                if (!gestureVerticalActive && Math.abs(dy) > dp(22)) {
                    gestureVerticalActive = true;
                }
                if (gestureVerticalActive && v.getHeight() > 0) {
                    float delta = dy / (v.getHeight() * 0.7f);
                    if (gestureRightSide && audioManager != null) {
                        int maxVol = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
                        int target = Math.max(0, Math.min(maxVol, gestureStartVolume + Math.round(delta * maxVol)));
                        audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0);
                        showHud("Volume " + Math.round((target * 100f) / maxVol) + "%");
                    } else {
                        float nextB = Math.max(0.05f, Math.min(1.0f, gestureStartBrightness + delta));
                        WindowManager.LayoutParams lp = getWindow().getAttributes();
                        lp.screenBrightness = nextB;
                        getWindow().setAttributes(lp);
                        showHud("Brightness " + Math.round(nextB * 100f) + "%");
                    }
                    return true;
                }
            }
            return false;
        });

        main.postDelayed(progressSaver, 5000L);
        main.postDelayed(nextCountdownTick, 1000L);
    }

    private void setScreenLocked(boolean locked) {
        screenLocked = locked;
        if (topBar != null) topBar.setVisibility(locked ? View.GONE : View.VISIBLE);
        if (playerView != null) {
            playerView.setUseController(!locked);
            if (locked) playerView.hideController();
        }
        if (unlockBtn != null) {
            unlockBtn.setVisibility(locked ? View.VISIBLE : View.GONE);
            main.removeCallbacks(hideUnlockRunnable);
            if (locked) main.postDelayed(hideUnlockRunnable, 2200L);
        }
        Toast.makeText(this, locked ? "Controls locked" : "Controls unlocked", Toast.LENGTH_SHORT).show();
    }

    private void applySubtitleSize() {
        if (playerView == null) return;
        SubtitleView sv = playerView.getSubtitleView();
        if (sv != null) {
            sv.setFixedTextSize(TypedValue.COMPLEX_UNIT_SP, SUB_SIZE_SP[subtitleSizeIdx]);
        }
    }

    private void hideNextBanner() {
        if (nextBanner != null) nextBanner.setVisibility(View.GONE);
    }

    private void showHud(String text) {
        if (gestureHud == null) return;
        gestureHud.setText(text);
        gestureHud.setVisibility(View.VISIBLE);
        main.removeCallbacks(hideHudRunnable);
        main.postDelayed(hideHudRunnable, 900L);
    }

    // Safely forward Stremio behaviorHints.proxyHeaders.request (never logged!)
    private void applyProxyHeaders(String headersJson) {
        if (httpFactory == null) return;
        Map<String, String> headers = new HashMap<>();
        if (headersJson != null && !headersJson.isEmpty()) {
            try {
                JSONObject obj = new JSONObject(headersJson);
                Iterator<String> keys = obj.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    String val = obj.optString(k, "");
                    if (k != null && !k.trim().isEmpty() && !val.trim().isEmpty()) {
                        headers.put(k.trim(), val.trim());
                    }
                }
            } catch (Throwable ignored) {}
        }
        httpFactory.setDefaultRequestProperties(headers);
    }

    private void rebuildOverlayBar() {
        if (topBar == null) return;
        topBar.removeAllViews();

        topBar.addView(HostUiBridge.createOverlayButton(
            this, HostUiBridge.ICON_BACK, "←", "Back", false, v -> finish()
        ));

        View spacer = new View(this);
        topBar.addView(spacer, new LinearLayout.LayoutParams(0, 1, 1f));

        Button lockBtn = new Button(this);
        lockBtn.setText("Lock");
        lockBtn.setAllCaps(false);
        lockBtn.setTextSize(11f);
        lockBtn.setTextColor(Color.WHITE);
        lockBtn.setBackground(pillBg(Color.argb(140, 20, 20, 26), 10));
        lockBtn.setPadding(dp(10), 0, dp(10), 0);
        lockBtn.setOnClickListener(v -> setScreenLocked(true));
        LinearLayout.LayoutParams lLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32));
        lLp.setMargins(0, 0, dp(4), 0);
        topBar.addView(lockBtn, lLp);

        topBar.addView(HostUiBridge.createOverlayButton(
            this, HostUiBridge.ICON_CAPTION, "CC", "Captions", captionsActive, v -> openSubtitleMenu()
        ));
        topBar.addView(HostUiBridge.createOverlayButton(
            this, HostUiBridge.ICON_SETTINGS, "⚙", "Settings", false, v -> openSettingsMenu()
        ));
        if (nextVideoId != null && !nextVideoId.isEmpty()) {
            topBar.addView(HostUiBridge.createOverlayButton(
                this, HostUiBridge.ICON_NEXT, "Next", "Next Episode", false, v -> launchNextEpisode()
            ));
        }
        topBar.addView(HostUiBridge.createOverlayButton(
            this,
            fullscreenLocked ? HostUiBridge.ICON_FULLSCREEN_EXIT : HostUiBridge.ICON_FULLSCREEN_ENTER,
            "FS", "Rotate", false,
            v -> {
                fullscreenLocked = !fullscreenLocked;
                setRequestedOrientation(fullscreenLocked
                    ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                rebuildOverlayBar();
            }
        ));
    }

    private void loadMediaItem(String url, String subUrl, long startMs) {
        if (player == null) return;
        MediaItem.Builder builder = new MediaItem.Builder().setUri(Uri.parse(url));
        if (subUrl != null && !subUrl.isEmpty() && (subUrl.startsWith("https://") || subUrl.startsWith("http://"))) {
            String mime = subUrl.toLowerCase().contains(".vtt") ? MimeTypes.TEXT_VTT : MimeTypes.APPLICATION_SUBRIP;
            builder.setSubtitleConfigurations(Collections.singletonList(
                new MediaItem.SubtitleConfiguration.Builder(Uri.parse(subUrl))
                    .setMimeType(mime).setSelectionFlags(C.SELECTION_FLAG_DEFAULT).build()
            ));
        }
        player.setMediaItem(builder.build());
        if (startMs > 5000L) player.seekTo(startMs);
        player.prepare();
        player.play();
    }

    private void openInExternalPlayer() {
        if (streamUrl == null || (!streamUrl.startsWith("https://") && !streamUrl.startsWith("http://"))) return;
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(Uri.parse(streamUrl), "video/*");
            if (title != null) intent.putExtra("title", title);
            if (proxyHeadersJson != null && !proxyHeadersJson.isEmpty()) {
                JSONObject obj = new JSONObject(proxyHeadersJson);
                List<String> flat = new ArrayList<>();
                Iterator<String> keys = obj.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    String val = obj.optString(k, "");
                    if (!k.isEmpty() && !val.isEmpty()) {
                        flat.add(k);
                        flat.add(val);
                    }
                }
                if (!flat.isEmpty()) intent.putExtra("headers", flat.toArray(new String[0]));
            }
            startActivity(Intent.createChooser(intent, "Open stream in player"));
        } catch (Throwable t) {
            Toast.makeText(this, "No external video player installed.", Toast.LENGTH_SHORT).show();
        }
    }

    private void openSettingsMenu() {
        new AlertDialog.Builder(this)
            .setTitle("Player settings")
            .setItems(new CharSequence[]{"Playback speed", "Audio tracks", "Open in external player"}, (d, which) -> {
                if (which == 0) openSpeedMenu();
                else if (which == 1) openAudioMenu();
                else openInExternalPlayer();
            })
            .show();
    }

    private void openSpeedMenu() {
        CharSequence[] labels = new CharSequence[SPEEDS.length];
        for (int i = 0; i < SPEEDS.length; i++) labels[i] = SPEEDS[i] + "×";
        new AlertDialog.Builder(this)
            .setTitle("Playback speed")
            .setItems(labels, (d, idx) -> {
                if (player != null) player.setPlaybackParameters(new PlaybackParameters(SPEEDS[idx]));
            })
            .show();
    }

    private void openAudioMenu() {
        if (player == null) return;
        List<Tracks.Group> groups = new ArrayList<>();
        List<Integer> indices = new ArrayList<>();
        List<CharSequence> labels = new ArrayList<>();
        for (Tracks.Group g : player.getCurrentTracks().getGroups()) {
            if (g.getType() != C.TRACK_TYPE_AUDIO) continue;
            for (int i = 0; i < g.length; i++) {
                Format f = g.getTrackFormat(i);
                groups.add(g);
                indices.add(i);
                labels.add((f.language != null ? f.language.toUpperCase() : "Track " + (i + 1))
                    + (f.label != null ? " · " + f.label : ""));
            }
        }
        if (labels.isEmpty()) {
            Toast.makeText(this, "Single audio track available.", Toast.LENGTH_SHORT).show();
            return;
        }
        new AlertDialog.Builder(this)
            .setTitle("Audio tracks")
            .setItems(labels.toArray(new CharSequence[0]), (d, idx) -> {
                player.setTrackSelectionParameters(
                    player.getTrackSelectionParameters().buildUpon()
                        .setOverrideForType(new TrackSelectionOverride(groups.get(idx).getMediaTrackGroup(), indices.get(idx)))
                        .build()
                );
            })
            .show();
    }

    private void openSubtitleMenu() {
        Toast.makeText(this, "Loading subtitle addons...", Toast.LENGTH_SHORT).show();
        executor.execute(() -> {
            List<StremioClient.SubtitleCandidate> found = new ArrayList<>();
            for (String url : addonStore.getManifestUrls()) {
                if (!addonStore.isEnabled(url)) continue;
                StremioClient.Result<JSONObject> mRes = client.fetchManifest(url);
                String subType = mediaType != null ? mediaType : "movie";
                if (mRes.data == null || !StremioClient.supportsResource(mRes.data, "subtitles", subType, videoId)) continue;
                String addonName = mRes.data.optString("name", "Subtitle addon");
                StremioClient.Result<List<StremioClient.SubtitleCandidate>> sRes =
                    client.fetchSubtitles(url, addonName, mediaType != null ? mediaType : "movie", videoId);
                if (sRes.data != null) found.addAll(sRes.data);
            }
            main.post(() -> {
                List<CharSequence> labels = new ArrayList<>();
                labels.add("Off");
                labels.add("Text size: " + SUB_SIZES[subtitleSizeIdx]);
                labels.add("Sync delay: " + formatDelay(subtitleDelayMs));
                for (StremioClient.SubtitleCandidate sc : found) labels.add(sc.lang + " · " + sc.addonName);
                new AlertDialog.Builder(this)
                    .setTitle("Captions")
                    .setItems(labels.toArray(new CharSequence[0]), (d, idx) -> {
                        if (player == null) return;
                        if (idx == 1) {
                            subtitleSizeIdx = (subtitleSizeIdx + 1) % SUB_SIZES.length;
                            applySubtitleSize();
                            Toast.makeText(this, "Subtitle size: " + SUB_SIZES[subtitleSizeIdx], Toast.LENGTH_SHORT).show();
                            return;
                        }
                        if (idx == 2) {
                            openSubtitleDelayDialog();
                            return;
                        }
                        long pos = player.getCurrentPosition();
                        captionsActive = idx != 0;
                        loadMediaItem(streamUrl, idx == 0 ? null : found.get(idx - 3).url, pos);
                        applySubtitleSize();
                        rebuildOverlayBar();
                    })
                    .show();
            });
        });
    }

    private void openSubtitleDelayDialog() {
        final int[] steps = {-2000, -1000, -500, 0, 500, 1000, 2000};
        CharSequence[] items = new CharSequence[steps.length];
        for (int i = 0; i < steps.length; i++) items[i] = formatDelay(steps[i]);
        new AlertDialog.Builder(this)
            .setTitle("Subtitle sync delay")
            .setItems(items, (d, idx) -> {
                subtitleDelayMs = steps[idx];
                Toast.makeText(this, "Sync delay set to " + formatDelay(subtitleDelayMs) + " (use VLC/MX for live offset shift)", Toast.LENGTH_SHORT).show();
            })
            .show();
    }

    private String formatDelay(int ms) {
        return String.format(Locale.US, "%+.1fs", ms / 1000f);
    }

    private void launchNextEpisode() {
        if (nextVideoId == null || nextVideoId.isEmpty()) return;
        final String targetId = nextVideoId;
        executor.execute(() -> {
            List<StremioClient.StreamCandidate> candidates = new ArrayList<>();
            for (String url : addonStore.getManifestUrls()) {
                if (!addonStore.isEnabled(url)) continue;
                StremioClient.Result<JSONObject> mRes = client.fetchManifest(url);
                if (mRes.data == null || !StremioClient.supportsResource(mRes.data, "stream", "series", targetId)) continue;
                String addonName = mRes.data.optString("name", "Addon");
                StremioClient.Result<StremioClient.StreamBatch> res =
                    client.fetchHttpStreams(url, addonName, "series", targetId);
                if (res.data != null) candidates.addAll(res.data.httpStreams);
            }
            main.post(() -> {
                if (candidates.isEmpty()) {
                    Toast.makeText(this, "No HTTP streams found for next episode.", Toast.LENGTH_SHORT).show();
                    return;
                }
                saveCurrentPosition();
                videoId = targetId;
                nextVideoId = null;
                nextBannerDismissed = false;
                streamUrl = candidates.get(0).url;
                proxyHeadersJson = candidates.get(0).proxyHeadersJson;
                applyProxyHeaders(proxyHeadersJson);
                loadMediaItem(streamUrl, null, 0L);
                rebuildOverlayBar();
            });
        });
    }

    private void saveCurrentPosition() {
        if (!libraryStore.getRememberProgress() || player == null || videoId == null) return;
        libraryStore.saveProgress(buildProgressItem(player.getCurrentPosition(), player.getDuration()));
    }

    private LibraryStore.ProgressItem buildProgressItem(long pos, long dur) {
        LibraryStore.ProgressItem p = new LibraryStore.ProgressItem();
        p.metaId = metaId != null ? metaId : videoId;
        p.videoId = videoId;
        p.type = mediaType != null ? mediaType : "movie";
        p.name = title != null ? title : "";
        p.poster = poster != null ? poster : "";
        p.episodeLabel = episodeLabel != null ? episodeLabel : "";
        p.positionMs = Math.max(0L, pos);
        p.durationMs = Math.max(0L, dur);
        return p;
    }

    private GradientDrawable pillBg(int color, int radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(radiusDp));
        return d;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onPause() {
        super.onPause();
        saveCurrentPosition();
        if (player != null) player.pause();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        main.removeCallbacks(progressSaver);
        main.removeCallbacks(nextCountdownTick);
        main.removeCallbacks(hideHudRunnable);
        main.removeCallbacks(hideUnlockRunnable);
        executor.shutdownNow();
        if (player != null) { player.release(); player = null; }
    }
}
