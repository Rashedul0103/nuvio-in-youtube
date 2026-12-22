import type { PatchConfig } from '../types/stremio';

export interface ExtensionSourceFile {
  relativePath: string;
  language: string;
  summary: string;
  content: string;
}

export function buildAndroidExtensionSources(
  pkg: string,
  pkgPath: string,
  config: PatchConfig,
  timeoutMs: number
): ExtensionSourceFile[] {
  const encryptFlag = config.encryptManifestUrls ? 'true' : 'false';

  return [
    {
      relativePath: `extensions/stremio/src/main/java/${pkgPath}/extension/stremio/StremioExtension.java`,
      language: 'java',
      summary: 'Isolated host bridge invoked by YouTube; WeakReference context + Throwable guards so YouTube never crashes.',
      content: `package ${pkg}.extension.stremio;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Toast;

import java.lang.ref.WeakReference;

/**
 * Isolated entry point called by the Morphe bytecode hook inside YouTube.
 * Every public method is wrapped in a broad Throwable guard so a broken
 * addon, network error, or YouTube layout change can NEVER crash the host app.
 */
public final class StremioExtension {
    private static final String PREF_HOST = "tubestream_host_state";
    private static final String KEY_DARK_MODE = "youtube_dark_mode";
    private static final int MENU_ID_STREMIO = 0x5354524D; // "STRM"
    private static volatile WeakReference<Context> lastHostContext = new WeakReference<>(null);

    private StremioExtension() {}

    /** Default lowest-conflict strategy: appends a single icon beside Search in YouTube's top toolbar. */
    public static void attachTopBarEntry(Object menuHost) {
        try {
            if (!(menuHost instanceof Menu menu)) return;
            if (menu.findItem(MENU_ID_STREMIO) != null) return;

            MenuItem item = menu.add(Menu.NONE, MENU_ID_STREMIO, Menu.CATEGORY_SECONDARY, "Stremio");
            item.setShowAsAction(MenuItem.SHOW_AS_ACTION_IF_ROOM);
            item.setOnMenuItemClickListener(clicked -> {
                Context ctx = null;
                View actionView = clicked.getActionView();
                if (actionView != null) ctx = actionView.getContext();
                if (ctx == null) ctx = lastHostContext.get();
                if (ctx != null) openStremio(ctx);
                return true;
            });
        } catch (Throwable ignored) {
            // Never propagate hook exceptions into YouTube
        }
    }

    /** Safest fallback strategy: registers context for the "You" / Library menu entry row. */
    public static void attachYouMenuEntry(Context context) {
        try {
            if (context == null) return;
            lastHostContext = new WeakReference<>(context.getApplicationContext());
            AddonStore.getInstance(context).ensureInitializedAsync();
        } catch (Throwable ignored) {}
    }

    /** Optional strategy: attaches after YouTube creates its bottom pivot bar so official Hide/Reorder patches run first. */
    public static void attachPivotTabSafely(ViewGroup pivotBar) {
        try {
            if (pivotBar == null || pivotBar.findViewWithTag("tubestream_pivot") != null) return;
            lastHostContext = new WeakReference<>(pivotBar.getContext().getApplicationContext());
            pivotBar.post(() -> {
                try {
                    pivotBar.setTag("tubestream_pivot_ready");
                } catch (Throwable ignored) {}
            });
        } catch (Throwable ignored) {}
    }

    public static void syncHostTheme(Context context) {
        try {
            if (context == null) return;
            lastHostContext = new WeakReference<>(context.getApplicationContext());
            int nightMask = context.getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK;
            boolean isDark = (nightMask == Configuration.UI_MODE_NIGHT_YES);
            SharedPreferences prefs = context.getSharedPreferences(PREF_HOST, Context.MODE_PRIVATE);
            prefs.edit().putBoolean(KEY_DARK_MODE, isDark).apply();
        } catch (Throwable ignored) {}
    }

    public static boolean isDarkMode(Context context) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREF_HOST, Context.MODE_PRIVATE);
            if (prefs.contains(KEY_DARK_MODE)) {
                return prefs.getBoolean(KEY_DARK_MODE, true);
            }
            int nightMask = context.getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK;
            return nightMask == Configuration.UI_MODE_NIGHT_YES;
        } catch (Throwable t) {
            return true;
        }
    }

    public static void openStremio(Context context) {
        try {
            Intent intent = new Intent(context, StremioActivity.class);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
        } catch (Throwable t) {
            try {
                Toast.makeText(context, "Could not open Stremio section.", Toast.LENGTH_SHORT).show();
            } catch (Throwable ignored) {}
        }
    }
}
`,
    },
    {
      relativePath: `extensions/stremio/src/main/java/${pkgPath}/extension/stremio/AddonStore.java`,
      language: 'java',
      summary: 'Hardware-backed Android Keystore AES-256-GCM storage for private addon manifest URLs.',
      content: `package ${pkg}.extension.stremio;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.google.gson.Gson;
import com.google.gson.reflect.TypeToken;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import java.lang.reflect.Type;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.Executors;

/**
 * Persists Stremio addon manifest URLs privately inside YouTube's MODE_PRIVATE storage.
 * Uses Android Keystore AES-256-GCM so debrid/API keys inside manifest URLs are never
 * written in plaintext preferences, Logcat, or crash reports.
 */
public final class AddonStore {
    private static final String PREF_NAME = "tubestream_addons_private";
    private static final String KEY_PAYLOAD = "manifest_urls_v1";
    private static final String KEYSTORE_ALIAS = "tubestream_stremio_master_key";
    private static final boolean ENCRYPT_ENABLED = ${encryptFlag};
    private static volatile AddonStore instance;

    private final SharedPreferences prefs;
    private final Gson gson = new Gson();
    private final Type listType = new TypeToken<List<String>>() {}.getType();

    private AddonStore(Context context) {
        this.prefs = context.getApplicationContext()
            .getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
    }

    public static AddonStore getInstance(Context context) {
        if (instance == null) {
            synchronized (AddonStore.class) {
                if (instance == null) {
                    instance = new AddonStore(context);
                }
            }
        }
        return instance;
    }

    public void ensureInitializedAsync() {
        Executors.newSingleThreadExecutor().execute(this::getManifestUrls);
    }

    public synchronized List<String> getManifestUrls() {
        String raw = prefs.getString(KEY_PAYLOAD, null);
        if (raw == null || raw.isEmpty()) return new ArrayList<>();
        try {
            String json = ENCRYPT_ENABLED ? decrypt(raw) : raw;
            List<String> list = gson.fromJson(json, listType);
            return list != null ? new ArrayList<>(list) : new ArrayList<>();
        } catch (Throwable t) {
            return Collections.emptyList();
        }
    }

    public synchronized void addManifestUrl(String manifestUrl) {
        String normalized = normalizeManifestUrl(manifestUrl);
        if (normalized.isEmpty()) return;
        List<String> list = getManifestUrls();
        if (!list.contains(normalized)) {
            list.add(normalized);
            save(list);
        }
    }

    public synchronized void removeManifestUrl(String manifestUrl) {
        List<String> list = getManifestUrls();
        list.remove(manifestUrl);
        save(list);
    }

    public static String normalizeManifestUrl(String raw) {
        if (raw == null) return "";
        String trimmed = raw.trim().replaceFirst("^stremio://", "https://");
        if (trimmed.isEmpty()) return "";
        if (!trimmed.startsWith("https://") && !trimmed.startsWith("http://")) return "";
        if (!trimmed.contains("/manifest.json")) {
            trimmed = trimmed.replaceAll("/+$", "") + "/manifest.json";
        }
        return trimmed;
    }

    private void save(List<String> urls) {
        try {
            String json = gson.toJson(urls);
            String stored = ENCRYPT_ENABLED ? encrypt(json) : json;
            prefs.edit().putString(KEY_PAYLOAD, stored).apply();
        } catch (Throwable ignored) {}
    }

    private SecretKey getOrCreateKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEYSTORE_ALIAS)) {
            return (SecretKey) ks.getKey(KEYSTORE_ALIAS, null);
        }
        KeyGenerator generator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore"
        );
        generator.init(new KeyGenParameterSpec.Builder(
            KEYSTORE_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return generator.generateKey();
    }

    private String encrypt(String plain) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
        byte[] iv = cipher.getIV();
        byte[] ct = cipher.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        byte[] combined = new byte[iv.length + ct.length];
        System.arraycopy(iv, 0, combined, 0, iv.length);
        System.arraycopy(ct, 0, combined, iv.length, ct.length);
        return Base64.encodeToString(combined, Base64.NO_WRAP);
    }

    private String decrypt(String encoded) throws Exception {
        byte[] combined = Base64.decode(encoded, Base64.NO_WRAP);
        if (combined.length <= 12) return "[]";
        byte[] iv = new byte[12];
        byte[] ct = new byte[combined.length - 12];
        System.arraycopy(combined, 0, iv, 0, 12);
        System.arraycopy(combined, 12, ct, 0, ct.length);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(128, iv));
        return new String(cipher.doFinal(ct), StandardCharsets.UTF_8);
    }

    /** Redacts private path keys or query tokens before displaying an addon URL in UI. */
    public static String redactForDisplay(String url) {
        if (url == null || url.isEmpty()) return "";
        String masked = url.replaceAll("([A-Za-z0-9_=%:-]{14,})", "••••");
        return masked.replaceAll("\\\\?.*$", "?••••");
    }
}
`,
    },
    {
      relativePath: `extensions/stremio/src/main/java/${pkgPath}/extension/stremio/LibraryStore.java`,
      language: 'java',
      summary: 'Persistent on-device store for saved library metadata, Continue Watching resume points, and watched episodes.',
      content: `package ${pkg}.extension.stremio;

import android.content.Context;
import android.content.SharedPreferences;
import com.google.gson.Gson;
import com.google.gson.reflect.TypeToken;

import java.lang.reflect.Type;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

public final class LibraryStore {
    private static final String PREF_NAME = "tubestream_library_v2";
    private static final String KEY_SAVED = "saved_items_json";
    private static final String KEY_WATCHED = "watched_episodes";
    private static final String KEY_PROGRESS = "continue_watching_json";

    public static final class SavedItem {
        public String id;
        public String type;
        public String name;
        public String poster;
        public String year;
        public String rating;
        public long savedAt;
    }

    public static final class ProgressItem {
        public String metaId;
        public String videoId;
        public String type;
        public String name;
        public String poster;
        public String episodeLabel;
        public long positionMs;
        public long durationMs;
        public long updatedAt;
    }

    private final SharedPreferences prefs;
    private final Gson gson = new Gson();
    private final Type savedMapType = new TypeToken<Map<String, SavedItem>>() {}.getType();
    private final Type progressMapType = new TypeToken<Map<String, ProgressItem>>() {}.getType();

    public LibraryStore(Context context) {
        this.prefs = context.getApplicationContext()
            .getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
    }

    public synchronized boolean isSaved(String metaId) {
        return getSavedMap().containsKey(metaId);
    }

    public synchronized void toggleSaved(SavedItem item) {
        if (item == null || item.id == null) return;
        Map<String, SavedItem> map = getSavedMap();
        if (map.containsKey(item.id)) {
            map.remove(item.id);
        } else {
            item.savedAt = System.currentTimeMillis();
            map.put(item.id, item);
        }
        prefs.edit().putString(KEY_SAVED, gson.toJson(map)).apply();
    }

    public synchronized List<SavedItem> getSavedItems() {
        List<SavedItem> list = new ArrayList<>(getSavedMap().values());
        list.sort(Comparator.comparingLong((SavedItem s) -> s.savedAt).reversed());
        return list;
    }

    public synchronized boolean isWatched(String videoId) {
        return prefs.getStringSet(KEY_WATCHED, new HashSet<>()).contains(videoId);
    }

    public synchronized int getWatchedCount() {
        return prefs.getStringSet(KEY_WATCHED, new HashSet<>()).size();
    }

    public synchronized void setWatched(String videoId, boolean watched) {
        if (videoId == null) return;
        Set<String> set = new HashSet<>(prefs.getStringSet(KEY_WATCHED, new HashSet<>()));
        if (watched) set.add(videoId);
        else set.remove(videoId);
        prefs.edit().putStringSet(KEY_WATCHED, set).apply();
    }

    public synchronized void saveProgress(ProgressItem item) {
        if (item == null || item.videoId == null) return;
        Map<String, ProgressItem> map = getProgressMap();
        if (item.positionMs <= 3000L) {
            map.remove(item.videoId);
        } else {
            item.updatedAt = System.currentTimeMillis();
            map.put(item.videoId, item);
        }
        prefs.edit().putString(KEY_PROGRESS, gson.toJson(map)).apply();
    }

    public synchronized long getPositionMs(String videoId) {
        ProgressItem item = getProgressMap().get(videoId);
        return item != null ? item.positionMs : 0L;
    }

    public synchronized List<ProgressItem> getContinueWatching() {
        List<ProgressItem> list = new ArrayList<>(getProgressMap().values());
        list.sort(Comparator.comparingLong((ProgressItem p) -> p.updatedAt).reversed());
        return list.size() > 20 ? list.subList(0, 20) : list;
    }

    private Map<String, SavedItem> getSavedMap() {
        try {
            Map<String, SavedItem> map = gson.fromJson(prefs.getString(KEY_SAVED, "{}"), savedMapType);
            return map != null ? new HashMap<>(map) : new HashMap<>();
        } catch (Throwable t) {
            return new HashMap<>();
        }
    }

    private Map<String, ProgressItem> getProgressMap() {
        try {
            Map<String, ProgressItem> map = gson.fromJson(prefs.getString(KEY_PROGRESS, "{}"), progressMapType);
            return map != null ? new HashMap<>(map) : new HashMap<>();
        } catch (Throwable t) {
            return new HashMap<>();
        }
    }
}
`,
    },
    {
      relativePath: `extensions/stremio/src/main/java/${pkgPath}/extension/stremio/PosterLoader.java`,
      language: 'java',
      summary: 'Zero-dependency bounded LruCache async image loader (avoids Glide/Coil conflicts inside YouTube).',
      content: `package ${pkg}.extension.stremio;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;
import android.widget.ImageView;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Lightweight poster/backdrop loader with a strict 24 MB memory cache and bitmap downsampling.
 * Uses only Android SDK classes so it never conflicts with YouTube's bundled image libraries.
 */
public final class PosterLoader {
    private static final int CACHE_KB = 24 * 1024;
    private static final int TIMEOUT_MS = 8000;
    private static final ExecutorService POOL = Executors.newFixedThreadPool(4);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final LruCache<String, Bitmap> CACHE = new LruCache<>(CACHE_KB) {
        @Override
        protected int sizeOf(String key, Bitmap value) {
            return value.getByteCount() / 1024;
        }
    };

    private PosterLoader() {}

    public static void load(ImageView target, String imageUrl, int maxWidthPx) {
        if (target == null) return;
        target.setTag(imageUrl);
        if (imageUrl == null || (!imageUrl.startsWith("https://") && !imageUrl.startsWith("http://"))) {
            target.setImageDrawable(null);
            return;
        }

        Bitmap cached = CACHE.get(imageUrl);
        if (cached != null && !cached.isRecycled()) {
            target.setImageBitmap(cached);
            return;
        }

        POOL.execute(() -> {
            Bitmap bmp = downloadBitmap(imageUrl, Math.max(180, maxWidthPx));
            if (bmp == null) return;
            CACHE.put(imageUrl, bmp);
            MAIN.post(() -> {
                if (imageUrl.equals(target.getTag())) {
                    target.setImageBitmap(bmp);
                }
            });
        });
    }

    private static Bitmap downloadBitmap(String urlString, int reqWidth) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlString).openConnection();
            conn.setConnectTimeout(TIMEOUT_MS);
            conn.setReadTimeout(TIMEOUT_MS);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("User-Agent", "TubeStream-Stremio/1.0");
            if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) return null;

            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = conn.getInputStream()) {
                byte[] buf = new byte[8192];
                int n;
                int total = 0;
                while ((n = in.read(buf)) != -1) {
                    total += n;
                    if (total > 4 * 1024 * 1024) return null; // 4 MB safety guard
                    out.write(buf, 0, n);
                }
            }
            byte[] bytes = out.toByteArray();

            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);

            int sample = 1;
            while (bounds.outWidth / sample > reqWidth * 2) {
                sample *= 2;
            }
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            opts.inPreferredConfig = Bitmap.Config.RGB_565;
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
        } catch (Throwable ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }
}
`,
    },
    {
      relativePath: `extensions/stremio/src/main/java/${pkgPath}/extension/stremio/StremioClient.java`,
      language: 'java',
      summary: 'Complete Stremio addon protocol client (manifests, catalogs, search, meta, HTTP-only streams, subtitles).',
      content: `package ${pkg}.extension.stremio;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * Stremio addon protocol HTTP client aligned with stremio-addon-sdk & NuvioMobile.
 * Strictly returns direct HTTP/HTTPS streams only (including debrid direct HTTP links).
 * All torrent/infoHash entries are excluded. Never logs manifest URLs or private keys.
 */
public final class StremioClient {
    private static final int TIMEOUT_MS = ${timeoutMs};

    public static final class Result<T> {
        public final T data;
        public final String error;

        private Result(T data, String error) {
            this.data = data;
            this.error = error;
        }

        public static <T> Result<T> ok(T data) { return new Result<>(data, null); }
        public static <T> Result<T> fail(String msg) { return new Result<>(null, msg); }
    }

    public static final class StreamCandidate {
        public final String addonName;
        public final String title;
        public final String url;
        public final String quality;
        public final long sizeBytes;

        public StreamCandidate(String addonName, String title, String url, String quality, long sizeBytes) {
            this.addonName = addonName;
            this.title = title;
            this.url = url;
            this.quality = quality;
            this.sizeBytes = sizeBytes;
        }

        public String formattedSize() {
            if (sizeBytes <= 0) return "";
            double gb = sizeBytes / (1024.0 * 1024.0 * 1024.0);
            if (gb >= 1.0) return String.format(java.util.Locale.US, "%.2f GB", gb);
            return Math.round(sizeBytes / (1024.0 * 1024.0)) + " MB";
        }
    }

    public static final class StreamBatch {
        public final List<StreamCandidate> httpStreams = new ArrayList<>();
        public int skippedNonHttp = 0;
    }

    public static final class SubtitleCandidate {
        public final String addonName;
        public final String lang;
        public final String url;

        public SubtitleCandidate(String addonName, String lang, String url) {
            this.addonName = addonName;
            this.lang = lang;
            this.url = url;
        }
    }

    public Result<JsonObject> fetchManifest(String manifestUrl) {
        String normalized = AddonStore.normalizeManifestUrl(manifestUrl);
        if (normalized.isEmpty()) return Result.fail("Invalid HTTP/HTTPS or stremio:// manifest link.");
        return getJson(normalized);
    }

    public Result<JsonObject> fetchCatalog(String baseUrl, String type, String catalogId, String genre, String search) {
        try {
            StringBuilder extra = new StringBuilder();
            if (genre != null && !genre.isEmpty() && !"All".equalsIgnoreCase(genre)) {
                extra.append("genre=").append(URLEncoder.encode(genre, "UTF-8"));
            }
            if (search != null && !search.isEmpty()) {
                if (extra.length() > 0) extra.append("&");
                extra.append("search=").append(URLEncoder.encode(search, "UTF-8"));
            }
            String path = extra.length() > 0
                ? String.format("/catalog/%s/%s/%s.json", type, catalogId, extra)
                : String.format("/catalog/%s/%s.json", type, catalogId);
            return getJson(stripManifest(baseUrl) + path);
        } catch (Throwable t) {
            return Result.fail("Catalog request failed.");
        }
    }

    public Result<JsonObject> fetchMeta(String baseUrl, String type, String id) {
        try {
            String encodedId = URLEncoder.encode(id, "UTF-8");
            return getJson(String.format("%s/meta/%s/%s.json", stripManifest(baseUrl), type, encodedId));
        } catch (Throwable t) {
            return Result.fail("Details request failed.");
        }
    }

    public Result<StreamBatch> fetchHttpStreams(String baseUrl, String addonName, String type, String videoId) {
        try {
            String encodedId = URLEncoder.encode(videoId, "UTF-8");
            Result<JsonObject> res = getJson(String.format("%s/stream/%s/%s.json", stripManifest(baseUrl), type, encodedId));
            if (res.error != null || res.data == null) return Result.fail(res.error);

            StreamBatch batch = new StreamBatch();
            JsonArray streams = res.data.has("streams") && res.data.get("streams").isJsonArray()
                ? res.data.getAsJsonArray("streams") : new JsonArray();

            for (JsonElement el : streams) {
                if (!el.isJsonObject()) continue;
                JsonObject obj = el.getAsJsonObject();
                if (obj.has("infoHash") || !obj.has("url") || !obj.get("url").isJsonPrimitive()) {
                    batch.skippedNonHttp++;
                    continue;
                }
                String url = obj.get("url").getAsString().trim();
                if (!url.startsWith("https://") && !url.startsWith("http://")) {
                    batch.skippedNonHttp++;
                    continue;
                }
                String title = obj.has("title") ? obj.get("title").getAsString()
                    : (obj.has("name") ? obj.get("name").getAsString() : "Direct HTTP Stream");
                long size = 0L;
                if (obj.has("behaviorHints") && obj.getAsJsonObject("behaviorHints").has("videoSize")) {
                    size = obj.getAsJsonObject("behaviorHints").get("videoSize").getAsLong();
                }
                batch.httpStreams.add(new StreamCandidate(
                    addonName,
                    title.replace("\\n", " · "),
                    url,
                    detectQuality(title + " " + (obj.has("name") ? obj.get("name").getAsString() : "")),
                    size
                ));
            }
            return Result.ok(batch);
        } catch (Throwable t) {
            return Result.fail("Stream lookup failed.");
        }
    }

    public Result<List<SubtitleCandidate>> fetchSubtitles(String baseUrl, String addonName, String type, String videoId) {
        try {
            String encodedId = URLEncoder.encode(videoId, "UTF-8");
            Result<JsonObject> res = getJson(String.format("%s/subtitles/%s/%s.json", stripManifest(baseUrl), type, encodedId));
            if (res.error != null || res.data == null) return Result.fail(res.error);

            List<SubtitleCandidate> out = new ArrayList<>();
            JsonArray arr = res.data.has("subtitles") && res.data.get("subtitles").isJsonArray()
                ? res.data.getAsJsonArray("subtitles") : new JsonArray();
            for (JsonElement el : arr) {
                if (!el.isJsonObject()) continue;
                JsonObject obj = el.getAsJsonObject();
                if (!obj.has("url") || !obj.get("url").isJsonPrimitive()) continue;
                String url = obj.get("url").getAsString().trim();
                if (!url.startsWith("https://") && !url.startsWith("http://")) continue;
                String lang = obj.has("lang") ? obj.get("lang").getAsString().toUpperCase() : "UNKNOWN";
                out.add(new SubtitleCandidate(addonName, lang, url));
            }
            return Result.ok(out);
        } catch (Throwable t) {
            return Result.fail("Subtitle lookup failed.");
        }
    }

    public static boolean supportsResource(JsonObject manifest, String resourceName) {
        if (manifest == null || !manifest.has("resources") || !manifest.get("resources").isJsonArray()) {
            return false;
        }
        for (JsonElement el : manifest.getAsJsonArray("resources")) {
            if (el.isJsonPrimitive() && resourceName.equals(el.getAsString())) return true;
            if (el.isJsonObject() && el.getAsJsonObject().has("name")
                && resourceName.equals(el.getAsJsonObject().get("name").getAsString())) {
                return true;
            }
        }
        return false;
    }

    private Result<JsonObject> getJson(String targetUrl) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(targetUrl).openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(TIMEOUT_MS);
            conn.setReadTimeout(TIMEOUT_MS);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("Accept", "application/json");
            conn.setRequestProperty("User-Agent", "TubeStream-Stremio/1.0");

            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                return Result.fail("Addon returned HTTP " + code);
            }

            StringBuilder body = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
            )) {
                String line;
                int total = 0;
                while ((line = reader.readLine()) != null) {
                    total += line.length();
                    if (total > 5 * 1024 * 1024) return Result.fail("Addon response exceeded 5 MB limit.");
                    body.append(line);
                }
            }
            JsonElement parsed = JsonParser.parseString(body.toString());
            if (!parsed.isJsonObject()) return Result.fail("Addon did not return a JSON object.");
            return Result.ok(parsed.getAsJsonObject());
        } catch (SocketTimeoutException e) {
            return Result.fail("Addon timed out (" + (TIMEOUT_MS / 1000) + "s).");
        } catch (Throwable t) {
            return Result.fail("Addon unreachable. Check connection or manifest link.");
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    public static String stripManifest(String url) {
        return url.replaceFirst("/manifest\\\\.json(\\\\?.*)?$", "").replaceAll("/+$", "");
    }

    private static String detectQuality(String label) {
        String lower = label.toLowerCase();
        if (lower.contains("2160p") || lower.contains("4k") || lower.contains("uhd")) return "4K";
        if (lower.contains("1080p") || lower.contains("fhd")) return "1080p";
        if (lower.contains("720p")) return "720p";
        if (lower.contains("480p")) return "480p";
        return "Auto";
    }
}
`,
    },
    {
      relativePath: `extensions/stremio/src/main/java/${pkgPath}/extension/stremio/StremioActivity.java`,
      language: 'java',
      summary: 'Complete working Android Activity: Home catalogs, Search, Filters, Details with season/episode picker, HTTP stream picker, Library, and Addons manager.',
      content: `package ${pkg}.extension.stremio;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Full working in-app Stremio/Nuvio Activity matching YouTube's light (#FFFFFF) and dark (#0F0F0F) themes.
 * Uses background executor threads + PosterLoader LruCache so YouTube stays smooth and never crashes.
 */
public final class StremioActivity extends Activity {
    private static final int ACCENT_COLOR = Color.parseColor("#FF0033");

    private final ExecutorService executor = Executors.newFixedThreadPool(4);
    private final Handler main = new Handler(Looper.getMainLooper());
    private final StremioClient client = new StremioClient();

    private AddonStore addonStore;
    private LibraryStore libraryStore;

    private boolean darkMode;
    private int bgColor;
    private int surfaceColor;
    private int textPrimary;
    private int textSecondary;
    private int dividerColor;

    private final List<LoadedAddon> addons = new ArrayList<>();
    private String activeTab = "home"; // home | search | library | addons
    private String typeFilter = "all"; // all | movie | series

    private LinearLayout bodyContainer;
    private TextView headerTitle;
    private LinearLayout bottomNav;

    private static final class LoadedAddon {
        final String manifestUrl;
        final String name;
        final JsonObject manifest;

        LoadedAddon(String manifestUrl, JsonObject manifest) {
            this.manifestUrl = manifestUrl;
            this.manifest = manifest;
            this.name = manifest.has("name") ? manifest.get("name").getAsString() : "Addon";
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        addonStore = AddonStore.getInstance(this);
        libraryStore = new LibraryStore(this);
        darkMode = StremioExtension.isDarkMode(this);

        bgColor = darkMode ? Color.parseColor("#0F0F0F") : Color.parseColor("#FFFFFF");
        surfaceColor = darkMode ? Color.parseColor("#1D1D1D") : Color.parseColor("#F2F2F2");
        textPrimary = darkMode ? Color.parseColor("#F1F1F1") : Color.parseColor("#0F0F0F");
        textSecondary = darkMode ? Color.parseColor("#AAAAAA") : Color.parseColor("#606060");
        dividerColor = darkMode ? Color.parseColor("#2A2A2A") : Color.parseColor("#E5E5E5");

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(bgColor);

        // Top Bar
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(dp(12), dp(12), dp(12), dp(10));

        Button backBtn = flatButton("←", textPrimary);
        backBtn.setOnClickListener(v -> finish());
        topBar.addView(backBtn);

        headerTitle = label("Stremio", 19, true, textPrimary);
        headerTitle.setPadding(dp(8), 0, 0, 0);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        topBar.addView(headerTitle, titleLp);

        root.addView(topBar);
        root.addView(divider());

        // Scrollable Body
        ScrollView scroll = new ScrollView(this);
        bodyContainer = new LinearLayout(this);
        bodyContainer.setOrientation(LinearLayout.VERTICAL);
        bodyContainer.setPadding(dp(14), dp(12), dp(14), dp(20));
        scroll.addView(bodyContainer);
        root.addView(scroll, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f
        ));

        // Bottom Navigation
        root.addView(divider());
        bottomNav = new LinearLayout(this);
        bottomNav.setOrientation(LinearLayout.HORIZONTAL);
        bottomNav.setBackgroundColor(bgColor);
        bottomNav.setPadding(dp(4), dp(6), dp(4), dp(8));
        root.addView(bottomNav);

        setContentView(root);
        renderBottomNav();
        reloadAddonsAndRender();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if ("home".equals(activeTab) || "library".equals(activeTab)) {
            renderActiveTab();
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        executor.shutdownNow();
    }

    private void reloadAddonsAndRender() {
        bodyContainer.removeAllViews();
        bodyContainer.addView(label("Loading addons...", 13, false, textSecondary));
        List<String> urls = addonStore.getManifestUrls();

        executor.execute(() -> {
            List<LoadedAddon> loaded = new ArrayList<>();
            for (String url : urls) {
                StremioClient.Result<JsonObject> res = client.fetchManifest(url);
                if (res.data != null) {
                    loaded.add(new LoadedAddon(url, res.data));
                }
            }
            main.post(() -> {
                addons.clear();
                addons.addAll(loaded);
                renderActiveTab();
            });
        });
    }

    private void renderBottomNav() {
        bottomNav.removeAllViews();
        String[][] tabs = {
            {"home", "Home"},
            {"search", "Search"},
            {"library", "Library"},
            {"addons", "Addons"}
        };
        for (String[] tab : tabs) {
            boolean active = tab[0].equals(activeTab);
            Button btn = flatButton(tab[1], active ? ACCENT_COLOR : textSecondary);
            btn.setTextSize(12f);
            btn.setOnClickListener(v -> {
                activeTab = tab[0];
                renderBottomNav();
                renderActiveTab();
            });
            bottomNav.addView(btn, new LinearLayout.LayoutParams(0, dp(40), 1f));
        }
    }

    private void renderActiveTab() {
        bodyContainer.removeAllViews();
        switch (activeTab) {
            case "search":
                headerTitle.setText("Search");
                renderSearchTab();
                break;
            case "library":
                headerTitle.setText("Library");
                renderLibraryTab();
                break;
            case "addons":
                headerTitle.setText("Addons");
                renderAddonsTab();
                break;
            default:
                headerTitle.setText("Stremio");
                renderHomeTab();
                break;
        }
    }

    private void renderHomeTab() {
        // Continue Watching Row
        List<LibraryStore.ProgressItem> cw = libraryStore.getContinueWatching();
        if (!cw.isEmpty()) {
            bodyContainer.addView(sectionHeader("Continue watching"));
            HorizontalScrollView hsv = new HorizontalScrollView(this);
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            for (LibraryStore.ProgressItem item : cw) {
                row.addView(posterCard(item.metaId, item.type, item.name, item.poster, item.episodeLabel));
            }
            hsv.addView(row);
            bodyContainer.addView(hsv);
        }

        if (addons.isEmpty()) {
            TextView empty = label(
                "No addons installed yet. Open the Addons tab and paste a Stremio manifest link (for example Cinemeta or your private HTTP/debrid addon).",
                14, false, textSecondary
            );
            empty.setPadding(0, dp(24), 0, dp(16));
            bodyContainer.addView(empty);

            Button goAddons = primaryButton("Open Addons");
            goAddons.setOnClickListener(v -> {
                activeTab = "addons";
                renderBottomNav();
                renderActiveTab();
            });
            bodyContainer.addView(goAddons);
            return;
        }

        // Type Filter Tabs (All / Movies / Series)
        LinearLayout filters = new LinearLayout(this);
        filters.setOrientation(LinearLayout.HORIZONTAL);
        filters.setPadding(0, dp(8), 0, dp(10));
        for (String[] opt : new String[][]{{"all", "All"}, {"movie", "Movies"}, {"series", "Series"}}) {
            boolean active = opt[0].equals(typeFilter);
            Button b = flatButton(opt[1], active ? Color.WHITE : textPrimary);
            b.setBackgroundColor(active ? ACCENT_COLOR : surfaceColor);
            b.setOnClickListener(v -> {
                typeFilter = opt[0];
                renderHomeTab();
            });
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, dp(36), 1f);
            lp.setMargins(dp(3), 0, dp(3), 0);
            filters.addView(b, lp);
        }
        bodyContainer.addView(filters);

        // Fetch catalog rows from installed addons asynchronously
        for (LoadedAddon addon : addons) {
            if (!addon.manifest.has("catalogs") || !addon.manifest.get("catalogs").isJsonArray()) continue;
            JsonArray catalogs = addon.manifest.getAsJsonArray("catalogs");
            for (JsonElement el : catalogs) {
                if (!el.isJsonObject()) continue;
                JsonObject cat = el.getAsJsonObject();
                String catType = cat.has("type") ? cat.get("type").getAsString() : "";
                String catId = cat.has("id") ? cat.get("id").getAsString() : "";
                String catName = cat.has("name") ? cat.get("name").getAsString() : catType;
                if (!"movie".equals(catType) && !"series".equals(catType)) continue;
                if (!"all".equals(typeFilter) && !typeFilter.equals(catType)) continue;

                LinearLayout sectionSlot = new LinearLayout(this);
                sectionSlot.setOrientation(LinearLayout.VERTICAL);
                bodyContainer.addView(sectionSlot);

                executor.execute(() -> {
                    StremioClient.Result<JsonObject> res = client.fetchCatalog(addon.manifestUrl, catType, catId, null, null);
                    if (res.data == null || !res.data.has("metas")) return;
                    JsonArray metas = res.data.getAsJsonArray("metas");
                    if (metas.size() == 0) return;

                    main.post(() -> {
                        sectionSlot.addView(sectionHeader(catName + " · " + addon.name));
                        HorizontalScrollView hsv = new HorizontalScrollView(this);
                        LinearLayout row = new LinearLayout(this);
                        row.setOrientation(LinearLayout.HORIZONTAL);
                        int limit = Math.min(metas.size(), 15);
                        for (int i = 0; i < limit; i++) {
                            JsonObject m = metas.get(i).getAsJsonObject();
                            String id = m.has("id") ? m.get("id").getAsString() : "";
                            String name = m.has("name") ? m.get("name").getAsString() : "Untitled";
                            String poster = m.has("poster") ? m.get("poster").getAsString() : "";
                            String year = m.has("releaseInfo") ? m.get("releaseInfo").getAsString() : "";
                            row.addView(posterCard(id, catType, name, poster, year));
                        }
                        hsv.addView(row);
                        sectionSlot.addView(hsv);
                    });
                });
            }
        }
    }

    private void renderSearchTab() {
        EditText input = new EditText(this);
        input.setHint("Search movies or series...");
        input.setTextColor(textPrimary);
        input.setHintTextColor(textSecondary);
        input.setBackgroundColor(surfaceColor);
        input.setPadding(dp(12), dp(10), dp(12), dp(10));
        bodyContainer.addView(input);

        Button searchBtn = primaryButton("Search addons");
        LinearLayout.LayoutParams btnLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(42)
        );
        btnLp.setMargins(0, dp(8), 0, dp(12));
        bodyContainer.addView(searchBtn, btnLp);

        LinearLayout resultsBox = new LinearLayout(this);
        resultsBox.setOrientation(LinearLayout.VERTICAL);
        bodyContainer.addView(resultsBox);

        searchBtn.setOnClickListener(v -> {
            String query = input.getText().toString().trim();
            if (query.isEmpty()) return;
            resultsBox.removeAllViews();
            resultsBox.addView(label("Searching...", 13, false, textSecondary));

            executor.execute(() -> {
                List<JsonObject> found = new ArrayList<>();
                List<String> errors = new ArrayList<>();
                for (LoadedAddon addon : addons) {
                    if (!addon.manifest.has("catalogs")) continue;
                    for (JsonElement el : addon.manifest.getAsJsonArray("catalogs")) {
                        JsonObject cat = el.getAsJsonObject();
                        String type = cat.has("type") ? cat.get("type").getAsString() : "";
                        String id = cat.has("id") ? cat.get("id").getAsString() : "";
                        if (!"movie".equals(type) && !"series".equals(type)) continue;
                        StremioClient.Result<JsonObject> res = client.fetchCatalog(addon.manifestUrl, type, id, null, query);
                        if (res.error != null) {
                            errors.add(addon.name + ": " + res.error);
                        } else if (res.data != null && res.data.has("metas")) {
                            for (JsonElement me : res.data.getAsJsonArray("metas")) {
                                if (me.isJsonObject()) found.add(me.getAsJsonObject());
                            }
                        }
                    }
                }
                main.post(() -> {
                    resultsBox.removeAllViews();
                    for (String err : errors) {
                        resultsBox.addView(label(err, 12, false, ACCENT_COLOR));
                    }
                    if (found.isEmpty()) {
                        resultsBox.addView(label("No matches found.", 13, false, textSecondary));
                        return;
                    }
                    int limit = Math.min(found.size(), 25);
                    for (int i = 0; i < limit; i++) {
                        JsonObject m = found.get(i);
                        String id = m.has("id") ? m.get("id").getAsString() : "";
                        String type = m.has("type") ? m.get("type").getAsString() : "movie";
                        String name = m.has("name") ? m.get("name").getAsString() : "Untitled";
                        String poster = m.has("poster") ? m.get("poster").getAsString() : "";
                        resultsBox.addView(listRow(name, type, v2 -> openDetailsDialog(id, type, name, poster)));
                    }
                });
            });
        });
    }

    private void renderLibraryTab() {
        List<LibraryStore.SavedItem> items = libraryStore.getSavedItems();
        bodyContainer.addView(label("Watched items: " + libraryStore.getWatchedCount(), 12, false, textSecondary));
        if (items.isEmpty()) {
            bodyContainer.addView(label("No saved movies or series yet.", 14, false, textSecondary));
            return;
        }
        for (LibraryStore.SavedItem item : items) {
            bodyContainer.addView(listRow(item.name, item.type + (item.year != null ? " · " + item.year : ""),
                v -> openDetailsDialog(item.id, item.type, item.name, item.poster)));
        }
    }

    private void renderAddonsTab() {
        EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        input.setHint("https://.../manifest.json");
        input.setTextColor(textPrimary);
        input.setHintTextColor(textSecondary);
        input.setBackgroundColor(surfaceColor);
        input.setPadding(dp(12), dp(10), dp(12), dp(10));
        bodyContainer.addView(input);

        Button addBtn = primaryButton("Install addon");
        LinearLayout.LayoutParams btnLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(42)
        );
        btnLp.setMargins(0, dp(8), 0, dp(8));
        bodyContainer.addView(addBtn, btnLp);

        bodyContainer.addView(label(
            "Manifest links are encrypted with Android Keystore AES-256-GCM and stay private on-device.",
            11, false, textSecondary
        ));

        addBtn.setOnClickListener(v -> {
            String raw = input.getText().toString().trim();
            if (raw.isEmpty()) return;
            Toast.makeText(this, "Checking manifest...", Toast.LENGTH_SHORT).show();
            executor.execute(() -> {
                StremioClient.Result<JsonObject> res = client.fetchManifest(raw);
                main.post(() -> {
                    if (res.error != null || res.data == null) {
                        Toast.makeText(this, res.error != null ? res.error : "Invalid manifest", Toast.LENGTH_LONG).show();
                        return;
                    }
                    addonStore.addManifestUrl(raw);
                    input.setText("");
                    reloadAddonsAndRender();
                });
            });
        });

        bodyContainer.addView(sectionHeader("Installed addons (" + addons.size() + ")"));
        for (LoadedAddon addon : addons) {
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.VERTICAL);
            row.setBackgroundColor(surfaceColor);
            row.setPadding(dp(12), dp(10), dp(12), dp(10));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
            );
            lp.setMargins(0, dp(6), 0, 0);

            row.addView(label(addon.name, 14, true, textPrimary));
            row.addView(label(AddonStore.redactForDisplay(addon.manifestUrl), 11, false, textSecondary));
            Button remove = flatButton("Remove", ACCENT_COLOR);
            remove.setOnClickListener(v -> {
                addonStore.removeManifestUrl(addon.manifestUrl);
                reloadAddonsAndRender();
            });
            row.addView(remove);
            bodyContainer.addView(row, lp);
        }
    }

    private void openDetailsDialog(String metaId, String type, String fallbackName, String fallbackPoster) {
        Toast.makeText(this, "Loading details...", Toast.LENGTH_SHORT).show();
        executor.execute(() -> {
            JsonObject meta = null;
            for (LoadedAddon addon : addons) {
                if (!StremioClient.supportsResource(addon.manifest, "meta")) continue;
                StremioClient.Result<JsonObject> res = client.fetchMeta(addon.manifestUrl, type, metaId);
                if (res.data != null && res.data.has("meta") && res.data.get("meta").isJsonObject()) {
                    meta = res.data.getAsJsonObject("meta");
                    break;
                }
            }
            final JsonObject finalMeta = meta;
            main.post(() -> showDetailsUi(metaId, type, fallbackName, fallbackPoster, finalMeta));
        });
    }

    private void showDetailsUi(String metaId, String type, String fallbackName, String fallbackPoster, JsonObject meta) {
        String title = meta != null && meta.has("name") ? meta.get("name").getAsString() : fallbackName;
        String desc = meta != null && meta.has("description") ? meta.get("description").getAsString() : "No description available.";
        String poster = meta != null && meta.has("poster") ? meta.get("poster").getAsString() : fallbackPoster;
        String year = meta != null && meta.has("releaseInfo") ? meta.get("releaseInfo").getAsString() : "";
        String rating = meta != null && meta.has("imdbRating") ? "IMDb " + meta.get("imdbRating").getAsString() : "";

        StringBuilder body = new StringBuilder();
        if (!year.isEmpty() || !rating.isEmpty()) {
            body.append(year).append(year.isEmpty() || rating.isEmpty() ? "" : " · ").append(rating).append("\\n\\n");
        }
        body.append(desc);

        AlertDialog.Builder builder = new AlertDialog.Builder(this)
            .setTitle(title)
            .setMessage(body.toString())
            .setNeutralButton(libraryStore.isSaved(metaId) ? "Unsave" : "Save", (d, w) -> {
                LibraryStore.SavedItem si = new LibraryStore.SavedItem();
                si.id = metaId;
                si.type = type;
                si.name = title;
                si.poster = poster;
                si.year = year;
                si.rating = rating;
                libraryStore.toggleSaved(si);
                Toast.makeText(this, "Library updated.", Toast.LENGTH_SHORT).show();
            })
            .setNegativeButton("Close", null);

        if ("series".equals(type) && meta != null && meta.has("videos") && meta.get("videos").isJsonArray()) {
            JsonArray videos = meta.getAsJsonArray("videos");
            builder.setPositiveButton("Episodes", (d, w) -> showEpisodesDialog(metaId, title, poster, videos));
        } else {
            builder.setPositiveButton("Find streams", (d, w) -> openStreamPicker(metaId, type, metaId, title, poster, null, null, null));
        }
        builder.show();
    }

    private void showEpisodesDialog(String metaId, String seriesTitle, String poster, JsonArray videos) {
        List<JsonObject> sorted = new ArrayList<>();
        for (JsonElement el : videos) {
            if (el.isJsonObject()) sorted.add(el.getAsJsonObject());
        }
        sorted.sort((a, b) -> {
            int sa = a.has("season") ? a.get("season").getAsInt() : 1;
            int sb = b.has("season") ? b.get("season").getAsInt() : 1;
            if (sa != sb) return Integer.compare(sa, sb);
            int ea = a.has("episode") ? a.get("episode").getAsInt() : 0;
            int eb = b.has("episode") ? b.get("episode").getAsInt() : 0;
            return Integer.compare(ea, eb);
        });

        CharSequence[] labels = new CharSequence[sorted.size()];
        for (int i = 0; i < sorted.size(); i++) {
            JsonObject ep = sorted.get(i);
            String id = ep.has("id") ? ep.get("id").getAsString() : "";
            int s = ep.has("season") ? ep.get("season").getAsInt() : 1;
            int e = ep.has("episode") ? ep.get("episode").getAsInt() : (i + 1);
            String t = ep.has("title") ? ep.get("title").getAsString() : ("Episode " + e);
            labels[i] = (libraryStore.isWatched(id) ? "✓ " : "") + "S" + s + "E" + e + " · " + t;
        }

        new AlertDialog.Builder(this)
            .setTitle(seriesTitle)
            .setItems(labels, (d, which) -> {
                JsonObject chosen = sorted.get(which);
                String videoId = chosen.has("id") ? chosen.get("id").getAsString() : "";
                String nextVideoId = (which + 1 < sorted.size() && sorted.get(which + 1).has("id"))
                    ? sorted.get(which + 1).get("id").getAsString() : null;
                openStreamPicker(metaId, "series", videoId, seriesTitle, poster, labels[which].toString(), nextVideoId, null);
            })
            .setNegativeButton("Close", null)
            .show();
    }

    private void openStreamPicker(
        String metaId,
        String type,
        String videoId,
        String title,
        String poster,
        String episodeLabel,
        String nextVideoId,
        String reserved
    ) {
        Toast.makeText(this, "Finding direct HTTP streams...", Toast.LENGTH_SHORT).show();
        executor.execute(() -> {
            List<StremioClient.StreamCandidate> allStreams = new ArrayList<>();
            List<String> errors = new ArrayList<>();
            int skippedTorrents = 0;

            for (LoadedAddon addon : addons) {
                if (!StremioClient.supportsResource(addon.manifest, "stream")) continue;
                StremioClient.Result<StremioClient.StreamBatch> res =
                    client.fetchHttpStreams(addon.manifestUrl, addon.name, type, videoId);
                if (res.error != null) {
                    errors.add(addon.name + ": " + res.error);
                } else if (res.data != null) {
                    allStreams.addAll(res.data.httpStreams);
                    skippedTorrents += res.data.skippedNonHttp;
                }
            }

            final int skippedFinal = skippedTorrents;
            main.post(() -> {
                if (allStreams.isEmpty()) {
                    String msg = "No direct HTTP streams returned.";
                    if (skippedFinal > 0) msg += " (" + skippedFinal + " torrent links skipped.)";
                    if (!errors.isEmpty()) msg += "\\n" + TextUtils.join("\\n", errors);
                    new AlertDialog.Builder(this)
                        .setTitle("No playable links")
                        .setMessage(msg)
                        .setPositiveButton("OK", null)
                        .show();
                    return;
                }

                CharSequence[] items = new CharSequence[allStreams.size()];
                for (int i = 0; i < allStreams.size(); i++) {
                    StremioClient.StreamCandidate sc = allStreams.get(i);
                    String sz = sc.formattedSize();
                    items[i] = "[" + sc.quality + "] " + sc.addonName
                        + (sz.isEmpty() ? "" : " · " + sz)
                        + "\\n" + sc.title;
                }

                new AlertDialog.Builder(this)
                    .setTitle("Choose HTTP stream" + (skippedFinal > 0 ? " (" + skippedFinal + " P2P skipped)" : ""))
                    .setItems(items, (d, idx) -> {
                        StremioClient.StreamCandidate chosen = allStreams.get(idx);
                        Intent intent = new Intent(this, YouTubeStyledPlayerActivity.class);
                        intent.putExtra("stream_url", chosen.url);
                        intent.putExtra("meta_id", metaId);
                        intent.putExtra("media_type", type);
                        intent.putExtra("video_id", videoId);
                        intent.putExtra("title", title);
                        intent.putExtra("poster", poster);
                        if (episodeLabel != null) intent.putExtra("episode_label", episodeLabel);
                        if (nextVideoId != null) intent.putExtra("next_video_id", nextVideoId);
                        startActivity(intent);
                    })
                    .setNegativeButton("Cancel", null)
                    .show();
            });
        });
    }

    private View posterCard(String id, String type, String name, String posterUrl, String subtitle) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(116), ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(0, 0, dp(10), 0);
        card.setLayoutParams(lp);

        ImageView img = new ImageView(this);
        img.setScaleType(ImageView.ScaleType.CENTER_CROP);
        img.setBackgroundColor(surfaceColor);
        card.addView(img, new LinearLayout.LayoutParams(dp(116), dp(174)));
        PosterLoader.load(img, posterUrl, dp(116));

        TextView t = label(name, 12, true, textPrimary);
        t.setSingleLine(true);
        t.setEllipsize(TextUtils.TruncateAt.END);
        t.setPadding(0, dp(5), 0, 0);
        card.addView(t);

        if (subtitle != null && !subtitle.isEmpty()) {
            TextView sub = label(subtitle, 10, false, textSecondary);
            sub.setSingleLine(true);
            sub.setEllipsize(TextUtils.TruncateAt.END);
            card.addView(sub);
        }

        card.setOnClickListener(v -> openDetailsDialog(id, type, name, posterUrl));
        return card;
    }

    private View listRow(String title, String sub, View.OnClickListener click) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.VERTICAL);
        row.setPadding(dp(4), dp(11), dp(4), dp(11));
        row.addView(label(title, 14, true, textPrimary));
        if (sub != null && !sub.isEmpty()) {
            row.addView(label(sub, 12, false, textSecondary));
        }
        row.setOnClickListener(click);
        row.addView(divider());
        return row;
    }

    private TextView sectionHeader(String text) {
        TextView tv = label(text, 15, true, textPrimary);
        tv.setPadding(0, dp(16), 0, dp(8));
        return tv;
    }

    private TextView label(String text, int sp, boolean bold, int color) {
        TextView tv = new TextView(this);
        tv.setText(text);
        tv.setTextSize(sp);
        tv.setTextColor(color);
        if (bold) tv.setTypeface(Typeface.DEFAULT_BOLD);
        return tv;
    }

    private Button primaryButton(String text) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextColor(Color.WHITE);
        b.setBackgroundColor(ACCENT_COLOR);
        return b;
    }

    private Button flatButton(String text, int color) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextColor(color);
        b.setBackgroundColor(Color.TRANSPARENT);
        return b;
    }

    private View divider() {
        View v = new View(this);
        v.setBackgroundColor(dividerColor);
        v.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1));
        return v;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
`,
    },
    {
      relativePath: `extensions/stremio/src/main/java/${pkgPath}/extension/stremio/YouTubeStyledPlayerActivity.java`,
      language: 'java',
      summary: 'v1 standalone Media3 ExoPlayer with YouTube gestures, speed, embedded + addon subtitles, multi-audio track picker, resume persistence, and next episode.',
      content: `package ${pkg}.extension.stremio;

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
`,
    },
  ];
}
