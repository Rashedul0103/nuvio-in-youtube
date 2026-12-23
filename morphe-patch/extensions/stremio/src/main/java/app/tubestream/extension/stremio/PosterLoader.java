package app.tubestream.extension.stremio;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;
import android.widget.ImageView;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Comparator;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Zero-dependency memory LruCache (24 MB) + disk poster cache (30 MB cap, 7-day TTL).
 * Avoids bundling Glide/Coil while keeping posters instant across tab switches and restarts.
 */
public final class PosterLoader {
    private static final int CACHE_KB = 24 * 1024;
    private static final int TIMEOUT_MS = 7000;
    private static final long DISK_TTL_MS = 7L * 24L * 60L * 60L * 1000L;
    private static final long DISK_MAX_BYTES = 30L * 1024L * 1024L;
    private static final String DISK_DIR = "tubestream_posters";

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
        final Context appCtx = target.getContext().getApplicationContext();
        final int reqW = Math.max(160, maxWidthPx);
        POOL.execute(() -> {
            Bitmap bmp = readFromDisk(appCtx, imageUrl, reqW);
            if (bmp == null) {
                byte[] raw = downloadBytes(imageUrl);
                if (raw == null) return;
                writeToDisk(appCtx, imageUrl, raw);
                bmp = decodeSampled(raw, reqW);
            }
            if (bmp == null) return;
            CACHE.put(imageUrl, bmp);
            final Bitmap finalBmp = bmp;
            MAIN.post(() -> {
                if (imageUrl.equals(target.getTag())) {
                    target.setImageBitmap(finalBmp);
                }
            });
        });
    }

    public static void clearCache(Context context) {
        CACHE.evictAll();
        try {
            File dir = new File(context.getCacheDir(), DISK_DIR);
            File[] files = dir.listFiles();
            if (files != null) {
                for (File f : files) { f.delete(); }
            }
        } catch (Throwable ignored) {}
    }

    private static File diskFile(Context ctx, String url) {
        try {
            File dir = new File(ctx.getCacheDir(), DISK_DIR);
            if (!dir.exists()) dir.mkdirs();
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(url.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (int i = 0; i < 16; i++) hex.append(String.format("%02x", digest[i]));
            return new File(dir, hex + ".img");
        } catch (Throwable t) {
            return null;
        }
    }

    private static Bitmap readFromDisk(Context ctx, String url, int reqWidth) {
        File f = diskFile(ctx, url);
        if (f == null || !f.exists()) return null;
        if (System.currentTimeMillis() - f.lastModified() > DISK_TTL_MS) {
            f.delete();
            return null;
        }
        try (FileInputStream fis = new FileInputStream(f); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = fis.read(buf)) != -1) out.write(buf, 0, n);
            return decodeSampled(out.toByteArray(), reqWidth);
        } catch (Throwable t) {
            return null;
        }
    }

    private static void writeToDisk(Context ctx, String url, byte[] data) {
        File f = diskFile(ctx, url);
        if (f == null) return;
        try (FileOutputStream fos = new FileOutputStream(f)) {
            fos.write(data);
        } catch (Throwable ignored) {}
        trimDiskCache(ctx);
    }

    private static void trimDiskCache(Context ctx) {
        try {
            File dir = new File(ctx.getCacheDir(), DISK_DIR);
            File[] files = dir.listFiles();
            if (files == null || files.length < 40) return;
            long total = 0L;
            for (File f : files) total += f.length();
            if (total <= DISK_MAX_BYTES) return;
            Arrays.sort(files, Comparator.comparingLong(File::lastModified));
            for (File f : files) {
                if (total <= DISK_MAX_BYTES * 3 / 4) break;
                total -= f.length();
                f.delete();
            }
        } catch (Throwable ignored) {}
    }

    private static boolean isSafeRedirectTarget(URL target) {
        String protocol = target.getProtocol();
        if (!"http".equalsIgnoreCase(protocol) && !"https".equalsIgnoreCase(protocol)) return false;
        if (target.getUserInfo() != null) return false;
        String host = target.getHost().replace("[", "").replace("]", "").toLowerCase(java.util.Locale.US);
        if (host.equals("localhost") || host.endsWith(".localhost")
            || host.endsWith(".local") || host.endsWith(".internal")) return false;
        try {
            java.net.InetAddress[] addresses = java.net.InetAddress.getAllByName(host);
            if (addresses.length == 0) return false;
            for (java.net.InetAddress address : addresses) {
                if (address.isAnyLocalAddress() || address.isLoopbackAddress()
                    || address.isLinkLocalAddress() || address.isSiteLocalAddress()
                    || address.isMulticastAddress()) return false;
                byte[] b = address.getAddress();
                if (b.length == 4) {
                    int a = b[0] & 255, x = b[1] & 255, z = b[2] & 255;
                    if (a == 0 || a == 10 || a == 127 || (a == 100 && x >= 64 && x <= 127)
                        || (a == 169 && x == 254) || (a == 172 && x >= 16 && x <= 31)
                        || (a == 192 && (x == 0 || x == 168))
                        || (a == 198 && (x == 18 || x == 19 || (x == 51 && z == 100)))
                        || (a == 203 && x == 0 && z == 113) || a >= 224) return false;
                } else if (b.length == 16) {
                    int first = ((b[0] & 255) << 8) | (b[1] & 255);
                    if ((first & 0xfe00) == 0xfc00 || (first & 0xffc0) == 0xfe80
                        || (first & 0xff00) == 0xff00 || first < 0x2000 || first > 0x3fff) return false;
                } else return false;
            }
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private static byte[] downloadBytes(String urlString) {
        HttpURLConnection conn = null;
        String current = urlString;
        try {
            for (int hop = 0; hop <= 5; hop++) {
                conn = (HttpURLConnection) new URL(current).openConnection();
                conn.setConnectTimeout(TIMEOUT_MS);
                conn.setReadTimeout(TIMEOUT_MS);
                conn.setInstanceFollowRedirects(false);
                conn.setRequestProperty("User-Agent", "TubeStream-Stremio/1.0");
                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String location = conn.getHeaderField("Location");
                    if (location == null || location.isEmpty()) return null;
                    URL previous = new URL(current);
                    URL redirected = new URL(previous, location);
                    if ("https".equalsIgnoreCase(previous.getProtocol())
                        && "http".equalsIgnoreCase(redirected.getProtocol())) return null;
                    if (!isSafeRedirectTarget(redirected)) return null;
                    conn.disconnect();
                    conn = null;
                    current = redirected.toString();
                    continue;
                }
                if (code < 200 || code >= 300) return null;
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                try (InputStream in = conn.getInputStream()) {
                    byte[] buf = new byte[8192];
                    int n;
                    int total = 0;
                    while ((n = in.read(buf)) != -1) {
                        total += n;
                        if (total > 3 * 1024 * 1024) return null;
                        out.write(buf, 0, n);
                    }
                }
                return out.toByteArray();
            }
            return null;
        } catch (Throwable ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static Bitmap decodeSampled(byte[] bytes, int reqWidth) {
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
            int sample = 1;
            while (bounds.outWidth / sample > reqWidth * 2) sample *= 2;
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            opts.inPreferredConfig = Bitmap.Config.RGB_565;
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
        } catch (Throwable t) {
            return null;
        }
    }
}
