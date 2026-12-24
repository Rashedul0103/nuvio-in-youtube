package app.tubestream.extension.stremio;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.drawable.Drawable;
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
import android.view.ScaleGestureDetector;
import android.view.SurfaceView;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.text.Cue;
import androidx.media3.common.text.CueGroup;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.ResolvingDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;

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
 * Default Player: Media3 ExoPlayer (~4.9 MB bundled AARs) with 100% programmatic
 * SurfaceView + TextView subtitle overlay + YouTube-styled controls (ZERO media3-ui, XML layout,
 * or R.id lookups, preventing Resources$NotFoundException inside patched YouTube 21.35.448 APKs).
 *
 * Supports HLS, MKV, multi-audio, .srt/.vtt subtitles, quality and source switching,
 * screen lock, brightness/volume/seek swipes, long-press 2x, pinch to fill, double-tap seek, next-episode countdown,
 * Stremio proxyHeaders forwarding (never logged), and external player (VLC / MX / mpv) fallback.
 */
public final class YouTubeStyledPlayerActivity extends Activity {
    private static final float[] SPEEDS = {0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 2.0f};
    private static final String[] SUB_SIZES = {"Small", "Normal", "Large", "Extra large"};
    private static final float[] SUB_SIZE_SP = {14f, 18f, 24f, 30f};
    private static final String[] ASPECT_NAMES = {"Fit", "Crop to fill", "Stretch"};
    private static final String ADDON_SUB_ID = "addon-sub";
    private static final float WATCHED_FRACTION = 0.92f;
    private static final int DRAG_NONE = 0;
    private static final int DRAG_VERTICAL = 1;
    private static final int DRAG_SEEK = 2;
    private static final int DRAG_BLOCKED = 3;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private StremioClient client;

    private ExoPlayer player;
    private FrameLayout videoStage;
    private SurfaceView videoSurface;
    private TextView subtitleText;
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

    private int videoW = 0;
    private int videoH = 0;
    private float videoPixelRatio = 1f;

    private boolean controlsVisible = true;
    private boolean userScrubbing = false;
    private boolean captionsActive = false;
    private boolean fullscreenLocked = true;
    private boolean screenLocked = false;
    private boolean nextBannerDismissed = false;
    private int nextCountdownSec = 8;
    private int subtitleSizeIdx = 1;
    private int aspectMode = 0;

    private String[] episodeIds;
    private String[] episodeLabels;
    private String streamAddon;
    private String streamQuality;
    private volatile String currentSubUrl;
    private volatile Map<String, String> streamHeaders = Collections.emptyMap();
    private boolean inForeground = true;
    private String currentSubLang;
    private boolean pendingAddonSub = false;
    private boolean launchingNext = false;
    private boolean sheetLoading = false;
    private final List<StremioClient.SubtitleCandidate> subCache = new ArrayList<>();
    private String subCacheVideoId;
    private Button startOverBtn;

    private float speed = 1.0f;
    private boolean speedBoost = false;
    private float gestureStartX = 0f;
    private long gestureStartPos = 0L;
    private long gestureSeekTarget = -1L;
    private int dragMode = DRAG_NONE;

    private float gestureStartY = 0f;
    private float gestureStartBrightness = 0.5f;
    private int gestureStartVolume = 0;
    private boolean gestureRightSide = false;

    private LinearLayout topBar;
    private LinearLayout bottomBar;
    private SeekBar seekBar;
    private TextView timeCurrent;
    private TextView timeTotal;
    private FrameLayout centerControls;
    private FrameLayout centerPlaySlot;
    private TextView speedChip;
    private Button unlockBtn;
    private TextView gestureHud;
    private LinearLayout nextBanner;
    private TextView nextBannerText;

    private final Runnable hideControlsRunnable = () -> {
        if (!userScrubbing && player != null && player.isPlaying()) {
            setControlsVisible(false);
        }
    };

    private final Runnable hideHudRunnable = () -> {
        if (gestureHud != null) gestureHud.setVisibility(View.GONE);
    };

    private final Runnable hideUnlockRunnable = () -> {
        if (unlockBtn != null && screenLocked) unlockBtn.setVisibility(View.GONE);
    };

    private final Runnable hideStartOverRunnable = () -> {
        if (startOverBtn != null) startOverBtn.setVisibility(View.GONE);
    };

    // Progress UI only polls while visible and actively playing; hidden controls do no periodic UI work.
    private final Runnable uiTick = new Runnable() {
        @Override
        public void run() {
            if (isFinishing() || isDestroyed()) return;
            if (!controlsVisible || screenLocked || player == null || !player.isPlaying()) return;
            updateProgressUi();
            main.postDelayed(this, 500L);
        }
    };

    // Continue Watching is persisted every 15 seconds while playing, plus on pause/destroy.
    private final Runnable progressSaver = new Runnable() {
        @Override
        public void run() {
            if (isFinishing() || isDestroyed()) return;
            if (player != null && player.isPlaying() && libraryStore.getRememberProgress()) {
                saveCurrentPosition();
                main.postDelayed(this, 15_000L);
            }
        }
    };

    private final Runnable nextCountdownTick = new Runnable() {
        @Override
        public void run() {
            if (isFinishing() || isDestroyed()) return;
            if (!hasNext() || launchingNext || nextBannerDismissed || !libraryStore.getAutoplayNext()) {
                hideNextBanner();
                return;
            }
            if (player == null || !player.isPlaying()) return;
            long dur = player.getDuration();
            long remaining = dur - player.getCurrentPosition();
            if (dur > 30_000L && remaining > 0L && remaining <= 20_000L) {
                if (nextBanner.getVisibility() != View.VISIBLE) {
                    nextCountdownSec = 8;
                    nextBanner.setVisibility(View.VISIBLE);
                }
                nextBannerText.setText("Up next in " + nextCountdownSec + "s");
                if (nextCountdownSec <= 0) {
                    hideNextBanner();
                    launchNextEpisode();
                    return;
                }
                nextCountdownSec--;
            } else {
                hideNextBanner();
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
        episodeIds = getIntent().getStringArrayExtra("episode_ids");
        episodeLabels = getIntent().getStringArrayExtra("episode_labels");
        streamAddon = getIntent().getStringExtra("stream_addon");
        streamQuality = getIntent().getStringExtra("stream_quality");
        subtitleSizeIdx = libraryStore.getSubSizeIdx();
        aspectMode = libraryStore.getAspectMode();

        if (streamUrl == null || (!streamUrl.startsWith("https://") && !streamUrl.startsWith("http://"))) {
            Toast.makeText(this, "Only direct HTTP/HTTPS streams are supported.", Toast.LENGTH_LONG).show();
            finish();
            return;
        }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        // Pure programmatic video surface (avoids media3-ui PlayerView XML/R.layout lookups)
        videoStage = new FrameLayout(this);
        videoStage.setBackgroundColor(Color.BLACK);
        videoSurface = new SurfaceView(this);
        videoStage.addView(videoSurface, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER
        ));
        videoStage.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> updateSurfaceAspect());
        root.addView(videoStage, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Zero-dependency crisp subtitle overlay (avoids media3-ui / recyclerview inside patched YouTube)
        subtitleText = new TextView(this);
        subtitleText.setTextColor(Color.WHITE);
        subtitleText.setGravity(Gravity.CENTER_HORIZONTAL);
        subtitleText.setShadowLayer(5f, 0f, 1.5f, Color.BLACK);
        subtitleText.setPadding(dp(12), dp(4), dp(12), dp(4));
        subtitleText.setVisibility(View.GONE);
        FrameLayout.LayoutParams flp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL
        );
        flp.setMargins(dp(20), 0, dp(20), dp(48));
        root.addView(subtitleText, flp);
        applySubtitleStyle();

        topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(dp(10), dp(10), dp(10), dp(14));
        topBar.setBackground(new GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            new int[]{Color.argb(190, 0, 0, 0), Color.TRANSPARENT}
        ));
        rebuildOverlayBar();
        root.addView(topBar, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP
        ));

        // Programmatic YouTube-styled bottom transport bar
        bottomBar = buildBottomBar();
        root.addView(bottomBar, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM
        ));

        // Compact floating transport cluster keeps the viewing area cinematic and uncluttered.
        centerControls = buildCenterControls();
        root.addView(centerControls, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER
        ));

        // Transient HUD for brightness / volume vertical swipes & double-tap seeks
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
        unlockBtn.setText("Unlock");
        unlockBtn.setAllCaps(false);
        unlockBtn.setTextSize(12f);
        unlockBtn.setTextColor(Color.WHITE);
        unlockBtn.setPadding(dp(16), 0, dp(16), 0);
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
        playNow.setBackground(pillBg(HostUiBridge.resolveAccentRed(this), 10));
        playNow.setPadding(dp(10), 0, dp(10), 0);
        playNow.setOnClickListener(v -> {
            hideNextBanner();
            launchNextEpisode();
        });
        nextBanner.addView(playNow, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(30)));

        FrameLayout.LayoutParams nlp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.END
        );
        nlp.setMargins(0, 0, dp(16), dp(68));
        root.addView(nextBanner, nlp);

        startOverBtn = new Button(this);
        startOverBtn.setAllCaps(false);
        startOverBtn.setTextSize(12f);
        startOverBtn.setTextColor(Color.WHITE);
        startOverBtn.setPadding(dp(14), 0, dp(14), 0);
        startOverBtn.setBackground(pillBg(Color.argb(225, 16, 16, 20), 12));
        startOverBtn.setVisibility(View.GONE);
        startOverBtn.setOnClickListener(v -> {
            if (player != null) player.seekTo(0L);
            startOverBtn.setVisibility(View.GONE);
        });
        FrameLayout.LayoutParams solp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, dp(36), Gravity.BOTTOM | Gravity.START
        );
        solp.setMargins(dp(16), 0, 0, dp(96));
        root.addView(startOverBtn, solp);

        setContentView(root);

        httpFactory = new DefaultHttpDataSource.Factory()
            .setUserAgent("TubeStream-Player/1.0")
            .setAllowCrossProtocolRedirects(true);
        applyProxyHeaders(proxyHeadersJson);

        try {
            ActivityManager activityManager =
                (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);
            boolean lowRamDevice = activityManager != null && activityManager.isLowRamDevice();

            int bufferMode = libraryStore.getBufferMode();
            int minBufferMs;
            int maxBufferMs;
            int bufferForPlaybackMs = 1_500;
            int bufferAfterRebufferMs = 3_000;
            int targetBufferBytes;
            if (bufferMode == 0) {
                minBufferMs = 10_000;
                maxBufferMs = 25_000;
                targetBufferBytes = 48 * 1024 * 1024;
            } else if (bufferMode == 2) {
                minBufferMs = lowRamDevice ? 30_000 : 60_000;
                maxBufferMs = lowRamDevice ? 90_000 : 180_000;
                bufferForPlaybackMs = 2_000;
                bufferAfterRebufferMs = 4_000;
                targetBufferBytes = (lowRamDevice ? 64 : 128) * 1024 * 1024;
            } else {
                minBufferMs = lowRamDevice ? 10_000 : 15_000;
                maxBufferMs = lowRamDevice ? 25_000 : 40_000;
                targetBufferBytes = (lowRamDevice ? 48 : 96) * 1024 * 1024;
            }

            // Keep a useful forward buffer without retaining a large amount of media in memory.
            DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(minBufferMs, maxBufferMs, bufferForPlaybackMs, bufferAfterRebufferMs)
                .setTargetBufferBytes(targetBufferBytes)
                .setBackBuffer(0, false)
                .setPrioritizeTimeOverSizeThresholds(true)
                .build();

            ExoPlayer.Builder playerBuilder = new ExoPlayer.Builder(this)
                .setLoadControl(loadControl)
                .setMediaSourceFactory(new DefaultMediaSourceFactory(new ResolvingDataSource.Factory(httpFactory,
                    // The stream's private headers must not reach the subtitle host
                    spec -> spec.uri.toString().equals(currentSubUrl)
                        ? spec : spec.withAdditionalHeaders(streamHeaders))));
            player = playerBuilder.build();
            player.setAudioAttributes(
                new AudioAttributes.Builder()
                    .setUsage(C.USAGE_MEDIA)
                    .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                    .build(),
                true
            );
            player.setHandleAudioBecomingNoisy(true);
            player.setVideoSurfaceView(videoSurface);
            applyTrackPreferences();

            long resumeMs = savedPositionMs();
            loadMediaItem(streamUrl, null, resumeMs);
            offerStartOver(resumeMs);
        } catch (Throwable t) {
            android.util.Log.e("TubeStream", "ExoPlayer init failed", t);
            Toast.makeText(this, "Built-in player unavailable (" + t.getClass().getSimpleName() + ") — opening external player.", Toast.LENGTH_LONG).show();
            openInExternalPlayer();
            finish();
            return;
        }

        player.addListener(new Player.Listener() {
            @Override
            public void onVideoSizeChanged(VideoSize videoSize) {
                if (videoSize != null && videoSize.width > 0 && videoSize.height > 0) {
                    videoW = videoSize.width;
                    videoH = videoSize.height;
                    videoPixelRatio = videoSize.pixelWidthHeightRatio > 0f ? videoSize.pixelWidthHeightRatio : 1f;
                    updateSurfaceAspect();
                }
            }

            @Override
            public void onCues(CueGroup cueGroup) {
                if (cueGroup == null || subtitleText == null) return;
                StringBuilder sb = new StringBuilder();
                for (Cue cue : cueGroup.cues) {
                    if (cue.text != null && cue.text.length() > 0) {
                        if (sb.length() > 0) sb.append('\n');
                        sb.append(cue.text);
                    }
                }
                if (sb.length() > 0) {
                    subtitleText.setText(sb.toString());
                    subtitleText.setVisibility(View.VISIBLE);
                } else {
                    subtitleText.setText("");
                    subtitleText.setVisibility(View.GONE);
                }
            }

            @Override
            public void onTracksChanged(Tracks tracks) {
                if (!pendingAddonSub) return;
                for (Tracks.Group g : tracks.getGroups()) {
                    if (g.getType() != C.TRACK_TYPE_TEXT) continue;
                    for (int i = 0; i < g.length; i++) {
                        String id = g.getTrackFormat(i).id;
                        if (id != null && id.endsWith(ADDON_SUB_ID)) {
                            pendingAddonSub = false;
                            selectTrack(g, i);
                            return;
                        }
                    }
                }
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                updatePlayPauseButton();
                updateProgressUi();
                if (isPlaying) scheduleControlsAutoHide();
                else main.removeCallbacks(hideControlsRunnable);
                syncUiTicker();
                syncProgressSaver();
                syncNextCountdown();
            }

            @Override
            public void onPlayerError(PlaybackException error) {
                if (isFinishing() || isDestroyed()) return;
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
                updatePlayPauseButton();
                updateProgressUi();
                if (state == Player.STATE_ENDED && videoId != null) {
                    hideNextBanner();
                    libraryStore.setWatched(videoId, true);
                    if (libraryStore.getRememberProgress()) {
                        libraryStore.saveProgress(buildProgressItem(0L, player.getDuration()));
                    }
                    if (libraryStore.getAutoplayNext() && hasNext() && !nextBannerDismissed) {
                        launchNextEpisode();
                    }
                }
            }
        });

        GestureDetector detector = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onDown(MotionEvent e) {
                return true;
            }

            @Override
            public boolean onSingleTapConfirmed(MotionEvent e) {
                if (screenLocked && unlockBtn != null) {
                    unlockBtn.setVisibility(View.VISIBLE);
                    main.removeCallbacks(hideUnlockRunnable);
                    main.postDelayed(hideUnlockRunnable, 2600L);
                    return true;
                }
                setControlsVisible(!controlsVisible);
                return true;
            }

            @Override
            public boolean onDoubleTap(MotionEvent e) {
                if (screenLocked || player == null) return true;
                float third = videoStage.getWidth() / 3f;
                if (e.getX() > third && e.getX() < third * 2f) {
                    if (player.isPlaying()) player.pause();
                    else player.play();
                    return true;
                }
                boolean forward = e.getX() >= third * 2f;
                long stepMs = libraryStore.getDoubleTapSeekSec() * 1000L;
                seekRelative(forward ? stepMs : -stepMs);
                showHud((forward ? "+" : "-") + libraryStore.getDoubleTapSeekSec() + "s");
                return true;
            }

            @Override
            public void onLongPress(MotionEvent e) {
                if (screenLocked || player == null || !player.isPlaying() || dragMode != DRAG_NONE) return;
                speedBoost = true;
                player.setPlaybackParameters(new PlaybackParameters(2.0f));
                showHud("2× speed");
                main.removeCallbacks(hideHudRunnable);
            }
        });

        ScaleGestureDetector pinch = new ScaleGestureDetector(this, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
            private float total = 1f;

            @Override
            public boolean onScaleBegin(ScaleGestureDetector d) {
                total = 1f;
                return true;
            }

            @Override
            public boolean onScale(ScaleGestureDetector d) {
                total *= d.getScaleFactor();
                return true;
            }

            @Override
            public void onScaleEnd(ScaleGestureDetector d) {
                if (screenLocked) return;
                if (total > 1.1f) setAspectMode(1);
                else if (total < 0.9f) setAspectMode(0);
            }
        });

        videoStage.setOnTouchListener((v, ev) -> {
            if (!screenLocked) pinch.onTouchEvent(ev);
            detector.onTouchEvent(ev);
            int action = ev.getActionMasked();
            if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
                finishDrag(action == MotionEvent.ACTION_UP);
                return true;
            }
            if (screenLocked) return true;
            if (ev.getPointerCount() > 1) {
                dragMode = DRAG_BLOCKED;
                gestureSeekTarget = -1L;
                return true;
            }
            if (action == MotionEvent.ACTION_DOWN) {
                gestureStartX = ev.getX();
                gestureStartY = ev.getY();
                gestureSeekTarget = -1L;
                // Leave the screen edges to Android's own swipe gestures
                boolean edge = ev.getY() < dp(32) || ev.getY() > v.getHeight() - dp(32)
                    || ev.getX() < dp(24) || ev.getX() > v.getWidth() - dp(24);
                dragMode = edge ? DRAG_BLOCKED : DRAG_NONE;
                gestureRightSide = ev.getX() > (v.getWidth() / 2f);
                gestureStartPos = player != null ? player.getCurrentPosition() : 0L;
                float b = getWindow().getAttributes().screenBrightness;
                gestureStartBrightness = b < 0f ? 0.5f : b;
                gestureStartVolume = audioManager != null ? audioManager.getStreamVolume(AudioManager.STREAM_MUSIC) : 0;
            } else if (action == MotionEvent.ACTION_MOVE && !speedBoost) {
                float dx = ev.getX() - gestureStartX;
                float dy = gestureStartY - ev.getY();
                if (dragMode == DRAG_NONE && Math.max(Math.abs(dx), Math.abs(dy)) > dp(22)) {
                    dragMode = Math.abs(dx) > Math.abs(dy) ? DRAG_SEEK : DRAG_VERTICAL;
                }
                if (dragMode == DRAG_VERTICAL && v.getHeight() > 0) {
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
                } else if (dragMode == DRAG_SEEK && player != null && v.getWidth() > 0 && player.getDuration() > 0) {
                    // A full-width swipe moves two minutes
                    long offset = (long) ((dx / v.getWidth()) * 120_000f);
                    gestureSeekTarget = Math.max(0L, Math.min(player.getDuration(), gestureStartPos + offset));
                    long moved = gestureSeekTarget - gestureStartPos;
                    showHud((moved >= 0 ? "+" : "-") + formatMs(Math.abs(moved)) + "  →  " + formatMs(gestureSeekTarget));
                }
            }
            return true;
        });

        scheduleControlsAutoHide();
        syncUiTicker();
        syncProgressSaver();
        syncNextCountdown();
    }

    private LinearLayout buildBottomBar() {
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.VERTICAL);
        bar.setPadding(dp(12), dp(14), dp(12), dp(10));
        bar.setBackground(new GradientDrawable(
            GradientDrawable.Orientation.BOTTOM_TOP,
            new int[]{Color.argb(205, 0, 0, 0), Color.TRANSPARENT}
        ));

        int accent = HostUiBridge.resolveAccentRed(this);
        seekBar = new SeekBar(this);
        seekBar.setMax(1000);
        seekBar.setProgressTintList(ColorStateList.valueOf(accent));
        seekBar.setSecondaryProgressTintList(ColorStateList.valueOf(Color.argb(115, 255, 255, 255)));
        seekBar.setThumbTintList(ColorStateList.valueOf(accent));
        seekBar.setProgressBackgroundTintList(ColorStateList.valueOf(Color.argb(75, 255, 255, 255)));
        seekBar.setSplitTrack(false);
        seekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar sb, int progress, boolean fromUser) {
                if (fromUser && player != null) {
                    long dur = player.getDuration();
                    if (dur > 0 && timeCurrent != null) {
                        timeCurrent.setText(formatMs((dur * progress) / 1000L));
                    }
                }
            }

            @Override
            public void onStartTrackingTouch(SeekBar sb) {
                userScrubbing = true;
                main.removeCallbacks(hideControlsRunnable);
            }

            @Override
            public void onStopTrackingTouch(SeekBar sb) {
                userScrubbing = false;
                if (player != null) {
                    long dur = player.getDuration();
                    if (dur > 0) player.seekTo((dur * sb.getProgress()) / 1000L);
                }
                scheduleControlsAutoHide();
            }
        });
        bar.addView(seekBar, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        ));

        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);

        timeCurrent = new TextView(this);
        timeCurrent.setText("0:00");
        timeCurrent.setTextColor(Color.WHITE);
        timeCurrent.setTextSize(12f);
        timeCurrent.setPadding(dp(8), 0, dp(2), 0);
        row.addView(timeCurrent);

        TextView slash = new TextView(this);
        slash.setText(" / ");
        slash.setTextColor(Color.LTGRAY);
        slash.setTextSize(12f);
        row.addView(slash);

        timeTotal = new TextView(this);
        timeTotal.setText("0:00");
        timeTotal.setTextColor(Color.LTGRAY);
        timeTotal.setTextSize(12f);
        row.addView(timeTotal);

        View spacer = new View(this);
        row.addView(spacer, new LinearLayout.LayoutParams(0, 1, 1f));

        speedChip = new TextView(this);
        speedChip.setText(speed + "×");
        speedChip.setTextColor(Color.WHITE);
        speedChip.setTextSize(11f);
        speedChip.setGravity(Gravity.CENTER);
        speedChip.setPadding(dp(12), dp(7), dp(12), dp(7));
        speedChip.setBackground(pillBg(Color.argb(150, 28, 28, 34), 14));
        speedChip.setContentDescription("Playback speed");
        speedChip.setOnClickListener(v -> openSpeedMenu());
        row.addView(speedChip);

        bar.addView(row);
        return bar;
    }

    private FrameLayout buildCenterControls() {
        FrameLayout shell = new FrameLayout(this);
        shell.setBackground(pillBg(Color.argb(150, 12, 12, 16), 28));
        shell.setPadding(dp(10), dp(7), dp(10), dp(7));
        shell.setElevation(dp(4));

        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER);
        shell.addView(row, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER
        ));

        FrameLayout.LayoutParams sideLp = new FrameLayout.LayoutParams(dp(46), dp(46));
        FrameLayout rewind = createPlayerCircle(
            HostUiBridge.ICON_REPLAY_10, "-10", 46, Color.argb(105, 255, 255, 255),
            "Rewind 10 seconds", v -> {
                seekRelative(-10_000L);
                scheduleControlsAutoHide();
            }
        );
        LinearLayout.LayoutParams rewindLp = new LinearLayout.LayoutParams(sideLp.width, sideLp.height);
        rewindLp.setMargins(dp(5), 0, dp(9), 0);
        row.addView(rewind, rewindLp);

        centerPlaySlot = new FrameLayout(this);
        centerPlaySlot.setBackground(pillBg(HostUiBridge.resolveAccentRed(this), 30));
        centerPlaySlot.setElevation(dp(2));
        centerPlaySlot.setContentDescription("Play");
        centerPlaySlot.setOnClickListener(v -> {
            if (player == null) return;
            if (player.isPlaying()) player.pause();
            else player.play();
            scheduleControlsAutoHide();
        });
        LinearLayout.LayoutParams playLp = new LinearLayout.LayoutParams(dp(60), dp(60));
        playLp.setMargins(dp(3), 0, dp(3), 0);
        row.addView(centerPlaySlot, playLp);
        updatePlayPauseButton();

        FrameLayout forward = createPlayerCircle(
            HostUiBridge.ICON_FORWARD_10, "+10", 46, Color.argb(105, 255, 255, 255),
            "Forward 10 seconds", v -> {
                seekRelative(10_000L);
                scheduleControlsAutoHide();
            }
        );
        LinearLayout.LayoutParams forwardLp = new LinearLayout.LayoutParams(sideLp.width, sideLp.height);
        forwardLp.setMargins(dp(9), 0, dp(5), 0);
        row.addView(forward, forwardLp);

        return shell;
    }

    private FrameLayout createPlayerCircle(
        String[] icons, String fallback, int sizeDp, int backgroundColor,
        String description, View.OnClickListener listener
    ) {
        FrameLayout button = new FrameLayout(this);
        button.setBackground(pillBg(backgroundColor, sizeDp / 2));
        button.setContentDescription(description);
        button.setClickable(true);
        button.setFocusable(true);
        button.setOnClickListener(listener);

        Drawable icon = HostUiBridge.resolveDrawable(this, icons);
        if (icon != null) {
            ImageView image = new ImageView(this);
            image.setImageDrawable(icon);
            image.setColorFilter(Color.WHITE);
            image.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
            image.setPadding(dp(11), dp(11), dp(11), dp(11));
            button.addView(image, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
            ));
        } else {
            TextView text = new TextView(this);
            text.setText(fallback);
            text.setTextColor(Color.WHITE);
            text.setTextSize(12f);
            text.setGravity(Gravity.CENTER);
            button.addView(text, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
            ));
        }
        return button;
    }

    private void updatePlayPauseButton() {
        if (centerPlaySlot == null) return;
        centerPlaySlot.removeAllViews();
        boolean playing = player != null && player.isPlaying();
        centerPlaySlot.setContentDescription(playing ? "Pause" : "Play");

        Drawable icon = HostUiBridge.resolveDrawable(
            this, playing ? HostUiBridge.ICON_PAUSE : HostUiBridge.ICON_PLAY
        );
        if (icon != null) {
            ImageView image = new ImageView(this);
            image.setImageDrawable(icon);
            image.setColorFilter(Color.WHITE);
            image.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
            image.setPadding(dp(18), dp(18), dp(18), dp(18));
            centerPlaySlot.addView(image, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
            ));
        } else {
            TextView text = new TextView(this);
            text.setText(playing ? "Ⅱ" : "▶");
            text.setTextColor(Color.WHITE);
            text.setTextSize(21f);
            text.setGravity(Gravity.CENTER);
            centerPlaySlot.addView(text, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
            ));
        }
    }

    private void updateProgressUi() {
        if (player == null || userScrubbing) return;
        long pos = Math.max(0L, player.getCurrentPosition());
        long dur = player.getDuration();
        if (timeCurrent != null) timeCurrent.setText(formatMs(pos));
        if (timeTotal != null) timeTotal.setText(dur > 0 ? formatMs(dur) : "--:--");
        if (seekBar != null && dur > 0) {
            int progress = (int) Math.min(1000L, Math.max(0L, (pos * 1000L) / dur));
            long buffered = Math.max(pos, player.getBufferedPosition());
            int secondary = (int) Math.min(1000L, Math.max(0L, (buffered * 1000L) / dur));
            seekBar.setProgress(progress);
            seekBar.setSecondaryProgress(secondary);
        }
    }

    private void updateSurfaceAspect() {
        if (videoSurface == null || videoStage == null) return;
        int containerW = videoStage.getWidth();
        int containerH = videoStage.getHeight();
        if (containerW <= 0 || containerH <= 0 || videoW <= 0 || videoH <= 0) return;
        float videoAspect = (videoW * videoPixelRatio) / (float) videoH;
        float containerAspect = containerW / (float) containerH;
        int targetW = containerW;
        int targetH = containerH;
        if (aspectMode == 0) {
            if (videoAspect > containerAspect) targetH = Math.round(containerW / videoAspect);
            else targetW = Math.round(containerH * videoAspect);
        } else if (aspectMode == 1) {
            if (videoAspect > containerAspect) targetW = Math.round(containerH * videoAspect);
            else targetH = Math.round(containerW / videoAspect);
        }
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
            Math.max(1, targetW), Math.max(1, targetH), Gravity.CENTER
        );
        videoSurface.setLayoutParams(lp);
    }

    private void setAspectMode(int mode) {
        aspectMode = mode;
        libraryStore.setAspectMode(mode);
        updateSurfaceAspect();
        showHud(ASPECT_NAMES[mode]);
    }

    private void finishDrag(boolean commit) {
        if (speedBoost) {
            speedBoost = false;
            if (player != null) player.setPlaybackParameters(new PlaybackParameters(speed));
            main.post(hideHudRunnable);
        }
        if (commit && dragMode == DRAG_SEEK && gestureSeekTarget >= 0 && player != null) {
            player.seekTo(gestureSeekTarget);
            updateProgressUi();
        }
        gestureSeekTarget = -1L;
        dragMode = DRAG_NONE;
    }

    private long savedPositionMs() {
        return (libraryStore.getRememberProgress() && videoId != null) ? libraryStore.getPositionMs(videoId) : 0L;
    }

    private void offerStartOver(long resumeMs) {
        if (startOverBtn == null) return;
        main.removeCallbacks(hideStartOverRunnable);
        if (resumeMs <= 5000L) {
            startOverBtn.setVisibility(View.GONE);
            return;
        }
        startOverBtn.setText("Resumed at " + formatMs(resumeMs) + " · Start over");
        startOverBtn.setVisibility(View.VISIBLE);
        main.postDelayed(hideStartOverRunnable, 7000L);
    }

    private void seekRelative(long deltaMs) {
        if (player == null) return;
        long dur = player.getDuration();
        long target = Math.max(0L, player.getCurrentPosition() + deltaMs);
        if (dur > 0) target = Math.min(dur, target);
        player.seekTo(target);
        updateProgressUi();
    }

    private void setControlsVisible(boolean visible) {
        controlsVisible = visible && !screenLocked;
        int visibility = controlsVisible ? View.VISIBLE : View.GONE;
        if (topBar != null) topBar.setVisibility(visibility);
        if (bottomBar != null) bottomBar.setVisibility(visibility);
        if (centerControls != null) centerControls.setVisibility(visibility);
        positionSubtitles();
        if (controlsVisible) scheduleControlsAutoHide();
        else main.removeCallbacks(hideControlsRunnable);
        syncUiTicker();
    }

    private void syncUiTicker() {
        main.removeCallbacks(uiTick);
        if (controlsVisible && !screenLocked && player != null && player.isPlaying()
            && !isFinishing() && !isDestroyed()) {
            main.post(uiTick);
        } else {
            updateProgressUi();
        }
    }

    private void syncProgressSaver() {
        main.removeCallbacks(progressSaver);
        if (player != null && player.isPlaying() && libraryStore != null
            && libraryStore.getRememberProgress() && !isFinishing() && !isDestroyed()) {
            main.postDelayed(progressSaver, 15_000L);
        }
    }

    private void syncNextCountdown() {
        main.removeCallbacks(nextCountdownTick);
        if (player != null && player.isPlaying() && hasNext() && !launchingNext
            && !nextBannerDismissed && libraryStore != null && libraryStore.getAutoplayNext()
            && !isFinishing() && !isDestroyed()) {
            main.postDelayed(nextCountdownTick, 1000L);
        } else {
            hideNextBanner();
        }
    }

    private void scheduleControlsAutoHide() {
        main.removeCallbacks(hideControlsRunnable);
        if (controlsVisible && !screenLocked) {
            main.postDelayed(hideControlsRunnable, 3500L);
        }
    }

    private void setScreenLocked(boolean locked) {
        screenLocked = locked;
        if (locked) {
            controlsVisible = false;
            if (topBar != null) topBar.setVisibility(View.GONE);
            if (bottomBar != null) bottomBar.setVisibility(View.GONE);
            if (centerControls != null) centerControls.setVisibility(View.GONE);
            positionSubtitles();
            main.removeCallbacks(hideControlsRunnable);
            syncUiTicker();
        } else {
            setControlsVisible(true);
        }
        if (unlockBtn != null) {
            unlockBtn.setVisibility(locked ? View.VISIBLE : View.GONE);
            main.removeCallbacks(hideUnlockRunnable);
            if (locked) main.postDelayed(hideUnlockRunnable, 2200L);
        }
        Toast.makeText(this, locked ? "Controls locked" : "Controls unlocked", Toast.LENGTH_SHORT).show();
    }

    private void applySubtitleStyle() {
        if (subtitleText == null) return;
        subtitleText.setTextSize(TypedValue.COMPLEX_UNIT_SP, SUB_SIZE_SP[subtitleSizeIdx]);
        int[] colors = {Color.WHITE, Color.YELLOW, Color.CYAN};
        subtitleText.setTextColor(colors[libraryStore.getSubColorIdx()]);
        subtitleText.setTypeface(android.graphics.Typeface.DEFAULT,
            libraryStore.getSubBold() ? android.graphics.Typeface.BOLD : android.graphics.Typeface.NORMAL);
        subtitleText.setBackground(libraryStore.getSubBackground() ? pillBg(Color.argb(150, 0, 0, 0), 6) : null);
        subtitleText.setPadding(dp(12), dp(4), dp(12), dp(4));
        positionSubtitles();
    }

    private void positionSubtitles() {
        if (subtitleText == null || !(subtitleText.getLayoutParams() instanceof FrameLayout.LayoutParams lp)) return;
        lp.bottomMargin = dp(controlsVisible && !screenLocked ? 96 : 28);
        subtitleText.setLayoutParams(lp);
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
        // A User-Agent set on the factory would override one sent as a plain header
        String userAgent = "TubeStream-Player/1.0";
        for (Iterator<Map.Entry<String, String>> it = headers.entrySet().iterator(); it.hasNext(); ) {
            Map.Entry<String, String> header = it.next();
            if ("user-agent".equalsIgnoreCase(header.getKey())) {
                userAgent = header.getValue();
                it.remove();
            }
        }
        httpFactory.setUserAgent(userAgent);
        streamHeaders = headers;
    }

    private void rebuildOverlayBar() {
        if (topBar == null) return;
        topBar.removeAllViews();

        topBar.addView(HostUiBridge.createOverlayButton(
            this, HostUiBridge.ICON_BACK, "←", "Back", false, v -> finish()
        ));

        TextView titleView = new TextView(this);
        String heading = title != null ? title : "";
        if (episodeLabel != null && !episodeLabel.isEmpty()) {
            heading = heading.isEmpty() ? episodeLabel : heading + " · " + episodeLabel;
        }
        titleView.setText(heading);
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(13f);
        titleView.setSingleLine(true);
        titleView.setEllipsize(android.text.TextUtils.TruncateAt.END);
        titleView.setPadding(dp(6), 0, dp(8), 0);
        topBar.addView(titleView, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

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
        if (hasNext()) {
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
        pendingAddonSub = false;
        currentSubUrl = null;
        if (subUrl != null && (subUrl.startsWith("https://") || subUrl.startsWith("http://"))) {
            String lower = subUrl.toLowerCase(Locale.US);
            String mime = lower.contains(".vtt") ? MimeTypes.TEXT_VTT
                : (lower.contains(".ass") || lower.contains(".ssa")) ? MimeTypes.TEXT_SSA
                : MimeTypes.APPLICATION_SUBRIP;
            builder.setSubtitleConfigurations(Collections.singletonList(
                new MediaItem.SubtitleConfiguration.Builder(Uri.parse(subUrl))
                    .setId(ADDON_SUB_ID).setLanguage(currentSubLang)
                    .setMimeType(mime).setSelectionFlags(C.SELECTION_FLAG_DEFAULT).build()
            ));
            currentSubUrl = subUrl;
            pendingAddonSub = true;
        }
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
            .clearOverridesOfType(C.TRACK_TYPE_VIDEO)
            .clearOverridesOfType(C.TRACK_TYPE_AUDIO)
            .clearOverridesOfType(C.TRACK_TYPE_TEXT)
            .build());
        player.setMediaItem(builder.build(), startMs > 5000L ? startMs : C.TIME_UNSET);
        player.prepare();
        player.setPlayWhenReady(inForeground);
    }

    private void applyTrackPreferences() {
        String sub = libraryStore.getSubLang();
        String audio = libraryStore.getAudioLang();
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, "off".equals(sub))
            .setPreferredTextLanguage(sub.isEmpty() || "off".equals(sub) ? null : sub)
            .setPreferredAudioLanguage(audio.isEmpty() ? null : audio)
            .build());
    }

    private void selectTrack(Tracks.Group group, int index) {
        if (player == null) return;
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
            .setTrackTypeDisabled(group.getType(), false)
            .setOverrideForType(new TrackSelectionOverride(group.getMediaTrackGroup(), index))
            .build());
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

    /** One selectable row in a player menu. */
    private static final class Choice {
        final String label;
        final Runnable action;

        Choice(String label, Runnable action) {
            this.label = label;
            this.action = action;
        }
    }

    private void showMenu(String heading, List<Choice> choices) {
        if (isFinishing() || isDestroyed()) return;
        CharSequence[] labels = new CharSequence[choices.size()];
        for (int i = 0; i < labels.length; i++) labels[i] = choices.get(i).label;
        new AlertDialog.Builder(this)
            .setTitle(heading)
            .setItems(labels, (d, idx) -> {
                if (player != null) choices.get(idx).action.run();
            })
            .show();
    }

    private static String mark(boolean selected, String label) {
        return selected ? "✓ " + label : label;
    }

    private static String languageName(String code, String fallback) {
        if (code == null || code.isEmpty() || "und".equalsIgnoreCase(code)) return fallback;
        String name = Locale.forLanguageTag(code.toLowerCase(Locale.US)).getDisplayLanguage(Locale.ENGLISH);
        return name.isEmpty() ? code.toUpperCase(Locale.US) : name;
    }

    private void openSettingsMenu() {
        List<Choice> menu = new ArrayList<>();
        menu.add(new Choice("Video quality", this::openQualityMenu));
        menu.add(new Choice("Audio tracks", this::openAudioMenu));
        menu.add(new Choice("Change stream source", this::openSourceMenu));
        menu.add(new Choice("Playback speed · " + speed + "×", this::openSpeedMenu));
        menu.add(new Choice("Screen: " + ASPECT_NAMES[aspectMode], () -> setAspectMode((aspectMode + 1) % ASPECT_NAMES.length)));
        menu.add(new Choice("Open in external player", this::openInExternalPlayer));
        showMenu("Player settings", menu);
    }

    private void openSpeedMenu() {
        List<Choice> menu = new ArrayList<>();
        for (float s : SPEEDS) {
            menu.add(new Choice(mark(s == speed, s + "×"), () -> {
                speed = s;
                player.setPlaybackParameters(new PlaybackParameters(s));
                if (speedChip != null) speedChip.setText(s + "×");
            }));
        }
        showMenu("Playback speed", menu);
    }

    private void openQualityMenu() {
        if (player == null) return;
        List<Choice> menu = new ArrayList<>();
        boolean overridden = false;
        for (Tracks.Group g : player.getCurrentTracks().getGroups()) {
            if (g.getType() != C.TRACK_TYPE_VIDEO) continue;
            TrackSelectionOverride o = player.getTrackSelectionParameters().overrides.get(g.getMediaTrackGroup());
            for (int i = 0; i < g.length; i++) {
                if (!g.isTrackSupported(i)) continue;
                Format f = g.getTrackFormat(i);
                String label = f.height > 0 ? f.height + "p" : "Video " + (i + 1);
                if (f.bitrate > 0) label += String.format(Locale.US, " · %.1f Mbps", f.bitrate / 1_000_000f);
                boolean selected = o != null && o.trackIndices.contains(i);
                overridden |= selected;
                final int index = i;
                menu.add(new Choice(mark(selected, label), () -> selectTrack(g, index)));
            }
        }
        if (menu.size() < 2) {
            Toast.makeText(this, "This stream has one quality. Use \"Change stream source\" for others.", Toast.LENGTH_LONG).show();
            return;
        }
        menu.add(0, new Choice(mark(!overridden, "Auto"), () -> player.setTrackSelectionParameters(
            player.getTrackSelectionParameters().buildUpon().clearOverridesOfType(C.TRACK_TYPE_VIDEO).build())));
        showMenu("Video quality", menu);
    }

    private void openAudioMenu() {
        if (player == null) return;
        List<Choice> menu = new ArrayList<>();
        for (Tracks.Group g : player.getCurrentTracks().getGroups()) {
            if (g.getType() != C.TRACK_TYPE_AUDIO) continue;
            for (int i = 0; i < g.length; i++) {
                Format f = g.getTrackFormat(i);
                String label = languageName(f.language, "Track " + (menu.size() + 1));
                if (f.label != null) label += " · " + f.label;
                if (f.channelCount == 2) label += " · Stereo";
                else if (f.channelCount == 6) label += " · 5.1";
                else if (f.channelCount == 8) label += " · 7.1";
                if (!g.isTrackSupported(i)) label += " (unsupported)";
                final int index = i;
                menu.add(new Choice(mark(g.isTrackSelected(i), label), () -> {
                    libraryStore.setAudioLang(f.language != null ? f.language : "");
                    selectTrack(g, index);
                }));
            }
        }
        if (menu.isEmpty()) {
            Toast.makeText(this, "No selectable audio tracks.", Toast.LENGTH_SHORT).show();
            return;
        }
        showMenu("Audio tracks", menu);
    }

    /** Blocking: call only from the executor. */
    private List<StremioClient.StreamCandidate> fetchStreams(String type, String id) {
        List<StremioClient.StreamCandidate> out = new ArrayList<>();
        for (String url : addonStore.getManifestUrls()) {
            if (!addonStore.isEnabled(url)) continue;
            StremioClient.Result<JSONObject> mRes = client.fetchManifest(url);
            if (mRes.data == null || !StremioClient.supportsResource(mRes.data, "stream", type, id)) continue;
            String addonName = mRes.data.optString("name", "Addon");
            StremioClient.Result<StremioClient.StreamBatch> res = client.fetchHttpStreams(url, addonName, type, id);
            if (res.data != null) out.addAll(res.data.httpStreams);
        }
        out.sort((a, b) -> qualityRank(b.quality) - qualityRank(a.quality));
        return out;
    }

    private static int qualityRank(String q) {
        if ("4K".equals(q)) return 4;
        if ("1080p".equals(q)) return 3;
        if ("720p".equals(q)) return 2;
        if ("480p".equals(q)) return 1;
        return 0;
    }

    private void useStream(StremioClient.StreamCandidate sc) {
        streamUrl = sc.url;
        proxyHeadersJson = sc.proxyHeadersJson;
        streamAddon = sc.addonName;
        streamQuality = sc.quality;
        applyProxyHeaders(proxyHeadersJson);
    }

    private void openSourceMenu() {
        if (videoId == null || sheetLoading) return;
        sheetLoading = true;
        final String id = videoId;
        final String type = mediaType != null ? mediaType : "movie";
        Toast.makeText(this, "Finding streams...", Toast.LENGTH_SHORT).show();
        safeExec(() -> {
            List<StremioClient.StreamCandidate> streams = fetchStreams(type, id);
            main.post(() -> {
                sheetLoading = false;
                if (isFinishing() || isDestroyed() || !id.equals(videoId)) return;
                if (streams.isEmpty()) {
                    Toast.makeText(this, "No other HTTP streams found.", Toast.LENGTH_SHORT).show();
                    return;
                }
                List<Choice> menu = new ArrayList<>();
                for (StremioClient.StreamCandidate sc : streams) {
                    String size = sc.formattedSize();
                    String label = "[" + sc.quality + "] " + sc.addonName + (size.isEmpty() ? "" : " · " + size) + "\n" + sc.title;
                    menu.add(new Choice(mark(sc.url.equals(streamUrl), label), () -> {
                        long pos = player.getCurrentPosition();
                        String sub = currentSubUrl;
                        useStream(sc);
                        loadMediaItem(streamUrl, sub, pos);
                    }));
                }
                showMenu("Stream source", menu);
            });
        });
    }

    private void openSubtitleMenu() {
        if (videoId != null && videoId.equals(subCacheVideoId)) {
            showSubtitleMenu();
            return;
        }
        if (sheetLoading) return;
        sheetLoading = true;
        final String id = videoId;
        final String subType = mediaType != null ? mediaType : "movie";
        Toast.makeText(this, "Loading subtitles...", Toast.LENGTH_SHORT).show();
        safeExec(() -> {
            List<StremioClient.SubtitleCandidate> found = new ArrayList<>();
            for (String url : addonStore.getManifestUrls()) {
                if (!addonStore.isEnabled(url)) continue;
                StremioClient.Result<JSONObject> mRes = client.fetchManifest(url);
                if (mRes.data == null || !StremioClient.supportsResource(mRes.data, "subtitles", subType, id)) continue;
                String addonName = mRes.data.optString("name", "Subtitle addon");
                StremioClient.Result<List<StremioClient.SubtitleCandidate>> sRes =
                    client.fetchSubtitles(url, addonName, subType, id);
                if (sRes.data != null) found.addAll(sRes.data);
            }
            main.post(() -> {
                sheetLoading = false;
                if (isFinishing() || isDestroyed() || (id != null && !id.equals(videoId))) return;
                String preferred = languageName(libraryStore.getSubLang(), "");
                found.sort((a, b) -> Boolean.compare(
                    !languageName(a.lang, "").equals(preferred), !languageName(b.lang, "").equals(preferred)));
                subCache.clear();
                subCache.addAll(found);
                subCacheVideoId = found.isEmpty() ? null : id;
                showSubtitleMenu();
            });
        });
    }

    private void showSubtitleMenu() {
        if (player == null || isFinishing() || isDestroyed()) return;
        boolean off = player.getTrackSelectionParameters().disabledTrackTypes.contains(C.TRACK_TYPE_TEXT);
        List<Choice> menu = new ArrayList<>();
        menu.add(new Choice("Appearance", this::openSubtitleStyleMenu));
        menu.add(new Choice(mark(off, "Off"), () -> {
            currentSubUrl = null;
            pendingAddonSub = false;
            libraryStore.setSubLang("off");
            applyTrackPreferences();
            subtitleText.setVisibility(View.GONE);
            setCaptionsActive(false);
        }));
        int embedded = 0;
        for (Tracks.Group g : player.getCurrentTracks().getGroups()) {
            if (g.getType() != C.TRACK_TYPE_TEXT) continue;
            for (int i = 0; i < g.length; i++) {
                Format f = g.getTrackFormat(i);
                if (f.id != null && f.id.endsWith(ADDON_SUB_ID)) continue;
                if (!g.isTrackSupported(i) || isImageSubtitle(f)) continue;
                embedded++;
                String label = "In video · " + languageName(f.language, "Track " + embedded)
                    + (f.label != null ? " · " + f.label : "");
                final int index = i;
                menu.add(new Choice(mark(!off && g.isTrackSelected(i), label), () -> {
                    currentSubUrl = null;
                    pendingAddonSub = false;
                    libraryStore.setSubLang(f.language != null ? f.language : "");
                    applyTrackPreferences();
                    selectTrack(g, index);
                    setCaptionsActive(true);
                }));
            }
        }
        for (StremioClient.SubtitleCandidate sc : subCache) {
            if (subCacheVideoId == null || !subCacheVideoId.equals(videoId)) break;
            String label = languageName(sc.lang, sc.lang) + " · " + sc.addonName;
            menu.add(new Choice(mark(!off && sc.url.equals(currentSubUrl), label), () -> {
                currentSubLang = sc.lang.toLowerCase(Locale.US);
                libraryStore.setSubLang(currentSubLang);
                applyTrackPreferences();
                loadMediaItem(streamUrl, sc.url, player.getCurrentPosition());
                setCaptionsActive(true);
            }));
        }
        showMenu("Subtitles", menu);
    }

    private static boolean isImageSubtitle(Format f) {
        String kind = (f.sampleMimeType + " " + f.codecs).toLowerCase(Locale.US);
        return kind.contains("pgs") || kind.contains("vobsub") || kind.contains("dvbsubs");
    }

    private void setCaptionsActive(boolean active) {
        captionsActive = active;
        rebuildOverlayBar();
    }

    private void openSubtitleStyleMenu() {
        List<Choice> menu = new ArrayList<>();
        for (int i = 0; i < SUB_SIZES.length; i++) {
            final int size = i;
            menu.add(new Choice(mark(size == subtitleSizeIdx, "Size: " + SUB_SIZES[i]), () -> {
                subtitleSizeIdx = size;
                libraryStore.setSubSizeIdx(size);
                applySubtitleStyle();
            }));
        }
        boolean bg = libraryStore.getSubBackground();
        menu.add(new Choice("Background: " + (bg ? "On" : "Off"), () -> {
            libraryStore.setSubBackground(!bg);
            applySubtitleStyle();
        }));
        showMenu("Subtitle appearance", menu);
    }

    private String formatMs(long ms) {
        long sec = Math.max(0L, ms / 1000L);
        long h = sec / 3600L;
        long min = (sec % 3600L) / 60L;
        long seconds = sec % 60L;
        if (h > 0) return String.format(Locale.US, "%d:%02d:%02d", h, min, seconds);
        return String.format(Locale.US, "%d:%02d", min, seconds);
    }

    /** Position of the following episode in the series list, or -1. */
    private int nextEpisodeIndex() {
        if (episodeIds == null || videoId == null) return -1;
        for (int i = 0; i < episodeIds.length - 1; i++) {
            if (videoId.equals(episodeIds[i])) return i + 1;
        }
        return -1;
    }

    private String upcomingVideoId() {
        int i = nextEpisodeIndex();
        return i >= 0 ? episodeIds[i] : nextVideoId;
    }

    private boolean hasNext() {
        String id = upcomingVideoId();
        return id != null && !id.isEmpty();
    }

    private StremioClient.StreamCandidate closestStream(List<StremioClient.StreamCandidate> list) {
        StremioClient.StreamCandidate sameQuality = null;
        StremioClient.StreamCandidate sameAddon = null;
        for (StremioClient.StreamCandidate sc : list) {
            boolean q = sc.quality.equals(streamQuality);
            boolean a = sc.addonName.equals(streamAddon);
            if (q && a) return sc;
            if (q && sameQuality == null) sameQuality = sc;
            if (a && sameAddon == null) sameAddon = sc;
        }
        if (sameQuality != null) return sameQuality;
        return sameAddon != null ? sameAddon : list.get(0);
    }

    private void launchNextEpisode() {
        if (!hasNext() || launchingNext) return;
        launchingNext = true;
        final String targetId = upcomingVideoId();
        final int targetIndex = nextEpisodeIndex();
        safeExec(() -> {
            List<StremioClient.StreamCandidate> candidates = fetchStreams("series", targetId);
            main.post(() -> {
                launchingNext = false;
                if (isFinishing() || isDestroyed()) return;
                if (candidates.isEmpty()) {
                    nextBannerDismissed = true;
                    Toast.makeText(this, "No HTTP streams found for next episode.", Toast.LENGTH_SHORT).show();
                    return;
                }
                saveCurrentPosition();
                videoId = targetId;
                episodeLabel = (targetIndex >= 0 && episodeLabels != null && targetIndex < episodeLabels.length)
                    ? episodeLabels[targetIndex] : "";
                nextVideoId = null;
                nextBannerDismissed = false;
                captionsActive = false;
                useStream(closestStream(candidates));
                long resumeMs = savedPositionMs();
                loadMediaItem(streamUrl, null, resumeMs);
                offerStartOver(resumeMs);
                rebuildOverlayBar();
                syncNextCountdown();
            });
        });
    }

    private void saveCurrentPosition() {
        if (!libraryStore.getRememberProgress() || player == null || videoId == null) return;
        long pos = player.getCurrentPosition();
        long dur = player.getDuration();
        if (dur > 0 && pos >= (long) (dur * WATCHED_FRACTION)) {
            // Close enough to the end: mark watched and drop it from Continue Watching
            if (!libraryStore.isWatched(videoId)) libraryStore.setWatched(videoId, true);
            libraryStore.saveProgress(buildProgressItem(0L, dur));
            return;
        }
        libraryStore.saveProgress(buildProgressItem(pos, dur));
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

    private void safeExec(Runnable task) {
        if (task == null || isFinishing() || isDestroyed() || executor.isShutdown()) return;
        try {
            executor.execute(task);
        } catch (Throwable ignored) {}
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onResume() {
        super.onResume();
        inForeground = true;
        syncUiTicker();
        syncProgressSaver();
        syncNextCountdown();
    }

    @Override
    protected void onPause() {
        super.onPause();
        inForeground = false;
        saveCurrentPosition();
        main.removeCallbacks(uiTick);
        main.removeCallbacks(progressSaver);
        main.removeCallbacks(nextCountdownTick);
        if (player != null) player.pause();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        main.removeCallbacks(uiTick);
        main.removeCallbacks(progressSaver);
        main.removeCallbacks(nextCountdownTick);
        main.removeCallbacks(hideControlsRunnable);
        main.removeCallbacks(hideHudRunnable);
        main.removeCallbacks(hideUnlockRunnable);
        main.removeCallbacks(hideStartOverRunnable);
        saveCurrentPosition();
        executor.shutdownNow();
        if (player != null) { player.release(); player = null; }
    }
}
