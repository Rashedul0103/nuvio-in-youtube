package app.tubestream.extension.stremio;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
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
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.ui.PlayerView;

import com.google.gson.JsonObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Version 1 YouTube-styled Media3 ExoPlayer activity.
 * Features:
 *  - Play, pause, scrubber seek, double-tap -10s / +10s gestures
 *  - Fullscreen sensor-landscape lock toggle
 *  - Playback speed picker (0.5x to 2.0x)
 *  - Embedded + external addon subtitle picker (.srt / .vtt) with language selection
 *  - Multi-audio track selector via Media3 TrackSelectionOverride
 *  - Automatic resume position save every 5s + onPause + auto-watched on completion
 *  - Next Episode stream handoff for series
 */
public final class YouTubeStyledPlayerActivity extends Activity {
    private static final float[] SPEEDS = {0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 2.0f};

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final StremioClient client = new StremioClient();

    private ExoPlayer player;
    private LibraryStore libraryStore;
    private AddonStore addonStore;

    private String streamUrl;
    private String metaId;
    private String mediaType;
    private String videoId;
    private String title;
    private String poster;
    private String episodeLabel;
    private String nextVideoId;
    private boolean fullscreenLocked = true;

    private final Runnable progressSaver = new Runnable() {
        @Override
        public void run() {
            saveCurrentPosition();
            main.postDelayed(this, 5000L);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);

        libraryStore = new LibraryStore(this);
        addonStore = AddonStore.getInstance(this);

        streamUrl = getIntent().getStringExtra("stream_url");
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

        PlayerView playerView = new PlayerView(this);
        playerView.setShowSubtitleButton(true);
        root.addView(playerView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Floating Quick Toolbar matching YouTube Player actions
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.END);
        topBar.setPadding(16, 16, 16, 16);

        topBar.addView(overlayButton("Subs", v -> openSubtitleMenu()));
        topBar.addView(overlayButton("Audio", v -> openAudioMenu()));
        topBar.addView(overlayButton("Speed", v -> openSpeedMenu()));
        topBar.addView(overlayButton("Rotate", v -> toggleOrientation()));
        if (nextVideoId != null && !nextVideoId.isEmpty()) {
            topBar.addView(overlayButton("Next Ep", v -> launchNextEpisode()));
        }
        root.addView(topBar, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP
        ));

        setContentView(root);

        player = new ExoPlayer.Builder(this).build();
        playerView.setPlayer(player);
        loadMediaItem(streamUrl, null, videoId != null ? libraryStore.getPositionMs(videoId) : 0L);

        player.addListener(new Player.Listener() {
            @Override
            public void onPlayerError(PlaybackException error) {
                Toast.makeText(
                    YouTubeStyledPlayerActivity.this,
                    "Playback error: " + error.getErrorCodeName(),
                    Toast.LENGTH_LONG
                ).show();
            }

            @Override
            public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_ENDED && videoId != null) {
                    libraryStore.setWatched(videoId, true);
                    LibraryStore.ProgressItem done = buildProgressItem(0L, player.getDuration());
                    libraryStore.saveProgress(done);
                }
            }
        });

        GestureDetector detector = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onDoubleTap(MotionEvent e) {
                if (player == null) return false;
                boolean forward = e.getX() > (playerView.getWidth() / 2f);
                long target = player.getCurrentPosition() + (forward ? 10_000L : -10_000L);
                player.seekTo(Math.max(0L, target));
                return true;
            }
        });
        playerView.setOnTouchListener((v, ev) -> detector.onTouchEvent(ev));

        main.postDelayed(progressSaver, 5000L);
    }

    private void loadMediaItem(String url, String subUrl, long startMs) {
        if (player == null) return;
        MediaItem.Builder builder = new MediaItem.Builder().setUri(Uri.parse(url));
        if (subUrl != null && !subUrl.isEmpty()) {
            String mime = subUrl.toLowerCase().contains(".vtt") ? MimeTypes.TEXT_VTT : MimeTypes.APPLICATION_SUBRIP;
            MediaItem.SubtitleConfiguration sub = new MediaItem.SubtitleConfiguration.Builder(Uri.parse(subUrl))
                .setMimeType(mime)
                .setSelectionFlags(C.SELECTION_FLAG_DEFAULT)
                .build();
            builder.setSubtitleConfigurations(Collections.singletonList(sub));
        }
        player.setMediaItem(builder.build());
        if (startMs > 5000L) player.seekTo(startMs);
        player.prepare();
        player.play();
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
        List<Integer> trackIndices = new ArrayList<>();
        List<CharSequence> labels = new ArrayList<>();

        for (Tracks.Group g : player.getCurrentTracks().getGroups()) {
            if (g.getType() != C.TRACK_TYPE_AUDIO) continue;
            for (int i = 0; i < g.length; i++) {
                Format f = g.getTrackFormat(i);
                String name = (f.language != null ? f.language.toUpperCase() : "Track " + (i + 1))
                    + (f.label != null ? " · " + f.label : "");
                groups.add(g);
                trackIndices.add(i);
                labels.add(name);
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
                    player.getTrackSelectionParameters()
                        .buildUpon()
                        .setOverrideForType(new TrackSelectionOverride(groups.get(idx).getMediaTrackGroup(), trackIndices.get(idx)))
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
                StremioClient.Result<JsonObject> mRes = client.fetchManifest(url);
                if (mRes.data == null || !StremioClient.supportsResource(mRes.data, "subtitles")) continue;
                String addonName = mRes.data.has("name") ? mRes.data.get("name").getAsString() : "Subtitle addon";
                StremioClient.Result<List<StremioClient.SubtitleCandidate>> sRes =
                    client.fetchSubtitles(url, addonName, mediaType != null ? mediaType : "movie", videoId);
                if (sRes.data != null) found.addAll(sRes.data);
            }
            main.post(() -> {
                List<CharSequence> labels = new ArrayList<>();
                labels.add("Off");
                for (StremioClient.SubtitleCandidate sc : found) {
                    labels.add(sc.lang + " · " + sc.addonName);
                }
                new AlertDialog.Builder(this)
                    .setTitle("Subtitles")
                    .setItems(labels.toArray(new CharSequence[0]), (d, idx) -> {
                        if (player == null) return;
                        long pos = player.getCurrentPosition();
                        if (idx == 0) {
                            loadMediaItem(streamUrl, null, pos);
                        } else {
                            loadMediaItem(streamUrl, found.get(idx - 1).url, pos);
                        }
                    })
                    .show();
            });
        });
    }

    private void launchNextEpisode() {
        if (nextVideoId == null || nextVideoId.isEmpty()) return;
        Toast.makeText(this, "Loading next episode streams...", Toast.LENGTH_SHORT).show();
        final String targetId = nextVideoId;
        executor.execute(() -> {
            List<StremioClient.StreamCandidate> candidates = new ArrayList<>();
            for (String url : addonStore.getManifestUrls()) {
                StremioClient.Result<JsonObject> mRes = client.fetchManifest(url);
                if (mRes.data == null || !StremioClient.supportsResource(mRes.data, "stream")) continue;
                String addonName = mRes.data.has("name") ? mRes.data.get("name").getAsString() : "Addon";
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
                streamUrl = candidates.get(0).url;
                loadMediaItem(streamUrl, null, 0L);
            });
        });
    }

    private void toggleOrientation() {
        fullscreenLocked = !fullscreenLocked;
        setRequestedOrientation(fullscreenLocked
            ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
    }

    private Button overlayButton(String text, View.OnClickListener listener) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextColor(Color.WHITE);
        b.setBackgroundColor(Color.parseColor("#80000000"));
        b.setTextSize(12f);
        b.setOnClickListener(listener);
        return b;
    }

    private void saveCurrentPosition() {
        if (player == null || videoId == null) return;
        long pos = player.getCurrentPosition();
        long dur = player.getDuration();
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
        executor.shutdownNow();
        if (player != null) {
            player.release();
            player = null;
        }
    }
}
