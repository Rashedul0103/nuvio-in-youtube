package app.tubestream.extension.stremio;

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
    private static final boolean ENCRYPT_ENABLED = true;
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
        return masked.replaceAll("\\?.*$", "?••••");
    }
}
