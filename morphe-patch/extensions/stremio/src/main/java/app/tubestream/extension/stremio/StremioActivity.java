package app.tubestream.extension.stremio;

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
            body.append(year).append(year.isEmpty() || rating.isEmpty() ? "" : " · ").append(rating).append("\n\n");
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
                    if (!errors.isEmpty()) msg += "\n" + TextUtils.join("\n", errors);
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
                        + "\n" + sc.title;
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
