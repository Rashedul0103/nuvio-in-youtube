package app.tubestream.extension.stremio;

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
