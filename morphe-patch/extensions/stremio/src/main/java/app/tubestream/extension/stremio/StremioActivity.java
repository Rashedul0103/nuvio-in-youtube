package app.tubestream.extension.stremio;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.InputType;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/**
 * Compact, minimal TubeStream (Stremio/Nuvio-style) Activity matching the web preview.
 * Dynamically inherits YouTube's active theme (Morphe custom hex, AMOLED, Material You)
 * via HostUiBridge. Zero external JSON or image library dependencies.
 */
public final class StremioActivity extends Activity {
    private static final int REQ_EXPORT_BACKUP = 4101;
    private static final int REQ_IMPORT_BACKUP = 4102;
    private static final int MAX_BACKUP_BYTES = 4 * 1024 * 1024;
    private static final String[] DISCOVER_GENRES = {
        "All", "Action", "Adventure", "Animation", "Comedy", "Crime",
        "Documentary", "Drama", "Fantasy", "Horror", "Mystery", "Sci-Fi", "Thriller"
    };

    private final ExecutorService executor = Executors.newFixedThreadPool(6);
    private final ExecutorService manifestPool = Executors.newFixedThreadPool(4);
    private final Handler main = new Handler(Looper.getMainLooper());
    private StremioClient client;

    private AddonStore addonStore;
    private LibraryStore libraryStore;

    private int bgColor;
    private int surfaceColor;
    private int surface2Color;
    private int textPrimary;
    private int textSecondary;
    private int dividerColor;
    private int accentColor;
    private boolean darkMode;
    private float density = 1f;
    private volatile String cachedStorageSummary = "";
    private volatile String cachedPosterStats = "";
    private volatile String cachedCatalogStats = "";

    private final List<LoadedAddon> addons = new java.util.concurrent.CopyOnWriteArrayList<>();
    private ScrollView mainScroll;
    private final Map<String, Integer> scrollMemory = new HashMap<>();
    private final Map<String, Integer> shelfScrollMemory = new HashMap<>();
    private String renderedKey;
    private boolean userTouchedScroll;
    private final List<JSONObject> heroItems = new ArrayList<>();
    private int heroIndex = 0;

    private String activeTab = "home";
    /** null = the settings category list. */
    private String settingsPage = null;
    private String discoverType = "all";
    private String discoverGenre = "All";
    private String discoverSort = "featured";
    private int discoverCatalogIdx = 0;
    private String lastSearchQuery = "";
    private String activeCollectionId = null;
    private boolean showPublicAddons = false;
    private boolean homeStaleBannerShown = false;
    private final Set<String> revealedAddonUrls = new HashSet<>();
    private final Map<String, String> addonTestStatus = new HashMap<>();
    private Runnable pendingSearchRunnable = null;
    private int reloadGeneration = 0;
    private int searchGeneration = 0;
    private int discoverGeneration = 0;
    private String[] episodeIds;
    private String[] episodeLabels;

    private LinearLayout bodyContainer;
    private TextView headerTitle;
    private Button headerRefreshBtn;
    private LinearLayout bottomNav;
    private FrameLayout heroSlot;
    private LinearLayout homeBannerSlot;

    private final Runnable heroAutoAdvance = new Runnable() {
        @Override
        public void run() {
            if ("home".equals(activeTab) && heroItems.size() > 1 && libraryStore.getAutoRotateHero()) {
                heroIndex = (heroIndex + 1) % heroItems.size();
                renderHeroCard();
                main.postDelayed(this, 6500L);
            }
        }
    };

    private static final class LoadedAddon {
        final String manifestUrl;
        final String name;
        final JSONObject manifest;

        LoadedAddon(String manifestUrl, JSONObject manifest) {
            this.manifestUrl = manifestUrl;
            this.manifest = manifest;
            this.name = manifest.optString("name", "Addon");
        }
    }

    private static final class CatalogRef {
        final LoadedAddon addon;
        final String type;
        final String id;
        final String label;

        CatalogRef(LoadedAddon addon, String type, String id, String label) {
            this.addon = addon;
            this.type = type;
            this.id = id;
            this.label = label;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        try {
            addonStore = AddonStore.getInstance(this);
            libraryStore = new LibraryStore(this);
            client = new StremioClient(this);
            density = getResources().getDisplayMetrics().density;
            String themeMode = libraryStore.getThemeMode();
            if ("light".equals(themeMode)) {
                darkMode = false;
            } else if ("dark".equals(themeMode) || "amoled".equals(themeMode)) {
                darkMode = true;
            } else {
                darkMode = StremioExtension.isDarkMode(this);
            }

            if ("amoled".equals(themeMode)) {
                bgColor = Color.parseColor("#000000");
                surfaceColor = Color.parseColor("#121212");
                surface2Color = Color.parseColor("#1E1E1E");
                dividerColor = Color.argb(26, 255, 255, 255);
                textPrimary = Color.parseColor("#F5F5F5");
                textSecondary = Color.parseColor("#9E9E9E");
                accentColor = Color.parseColor("#FF0033");
            } else {
                bgColor = HostUiBridge.resolveBgColor(this, darkMode);
                surfaceColor = HostUiBridge.resolveSurfaceColor(this, darkMode);
                surface2Color = darkMode ? Color.parseColor("#262626") : Color.parseColor("#E6E6E6");
                textPrimary = HostUiBridge.resolveTextPrimary(this, darkMode);
                textSecondary = HostUiBridge.resolveTextSecondary(this, darkMode);
                dividerColor = HostUiBridge.resolveDividerColor(this, darkMode);
                accentColor = HostUiBridge.resolveAccentRed(this);
            }
            if (getWindow() != null) {
                getWindow().setBackgroundDrawable(new ColorDrawable(bgColor));
            }
            HostUiBridge.syncSystemBars(this, bgColor, darkMode);

            LinearLayout root = new LinearLayout(this);
            root.setOrientation(LinearLayout.VERTICAL);
            root.setBackgroundColor(bgColor);

            // Minimal top bar matching the Nuvio web preview
            LinearLayout topBar = new LinearLayout(this);
            topBar.setOrientation(LinearLayout.HORIZONTAL);
            topBar.setGravity(Gravity.CENTER_VERTICAL);
            topBar.setBackgroundColor(bgColor);
            topBar.setPadding(dp(8), dp(8), dp(14), dp(8));

            View backBtn = HostUiBridge.createOverlayButton(
                this, HostUiBridge.ICON_BACK, "←", "Back", false, textPrimary, v -> onBackPressed()
            );
            topBar.addView(backBtn);

            headerTitle = label("Nuvio", 17, true, textPrimary);
            headerTitle.setIncludeFontPadding(false);
            headerTitle.setPadding(dp(6), 0, 0, 0);
            topBar.addView(headerTitle, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

            headerRefreshBtn = flatButton("↻ Refresh", textSecondary);
            headerRefreshBtn.setTextSize(12f);
            headerRefreshBtn.setPadding(dp(10), 0, dp(6), 0);
            headerRefreshBtn.setOnClickListener(v -> forceRefresh());
            topBar.addView(headerRefreshBtn, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(34)));

            root.addView(topBar);
            root.addView(divider());

            ScrollView scroll = new ScrollView(this);
            mainScroll = scroll;
            scroll.setOnTouchListener((v, ev) -> {
                userTouchedScroll = true;
                return false;
            });
            scroll.setFillViewport(true);
            bodyContainer = new LinearLayout(this);
            bodyContainer.setOrientation(LinearLayout.VERTICAL);
            bodyContainer.setPadding(dp(12), dp(10), dp(12), dp(22));
            scroll.addView(bodyContainer);
            root.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

            root.addView(divider());
            bottomNav = new LinearLayout(this);
            bottomNav.setOrientation(LinearLayout.HORIZONTAL);
            bottomNav.setBackgroundColor(bgColor);
            bottomNav.setPadding(dp(4), dp(2), dp(4), dp(6));
            root.addView(bottomNav);

            setContentView(root);
            renderBottomNav();
            reloadAddonsAndRender();
        } catch (Throwable t) {
            showStartupError(t);
        }
    }

    private void showStartupError(Throwable t) {
        try {
            android.util.Log.e("TubeStream", "StremioActivity failed to start", t);
            ScrollView sv = new ScrollView(this);
            sv.setBackgroundColor(Color.parseColor("#0F0F0F"));
            LinearLayout box = new LinearLayout(this);
            box.setOrientation(LinearLayout.VERTICAL);
            box.setPadding(dp(18), dp(28), dp(18), dp(24));
            TextView title = new TextView(this);
            title.setText("Nuvio failed to open");
            title.setTextColor(Color.WHITE);
            title.setTextSize(18f);
            title.setTypeface(Typeface.DEFAULT_BOLD);
            box.addView(title);
            TextView detail = new TextView(this);
            String msg = t.getClass().getName() + (t.getMessage() != null ? (": " + t.getMessage()) : "");
            detail.setText(msg);
            detail.setTextColor(Color.parseColor("#FF8A80"));
            detail.setTextSize(13f);
            detail.setPadding(0, dp(10), 0, dp(16));
            box.addView(detail);
            Button closeBtn = new Button(this);
            closeBtn.setText("Close");
            closeBtn.setOnClickListener(v -> finish());
            box.addView(closeBtn);
            sv.addView(box);
            setContentView(sv);
        } catch (Throwable ignored) {
            finish();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (bodyContainer == null || headerTitle == null || addonStore == null) return;
        try {
            if ("library".equals(activeTab) || ("home".equals(activeTab) && libraryStore.getHideWatched())) {
                renderActiveTab();
            } else if ("home".equals(activeTab) && heroItems.size() > 1 && libraryStore.getAutoRotateHero()) {
                main.removeCallbacks(heroAutoAdvance);
                main.postDelayed(heroAutoAdvance, 6500L);
            }
        } catch (Throwable t) {
            showStartupError(t);
        }
    }

    @Override
    public void onBackPressed() {
        if ("settings".equals(activeTab) && settingsPage != null) {
            settingsPage = null;
            renderActiveTab();
            return;
        }
        if (activeCollectionId != null) {
            activeCollectionId = null;
            renderActiveTab();
            return;
        }
        if ("search".equals(activeTab) && !lastSearchQuery.isEmpty()) {
            searchGeneration++;
            discoverGeneration++;
            if (pendingSearchRunnable != null) {
                main.removeCallbacks(pendingSearchRunnable);
                pendingSearchRunnable = null;
            }
            lastSearchQuery = "";
            renderActiveTab();
            return;
        }
        if (!"home".equals(activeTab)) {
            switchTab("home");
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onPause() {
        super.onPause();
        main.removeCallbacks(heroAutoAdvance);
        if (pendingSearchRunnable != null) {
            main.removeCallbacks(pendingSearchRunnable);
            pendingSearchRunnable = null;
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        reloadGeneration++;
        searchGeneration++;
        discoverGeneration++;
        main.removeCallbacks(heroAutoAdvance);
        if (pendingSearchRunnable != null) {
            main.removeCallbacks(pendingSearchRunnable);
            pendingSearchRunnable = null;
        }
        executor.shutdownNow();
        manifestPool.shutdownNow();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (resultCode != RESULT_OK || data == null || data.getData() == null) return;
        Uri uri = data.getData();

        if (requestCode == REQ_EXPORT_BACKUP) {
            safeExec(() -> {
                String json = libraryStore.exportBackupJson(addonStore.getManifestUrls());
                boolean ok = false;
                try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                    if (out != null) {
                        out.write(json.getBytes(StandardCharsets.UTF_8));
                        out.flush();
                        ok = true;
                    }
                } catch (Throwable ignored) {}
                final boolean saved = ok;
                main.post(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    Toast.makeText(
                        this,
                        saved ? "Backup exported." : "Could not write backup file.",
                        Toast.LENGTH_SHORT
                    ).show();
                });
            });
        } else if (requestCode == REQ_IMPORT_BACKUP) {
            safeExec(() -> {
                String raw = readUriBounded(uri, MAX_BACKUP_BYTES);
                boolean ok = raw != null && libraryStore.importBackupJson(raw, addonStore);
                main.post(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    Toast.makeText(
                        this,
                        ok ? "Backup imported." : "Invalid or oversized backup file.",
                        Toast.LENGTH_LONG
                    ).show();
                    if (ok) reloadAddonsAndRender();
                });
            });
        }
    }

    private String readUriBounded(Uri uri, int maxBytes) {
        try (InputStream in = getContentResolver().openInputStream(uri);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            if (in == null) return null;
            byte[] buf = new byte[8192];
            int total = 0;
            int n;
            while ((n = in.read(buf)) != -1) {
                total += n;
                if (total > maxBytes) return null;
                out.write(buf, 0, n);
            }
            return out.toString("UTF-8");
        } catch (Throwable t) {
            return null;
        }
    }

    private void reloadAddonsAndRender() {
        final int requestId = ++reloadGeneration;
        main.removeCallbacks(heroAutoAdvance);
        if (addons.isEmpty()) {
            bodyContainer.removeAllViews();
            bodyContainer.addView(label("Loading addons...", 13, false, textSecondary));
        }
        List<String> urls = addonStore.getManifestUrls();

        safeExec(() -> {
            // 1. Draw straight away from saved manifests when every addon has one
            List<LoadedAddon> saved = new ArrayList<>();
            StringBuilder savedSignature = new StringBuilder();
            for (String url : urls) {
                JSONObject manifest = client.peekManifest(url);
                if (manifest == null) break;
                saved.add(new LoadedAddon(url, manifest));
                savedSignature.append(manifestSignature(url, manifest));
            }
            final boolean drewSaved = !urls.isEmpty() && saved.size() == urls.size();
            if (drewSaved) main.post(() -> applyAddons(requestId, saved, true));

            // 2. Refresh all addons at once, not one after another
            List<Future<StremioClient.Result<JSONObject>>> pending = new ArrayList<>();
            try {
                for (String url : urls) pending.add(manifestPool.submit(() -> client.fetchManifest(url)));
            } catch (Throwable ignored) {
                return; // screen closed
            }
            List<LoadedAddon> loaded = new ArrayList<>();
            StringBuilder signature = new StringBuilder();
            for (int i = 0; i < urls.size(); i++) {
                JSONObject manifest = null;
                try {
                    manifest = pending.get(i).get().data;
                } catch (Throwable ignored) {}
                if (manifest == null) {
                    // Keep unreachable addons in the list so Settings indices stay 1:1 with AddonStore
                    manifest = new JSONObject();
                    try {
                        manifest.put("name", "Offline / unreachable addon");
                        manifest.put("catalogs", new JSONArray());
                    } catch (Throwable ignored) {}
                }
                loaded.add(new LoadedAddon(urls.get(i), manifest));
                signature.append(manifestSignature(urls.get(i), manifest));
            }
            if (drewSaved && signature.toString().equals(savedSignature.toString())) return;
            main.post(() -> applyAddons(requestId, loaded, !drewSaved));
        });
    }

    private String manifestSignature(String url, JSONObject m) {
        JSONArray cats = m.optJSONArray("catalogs");
        JSONArray res = m.optJSONArray("resources");
        return url + "|" + m.optString("id", "") + "|" + m.optString("name", "")
            + "|" + m.optString("version", "") + "|" + (cats != null ? cats.length() : 0)
            + "|" + (res != null ? res.length() : 0) + ";";
    }

    private String metasSignature(JSONArray metas) {
        int len = metas.length();
        if (len == 0) return "0";
        JSONObject first = metas.optJSONObject(0);
        JSONObject last = metas.optJSONObject(len - 1);
        return len + "|" + (first != null ? first.optString("id", "") : "")
            + "|" + (last != null ? last.optString("id", "") : "");
    }

    private void forceRefresh() {
        client.expireCached();
        Toast.makeText(this, "Refreshing...", Toast.LENGTH_SHORT).show();
        reloadAddonsAndRender();
    }

    private void applyAddons(int requestId, List<LoadedAddon> loaded, boolean redraw) {
        if (isFinishing() || isDestroyed() || requestId != reloadGeneration) return;
        List<String> order = addonStore.getManifestUrls();
        List<LoadedAddon> current = new ArrayList<>(loaded);
        current.removeIf(a -> !order.contains(a.manifestUrl));
        current.sort(Comparator.comparingInt(a -> order.indexOf(a.manifestUrl)));
        addons.clear();
        addons.addAll(current);
        // A background update must not wipe what the user is doing on another tab
        if (!redraw && !"home".equals(activeTab)) return;
        searchGeneration++;
        discoverGeneration++;
        heroItems.clear();
        heroIndex = 0;
        renderActiveTab();
    }

    private void switchTab(String tab) {
        if (!"search".equals(tab)) {
            searchGeneration++;
            discoverGeneration++;
            if (pendingSearchRunnable != null) {
                main.removeCallbacks(pendingSearchRunnable);
                pendingSearchRunnable = null;
            }
        }
        activeTab = tab;
        settingsPage = null;
        if (!"library".equals(tab)) activeCollectionId = null;
        main.removeCallbacks(heroAutoAdvance);
        renderBottomNav();
        renderActiveTab();
    }

    // Flat 4-tab bottom bar matching the web preview: Home · Search · Library · Settings
    private void renderBottomNav() {
        bottomNav.removeAllViews();
        bottomNav.setBackgroundColor(bgColor);
        String[][] tabs = {
            {"home", "⌂", "Home"},
            {"search", "⌕", "Search"},
            {"library", "▤", "Library"},
            {"settings", "⚙", "Settings"}
        };
        for (String[] tab : tabs) {
            boolean active = tab[0].equals(activeTab);
            int color = active ? accentColor : textSecondary;

            LinearLayout cell = new LinearLayout(this);
            cell.setOrientation(LinearLayout.VERTICAL);
            cell.setGravity(Gravity.CENTER_HORIZONTAL);
            HostUiBridge.applyHostRipple(cell);

            View indicator = new View(this);
            indicator.setBackground(roundedBg(active ? accentColor : Color.TRANSPARENT, 2, 0, 0));
            LinearLayout.LayoutParams indLp = new LinearLayout.LayoutParams(dp(22), Math.max(2, Math.round(2.5f * density)));
            cell.addView(indicator, indLp);

            TextView icon = label(tab[1], 17, active, color);
            icon.setIncludeFontPadding(false);
            icon.setGravity(Gravity.CENTER);
            icon.setPadding(0, dp(8), 0, 0);
            cell.addView(icon);

            TextView text = label(tab[2], 10, active, color);
            text.setIncludeFontPadding(false);
            text.setGravity(Gravity.CENTER);
            text.setPadding(0, dp(3), 0, dp(6));
            cell.addView(text);

            final String target = tab[0];
            cell.setOnClickListener(v -> {
                if (target.equals(activeTab) && settingsPage == null && activeCollectionId == null) {
                    mainScroll.smoothScrollTo(0, 0);
                } else {
                    switchTab(target);
                }
            });
            bottomNav.addView(cell, new LinearLayout.LayoutParams(0, dp(56), 1f));
        }
    }

    private String screenKey() {
        return activeTab + "|" + settingsPage + "|" + activeCollectionId;
    }

    /** Scrolls back once late-loading content is tall enough, unless the user takes over. */
    private void restoreScroll(String key, int y, int attempts) {
        if (mainScroll == null || userTouchedScroll || !key.equals(screenKey())) return;
        mainScroll.scrollTo(0, y);
        if (mainScroll.getScrollY() < y && attempts > 0) {
            main.postDelayed(() -> restoreScroll(key, y, attempts - 1), 50L);
        }
    }

    private void renderActiveTab() {
        main.removeCallbacks(heroAutoAdvance);
        String key = screenKey();
        if (renderedKey != null && mainScroll != null) scrollMemory.put(renderedKey, mainScroll.getScrollY());
        renderedKey = key;
        Integer saved = scrollMemory.get(key);
        userTouchedScroll = false;
        bodyContainer.removeAllViews();
        main.post(() -> restoreScroll(key, saved != null ? saved : 0, 30));
        if (headerRefreshBtn != null) {
            headerRefreshBtn.setVisibility("home".equals(activeTab) && !addons.isEmpty() ? View.VISIBLE : View.GONE);
        }
        switch (activeTab) {
            case "search":
                headerTitle.setText("Search");
                renderSearchTab();
                break;
            case "library":
                headerTitle.setText(activeCollectionId == null ? "Library" : "Collection");
                renderLibraryTab();
                break;
            case "settings":
                headerTitle.setText(settingsHeaderTitle(settingsPage));
                renderSettingsTab();
                break;
            default:
                headerTitle.setText("Nuvio");
                renderHomeTab();
                break;
        }
    }

    // ==================== HOME TAB ====================
    private void renderHomeTab() {
        if (addons.isEmpty() && !addonStore.getManifestUrls().isEmpty()) {
            bodyContainer.addView(label("Loading addons...", 13, false, textSecondary));
            return;
        }
        if (addons.isEmpty()) {
            LinearLayout heroEmpty = new LinearLayout(this);
            heroEmpty.setOrientation(LinearLayout.VERTICAL);
            GradientDrawable heroBg = new GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                darkMode
                    ? new int[]{Color.parseColor("#241116"), surfaceColor}
                    : new int[]{Color.parseColor("#FFF1F3"), surfaceColor}
            );
            heroBg.setCornerRadius(dp(16));
            heroBg.setStroke(dp(1), dividerColor);
            heroEmpty.setBackground(heroBg);
            heroEmpty.setPadding(dp(18), dp(22), dp(18), dp(20));

            TextView eyebrow = label("NUVIO", 11, true, accentColor);
            eyebrow.setIncludeFontPadding(false);
            eyebrow.setLetterSpacing(0.12f);
            heroEmpty.addView(eyebrow);

            TextView heading = label("Connect your first addon", 20, true, textPrimary);
            heading.setPadding(0, dp(6), 0, 0);
            heroEmpty.addView(heading);

            TextView msg = label(
                "Load Cinemeta for instant movie & series catalogs, or paste your own manifest.json link in Settings to browse and stream direct HTTP/debrid links.",
                13, false, textSecondary
            );
            msg.setLineSpacing(dp(2), 1f);
            msg.setPadding(0, dp(8), 0, dp(16));
            heroEmpty.addView(msg);

            LinearLayout btnRow = new LinearLayout(this);
            btnRow.setOrientation(LinearLayout.HORIZONTAL);
            btnRow.setGravity(Gravity.CENTER_VERTICAL);

            Button loadCinemeta = primaryRoundedButton("▶  Load Cinemeta");
            loadCinemeta.setOnClickListener(v -> {
                Toast.makeText(this, "Installing Cinemeta...", Toast.LENGTH_SHORT).show();
                addonStore.addManifestUrl("https://v3-cinemeta.strem.io/manifest.json");
                reloadAddonsAndRender();
            });
            LinearLayout.LayoutParams cinLp = new LinearLayout.LayoutParams(0, dp(40), 1.15f);
            cinLp.setMargins(0, 0, dp(8), 0);
            btnRow.addView(loadCinemeta, cinLp);

            Button goSettings = outlineButton("Open Settings");
            goSettings.setOnClickListener(v -> switchTab("settings"));
            btnRow.addView(goSettings, new LinearLayout.LayoutParams(0, dp(40), 1f));

            heroEmpty.addView(btnRow);
            bodyContainer.addView(heroEmpty);

            bodyContainer.addView(spacer(12));

            LinearLayout guideCard = settingsCard();
            TextView gTitle = label("Quick start", 13, true, textPrimary);
            gTitle.setPadding(0, 0, 0, dp(8));
            guideCard.addView(gTitle);

            String[][] steps = {
                {"1", "Load Cinemeta or paste a manifest.json URL"},
                {"2", "Browse Home, Search & Library collections"},
                {"3", "Stream HTTP/debrid links in ExoPlayer or VLC / MX"}
            };
            for (int i = 0; i < steps.length; i++) {
                LinearLayout stepRow = new LinearLayout(this);
                stepRow.setOrientation(LinearLayout.HORIZONTAL);
                stepRow.setGravity(Gravity.CENTER_VERTICAL);
                stepRow.setPadding(0, dp(5), 0, dp(5));

                TextView badge = label(steps[i][0], 11, true, Color.WHITE);
                badge.setIncludeFontPadding(false);
                badge.setGravity(Gravity.CENTER);
                badge.setBackground(roundedBg(accentColor, 11, 0, 0));
                LinearLayout.LayoutParams bLp = new LinearLayout.LayoutParams(dp(22), dp(22));
                bLp.setMargins(0, 0, dp(10), 0);
                stepRow.addView(badge, bLp);

                TextView sText = label(steps[i][1], 12, false, textSecondary);
                stepRow.addView(sText, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
                guideCard.addView(stepRow);
            }
            bodyContainer.addView(guideCard);
            return;
        }

        if (collectCatalogs("all").isEmpty()) {
            LinearLayout disabledCard = settingsCard();
            disabledCard.addView(label("No enabled catalog addons", 15, true, textPrimary));
            TextView msg = label("Enable or add a Stremio catalog addon in Settings to populate Home.", 12, false, textSecondary);
            msg.setPadding(0, dp(6), 0, dp(12));
            disabledCard.addView(msg);
            Button goSettings = primaryRoundedButton("Open Settings");
            goSettings.setOnClickListener(v -> switchTab("settings"));
            disabledCard.addView(goSettings, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(38)));
            bodyContainer.addView(disabledCard);
            return;
        }

        // Offline / stale cache banner slot
        homeStaleBannerShown = false;
        homeBannerSlot = new LinearLayout(this);
        homeBannerSlot.setOrientation(LinearLayout.VERTICAL);
        bodyContainer.addView(homeBannerSlot);

        // Hero slot (populated when first catalog loads)
        heroSlot = new FrameLayout(this);
        LinearLayout.LayoutParams heroLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        heroLp.setMargins(0, 0, 0, dp(10));
        bodyContainer.addView(heroSlot, heroLp);
        if (!heroItems.isEmpty()) renderHeroCard();

        // Pinned Nuvio collections on Home (Continue Watching lives in Library top row)
        for (LibraryStore.CollectionItem col : libraryStore.getCollections()) {
            if (!col.showOnHome || col.items.isEmpty()) continue;
            bodyContainer.addView(sectionHeader(col.name));
            List<JSONObject> colMetas = new ArrayList<>();
            for (LibraryStore.SavedItem si : col.items) {
                try {
                    JSONObject o = new JSONObject();
                    o.put("id", si.id);
                    o.put("type", si.type);
                    o.put("name", si.name);
                    o.put("poster", si.poster);
                    o.put("releaseInfo", si.year != null ? si.year : "");
                    o.put("imdbRating", si.rating != null ? si.rating.replace("IMDb ", "") : "");
                    colMetas.add(o);
                } catch (Throwable ignored) {}
            }
            renderShelfItems(bodyContainer, colMetas, "movie");
        }

        // Addon catalogs (no duplicate All/Movies/Series filter bar — full filtering lives in Search → Discover)
        List<CatalogRef> catalogs = collectCatalogs("all");
        catalogs.removeIf(ref -> libraryStore.isCatalogHidden(catalogKey(ref)));
        if (catalogs.isEmpty()) {
            heroItems.clear();
            heroSlot.removeAllViews();
            bodyContainer.addView(label("All Home catalogs are hidden. Turn some on in Settings → Home.", 12, false, textSecondary));
        }
        boolean firstHeroSeeded = false;
        for (CatalogRef ref : catalogs) {
            final LinearLayout sectionSlot = new LinearLayout(this);
            sectionSlot.setOrientation(LinearLayout.VERTICAL);
            bodyContainer.addView(sectionSlot);
            final boolean seedHero = !firstHeroSeeded;
            firstHeroSeeded = true;
            loadHomeCatalogShelf(sectionSlot, ref, seedHero);
        }
    }

    private void loadHomeCatalogShelf(LinearLayout sectionSlot, CatalogRef ref, boolean seedHero) {
        sectionSlot.removeAllViews();
        sectionSlot.addView(sectionHeader(ref.label));
        TextView placeholder = label("Loading...", 12, false, textSecondary);
        placeholder.setGravity(Gravity.CENTER);
        placeholder.setBackground(roundedBg(surfaceColor, 10, dividerColor, 1));
        sectionSlot.addView(placeholder, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            dp(libraryStore.getCompactPosters() ? 158 : 182)));
        safeExec(() -> {
            // Saved titles first, so Home fills without waiting for the network
            JSONObject saved = client.peekCatalog(ref.addon.manifestUrl, ref.type, ref.id);
            JSONArray savedMetas = saved != null ? saved.optJSONArray("metas") : null;
            final String shown = savedMetas != null ? metasSignature(savedMetas) : null;
            if (savedMetas != null) {
                List<JSONObject> items = visibleMetas(savedMetas);
                main.post(() -> showHomeShelf(sectionSlot, ref, items, seedHero));
            }

            StremioClient.Result<JSONObject> res = client.fetchCatalog(ref.addon.manifestUrl, ref.type, ref.id, null, null);
            JSONArray metas = res.data != null ? res.data.optJSONArray("metas") : null;
            if (res.error != null || metas == null) {
                if (shown != null) return;
                final String errMsg = res.error != null ? res.error : "Could not load catalog.";
                main.post(() -> showShelfError(sectionSlot, ref, seedHero, errMsg));
                return;
            }
            if (res.fromStaleCache) main.post(this::showStaleBanner);
            if (metasSignature(metas).equals(shown)) return;
            List<JSONObject> items = visibleMetas(metas);
            main.post(() -> showHomeShelf(sectionSlot, ref, items, seedHero));
        });
    }

    private List<JSONObject> visibleMetas(JSONArray metas) {
        List<JSONObject> out = new ArrayList<>();
        boolean hideWatched = libraryStore.getHideWatched();
        for (int i = 0; i < metas.length(); i++) {
            JSONObject m = metas.optJSONObject(i);
            if (m == null) continue;
            String id = m.optString("id", "");
            if (hideWatched && !id.isEmpty() && libraryStore.isWatched(id)) continue;
            out.add(m);
        }
        return out;
    }

    private void showHomeShelf(LinearLayout sectionSlot, CatalogRef ref, List<JSONObject> items, boolean seedHero) {
        if (isFinishing() || isDestroyed() || !"home".equals(activeTab) || !sectionSlot.isAttachedToWindow()) return;
        sectionSlot.removeAllViews();
        if (items.isEmpty()) return;
        if (seedHero && heroSlot != null && heroSlot.isAttachedToWindow()) {
            heroItems.clear();
            heroItems.addAll(items.subList(0, Math.min(items.size(), 5)));
            renderHeroCard();
        }
        sectionSlot.addView(sectionHeader(ref.label));
        renderShelfItems(sectionSlot, items, ref.type);
    }

    private void showShelfError(LinearLayout sectionSlot, CatalogRef ref, boolean seedHero, String errMsg) {
        if (isFinishing() || isDestroyed() || !"home".equals(activeTab) || !sectionSlot.isAttachedToWindow()) return;
        sectionSlot.removeAllViews();
        LinearLayout errRow = new LinearLayout(this);
        errRow.setOrientation(LinearLayout.HORIZONTAL);
        errRow.setGravity(Gravity.CENTER_VERTICAL);
        errRow.setBackground(roundedBg(surfaceColor, 10, dividerColor, 1));
        errRow.setPadding(dp(12), dp(8), dp(8), dp(8));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(0, dp(8), 0, 0);
        errRow.addView(label(ref.label + " · " + errMsg, 11, false, textSecondary),
            new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        Button retry = flatButton("Retry", accentColor);
        retry.setTextSize(11f);
        retry.setOnClickListener(v -> loadHomeCatalogShelf(sectionSlot, ref, seedHero));
        errRow.addView(retry);
        sectionSlot.addView(errRow, lp);
    }

    private void showStaleBanner() {
        if (isFinishing() || isDestroyed() || !"home".equals(activeTab)) return;
        if (homeStaleBannerShown || homeBannerSlot == null) return;
        homeStaleBannerShown = true;
        LinearLayout banner = new LinearLayout(this);
        banner.setOrientation(LinearLayout.HORIZONTAL);
        banner.setGravity(Gravity.CENTER_VERTICAL);
        banner.setBackground(roundedBg(surfaceColor, 10, accentColor, 1));
        banner.setPadding(dp(12), dp(7), dp(8), dp(7));
        LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        blp.setMargins(0, 0, 0, dp(8));
        banner.addView(label("Offline · Showing cached catalogs", 11, false, textPrimary),
            new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        Button refreshNow = flatButton("Refresh", accentColor);
        refreshNow.setTextSize(11f);
        refreshNow.setOnClickListener(v -> forceRefresh());
        banner.addView(refreshNow);
        homeBannerSlot.addView(banner, blp);
    }

    private void renderHeroCard() {
        if (heroSlot == null || heroItems.isEmpty()) return;
        main.removeCallbacks(heroAutoAdvance);
        heroSlot.removeAllViews();

        JSONObject item = heroItems.get(heroIndex % heroItems.size());
        String id = item.optString("id", "");
        String type = item.optString("type", "movie");
        String title = item.optString("name", "Featured");
        String poster = item.optString("poster", "");
        String bgUrl = item.optString("background", poster);
        String year = item.optString("releaseInfo", "");
        String rating = item.optString("imdbRating", "");

        FrameLayout card = new FrameLayout(this);
        card.setClipToOutline(true);
        card.setBackground(roundedBg(surfaceColor, 14, dividerColor, 1));
        int cardH = dp(200);

        ImageView backdrop = new ImageView(this);
        backdrop.setScaleType(ImageView.ScaleType.CENTER_CROP);
        card.addView(backdrop, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, cardH));
        PosterLoader.load(backdrop, !bgUrl.isEmpty() ? bgUrl : poster, getResources().getDisplayMetrics().widthPixels);

        // Dark gradient scrim for crisp text contrast on any YouTube/Morphe theme
        View scrim = new View(this);
        scrim.setBackground(new GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            new int[]{Color.TRANSPARENT, Color.argb(120, 0, 0, 0), Color.argb(235, 8, 8, 10)}
        ));
        card.addView(scrim, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, cardH));

        LinearLayout overlay = new LinearLayout(this);
        overlay.setOrientation(LinearLayout.VERTICAL);
        overlay.setGravity(Gravity.BOTTOM);
        overlay.setPadding(dp(14), dp(12), dp(14), dp(12));

        TextView tView = label(title, 19, true, Color.WHITE);
        tView.setMaxLines(2);
        tView.setEllipsize(TextUtils.TruncateAt.END);
        overlay.addView(tView);

        StringBuilder metaLine = new StringBuilder();
        metaLine.append("series".equals(type) ? "Series" : "Movie");
        if (!year.isEmpty()) metaLine.append(" · ").append(year);
        if (!rating.isEmpty()) metaLine.append(" · ★ ").append(rating);
        TextView mView = label(metaLine.toString(), 11, false, Color.argb(220, 235, 235, 235));
        mView.setPadding(0, dp(3), 0, dp(10));
        overlay.addView(mView);

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setGravity(Gravity.CENTER_VERTICAL);

        Button watchBtn = primaryRoundedButton("▶  Watch");
        watchBtn.setOnClickListener(v -> openDetailsDialog(id, type, title, poster));
        actions.addView(watchBtn, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(36)));

        boolean saved = libraryStore.isSaved(id, type);
        Button saveBtn = new Button(this);
        saveBtn.setText(saved ? "✓ Saved" : "+ Save");
        saveBtn.setAllCaps(false);
        saveBtn.setTextSize(12f);
        saveBtn.setTextColor(Color.WHITE);
        saveBtn.setIncludeFontPadding(false);
        saveBtn.setGravity(Gravity.CENTER);
        saveBtn.setMinHeight(0);
        saveBtn.setMinimumHeight(0);
        saveBtn.setMinWidth(0);
        saveBtn.setMinimumWidth(0);
        saveBtn.setPadding(dp(14), dp(6), dp(14), dp(6));
        saveBtn.setBackground(roundedBg(Color.argb(140, 24, 24, 28), 10, Color.argb(90, 255, 255, 255), 1));
        saveBtn.setOnClickListener(v -> {
            LibraryStore.SavedItem si = new LibraryStore.SavedItem();
            si.id = id; si.type = type; si.name = title; si.poster = poster; si.year = year;
            si.rating = rating.isEmpty() ? "" : "IMDb " + rating;
            libraryStore.toggleSaved(si);
            renderHeroCard();
        });
        LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(36));
        slp.setMargins(dp(8), 0, 0, 0);
        actions.addView(saveBtn, slp);

        overlay.addView(actions);

        // Minimal carousel dots
        if (heroItems.size() > 1) {
            LinearLayout dots = new LinearLayout(this);
            dots.setOrientation(LinearLayout.HORIZONTAL);
            dots.setGravity(Gravity.CENTER_VERTICAL);
            dots.setPadding(0, dp(10), 0, 0);
            for (int i = 0; i < heroItems.size(); i++) {
                View dot = new View(this);
                boolean active = i == (heroIndex % heroItems.size());
                dot.setBackground(roundedBg(active ? accentColor : Color.argb(130, 255, 255, 255), 3, 0, 0));
                LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams(active ? dp(18) : dp(6), dp(4));
                dlp.setMargins(0, 0, dp(5), 0);
                final int idx = i;
                dot.setOnClickListener(v -> {
                    heroIndex = idx;
                    renderHeroCard();
                });
                dots.addView(dot, dlp);
            }
            overlay.addView(dots);
        }

        card.addView(overlay, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, cardH));
        card.setOnClickListener(v -> openDetailsDialog(id, type, title, poster));
        heroSlot.addView(card);

        if (heroItems.size() > 1 && libraryStore.getAutoRotateHero()) {
            main.postDelayed(heroAutoAdvance, 6500L);
        }
    }

    private void renderShelfItems(LinearLayout parent, List<JSONObject> items, String fallbackType) {
        int shelfRows = libraryStore.getShelfRows();
        if (shelfRows <= 1) {
            HorizontalScrollView hsv = new HorizontalScrollView(this);
            hsv.setHorizontalScrollBarEnabled(false);
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            int limit = Math.min(items.size(), 16);
            for (int i = 0; i < limit; i++) {
                row.addView(posterCardFromMeta(items.get(i), fallbackType, false, 0));
            }
            hsv.addView(row);
            parent.addView(hsv);
            if (!items.isEmpty()) {
                String shelfKey = activeTab + "|" + fallbackType + "|" + items.get(0).optString("id", "");
                Integer x = shelfScrollMemory.get(shelfKey);
                if (x != null) hsv.post(() -> hsv.scrollTo(x, 0));
                hsv.setOnScrollChangeListener((v, sx, sy, ox, oy) -> shelfScrollMemory.put(shelfKey, sx));
            }
        } else {
            int maxItems = Math.min(items.size(), shelfRows * 3);
            renderPosterGrid(parent, items.subList(0, maxItems), fallbackType, null);
        }
    }

    // ==================== SEARCH & DISCOVER TAB ====================
    private void renderSearchTab() {
        LinearLayout searchBar = new LinearLayout(this);
        searchBar.setOrientation(LinearLayout.HORIZONTAL);
        searchBar.setGravity(Gravity.CENTER_VERTICAL);
        searchBar.setBackground(roundedBg(surfaceColor, 12, dividerColor, 1));
        searchBar.setPadding(dp(12), dp(4), dp(6), dp(4));

        EditText input = new EditText(this);
        input.setHint("Search movies, series...");
        input.setText(lastSearchQuery);
        input.setSingleLine(true);
        input.setTextSize(14f);
        input.setTextColor(textPrimary);
        input.setHintTextColor(textSecondary);
        input.setBackgroundColor(Color.TRANSPARENT);
        searchBar.addView(input, new LinearLayout.LayoutParams(0, dp(38), 1f));

        TextView clearBtn = label("×", 18, true, textSecondary);
        clearBtn.setPadding(dp(8), 0, dp(8), 0);
        clearBtn.setVisibility(lastSearchQuery.isEmpty() ? View.GONE : View.VISIBLE);
        searchBar.addView(clearBtn);

        Button goBtn = primaryRoundedButton("Go");
        goBtn.setTextSize(12f);
        goBtn.setPadding(dp(14), 0, dp(14), 0);
        searchBar.addView(goBtn, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(34)));

        bodyContainer.addView(searchBar);

        LinearLayout recentSlot = new LinearLayout(this);
        recentSlot.setOrientation(LinearLayout.VERTICAL);
        bodyContainer.addView(recentSlot);

        LinearLayout contentSlot = new LinearLayout(this);
        contentSlot.setOrientation(LinearLayout.VERTICAL);
        bodyContainer.addView(contentSlot);

        final boolean[] suppressWatcher = {false};
        final Runnable renderRecents = () -> {
            recentSlot.removeAllViews();
            if (!lastSearchQuery.isEmpty()) return;
            List<String> recents = libraryStore.getRecentSearches();
            if (recents.isEmpty()) return;
            LinearLayout rHead = new LinearLayout(this);
            rHead.setOrientation(LinearLayout.HORIZONTAL);
            rHead.setGravity(Gravity.CENTER_VERTICAL);
            rHead.setPadding(0, dp(10), 0, dp(4));
            rHead.addView(label("Recent searches", 12, true, textSecondary),
                new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
            Button clearRec = flatButton("Clear", textSecondary);
            clearRec.setTextSize(11f);
            clearRec.setOnClickListener(v -> {
                libraryStore.clearRecentSearches();
                recentSlot.removeAllViews();
            });
            rHead.addView(clearRec, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(28)));
            recentSlot.addView(rHead);

            HorizontalScrollView hsv = new HorizontalScrollView(this);
            hsv.setHorizontalScrollBarEnabled(false);
            LinearLayout chips = new LinearLayout(this);
            chips.setOrientation(LinearLayout.HORIZONTAL);
            for (String term : recents) {
                Button chip = outlineButton(term);
                chip.setTextSize(11f);
                chip.setOnClickListener(v -> {
                    suppressWatcher[0] = true;
                    input.setText(term);
                    input.setSelection(term.length());
                    suppressWatcher[0] = false;
                    lastSearchQuery = term;
                    libraryStore.addRecentSearch(term);
                    clearBtn.setVisibility(View.VISIBLE);
                    recentSlot.removeAllViews();
                    executeSearch(contentSlot, term);
                });
                LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(30));
                clp.setMargins(0, 0, dp(6), 0);
                chips.addView(chip, clp);
            }
            hsv.addView(chips);
            recentSlot.addView(hsv);
        };

        clearBtn.setOnClickListener(v -> {
            if (pendingSearchRunnable != null) main.removeCallbacks(pendingSearchRunnable);
            suppressWatcher[0] = true;
            input.setText("");
            suppressWatcher[0] = false;
            lastSearchQuery = "";
            clearBtn.setVisibility(View.GONE);
            renderRecents.run();
            renderDiscoverSection(contentSlot);
        });

        goBtn.setOnClickListener(v -> {
            if (pendingSearchRunnable != null) main.removeCallbacks(pendingSearchRunnable);
            String q = input.getText().toString().trim();
            if (q.isEmpty()) {
                lastSearchQuery = "";
                clearBtn.setVisibility(View.GONE);
                renderRecents.run();
                renderDiscoverSection(contentSlot);
                return;
            }
            lastSearchQuery = q;
            libraryStore.addRecentSearch(q);
            clearBtn.setVisibility(View.VISIBLE);
            recentSlot.removeAllViews();
            executeSearch(contentSlot, q);
        });

        input.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override
            public void afterTextChanged(Editable s) {
                if (suppressWatcher[0]) return;
                searchGeneration++;
                discoverGeneration++;
                if (pendingSearchRunnable != null) {
                    main.removeCallbacks(pendingSearchRunnable);
                    pendingSearchRunnable = null;
                }
                String q = s.toString().trim();
                clearBtn.setVisibility(q.isEmpty() ? View.GONE : View.VISIBLE);
                if (q.isEmpty()) {
                    lastSearchQuery = "";
                    renderRecents.run();
                    renderDiscoverSection(contentSlot);
                    return;
                }
                if (q.length() < 2) {
                    lastSearchQuery = "";
                    contentSlot.removeAllViews();
                    contentSlot.addView(label("Type at least 2 characters to search.", 12, false, textSecondary));
                    return;
                }
                pendingSearchRunnable = () -> {
                    if (!"search".equals(activeTab)) return;
                    lastSearchQuery = q;
                    recentSlot.removeAllViews();
                    executeSearch(contentSlot, q);
                };
                main.postDelayed(pendingSearchRunnable, 450L);
            }
        });

        if (!lastSearchQuery.isEmpty()) {
            executeSearch(contentSlot, lastSearchQuery);
        } else {
            renderRecents.run();
            renderDiscoverSection(contentSlot);
        }
    }

    private void executeSearch(LinearLayout target, String query) {
        final int requestId = ++searchGeneration;
        target.removeAllViews();
        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(0, dp(10), 0, dp(6));
        top.addView(label("Results for \"" + query + "\"", 14, true, textPrimary),
            new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        Button backBtn = flatButton("Back to Discover", accentColor);
        backBtn.setTextSize(11f);
        backBtn.setOnClickListener(v -> {
            lastSearchQuery = "";
            renderActiveTab();
        });
        top.addView(backBtn);
        target.addView(top);

        target.addView(label("Searching installed addons...", 12, false, textSecondary));

        safeExec(() -> {
            List<CatalogRef> searchRefs = collectCatalogs("all", false);
            List<Future<StremioClient.Result<JSONObject>>> futures = new ArrayList<>();
            try {
                for (CatalogRef ref : searchRefs) {
                    futures.add(manifestPool.submit(() ->
                        client.fetchCatalog(ref.addon.manifestUrl, ref.type, ref.id, null, query)
                    ));
                }
            } catch (Throwable ignored) {
                return;
            }
            List<JSONObject> found = new ArrayList<>();
            Set<String> seenIds = new HashSet<>();
            for (Future<StremioClient.Result<JSONObject>> f : futures) {
                StremioClient.Result<JSONObject> res = null;
                try { res = f.get(); } catch (Throwable ignored) {}
                JSONArray metas = (res != null && res.data != null) ? res.data.optJSONArray("metas") : null;
                if (metas == null) continue;
                for (int i = 0; i < metas.length(); i++) {
                    JSONObject m = metas.optJSONObject(i);
                    if (m == null) continue;
                    String id = m.optString("id", "");
                    String identity = m.optString("type", "movie") + ":" + id;
                    if (!id.isEmpty() && !seenIds.add(identity)) continue;
                    found.add(m);
                }
            }
            main.post(() -> {
                if (isFinishing() || isDestroyed() || !"search".equals(activeTab)
                    || requestId != searchGeneration) return;
                target.removeViews(1, Math.max(0, target.getChildCount() - 1));
                if (found.isEmpty()) {
                    target.addView(label("No matches found across your addons.", 13, false, textSecondary));
                    return;
                }
                renderPosterGrid(target, found.subList(0, Math.min(found.size(), 30)), "movie", null);
            });
        });
    }

    private void renderDiscoverSection(LinearLayout target) {
        target.removeAllViews();
        target.addView(sectionHeader("Discover"));

        if (addons.isEmpty()) {
            target.addView(label("Install a Stremio addon in Settings to browse Discover catalogs.", 13, false, textSecondary));
            return;
        }

        // Dynamic catalog type filter (All / Movies / Series + any custom addon types like Anime, TV)
        List<String> extraTypes = new ArrayList<>();
        for (CatalogRef cr : collectCatalogs("all", true)) {
            if (!"movie".equals(cr.type) && !"series".equals(cr.type) && !extraTypes.contains(cr.type)) {
                extraTypes.add(cr.type);
            }
        }
        List<String[]> typeOpts = new ArrayList<>();
        typeOpts.add(new String[]{"all", "All"});
        typeOpts.add(new String[]{"movie", "Movies"});
        typeOpts.add(new String[]{"series", "Series"});
        for (String et : extraTypes) {
            String cap = et.length() > 1 ? Character.toUpperCase(et.charAt(0)) + et.substring(1) : et.toUpperCase();
            typeOpts.add(new String[]{et, cap});
        }
        target.addView(segmentedRow(
            typeOpts.toArray(new String[0][]),
            discoverType,
            val -> {
                discoverType = val;
                discoverCatalogIdx = 0;
                renderDiscoverSection(target);
            }
        ));

        List<CatalogRef> catalogs = collectCatalogs(discoverType);
        if (catalogs.isEmpty()) {
            target.addView(label("No matching catalogs for this filter.", 13, false, textSecondary));
            return;
        }
        if (discoverCatalogIdx >= catalogs.size()) discoverCatalogIdx = 0;

        // Catalog Source & Sort spinners side-by-side
        LinearLayout controls = new LinearLayout(this);
        controls.setOrientation(LinearLayout.HORIZONTAL);
        controls.setPadding(0, dp(8), 0, dp(6));

        String[] sourceNames = new String[catalogs.size()];
        for (int i = 0; i < catalogs.size(); i++) sourceNames[i] = catalogs.get(i).label;
        Spinner sourceSpinner = styledSpinner(sourceNames, discoverCatalogIdx);
        LinearLayout.LayoutParams sLp = new LinearLayout.LayoutParams(0, dp(38), 1.35f);
        sLp.setMargins(0, 0, dp(6), 0);
        controls.addView(sourceSpinner, sLp);

        final String[] sortKeys = {"featured", "rating", "newest"};
        final String[] sortLabels = {"Featured", "Top rated", "Newest"};
        int sortIdx = "rating".equals(discoverSort) ? 1 : ("newest".equals(discoverSort) ? 2 : 0);
        Spinner sortSpinner = styledSpinner(sortLabels, sortIdx);
        controls.addView(sortSpinner, new LinearLayout.LayoutParams(0, dp(38), 1f));
        target.addView(controls);

        // Genre chips row
        HorizontalScrollView genreScroll = new HorizontalScrollView(this);
        genreScroll.setHorizontalScrollBarEnabled(false);
        genreScroll.setPadding(0, dp(2), 0, dp(8));
        LinearLayout genreRow = new LinearLayout(this);
        genreRow.setOrientation(LinearLayout.HORIZONTAL);
        for (String g : DISCOVER_GENRES) {
            boolean active = g.equals(discoverGenre);
            Button chip = new Button(this);
            chip.setText(g);
            chip.setAllCaps(false);
            chip.setTextSize(11f);
            chip.setTextColor(active ? Color.WHITE : textPrimary);
            chip.setIncludeFontPadding(false);
            chip.setGravity(Gravity.CENTER);
            chip.setMinHeight(0);
            chip.setMinimumHeight(0);
            chip.setMinWidth(0);
            chip.setMinimumWidth(0);
            chip.setPadding(dp(12), dp(5), dp(12), dp(5));
            chip.setBackground(roundedBg(active ? accentColor : surfaceColor, 10, active ? 0 : dividerColor, active ? 0 : 1));
            chip.setOnClickListener(v -> {
                discoverGenre = g;
                renderDiscoverSection(target);
            });
            LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(30));
            clp.setMargins(0, 0, dp(6), 0);
            genreRow.addView(chip, clp);
        }
        genreScroll.addView(genreRow);
        target.addView(genreScroll);

        LinearLayout gridSlot = new LinearLayout(this);
        gridSlot.setOrientation(LinearLayout.VERTICAL);
        target.addView(gridSlot);

        CatalogRef chosen = catalogs.get(discoverCatalogIdx);
        loadDiscoverGrid(gridSlot, chosen);

        sourceSpinner.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            boolean init = true;
            @Override
            public void onItemSelected(AdapterView<?> parent, View view, int pos, long id) {
                if (init) { init = false; return; }
                discoverCatalogIdx = pos;
                loadDiscoverGrid(gridSlot, catalogs.get(pos));
            }
            @Override public void onNothingSelected(AdapterView<?> parent) {}
        });

        sortSpinner.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            boolean init = true;
            @Override
            public void onItemSelected(AdapterView<?> parent, View view, int pos, long id) {
                if (init) { init = false; return; }
                discoverSort = sortKeys[pos];
                loadDiscoverGrid(gridSlot, catalogs.get(discoverCatalogIdx));
            }
            @Override public void onNothingSelected(AdapterView<?> parent) {}
        });
    }

    private void loadDiscoverGrid(LinearLayout gridSlot, CatalogRef ref) {
        final int requestId = ++discoverGeneration;
        gridSlot.removeAllViews();
        gridSlot.addView(label("Loading " + ref.label + "...", 12, false, textSecondary));
        final String genre = "All".equals(discoverGenre) ? null : discoverGenre;
        final String sort = discoverSort;

        safeExec(() -> {
            StremioClient.Result<JSONObject> res =
                client.fetchCatalog(ref.addon.manifestUrl, ref.type, ref.id, genre, null);
            JSONArray metas = res.data != null ? res.data.optJSONArray("metas") : null;
            List<JSONObject> list = new ArrayList<>();
            if (metas != null) {
                for (int i = 0; i < metas.length(); i++) {
                    JSONObject m = metas.optJSONObject(i);
                    if (m != null) list.add(m);
                }
            }
            if ("rating".equals(sort)) {
                list.sort((a, b) -> Double.compare(parseRating(b.optString("imdbRating", "0")), parseRating(a.optString("imdbRating", "0"))));
            } else if ("newest".equals(sort)) {
                list.sort((a, b) -> Integer.compare(parseYear(b.optString("releaseInfo", "0")), parseYear(a.optString("releaseInfo", "0"))));
            }
            main.post(() -> {
                if (isFinishing() || isDestroyed() || !"search".equals(activeTab)
                    || requestId != discoverGeneration) return;
                gridSlot.removeAllViews();
                if (list.isEmpty()) {
                    gridSlot.addView(label("No titles found for this filter.", 13, false, textSecondary));
                    return;
                }
                renderPosterGrid(gridSlot, list.subList(0, Math.min(list.size(), 30)), ref.type, null);
            });
        });
    }

    // ==================== LIBRARY TAB ====================
    private void renderLibraryTab() {
        if (activeCollectionId != null) {
            renderCollectionDetailView(activeCollectionId);
            return;
        }

        // Continue Watching moved to Library top row with progress bar
        List<LibraryStore.ProgressItem> cw = libraryStore.getContinueWatching();
        if (!cw.isEmpty()) {
            bodyContainer.addView(sectionHeader("Continue watching"));
            HorizontalScrollView hsv = new HorizontalScrollView(this);
            hsv.setHorizontalScrollBarEnabled(false);
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            for (LibraryStore.ProgressItem p : cw) {
                int pct = p.durationMs > 0 ? (int) Math.min(100, (p.positionMs * 100L) / p.durationMs) : 0;
                JSONObject o = new JSONObject();
                try {
                    o.put("id", p.metaId);
                    o.put("type", p.type);
                    o.put("name", p.name);
                    o.put("poster", p.poster);
                    o.put("releaseInfo", p.episodeLabel != null && !p.episodeLabel.isEmpty() ? p.episodeLabel : pct + "% watched");
                } catch (Throwable ignored) {}
                FrameLayout cwCell = new FrameLayout(this);
                View cwCard = posterCardFromMeta(o, p.type, false, Math.max(4, pct));
                cwCell.addView(cwCard);
                TextView dismissBtn = label("×", 13, true, Color.WHITE);
                dismissBtn.setGravity(Gravity.CENTER);
                dismissBtn.setBackground(roundedBg(Color.argb(200, 18, 18, 22), 12, 0, 0));
                final String rmVideoId = p.videoId;
                dismissBtn.setOnClickListener(v -> {
                    libraryStore.removeProgress(rmVideoId);
                    renderActiveTab();
                });
                FrameLayout.LayoutParams dLp = new FrameLayout.LayoutParams(dp(22), dp(22), Gravity.TOP | Gravity.END);
                dLp.setMargins(0, dp(4), dp(12), 0);
                cwCell.addView(dismissBtn, dLp);
                row.addView(cwCell);
            }
            hsv.addView(row);
            bodyContainer.addView(hsv);
        }

        // Collections section with inline + New creator
        bodyContainer.addView(sectionHeader("Collections"));
        LinearLayout newColRow = new LinearLayout(this);
        newColRow.setOrientation(LinearLayout.HORIZONTAL);
        newColRow.setGravity(Gravity.CENTER_VERTICAL);
        newColRow.setPadding(0, 0, 0, dp(8));

        EditText colInput = new EditText(this);
        colInput.setHint("New collection name...");
        colInput.setSingleLine(true);
        colInput.setTextSize(13f);
        colInput.setTextColor(textPrimary);
        colInput.setHintTextColor(textSecondary);
        colInput.setBackground(roundedBg(surfaceColor, 10, dividerColor, 1));
        colInput.setPadding(dp(12), dp(8), dp(12), dp(8));
        newColRow.addView(colInput, new LinearLayout.LayoutParams(0, dp(38), 1f));

        Button createColBtn = primaryRoundedButton("+ New");
        createColBtn.setTextSize(12f);
        createColBtn.setOnClickListener(v -> {
            String name = colInput.getText().toString().trim();
            if (!name.isEmpty()) {
                libraryStore.createCollection(name);
                renderActiveTab();
            }
        });
        LinearLayout.LayoutParams cLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(38));
        cLp.setMargins(dp(8), 0, 0, 0);
        newColRow.addView(createColBtn, cLp);
        bodyContainer.addView(newColRow);

        List<LibraryStore.CollectionItem> cols = libraryStore.getCollections();
        if (cols.isEmpty()) {
            bodyContainer.addView(label("Group saved movies & series into custom collections.", 12, false, textSecondary));
        } else {
            HorizontalScrollView colHsv = new HorizontalScrollView(this);
            colHsv.setHorizontalScrollBarEnabled(false);
            LinearLayout colRow = new LinearLayout(this);
            colRow.setOrientation(LinearLayout.HORIZONTAL);
            for (LibraryStore.CollectionItem col : cols) {
                LinearLayout card = new LinearLayout(this);
                card.setOrientation(LinearLayout.VERTICAL);
                card.setBackground(roundedBg(surfaceColor, 12, dividerColor, 1));
                card.setPadding(dp(12), dp(10), dp(12), dp(10));
                HostUiBridge.applyHostRipple(card);

                TextView cTitle = label(col.name, 13, true, textPrimary);
                cTitle.setSingleLine(true);
                cTitle.setEllipsize(TextUtils.TruncateAt.END);
                card.addView(cTitle);

                String meta = col.items.size() + (col.items.size() == 1 ? " title" : " titles")
                    + (col.showOnHome ? " · On Home" : "");
                card.addView(label(meta, 11, false, col.showOnHome ? accentColor : textSecondary));

                final String colId = col.id;
                card.setOnClickListener(v -> {
                    activeCollectionId = colId;
                    renderActiveTab();
                });
                LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(156), ViewGroup.LayoutParams.WRAP_CONTENT);
                lp.setMargins(0, 0, dp(8), 0);
                colRow.addView(card, lp);
            }
            colHsv.addView(colRow);
            bodyContainer.addView(colHsv);
        }

        // Saved Library 3-column grid with sort controls
        List<LibraryStore.SavedItem> saved = new ArrayList<>(libraryStore.getSavedItems());
        String libSort = libraryStore.getLibrarySort();
        if ("title".equals(libSort)) {
            saved.sort((a, b) -> (a.name != null ? a.name : "").compareToIgnoreCase(b.name != null ? b.name : ""));
        } else if ("year".equals(libSort)) {
            saved.sort((a, b) -> Integer.compare(parseYear(b.year != null ? b.year : "0"), parseYear(a.year != null ? a.year : "0")));
        }

        LinearLayout savedHeader = new LinearLayout(this);
        savedHeader.setOrientation(LinearLayout.HORIZONTAL);
        savedHeader.setGravity(Gravity.CENTER_VERTICAL);
        savedHeader.setPadding(0, dp(14), 0, dp(7));
        savedHeader.addView(label("Saved library (" + saved.size() + ")", 14, true, textPrimary),
            new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        bodyContainer.addView(savedHeader);

        if (!saved.isEmpty()) {
            bodyContainer.addView(segmentedRow(
                new String[][]{{"recent", "Recent"}, {"title", "A–Z"}, {"year", "Year"}},
                libSort,
                val -> {
                    libraryStore.setLibrarySort(val);
                    renderActiveTab();
                }
            ));
            bodyContainer.addView(spacer(8));
        }

        if (saved.isEmpty()) {
            bodyContainer.addView(label("No saved titles yet. Tap + Save on any movie or series.", 13, false, textSecondary));
            return;
        }
        List<JSONObject> metas = new ArrayList<>();
        for (LibraryStore.SavedItem si : saved) {
            try {
                JSONObject o = new JSONObject();
                o.put("id", si.id);
                o.put("type", si.type);
                o.put("name", si.name);
                o.put("poster", si.poster);
                o.put("releaseInfo", si.year != null ? si.year : "");
                metas.add(o);
            } catch (Throwable ignored) {}
        }
        renderPosterGrid(bodyContainer, metas, "movie", null);
    }

    private void renderCollectionDetailView(String colId) {
        LibraryStore.CollectionItem targetCol = null;
        for (LibraryStore.CollectionItem c : libraryStore.getCollections()) {
            if (colId.equals(c.id)) { targetCol = c; break; }
        }
        if (targetCol == null) {
            activeCollectionId = null;
            renderLibraryTab();
            return;
        }
        final LibraryStore.CollectionItem col = targetCol;

        Button backBtn = flatButton("← All Library", textSecondary);
        backBtn.setTextSize(12f);
        backBtn.setOnClickListener(v -> {
            activeCollectionId = null;
            renderActiveTab();
        });
        bodyContainer.addView(backBtn, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(34)));

        bodyContainer.addView(label(col.name, 19, true, textPrimary));

        // Rename / Show on Home / Delete action bar
        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setPadding(0, dp(8), 0, dp(10));

        Button renameBtn = outlineButton("Rename");
        renameBtn.setOnClickListener(v -> promptRenameCollection(col));
        actions.addView(renameBtn, marginRight(0, 6));

        Button pinBtn = outlineButton(col.showOnHome ? "★ On Home" : "Pin to Home");
        pinBtn.setTextColor(col.showOnHome ? accentColor : textPrimary);
        pinBtn.setOnClickListener(v -> {
            libraryStore.toggleCollectionHome(col.id);
            renderActiveTab();
        });
        actions.addView(pinBtn, marginRight(0, 6));

        Button deleteBtn = outlineButton("Delete");
        deleteBtn.setTextColor(accentColor);
        deleteBtn.setOnClickListener(v -> new AlertDialog.Builder(this)
            .setTitle("Delete collection?")
            .setMessage("Remove \"" + col.name + "\"? Saved items stay in your library.")
            .setPositiveButton("Delete", (d, w) -> {
                libraryStore.deleteCollection(col.id);
                activeCollectionId = null;
                renderActiveTab();
            })
            .setNegativeButton("Cancel", null)
            .show());
        actions.addView(deleteBtn);
        bodyContainer.addView(actions);

        if (col.items.isEmpty()) {
            bodyContainer.addView(label("This collection is empty. Add titles from below or from any Details page.", 12, false, textSecondary));
        } else {
            List<JSONObject> colMetas = new ArrayList<>();
            for (LibraryStore.SavedItem si : col.items) {
                try {
                    JSONObject o = new JSONObject();
                    o.put("id", si.id);
                    o.put("type", si.type);
                    o.put("name", si.name);
                    o.put("poster", si.poster);
                    o.put("releaseInfo", si.year != null ? si.year : "");
                    colMetas.add(o);
                } catch (Throwable ignored) {}
            }
            renderPosterGrid(bodyContainer, colMetas, "movie", item -> {
                LibraryStore.SavedItem si = new LibraryStore.SavedItem();
                si.id = item.optString("id", "");
                si.type = item.optString("type", "movie");
                si.name = item.optString("name", "");
                si.poster = item.optString("poster", "");
                libraryStore.toggleInCollection(col.id, si);
                renderActiveTab();
            });
        }

        // Quick Add-from-Library strip
        List<LibraryStore.SavedItem> candidates = new ArrayList<>();
        Set<String> inCol = new HashSet<>();
        for (LibraryStore.SavedItem s : col.items) inCol.add(s.id + ":" + s.type);
        for (LibraryStore.SavedItem s : libraryStore.getSavedItems()) {
            if (!inCol.contains(s.id + ":" + s.type)) candidates.add(s);
        }
        if (!candidates.isEmpty()) {
            bodyContainer.addView(sectionHeader("Add from library"));
            for (LibraryStore.SavedItem s : candidates) {
                LinearLayout row = new LinearLayout(this);
                row.setOrientation(LinearLayout.HORIZONTAL);
                row.setGravity(Gravity.CENTER_VERTICAL);
                row.setPadding(dp(4), dp(8), dp(4), dp(8));
                row.addView(label(s.name + (s.year != null && !s.year.isEmpty() ? " (" + s.year + ")" : ""), 13, false, textPrimary),
                    new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
                Button add = flatButton("+ Add", accentColor);
                add.setTextSize(12f);
                add.setOnClickListener(v -> {
                    libraryStore.toggleInCollection(col.id, s);
                    renderActiveTab();
                });
                row.addView(add);
                bodyContainer.addView(row);
                bodyContainer.addView(divider());
            }
        }
    }

    private void promptRenameCollection(LibraryStore.CollectionItem col) {
        EditText input = new EditText(this);
        input.setText(col.name);
        input.setPadding(dp(16), dp(12), dp(16), dp(12));
        new AlertDialog.Builder(this)
            .setTitle("Rename collection")
            .setView(input)
            .setPositiveButton("Save", (d, w) -> {
                String next = input.getText().toString().trim();
                if (!next.isEmpty()) {
                    libraryStore.renameCollection(col.id, next);
                    renderActiveTab();
                }
            })
            .setNegativeButton("Cancel", null)
            .show();
    }

    // ==================== SETTINGS TAB (ORGANIZED HUB + 6 SUB-PAGES) ====================
    private String settingsHeaderTitle(String page) {
        if (page == null) return "Settings";
        switch (page) {
            case "appearance": return "Appearance";
            case "home": return "Home & Layout";
            case "addons": return "Addons & Sources";
            case "playback": return "Playback & Player";
            case "languages": return "Audio & Subtitles";
            case "data": return "Data & Storage";
            default: return "Settings";
        }
    }

    private String formatBytes(long bytes) {
        if (bytes < 1024L) return bytes + " B";
        double kb = bytes / 1024.0;
        if (kb < 1024.0) return String.format(java.util.Locale.US, "%.0f KB", kb);
        return String.format(java.util.Locale.US, "%.1f MB", kb / 1024.0);
    }

    private String themeDisplayName(String mode) {
        if ("dark".equals(mode)) return "Dark";
        if ("amoled".equals(mode)) return "AMOLED";
        if ("light".equals(mode)) return "Light";
        return "Auto";
    }

    private String streamSortDisplay(String sort) {
        if ("size".equals(sort)) return "Smallest";
        if ("addon".equals(sort)) return "Addon";
        return "Quality";
    }

    private void refreshCacheStatsAsync(Runnable onDone) {
        safeExec(() -> {
            long[] p = PosterLoader.getCacheStats(this);
            long[] c = StremioClient.getCacheStats(this);
            cachedPosterStats = p[0] + " files · " + formatBytes(p[1]);
            cachedCatalogStats = c[0] + " files · " + formatBytes(c[1]);
            cachedStorageSummary = formatBytes(p[1] + c[1]);
            main.post(() -> {
                if (!isFinishing() && !isDestroyed() && onDone != null) onDone.run();
            });
        });
    }

    private void renderSettingsTab() {
        if (settingsPage == null) {
            renderSettingsRoot();
            return;
        }
        switch (settingsPage) {
            case "appearance": renderAppearancePage(); break;
            case "home": renderHomePage(); break;
            case "addons": renderAddonsPage(); break;
            case "playback": renderPlaybackPage(); break;
            case "languages": renderLanguagePage(); break;
            default: renderDataPage(); break;
        }
    }

    private void openSettingsPage(String page) {
        settingsPage = page;
        if (page != null) {
            scrollMemory.remove(screenKey());
        }
        renderActiveTab();
    }

    private void renderSettingsRoot() {
        int enabledAddons = 0;
        for (LoadedAddon a : addons) {
            if (addonStore.isEnabled(a.manifestUrl)) enabledAddons++;
        }
        int savedCount = libraryStore.getSavedCount();
        int totalCatalogs = collectCatalogs("all").size();
        int visibleCatalogs = 0;
        for (CatalogRef r : collectCatalogs("all")) {
            if (!libraryStore.isCatalogHidden(catalogKey(r))) visibleCatalogs++;
        }

        // Top compact overview metrics card
        LinearLayout summaryCard = new LinearLayout(this);
        summaryCard.setOrientation(LinearLayout.HORIZONTAL);
        GradientDrawable sumBg = new GradientDrawable(
            GradientDrawable.Orientation.LEFT_RIGHT,
            darkMode
                ? new int[]{Color.parseColor("#211216"), surfaceColor}
                : new int[]{Color.parseColor("#FFF2F4"), surfaceColor}
        );
        sumBg.setCornerRadius(dp(14));
        sumBg.setStroke(dp(1), dividerColor);
        summaryCard.setBackground(sumBg);
        summaryCard.setPadding(dp(10), dp(14), dp(10), dp(14));

        final TextView cacheStatTv = label(cachedStorageSummary.isEmpty() ? "…" : cachedStorageSummary, 16, true, textPrimary);
        summaryCard.addView(statTile(String.valueOf(enabledAddons), "Addons", null));
        summaryCard.addView(statDivider());
        summaryCard.addView(statTile(String.valueOf(savedCount), "Saved", null));
        summaryCard.addView(statDivider());
        summaryCard.addView(statTile(null, "Cache", cacheStatTv));
        bodyContainer.addView(summaryCard);

        final TextView storageRowValue = label(cachedStorageSummary.isEmpty() ? "View" : cachedStorageSummary, 11, false, textSecondary);
        refreshCacheStatsAsync(() -> {
            if ("settings".equals(activeTab) && settingsPage == null) {
                cacheStatTv.setText(cachedStorageSummary);
                storageRowValue.setText(cachedStorageSummary);
            }
        });

        // Group 1: General
        bodyContainer.addView(sectionHeader("General"));
        LinearLayout generalCard = settingsCard();
        generalCard.setPadding(dp(12), dp(4), dp(12), dp(4));
        generalCard.addView(settingsNavRow(
            "◐", "Appearance", "Theme and poster density",
            themeDisplayName(libraryStore.getThemeMode()) + " · " + (libraryStore.getCompactPosters() ? "Compact" : "Standard"),
            null, () -> openSettingsPage("appearance")
        ));
        generalCard.addView(divider());
        generalCard.addView(settingsNavRow(
            "⌂", "Home & Layout", "Shelf rows, hero and catalog visibility",
            libraryStore.getShelfRows() + (libraryStore.getShelfRows() == 1 ? " row" : " rows")
                + (totalCatalogs > 0 ? " · " + visibleCatalogs + "/" + totalCatalogs : ""),
            null, () -> openSettingsPage("home")
        ));
        generalCard.addView(divider());
        generalCard.addView(settingsNavRow(
            "⊞", "Addons & Sources", "Install, reorder and test manifest links",
            enabledAddons + " active",
            null, () -> openSettingsPage("addons")
        ));
        bodyContainer.addView(generalCard);

        // Group 2: Playback
        bodyContainer.addView(sectionHeader("Playback"));
        LinearLayout playbackCard = settingsCard();
        playbackCard.setPadding(dp(12), dp(4), dp(12), dp(4));
        playbackCard.addView(settingsNavRow(
            "▶", "Playback & Player", "Stream sorting, seek step and buffering",
            streamSortDisplay(libraryStore.getStreamSort()) + " · " + libraryStore.getDoubleTapSeekSec() + "s",
            null, () -> openSettingsPage("playback")
        ));
        playbackCard.addView(divider());
        playbackCard.addView(settingsNavRow(
            "CC", "Audio & Subtitles", "Languages, text size, color and preview",
            languageLabel(libraryStore.getSubLang()),
            null, () -> openSettingsPage("languages")
        ));
        bodyContainer.addView(playbackCard);

        // Group 3: Storage & Info
        bodyContainer.addView(sectionHeader("Storage & Info"));
        LinearLayout storageCard = settingsCard();
        storageCard.setPadding(dp(12), dp(4), dp(12), dp(4));
        storageCard.addView(settingsNavRow(
            "⛁", "Data & Storage", "Backup, restore, cache cleanup and reset",
            null, storageRowValue, () -> openSettingsPage("data")
        ));
        bodyContainer.addView(storageCard);

        TextView footer = label("Nuvio for YouTube · Target YT 21.35.448", 11, false, textSecondary);
        footer.setGravity(Gravity.CENTER);
        footer.setPadding(0, dp(16), 0, dp(6));
        bodyContainer.addView(footer);
    }

    private View statTile(String value, String caption, TextView customValueView) {
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER);
        TextView valTv = customValueView != null ? customValueView : label(value, 16, true, textPrimary);
        valTv.setIncludeFontPadding(false);
        col.addView(valTv);
        TextView capTv = label(caption, 11, false, textSecondary);
        capTv.setIncludeFontPadding(false);
        capTv.setPadding(0, dp(3), 0, 0);
        col.addView(capTv);
        col.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        return col;
    }

    private View statDivider() {
        View v = new View(this);
        v.setBackgroundColor(dividerColor);
        v.setLayoutParams(new LinearLayout.LayoutParams(1, dp(28)));
        return v;
    }

    private View settingsNavRow(
        String iconGlyph, String title, String sub, String valueText, TextView customValue, Runnable onClick
    ) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(0, dp(11), 0, dp(11));
        HostUiBridge.applyHostRipple(row);

        TextView badge = label(iconGlyph, iconGlyph.length() > 1 ? 10 : 14, true, accentColor);
        badge.setIncludeFontPadding(false);
        badge.setGravity(Gravity.CENTER);
        badge.setBackground(roundedBg(
            darkMode ? Color.argb(38, 255, 0, 51) : Color.argb(24, 255, 0, 51),
            10, 0, 0
        ));
        LinearLayout.LayoutParams bLp = new LinearLayout.LayoutParams(dp(34), dp(34));
        bLp.setMargins(0, 0, dp(12), 0);
        row.addView(badge, bLp);

        LinearLayout texts = new LinearLayout(this);
        texts.setOrientation(LinearLayout.VERTICAL);
        texts.addView(label(title, 13, true, textPrimary));
        TextView subTv = label(sub, 11, false, textSecondary);
        subTv.setSingleLine(true);
        subTv.setEllipsize(TextUtils.TruncateAt.END);
        subTv.setPadding(0, dp(1), 0, 0);
        texts.addView(subTv);
        row.addView(texts, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView valTv = customValue != null ? customValue : (valueText != null ? label(valueText, 11, false, textSecondary) : null);
        if (valTv != null) {
            valTv.setIncludeFontPadding(false);
            valTv.setSingleLine(true);
            valTv.setPadding(dp(8), 0, dp(6), 0);
            row.addView(valTv);
        }

        TextView chev = label("›", 18, false, textSecondary);
        chev.setIncludeFontPadding(false);
        row.addView(chev);

        row.setOnClickListener(v -> onClick.run());
        return row;
    }

    private void renderAppearancePage() {
        bodyContainer.addView(sectionHeader("Theme & Display"));
        LinearLayout appCard = settingsCard();
        appCard.addView(label("Theme", 13, true, textPrimary));
        appCard.addView(spacer(6));
        appCard.addView(segmentedRow(
            new String[][]{{"auto", "Auto"}, {"dark", "Dark"}, {"amoled", "AMOLED"}, {"light", "Light"}},
            libraryStore.getThemeMode(),
            val -> {
                if (!val.equals(libraryStore.getThemeMode())) {
                    libraryStore.setThemeMode(val);
                    recreate();
                }
            }
        ));
        appCard.addView(spacer(5));
        appCard.addView(label("Auto detects YouTube's active dark or light appearance.", 11, false, textSecondary));
        appCard.addView(spacer(10));
        appCard.addView(divider());
        appCard.addView(spacer(10));
        appCard.addView(label("Poster size", 13, true, textPrimary));
        appCard.addView(spacer(6));
        appCard.addView(segmentedRow(
            new String[][]{{"standard", "Standard"}, {"compact", "Compact"}},
            libraryStore.getCompactPosters() ? "compact" : "standard",
            val -> {
                libraryStore.setCompactPosters("compact".equals(val));
                renderActiveTab();
            }
        ));
        appCard.addView(spacer(5));
        appCard.addView(label("Compact fits more posters per shelf on smaller screens.", 11, false, textSecondary));
        bodyContainer.addView(appCard);
    }

    private void renderHomePage() {
        bodyContainer.addView(sectionHeader("Layout"));
        LinearLayout layoutCard = settingsCard();
        layoutCard.addView(label("Shelf rows per catalog", 13, true, textPrimary));
        layoutCard.addView(spacer(6));
        layoutCard.addView(segmentedRow(
            new String[][]{{"1", "1"}, {"2", "2"}, {"3", "3"}, {"4", "4"}},
            String.valueOf(libraryStore.getShelfRows()),
            val -> {
                libraryStore.setShelfRows(Integer.parseInt(val));
                renderActiveTab();
            }
        ));
        layoutCard.addView(spacer(6));
        layoutCard.addView(toggleRow("Hide watched titles", "Skip completed items on Home",
            libraryStore.getHideWatched(), v -> { libraryStore.setHideWatched(v); renderActiveTab(); }));
        layoutCard.addView(divider());
        layoutCard.addView(toggleRow("Auto-rotate hero", "Cycle featured titles automatically on Home",
            libraryStore.getAutoRotateHero(), v -> { libraryStore.setAutoRotateHero(v); renderActiveTab(); }));
        bodyContainer.addView(layoutCard);

        List<CatalogRef> catalogs = collectCatalogs("all");
        LinearLayout catHead = new LinearLayout(this);
        catHead.setOrientation(LinearLayout.HORIZONTAL);
        catHead.setGravity(Gravity.CENTER_VERTICAL);
        catHead.setPadding(0, dp(14), 0, dp(7));
        catHead.addView(label("Catalogs on Home (" + catalogs.size() + ")", 14, true, textPrimary),
            new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        if (!catalogs.isEmpty()) {
            List<String> allKeys = new ArrayList<>();
            for (CatalogRef r : catalogs) allKeys.add(catalogKey(r));
            Button showAll = flatButton("Show all", accentColor);
            showAll.setTextSize(11f);
            showAll.setOnClickListener(v -> {
                libraryStore.setManyCatalogsHidden(allKeys, false);
                renderActiveTab();
            });
            catHead.addView(showAll);
            Button hideAll = flatButton("Hide all", textSecondary);
            hideAll.setTextSize(11f);
            hideAll.setOnClickListener(v -> {
                libraryStore.setManyCatalogsHidden(allKeys, true);
                renderActiveTab();
            });
            catHead.addView(hideAll);
        }
        bodyContainer.addView(catHead);

        LinearLayout catCard = settingsCard();
        if (catalogs.isEmpty()) {
            catCard.addView(label("No catalogs yet. Add an addon in Addons & Sources first.", 12, false, textSecondary));
        }
        for (int i = 0; i < catalogs.size(); i++) {
            CatalogRef ref = catalogs.get(i);
            String key = catalogKey(ref);
            if (i > 0) catCard.addView(divider());
            catCard.addView(toggleRow(ref.label, ref.addon.name, !libraryStore.isCatalogHidden(key), v -> {
                libraryStore.setCatalogHidden(key, !v);
                heroItems.clear();
                heroIndex = 0;
                renderActiveTab();
            }));
        }
        bodyContainer.addView(catCard);
    }

    /** Hashed so private addon URLs are not copied into plain preferences. */
    private String catalogKey(CatalogRef ref) {
        return Integer.toHexString((ref.addon.manifestUrl + "|" + ref.type + "|" + ref.id).hashCode());
    }

    private void renderLanguagePage() {
        bodyContainer.addView(sectionHeader("Preferred languages"));
        LinearLayout langCard = settingsCard();
        langCard.setPadding(dp(12), dp(4), dp(12), dp(4));
        langCard.addView(settingsNavRow(
            "♪", "Audio language", "Default track when multiple languages exist",
            languageLabel(libraryStore.getAudioLang()), null,
            () -> pickLanguage("Audio language", false)
        ));
        langCard.addView(divider());
        langCard.addView(settingsNavRow(
            "CC", "Subtitle language", "Auto-selected track & addon subtitle order",
            languageLabel(libraryStore.getSubLang()), null,
            () -> pickLanguage("Subtitle language", true)
        ));
        bodyContainer.addView(langCard);

        bodyContainer.addView(sectionHeader("Subtitle style & preview"));
        LinearLayout subCard = settingsCard();

        // Live preview box
        int sizeIdx = libraryStore.getSubSizeIdx();
        int colorIdx = libraryStore.getSubColorIdx();
        boolean boldSub = libraryStore.getSubBold();
        boolean bgSub = libraryStore.getSubBackground();
        float[] spMap = {12f, 15f, 19f, 22f};
        int[] colorMap = {Color.WHITE, Color.parseColor("#FFE066"), Color.parseColor("#66E5FF")};

        FrameLayout previewBox = new FrameLayout(this);
        previewBox.setBackground(roundedBg(Color.parseColor("#111318"), 10, dividerColor, 1));
        previewBox.setPadding(dp(12), dp(18), dp(12), dp(18));
        TextView previewTv = new TextView(this);
        previewTv.setText("Sample subtitle line");
        previewTv.setTextSize(spMap[Math.max(0, Math.min(3, sizeIdx))]);
        previewTv.setTextColor(colorMap[Math.max(0, Math.min(2, colorIdx))]);
        previewTv.setTypeface(boldSub ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        previewTv.setGravity(Gravity.CENTER);
        previewTv.setIncludeFontPadding(false);
        previewTv.setPadding(dp(10), dp(4), dp(10), dp(4));
        if (bgSub) previewTv.setBackground(roundedBg(Color.argb(190, 0, 0, 0), 6, 0, 0));
        previewBox.addView(previewTv, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER
        ));
        subCard.addView(previewBox);

        subCard.addView(spacer(10));
        subCard.addView(label("Size", 13, true, textPrimary));
        subCard.addView(spacer(6));
        subCard.addView(segmentedRow(
            new String[][]{{"0", "Small"}, {"1", "Normal"}, {"2", "Large"}, {"3", "XL"}},
            String.valueOf(sizeIdx),
            val -> { libraryStore.setSubSizeIdx(Integer.parseInt(val)); renderActiveTab(); }));
        subCard.addView(spacer(10));
        subCard.addView(label("Color", 13, true, textPrimary));
        subCard.addView(spacer(6));
        subCard.addView(segmentedRow(
            new String[][]{{"0", "White"}, {"1", "Yellow"}, {"2", "Cyan"}},
            String.valueOf(colorIdx),
            val -> { libraryStore.setSubColorIdx(Integer.parseInt(val)); renderActiveTab(); }));
        subCard.addView(spacer(6));
        subCard.addView(toggleRow("Bold text", "Heavier subtitle font",
            boldSub, v -> { libraryStore.setSubBold(v); renderActiveTab(); }));
        subCard.addView(divider());
        subCard.addView(toggleRow("Background box", "Dark translucent backdrop behind text",
            bgSub, v -> { libraryStore.setSubBackground(v); renderActiveTab(); }));
        bodyContainer.addView(subCard);
    }

    private String languageLabel(String code) {
        if (code.isEmpty()) return "Default";
        if ("off".equals(code)) return "Off";
        String name = java.util.Locale.forLanguageTag(code).getDisplayLanguage(java.util.Locale.ENGLISH);
        return name.isEmpty() ? code : name;
    }

    private void pickLanguage(String heading, boolean subtitles) {
        List<String> codes = new ArrayList<>();
        codes.add("");
        if (subtitles) codes.add("off");
        Collections.addAll(codes, "en", "bn", "hi", "ar", "tr", "ur", "ja", "ko", "es", "fr");
        CharSequence[] labels = new CharSequence[codes.size()];
        for (int i = 0; i < labels.length; i++) labels[i] = languageLabel(codes.get(i));
        new AlertDialog.Builder(this)
            .setTitle(heading)
            .setItems(labels, (d, idx) -> {
                if (subtitles) libraryStore.setSubLang(codes.get(idx));
                else libraryStore.setAudioLang(codes.get(idx));
                renderActiveTab();
            })
            .show();
    }

    private void renderPlaybackPage() {
        bodyContainer.addView(sectionHeader("Streams & Controls"));
        LinearLayout playCard = settingsCard();
        playCard.addView(label("Stream sorting", 13, true, textPrimary));
        playCard.addView(spacer(6));
        playCard.addView(segmentedRow(
            new String[][]{{"quality", "Quality"}, {"size", "Smallest"}, {"addon", "Addon"}},
            libraryStore.getStreamSort(),
            val -> {
                libraryStore.setStreamSort(val);
                renderActiveTab();
            }
        ));
        playCard.addView(spacer(10));
        playCard.addView(label("Double-tap seek step", 13, true, textPrimary));
        playCard.addView(spacer(6));
        playCard.addView(segmentedRow(
            new String[][]{{"5", "5s"}, {"10", "10s"}, {"15", "15s"}, {"30", "30s"}},
            String.valueOf(libraryStore.getDoubleTapSeekSec()),
            val -> {
                libraryStore.setDoubleTapSeekSec(Integer.parseInt(val));
                renderActiveTab();
            }
        ));
        playCard.addView(spacer(10));
        playCard.addView(label("Buffer preset", 13, true, textPrimary));
        playCard.addView(spacer(6));
        playCard.addView(segmentedRow(
            new String[][]{{"0", "Less data"}, {"1", "Balanced"}, {"2", "Fewer pauses"}},
            String.valueOf(libraryStore.getBufferMode()),
            val -> { libraryStore.setBufferMode(Integer.parseInt(val)); renderActiveTab(); }));
        TextView note = label(
            "Less data saves mobile data. Fewer pauses buffers further ahead for smoother playback. Applies to the next video.",
            11, false, textSecondary
        );
        note.setPadding(0, dp(6), 0, 0);
        playCard.addView(note);
        bodyContainer.addView(playCard);

        bodyContainer.addView(sectionHeader("Behavior"));
        LinearLayout behCard = settingsCard();
        behCard.setPadding(dp(12), dp(4), dp(12), dp(4));
        behCard.addView(toggleRow("Auto-play next episode", "Show countdown banner before episode ends",
            libraryStore.getAutoplayNext(), v -> { libraryStore.setAutoplayNext(v); renderActiveTab(); }));
        behCard.addView(divider());
        behCard.addView(toggleRow("Remember watch progress", "Sync Continue Watching resume times",
            libraryStore.getRememberProgress(), v -> { libraryStore.setRememberProgress(v); renderActiveTab(); }));
        behCard.addView(divider());
        behCard.addView(toggleRow("Auto-open external player on error", "Launch VLC / MX / mpv if ExoPlayer fails",
            libraryStore.getAutoExternalOnError(), v -> { libraryStore.setAutoExternalOnError(v); renderActiveTab(); }));
        bodyContainer.addView(behCard);
    }

    private void renderAddonsPage() {
        bodyContainer.addView(sectionHeader("Addons & Sources"));
        LinearLayout addonCard = settingsCard();
        EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        input.setHint("https://.../manifest.json");
        input.setSingleLine(true);
        input.setTextSize(13f);
        input.setTextColor(textPrimary);
        input.setHintTextColor(textSecondary);
        input.setBackground(roundedBg(bgColor, 10, dividerColor, 1));
        input.setPadding(dp(12), dp(9), dp(12), dp(9));
        addonCard.addView(input);

        Button addBtn = primaryRoundedButton("Install addon");
        LinearLayout.LayoutParams btnLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(40));
        btnLp.setMargins(0, dp(8), 0, dp(6));
        addonCard.addView(addBtn, btnLp);

        Button browsePublicBtn = outlineButton(showPublicAddons ? "Hide public addons" : "+ Browse public addons");
        LinearLayout.LayoutParams pubLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(36));
        pubLp.setMargins(0, 0, 0, dp(6));
        browsePublicBtn.setOnClickListener(v -> {
            showPublicAddons = !showPublicAddons;
            renderActiveTab();
        });
        addonCard.addView(browsePublicBtn, pubLp);

        if (showPublicAddons) {
            String[][] publicCatalogs = {
                {"Cinemeta (Catalogs & Metadata)", "https://v3-cinemeta.strem.io/manifest.json"},
                {"OpenSubtitles v3 (Subtitles)", "https://opensubtitles-v3.strem.io/manifest.json"}
            };
            for (String[] pub : publicCatalogs) {
                LinearLayout pRow = new LinearLayout(this);
                pRow.setOrientation(LinearLayout.HORIZONTAL);
                pRow.setGravity(Gravity.CENTER_VERTICAL);
                pRow.setBackground(roundedBg(bgColor, 10, dividerColor, 1));
                pRow.setPadding(dp(10), dp(7), dp(8), dp(7));
                LinearLayout.LayoutParams pLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                pLp.setMargins(0, 0, 0, dp(6));
                pRow.addView(label(pub[0], 12, false, textPrimary),
                    new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
                boolean already = addonStore.getManifestUrls().contains(pub[1]);
                Button pAdd = flatButton(already ? "Added" : "Add", already ? textSecondary : accentColor);
                pAdd.setTextSize(11f);
                pAdd.setEnabled(!already);
                pAdd.setOnClickListener(v -> {
                    addonStore.addManifestUrl(pub[1]);
                    reloadAddonsAndRender();
                });
                pRow.addView(pAdd, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(30)));
                addonCard.addView(pRow, pLp);
            }
        }

        addonCard.addView(label(
            "Manifest links are encrypted with Android Keystore AES-256-GCM inside private app storage.",
            11, false, textSecondary
        ));

        addBtn.setOnClickListener(v -> {
            String raw = input.getText().toString().trim();
            if (raw.isEmpty()) return;
            Toast.makeText(this, "Checking manifest...", Toast.LENGTH_SHORT).show();
            safeExec(() -> {
                StremioClient.Result<JSONObject> res = client.fetchManifest(raw);
                main.post(() -> {
                    if (isFinishing() || isDestroyed()) return;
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

        for (int i = 0; i < addons.size(); i++) {
            LoadedAddon addon = addons.get(i);
            final int idx = i;
            boolean enabled = addonStore.isEnabled(addon.manifestUrl);
            addonCard.addView(spacer(8));
            addonCard.addView(divider());
            addonCard.addView(spacer(8));
            boolean revealed = revealedAddonUrls.contains(addon.manifestUrl);

            LinearLayout titleRow = new LinearLayout(this);
            titleRow.setOrientation(LinearLayout.HORIZONTAL);
            titleRow.setGravity(Gravity.CENTER_VERTICAL);
            TextView aName = label(addon.name + (enabled ? "" : " (paused)"), 13, true, enabled ? textPrimary : textSecondary);
            titleRow.addView(aName, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

            titleRow.addView(buildSwitch(enabled), new LinearLayout.LayoutParams(dp(42), dp(24)));
            titleRow.setOnClickListener(v -> {
                addonStore.setEnabled(addon.manifestUrl, !enabled);
                heroItems.clear();
                heroIndex = 0;
                renderActiveTab();
            });
            addonCard.addView(titleRow);

            addonCard.addView(label(
                revealed ? addon.manifestUrl : AddonStore.redactForDisplay(addon.manifestUrl),
                11, false, textSecondary
            ));

            String status = addonTestStatus.get(addon.manifestUrl);
            if (status != null && !status.isEmpty()) {
                addonCard.addView(label(status, 10, false, status.startsWith("OK") ? Color.rgb(74, 222, 128) : accentColor));
            }

            HorizontalScrollView btnScroll = new HorizontalScrollView(this);
            btnScroll.setHorizontalScrollBarEnabled(false);
            LinearLayout rowBtns = new LinearLayout(this);
            rowBtns.setOrientation(LinearLayout.HORIZONTAL);

            Button upBtn = flatButton("↑", idx > 0 ? textPrimary : textSecondary);
            upBtn.setTextSize(12f);
            upBtn.setEnabled(idx > 0);
            upBtn.setOnClickListener(v -> {
                addonStore.moveManifestUrl(idx, idx - 1);
                Collections.swap(addons, idx, idx - 1);
                heroItems.clear();
                heroIndex = 0;
                renderActiveTab();
            });
            rowBtns.addView(upBtn, new LinearLayout.LayoutParams(dp(34), dp(32)));

            Button dnBtn = flatButton("↓", idx < addons.size() - 1 ? textPrimary : textSecondary);
            dnBtn.setTextSize(12f);
            dnBtn.setEnabled(idx < addons.size() - 1);
            dnBtn.setOnClickListener(v -> {
                addonStore.moveManifestUrl(idx, idx + 1);
                Collections.swap(addons, idx, idx + 1);
                heroItems.clear();
                heroIndex = 0;
                renderActiveTab();
            });
            rowBtns.addView(dnBtn, new LinearLayout.LayoutParams(dp(34), dp(32)));

            Button testBtn = flatButton("Test", textPrimary);
            testBtn.setTextSize(11f);
            testBtn.setOnClickListener(v -> {
                addonTestStatus.put(addon.manifestUrl, "Testing...");
                renderActiveTab();
                final long startMs = System.currentTimeMillis();
                safeExec(() -> {
                    StremioClient.Result<JSONObject> tRes = client.testManifestConnection(addon.manifestUrl);
                    long elapsed = Math.max(1L, System.currentTimeMillis() - startMs);
                    String msg = (tRes.error == null && tRes.data != null)
                        ? "OK · " + elapsed + " ms"
                        : "Failed · " + (tRes.error != null ? tRes.error : "Unreachable");
                    main.post(() -> {
                        if (isFinishing() || isDestroyed()) return;
                        addonTestStatus.put(addon.manifestUrl, msg);
                        if ("settings".equals(activeTab)) renderActiveTab();
                    });
                });
            });
            rowBtns.addView(testBtn, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)));

            Button toggleReveal = flatButton(revealed ? "Hide" : "Reveal", textSecondary);
            toggleReveal.setTextSize(11f);
            toggleReveal.setOnClickListener(v -> {
                if (revealed) revealedAddonUrls.remove(addon.manifestUrl);
                else revealedAddonUrls.add(addon.manifestUrl);
                renderActiveTab();
            });
            rowBtns.addView(toggleReveal, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)));

            Button remove = flatButton("Remove", accentColor);
            remove.setTextSize(11f);
            remove.setOnClickListener(v -> new AlertDialog.Builder(this)
                .setTitle("Remove addon?")
                .setMessage("Remove \"" + addon.name + "\" from your installed addons?")
                .setPositiveButton("Remove", (d, w) -> {
                    addonStore.removeManifestUrl(addon.manifestUrl);
                    addonTestStatus.remove(addon.manifestUrl);
                    reloadAddonsAndRender();
                })
                .setNegativeButton("Cancel", null)
                .show());
            rowBtns.addView(remove, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)));

            btnScroll.addView(rowBtns);
            addonCard.addView(btnScroll);
        }
        bodyContainer.addView(addonCard);
    }

    private void renderDataPage() {
        bodyContainer.addView(sectionHeader("Cache usage"));
        LinearLayout cacheCard = settingsCard();
        final TextView posterLine = label(
            cachedPosterStats.isEmpty() ? "Calculating..." : cachedPosterStats, 12, true, textPrimary
        );
        final TextView catalogLine = label(
            cachedCatalogStats.isEmpty() ? "Calculating..." : cachedCatalogStats, 12, true, textPrimary
        );
        LinearLayout pStatRow = new LinearLayout(this);
        pStatRow.setOrientation(LinearLayout.HORIZONTAL);
        pStatRow.setPadding(0, dp(2), 0, dp(6));
        pStatRow.addView(label("Posters cache", 12, false, textSecondary),
            new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        pStatRow.addView(posterLine);
        cacheCard.addView(pStatRow);

        LinearLayout cStatRow = new LinearLayout(this);
        cStatRow.setOrientation(LinearLayout.HORIZONTAL);
        cStatRow.setPadding(0, dp(2), 0, dp(8));
        cStatRow.addView(label("Catalog & metadata cache", 12, false, textSecondary),
            new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        cStatRow.addView(catalogLine);
        cacheCard.addView(cStatRow);

        Button clearCacheBtn = outlineButton("Clear image & catalog cache");
        clearCacheBtn.setOnClickListener(v -> {
            PosterLoader.clearCache(this);
            StremioClient.clearCache(this);
            cachedPosterStats = "0 files · 0 B";
            cachedCatalogStats = "0 files · 0 B";
            cachedStorageSummary = "0 B";
            posterLine.setText(cachedPosterStats);
            catalogLine.setText(cachedCatalogStats);
            Toast.makeText(this, "Cache cleared.", Toast.LENGTH_SHORT).show();
        });
        cacheCard.addView(clearCacheBtn, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(38)));
        bodyContainer.addView(cacheCard);

        refreshCacheStatsAsync(() -> {
            if ("settings".equals(activeTab) && "data".equals(settingsPage)) {
                posterLine.setText(cachedPosterStats);
                catalogLine.setText(cachedCatalogStats);
            }
        });

        bodyContainer.addView(sectionHeader("Backup & Restore"));
        LinearLayout backupCard = settingsCard();
        LinearLayout backupRow = new LinearLayout(this);
        backupRow.setOrientation(LinearLayout.HORIZONTAL);
        Button exportBtn = primaryRoundedButton("Export backup");
        exportBtn.setOnClickListener(v -> {
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("application/json");
            intent.putExtra(Intent.EXTRA_TITLE, "nuvio-backup.json");
            try { startActivityForResult(intent, REQ_EXPORT_BACKUP); }
            catch (Throwable t) { Toast.makeText(this, "No file picker available.", Toast.LENGTH_SHORT).show(); }
        });
        backupRow.addView(exportBtn, new LinearLayout.LayoutParams(0, dp(40), 1f));

        View gap = new View(this);
        backupRow.addView(gap, new LinearLayout.LayoutParams(dp(8), 1));

        Button importBtn = outlineButton("Import backup");
        importBtn.setOnClickListener(v -> {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("application/json");
            try { startActivityForResult(intent, REQ_IMPORT_BACKUP); }
            catch (Throwable t) { Toast.makeText(this, "No file picker available.", Toast.LENGTH_SHORT).show(); }
        });
        backupRow.addView(importBtn, new LinearLayout.LayoutParams(0, dp(40), 1f));
        backupCard.addView(backupRow);

        TextView bNote = label(
            "Saves addons, library, collections, progress & settings (including theme) via Android's built-in file picker.",
            11, false, textSecondary
        );
        bNote.setPadding(0, dp(8), 0, 0);
        backupCard.addView(bNote);
        bodyContainer.addView(backupCard);

        bodyContainer.addView(sectionHeader("Cleanup"));
        LinearLayout cleanCard = settingsCard();
        cleanCard.setPadding(dp(12), dp(4), dp(12), dp(4));
        cleanCard.addView(actionRow("Clear continue watching", "Removes saved resume timestamps", () ->
            new AlertDialog.Builder(this)
                .setTitle("Clear continue watching?")
                .setMessage("All saved resume timestamps will be removed. Saved library items stay intact.")
                .setPositiveButton("Clear", (d, w) -> {
                    libraryStore.clearContinueWatching();
                    Toast.makeText(this, "Continue watching cleared.", Toast.LENGTH_SHORT).show();
                })
                .setNegativeButton("Cancel", null)
                .show()
        ));
        cleanCard.addView(divider());
        cleanCard.addView(actionRow("Clear watched history", "Watched items: " + libraryStore.getWatchedCount(), () ->
            new AlertDialog.Builder(this)
                .setTitle("Clear watched history?")
                .setMessage("All watched checkmarks on movies and episodes will be reset.")
                .setPositiveButton("Clear", (d, w) -> {
                    libraryStore.clearWatched();
                    Toast.makeText(this, "Watched history cleared.", Toast.LENGTH_SHORT).show();
                    renderActiveTab();
                })
                .setNegativeButton("Cancel", null)
                .show()
        ));
        cleanCard.addView(divider());
        cleanCard.addView(actionRow("Reset settings to defaults", "Keeps addons & saved library intact", () ->
            new AlertDialog.Builder(this)
                .setTitle("Reset settings?")
                .setMessage("Theme, layout, playback, and subtitle preferences will return to defaults. Your addons and library are kept.")
                .setPositiveButton("Reset", (d, w) -> {
                    libraryStore.resetSettings();
                    Toast.makeText(this, "Settings reset.", Toast.LENGTH_SHORT).show();
                    recreate();
                })
                .setNegativeButton("Cancel", null)
                .show()
        ));
        bodyContainer.addView(cleanCard);
    }

    // ==================== DETAILS, COLLECTIONS & STREAM PICKER ====================
    private void openDetailsDialog(String metaId, String type, String fallbackName, String fallbackPoster) {
        Toast.makeText(this, "Loading details...", Toast.LENGTH_SHORT).show();
        safeExec(() -> {
            List<LoadedAddon> metaAddons = new ArrayList<>();
            for (LoadedAddon addon : addons) {
                if (!addonStore.isEnabled(addon.manifestUrl)) continue;
                if (!StremioClient.supportsResource(addon.manifest, "meta", type, metaId)) continue;
                metaAddons.add(addon);
            }
            List<Future<StremioClient.Result<JSONObject>>> futures = new ArrayList<>();
            try {
                for (LoadedAddon addon : metaAddons) {
                    futures.add(manifestPool.submit(() -> client.fetchMeta(addon.manifestUrl, type, metaId)));
                }
            } catch (Throwable ignored) {
                return;
            }
            JSONObject meta = null;
            for (Future<StremioClient.Result<JSONObject>> f : futures) {
                try {
                    StremioClient.Result<JSONObject> res = f.get();
                    if (res != null && res.data != null && res.data.optJSONObject("meta") != null) {
                        meta = res.data.optJSONObject("meta");
                        break;
                    }
                } catch (Throwable ignored) {}
            }
            final JSONObject finalMeta = meta;
            main.post(() -> {
                if (isFinishing() || isDestroyed()) return;
                showDetailsUi(metaId, type, fallbackName, fallbackPoster, finalMeta);
            });
        });
    }

    private void showDetailsUi(String metaId, String type, String fallbackName, String fallbackPoster, JSONObject meta) {
        String title = meta != null ? meta.optString("name", fallbackName) : fallbackName;
        String desc = meta != null ? meta.optString("description", "No description available.") : "No description available.";
        String poster = meta != null ? meta.optString("poster", fallbackPoster) : fallbackPoster;
        String year = meta != null ? meta.optString("releaseInfo", "") : "";
        String rating = (meta != null && meta.has("imdbRating") && !meta.optString("imdbRating").isEmpty())
            ? "IMDb " + meta.optString("imdbRating") : "";

        ScrollView sv = new ScrollView(this);
        sv.setBackgroundColor(bgColor);
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(16), dp(14), dp(16), dp(14));

        LinearLayout header = new LinearLayout(this);
        header.setOrientation(LinearLayout.HORIZONTAL);
        ImageView img = new ImageView(this);
        img.setScaleType(ImageView.ScaleType.CENTER_CROP);
        img.setBackground(roundedBg(surfaceColor, 10, dividerColor, 1));
        header.addView(img, new LinearLayout.LayoutParams(dp(90), dp(135)));
        PosterLoader.load(img, poster, dp(110));

        LinearLayout info = new LinearLayout(this);
        info.setOrientation(LinearLayout.VERTICAL);
        info.setPadding(dp(12), 0, 0, 0);
        info.addView(label(title, 17, true, textPrimary));
        String metaStr = ("series".equals(type) ? "Series" : "Movie")
            + (year.isEmpty() ? "" : " · " + year)
            + (rating.isEmpty() ? "" : " · " + rating);
        TextView mTv = label(metaStr, 12, false, textSecondary);
        mTv.setPadding(0, dp(4), 0, dp(6));
        info.addView(mTv);
        TextView dTv = label(desc, 12, false, textSecondary);
        dTv.setMaxLines(5);
        dTv.setEllipsize(TextUtils.TruncateAt.END);
        info.addView(dTv);
        header.addView(info, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        content.addView(header);

        JSONArray videos = meta != null ? meta.optJSONArray("videos") : null;
        AlertDialog dialog = new AlertDialog.Builder(this)
            .setView(sv)
            .create();
        sv.addView(content);

        // Action row
        LinearLayout btns = new LinearLayout(this);
        btns.setOrientation(LinearLayout.HORIZONTAL);
        btns.setPadding(0, dp(12), 0, dp(8));

        Button saveBtn = outlineButton(libraryStore.isSaved(metaId, type) ? "✓ Saved" : "+ Save");
        saveBtn.setOnClickListener(v -> {
            LibraryStore.SavedItem si = makeSavedItem(metaId, type, title, poster, year, rating);
            libraryStore.toggleSaved(si);
            saveBtn.setText(libraryStore.isSaved(metaId, type) ? "✓ Saved" : "+ Save");
            if ("library".equals(activeTab)) renderActiveTab();
        });
        btns.addView(saveBtn, marginRight(0, 6));

        Button colBtn = outlineButton("+ Collection");
        colBtn.setOnClickListener(v -> showCollectionChecklistDialog(makeSavedItem(metaId, type, title, poster, year, rating)));
        btns.addView(colBtn, marginRight(0, 6));

        Button watchMarkBtn = outlineButton(libraryStore.isWatched(metaId) ? "Watched ✓" : "Mark watched");
        watchMarkBtn.setOnClickListener(v -> {
            boolean next = !libraryStore.isWatched(metaId);
            libraryStore.setWatched(metaId, next);
            watchMarkBtn.setText(next ? "Watched ✓" : "Mark watched");
        });
        btns.addView(watchMarkBtn);
        content.addView(btns);

        if ("series".equals(type) && videos != null && videos.length() > 0) {
            content.addView(sectionHeader("Episodes"));
            renderSeriesEpisodes(content, metaId, title, poster, videos);
        } else {
            Button findStreams = primaryRoundedButton("Find HTTP streams");
            findStreams.setOnClickListener(v -> {
                dialog.dismiss();
                openStreamPicker(metaId, type, metaId, title, poster, null, null);
            });
            content.addView(findStreams, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(42)));
        }

        Button closeBtn = flatButton("Close", textSecondary);
        closeBtn.setOnClickListener(v -> dialog.dismiss());
        content.addView(closeBtn);

        dialog.show();
    }

    private void renderSeriesEpisodes(LinearLayout parent, String metaId, String seriesTitle, String poster, JSONArray videos) {
        List<JSONObject> sorted = new ArrayList<>();
        Set<Integer> seasonsSet = new HashSet<>();
        for (int i = 0; i < videos.length(); i++) {
            JSONObject o = videos.optJSONObject(i);
            if (o != null) {
                sorted.add(o);
                seasonsSet.add(o.optInt("season", 1));
            }
        }
        sorted.sort((a, b) -> {
            int sa = a.optInt("season", 1);
            int sb = b.optInt("season", 1);
            if (sa != sb) return Integer.compare(sa, sb);
            return Integer.compare(a.optInt("episode", 0), b.optInt("episode", 0));
        });

        List<Integer> seasons = new ArrayList<>(seasonsSet);
        Collections.sort(seasons);
        final int[] selectedSeason = {seasons.isEmpty() ? 1 : seasons.get(0)};

        episodeIds = new String[sorted.size()];
        episodeLabels = new String[sorted.size()];
        for (int i = 0; i < sorted.size(); i++) {
            JSONObject ep = sorted.get(i);
            int eNum = ep.optInt("episode", i + 1);
            episodeIds[i] = ep.optString("id", "");
            episodeLabels[i] = "S" + ep.optInt("season", 1) + "E" + eNum + " · " + ep.optString("title", "Episode " + eNum);
        }

        HorizontalScrollView seasonBar = new HorizontalScrollView(this);
        seasonBar.setHorizontalScrollBarEnabled(false);
        LinearLayout seasonRow = new LinearLayout(this);
        seasonRow.setOrientation(LinearLayout.HORIZONTAL);
        seasonBar.addView(seasonRow);
        parent.addView(seasonBar);

        LinearLayout epList = new LinearLayout(this);
        epList.setOrientation(LinearLayout.VERTICAL);
        parent.addView(epList);

        final Runnable[] renderSeasonRef = new Runnable[1];
        renderSeasonRef[0] = () -> {
            seasonRow.removeAllViews();
            for (int s : seasons) {
                boolean active = s == selectedSeason[0];
                Button sb = new Button(this);
                sb.setText("Season " + s);
                sb.setAllCaps(false);
                sb.setTextSize(11f);
                sb.setTextColor(active ? Color.WHITE : textPrimary);
                sb.setIncludeFontPadding(false);
                sb.setGravity(Gravity.CENTER);
                sb.setMinHeight(0);
                sb.setMinimumHeight(0);
                sb.setMinWidth(0);
                sb.setMinimumWidth(0);
                sb.setPadding(dp(12), dp(5), dp(12), dp(5));
                sb.setBackground(roundedBg(active ? accentColor : surfaceColor, 10, active ? 0 : dividerColor, active ? 0 : 1));
                sb.setOnClickListener(v -> {
                    selectedSeason[0] = s;
                    renderSeasonRef[0].run();
                });
                LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32));
                lp.setMargins(0, 0, dp(6), dp(6));
                seasonRow.addView(sb, lp);
            }

            epList.removeAllViews();
            List<String> seasonEpIds = new ArrayList<>();
            boolean allSeasonWatched = true;
            for (JSONObject ep : sorted) {
                if (ep.optInt("season", 1) != selectedSeason[0]) continue;
                String eid = ep.optString("id", "");
                if (!eid.isEmpty()) {
                    seasonEpIds.add(eid);
                    if (!libraryStore.isWatched(eid)) allSeasonWatched = false;
                }
            }
            if (!seasonEpIds.isEmpty()) {
                final boolean markTarget = !allSeasonWatched;
                Button bulkBtn = outlineButton(allSeasonWatched ? "Unmark season watched" : "Mark season watched");
                bulkBtn.setTextSize(11f);
                bulkBtn.setOnClickListener(v -> {
                    libraryStore.setManyWatched(seasonEpIds, markTarget);
                    renderSeasonRef[0].run();
                });
                LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32));
                blp.setMargins(0, 0, 0, dp(6));
                epList.addView(bulkBtn, blp);
            }
            for (int i = 0; i < sorted.size(); i++) {
                JSONObject ep = sorted.get(i);
                if (ep.optInt("season", 1) != selectedSeason[0]) continue;
                String epId = ep.optString("id", "");
                int sNum = ep.optInt("season", 1);
                int eNum = ep.optInt("episode", i + 1);
                String eTitle = ep.optString("title", "Episode " + eNum);
                String epLabel = "S" + sNum + "E" + eNum + " · " + eTitle;
                long posMs = libraryStore.getPositionMs(epId);
                boolean watched = libraryStore.isWatched(epId);
                String sub = watched ? "Watched" : (posMs > 5000L ? "Resume at " + formatMs(posMs) : "Tap to pick HTTP stream");
                String nextVideoId = (i + 1 < sorted.size()) ? sorted.get(i + 1).optString("id", null) : null;

                epList.addView(listRow(
                    (watched ? "✓ " : "") + epLabel,
                    sub,
                    v -> openStreamPicker(metaId, "series", epId, seriesTitle, poster, epLabel, nextVideoId)
                ));
            }
        };
        renderSeasonRef[0].run();
    }

    private void showCollectionChecklistDialog(LibraryStore.SavedItem item) {
        List<LibraryStore.CollectionItem> cols = libraryStore.getCollections();
        if (cols.isEmpty()) {
            EditText input = new EditText(this);
            input.setHint("Collection name (e.g. Weekend Watch)");
            input.setPadding(dp(16), dp(12), dp(16), dp(12));
            new AlertDialog.Builder(this)
                .setTitle("Create collection")
                .setView(input)
                .setPositiveButton("Create & add", (d, w) -> {
                    String name = input.getText().toString().trim();
                    if (!name.isEmpty()) {
                        LibraryStore.CollectionItem created = libraryStore.createCollection(name);
                        libraryStore.toggleInCollection(created.id, item);
                        Toast.makeText(this, "Added to " + name, Toast.LENGTH_SHORT).show();
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
            return;
        }

        CharSequence[] names = new CharSequence[cols.size()];
        boolean[] checked = new boolean[cols.size()];
        for (int i = 0; i < cols.size(); i++) {
            names[i] = cols.get(i).name;
            for (LibraryStore.SavedItem si : cols.get(i).items) {
                if (item.id.equals(si.id) && item.type.equals(si.type)) { checked[i] = true; break; }
            }
        }
        new AlertDialog.Builder(this)
            .setTitle("Save to collection")
            .setMultiChoiceItems(names, checked, (d, which, isChecked) -> {
                libraryStore.toggleInCollection(cols.get(which).id, item);
            })
            .setNeutralButton("+ New", (d, w) -> {
                EditText input = new EditText(this);
                input.setHint("New collection name");
                input.setPadding(dp(16), dp(12), dp(16), dp(12));
                new AlertDialog.Builder(this)
                    .setTitle("New collection")
                    .setView(input)
                    .setPositiveButton("Create & add", (d2, w2) -> {
                        String name = input.getText().toString().trim();
                        if (!name.isEmpty()) {
                            LibraryStore.CollectionItem created = libraryStore.createCollection(name);
                            libraryStore.toggleInCollection(created.id, item);
                            Toast.makeText(this, "Added to " + name, Toast.LENGTH_SHORT).show();
                        }
                    })
                    .setNegativeButton("Cancel", null)
                    .show();
            })
            .setPositiveButton("Done", null)
            .show();
    }

    private void openStreamPicker(
        String metaId, String type, String videoId, String title,
        String poster, String episodeLabel, String nextVideoId
    ) {
        Toast.makeText(this, "Finding direct HTTP streams...", Toast.LENGTH_SHORT).show();
        safeExec(() -> {
            List<StremioClient.StreamCandidate> allStreams = new ArrayList<>();
            List<String> errors = new ArrayList<>();
            int skippedTorrents = 0;

            List<LoadedAddon> streamAddons = new ArrayList<>();
            for (LoadedAddon addon : addons) {
                if (!addonStore.isEnabled(addon.manifestUrl)) continue;
                if (!StremioClient.supportsResource(addon.manifest, "stream", type, videoId)) continue;
                streamAddons.add(addon);
            }
            List<Future<StremioClient.Result<StremioClient.StreamBatch>>> futures = new ArrayList<>();
            try {
                for (LoadedAddon addon : streamAddons) {
                    futures.add(manifestPool.submit(() ->
                        client.fetchHttpStreams(addon.manifestUrl, addon.name, type, videoId)
                    ));
                }
            } catch (Throwable ignored) {
                return;
            }
            for (int i = 0; i < streamAddons.size(); i++) {
                LoadedAddon addon = streamAddons.get(i);
                StremioClient.Result<StremioClient.StreamBatch> res = null;
                try { res = futures.get(i).get(); } catch (Throwable ignored) {}
                if (res == null) continue;
                if (res.error != null) errors.add(addon.name + ": " + res.error);
                else if (res.data != null) {
                    allStreams.addAll(res.data.httpStreams);
                    skippedTorrents += res.data.skippedNonHttp;
                }
            }

            // Sort streams according to user's Settings preference (size = smallest-first)
            String sortMode = libraryStore.getStreamSort();
            if ("size".equals(sortMode)) {
                allStreams.sort((a, b) -> Long.compare(
                    a.sizeBytes <= 0 ? Long.MAX_VALUE : a.sizeBytes,
                    b.sizeBytes <= 0 ? Long.MAX_VALUE : b.sizeBytes
                ));
            } else if ("addon".equals(sortMode)) {
                allStreams.sort(Comparator.comparing(s -> s.addonName.toLowerCase()));
            } else {
                allStreams.sort((a, b) -> Integer.compare(qualityRank(b.quality), qualityRank(a.quality)));
            }

            final int skippedFinal = skippedTorrents;
            main.post(() -> {
                if (isFinishing() || isDestroyed()) return;
                if (allStreams.isEmpty()) {
                    String msg = "No direct HTTP streams returned.";
                    if (skippedFinal > 0) msg += " (" + skippedFinal + " torrent/P2P links skipped.)";
                    if (!errors.isEmpty()) msg += "\n" + TextUtils.join("\n", errors);
                    new AlertDialog.Builder(this)
                        .setTitle("No playable links")
                        .setMessage(msg)
                        .setPositiveButton("OK", null)
                        .show();
                    return;
                }

                List<String> filterChips = new ArrayList<>();
                filterChips.add("All");
                for (String q : new String[]{"4K", "1080p", "720p"}) {
                    for (StremioClient.StreamCandidate sc : allStreams) {
                        if (q.equals(sc.quality)) { filterChips.add(q); break; }
                    }
                }
                Set<String> seenAddons = new HashSet<>();
                for (StremioClient.StreamCandidate sc : allStreams) {
                    if (seenAddons.add(sc.addonName) && seenAddons.size() <= 4) {
                        filterChips.add(sc.addonName);
                    }
                }

                final String[] activeFilter = {"All"};
                LinearLayout container = new LinearLayout(this);
                container.setOrientation(LinearLayout.VERTICAL);
                container.setBackgroundColor(bgColor);
                container.setPadding(dp(14), dp(10), dp(14), dp(10));

                HorizontalScrollView chipScroll = new HorizontalScrollView(this);
                chipScroll.setHorizontalScrollBarEnabled(false);
                LinearLayout chipRow = new LinearLayout(this);
                chipRow.setOrientation(LinearLayout.HORIZONTAL);
                chipScroll.addView(chipRow);
                container.addView(chipScroll);

                ScrollView listScroll = new ScrollView(this);
                LinearLayout listWrap = new LinearLayout(this);
                listWrap.setOrientation(LinearLayout.VERTICAL);
                listWrap.setPadding(0, dp(8), 0, 0);
                listScroll.addView(listWrap);
                container.addView(listScroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(320)));

                AlertDialog picker = new AlertDialog.Builder(this)
                    .setTitle("Choose HTTP stream" + (skippedFinal > 0 ? " (" + skippedFinal + " P2P skipped)" : ""))
                    .setView(container)
                    .setNegativeButton("Cancel", null)
                    .create();

                final Runnable[] renderStreamsRef = new Runnable[1];
                renderStreamsRef[0] = () -> {
                    chipRow.removeAllViews();
                    for (String f : filterChips) {
                        boolean active = f.equals(activeFilter[0]);
                        Button cb = new Button(this);
                        cb.setText(f);
                        cb.setAllCaps(false);
                        cb.setTextSize(11f);
                        cb.setTextColor(active ? Color.WHITE : textPrimary);
                        cb.setIncludeFontPadding(false);
                        cb.setGravity(Gravity.CENTER);
                        cb.setMinHeight(0);
                        cb.setMinimumHeight(0);
                        cb.setMinWidth(0);
                        cb.setMinimumWidth(0);
                        cb.setPadding(dp(10), dp(4), dp(10), dp(4));
                        cb.setBackground(roundedBg(active ? accentColor : surfaceColor, 10, active ? 0 : dividerColor, active ? 0 : 1));
                        cb.setOnClickListener(v -> {
                            activeFilter[0] = f;
                            renderStreamsRef[0].run();
                        });
                        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(28));
                        lp.setMargins(0, 0, dp(6), 0);
                        chipRow.addView(cb, lp);
                    }

                    listWrap.removeAllViews();
                    int shown = 0;
                    for (StremioClient.StreamCandidate sc : allStreams) {
                        String flt = activeFilter[0];
                        if (!"All".equals(flt) && !flt.equals(sc.quality) && !flt.equals(sc.addonName)) continue;
                        shown++;
                        LinearLayout card = new LinearLayout(this);
                        card.setOrientation(LinearLayout.VERTICAL);
                        card.setBackground(roundedBg(surfaceColor, 10, dividerColor, 1));
                        card.setPadding(dp(10), dp(8), dp(10), dp(8));
                        HostUiBridge.applyHostRipple(card);

                        String sz = sc.formattedSize();
                        String head = "[" + sc.quality + "] " + sc.addonName
                            + (sc.tags.isEmpty() ? "" : " · " + sc.tags)
                            + (sz.isEmpty() ? "" : " · " + sz);
                        card.addView(label(head, 12, true, textPrimary));
                        TextView subTv = label(sc.title, 11, false, textSecondary);
                        subTv.setMaxLines(2);
                        subTv.setEllipsize(TextUtils.TruncateAt.END);
                        card.addView(subTv);

                        card.setOnClickListener(v -> {
                            picker.dismiss();
                            Intent intent = new Intent(this, YouTubeStyledPlayerActivity.class);
                            intent.putExtra("stream_url", sc.url);
                            if (!sc.proxyHeadersJson.isEmpty()) {
                                intent.putExtra("proxy_headers", sc.proxyHeadersJson);
                            }
                            intent.putExtra("meta_id", metaId);
                            intent.putExtra("media_type", type);
                            intent.putExtra("video_id", videoId);
                            intent.putExtra("title", title);
                            intent.putExtra("poster", poster);
                            if (episodeLabel != null) intent.putExtra("episode_label", episodeLabel);
                            if (nextVideoId != null) intent.putExtra("next_video_id", nextVideoId);
                            if ("series".equals(type) && episodeIds != null) {
                                intent.putExtra("episode_ids", episodeIds);
                                intent.putExtra("episode_labels", episodeLabels);
                            }
                            intent.putExtra("stream_addon", sc.addonName);
                            intent.putExtra("stream_quality", sc.quality);
                            startActivity(intent);
                        });
                        LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                        slp.setMargins(0, 0, 0, dp(6));
                        listWrap.addView(card, slp);
                    }
                    if (shown == 0) {
                        listWrap.addView(label("No streams match this filter.", 12, false, textSecondary));
                    }
                };
                renderStreamsRef[0].run();
                picker.show();
            });
        });
    }

    // ==================== UI HELPERS ====================
    private List<CatalogRef> collectCatalogs(String filterType) {
        return collectCatalogs(filterType, true);
    }

    private List<CatalogRef> collectCatalogs(String filterType, boolean excludeSearchOnly) {
        List<CatalogRef> out = new ArrayList<>();
        for (LoadedAddon addon : addons) {
            if (!addonStore.isEnabled(addon.manifestUrl)) continue;
            JSONArray cats = addon.manifest.optJSONArray("catalogs");
            if (cats == null) continue;
            for (int i = 0; i < cats.length(); i++) {
                JSONObject c = cats.optJSONObject(i);
                if (c == null) continue;
                String t = c.optString("type", "").trim();
                String id = c.optString("id", "").trim();
                String name = c.optString("name", t);
                if (t.isEmpty() || id.isEmpty()) continue;
                if (!"all".equals(filterType) && !filterType.equals(t)) continue;
                if (excludeSearchOnly && isSearchOnlyCatalog(c)) continue;
                out.add(new CatalogRef(addon, t, id, name + " · " + addon.name));
            }
        }
        return out;
    }

    private boolean isSearchOnlyCatalog(JSONObject catalog) {
        JSONArray extra = catalog.optJSONArray("extra");
        if (extra == null) return false;
        for (int i = 0; i < extra.length(); i++) {
            JSONObject e = extra.optJSONObject(i);
            if (e != null && "search".equals(e.optString("name", "")) && e.optBoolean("isRequired", false)) {
                return true;
            }
        }
        return false;
    }

    private interface OnMetaAction {
        void onAction(JSONObject item);
    }

    private void renderPosterGrid(LinearLayout parent, List<JSONObject> items, String fallbackType, OnMetaAction removeAction) {
        LinearLayout row = null;
        for (int i = 0; i < items.size(); i++) {
            if (i % 3 == 0) {
                row = new LinearLayout(this);
                row.setOrientation(LinearLayout.HORIZONTAL);
                LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                rlp.setMargins(0, 0, 0, dp(10));
                parent.addView(row, rlp);
            }
            JSONObject item = items.get(i);
            FrameLayout cell = new FrameLayout(this);
            View card = posterCardFromMeta(item, fallbackType, true, 0);
            cell.addView(card, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            if (removeAction != null) {
                TextView rm = label("×", 14, true, Color.WHITE);
                rm.setGravity(Gravity.CENTER);
                rm.setBackground(roundedBg(Color.argb(200, 18, 18, 22), 12, 0, 0));
                rm.setOnClickListener(v -> removeAction.onAction(item));
                FrameLayout.LayoutParams xlp = new FrameLayout.LayoutParams(dp(24), dp(24), Gravity.TOP | Gravity.END);
                xlp.setMargins(0, dp(4), dp(4), 0);
                cell.addView(rm, xlp);
            }
            LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            clp.setMargins(i % 3 == 0 ? 0 : dp(4), 0, i % 3 == 2 ? 0 : dp(4), 0);
            row.addView(cell, clp);
        }
        int rem = items.size() % 3;
        if (row != null && rem != 0) {
            for (int j = rem; j < 3; j++) {
                row.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1f));
            }
        }
    }

    private View posterCardFromMeta(JSONObject m, String fallbackType, boolean fillWidth, int progressPct) {
        String id = m.optString("id", "");
        String type = m.optString("type", fallbackType);
        String name = m.optString("name", "Untitled");
        String poster = m.optString("poster", "");
        String sub = m.optString("releaseInfo", "");

        boolean compact = libraryStore.getCompactPosters();
        int cardW = fillWidth ? ViewGroup.LayoutParams.MATCH_PARENT : dp(compact ? 94 : 110);
        int posterH = dp(fillWidth ? (compact ? 142 : 162) : (compact ? 140 : 164));

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        if (!fillWidth) {
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(cardW, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.setMargins(0, 0, dp(8), 0);
            card.setLayoutParams(lp);
        }

        FrameLayout frame = new FrameLayout(this);
        frame.setClipToOutline(true);
        frame.setBackground(roundedBg(surfaceColor, 10, dividerColor, 1));
        ImageView img = new ImageView(this);
        img.setScaleType(ImageView.ScaleType.CENTER_CROP);
        frame.addView(img, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, posterH));
        PosterLoader.load(img, poster, fillWidth ? 300 : dp(120));

        if (progressPct > 0) {
            View track = new View(this);
            track.setBackgroundColor(Color.argb(170, 0, 0, 0));
            frame.addView(track, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(4), Gravity.BOTTOM));
            LinearLayout fillWrap = new LinearLayout(this);
            fillWrap.setOrientation(LinearLayout.HORIZONTAL);
            View fill = new View(this);
            fill.setBackgroundColor(accentColor);
            fillWrap.addView(fill, new LinearLayout.LayoutParams(0, dp(4), progressPct));
            fillWrap.addView(new View(this), new LinearLayout.LayoutParams(0, dp(4), Math.max(0, 100 - progressPct)));
            frame.addView(fillWrap, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(4), Gravity.BOTTOM));
        }
        card.addView(frame, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, posterH));

        TextView t = label(name, 11, true, textPrimary);
        t.setSingleLine(true);
        t.setEllipsize(TextUtils.TruncateAt.END);
        t.setPadding(dp(1), dp(4), dp(1), 0);
        card.addView(t);

        if (!sub.isEmpty()) {
            TextView s = label(sub, 10, false, textSecondary);
            s.setSingleLine(true);
            s.setEllipsize(TextUtils.TruncateAt.END);
            s.setPadding(dp(1), 0, dp(1), 0);
            card.addView(s);
        }

        card.setOnClickListener(v -> openDetailsDialog(id, type, name, poster));
        return card;
    }

    private interface StringCallback {
        void onSelect(String value);
    }

    private interface BoolCallback {
        void onToggle(boolean value);
    }

    private View segmentedRow(String[][] options, String current, StringCallback onSelect) {
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setBackground(roundedBg(darkMode ? surface2Color : bgColor, 10, dividerColor, 1));
        bar.setPadding(dp(3), dp(3), dp(3), dp(3));
        for (String[] opt : options) {
            boolean active = opt[0].equals(current);
            TextView tv = new TextView(this);
            tv.setText(opt[1]);
            tv.setTextSize(12f);
            tv.setTypeface(active ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
            tv.setTextColor(active ? Color.WHITE : textPrimary);
            tv.setGravity(Gravity.CENTER);
            tv.setIncludeFontPadding(false);
            tv.setSingleLine(true);
            tv.setEllipsize(TextUtils.TruncateAt.END);
            tv.setPadding(dp(4), dp(9), dp(4), dp(9));
            tv.setBackground(active ? roundedBg(accentColor, 8, 0, 0) : null);
            tv.setOnClickListener(v -> onSelect.onSelect(opt[0]));
            bar.addView(tv, new LinearLayout.LayoutParams(0, dp(36), 1f));
        }
        return bar;
    }

    private Spinner styledSpinner(String[] items, int selectedIdx) {
        Spinner sp = new Spinner(this);
        ArrayAdapter<String> adapter = new ArrayAdapter<String>(this, android.R.layout.simple_spinner_item, items) {
            @Override
            public View getView(int pos, View convertView, ViewGroup parent) {
                TextView tv = (TextView) super.getView(pos, convertView, parent);
                tv.setTextColor(textPrimary);
                tv.setTextSize(12f);
                tv.setSingleLine(true);
                tv.setEllipsize(TextUtils.TruncateAt.END);
                tv.setPadding(dp(10), 0, dp(6), 0);
                return tv;
            }
            @Override
            public View getDropDownView(int pos, View convertView, ViewGroup parent) {
                TextView tv = (TextView) super.getDropDownView(pos, convertView, parent);
                tv.setTextColor(textPrimary);
                tv.setBackgroundColor(surfaceColor);
                tv.setPadding(dp(12), dp(10), dp(12), dp(10));
                return tv;
            }
        };
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        sp.setAdapter(adapter);
        sp.setSelection(Math.max(0, Math.min(items.length - 1, selectedIdx)));
        sp.setBackground(roundedBg(surfaceColor, 10, dividerColor, 1));
        return sp;
    }

    private LinearLayout settingsCard() {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(roundedBg(surfaceColor, 12, dividerColor, 1));
        card.setPadding(dp(12), dp(12), dp(12), dp(12));
        return card;
    }

    private View buildSwitch(boolean checked) {
        FrameLayout track = new FrameLayout(this);
        track.setBackground(roundedBg(
            checked ? accentColor : (darkMode ? surface2Color : bgColor),
            12,
            checked ? 0 : dividerColor,
            checked ? 0 : 1
        ));
        View thumb = new View(this);
        thumb.setBackground(roundedBg(checked ? Color.WHITE : textSecondary, 9, 0, 0));
        FrameLayout.LayoutParams tLp = new FrameLayout.LayoutParams(
            dp(18), dp(18),
            Gravity.CENTER_VERTICAL | (checked ? Gravity.END : Gravity.START)
        );
        tLp.setMargins(dp(3), 0, dp(3), 0);
        track.addView(thumb, tLp);
        return track;
    }

    private View toggleRow(String title, String sub, boolean checked, BoolCallback onToggle) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(0, dp(10), 0, dp(10));
        HostUiBridge.applyHostRipple(row);

        LinearLayout texts = new LinearLayout(this);
        texts.setOrientation(LinearLayout.VERTICAL);
        texts.setPadding(0, 0, dp(12), 0);
        texts.addView(label(title, 13, false, textPrimary));
        texts.addView(label(sub, 11, false, textSecondary));
        row.addView(texts, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        row.addView(buildSwitch(checked), new LinearLayout.LayoutParams(dp(42), dp(24)));

        row.setOnClickListener(v -> onToggle.onToggle(!checked));
        return row;
    }

    private View actionRow(String title, String sub, Runnable action) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.VERTICAL);
        row.setPadding(0, dp(9), 0, dp(9));
        HostUiBridge.applyHostRipple(row);
        row.addView(label(title, 13, false, textPrimary));
        row.addView(label(sub, 11, false, textSecondary));
        row.setOnClickListener(v -> action.run());
        return row;
    }

    private View listRow(String title, String sub, View.OnClickListener click) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.VERTICAL);
        row.setPadding(dp(4), dp(10), dp(4), dp(10));
        HostUiBridge.applyHostRipple(row);
        row.addView(label(title, 13, true, textPrimary));
        if (sub != null && !sub.isEmpty()) row.addView(label(sub, 11, false, textSecondary));
        row.setOnClickListener(click);
        row.addView(divider());
        return row;
    }

    private LibraryStore.SavedItem makeSavedItem(String id, String type, String name, String poster, String year, String rating) {
        LibraryStore.SavedItem si = new LibraryStore.SavedItem();
        si.id = id; si.type = type; si.name = name; si.poster = poster; si.year = year; si.rating = rating;
        return si;
    }

    private TextView sectionHeader(String text) {
        TextView tv = label(text, 14, true, textPrimary);
        tv.setPadding(0, dp(14), 0, dp(7));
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

    private Button primaryRoundedButton(String text) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextSize(12f);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setTextColor(Color.WHITE);
        b.setIncludeFontPadding(false);
        b.setGravity(Gravity.CENTER);
        b.setMinHeight(0);
        b.setMinimumHeight(0);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setSingleLine(true);
        b.setEllipsize(TextUtils.TruncateAt.END);
        b.setPadding(dp(14), dp(8), dp(14), dp(8));
        b.setBackground(roundedBg(accentColor, 10, 0, 0));
        return b;
    }

    private Button outlineButton(String text) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextSize(12f);
        b.setTextColor(textPrimary);
        b.setIncludeFontPadding(false);
        b.setGravity(Gravity.CENTER);
        b.setMinHeight(0);
        b.setMinimumHeight(0);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setSingleLine(true);
        b.setEllipsize(TextUtils.TruncateAt.END);
        b.setPadding(dp(12), dp(8), dp(12), dp(8));
        b.setBackground(roundedBg(surfaceColor, 10, dividerColor, 1));
        return b;
    }

    private Button flatButton(String text, int color) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextColor(color);
        b.setIncludeFontPadding(false);
        b.setGravity(Gravity.CENTER);
        b.setMinHeight(0);
        b.setMinimumHeight(0);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setPadding(dp(8), dp(4), dp(8), dp(4));
        b.setBackgroundColor(Color.TRANSPARENT);
        HostUiBridge.applyHostRipple(b);
        return b;
    }

    private GradientDrawable roundedBg(int fill, int radiusDp, int strokeColor, int strokeDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(fill);
        d.setCornerRadius(dp(radiusDp));
        if (strokeDp > 0 && strokeColor != 0) d.setStroke(dp(strokeDp), strokeColor);
        return d;
    }

    private LinearLayout.LayoutParams marginRight(int heightDp, int rightDp) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            heightDp > 0 ? dp(heightDp) : dp(34)
        );
        lp.setMargins(0, 0, dp(rightDp), 0);
        return lp;
    }

    private View spacer(int dpVal) {
        View v = new View(this);
        v.setLayoutParams(new LinearLayout.LayoutParams(1, dp(dpVal)));
        return v;
    }

    private View divider() {
        View v = new View(this);
        v.setBackgroundColor(dividerColor);
        v.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1));
        return v;
    }

    private int qualityRank(String q) {
        if ("4K".equals(q)) return 4;
        if ("1080p".equals(q)) return 3;
        if ("720p".equals(q)) return 2;
        if ("480p".equals(q)) return 1;
        return 0;
    }

    private double parseRating(String s) {
        try { return Double.parseDouble(s.replaceAll("[^0-9.]", "")); } catch (Throwable t) { return 0.0; }
    }

    private int parseYear(String s) {
        try {
            String digits = s.replaceAll("[^0-9]", "");
            return digits.length() >= 4 ? Integer.parseInt(digits.substring(0, 4)) : 0;
        } catch (Throwable t) { return 0; }
    }

    private String formatMs(long ms) {
        long sec = Math.max(0L, ms / 1000L);
        long h = sec / 3600L;
        long m = (sec % 3600L) / 60L;
        long s = sec % 60L;
        if (h > 0) return String.format(java.util.Locale.US, "%d:%02d:%02d", h, m, s);
        return String.format(java.util.Locale.US, "%d:%02d", m, s);
    }

    private void safeExec(Runnable task) {
        if (task == null || isFinishing() || isDestroyed() || executor.isShutdown()) return;
        try {
            executor.execute(task);
        } catch (Throwable ignored) {}
    }

    private int dp(int value) {
        return Math.round(value * density);
    }
}
