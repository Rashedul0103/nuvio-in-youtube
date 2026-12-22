package app.tubestream.extension.stremio;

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
    private static final int TIMEOUT_MS = 12000;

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
                    title.replace("\n", " · "),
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
        return url.replaceFirst("/manifest\\.json(\\?.*)?$", "").replaceAll("/+$", "");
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
