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
  const reuseHostPlayer = config.playerMode === 'native-host-reuse';
  const reuseHostOverlay = config.reuseHostOverlay;
  const useOrgJson = config.useAndroidOrgJson;
  const skipOfficialLookups = config.skipOfficialVideoIdLookups;
  const cacheMb = reuseHostPlayer ? 12 : 24;

  const hostUiBridgeSource = `package ${pkg}.extension.stremio;

import android.app.Activity;
import android.content.Context;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.content.res.Resources;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Zero-dependency bridge that reuses YouTube's EXISTING resources, icons, theme colors,
 * ripples, and player overlay buttons at runtime instead of bundling duplicate assets.
 *
 * Every lookup uses getIdentifier(...) safely with graceful fallbacks so YouTube resource
 * renames across APK updates can never crash the host app.
 */
public final class HostUiBridge {
    public static final String STREAM_ID_PREFIX = "tubestream:";

    // YouTube overlay icon candidates (checked in order; first match in host APK wins)
    public static final String[] ICON_TAB_STREMIO = {
        "yt_outline_movies_white_24",
        "yt_outline_video_library_white_24",
        "quantum_ic_movie_white_24",
        "quantum_ic_video_library_white_24"
    };
    public static final String[] ICON_CAPTION = {
        "yt_outline_closed_caption_white_24",
        "quantum_ic_closed_caption_white_24",
        "yt_outline_subtitles_white_24",
        "ic_closed_caption_white_24"
    };
    public static final String[] ICON_SETTINGS = {
        "yt_outline_gear_white_24",
        "quantum_ic_settings_white_24",
        "yt_outline_settings_white_24"
    };
    public static final String[] ICON_BACK = {
        "yt_outline_arrow_left_white_24",
        "quantum_ic_arrow_back_white_24"
    };
    public static final String[] ICON_PLAY = {
        "quantum_ic_play_arrow_white_24",
        "yt_outline_play_arrow_white_24"
    };
    public static final String[] ICON_PAUSE = {
        "quantum_ic_pause_white_24",
        "yt_outline_pause_white_24"
    };
    public static final String[] ICON_REPLAY_10 = {
        "quantum_ic_replay_10_white_24"
    };
    public static final String[] ICON_FORWARD_10 = {
        "quantum_ic_forward_10_white_24"
    };
    public static final String[] ICON_NEXT = {
        "quantum_ic_skip_next_white_24",
        "yt_outline_skip_next_white_24"
    };
    public static final String[] ICON_FULLSCREEN_ENTER = {
        "quantum_ic_fullscreen_white_24",
        "yt_outline_full_screen_white_24"
    };
    public static final String[] ICON_FULLSCREEN_EXIT = {
        "quantum_ic_fullscreen_exit_white_24",
        "yt_outline_full_screen_exit_white_24"
    };

    public interface HostActionHandler {
        void onCaptionButtonClick(Context context);
        void onSettingsButtonClick(Context context);
        void onNextEpisodeClick(Context context);
    }

    public interface HostPlayerLauncher {
        boolean playDirectHttp(Context context, String streamUrl, String title, long resumeMs);
    }

    private static volatile boolean stremioPlaybackActive = false;
    private static volatile String activeStreamUrl = null;
    private static volatile String activeVideoId = null;
    private static volatile HostActionHandler activeActionHandler = null;
    private static volatile HostPlayerLauncher registeredPlayerLauncher = null;

    private HostUiBridge() {}

    public static void registerPlayerLauncher(HostPlayerLauncher launcher) {
        registeredPlayerLauncher = launcher;
    }

    public static void setActiveSession(
        String videoId,
        String streamUrl,
        HostActionHandler handler
    ) {
        activeVideoId = videoId;
        activeStreamUrl = streamUrl;
        activeActionHandler = handler;
        stremioPlaybackActive = (streamUrl != null && !streamUrl.isEmpty());
    }

    public static void clearActiveSession() {
        stremioPlaybackActive = false;
        activeStreamUrl = null;
        activeVideoId = null;
        activeActionHandler = null;
    }

    public static boolean isStremioPlaybackActive() {
        return stremioPlaybackActive;
    }

    public static String getActiveStreamUrl() {
        return activeStreamUrl;
    }

    public static String getActiveVideoId() {
        return activeVideoId;
    }

    /** Lets official Morphe patches (SponsorBlock, RYD) skip irrelevant YT API calls. */
    public static boolean isStremioVideoId(String videoId) {
        if (${skipOfficialLookups ? 'true' : 'false'}) {
            return stremioPlaybackActive || (videoId != null && videoId.startsWith(STREAM_ID_PREFIX));
        }
        return false;
    }

    /** Attempts to hand a direct HTTP URL to YouTube's actual internal player. */
    public static boolean tryLaunchHostPlayer(
        Context context,
        String streamUrl,
        String title,
        long resumeMs
    ) {
        HostPlayerLauncher launcher = registeredPlayerLauncher;
        if (launcher == null || context == null || streamUrl == null) return false;
        try {
            return launcher.playDirectHttp(context, streamUrl, title, resumeMs);
        } catch (Throwable ignored) {
            return false;
        }
    }

    /** Wired to YouTube's native CC overlay button hook. Returns true when handled. */
    public static boolean handleCaptionButtonClick(View button) {
        if (!stremioPlaybackActive || activeActionHandler == null || button == null) return false;
        try {
            activeActionHandler.onCaptionButtonClick(button.getContext());
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    /** Wired to YouTube's native Settings/Gear overlay button hook. Returns true when handled. */
    public static boolean handleSettingsButtonClick(View button) {
        if (!stremioPlaybackActive || activeActionHandler == null || button == null) return false;
        try {
            activeActionHandler.onSettingsButtonClick(button.getContext());
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    /** Resolves an existing drawable inside YouTube's APK without duplicating icon XMLs. */
    public static Drawable resolveDrawable(Context context, String[] candidates) {
        if (context == null || candidates == null) return null;
        try {
            Resources res = context.getResources();
            String hostPkg = context.getPackageName();
            for (String name : candidates) {
                int id = res.getIdentifier(name, "drawable", hostPkg);
                if (id != 0) {
                    Drawable d = context.getDrawable(id);
                    if (d != null) return d.mutate();
                }
            }
        } catch (Throwable ignored) {}
        return null;
    }

    /** Reads a named color from YouTube's APK, falling back to the standard YouTube token. */
    public static int resolveColor(Context context, String[] names, int fallbackColor) {
        if (context == null || names == null) return fallbackColor;
        try {
            Resources res = context.getResources();
            String hostPkg = context.getPackageName();
            for (String name : names) {
                int id = res.getIdentifier(name, "color", hostPkg);
                if (id != 0) return context.getColor(id);
            }
        } catch (Throwable ignored) {}
        return fallbackColor;
    }

    /** Reads a solid color from the active Activity/YouTube/Morphe theme attribute. */
    private static Integer resolveThemeAttrColor(Context context, int attr) {
        if (context == null) return null;
        try {
            TypedValue out = new TypedValue();
            if (!context.getTheme().resolveAttribute(attr, out, true)) return null;
            if (out.type >= TypedValue.TYPE_FIRST_COLOR_INT && out.type <= TypedValue.TYPE_LAST_COLOR_INT) {
                return out.data;
            }
            if (out.resourceId != 0) {
                Drawable d = context.getDrawable(out.resourceId);
                if (d instanceof ColorDrawable) return ((ColorDrawable) d).getColor();
                try {
                    return context.getColor(out.resourceId);
                } catch (Throwable ignored) {}
            }
        } catch (Throwable ignored) {}
        return null;
    }

    private static int blendTowards(int base, int target, float ratio) {
        int r = Math.round(Color.red(base) * (1f - ratio) + Color.red(target) * ratio);
        int g = Math.round(Color.green(base) * (1f - ratio) + Color.green(target) * ratio);
        int b = Math.round(Color.blue(base) * (1f - ratio) + Color.blue(target) * ratio);
        return Color.rgb(r, g, b);
    }

    /**
     * Resolves the exact background used by YouTube (including Morphe Theme custom hexes,
     * AMOLED black, and Android 12+ Material You dynamic palettes).
     */
    public static int resolveBgColor(Context context, boolean darkMode) {
        int fallback = darkMode ? Color.parseColor("#0F0F0F") : Color.parseColor("#FFFFFF");
        if (darkMode) {
            int res = resolveColor(context, new String[]{
                "yt_black1", "yt_black_pure", "yt_black0", "yt_dark_background"
            }, 0);
            if (res != 0) return res;
        } else {
            int res = resolveColor(context, new String[]{"yt_white1", "yt_white_pure"}, 0);
            if (res != 0) return res;
        }
        Integer attrBg = resolveThemeAttrColor(context, android.R.attr.windowBackground);
        if (attrBg != null && Color.alpha(attrBg) > 200) return attrBg;
        attrBg = resolveThemeAttrColor(context, android.R.attr.colorBackground);
        if (attrBg != null && Color.alpha(attrBg) > 200) return attrBg;
        if (Build.VERSION.SDK_INT >= 31) {
            try {
                return context.getColor(darkMode
                    ? android.R.color.system_neutral1_900
                    : android.R.color.system_neutral1_10);
            } catch (Throwable ignored) {}
        }
        return fallback;
    }

    public static int resolveSurfaceColor(Context context, boolean darkMode) {
        int bg = resolveBgColor(context, darkMode);
        int fallback = darkMode ? blendTowards(bg, Color.WHITE, 0.08f) : blendTowards(bg, Color.BLACK, 0.05f);
        int res = resolveColor(context, darkMode
            ? new String[]{"yt_black2", "yt_black3", "yt_black4"}
            : new String[]{"yt_white2", "yt_white3"}, 0);
        if (res != 0 && res != bg) return res;
        if (Build.VERSION.SDK_INT >= 31) {
            try {
                return context.getColor(darkMode
                    ? android.R.color.system_neutral1_800
                    : android.R.color.system_neutral1_50);
            } catch (Throwable ignored) {}
        }
        return fallback;
    }

    public static int resolveDividerColor(Context context, boolean darkMode) {
        int bg = resolveBgColor(context, darkMode);
        return darkMode ? blendTowards(bg, Color.WHITE, 0.12f) : blendTowards(bg, Color.BLACK, 0.10f);
    }

    public static int resolveTextPrimary(Context context, boolean darkMode) {
        int fallback = darkMode ? Color.parseColor("#F1F1F1") : Color.parseColor("#0F0F0F");
        Integer attr = resolveThemeAttrColor(context, android.R.attr.textColorPrimary);
        if (attr != null && Color.alpha(attr) > 200) return attr;
        return resolveColor(context, darkMode
            ? new String[]{"yt_white1"}
            : new String[]{"yt_black1"}, fallback);
    }

    public static int resolveTextSecondary(Context context, boolean darkMode) {
        int fallback = darkMode ? Color.parseColor("#AAAAAA") : Color.parseColor("#606060");
        Integer attr = resolveThemeAttrColor(context, android.R.attr.textColorSecondary);
        if (attr != null && Color.alpha(attr) > 120) return attr;
        return resolveColor(context, darkMode
            ? new String[]{"yt_grey3", "yt_white4"}
            : new String[]{"yt_grey5"}, fallback);
    }

    public static int resolveAccentRed(Context context) {
        int ytRed = resolveColor(context, new String[]{"yt_red_brand", "yt_youtube_red"}, 0);
        if (ytRed != 0) return ytRed;
        Integer attr = resolveThemeAttrColor(context, android.R.attr.colorAccent);
        if (attr != null && Color.alpha(attr) > 200) return attr;
        if (Build.VERSION.SDK_INT >= 31) {
            try {
                boolean dark = isDarkMode(context);
                return context.getColor(dark
                    ? android.R.color.system_accent1_200
                    : android.R.color.system_accent1_600);
            } catch (Throwable ignored) {}
        }
        return Color.parseColor("#FF0033");
    }

    /** Matches Android system status & navigation bar colors to the resolved YouTube theme. */
    public static void syncSystemBars(Activity activity, int bgColor, boolean darkMode) {
        if (activity == null) return;
        try {
            Window window = activity.getWindow();
            if (window == null) return;
            window.setStatusBarColor(bgColor);
            window.setNavigationBarColor(bgColor);
            View decor = window.getDecorView();
            if (decor != null) {
                int flags = decor.getSystemUiVisibility();
                if (!darkMode) {
                    flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    if (Build.VERSION.SDK_INT >= 26) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                } else {
                    flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    if (Build.VERSION.SDK_INT >= 26) flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                }
                decor.setSystemUiVisibility(flags);
            }
        } catch (Throwable ignored) {}
    }

    public static boolean isDarkMode(Context context) {
        try {
            int mask = context.getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK;
            return mask == Configuration.UI_MODE_NIGHT_YES;
        } catch (Throwable t) {
            return true;
        }
    }

    /** Applies YouTube's native borderless ripple background to a view. */
    public static void applyHostRipple(View view) {
        try {
            TypedValue out = new TypedValue();
            boolean found = view.getContext().getTheme()
                .resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, out, true);
            if (found && out.resourceId != 0) {
                view.setBackgroundResource(out.resourceId);
            }
        } catch (Throwable ignored) {}
    }

    /**
     * Creates a lightweight overlay icon button reusing YouTube's own drawable and ripple.
     * Falls back to a compact text label only if the host drawable was renamed in a new YT APK.
     */
    public static View createOverlayButton(
        Context context,
        String[] iconCandidates,
        String fallbackLabel,
        String contentDesc,
        boolean activeUnderline,
        View.OnClickListener listener
    ) {
        float density = context.getResources().getDisplayMetrics().density;
        int sizePx = Math.round(40 * density);
        int padPx = Math.round(8 * density);

        LinearLayout wrapper = new LinearLayout(context);
        wrapper.setOrientation(LinearLayout.VERTICAL);
        wrapper.setGravity(Gravity.CENTER);
        wrapper.setContentDescription(contentDesc);
        wrapper.setOnClickListener(listener);
        applyHostRipple(wrapper);

        Drawable icon = resolveDrawable(context, iconCandidates);
        if (icon != null) {
            ImageButton img = new ImageButton(context);
            img.setImageDrawable(icon);
            img.setImageTintList(ColorStateList.valueOf(Color.WHITE));
            img.setBackgroundColor(Color.TRANSPARENT);
            img.setScaleType(ImageView.ScaleType.FIT_CENTER);
            img.setPadding(padPx, padPx, padPx, padPx);
            img.setClickable(false);
            img.setFocusable(false);
            wrapper.addView(img, new LinearLayout.LayoutParams(sizePx, sizePx - Math.round(2 * density)));
        } else {
            TextView tv = new TextView(context);
            tv.setText(fallbackLabel);
            tv.setTextColor(Color.WHITE);
            tv.setTextSize(12f);
            tv.setGravity(Gravity.CENTER);
            tv.setPadding(padPx, padPx, padPx, padPx);
            wrapper.addView(tv, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, sizePx - Math.round(2 * density)
            ));
        }

        // YouTube-style red active underline (e.g. under CC when captions are enabled)
        View bar = new View(context);
        bar.setBackgroundColor(activeUnderline ? resolveAccentRed(context) : Color.TRANSPARENT);
        LinearLayout.LayoutParams barLp = new LinearLayout.LayoutParams(
            Math.round(22 * density), Math.round(2.5f * density)
        );
        wrapper.addView(bar, barLp);
        return wrapper;
    }
}
`;

  const stremioExtensionSource = `package ${pkg}.extension.stremio;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.drawable.Drawable;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Toast;

import java.lang.ref.WeakReference;
import java.util.Collections;
import java.util.Set;
import java.util.WeakHashMap;

/**
 * Isolated entry point called by the Morphe bytecode hook inside YouTube.
 * Supports turning the top-left logo slot (YouTube, Premium, or any custom Morphe
 * branding) into a Nuvio/Stremio launcher with ZERO visual changes, using container/
 * position lookup + non-destructive layout listeners. Wrapped in Throwable guards so
 * YouTube never crashes.
 */
public final class StremioExtension {
    private static final String PREF_HOST = "tubestream_host_state";
    private static final String KEY_DARK_MODE = "youtube_dark_mode";
    private static final int MENU_ID_STREMIO = 0x5354524D; // "STRM"
    private static final Set<ViewGroup> WATCHED_TOOLBARS =
        Collections.synchronizedSet(Collections.newSetFromMap(new WeakHashMap<>()));
    private static final String[] LOGO_ID_CANDIDATES = {
        "youtube_logo", "header_logo", "yt_toolbar_logo", "topbar_logo",
        "toolbar_logo", "action_bar_logo", "logo"
    };
    private static volatile WeakReference<Context> lastHostContext = new WeakReference<>(null);

    private StremioExtension() {}

    /**
     * RECOMMENDED strategy: keeps the top-left logo 100% visually unchanged (YouTube,
     * Premium, Music, custom Morphe image, or text) and only attaches a tap listener to
     * open Nuvio/Stremio. Re-binds automatically whenever the toolbar updates.
     */
    public static void attachLogoEntry(ViewGroup toolbar) {
        try {
            if (toolbar == null) return;
            Context ctx = toolbar.getContext();
            if (ctx != null) lastHostContext = new WeakReference<>(ctx.getApplicationContext());

            // Use a WeakHashMap instead of View.setTag(hashCode()) and avoid overwriting
            // YouTube's own OnHierarchyChangeListener.
            if (WATCHED_TOOLBARS.add(toolbar)) {
                toolbar.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
                    if (r - l > 0) bindTopLeftLogoSafely(toolbar);
                });
                toolbar.getViewTreeObserver().addOnGlobalLayoutListener(() -> bindTopLeftLogoSafely(toolbar));
            }

            toolbar.post(() -> bindTopLeftLogoSafely(toolbar));
        } catch (Throwable ignored) {}
    }

    private static void bindTopLeftLogoSafely(ViewGroup toolbar) {
        try {
            if (toolbar == null) return;
            View slot = findTopLeftLogoView(toolbar);
            if (slot == null) return;

            // Zero visual modification: keep original drawable, text, tint, and sizing intact.
            // Re-apply only the click listener in case Morphe branding replaced the view/listener.
            slot.setClickable(true);
            slot.setFocusable(true);
            slot.setOnClickListener(v -> openStremio(v.getContext()));
        } catch (Throwable ignored) {}
    }

    private static View findTopLeftLogoView(ViewGroup toolbar) {
        Context ctx = toolbar.getContext();
        String pkgName = ctx.getPackageName();

        // 1. Known YouTube/Toolbar logo resource IDs
        for (String name : LOGO_ID_CANDIDATES) {
            int resId = ctx.getResources().getIdentifier(name, "id", pkgName);
            if (resId != 0) {
                View found = toolbar.findViewById(resId);
                if (found != null && found.getVisibility() == View.VISIBLE) return found;
            }
        }

        // 2. ContentDescription match (covers YouTube / Premium / Music variants)
        int maxLeft = toolbar.getWidth() > 0 ? toolbar.getWidth() / 2 : Integer.MAX_VALUE;
        View byDesc = findLogoByDescription(toolbar, maxLeft);
        if (byDesc != null) return byDesc;

        // 3. Universal leftmost non-back-arrow geometry fallback (handles ANY custom Morphe logo!)
        int minPx = Math.round(24 * ctx.getResources().getDisplayMetrics().density);
        for (int i = 0; i < toolbar.getChildCount(); i++) {
            View child = toolbar.getChildAt(i);
            if (child == null || child.getVisibility() != View.VISIBLE) continue;
            if (child.getId() == android.R.id.home) continue;
            CharSequence cd = child.getContentDescription();
            if (cd != null) {
                String lower = cd.toString().toLowerCase();
                if (lower.contains("navigate up") || lower.contains("back") || lower.contains("close")) continue;
            }
            if (child.getLeft() < maxLeft && (child.getWidth() == 0 || child.getWidth() >= minPx)) {
                return child;
            }
        }
        return null;
    }

    private static View findLogoByDescription(ViewGroup parent, int maxLeft) {
        for (int i = 0; i < parent.getChildCount(); i++) {
            View child = parent.getChildAt(i);
            if (child == null || child.getVisibility() != View.VISIBLE) continue;
            if (child.getLeft() > maxLeft && parent.getWidth() > 0) continue;
            CharSequence cd = child.getContentDescription();
            if (cd != null) {
                String lower = cd.toString().toLowerCase();
                if (lower.contains("youtube") || lower.contains("premium") || lower.contains("music")) {
                    return child;
                }
            }
            if (child instanceof ViewGroup nested) {
                View hit = findLogoByDescription(nested, maxLeft);
                if (hit != null) return hit;
            }
        }
        return null;
    }

    /** Alternative strategy: adds a single icon reusing YT's movie/library drawable. */
    public static void attachTopBarEntry(Object menuHost) {
        try {
            if (!(menuHost instanceof Menu menu)) return;
            if (menu.findItem(MENU_ID_STREMIO) != null) return;

            MenuItem item = menu.add(Menu.NONE, MENU_ID_STREMIO, Menu.CATEGORY_SECONDARY, "Stremio");
            item.setShowAsAction(MenuItem.SHOW_AS_ACTION_IF_ROOM);
            if (${reuseHostOverlay ? 'true' : 'false'}) {
                Context ctx = lastHostContext.get();
                if (ctx != null) {
                    Drawable hostIcon = HostUiBridge.resolveDrawable(ctx, HostUiBridge.ICON_TAB_STREMIO);
                    if (hostIcon != null) item.setIcon(hostIcon);
                }
            }
            item.setOnMenuItemClickListener(clicked -> {
                Context ctx = null;
                View actionView = clicked.getActionView();
                if (actionView != null) ctx = actionView.getContext();
                if (ctx == null) ctx = lastHostContext.get();
                if (ctx != null) openStremio(ctx);
                return true;
            });
        } catch (Throwable ignored) {}
    }

    /** Safest fallback strategy: registers context for the "You" / Library menu entry row. */
    public static void attachYouMenuEntry(Context context) {
        try {
            if (context == null) return;
            lastHostContext = new WeakReference<>(context.getApplicationContext());
            AddonStore.getInstance(context).ensureInitializedAsync();
        } catch (Throwable ignored) {}
    }

    /** Hooked into YouTube's native CC overlay button. Returns true to consume the tap for addon subtitles. */
    public static boolean onHostCaptionButtonClicked(View button) {
        return HostUiBridge.handleCaptionButtonClick(button);
    }

    /** Hooked into YouTube's native Settings/Gear overlay button. Returns true to consume the tap. */
    public static boolean onHostSettingsButtonClicked(View button) {
        return HostUiBridge.handleSettingsButtonClick(button);
    }

    /** Called by SponsorBlock / RYD guard so Stremio HTTP streams skip irrelevant YT lookups. */
    public static boolean isStremioVideoId(String videoId) {
        return HostUiBridge.isStremioVideoId(videoId);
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
            return HostUiBridge.isDarkMode(context);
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
`;

  const addonStoreSource = useOrgJson
    ? `package ${pkg}.extension.stremio;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONArray;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Executors;

/**
 * Lightweight addon URL store using Android's built-in org.json (0 KB extra dependency)
 * and hardware-backed Android Keystore AES-256-GCM encryption.
 */
public final class AddonStore {
    public static final String CINEMETA_URL = "https://v3-cinemeta.strem.io/manifest.json";
    private static final String PREF_NAME = "tubestream_addons_private";
    private static final String KEY_PAYLOAD = "manifest_urls_v1";
    private static final String KEY_DISABLED = "disabled_urls_v1";
    private static final String KEY_DEFAULTS_SEEDED = "defaults_seeded_v1";
    private static final String KEYSTORE_ALIAS = "tubestream_stremio_master_key";
    private static final boolean ENCRYPT_ENABLED = ${encryptFlag};
    private static volatile AddonStore instance;

    private final SharedPreferences prefs;

    private AddonStore(Context context) {
        this.prefs = context.getApplicationContext()
            .getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
    }

    public static AddonStore getInstance(Context context) {
        if (instance == null) {
            synchronized (AddonStore.class) {
                if (instance == null) instance = new AddonStore(context);
            }
        }
        return instance;
    }

    public void ensureInitializedAsync() {
        Executors.newSingleThreadExecutor().execute(this::getManifestUrls);
    }

    public synchronized List<String> getManifestUrls() {
        String raw = prefs.getString(KEY_PAYLOAD, null);
        boolean seeded = prefs.getBoolean(KEY_DEFAULTS_SEEDED, false);
        if (raw == null || raw.isEmpty()) {
            if (!seeded) {
                List<String> defaults = new ArrayList<>();
                defaults.add(CINEMETA_URL);
                prefs.edit().putBoolean(KEY_DEFAULTS_SEEDED, true).apply();
                save(defaults);
                return defaults;
            }
            return new ArrayList<>();
        }
        if (!seeded) {
            prefs.edit().putBoolean(KEY_DEFAULTS_SEEDED, true).apply();
        }
        try {
            String json = ENCRYPT_ENABLED ? decrypt(raw) : raw;
            JSONArray arr = new JSONArray(json);
            List<String> list = new ArrayList<>(arr.length());
            for (int i = 0; i < arr.length(); i++) {
                String url = arr.optString(i, "");
                if (!url.isEmpty()) list.add(url);
            }
            return list;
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
        setEnabled(normalized, true);
    }

    public synchronized void removeManifestUrl(String manifestUrl) {
        if (manifestUrl == null) return;
        String targetNorm = normalizeManifestUrl(manifestUrl);
        List<String> list = getManifestUrls();
        list.removeIf(u -> u.equals(manifestUrl) || (!targetNorm.isEmpty() && normalizeManifestUrl(u).equals(targetNorm)));
        prefs.edit().putBoolean(KEY_DEFAULTS_SEEDED, true).apply();
        save(list);
        setEnabled(manifestUrl, true);
        if (!targetNorm.isEmpty() && !targetNorm.equals(manifestUrl)) {
            setEnabled(targetNorm, true);
        }
    }

    public synchronized boolean isEnabled(String manifestUrl) {
        if (manifestUrl == null) return false;
        Set<String> disabled = prefs.getStringSet(KEY_DISABLED, Collections.emptySet());
        return !disabled.contains(manifestUrl);
    }

    public synchronized void setEnabled(String manifestUrl, boolean enabled) {
        if (manifestUrl == null) return;
        Set<String> disabled = new HashSet<>(prefs.getStringSet(KEY_DISABLED, Collections.emptySet()));
        if (enabled) disabled.remove(manifestUrl);
        else disabled.add(manifestUrl);
        prefs.edit().putStringSet(KEY_DISABLED, disabled).apply();
    }

    public synchronized void moveManifestUrl(int fromIndex, int toIndex) {
        List<String> list = getManifestUrls();
        if (fromIndex < 0 || fromIndex >= list.size() || toIndex < 0 || toIndex >= list.size() || fromIndex == toIndex) return;
        String moved = list.remove(fromIndex);
        list.add(toIndex, moved);
        save(list);
    }

    public static String normalizeManifestUrl(String raw) {
        if (raw == null) return "";
        String trimmed = raw.trim().replaceFirst("^stremio://", "https://");
        if (trimmed.isEmpty()) return "";
        if (!trimmed.startsWith("https://") && !trimmed.startsWith("http://")) return "";
        int qIdx = trimmed.indexOf('?');
        String pathPart = qIdx >= 0 ? trimmed.substring(0, qIdx) : trimmed;
        String queryPart = qIdx >= 0 ? trimmed.substring(qIdx) : "";
        if (!pathPart.endsWith("/manifest.json")) {
            pathPart = pathPart.replaceAll("/+$", "") + "/manifest.json";
        }
        return pathPart + queryPart;
    }

    private void save(List<String> urls) {
        try {
            JSONArray arr = new JSONArray();
            for (String u : urls) arr.put(u);
            String stored = ENCRYPT_ENABLED ? encrypt(arr.toString()) : arr.toString();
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

    public static String redactForDisplay(String url) {
        if (url == null || url.isEmpty()) return "";
        String masked = url.replaceAll("([A-Za-z0-9_=%:-]{14,})", "••••");
        return masked.replaceAll("\\\\?.*$", "?••••");
    }
}
`
    : `package ${pkg}.extension.stremio;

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
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Executors;

/**
 * Persists Stremio addon manifest URLs using Gson + Android Keystore AES-256-GCM.
 */
public final class AddonStore {
    public static final String CINEMETA_URL = "https://v3-cinemeta.strem.io/manifest.json";
    private static final String PREF_NAME = "tubestream_addons_private";
    private static final String KEY_PAYLOAD = "manifest_urls_v1";
    private static final String KEY_DISABLED = "disabled_urls_v1";
    private static final String KEY_DEFAULTS_SEEDED = "defaults_seeded_v1";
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
                if (instance == null) instance = new AddonStore(context);
            }
        }
        return instance;
    }

    public void ensureInitializedAsync() {
        Executors.newSingleThreadExecutor().execute(this::getManifestUrls);
    }

    public synchronized List<String> getManifestUrls() {
        String raw = prefs.getString(KEY_PAYLOAD, null);
        boolean seeded = prefs.getBoolean(KEY_DEFAULTS_SEEDED, false);
        if (raw == null || raw.isEmpty()) {
            if (!seeded) {
                List<String> defaults = new ArrayList<>();
                defaults.add(CINEMETA_URL);
                prefs.edit().putBoolean(KEY_DEFAULTS_SEEDED, true).apply();
                save(defaults);
                return defaults;
            }
            return new ArrayList<>();
        }
        if (!seeded) {
            prefs.edit().putBoolean(KEY_DEFAULTS_SEEDED, true).apply();
        }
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
        setEnabled(normalized, true);
    }

    public synchronized void removeManifestUrl(String manifestUrl) {
        if (manifestUrl == null) return;
        String targetNorm = normalizeManifestUrl(manifestUrl);
        List<String> list = getManifestUrls();
        list.removeIf(u -> u.equals(manifestUrl) || (!targetNorm.isEmpty() && normalizeManifestUrl(u).equals(targetNorm)));
        prefs.edit().putBoolean(KEY_DEFAULTS_SEEDED, true).apply();
        save(list);
        setEnabled(manifestUrl, true);
        if (!targetNorm.isEmpty() && !targetNorm.equals(manifestUrl)) {
            setEnabled(targetNorm, true);
        }
    }

    public synchronized boolean isEnabled(String manifestUrl) {
        if (manifestUrl == null) return false;
        Set<String> disabled = prefs.getStringSet(KEY_DISABLED, Collections.emptySet());
        return !disabled.contains(manifestUrl);
    }

    public synchronized void setEnabled(String manifestUrl, boolean enabled) {
        if (manifestUrl == null) return;
        Set<String> disabled = new HashSet<>(prefs.getStringSet(KEY_DISABLED, Collections.emptySet()));
        if (enabled) disabled.remove(manifestUrl);
        else disabled.add(manifestUrl);
        prefs.edit().putStringSet(KEY_DISABLED, disabled).apply();
    }

    public synchronized void moveManifestUrl(int fromIndex, int toIndex) {
        List<String> list = getManifestUrls();
        if (fromIndex < 0 || fromIndex >= list.size() || toIndex < 0 || toIndex >= list.size() || fromIndex == toIndex) return;
        String moved = list.remove(fromIndex);
        list.add(toIndex, moved);
        save(list);
    }

    public static String normalizeManifestUrl(String raw) {
        if (raw == null) return "";
        String trimmed = raw.trim().replaceFirst("^stremio://", "https://");
        if (trimmed.isEmpty()) return "";
        if (!trimmed.startsWith("https://") && !trimmed.startsWith("http://")) return "";
        int qIdx = trimmed.indexOf('?');
        String pathPart = qIdx >= 0 ? trimmed.substring(0, qIdx) : trimmed;
        String queryPart = qIdx >= 0 ? trimmed.substring(qIdx) : "";
        if (!pathPart.endsWith("/manifest.json")) {
            pathPart = pathPart.replaceAll("/+$", "") + "/manifest.json";
        }
        return pathPart + queryPart;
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

    public static String redactForDisplay(String url) {
        if (url == null || url.isEmpty()) return "";
        String masked = url.replaceAll("([A-Za-z0-9_=%:-]{14,})", "••••");
        return masked.replaceAll("\\\\?.*$", "?••••");
    }
}
`;

  const libraryStoreSource = `package ${pkg}.extension.stremio;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Zero-dependency on-device library, collections & Continue Watching store using Android built-in org.json.
 */
public final class LibraryStore {
    private static final String PREF_NAME = "tubestream_library_v2";
    private static final String KEY_SAVED = "saved_items_json";
    private static final String KEY_COLLECTIONS = "collections_json";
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

    public static final class CollectionItem {
        public String id;
        public String name;
        public boolean showOnHome;
        public List<SavedItem> items = new ArrayList<>();
        public long createdAt;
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
        if (map.containsKey(item.id)) map.remove(item.id);
        else {
            item.savedAt = System.currentTimeMillis();
            map.put(item.id, item);
        }
        saveSavedMap(map);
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

    public synchronized void setManyWatched(List<String> videoIds, boolean watched) {
        if (videoIds == null || videoIds.isEmpty()) return;
        Set<String> set = new HashSet<>(prefs.getStringSet(KEY_WATCHED, new HashSet<>()));
        for (String id : videoIds) {
            if (id == null || id.isEmpty()) continue;
            if (watched) set.add(id);
            else set.remove(id);
        }
        prefs.edit().putStringSet(KEY_WATCHED, set).apply();
    }

    public synchronized void removeProgress(String videoId) {
        if (videoId == null) return;
        Map<String, ProgressItem> map = getProgressMap();
        if (map.remove(videoId) != null) saveProgressMap(map);
    }

    public synchronized void saveProgress(ProgressItem item) {
        if (item == null || item.videoId == null) return;
        Map<String, ProgressItem> map = getProgressMap();
        if (item.positionMs <= 3000L) map.remove(item.videoId);
        else {
            item.updatedAt = System.currentTimeMillis();
            map.put(item.videoId, item);
        }
        saveProgressMap(map);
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
        Map<String, SavedItem> out = new HashMap<>();
        try {
            JSONObject root = new JSONObject(prefs.getString(KEY_SAVED, "{}"));
            Iterator<String> keys = root.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                JSONObject o = root.optJSONObject(k);
                if (o == null) continue;
                SavedItem s = new SavedItem();
                s.id = o.optString("id", k);
                s.type = o.optString("type", "movie");
                s.name = o.optString("name", "");
                s.poster = o.optString("poster", "");
                s.year = o.optString("year", "");
                s.rating = o.optString("rating", "");
                s.savedAt = o.optLong("savedAt", 0L);
                out.put(k, s);
            }
        } catch (Throwable ignored) {}
        return out;
    }

    private void saveSavedMap(Map<String, SavedItem> map) {
        try {
            JSONObject root = new JSONObject();
            for (Map.Entry<String, SavedItem> e : map.entrySet()) {
                SavedItem s = e.getValue();
                JSONObject o = new JSONObject();
                o.put("id", s.id);
                o.put("type", s.type);
                o.put("name", s.name);
                o.put("poster", s.poster);
                o.put("year", s.year);
                o.put("rating", s.rating);
                o.put("savedAt", s.savedAt);
                root.put(e.getKey(), o);
            }
            prefs.edit().putString(KEY_SAVED, root.toString()).apply();
        } catch (Throwable ignored) {}
    }

    private Map<String, ProgressItem> getProgressMap() {
        Map<String, ProgressItem> out = new HashMap<>();
        try {
            JSONObject root = new JSONObject(prefs.getString(KEY_PROGRESS, "{}"));
            Iterator<String> keys = root.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                JSONObject o = root.optJSONObject(k);
                if (o == null) continue;
                ProgressItem p = new ProgressItem();
                p.metaId = o.optString("metaId", k);
                p.videoId = o.optString("videoId", k);
                p.type = o.optString("type", "movie");
                p.name = o.optString("name", "");
                p.poster = o.optString("poster", "");
                p.episodeLabel = o.optString("episodeLabel", "");
                p.positionMs = o.optLong("positionMs", 0L);
                p.durationMs = o.optLong("durationMs", 0L);
                p.updatedAt = o.optLong("updatedAt", 0L);
                out.put(k, p);
            }
        } catch (Throwable ignored) {}
        return out;
    }

    private void saveProgressMap(Map<String, ProgressItem> map) {
        try {
            JSONObject root = new JSONObject();
            for (Map.Entry<String, ProgressItem> e : map.entrySet()) {
                ProgressItem p = e.getValue();
                JSONObject o = new JSONObject();
                o.put("metaId", p.metaId);
                o.put("videoId", p.videoId);
                o.put("type", p.type);
                o.put("name", p.name);
                o.put("poster", p.poster);
                o.put("episodeLabel", p.episodeLabel);
                o.put("positionMs", p.positionMs);
                o.put("durationMs", p.durationMs);
                o.put("updatedAt", p.updatedAt);
                root.put(e.getKey(), o);
            }
            prefs.edit().putString(KEY_PROGRESS, root.toString()).apply();
        } catch (Throwable ignored) {}
    }

    public synchronized List<CollectionItem> getCollections() {
        List<CollectionItem> out = new ArrayList<>();
        try {
            JSONArray arr = new JSONArray(prefs.getString(KEY_COLLECTIONS, "[]"));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                CollectionItem col = new CollectionItem();
                col.id = o.optString("id", "");
                col.name = o.optString("name", "");
                col.createdAt = o.optLong("createdAt", 0L);
                JSONArray items = o.optJSONArray("items");
                if (items != null) {
                    for (int j = 0; j < items.length(); j++) {
                        JSONObject io = items.optJSONObject(j);
                        if (io == null) continue;
                        SavedItem s = new SavedItem();
                        s.id = io.optString("id", "");
                        s.type = io.optString("type", "movie");
                        s.name = io.optString("name", "");
                        s.poster = io.optString("poster", "");
                        s.year = io.optString("year", "");
                        s.rating = io.optString("rating", "");
                        s.savedAt = io.optLong("savedAt", 0L);
                        col.items.add(s);
                    }
                }
                col.showOnHome = o.optBoolean("showOnHome", false);
                out.add(col);
            }
        } catch (Throwable ignored) {}
        out.sort(Comparator.comparingLong((CollectionItem c) -> c.createdAt).reversed());
        return out;
    }

    public synchronized CollectionItem createCollection(String name) {
        if (name == null || name.trim().isEmpty()) return null;
        List<CollectionItem> list = getCollections();
        CollectionItem col = new CollectionItem();
        col.id = "col-" + System.currentTimeMillis();
        col.name = name.trim();
        col.showOnHome = false;
        col.createdAt = System.currentTimeMillis();
        list.add(0, col);
        saveCollections(list);
        return col;
    }

    public synchronized void renameCollection(String colId, String newName) {
        if (colId == null || newName == null || newName.trim().isEmpty()) return;
        List<CollectionItem> list = getCollections();
        for (CollectionItem c : list) {
            if (colId.equals(c.id)) { c.name = newName.trim(); break; }
        }
        saveCollections(list);
    }

    public synchronized void toggleCollectionHome(String colId) {
        if (colId == null) return;
        List<CollectionItem> list = getCollections();
        for (CollectionItem c : list) {
            if (colId.equals(c.id)) { c.showOnHome = !c.showOnHome; break; }
        }
        saveCollections(list);
    }

    public synchronized void deleteCollection(String colId) {
        if (colId == null) return;
        List<CollectionItem> list = getCollections();
        list.removeIf(c -> colId.equals(c.id));
        saveCollections(list);
    }

    public synchronized void toggleInCollection(String colId, SavedItem item) {
        if (colId == null || item == null || item.id == null) return;
        List<CollectionItem> list = getCollections();
        for (CollectionItem c : list) {
            if (!colId.equals(c.id)) continue;
            boolean removed = c.items.removeIf(s -> item.id.equals(s.id) && item.type.equals(s.type));
            if (!removed) {
                item.savedAt = System.currentTimeMillis();
                c.items.add(0, item);
            }
            break;
        }
        saveCollections(list);
    }

    public synchronized void clearContinueWatching() {
        prefs.edit().remove(KEY_PROGRESS).apply();
    }

    public synchronized void clearWatched() {
        prefs.edit().remove(KEY_WATCHED).apply();
    }

    public synchronized List<String> getRecentSearches() {
        List<String> out = new ArrayList<>();
        try {
            JSONArray arr = new JSONArray(prefs.getString("recent_searches_json", "[]"));
            for (int i = 0; i < arr.length(); i++) {
                String q = arr.optString(i, "").trim();
                if (!q.isEmpty()) out.add(q);
            }
        } catch (Throwable ignored) {}
        return out;
    }

    public synchronized void addRecentSearch(String query) {
        if (query == null) return;
        String q = query.trim();
        if (q.isEmpty()) return;
        List<String> list = getRecentSearches();
        list.removeIf(item -> item.equalsIgnoreCase(q));
        list.add(0, q);
        if (list.size() > 8) list = list.subList(0, 8);
        JSONArray arr = new JSONArray();
        for (String item : list) arr.put(item);
        prefs.edit().putString("recent_searches_json", arr.toString()).apply();
    }

    public synchronized void clearRecentSearches() {
        prefs.edit().remove("recent_searches_json").apply();
    }

    // ---- Layout & playback preferences (synced with web preview Settings) ----
    public synchronized int getShelfRows() { return Math.max(1, Math.min(4, prefs.getInt("pref_shelf_rows", 1))); }
    public synchronized void setShelfRows(int n) { prefs.edit().putInt("pref_shelf_rows", Math.max(1, Math.min(4, n))).apply(); }
    public synchronized boolean getAutoRotateHero() { return prefs.getBoolean("pref_auto_rotate_hero", true); }
    public synchronized void setAutoRotateHero(boolean v) { prefs.edit().putBoolean("pref_auto_rotate_hero", v).apply(); }
    public synchronized boolean getHideWatched() { return prefs.getBoolean("pref_hide_watched", false); }
    public synchronized void setHideWatched(boolean v) { prefs.edit().putBoolean("pref_hide_watched", v).apply(); }
    public synchronized boolean getCompactPosters() { return prefs.getBoolean("pref_compact_posters", false); }
    public synchronized void setCompactPosters(boolean v) { prefs.edit().putBoolean("pref_compact_posters", v).apply(); }
    public synchronized String getStreamSort() { return prefs.getString("pref_stream_sort", "quality"); }
    public synchronized void setStreamSort(String v) { prefs.edit().putString("pref_stream_sort", v != null ? v : "quality").apply(); }
    public synchronized String getLibrarySort() { return prefs.getString("pref_library_sort", "recent"); }
    public synchronized void setLibrarySort(String v) { prefs.edit().putString("pref_library_sort", v != null ? v : "recent").apply(); }
    public synchronized int getDoubleTapSeekSec() {
        int val = prefs.getInt("pref_double_tap_seek", 10);
        return (val == 5 || val == 10 || val == 15 || val == 30) ? val : 10;
    }
    public synchronized void setDoubleTapSeekSec(int sec) {
        int safe = (sec == 5 || sec == 10 || sec == 15 || sec == 30) ? sec : 10;
        prefs.edit().putInt("pref_double_tap_seek", safe).apply();
    }
    public synchronized boolean getAutoplayNext() { return prefs.getBoolean("pref_autoplay_next", true); }
    public synchronized void setAutoplayNext(boolean v) { prefs.edit().putBoolean("pref_autoplay_next", v).apply(); }
    public synchronized boolean getRememberProgress() { return prefs.getBoolean("pref_remember_progress", true); }
    public synchronized void setRememberProgress(boolean v) { prefs.edit().putBoolean("pref_remember_progress", v).apply(); }
    public synchronized boolean getAutoExternalOnError() { return prefs.getBoolean("pref_auto_external_error", false); }
    public synchronized void setAutoExternalOnError(boolean v) { prefs.edit().putBoolean("pref_auto_external_error", v).apply(); }

    public synchronized void resetSettings() {
        prefs.edit()
            .remove("pref_shelf_rows").remove("pref_auto_rotate_hero")
            .remove("pref_hide_watched").remove("pref_compact_posters")
            .remove("pref_stream_sort").remove("pref_library_sort")
            .remove("pref_double_tap_seek").remove("pref_autoplay_next")
            .remove("pref_remember_progress").remove("pref_auto_external_error")
            .apply();
    }

    public synchronized String exportBackupJson(List<String> addonManifestUrls) {
        try {
            JSONObject root = new JSONObject();
            root.put("version", 3);
            root.put("exportedAt", System.currentTimeMillis());
            JSONArray addonsArr = new JSONArray();
            if (addonManifestUrls != null) {
                for (String u : addonManifestUrls) {
                    if (u != null && (u.startsWith("https://") || u.startsWith("http://"))) addonsArr.put(u);
                }
            }
            root.put("addons", addonsArr);
            root.put("saved", new JSONObject(prefs.getString(KEY_SAVED, "{}")));
            root.put("collections", new JSONArray(prefs.getString(KEY_COLLECTIONS, "[]")));
            root.put("progress", new JSONObject(prefs.getString(KEY_PROGRESS, "{}")));
            JSONArray watchedArr = new JSONArray();
            for (String w : prefs.getStringSet(KEY_WATCHED, new HashSet<>())) watchedArr.put(w);
            root.put("watched", watchedArr);

            JSONObject settings = new JSONObject();
            settings.put("shelfRows", getShelfRows());
            settings.put("autoRotateHero", getAutoRotateHero());
            settings.put("hideWatched", getHideWatched());
            settings.put("compactPosters", getCompactPosters());
            settings.put("streamSort", getStreamSort());
            settings.put("librarySort", getLibrarySort());
            settings.put("doubleTapSeekSec", getDoubleTapSeekSec());
            settings.put("autoplayNext", getAutoplayNext());
            settings.put("rememberProgress", getRememberProgress());
            settings.put("autoExternalOnError", getAutoExternalOnError());
            root.put("settings", settings);
            return root.toString(2);
        } catch (Throwable t) {
            return "{}";
        }
    }

    public synchronized boolean importBackupJson(String rawJson, AddonStore addonStore) {
        if (rawJson == null || rawJson.length() > 4 * 1024 * 1024) return false;
        try {
            JSONObject root = new JSONObject(rawJson);
            SharedPreferences.Editor ed = prefs.edit();
            if (root.has("saved")) ed.putString(KEY_SAVED, root.getJSONObject("saved").toString());
            if (root.has("collections")) ed.putString(KEY_COLLECTIONS, root.getJSONArray("collections").toString());
            if (root.has("progress")) ed.putString(KEY_PROGRESS, root.getJSONObject("progress").toString());
            if (root.has("watched")) {
                JSONArray wArr = root.getJSONArray("watched");
                Set<String> wSet = new HashSet<>();
                for (int i = 0; i < wArr.length(); i++) {
                    String id = wArr.optString(i, "");
                    if (!id.isEmpty()) wSet.add(id);
                }
                ed.putStringSet(KEY_WATCHED, wSet);
            }
            ed.apply();

            JSONObject settings = root.optJSONObject("settings");
            if (settings != null) {
                setShelfRows(settings.optInt("shelfRows", 1));
                setAutoRotateHero(settings.optBoolean("autoRotateHero", true));
                setHideWatched(settings.optBoolean("hideWatched", false));
                setCompactPosters(settings.optBoolean("compactPosters", false));
                setStreamSort(settings.optString("streamSort", "quality"));
                setLibrarySort(settings.optString("librarySort", "recent"));
                setDoubleTapSeekSec(settings.optInt("doubleTapSeekSec", 10));
                setAutoplayNext(settings.optBoolean("autoplayNext", true));
                setRememberProgress(settings.optBoolean("rememberProgress", true));
                setAutoExternalOnError(settings.optBoolean("autoExternalOnError", false));
            }

            if (addonStore != null && root.has("addons")) {
                JSONArray arr = root.getJSONArray("addons");
                for (int i = 0; i < arr.length(); i++) {
                    String url = arr.optString(i, "").trim();
                    if (url.startsWith("https://") || url.startsWith("http://") || url.startsWith("stremio://")) {
                        addonStore.addManifestUrl(url);
                    }
                }
            }
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    private void saveCollections(List<CollectionItem> list) {
        try {
            JSONArray arr = new JSONArray();
            for (CollectionItem c : list) {
                JSONObject o = new JSONObject();
                o.put("id", c.id);
                o.put("name", c.name);
                o.put("showOnHome", c.showOnHome);
                o.put("createdAt", c.createdAt);
                JSONArray items = new JSONArray();
                for (SavedItem s : c.items) {
                    JSONObject io = new JSONObject();
                    io.put("id", s.id);
                    io.put("type", s.type);
                    io.put("name", s.name);
                    io.put("poster", s.poster);
                    io.put("year", s.year);
                    io.put("rating", s.rating);
                    io.put("savedAt", s.savedAt);
                    items.put(io);
                }
                o.put("items", items);
                arr.put(o);
            }
            prefs.edit().putString(KEY_COLLECTIONS, arr.toString()).apply();
        } catch (Throwable ignored) {}
    }
}
`;

  const posterLoaderSource = `package ${pkg}.extension.stremio;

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
 * Zero-dependency memory LruCache (${cacheMb} MB) + disk poster cache (30 MB cap, 7-day TTL).
 * Avoids bundling Glide/Coil while keeping posters instant across tab switches and restarts.
 */
public final class PosterLoader {
    private static final int CACHE_KB = ${cacheMb} * 1024;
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
`;

  const stremioClientSource = `package ${pkg}.extension.stremio;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;

/**
 * Zero-dependency Stremio addon protocol client using Android's built-in org.json.
 * Features disk TTL caching (catalogs: 15 min, meta/manifests: 1 hr; streams never cached),
 * tight connect/read timeouts so one slow addon never stalls the UI, proxyHeaders forwarding,
 * and strict direct HTTP/HTTPS filtering (torrents/infoHash skipped).
 * Manifest URLs and private headers/tokens are never logged.
 */
public final class StremioClient {
    private static final int CONNECT_TIMEOUT_MS = Math.min(5000, ${timeoutMs});
    private static final int READ_TIMEOUT_MS = Math.min(9000, ${timeoutMs});
    private static final long TTL_MANIFEST_MS = 60L * 60L * 1000L;
    private static final long TTL_CATALOG_MS = 15L * 60L * 1000L;
    private static final long TTL_META_MS = 60L * 60L * 1000L;
    private static final String CACHE_DIR = "tubestream_json_cache";
    private static final int MAX_REDIRECTS = 5;

    private File cacheDir;

    public StremioClient() {}

    public StremioClient(Context context) {
        if (context != null) {
            this.cacheDir = new File(context.getApplicationContext().getCacheDir(), CACHE_DIR);
            if (!this.cacheDir.exists()) this.cacheDir.mkdirs();
        }
    }

    public static void clearCache(Context context) {
        try {
            File dir = new File(context.getCacheDir(), CACHE_DIR);
            File[] files = dir.listFiles();
            if (files != null) {
                for (File f : files) f.delete();
            }
        } catch (Throwable ignored) {}
    }

    public static final class Result<T> {
        public final T data;
        public final String error;
        public final boolean fromStaleCache;

        private Result(T data, String error, boolean fromStaleCache) {
            this.data = data;
            this.error = error;
            this.fromStaleCache = fromStaleCache;
        }

        public static <T> Result<T> ok(T data) { return new Result<>(data, null, false); }
        public static <T> Result<T> stale(T data) { return new Result<>(data, null, true); }
        public static <T> Result<T> fail(String msg) { return new Result<>(null, msg, false); }
    }

    public static final class StreamCandidate {
        public final String addonName;
        public final String title;
        public final String url;
        public final String quality;
        public final String tags;
        public final long sizeBytes;
        public final String proxyHeadersJson;

        public StreamCandidate(String addonName, String title, String url, String quality, String tags, long sizeBytes, String proxyHeadersJson) {
            this.addonName = addonName;
            this.title = title;
            this.url = url;
            this.quality = quality;
            this.tags = tags != null ? tags : "";
            this.sizeBytes = sizeBytes;
            this.proxyHeadersJson = proxyHeadersJson != null ? proxyHeadersJson : "";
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

    public Result<JSONObject> fetchManifest(String manifestUrl) {
        String normalized = AddonStore.normalizeManifestUrl(manifestUrl);
        if (normalized.isEmpty()) return Result.fail("Invalid HTTP/HTTPS or stremio:// manifest link.");
        return getJsonCached(normalized, TTL_MANIFEST_MS);
    }

    public Result<JSONObject> testManifestConnection(String manifestUrl) {
        String normalized = AddonStore.normalizeManifestUrl(manifestUrl);
        if (normalized.isEmpty()) return Result.fail("Invalid manifest URL.");
        return getJson(normalized);
    }

    public Result<JSONObject> fetchCatalog(String baseUrl, String type, String catalogId, String genre, String search) {
        try {
            StringBuilder extra = new StringBuilder();
            if (genre != null && !genre.isEmpty() && !"All".equalsIgnoreCase(genre)) {
                extra.append("genre=").append(URLEncoder.encode(genre, "UTF-8"));
            }
            if (search != null && !search.isEmpty()) {
                if (extra.length() > 0) extra.append("&");
                extra.append("search=").append(URLEncoder.encode(search, "UTF-8"));
            }
            String encodedType = URLEncoder.encode(type, "UTF-8");
            String encodedCatalogId = URLEncoder.encode(catalogId, "UTF-8");
            String path = extra.length() > 0
                ? String.format("/catalog/%s/%s/%s.json", encodedType, encodedCatalogId, extra)
                : String.format("/catalog/%s/%s.json", encodedType, encodedCatalogId);
            String url = buildResourceUrl(baseUrl, path);
            // Don't cache active search queries for long
            long ttl = (search != null && !search.isEmpty()) ? 0L : TTL_CATALOG_MS;
            return ttl > 0L ? getJsonCached(url, ttl) : getJson(url);
        } catch (Throwable t) {
            return Result.fail("Catalog request failed.");
        }
    }

    public Result<JSONObject> fetchMeta(String baseUrl, String type, String id) {
        try {
            String encodedType = URLEncoder.encode(type, "UTF-8");
            String encodedId = URLEncoder.encode(id, "UTF-8");
            return getJsonCached(buildResourceUrl(baseUrl, String.format("/meta/%s/%s.json", encodedType, encodedId)), TTL_META_MS);
        } catch (Throwable t) {
            return Result.fail("Details request failed.");
        }
    }

    public Result<StreamBatch> fetchHttpStreams(String baseUrl, String addonName, String type, String videoId) {
        try {
            String encodedType = URLEncoder.encode(type, "UTF-8");
            String encodedId = URLEncoder.encode(videoId, "UTF-8");
            // Never cache stream responses (debrid URLs often expire)
            Result<JSONObject> res = getJson(buildResourceUrl(baseUrl, String.format("/stream/%s/%s.json", encodedType, encodedId)));
            if (res.error != null || res.data == null) return Result.fail(res.error);

            StreamBatch batch = new StreamBatch();
            JSONArray streams = res.data.optJSONArray("streams");
            if (streams == null) return Result.ok(batch);

            for (int i = 0; i < streams.length(); i++) {
                JSONObject obj = streams.optJSONObject(i);
                if (obj == null) continue;
                if (obj.has("infoHash") || !obj.has("url")) {
                    batch.skippedNonHttp++;
                    continue;
                }
                String url = obj.optString("url", "").trim();
                if (!url.startsWith("https://") && !url.startsWith("http://")) {
                    batch.skippedNonHttp++;
                    continue;
                }
                String title = obj.has("title")
                    ? obj.optString("title", "Direct HTTP Stream")
                    : obj.optString("description", obj.optString("name", "Direct HTTP Stream"));
                JSONObject hints = obj.optJSONObject("behaviorHints");
                String headersJson = "";
                if (hints != null) {
                    JSONObject ph = hints.optJSONObject("proxyHeaders");
                    if (ph != null && ph.optJSONObject("request") != null) {
                        headersJson = ph.optJSONObject("request").toString();
                    }
                }
                String combinedMeta = title + " " + obj.optString("name", "") + " " + (hints != null ? hints.optString("filename", "") : "");
                long size = hints != null ? hints.optLong("videoSize", 0L) : 0L;
                if (size <= 0L) size = parseSizeBytesFromText(combinedMeta);
                batch.httpStreams.add(new StreamCandidate(
                    addonName,
                    title.replace("\\n", " · "),
                    url,
                    detectQuality(combinedMeta),
                    detectMediaTags(combinedMeta),
                    size,
                    headersJson
                ));
            }
            return Result.ok(batch);
        } catch (Throwable t) {
            return Result.fail("Stream lookup failed.");
        }
    }

    public Result<List<SubtitleCandidate>> fetchSubtitles(String baseUrl, String addonName, String type, String videoId) {
        try {
            String encodedType = URLEncoder.encode(type, "UTF-8");
            String encodedId = URLEncoder.encode(videoId, "UTF-8");
            Result<JSONObject> res = getJson(buildResourceUrl(baseUrl, String.format("/subtitles/%s/%s.json", encodedType, encodedId)));
            if (res.error != null || res.data == null) return Result.fail(res.error);

            List<SubtitleCandidate> out = new ArrayList<>();
            JSONArray arr = res.data.optJSONArray("subtitles");
            if (arr == null) return Result.ok(out);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.optJSONObject(i);
                if (obj == null) continue;
                String url = obj.optString("url", "").trim();
                if (!url.startsWith("https://") && !url.startsWith("http://")) continue;
                String lang = obj.optString("lang", "UNKNOWN").toUpperCase();
                out.add(new SubtitleCandidate(addonName, lang, url));
            }
            return Result.ok(out);
        } catch (Throwable t) {
            return Result.fail("Subtitle lookup failed.");
        }
    }

    public static boolean supportsResource(JSONObject manifest, String resourceName) {
        return supportsResource(manifest, resourceName, null, null);
    }

    public static boolean supportsResource(JSONObject manifest, String resourceName, String type, String id) {
        if (manifest == null) return false;
        JSONArray resources = manifest.optJSONArray("resources");
        if (resources == null) return false;
        JSONArray manifestTypes = manifest.optJSONArray("types");
        for (int i = 0; i < resources.length(); i++) {
            Object item = resources.opt(i);
            if (item instanceof String) {
                if (!resourceName.equals(item)) continue;
                if (type != null && !type.isEmpty() && manifestTypes != null && manifestTypes.length() > 0) {
                    if (!jsonArrayContains(manifestTypes, type)) continue;
                }
                return true;
            }
            if (item instanceof JSONObject) {
                JSONObject obj = (JSONObject) item;
                if (!resourceName.equals(obj.optString("name", ""))) continue;
                JSONArray resTypes = obj.optJSONArray("types");
                JSONArray effectiveTypes = (resTypes != null && resTypes.length() > 0) ? resTypes : manifestTypes;
                if (type != null && !type.isEmpty() && effectiveTypes != null && effectiveTypes.length() > 0) {
                    if (!jsonArrayContains(effectiveTypes, type)) continue;
                }
                JSONArray idPrefixes = obj.optJSONArray("idPrefixes");
                if (id != null && !id.isEmpty() && idPrefixes != null && idPrefixes.length() > 0) {
                    boolean matched = false;
                    for (int p = 0; p < idPrefixes.length(); p++) {
                        String prefix = idPrefixes.optString(p, "");
                        if (!prefix.isEmpty() && id.startsWith(prefix)) { matched = true; break; }
                    }
                    if (!matched) continue;
                }
                return true;
            }
        }
        return false;
    }

    private static boolean jsonArrayContains(JSONArray arr, String target) {
        for (int i = 0; i < arr.length(); i++) {
            if (target.equals(arr.optString(i, ""))) return true;
        }
        return false;
    }

    private Result<JSONObject> getJsonCached(String url, long ttlMs) {
        File f = cacheFile(url);
        if (f != null && f.exists() && (System.currentTimeMillis() - f.lastModified()) < ttlMs) {
            JSONObject cached = readCacheFile(f);
            if (cached != null) return Result.ok(cached);
        }
        Result<JSONObject> fresh = getJson(url);
        if (fresh.data != null && f != null) {
            writeCacheFile(f, fresh.data.toString());
        } else if (fresh.data == null && f != null && f.exists()) {
            // Serve stale cache gracefully if addon is temporarily offline
            JSONObject stale = readCacheFile(f);
            if (stale != null) return Result.stale(stale);
        }
        return fresh;
    }

    private File cacheFile(String url) {
        if (cacheDir == null) return null;
        try {
            if (!cacheDir.exists()) cacheDir.mkdirs();
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(url.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (int i = 0; i < 16; i++) hex.append(String.format("%02x", digest[i]));
            return new File(cacheDir, hex + ".json");
        } catch (Throwable t) {
            return null;
        }
    }

    private JSONObject readCacheFile(File f) {
        try (BufferedReader r = new BufferedReader(new InputStreamReader(new FileInputStream(f), StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = r.readLine()) != null) sb.append(line);
            return new JSONObject(sb.toString());
        } catch (Throwable t) {
            return null;
        }
    }

    private void writeCacheFile(File f, String body) {
        try (FileOutputStream fos = new FileOutputStream(f)) {
            fos.write(body.getBytes(StandardCharsets.UTF_8));
        } catch (Throwable ignored) {}
    }

    private static boolean isSafeRedirectTarget(URL target) {
        String p = target.getProtocol();
        if (!"http".equalsIgnoreCase(p) && !"https".equalsIgnoreCase(p)) return false;
        if (target.getUserInfo() != null) return false;
        String host = target.getHost().replace("[", "").replace("]", "").toLowerCase(java.util.Locale.US);
        if (host.equals("localhost") || host.endsWith(".localhost") || host.endsWith(".local")
            || host.endsWith(".internal")) return false;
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
        } catch (Throwable ignored) { return false; }
    }

    private Result<JSONObject> getJson(String targetUrl) {
        String current = targetUrl;
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            if (!current.startsWith("https://") && !current.startsWith("http://")) {
                return Result.fail("Blocked non-HTTP addon redirect.");
            }
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(current).openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
                conn.setReadTimeout(READ_TIMEOUT_MS);
                conn.setInstanceFollowRedirects(false);
                conn.setRequestProperty("Accept", "application/json");
                conn.setRequestProperty("User-Agent", "TubeStream-Stremio/1.0");

                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    if (loc == null || loc.isEmpty()) return Result.fail("Invalid redirect from addon.");
                    URL previous = new URL(current);
                    URL redirected = new URL(previous, loc);
                    if ("https".equalsIgnoreCase(previous.getProtocol())
                        && "http".equalsIgnoreCase(redirected.getProtocol())) {
                        return Result.fail("Blocked HTTPS-to-HTTP addon redirect.");
                    }
                    if (!isSafeRedirectTarget(redirected)) {
                        return Result.fail("Blocked redirect to a private or reserved network address.");
                    }
                    current = redirected.toString();
                    continue;
                }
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
                        total += line.getBytes(StandardCharsets.UTF_8).length + 1;
                        if (total > 5 * 1024 * 1024) return Result.fail("Addon response exceeded 5 MB limit.");
                        body.append(line);
                    }
                }
                return Result.ok(new JSONObject(body.toString()));
            } catch (SocketTimeoutException e) {
                return Result.fail("Addon timed out (" + (READ_TIMEOUT_MS / 1000) + "s).");
            } catch (Throwable t) {
                return Result.fail("Addon unreachable. Check connection or manifest link.");
            } finally {
                if (conn != null) conn.disconnect();
            }
        }
        return Result.fail("Too many redirects from addon.");
    }

    public static String stripManifest(String url) {
        if (url == null) return "";
        int qIdx = url.indexOf('?');
        String pathPart = qIdx >= 0 ? url.substring(0, qIdx) : url;
        return pathPart.replaceFirst("/manifest\\\\.json$", "").replaceAll("/+$", "");
    }

    public static String buildResourceUrl(String manifestOrBaseUrl, String resourcePath) {
        if (manifestOrBaseUrl == null) return "";
        int qIdx = manifestOrBaseUrl.indexOf('?');
        String queryPart = qIdx >= 0 ? manifestOrBaseUrl.substring(qIdx) : "";
        String base = stripManifest(manifestOrBaseUrl);
        String cleanPath = resourcePath.startsWith("/") ? resourcePath : "/" + resourcePath;
        return base + cleanPath + queryPart;
    }

    private static String detectQuality(String label) {
        String lower = label.toLowerCase();
        if (lower.contains("2160p") || lower.contains("4k") || lower.contains("uhd")) return "4K";
        if (lower.contains("1080p") || lower.contains("fhd")) return "1080p";
        if (lower.contains("720p")) return "720p";
        if (lower.contains("480p")) return "480p";
        return "Auto";
    }

    private static String detectMediaTags(String label) {
        if (label == null || label.isEmpty()) return "";
        String lower = label.toLowerCase();
        List<String> tags = new ArrayList<>();
        if (lower.contains("dolby vision") || lower.contains("dovi") || lower.matches(".*\\\\bdv\\\\b.*")) tags.add("DV");
        if (lower.contains("hdr10+") || lower.contains("hdr10") || lower.matches(".*\\\\bhdr\\\\b.*")) tags.add("HDR");
        if (lower.contains("atmos")) tags.add("Atmos");
        else if (lower.contains("eac3") || lower.contains("e-ac-3") || lower.contains("ddp") || lower.contains("dd+")) tags.add("EAC3");
        else if (lower.contains("dts")) tags.add("DTS");
        else if (lower.contains("ac3") || lower.contains("ac-3")) tags.add("AC3");
        if (lower.contains("hevc") || lower.contains("x265") || lower.contains("h265") || lower.contains("h.265")) tags.add("HEVC");
        else if (lower.contains("av1")) tags.add("AV1");
        if (lower.contains("10bit") || lower.contains("10-bit")) tags.add("10-bit");
        if (tags.size() > 4) tags = tags.subList(0, 4);
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < tags.size(); i++) {
            if (i > 0) sb.append(" · ");
            sb.append(tags.get(i));
        }
        return sb.toString();
    }

    private static long parseSizeBytesFromText(String text) {
        try {
            java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("(\\\\d+(?:\\\\.\\\\d+)?)\\\\s*(GB|MB|GiB|MiB)", java.util.regex.Pattern.CASE_INSENSITIVE)
                .matcher(text);
            if (!m.find()) return 0L;
            double v = Double.parseDouble(m.group(1));
            String u = m.group(2).toUpperCase();
            if (u.startsWith("G")) return (long) (v * 1024L * 1024L * 1024L);
            return (long) (v * 1024L * 1024L);
        } catch (Throwable ignored) {
            return 0L;
        }
    }
}
`;

  const stremioActivitySource = `package ${pkg}.extension.stremio;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.InputType;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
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
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletionService;
import java.util.concurrent.ExecutorCompletionService;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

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

    private final ExecutorService executor = Executors.newFixedThreadPool(3);
    private final ExecutorService searchExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService searchFanoutPool = Executors.newFixedThreadPool(6);
    private final List<Future<?>> activeSearchFutures = new ArrayList<>();
    private int searchGeneration = 0;
    private final Handler main = new Handler(Looper.getMainLooper());
    private StremioClient client;

    private AddonStore addonStore;
    private LibraryStore libraryStore;

    private int bgColor;
    private int surfaceColor;
    private int textPrimary;
    private int textSecondary;
    private int dividerColor;
    private int accentColor;

    private final List<LoadedAddon> addons = new ArrayList<>();
    private final List<JSONObject> heroItems = new ArrayList<>();
    private int heroIndex = 0;

    private String activeTab = "home";
    private String discoverType = "all";
    private String discoverGenre = "All";
    private String discoverSort = "featured";
    private int discoverCatalogIdx = 0;
    private String lastSearchQuery = "";
    private String activeCollectionId = null;
    private boolean homeStaleBannerShown = false;
    private final Map<String, String> addonTestStatus = new HashMap<>();
    private Runnable pendingSearchRunnable = null;

    private LinearLayout bodyContainer;
    private TextView headerTitle;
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
        addonStore = AddonStore.getInstance(this);
        libraryStore = new LibraryStore(this);
        client = new StremioClient(this);
        boolean darkMode = StremioExtension.isDarkMode(this);

        bgColor = HostUiBridge.resolveBgColor(this, darkMode);
        surfaceColor = HostUiBridge.resolveSurfaceColor(this, darkMode);
        textPrimary = HostUiBridge.resolveTextPrimary(this, darkMode);
        textSecondary = HostUiBridge.resolveTextSecondary(this, darkMode);
        dividerColor = HostUiBridge.resolveDividerColor(this, darkMode);
        accentColor = HostUiBridge.resolveAccentRed(this);
        HostUiBridge.syncSystemBars(this, bgColor, darkMode);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(bgColor);

        // Minimal top bar (no duplicate Search or Hero layout buttons)
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(dp(8), dp(8), dp(14), dp(8));

        View backBtn = HostUiBridge.createOverlayButton(
            this, HostUiBridge.ICON_BACK, "←", "Back", false, v -> onBackPressed()
        );
        topBar.addView(backBtn);

        headerTitle = label("TubeStream", 17, true, textPrimary);
        headerTitle.setPadding(dp(6), 0, 0, 0);
        topBar.addView(headerTitle, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        root.addView(topBar);
        root.addView(divider());

        ScrollView scroll = new ScrollView(this);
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
    }

    @Override
    protected void onResume() {
        super.onResume();
        if ("home".equals(activeTab) || "library".equals(activeTab)) {
            renderActiveTab();
        }
    }

    @Override
    public void onBackPressed() {
        if (activeCollectionId != null) {
            activeCollectionId = null;
            renderActiveTab();
            return;
        }
        if ("search".equals(activeTab) && !lastSearchQuery.isEmpty()) {
            lastSearchQuery = "";
            renderActiveTab();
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
        main.removeCallbacks(heroAutoAdvance);
        if (pendingSearchRunnable != null) {
            main.removeCallbacks(pendingSearchRunnable);
            pendingSearchRunnable = null;
        }
        searchGeneration++;
        cancelActiveSearchRequests();
        executor.shutdownNow();
        searchExecutor.shutdownNow();
        searchFanoutPool.shutdownNow();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (resultCode != RESULT_OK || data == null || data.getData() == null) return;
        Uri uri = data.getData();

        if (requestCode == REQ_EXPORT_BACKUP) {
            executor.execute(() -> {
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
                main.post(() -> Toast.makeText(
                    this,
                    saved ? "Backup exported." : "Could not write backup file.",
                    Toast.LENGTH_SHORT
                ).show());
            });
        } else if (requestCode == REQ_IMPORT_BACKUP) {
            executor.execute(() -> {
                String raw = readUriBounded(uri, MAX_BACKUP_BYTES);
                boolean ok = raw != null && libraryStore.importBackupJson(raw, addonStore);
                main.post(() -> {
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
        main.removeCallbacks(heroAutoAdvance);
        bodyContainer.removeAllViews();
        bodyContainer.addView(label("Loading addons...", 13, false, textSecondary));
        List<String> urls = addonStore.getManifestUrls();

        executor.execute(() -> {
            List<LoadedAddon> loaded = new ArrayList<>();
            for (String url : urls) {
                StremioClient.Result<JSONObject> res = client.fetchManifest(url);
                if (res.data != null) {
                    loaded.add(new LoadedAddon(url, res.data));
                } else {
                    // Keep unreachable addons in the list so Settings indices stay 1:1 with AddonStore
                    JSONObject placeholder = new JSONObject();
                    try {
                        placeholder.put("name", "Offline / unreachable addon");
                        placeholder.put("catalogs", new JSONArray());
                    } catch (Throwable ignored) {}
                    loaded.add(new LoadedAddon(url, placeholder));
                }
            }
            main.post(() -> {
                addons.clear();
                addons.addAll(loaded);
                heroItems.clear();
                heroIndex = 0;
                renderActiveTab();
            });
        });
    }

    private void switchTab(String tab) {
        activeTab = tab;
        if (!"library".equals(tab)) activeCollectionId = null;
        if (!"search".equals(tab)) {
            searchGeneration++;
            cancelActiveSearchRequests();
        }
        main.removeCallbacks(heroAutoAdvance);
        renderBottomNav();
        renderActiveTab();
    }

    // Clean 4-tab bottom bar matching the web preview: Home · Search · Library · Settings
    private void renderBottomNav() {
        bottomNav.removeAllViews();
        String[][] tabs = {
            {"home", "Home"},
            {"search", "Search"},
            {"library", "Library"},
            {"settings", "Settings"}
        };
        for (String[] tab : tabs) {
            boolean active = tab[0].equals(activeTab);
            int color = active ? accentColor : textSecondary;
            float strokeW = active ? 2.25f : 1.75f;

            LinearLayout cell = new LinearLayout(this);
            cell.setOrientation(LinearLayout.VERTICAL);
            cell.setGravity(Gravity.CENTER);
            cell.setPadding(dp(4), dp(6), dp(4), dp(6));
            HostUiBridge.applyHostRipple(cell);

            Drawable iconDrawable;
            if ("search".equals(tab[0])) {
                iconDrawable = makeNavSearchDrawable(color, strokeW);
            } else if ("library".equals(tab[0])) {
                iconDrawable = makeNavBookmarkDrawable(color, strokeW);
            } else if ("settings".equals(tab[0])) {
                iconDrawable = makeNavSettingsDrawable(color, strokeW);
            } else {
                iconDrawable = makeNavHomeDrawable(color, strokeW);
            }

            ImageView iconIv = new ImageView(this);
            iconIv.setImageDrawable(iconDrawable);
            iconIv.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
            LinearLayout.LayoutParams iconLp = new LinearLayout.LayoutParams(dp(19), dp(19));
            iconLp.gravity = Gravity.CENTER_HORIZONTAL;
            cell.addView(iconIv, iconLp);

            TextView text = label(tab[1], 10, active, color);
            text.setTypeface(Typeface.create(active ? "sans-serif-medium" : "sans-serif", active ? Typeface.BOLD : Typeface.NORMAL));
            text.setIncludeFontPadding(false);
            text.setGravity(Gravity.CENTER_HORIZONTAL);
            text.setSingleLine(true);
            LinearLayout.LayoutParams textLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT
            );
            textLp.gravity = Gravity.CENTER_HORIZONTAL;
            textLp.topMargin = dp(3);
            cell.addView(text, textLp);

            final String target = tab[0];
            cell.setOnClickListener(v -> switchTab(target));
            bottomNav.addView(cell, new LinearLayout.LayoutParams(0, dp(52), 1f));
        }
    }

    private interface NavVectorPainter {
        void draw(Canvas canvas, Paint stroke);
    }

    private Drawable makeNavVector(final int color, final float strokeWidth, final NavVectorPainter painter) {
        return new Drawable() {
            private final Paint stroke = new Paint(Paint.ANTI_ALIAS_FLAG);

            {
                stroke.setColor(color);
                stroke.setStyle(Paint.Style.STROKE);
                stroke.setStrokeWidth(strokeWidth);
                stroke.setStrokeCap(Paint.Cap.ROUND);
                stroke.setStrokeJoin(Paint.Join.ROUND);
            }

            @Override
            public void draw(Canvas canvas) {
                float w = getBounds().width();
                float h = getBounds().height();
                if (w <= 0f || h <= 0f) return;
                float scale = Math.min(w, h) / 24f;
                float ox = getBounds().left + (w - 24f * scale) * 0.5f;
                float oy = getBounds().top + (h - 24f * scale) * 0.5f;
                canvas.save();
                canvas.translate(ox, oy);
                canvas.scale(scale, scale);
                painter.draw(canvas, stroke);
                canvas.restore();
            }

            @Override public void setAlpha(int alpha) { stroke.setAlpha(alpha); }
            @Override public void setColorFilter(ColorFilter cf) { stroke.setColorFilter(cf); }
            @Override @SuppressWarnings("deprecation") public int getOpacity() { return PixelFormat.TRANSLUCENT; }
        };
    }

    private Drawable makeNavHomeDrawable(int color, float strokeWidth) {
        return makeNavVector(color, strokeWidth, (canvas, stroke) -> {
            Path house = new Path();
            house.moveTo(3f, 10f);
            house.lineTo(12f, 3f);
            house.lineTo(21f, 10f);
            house.lineTo(21f, 20f);
            house.quadTo(21f, 21f, 20f, 21f);
            house.lineTo(4f, 21f);
            house.quadTo(3f, 21f, 3f, 20f);
            house.close();
            canvas.drawPath(house, stroke);
            Path door = new Path();
            door.moveTo(9f, 21f);
            door.lineTo(9f, 13f);
            door.lineTo(15f, 13f);
            door.lineTo(15f, 21f);
            canvas.drawPath(door, stroke);
        });
    }

    private Drawable makeNavSearchDrawable(int color, float strokeWidth) {
        return makeNavVector(color, strokeWidth, (canvas, stroke) -> {
            canvas.drawCircle(11f, 11f, 7.5f, stroke);
            canvas.drawLine(20.5f, 20.5f, 16.4f, 16.4f, stroke);
        });
    }

    private Drawable makeNavBookmarkDrawable(int color, float strokeWidth) {
        return makeNavVector(color, strokeWidth, (canvas, stroke) -> {
            Path p = new Path();
            p.moveTo(19f, 21f);
            p.lineTo(12f, 16f);
            p.lineTo(5f, 21f);
            p.lineTo(5f, 5f);
            p.quadTo(5f, 3f, 7f, 3f);
            p.lineTo(17f, 3f);
            p.quadTo(19f, 3f, 19f, 5f);
            p.close();
            canvas.drawPath(p, stroke);
        });
    }

    private Drawable makeNavSettingsDrawable(int color, float strokeWidth) {
        return makeNavVector(color, strokeWidth, (canvas, stroke) -> {
            canvas.drawCircle(12f, 12f, 3f, stroke);
            canvas.drawCircle(12f, 12f, 6.8f, stroke);
            for (int i = 0; i < 8; i++) {
                double a = i * Math.PI / 4.0;
                float x1 = 12f + (float) Math.cos(a) * 6.9f;
                float y1 = 12f + (float) Math.sin(a) * 6.9f;
                float x2 = 12f + (float) Math.cos(a) * 9.6f;
                float y2 = 12f + (float) Math.sin(a) * 9.6f;
                canvas.drawLine(x1, y1, x2, y2, stroke);
            }
        });
    }

    private void renderActiveTab() {
        main.removeCallbacks(heroAutoAdvance);
        bodyContainer.removeAllViews();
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
                headerTitle.setText("Settings");
                renderSettingsTab();
                break;
            default:
                headerTitle.setText("TubeStream");
                renderHomeTab();
                break;
        }
    }

    // ==================== HOME TAB ====================
    private void renderHomeTab() {
        if (addons.isEmpty()) {
            LinearLayout emptyCard = new LinearLayout(this);
            emptyCard.setOrientation(LinearLayout.VERTICAL);
            emptyCard.setBackground(roundedBg(surfaceColor, 14, dividerColor, 1));
            emptyCard.setPadding(dp(18), dp(22), dp(18), dp(20));

            emptyCard.addView(label("Connect your first Stremio addon", 16, true, textPrimary));
            TextView msg = label(
                "Paste a manifest.json link in Settings to browse catalogs, save collections, and stream direct HTTP/debrid links.",
                13, false, textSecondary
            );
            msg.setPadding(0, dp(8), 0, dp(14));
            emptyCard.addView(msg);

            Button goSettings = primaryRoundedButton("Open Settings");
            goSettings.setOnClickListener(v -> switchTab("settings"));
            emptyCard.addView(goSettings, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(40)));
            bodyContainer.addView(emptyCard);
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
        boolean firstHeroSeeded = !heroItems.isEmpty();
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
        executor.execute(() -> {
            StremioClient.Result<JSONObject> res = client.fetchCatalog(ref.addon.manifestUrl, ref.type, ref.id, null, null);
            JSONArray metas = res.data != null ? res.data.optJSONArray("metas") : null;
            if (res.error != null || metas == null) {
                final String errMsg = res.error != null ? res.error : "Could not load catalog.";
                main.post(() -> {
                    if (!"home".equals(activeTab)) return;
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
                });
                return;
            }
            if (metas.length() == 0) return;

            List<JSONObject> filtered = new ArrayList<>();
            boolean hideWatched = libraryStore.getHideWatched();
            for (int i = 0; i < metas.length(); i++) {
                JSONObject m = metas.optJSONObject(i);
                if (m == null) continue;
                String id = m.optString("id", "");
                if (hideWatched && !id.isEmpty() && libraryStore.isWatched(id)) continue;
                filtered.add(m);
            }
            if (filtered.isEmpty()) return;

            final boolean isStale = res.fromStaleCache;
            main.post(() -> {
                if (!"home".equals(activeTab)) return;
                if (isStale && !homeStaleBannerShown && homeBannerSlot != null) {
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
                    refreshNow.setOnClickListener(v -> reloadAddonsAndRender());
                    banner.addView(refreshNow);
                    homeBannerSlot.addView(banner, blp);
                }
                if (seedHero && heroItems.isEmpty()) {
                    int count = Math.min(filtered.size(), 5);
                    for (int i = 0; i < count; i++) heroItems.add(filtered.get(i));
                    renderHeroCard();
                }
                sectionSlot.addView(sectionHeader(ref.label));
                renderShelfItems(sectionSlot, filtered, ref.type);
            });
        });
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

        boolean saved = libraryStore.isSaved(id);
        Button saveBtn = new Button(this);
        saveBtn.setText(saved ? "✓ Saved" : "+ Save");
        saveBtn.setAllCaps(false);
        saveBtn.setTextSize(12f);
        saveBtn.setTextColor(Color.WHITE);
        saveBtn.setPadding(dp(14), 0, dp(14), 0);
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
        input.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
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
            hideKeyboard(input);
            String q = input.getText().toString().trim();
            if (q.isEmpty()) {
                lastSearchQuery = "";
                cancelActiveSearchRequests();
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

        input.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_SEARCH || actionId == EditorInfo.IME_ACTION_DONE) {
                goBtn.performClick();
                return true;
            }
            return false;
        });

        input.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override
            public void afterTextChanged(Editable s) {
                if (suppressWatcher[0]) return;
                if (pendingSearchRunnable != null) main.removeCallbacks(pendingSearchRunnable);
                String q = s.toString().trim();
                clearBtn.setVisibility(q.isEmpty() ? View.GONE : View.VISIBLE);
                if (q.isEmpty()) {
                    lastSearchQuery = "";
                    renderRecents.run();
                    renderDiscoverSection(contentSlot);
                    return;
                }
                if (q.length() < 2) return;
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

    private void cancelActiveSearchRequests() {
        synchronized (activeSearchFutures) {
            for (Future<?> f : activeSearchFutures) {
                try { f.cancel(true); } catch (Throwable ignored) {}
            }
            activeSearchFutures.clear();
        }
    }

    private void hideKeyboard(View view) {
        try {
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null && view != null) imm.hideSoftInputFromWindow(view.getWindowToken(), 0);
        } catch (Throwable ignored) {}
    }

    private void executeSearch(LinearLayout target, String query) {
        final int requestId = ++searchGeneration;
        cancelActiveSearchRequests();
        target.removeAllViews();

        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(0, dp(10), 0, dp(6));
        top.addView(label("Results for \\"" + query + "\\"", 14, true, textPrimary),
            new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        Button backBtn = flatButton("Back to Discover", accentColor);
        backBtn.setTextSize(11f);
        backBtn.setOnClickListener(v -> {
            cancelActiveSearchRequests();
            lastSearchQuery = "";
            renderActiveTab();
        });
        top.addView(backBtn);
        target.addView(top);

        List<CatalogRef> searchRefs = collectSearchCatalogs();
        if (searchRefs.isEmpty()) {
            target.addView(label(
                "No enabled addon supports search. Install or enable a catalog addon like Cinemeta in Settings.",
                12, false, textSecondary
            ));
            return;
        }

        final TextView statusTv = label("Searching " + searchRefs.size() + " catalog" + (searchRefs.size() == 1 ? "" : "s") + "...", 12, false, textSecondary);
        statusTv.setPadding(0, 0, 0, dp(6));
        target.addView(statusTv);

        final LinearLayout resultsBox = new LinearLayout(this);
        resultsBox.setOrientation(LinearLayout.VERTICAL);
        target.addView(resultsBox);

        if (isFinishing() || isDestroyed() || searchExecutor.isShutdown()) return;
        searchExecutor.execute(() -> {
            CompletionService<StremioClient.Result<JSONObject>> ecs =
                new ExecutorCompletionService<>(searchFanoutPool);
            List<Future<StremioClient.Result<JSONObject>>> futures = new ArrayList<>();
            try {
                for (CatalogRef ref : searchRefs) {
                    Future<StremioClient.Result<JSONObject>> f = ecs.submit(() ->
                        client.fetchCatalog(ref.addon.manifestUrl, ref.type, ref.id, null, query)
                    );
                    futures.add(f);
                    synchronized (activeSearchFutures) {
                        activeSearchFutures.add(f);
                    }
                }
            } catch (Throwable ignored) {
                return;
            }

            List<JSONObject> found = new ArrayList<>();
            Set<String> seenIds = new HashSet<>();
            int failed = 0;
            int done = 0;
            long deadline = System.currentTimeMillis() + 5500L;

            for (int i = 0; i < futures.size(); i++) {
                if (requestId != searchGeneration || isFinishing() || isDestroyed()) break;
                long rem = Math.max(80L, deadline - System.currentTimeMillis());
                if (System.currentTimeMillis() >= deadline) break;
                Future<StremioClient.Result<JSONObject>> completed = null;
                try {
                    completed = ecs.poll(rem, TimeUnit.MILLISECONDS);
                } catch (InterruptedException ie) {
                    break;
                }
                if (completed == null) break;
                done++;
                StremioClient.Result<JSONObject> res = null;
                try { res = completed.get(); } catch (Throwable ignored) {}
                if (res == null || res.data == null) {
                    failed++;
                    continue;
                }
                JSONArray metas = res.data.optJSONArray("metas");
                if (metas == null) continue;
                int addedNow = 0;
                for (int j = 0; j < metas.length(); j++) {
                    JSONObject m = metas.optJSONObject(j);
                    if (m == null) continue;
                    String id = m.optString("id", "");
                    String identity = m.optString("type", "movie") + ":" + id;
                    if (!id.isEmpty() && !seenIds.add(identity)) continue;
                    found.add(m);
                    addedNow++;
                }
                if (addedNow > 0) {
                    final List<JSONObject> snapshot = new ArrayList<>(found.subList(0, Math.min(found.size(), 36)));
                    final int fDone = done;
                    final int fTotal = futures.size();
                    main.post(() -> {
                        if (isFinishing() || isDestroyed() || !"search".equals(activeTab)
                            || requestId != searchGeneration) return;
                        statusTv.setText(fDone < fTotal
                            ? ("Found " + snapshot.size() + " · checking remaining addons...")
                            : (snapshot.size() + " result" + (snapshot.size() == 1 ? "" : "s")));
                        resultsBox.removeAllViews();
                        renderPosterGrid(resultsBox, snapshot, "movie", null);
                    });
                }
            }

            synchronized (activeSearchFutures) {
                activeSearchFutures.removeAll(futures);
            }
            for (Future<?> f : futures) {
                try { f.cancel(true); } catch (Throwable ignored) {}
            }

            final List<JSONObject> finalList = new ArrayList<>(found.subList(0, Math.min(found.size(), 36)));
            final int finalFailed = failed;
            final int finalTotal = futures.size();
            main.post(() -> {
                if (isFinishing() || isDestroyed() || !"search".equals(activeTab)
                    || requestId != searchGeneration) return;
                if (finalList.isEmpty()) {
                    statusTv.setVisibility(View.GONE);
                    resultsBox.removeAllViews();
                    String msg = (finalFailed >= finalTotal && finalTotal > 0)
                        ? "Search timed out or addons were unreachable. Check your connection or try again."
                        : "No matches found across your addons.";
                    resultsBox.addView(label(msg, 13, false, textSecondary));
                    return;
                }
                statusTv.setText(finalList.size() + " result" + (finalList.size() == 1 ? "" : "s"));
                if (resultsBox.getChildCount() == 0) {
                    renderPosterGrid(resultsBox, finalList, "movie", null);
                }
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
            chip.setPadding(dp(12), 0, dp(12), 0);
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
        gridSlot.removeAllViews();
        gridSlot.addView(label("Loading " + ref.label + "...", 12, false, textSecondary));
        final String genre = "All".equals(discoverGenre) ? null : discoverGenre;
        final String sort = discoverSort;

        executor.execute(() -> {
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
                if (!"search".equals(activeTab)) return;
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
            .setMessage("Remove \\"" + col.name + "\\"? Saved items stay in your library.")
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

    // ==================== SETTINGS TAB (5 SECTIONS) ====================
    private void renderSettingsTab() {
        // 1. Appearance
        bodyContainer.addView(sectionHeader("Appearance"));
        LinearLayout appCard = settingsCard();
        appCard.addView(label("Theme follows your active YouTube / Morphe colors automatically.", 12, false, textSecondary));
        appCard.addView(spacer(8));
        appCard.addView(label("Poster size", 13, true, textPrimary));
        appCard.addView(spacer(4));
        appCard.addView(segmentedRow(
            new String[][]{{"standard", "Standard"}, {"compact", "Compact"}},
            libraryStore.getCompactPosters() ? "compact" : "standard",
            val -> {
                libraryStore.setCompactPosters("compact".equals(val));
                renderActiveTab();
            }
        ));
        bodyContainer.addView(appCard);

        // 2. Home & Layout
        bodyContainer.addView(sectionHeader("Home & Layout"));
        LinearLayout layoutCard = settingsCard();
        layoutCard.addView(label("Shelf rows per catalog", 13, true, textPrimary));
        layoutCard.addView(spacer(4));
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
        layoutCard.addView(toggleRow("Auto-rotate hero", "Cycle featured titles automatically on Home",
            libraryStore.getAutoRotateHero(), v -> { libraryStore.setAutoRotateHero(v); renderActiveTab(); }));
        bodyContainer.addView(layoutCard);

        // 3. Playback (speed & subtitles stay inside the player overlay)
        bodyContainer.addView(sectionHeader("Playback"));
        LinearLayout playCard = settingsCard();
        playCard.addView(label("Stream sorting", 13, true, textPrimary));
        playCard.addView(spacer(4));
        playCard.addView(segmentedRow(
            new String[][]{{"quality", "Quality"}, {"size", "Smallest"}, {"addon", "Addon"}},
            libraryStore.getStreamSort(),
            val -> {
                libraryStore.setStreamSort(val);
                renderActiveTab();
            }
        ));
        playCard.addView(spacer(8));
        playCard.addView(label("Double-tap seek step", 13, true, textPrimary));
        playCard.addView(spacer(4));
        playCard.addView(segmentedRow(
            new String[][]{{"5", "5s"}, {"10", "10s"}, {"15", "15s"}, {"30", "30s"}},
            String.valueOf(libraryStore.getDoubleTapSeekSec()),
            val -> {
                libraryStore.setDoubleTapSeekSec(Integer.parseInt(val));
                renderActiveTab();
            }
        ));
        playCard.addView(spacer(6));
        playCard.addView(toggleRow("Auto-play next episode", "Show countdown banner before episode ends",
            libraryStore.getAutoplayNext(), v -> { libraryStore.setAutoplayNext(v); renderActiveTab(); }));
        playCard.addView(toggleRow("Remember watch progress", "Sync Continue Watching resume times",
            libraryStore.getRememberProgress(), v -> { libraryStore.setRememberProgress(v); renderActiveTab(); }));
        playCard.addView(toggleRow("Auto-open external player on error", "Launch VLC / MX / mpv automatically if playback fails",
            libraryStore.getAutoExternalOnError(), v -> { libraryStore.setAutoExternalOnError(v); renderActiveTab(); }));
        TextView note = label(
            "Subtitles (CC, size & sync delay), playback speed, screen lock, and swipe gestures live inside the video player overlay.",
            11, false, textSecondary
        );
        note.setPadding(0, dp(6), 0, 0);
        playCard.addView(note);
        bodyContainer.addView(playCard);

        // 4. Addons & Sources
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
        btnLp.setMargins(0, dp(8), 0, dp(8));
        addonCard.addView(addBtn, btnLp);

        addonCard.addView(label(
            "Manifest links are encrypted with Android Keystore AES-256-GCM inside private app storage.",
            11, false, textSecondary
        ));

        addBtn.setOnClickListener(v -> {
            String raw = input.getText().toString().trim();
            if (raw.isEmpty()) return;
            Toast.makeText(this, "Checking manifest...", Toast.LENGTH_SHORT).show();
            executor.execute(() -> {
                StremioClient.Result<JSONObject> res = client.fetchManifest(raw);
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

        for (int i = 0; i < addons.size(); i++) {
            LoadedAddon addon = addons.get(i);
            final int idx = i;
            boolean enabled = addonStore.isEnabled(addon.manifestUrl);
            addonCard.addView(spacer(8));
            addonCard.addView(divider());
            addonCard.addView(spacer(8));

            LinearLayout titleRow = new LinearLayout(this);
            titleRow.setOrientation(LinearLayout.HORIZONTAL);
            titleRow.setGravity(Gravity.CENTER_VERTICAL);
            TextView aName = label(addon.name + (enabled ? "" : " (paused)"), 13, true, enabled ? textPrimary : textSecondary);
            titleRow.addView(aName, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

            Button toggleEn = new Button(this);
            toggleEn.setText(enabled ? "ON" : "OFF");
            toggleEn.setAllCaps(false);
            toggleEn.setTextSize(10f);
            toggleEn.setTextColor(enabled ? Color.WHITE : textSecondary);
            toggleEn.setPadding(dp(10), 0, dp(10), 0);
            toggleEn.setBackground(roundedBg(enabled ? accentColor : bgColor, 10, enabled ? 0 : dividerColor, enabled ? 0 : 1));
            toggleEn.setOnClickListener(v -> {
                addonStore.setEnabled(addon.manifestUrl, !enabled);
                heroItems.clear();
                heroIndex = 0;
                renderActiveTab();
            });
            titleRow.addView(toggleEn, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(26)));
            addonCard.addView(titleRow);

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
                executor.execute(() -> {
                    StremioClient.Result<JSONObject> tRes = client.testManifestConnection(addon.manifestUrl);
                    long elapsed = Math.max(1L, System.currentTimeMillis() - startMs);
                    String msg = (tRes.error == null && tRes.data != null)
                        ? "OK · " + elapsed + " ms"
                        : "Failed · " + (tRes.error != null ? tRes.error : "Unreachable");
                    main.post(() -> {
                        addonTestStatus.put(addon.manifestUrl, msg);
                        if ("settings".equals(activeTab)) renderActiveTab();
                    });
                });
            });
            rowBtns.addView(testBtn, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)));

            Button copyBtn = flatButton("Copy", textSecondary);
            copyBtn.setTextSize(11f);
            copyBtn.setOnClickListener(v -> {
                try {
                    ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                    if (cm != null) {
                        cm.setPrimaryClip(ClipData.newPlainText("Addon manifest URL", addon.manifestUrl));
                        Toast.makeText(this, "Copied manifest URL", Toast.LENGTH_SHORT).show();
                    }
                } catch (Throwable ignored) {}
            });
            rowBtns.addView(copyBtn, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)));

            Button remove = flatButton("Remove", accentColor);
            remove.setTextSize(11f);
            remove.setOnClickListener(v -> {
                addonStore.removeManifestUrl(addon.manifestUrl);
                addonTestStatus.remove(addon.manifestUrl);
                addons.removeIf(a -> a.manifestUrl.equals(addon.manifestUrl));
                heroItems.clear();
                heroIndex = 0;
                renderActiveTab();
                reloadAddonsAndRender();
            });
            rowBtns.addView(remove, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)));

            btnScroll.addView(rowBtns);
            addonCard.addView(btnScroll);
        }
        bodyContainer.addView(addonCard);

        // 5. Data & Storage (SAF JSON Export / Import + cache cleanup with confirm dialogs)
        bodyContainer.addView(sectionHeader("Data & Storage"));
        LinearLayout dataCard = settingsCard();

        LinearLayout backupRow = new LinearLayout(this);
        backupRow.setOrientation(LinearLayout.HORIZONTAL);
        Button exportBtn = outlineButton("Export backup");
        exportBtn.setOnClickListener(v -> {
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("application/json");
            intent.putExtra(Intent.EXTRA_TITLE, "tubestream-backup.json");
            try { startActivityForResult(intent, REQ_EXPORT_BACKUP); }
            catch (Throwable t) { Toast.makeText(this, "No file picker available.", Toast.LENGTH_SHORT).show(); }
        });
        backupRow.addView(exportBtn, new LinearLayout.LayoutParams(0, dp(38), 1f));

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
        backupRow.addView(importBtn, new LinearLayout.LayoutParams(0, dp(38), 1f));
        dataCard.addView(backupRow);

        dataCard.addView(label(
            "Backups include addons, saved library, collections, progress & settings. Uses Android's built-in file picker (zero storage permissions).",
            11, false, textSecondary
        ));
        dataCard.addView(spacer(8));

        dataCard.addView(actionRow("Clear image & catalog cache", "Frees cached posters and catalog JSON", () -> {
            PosterLoader.clearCache(this);
            StremioClient.clearCache(this);
            Toast.makeText(this, "Cache cleared.", Toast.LENGTH_SHORT).show();
        }));
        dataCard.addView(actionRow("Clear continue watching", "Removes resume timestamps", () ->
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
        dataCard.addView(actionRow("Clear watched history", "Watched items: " + libraryStore.getWatchedCount(), () ->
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
        dataCard.addView(actionRow("Reset settings to defaults", "Keeps addons & saved library intact", () ->
            new AlertDialog.Builder(this)
                .setTitle("Reset settings?")
                .setMessage("Layout, playback, and gesture preferences will return to defaults. Your addons and library are kept.")
                .setPositiveButton("Reset", (d, w) -> {
                    libraryStore.resetSettings();
                    Toast.makeText(this, "Settings reset.", Toast.LENGTH_SHORT).show();
                    renderActiveTab();
                })
                .setNegativeButton("Cancel", null)
                .show()
        ));
        bodyContainer.addView(dataCard);
    }

    // ==================== DETAILS, COLLECTIONS & STREAM PICKER ====================
    private void openDetailsDialog(String metaId, String type, String fallbackName, String fallbackPoster) {
        Toast.makeText(this, "Loading details...", Toast.LENGTH_SHORT).show();
        executor.execute(() -> {
            JSONObject meta = null;
            for (LoadedAddon addon : addons) {
                if (!addonStore.isEnabled(addon.manifestUrl)) continue;
                if (!StremioClient.supportsResource(addon.manifest, "meta", type, metaId)) continue;
                StremioClient.Result<JSONObject> res = client.fetchMeta(addon.manifestUrl, type, metaId);
                if (res.data != null && res.data.optJSONObject("meta") != null) {
                    meta = res.data.optJSONObject("meta");
                    break;
                }
            }
            final JSONObject finalMeta = meta;
            main.post(() -> showDetailsUi(metaId, type, fallbackName, fallbackPoster, finalMeta));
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

        Button saveBtn = outlineButton(libraryStore.isSaved(metaId) ? "✓ Saved" : "+ Save");
        saveBtn.setOnClickListener(v -> {
            LibraryStore.SavedItem si = makeSavedItem(metaId, type, title, poster, year, rating);
            libraryStore.toggleSaved(si);
            saveBtn.setText(libraryStore.isSaved(metaId) ? "✓ Saved" : "+ Save");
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
        executor.execute(() -> {
            List<StremioClient.StreamCandidate> allStreams = new ArrayList<>();
            List<String> errors = new ArrayList<>();
            int skippedTorrents = 0;

            for (LoadedAddon addon : addons) {
                if (!addonStore.isEnabled(addon.manifestUrl)) continue;
                if (!StremioClient.supportsResource(addon.manifest, "stream", type, videoId)) continue;
                StremioClient.Result<StremioClient.StreamBatch> res =
                    client.fetchHttpStreams(addon.manifestUrl, addon.name, type, videoId);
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
                if (allStreams.isEmpty()) {
                    String msg = "No direct HTTP streams returned.";
                    if (skippedFinal > 0) msg += " (" + skippedFinal + " torrent/P2P links skipped.)";
                    if (!errors.isEmpty()) msg += "\\n" + TextUtils.join("\\n", errors);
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
                        cb.setPadding(dp(10), 0, dp(10), 0);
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
                            startActivity(intent);
                        });
                        card.setLongClickable(true);
                        card.setOnLongClickListener(v -> {
                            showStreamActionDialog(title, episodeLabel, sc);
                            return true;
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

    private void showStreamActionDialog(String title, String episodeLabel, StremioClient.StreamCandidate sc) {
        if (sc == null || sc.url == null || sc.url.trim().isEmpty()) return;
        String[] options = {"Download to Downloads", "Copy stream link"};
        String header = (sc.quality != null && !sc.quality.isEmpty() ? sc.quality + " · " : "") + sc.addonName;
        new AlertDialog.Builder(this)
            .setTitle(header)
            .setItems(options, (d, which) -> {
                if (which == 0) {
                    enqueueStreamDownload(title, episodeLabel, sc);
                } else {
                    try {
                        ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                        if (cm != null) {
                            cm.setPrimaryClip(ClipData.newPlainText("Stream URL", sc.url));
                            Toast.makeText(this, "Copied stream link", Toast.LENGTH_SHORT).show();
                        }
                    } catch (Throwable ignored) {}
                }
            })
            .setNegativeButton("Cancel", null)
            .show();
    }

    private void enqueueStreamDownload(String title, String episodeLabel, StremioClient.StreamCandidate sc) {
        String url = sc.url != null ? sc.url.trim() : "";
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            Toast.makeText(this, "Only direct HTTP/HTTPS streams can be downloaded.", Toast.LENGTH_SHORT).show();
            return;
        }
        if (isAdaptivePlaylistUrl(url)) {
            new AlertDialog.Builder(this)
                .setTitle("HLS / DASH stream")
                .setMessage("This source is a streaming playlist (.m3u8 / .mpd) rather than a single video file. Android's built-in downloader cannot merge playlists without heavy tools like FFmpeg. Pick a direct MP4/MKV source instead, or copy the link.")
                .setPositiveButton("Copy link", (d, w) -> {
                    try {
                        ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                        if (cm != null) {
                            cm.setPrimaryClip(ClipData.newPlainText("Stream URL", url));
                            Toast.makeText(this, "Copied stream link", Toast.LENGTH_SHORT).show();
                        }
                    } catch (Throwable ignored) {}
                })
                .setNegativeButton("Close", null)
                .show();
            return;
        }
        DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null) {
            Toast.makeText(this, "Download manager unavailable on this device.", Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            String fileName = buildDownloadFileName(title, episodeLabel, sc.quality, url);
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            req.setTitle(fileName);
            req.setDescription(sc.addonName != null && !sc.addonName.isEmpty() ? sc.addonName : "TubeStream download");
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setAllowedOverMetered(true);
            req.setAllowedOverRoaming(false);

            if (sc.proxyHeadersJson != null && !sc.proxyHeadersJson.isEmpty()) {
                try {
                    JSONObject headers = new JSONObject(sc.proxyHeadersJson);
                    Iterator<String> keys = headers.keys();
                    while (keys.hasNext()) {
                        String k = keys.next();
                        if (k == null) continue;
                        String lk = k.trim().toLowerCase();
                        if (lk.isEmpty() || "host".equals(lk) || "content-length".equals(lk) || "connection".equals(lk)) {
                            continue;
                        }
                        String v = headers.optString(k, "");
                        if (!v.isEmpty()) req.addRequestHeader(k.trim(), v);
                    }
                } catch (Throwable ignored) {}
            }

            boolean usedAppFolder = false;
            try {
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
            } catch (SecurityException se) {
                usedAppFolder = true;
                req.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, fileName);
            }
            dm.enqueue(req);
            Toast.makeText(
                this,
                usedAppFolder
                    ? ("Downloading to app Downloads: " + fileName)
                    : ("Downloading to Downloads: " + fileName),
                Toast.LENGTH_LONG
            ).show();
        } catch (Throwable t) {
            Toast.makeText(this, "Could not start download. Try copying the link instead.", Toast.LENGTH_LONG).show();
        }
    }

    private static boolean isAdaptivePlaylistUrl(String url) {
        String lower = url.toLowerCase();
        int q = lower.indexOf('?');
        if (q >= 0) lower = lower.substring(0, q);
        int h = lower.indexOf('#');
        if (h >= 0) lower = lower.substring(0, h);
        return lower.endsWith(".m3u8") || lower.endsWith(".mpd") || lower.contains("/playlist.m3u8");
    }

    private static String buildDownloadFileName(String title, String episodeLabel, String quality, String url) {
        StringBuilder name = new StringBuilder();
        name.append(title != null && !title.trim().isEmpty() ? title.trim() : "video");
        if (episodeLabel != null && !episodeLabel.trim().isEmpty()) {
            String compact = episodeLabel.trim();
            int sep = compact.indexOf(" · ");
            if (sep > 0) compact = compact.substring(0, sep);
            name.append(" - ").append(compact);
        }
        if (quality != null && !quality.trim().isEmpty() && !"Auto".equalsIgnoreCase(quality.trim())) {
            name.append(" - ").append(quality.trim());
        }
        String sanitized = name.toString()
            .replaceAll("[\\\\\\\\/:*?\\\\\\"<>|\\\\r\\\\n\\\\t]+", " ")
            .replaceAll("\\\\s+", " ")
            .trim();
        if (sanitized.length() > 80) sanitized = sanitized.substring(0, 80).trim();
        if (sanitized.isEmpty()) sanitized = "video";

        String ext = ".mp4";
        try {
            String path = Uri.parse(url).getPath();
            if (path != null) {
                String lp = path.toLowerCase();
                for (String candidate : new String[]{".mkv", ".mp4", ".webm", ".avi", ".mov", ".ts"}) {
                    if (lp.endsWith(candidate)) {
                        ext = candidate;
                        break;
                    }
                }
            }
        } catch (Throwable ignored) {}
        return sanitized + ext;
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

    private List<CatalogRef> collectSearchCatalogs() {
        List<CatalogRef> preferred = new ArrayList<>();
        List<CatalogRef> other = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (LoadedAddon addon : addons) {
            if (!addonStore.isEnabled(addon.manifestUrl)) continue;
            JSONArray cats = addon.manifest.optJSONArray("catalogs");
            if (cats == null) continue;
            for (int i = 0; i < cats.length(); i++) {
                JSONObject c = cats.optJSONObject(i);
                if (c == null || !catalogSupportsSearch(c)) continue;
                String t = c.optString("type", "").trim();
                String id = c.optString("id", "").trim();
                String name = c.optString("name", t);
                if (t.isEmpty() || id.isEmpty()) continue;
                String key = addon.manifestUrl + "|" + t + "|" + id;
                if (!seen.add(key)) continue;
                CatalogRef ref = new CatalogRef(addon, t, id, name + " · " + addon.name);
                if ("movie".equals(t) || "series".equals(t)) {
                    preferred.add(ref);
                } else {
                    other.add(ref);
                }
            }
        }
        List<CatalogRef> out = new ArrayList<>(preferred);
        out.addAll(other);
        return out.size() > 8 ? out.subList(0, 8) : out;
    }

    private boolean catalogSupportsSearch(JSONObject catalog) {
        JSONArray extra = catalog.optJSONArray("extra");
        if (extra != null) {
            for (int i = 0; i < extra.length(); i++) {
                JSONObject e = extra.optJSONObject(i);
                if (e != null && "search".equals(e.optString("name", ""))) {
                    return true;
                }
            }
        }
        JSONArray extraSupported = catalog.optJSONArray("extraSupported");
        if (extraSupported != null) {
            for (int i = 0; i < extraSupported.length(); i++) {
                if ("search".equals(extraSupported.optString(i, ""))) {
                    return true;
                }
            }
        }
        return false;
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
        bar.setBackground(roundedBg(surfaceColor, 10, dividerColor, 1));
        bar.setPadding(dp(3), dp(3), dp(3), dp(3));
        for (String[] opt : options) {
            boolean active = opt[0].equals(current);
            Button b = new Button(this);
            b.setText(opt[1]);
            b.setAllCaps(false);
            b.setTextSize(12f);
            b.setTextColor(active ? Color.WHITE : textPrimary);
            b.setBackground(active ? roundedBg(accentColor, 8, 0, 0) : null);
            b.setOnClickListener(v -> onSelect.onSelect(opt[0]));
            bar.addView(b, new LinearLayout.LayoutParams(0, dp(32), 1f));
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

    private View toggleRow(String title, String sub, boolean checked, BoolCallback onToggle) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(0, dp(8), 0, dp(8));
        HostUiBridge.applyHostRipple(row);

        LinearLayout texts = new LinearLayout(this);
        texts.setOrientation(LinearLayout.VERTICAL);
        texts.addView(label(title, 13, false, textPrimary));
        texts.addView(label(sub, 11, false, textSecondary));
        row.addView(texts, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView pill = label(checked ? "ON" : "OFF", 10, true, checked ? Color.WHITE : textSecondary);
        pill.setGravity(Gravity.CENTER);
        pill.setPadding(dp(10), dp(5), dp(10), dp(5));
        pill.setBackground(roundedBg(checked ? accentColor : bgColor, 10, checked ? 0 : dividerColor, checked ? 0 : 1));
        row.addView(pill);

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
        b.setTextColor(Color.WHITE);
        b.setPadding(dp(14), 0, dp(14), 0);
        b.setBackground(roundedBg(accentColor, 10, 0, 0));
        return b;
    }

    private Button outlineButton(String text) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextSize(12f);
        b.setTextColor(textPrimary);
        b.setPadding(dp(12), 0, dp(12), 0);
        b.setBackground(roundedBg(surfaceColor, 10, dividerColor, 1));
        return b;
    }

    private Button flatButton(String text, int color) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextColor(color);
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

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
`;

  const hostReusePlayerSource = `package ${pkg}.extension.stremio;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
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
import android.widget.MediaController;
import android.widget.TextView;
import android.widget.Toast;
import android.widget.VideoView;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * ULTRA-LIGHTWEIGHT Host-Reuse / VideoView Fallback Player (0 KB Media3 AARs bundled).
 * Always provides an "Open in external player" (VLC / MX Player / mpv) handoff inside Settings
 * and on playback errors so MKV/AC3/DTS streams never trap the user.
 */
public final class YouTubeStyledPlayerActivity extends Activity implements HostUiBridge.HostActionHandler {
    private static final float[] SPEEDS = {0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 2.0f};
    private static final String[] SUB_SIZES = {"Small", "Normal", "Large"};

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private StremioClient client;

    private VideoView fallbackVideoView;
    private MediaPlayer activeMediaPlayer;
    private MediaController mediaController;
    private AudioManager audioManager;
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

    private float gestureStartY = 0f;
    private float gestureStartBrightness = 0.5f;
    private int gestureStartVolume = 0;
    private boolean gestureVerticalActive = false;
    private boolean gestureRightSide = false;

    private View ccButtonView;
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
            if (fallbackVideoView != null && fallbackVideoView.isPlaying()) {
                int dur = fallbackVideoView.getDuration();
                int pos = fallbackVideoView.getCurrentPosition();
                int remaining = dur - pos;
                if (dur > 30_000 && remaining > 0 && remaining <= 20_000) {
                    if (nextBanner != null && nextBanner.getVisibility() != View.VISIBLE) {
                        nextCountdownSec = 8;
                        nextBanner.setVisibility(View.VISIBLE);
                    }
                    if (nextBannerText != null) {
                        nextBannerText.setText("Up next in " + nextCountdownSec + "s");
                    }
                    if (nextCountdownSec <= 0) {
                        hideNextBanner();
                        onNextEpisodeClick(YouTubeStyledPlayerActivity.this);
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

        long resumeMs = (libraryStore.getRememberProgress() && videoId != null) ? libraryStore.getPositionMs(videoId) : 0L;

        HostUiBridge.setActiveSession(
            HostUiBridge.STREAM_ID_PREFIX + (videoId != null ? videoId : "stream"),
            streamUrl,
            this
        );

        if (HostUiBridge.tryLaunchHostPlayer(this, streamUrl, title, resumeMs)) {
            finish();
            return;
        }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        fallbackVideoView = new VideoView(this);
        mediaController = new MediaController(this);
        mediaController.setAnchorView(fallbackVideoView);
        fallbackVideoView.setMediaController(mediaController);
        root.addView(fallbackVideoView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER
        ));

        topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        int pad = dp(10);
        topBar.setPadding(pad, pad, pad, pad);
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
            onNextEpisodeClick(this);
        });
        nextBanner.addView(playNow, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(30)));

        FrameLayout.LayoutParams nlp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.END
        );
        nlp.setMargins(0, 0, dp(16), dp(22));
        root.addView(nextBanner, nlp);

        setContentView(root);

        fallbackVideoView.setVideoURI(Uri.parse(streamUrl));
        fallbackVideoView.setOnPreparedListener(mp -> {
            activeMediaPlayer = mp;
            if (resumeMs > 5000L) fallbackVideoView.seekTo((int) resumeMs);
            fallbackVideoView.start();
        });
        fallbackVideoView.setOnCompletionListener(mp -> {
            hideNextBanner();
            if (videoId != null) {
                libraryStore.setWatched(videoId, true);
                if (libraryStore.getRememberProgress()) {
                    libraryStore.saveProgress(buildProgressItem(0L, mp.getDuration()));
                }
            }
            if (libraryStore.getAutoplayNext() && nextVideoId != null && !nextVideoId.isEmpty() && !nextBannerDismissed) {
                onNextEpisodeClick(this);
            }
        });
        fallbackVideoView.setOnErrorListener((mp, what, extra) -> {
            if (libraryStore.getAutoExternalOnError()) {
                Toast.makeText(this, "Stream failed — opening in external player...", Toast.LENGTH_SHORT).show();
                openInExternalPlayer();
                return true;
            }
            new AlertDialog.Builder(this)
                .setTitle("Codec or stream error")
                .setMessage("Android's built-in VideoView couldn't play this stream (MKV/AC3/custom headers). Open it in VLC, MX Player, or mpv?")
                .setPositiveButton("Open in external player", (d, w) -> openInExternalPlayer())
                .setNegativeButton("Close", (d, w) -> finish())
                .show();
            return true;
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
                if (screenLocked || fallbackVideoView == null) return true;
                boolean forward = e.getX() > (fallbackVideoView.getWidth() / 2f);
                int stepMs = libraryStore.getDoubleTapSeekSec() * 1000;
                int target = fallbackVideoView.getCurrentPosition() + (forward ? stepMs : -stepMs);
                fallbackVideoView.seekTo(Math.max(0, target));
                showHud((forward ? "+" : "-") + libraryStore.getDoubleTapSeekSec() + "s");
                return true;
            }
        });

        fallbackVideoView.setOnTouchListener((v, ev) -> {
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
        if (mediaController != null) {
            mediaController.setVisibility(locked ? View.GONE : View.VISIBLE);
        }
        if (unlockBtn != null) {
            unlockBtn.setVisibility(locked ? View.VISIBLE : View.GONE);
            main.removeCallbacks(hideUnlockRunnable);
            if (locked) main.postDelayed(hideUnlockRunnable, 2200L);
        }
        Toast.makeText(this, locked ? "Controls locked" : "Controls unlocked", Toast.LENGTH_SHORT).show();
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

        ccButtonView = HostUiBridge.createOverlayButton(
            this, HostUiBridge.ICON_CAPTION, "CC", "Captions / Subtitles", captionsActive,
            v -> onCaptionButtonClick(this)
        );
        topBar.addView(ccButtonView);

        topBar.addView(HostUiBridge.createOverlayButton(
            this, HostUiBridge.ICON_SETTINGS, "⚙", "Settings (Audio, Speed & External Player)", false,
            v -> onSettingsButtonClick(this)
        ));

        if (nextVideoId != null && !nextVideoId.isEmpty()) {
            topBar.addView(HostUiBridge.createOverlayButton(
                this, HostUiBridge.ICON_NEXT, "Next", "Next episode", false,
                v -> onNextEpisodeClick(this)
            ));
        }

        topBar.addView(HostUiBridge.createOverlayButton(
            this,
            fullscreenLocked ? HostUiBridge.ICON_FULLSCREEN_EXIT : HostUiBridge.ICON_FULLSCREEN_ENTER,
            "FS", "Toggle orientation", false,
            v -> {
                fullscreenLocked = !fullscreenLocked;
                setRequestedOrientation(fullscreenLocked
                    ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                rebuildOverlayBar();
            }
        ));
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

    @Override
    public void onCaptionButtonClick(Context context) {
        Toast.makeText(context, "Loading addon subtitles...", Toast.LENGTH_SHORT).show();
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
                for (StremioClient.SubtitleCandidate sc : found) labels.add(sc.lang + " · " + sc.addonName);
                new AlertDialog.Builder(context)
                    .setTitle("Captions (Stremio Addons)")
                    .setItems(labels.toArray(new CharSequence[0]), (d, idx) -> {
                        if (idx == 0) {
                            captionsActive = false;
                            Toast.makeText(context, "Captions off", Toast.LENGTH_SHORT).show();
                        } else if (idx == 1) {
                            subtitleSizeIdx = (subtitleSizeIdx + 1) % SUB_SIZES.length;
                            Toast.makeText(context, "Subtitle size: " + SUB_SIZES[subtitleSizeIdx], Toast.LENGTH_SHORT).show();
                        } else {
                            captionsActive = true;
                            StremioClient.SubtitleCandidate sub = found.get(idx - 2);
                            try {
                                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && activeMediaPlayer != null) {
                                    if (sub.url.toLowerCase().contains(".vtt")) {
                                        activeMediaPlayer.addTimedTextSource(sub.url, MediaPlayer.MEDIA_MIMETYPE_TEXT_SUBRIP);
                                    }
                                }
                            } catch (Throwable ignored) {}
                            Toast.makeText(context, "Caption selected: " + sub.lang, Toast.LENGTH_SHORT).show();
                        }
                        rebuildOverlayBar();
                    })
                    .show();
            });
        });
    }

    @Override
    public void onSettingsButtonClick(Context context) {
        CharSequence[] options = {"Playback speed", "Audio tracks", "Open in external player"};
        new AlertDialog.Builder(context)
            .setTitle("Player settings")
            .setItems(options, (d, which) -> {
                if (which == 0) openSpeedDialog(context);
                else if (which == 1) openAudioDialog(context);
                else openInExternalPlayer();
            })
            .show();
    }

    private void openSpeedDialog(Context context) {
        CharSequence[] labels = new CharSequence[SPEEDS.length];
        for (int i = 0; i < SPEEDS.length; i++) labels[i] = SPEEDS[i] + "×";
        new AlertDialog.Builder(context)
            .setTitle("Playback speed")
            .setItems(labels, (d, idx) -> {
                try {
                    if (activeMediaPlayer != null) {
                        activeMediaPlayer.setPlaybackParams(
                            activeMediaPlayer.getPlaybackParams().setSpeed(SPEEDS[idx])
                        );
                    }
                } catch (Throwable ignored) {
                    Toast.makeText(context, "Speed control not supported on this stream.", Toast.LENGTH_SHORT).show();
                }
            })
            .show();
    }

    private void openAudioDialog(Context context) {
        if (activeMediaPlayer == null) return;
        try {
            MediaPlayer.TrackInfo[] tracks = activeMediaPlayer.getTrackInfo();
            List<Integer> audioIndices = new ArrayList<>();
            List<CharSequence> labels = new ArrayList<>();
            for (int i = 0; i < tracks.length; i++) {
                if (tracks[i].getTrackType() == MediaPlayer.TrackInfo.MEDIA_TRACK_TYPE_AUDIO) {
                    audioIndices.add(i);
                    String lang = tracks[i].getLanguage();
                    labels.add((lang != null && !lang.isEmpty() ? lang.toUpperCase() : "Track " + audioIndices.size()));
                }
            }
            if (labels.isEmpty()) {
                Toast.makeText(context, "Single audio track active.", Toast.LENGTH_SHORT).show();
                return;
            }
            new AlertDialog.Builder(context)
                .setTitle("Audio tracks")
                .setItems(labels.toArray(new CharSequence[0]), (d, idx) -> activeMediaPlayer.selectTrack(audioIndices.get(idx)))
                .show();
        } catch (Throwable t) {
            Toast.makeText(context, "Try opening in VLC/MX for multi-audio.", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    public void onNextEpisodeClick(Context context) {
        if (nextVideoId == null || nextVideoId.isEmpty()) return;
        Toast.makeText(context, "Loading next episode streams...", Toast.LENGTH_SHORT).show();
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
                    Toast.makeText(context, "No HTTP streams found for next episode.", Toast.LENGTH_SHORT).show();
                    return;
                }
                saveCurrentPosition();
                videoId = targetId;
                nextVideoId = null;
                nextBannerDismissed = false;
                streamUrl = candidates.get(0).url;
                proxyHeadersJson = candidates.get(0).proxyHeadersJson;
                if (fallbackVideoView != null) {
                    fallbackVideoView.setVideoURI(Uri.parse(streamUrl));
                    fallbackVideoView.start();
                }
                rebuildOverlayBar();
            });
        });
    }

    private void saveCurrentPosition() {
        if (!libraryStore.getRememberProgress() || fallbackVideoView == null || videoId == null) return;
        try {
            long pos = fallbackVideoView.getCurrentPosition();
            long dur = fallbackVideoView.getDuration();
            if (dur > 0) libraryStore.saveProgress(buildProgressItem(pos, dur));
        } catch (Throwable ignored) {}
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
        if (fallbackVideoView != null && fallbackVideoView.isPlaying()) fallbackVideoView.pause();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        main.removeCallbacks(progressSaver);
        main.removeCallbacks(nextCountdownTick);
        main.removeCallbacks(hideHudRunnable);
        main.removeCallbacks(hideUnlockRunnable);
        executor.shutdownNow();
        HostUiBridge.clearActiveSession();
        if (fallbackVideoView != null) {
            fallbackVideoView.stopPlayback();
            fallbackVideoView = null;
        }
        activeMediaPlayer = null;
    }
}
`;

  const standaloneMedia3PlayerSource = `package ${pkg}.extension.stremio;

import android.app.Activity;
import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.drawable.ClipDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.DisplayCutout;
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
import android.widget.ProgressBar;
import android.widget.ScrollView;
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
 * SurfaceView + TextView subtitle overlay + Nuvio-styled cinema controls and right-side glass drawer
 * (ZERO media3-ui, XML layout, or R.id lookups, preventing Resources$NotFoundException inside patched YouTube 21.35.448 APKs).
 *
 * Supports HLS, MKV, multi-audio, .srt/.vtt subtitles, quality/source/episode switching,
 * screen lock, brightness/volume/seek swipes, long-press 2x, pinch to fill, double-tap seek, next-episode countdown,
 * Stremio proxyHeaders forwarding (never logged), and external player (VLC / MX / mpv) fallback.
 */
public final class YouTubeStyledPlayerActivity extends Activity {
    private static final float[] SPEEDS = {0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 2.0f};
    private static final String[] SUB_SIZES = {"Small", "Normal", "Large", "Extra large"};
    private static final float[] SUB_SIZE_SP = {14f, 18f, 24f, 30f};
    private static final String[] ASPECT_NAMES = {"Fit", "Fill", "Stretch"};
    private static final String ADDON_SUB_ID = "addon-sub";
    private static final float WATCHED_FRACTION = 0.92f;
    private static final int DRAG_NONE = 0;
    private static final int DRAG_VERTICAL = 1;
    private static final int DRAG_SEEK = 2;
    private static final int DRAG_BLOCKED = 3;

    // Nuvio OLED cinema palette
    private static final int NUVIO_DRAWER_BG = Color.argb(242, 13, 15, 20);
    private static final int NUVIO_DRAWER_BORDER = Color.argb(30, 255, 255, 255);
    private static final int NUVIO_GLASS_BG = Color.argb(145, 16, 18, 24);
    private static final int NUVIO_GLASS_BORDER = Color.argb(40, 255, 255, 255);
    private static final int NUVIO_GLASS_BORDER_STRONG = Color.argb(54, 255, 255, 255);
    private static final int NUVIO_SELECTED_ROW = Color.argb(28, 255, 255, 255);
    private static final int NUVIO_MUTED = Color.rgb(196, 200, 212);
    private static final int NUVIO_INK = Color.rgb(11, 13, 18);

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
    private boolean screenLocked = false;
    private boolean showRemainingTime = true;
    private boolean nextBannerDismissed = false;
    private boolean pinching = false;
    private int nextCountdownSec = 8;
    private int subtitleSizeIdx = 1;
    private int aspectMode = 0;

    // UI render caches to avoid redundant allocations / layout passes during playback ticks
    private Boolean lastPlayingUi = null;
    private long lastPosSec = -1L;
    private long lastDurSec = -2L;
    private boolean lastShowRemainingUi = true;
    private int lastSeekProgress = -1;
    private int lastBufferedProgress = -1;
    private int lastSubBottomMarginDp = -1;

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
    private TextView timeEnd;
    private FrameLayout centerControls;
    private FrameLayout centerPlaySlot;
    private ProgressBar bufferingSpinner;
    private View dockSubDot;
    private Button unlockBtn;
    private TextView gestureHud;
    private LinearLayout nextBanner;
    private TextView nextBannerText;

    // Nuvio right-side glass drawer & error overlay
    private FrameLayout drawerScrim;
    private LinearLayout drawerPanel;
    private TextView drawerTitle;
    private TextView drawerBackBtn;
    private LinearLayout drawerList;
    private FrameLayout errorOverlay;
    private TextView errorDetailText;

    private final Runnable hideControlsRunnable = () -> {
        if (!userScrubbing && !isDrawerOpen() && player != null && player.isPlaying()) {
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
                nextBannerText.setText("Next episode in " + nextCountdownSec + "s");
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
        applyImmersiveMode();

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

        // Zero-dependency crisp subtitle overlay
        subtitleText = new TextView(this);
        subtitleText.setTextColor(Color.WHITE);
        subtitleText.setGravity(Gravity.CENTER_HORIZONTAL);
        subtitleText.setShadowLayer(6f, 0f, 2f, Color.BLACK);
        subtitleText.setPadding(dp(14), dp(5), dp(14), dp(5));
        subtitleText.setVisibility(View.GONE);
        FrameLayout.LayoutParams flp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL
        );
        flp.setMargins(dp(28), 0, dp(28), dp(104));
        root.addView(subtitleText, flp);
        applySubtitleStyle();

        // Nuvio top bar (soft dark scrim, clean title stack, minimal glass icon controls)
        topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(dp(18), dp(14), dp(18), dp(22));
        topBar.setBackground(new GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            new int[]{Color.argb(204, 0, 0, 0), Color.argb(88, 0, 0, 0), Color.TRANSPARENT}
        ));
        rebuildOverlayBar();
        root.addView(topBar, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP
        ));

        // Nuvio bottom cinema dock (white seekbar, elapsed/remaining time, quick action row)
        bottomBar = buildBottomBar();
        root.addView(bottomBar, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM
        ));

        // Respect camera cutout safe insets while video & scrims extend full-bleed edge-to-edge
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 28) {
                DisplayCutout cutout = insets.getDisplayCutout();
                int safeLeft = cutout != null ? cutout.getSafeInsetLeft() : 0;
                int safeRight = cutout != null ? cutout.getSafeInsetRight() : 0;
                int topPad = Math.max(dp(14), cutout != null ? cutout.getSafeInsetTop() : 0);
                int baseH = dp(18);
                if (topBar != null) {
                    topBar.setPadding(baseH + safeLeft, topPad, baseH + safeRight, dp(22));
                }
                if (bottomBar != null) {
                    bottomBar.setPadding(baseH + safeLeft, dp(22), baseH + safeRight, dp(8));
                }
            }
            return insets;
        });

        // Nuvio borderless center transport cluster (glass -10 / white Play / glass +10)
        centerControls = buildCenterControls();
        root.addView(centerControls, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER
        ));

        // Subtle buffering spinner shown during STATE_BUFFERING
        bufferingSpinner = new ProgressBar(this);
        bufferingSpinner.setIndeterminateTintList(ColorStateList.valueOf(Color.WHITE));
        bufferingSpinner.setVisibility(View.GONE);
        root.addView(bufferingSpinner, new FrameLayout.LayoutParams(dp(44), dp(44), Gravity.CENTER));

        // Transient HUD for brightness / volume / seek swipes & double-tap seeks
        gestureHud = new TextView(this);
        gestureHud.setTextColor(Color.WHITE);
        gestureHud.setTextSize(13f);
        gestureHud.setTypeface(Typeface.DEFAULT_BOLD);
        gestureHud.setPadding(dp(16), dp(9), dp(16), dp(9));
        gestureHud.setBackground(roundedStrokeBg(Color.argb(210, 14, 16, 22), NUVIO_GLASS_BORDER, 14));
        gestureHud.setVisibility(View.GONE);
        FrameLayout.LayoutParams hudLp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.CENTER_HORIZONTAL
        );
        hudLp.topMargin = dp(58);
        root.addView(gestureHud, hudLp);

        // Screen-lock floating unlock button
        unlockBtn = new Button(this);
        unlockBtn.setText("Tap to unlock controls");
        unlockBtn.setAllCaps(false);
        unlockBtn.setTextSize(12f);
        unlockBtn.setTypeface(Typeface.DEFAULT_BOLD);
        unlockBtn.setTextColor(Color.WHITE);
        unlockBtn.setPadding(dp(18), 0, dp(18), 0);
        unlockBtn.setBackground(roundedStrokeBg(Color.argb(225, 16, 18, 24), NUVIO_GLASS_BORDER, 20));
        unlockBtn.setVisibility(View.GONE);
        unlockBtn.setOnClickListener(v -> setScreenLocked(false));
        FrameLayout.LayoutParams ulp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, dp(40), Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL
        );
        ulp.setMargins(0, 0, 0, dp(26));
        root.addView(unlockBtn, ulp);

        // Nuvio next-episode glass card
        nextBanner = new LinearLayout(this);
        nextBanner.setOrientation(LinearLayout.HORIZONTAL);
        nextBanner.setGravity(Gravity.CENTER_VERTICAL);
        nextBanner.setPadding(dp(16), dp(10), dp(10), dp(10));
        nextBanner.setBackground(roundedStrokeBg(Color.argb(232, 14, 16, 22), NUVIO_GLASS_BORDER, 14));
        nextBanner.setVisibility(View.GONE);

        nextBannerText = new TextView(this);
        nextBannerText.setTextColor(Color.WHITE);
        nextBannerText.setTextSize(12.5f);
        nextBannerText.setTypeface(Typeface.DEFAULT_BOLD);
        nextBanner.addView(nextBannerText);

        Button cancelNext = new Button(this);
        cancelNext.setText("Dismiss");
        cancelNext.setAllCaps(false);
        cancelNext.setTextSize(11.5f);
        cancelNext.setTextColor(NUVIO_MUTED);
        cancelNext.setBackgroundColor(Color.TRANSPARENT);
        cancelNext.setOnClickListener(v -> {
            nextBannerDismissed = true;
            hideNextBanner();
        });
        nextBanner.addView(cancelNext);

        Button playNow = new Button(this);
        playNow.setText("Play now");
        playNow.setAllCaps(false);
        playNow.setTextSize(11.5f);
        playNow.setTypeface(Typeface.DEFAULT_BOLD);
        playNow.setTextColor(NUVIO_INK);
        playNow.setBackground(pillBg(Color.WHITE, 10));
        playNow.setPadding(dp(12), 0, dp(12), 0);
        playNow.setOnClickListener(v -> {
            hideNextBanner();
            launchNextEpisode();
        });
        nextBanner.addView(playNow, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)));

        FrameLayout.LayoutParams nlp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.END
        );
        nlp.setMargins(0, 0, dp(18), dp(108));
        root.addView(nextBanner, nlp);

        startOverBtn = new Button(this);
        startOverBtn.setAllCaps(false);
        startOverBtn.setTextSize(11.5f);
        startOverBtn.setTextColor(Color.WHITE);
        startOverBtn.setPadding(dp(14), 0, dp(14), 0);
        startOverBtn.setBackground(roundedStrokeBg(Color.argb(225, 16, 18, 24), NUVIO_GLASS_BORDER, 14));
        startOverBtn.setVisibility(View.GONE);
        startOverBtn.setOnClickListener(v -> {
            if (player != null) player.seekTo(0L);
            startOverBtn.setVisibility(View.GONE);
        });
        FrameLayout.LayoutParams solp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, dp(36), Gravity.BOTTOM | Gravity.START
        );
        solp.setMargins(dp(18), 0, 0, dp(110));
        root.addView(startOverBtn, solp);

        // Nuvio right-side glass drawer (replaces jarring stock AlertDialogs)
        buildSideDrawer(root);

        // Nuvio dark error card overlay
        buildErrorOverlay(root);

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
                        if (sb.length() > 0) sb.append('\\n');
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
                hideBuffering();
                if (libraryStore.getAutoExternalOnError()) {
                    Toast.makeText(YouTubeStyledPlayerActivity.this, "Playback failed — opening in external player...", Toast.LENGTH_SHORT).show();
                    if (openInExternalPlayer()) return;
                }
                showErrorOverlay("Error code: " + error.getErrorCodeName() + ". You can retry, switch source, or open this stream in VLC, MX Player, or mpv.");
            }

            @Override
            public void onPlaybackStateChanged(int state) {
                if (bufferingSpinner != null) {
                    boolean buffering = state == Player.STATE_BUFFERING;
                    int nextVis = buffering ? View.VISIBLE : View.GONE;
                    if (bufferingSpinner.getVisibility() != nextVis) bufferingSpinner.setVisibility(nextVis);
                    if (centerPlaySlot != null) centerPlaySlot.setAlpha(buffering ? 0.25f : 1f);
                }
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
                if (isDrawerOpen()) {
                    closeDrawer();
                    return true;
                }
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
                if (screenLocked || isDrawerOpen() || pinching || player == null) return true;
                float third = videoStage.getWidth() / 3f;
                if (e.getX() > third && e.getX() < third * 2f) {
                    if (player.getPlaybackState() == Player.STATE_ENDED) {
                        player.seekTo(0L);
                        player.play();
                    } else if (player.isPlaying()) {
                        player.pause();
                    } else {
                        player.play();
                    }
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
                if (screenLocked || isDrawerOpen() || pinching || player == null || !player.isPlaying() || dragMode != DRAG_NONE) return;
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
                pinching = true;
                dragMode = DRAG_BLOCKED;
                gestureSeekTarget = -1L;
                return true;
            }

            @Override
            public boolean onScale(ScaleGestureDetector d) {
                total *= d.getScaleFactor();
                return true;
            }

            @Override
            public void onScaleEnd(ScaleGestureDetector d) {
                if (screenLocked || isDrawerOpen()) return;
                if (total > 1.08f && aspectMode != 1) {
                    setAspectMode(1);
                } else if (total < 0.92f && aspectMode != 0) {
                    setAspectMode(0);
                }
            }
        });

        videoStage.setOnTouchListener((v, ev) -> {
            if (!screenLocked && !isDrawerOpen()) pinch.onTouchEvent(ev);
            if (!pinching) detector.onTouchEvent(ev);
            int action = ev.getActionMasked();
            if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
                finishDrag(action == MotionEvent.ACTION_UP && !pinching);
                pinching = false;
                return true;
            }
            if (screenLocked || isDrawerOpen() || pinching) return true;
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

    @SuppressWarnings("deprecation")
    private void applyImmersiveMode() {
        try {
            if (Build.VERSION.SDK_INT >= 28) {
                WindowManager.LayoutParams attrs = getWindow().getAttributes();
                if (attrs.layoutInDisplayCutoutMode != WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES) {
                    attrs.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                    getWindow().setAttributes(attrs);
                }
            }
            getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            );
        } catch (Throwable ignored) {}
    }

    private void hideBuffering() {
        if (bufferingSpinner != null) bufferingSpinner.setVisibility(View.GONE);
        if (centerPlaySlot != null) centerPlaySlot.setAlpha(1f);
    }

    private void buildSideDrawer(FrameLayout root) {
        drawerScrim = new FrameLayout(this);
        drawerScrim.setBackgroundColor(Color.argb(125, 0, 0, 0));
        drawerScrim.setVisibility(View.GONE);
        drawerScrim.setOnClickListener(v -> closeDrawer());

        drawerPanel = new LinearLayout(this);
        drawerPanel.setOrientation(LinearLayout.VERTICAL);
        drawerPanel.setBackground(drawerBg());
        drawerPanel.setClickable(true);
        drawerPanel.setFocusable(true);
        drawerPanel.setPadding(dp(18), dp(18), dp(18), dp(14));

        LinearLayout header = new LinearLayout(this);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setPadding(0, 0, 0, dp(12));

        drawerBackBtn = new TextView(this);
        drawerBackBtn.setText("←");
        drawerBackBtn.setTextColor(Color.WHITE);
        drawerBackBtn.setTextSize(18f);
        drawerBackBtn.setPadding(dp(4), dp(4), dp(12), dp(4));
        drawerBackBtn.setVisibility(View.GONE);
        header.addView(drawerBackBtn);

        drawerTitle = new TextView(this);
        drawerTitle.setTextColor(Color.WHITE);
        drawerTitle.setTextSize(16f);
        drawerTitle.setTypeface(Typeface.DEFAULT_BOLD);
        drawerTitle.setSingleLine(true);
        drawerTitle.setEllipsize(TextUtils.TruncateAt.END);
        header.addView(drawerTitle, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView closeBtn = new TextView(this);
        closeBtn.setText("✕");
        closeBtn.setTextColor(NUVIO_MUTED);
        closeBtn.setTextSize(15f);
        closeBtn.setGravity(Gravity.CENTER);
        closeBtn.setBackground(pillBg(Color.argb(24, 255, 255, 255), 16));
        closeBtn.setOnClickListener(v -> closeDrawer());
        header.addView(closeBtn, new LinearLayout.LayoutParams(dp(32), dp(32)));

        drawerPanel.addView(header);

        View divider = new View(this);
        divider.setBackgroundColor(Color.argb(24, 255, 255, 255));
        LinearLayout.LayoutParams divLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1);
        divLp.bottomMargin = dp(8);
        drawerPanel.addView(divider, divLp);

        ScrollView scroll = new ScrollView(this);
        scroll.setVerticalScrollBarEnabled(false);
        drawerList = new LinearLayout(this);
        drawerList.setOrientation(LinearLayout.VERTICAL);
        scroll.addView(drawerList, new ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        ));
        drawerPanel.addView(scroll, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f
        ));

        int widthPx = Math.min(dp(320), Math.round(getResources().getDisplayMetrics().widthPixels * 0.46f));
        drawerScrim.addView(drawerPanel, new FrameLayout.LayoutParams(
            Math.max(dp(260), widthPx), ViewGroup.LayoutParams.MATCH_PARENT, Gravity.END
        ));
        root.addView(drawerScrim, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ));
    }

    private void buildErrorOverlay(FrameLayout root) {
        errorOverlay = new FrameLayout(this);
        errorOverlay.setBackgroundColor(Color.argb(205, 0, 0, 0));
        errorOverlay.setVisibility(View.GONE);
        errorOverlay.setClickable(true);

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(roundedStrokeBg(Color.rgb(18, 20, 26), NUVIO_GLASS_BORDER, 16));
        card.setPadding(dp(22), dp(20), dp(22), dp(18));

        TextView heading = new TextView(this);
        heading.setText("Playback unavailable");
        heading.setTextColor(Color.WHITE);
        heading.setTextSize(16f);
        heading.setTypeface(Typeface.DEFAULT_BOLD);
        card.addView(heading);

        errorDetailText = new TextView(this);
        errorDetailText.setTextColor(NUVIO_MUTED);
        errorDetailText.setTextSize(12.5f);
        errorDetailText.setPadding(0, dp(8), 0, dp(16));
        card.addView(errorDetailText);

        LinearLayout btnRow = new LinearLayout(this);
        btnRow.setOrientation(LinearLayout.HORIZONTAL);
        btnRow.setGravity(Gravity.END);

        Button closeBtn = new Button(this);
        closeBtn.setText("Close");
        closeBtn.setAllCaps(false);
        closeBtn.setTextSize(12f);
        closeBtn.setTextColor(NUVIO_MUTED);
        closeBtn.setBackgroundColor(Color.TRANSPARENT);
        closeBtn.setOnClickListener(v -> finish());
        btnRow.addView(closeBtn);

        Button retryBtn = new Button(this);
        retryBtn.setText("Retry");
        retryBtn.setAllCaps(false);
        retryBtn.setTextSize(12f);
        retryBtn.setTextColor(Color.WHITE);
        retryBtn.setBackground(roundedStrokeBg(Color.argb(30, 255, 255, 255), NUVIO_GLASS_BORDER, 10));
        retryBtn.setPadding(dp(14), 0, dp(14), 0);
        retryBtn.setOnClickListener(v -> {
            hideErrorOverlay();
            if (player != null) { player.prepare(); player.play(); }
        });
        LinearLayout.LayoutParams retryLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(36));
        retryLp.setMargins(dp(6), 0, dp(8), 0);
        btnRow.addView(retryBtn, retryLp);

        Button extBtn = new Button(this);
        extBtn.setText("Open external");
        extBtn.setAllCaps(false);
        extBtn.setTextSize(12f);
        extBtn.setTypeface(Typeface.DEFAULT_BOLD);
        extBtn.setTextColor(NUVIO_INK);
        extBtn.setBackground(pillBg(Color.WHITE, 10));
        extBtn.setPadding(dp(14), 0, dp(14), 0);
        extBtn.setOnClickListener(v -> openInExternalPlayer());
        btnRow.addView(extBtn, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(36)));

        card.addView(btnRow);
        errorOverlay.addView(card, new FrameLayout.LayoutParams(dp(360), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        root.addView(errorOverlay, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ));
    }

    private void showErrorOverlay(String message) {
        if (errorOverlay == null || errorDetailText == null) return;
        errorDetailText.setText(message);
        errorOverlay.setVisibility(View.VISIBLE);
        setControlsVisible(false);
    }

    private void hideErrorOverlay() {
        if (errorOverlay != null) errorOverlay.setVisibility(View.GONE);
    }

    private boolean isDrawerOpen() {
        return drawerScrim != null && drawerScrim.getVisibility() == View.VISIBLE;
    }

    private void closeDrawer() {
        if (drawerScrim != null) drawerScrim.setVisibility(View.GONE);
        if (player != null && player.isPlaying()) scheduleControlsAutoHide();
    }

    private void openDrawer(String heading, List<Choice> choices) {
        openDrawer(heading, choices, null);
    }

    private void openDrawer(String heading, List<Choice> choices, Runnable onBack) {
        if (isFinishing() || isDestroyed() || drawerScrim == null) return;
        main.removeCallbacks(hideControlsRunnable);
        drawerTitle.setText(heading);
        if (onBack != null) {
            drawerBackBtn.setVisibility(View.VISIBLE);
            drawerBackBtn.setOnClickListener(v -> onBack.run());
        } else {
            drawerBackBtn.setVisibility(View.GONE);
            drawerBackBtn.setOnClickListener(null);
        }
        drawerList.removeAllViews();
        for (Choice c : choices) {
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setMinimumHeight(dp(48));
            row.setPadding(dp(12), dp(10), dp(12), dp(10));
            if (c.selected) {
                row.setBackground(pillBg(NUVIO_SELECTED_ROW, 10));
            } else {
                HostUiBridge.applyBoundedRipple(row);
            }

            LinearLayout textCol = new LinearLayout(this);
            textCol.setOrientation(LinearLayout.VERTICAL);

            TextView labelTv = new TextView(this);
            labelTv.setText(c.label);
            labelTv.setTextColor(c.selected ? Color.WHITE : Color.rgb(228, 232, 240));
            labelTv.setTextSize(13f);
            labelTv.setTypeface(c.selected ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
            textCol.addView(labelTv);

            if (c.subtitle != null && !c.subtitle.isEmpty()) {
                TextView subTv = new TextView(this);
                subTv.setText(c.subtitle);
                subTv.setTextColor(NUVIO_MUTED);
                subTv.setTextSize(11f);
                subTv.setPadding(0, dp(2), 0, 0);
                textCol.addView(subTv);
            }
            row.addView(textCol, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

            if (c.selected) {
                TextView check = new TextView(this);
                check.setText("✓");
                check.setTextColor(Color.WHITE);
                check.setTextSize(14f);
                check.setTypeface(Typeface.DEFAULT_BOLD);
                check.setPadding(dp(10), 0, 0, 0);
                row.addView(check);
            } else if (c.trailing != null && !c.trailing.isEmpty()) {
                TextView trail = new TextView(this);
                trail.setText(c.trailing);
                trail.setTextColor(NUVIO_MUTED);
                trail.setTextSize(11.5f);
                trail.setPadding(dp(10), 0, 0, 0);
                row.addView(trail);
            }

            row.setOnClickListener(v -> {
                if (player == null) return;
                if (c.closeOnClick) closeDrawer();
                c.action.run();
            });
            LinearLayout.LayoutParams rLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
            );
            rLp.bottomMargin = dp(2);
            drawerList.addView(row, rLp);
        }
        drawerScrim.setVisibility(View.VISIBLE);
    }

    private LinearLayout buildBottomBar() {
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.VERTICAL);
        bar.setPadding(dp(18), dp(22), dp(18), dp(8));
        bar.setBackground(new GradientDrawable(
            GradientDrawable.Orientation.BOTTOM_TOP,
            new int[]{Color.argb(230, 0, 0, 0), Color.argb(128, 0, 0, 0), Color.TRANSPARENT}
        ));

        // Sleek Nuvio 3.5dp white cinema seekbar with circular thumb
        seekBar = new SeekBar(this);
        seekBar.setMax(1000);
        seekBar.setBackground(null);
        seekBar.setProgressDrawable(makeSeekBarTrackDrawable());
        seekBar.setThumb(makeSeekBarThumbDrawable());
        seekBar.setThumbOffset(dp(7));
        seekBar.setSplitTrack(false);
        seekBar.setMinimumHeight(dp(22));
        seekBar.setPadding(dp(7), dp(4), dp(7), dp(4));
        seekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar sb, int progress, boolean fromUser) {
                if (fromUser && player != null) {
                    long dur = player.getDuration();
                    if (dur > 0) {
                        long pos = (dur * progress) / 1000L;
                        if (timeCurrent != null) timeCurrent.setText(formatMs(pos));
                        if (timeEnd != null) {
                            timeEnd.setText(showRemainingTime ? "-" + formatMs(Math.max(0L, dur - pos)) : formatMs(dur));
                        }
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
                    if (dur > 0) {
                        long target = Math.max(0L, Math.min(dur, (dur * sb.getProgress()) / 1000L));
                        player.seekTo(target);
                    }
                }
                scheduleControlsAutoHide();
            }
        });
        bar.addView(seekBar, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(24)
        ));

        // Time row (elapsed on left, tappable remaining/total on right)
        LinearLayout timeRow = new LinearLayout(this);
        timeRow.setOrientation(LinearLayout.HORIZONTAL);
        timeRow.setGravity(Gravity.CENTER_VERTICAL);
        timeRow.setPadding(dp(7), 0, dp(7), dp(4));

        timeCurrent = new TextView(this);
        timeCurrent.setText("0:00");
        timeCurrent.setTextColor(Color.WHITE);
        timeCurrent.setTextSize(11.5f);
        timeCurrent.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        timeCurrent.setFontFeatureSettings("tnum");
        timeRow.addView(timeCurrent);

        timeRow.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1f));

        timeEnd = new TextView(this);
        timeEnd.setText("-0:00");
        timeEnd.setTextColor(NUVIO_MUTED);
        timeEnd.setTextSize(11.5f);
        timeEnd.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        timeEnd.setFontFeatureSettings("tnum");
        timeEnd.setOnClickListener(v -> {
            showRemainingTime = !showRemainingTime;
            updateProgressUi();
        });
        timeRow.addView(timeEnd);
        bar.addView(timeRow);

        // Nuvio centered vector quick-action dock
        LinearLayout dock = new LinearLayout(this);
        dock.setOrientation(LinearLayout.HORIZONTAL);
        dock.setGravity(Gravity.CENTER);
        dock.setPadding(0, dp(2), 0, 0);

        dock.addView(createDockAction(makeSourcesDrawable(Color.WHITE), "Sources", v -> openSourceMenu()), dockItemLp());
        dock.addView(createDockAction(makeAudioDrawable(Color.WHITE), "Audio", v -> openAudioMenu()), dockItemLp());

        LinearLayout subAction = createDockAction(makeSubtitlesDrawable(Color.WHITE), "Subtitles", v -> openSubtitleMenu());
        dockSubDot = new View(this);
        dockSubDot.setBackground(pillBg(Color.WHITE, 2));
        dockSubDot.setVisibility(captionsActive ? View.VISIBLE : View.GONE);
        LinearLayout.LayoutParams dotLp = new LinearLayout.LayoutParams(dp(14), dp(2));
        dotLp.gravity = Gravity.CENTER_HORIZONTAL;
        dotLp.topMargin = dp(2);
        subAction.addView(dockSubDot, dotLp);
        dock.addView(subAction, dockItemLp());

        if (episodeIds != null && episodeIds.length > 0) {
            dock.addView(createDockAction(makeEpisodesDrawable(Color.WHITE), "Episodes", v -> openEpisodesMenu()), dockItemLp());
        }

        bar.addView(dock, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        ));
        return bar;
    }

    private LinearLayout.LayoutParams dockItemLp() {
        return new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
    }

    private LinearLayout createDockAction(Drawable icon, String label, View.OnClickListener listener) {
        LinearLayout item = new LinearLayout(this);
        item.setOrientation(LinearLayout.VERTICAL);
        item.setGravity(Gravity.CENTER);
        item.setMinimumHeight(dp(44));
        item.setPadding(dp(6), dp(5), dp(6), dp(4));
        HostUiBridge.applyBoundedRipple(item);
        item.setOnClickListener(listener);

        ImageView iconIv = new ImageView(this);
        iconIv.setImageDrawable(icon);
        iconIv.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        LinearLayout.LayoutParams iconLp = new LinearLayout.LayoutParams(dp(18), dp(18));
        iconLp.gravity = Gravity.CENTER_HORIZONTAL;
        item.addView(iconIv, iconLp);

        TextView textTv = new TextView(this);
        textTv.setText(label);
        textTv.setTextColor(NUVIO_MUTED);
        textTv.setTextSize(10.5f);
        textTv.setGravity(Gravity.CENTER_HORIZONTAL);
        textTv.setIncludeFontPadding(false);
        textTv.setSingleLine(true);
        textTv.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams textLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        textLp.gravity = Gravity.CENTER_HORIZONTAL;
        textLp.topMargin = dp(3);
        item.addView(textTv, textLp);
        return item;
    }

    private Drawable makeSeekBarTrackDrawable() {
        int trackHeight = Math.max(dp(3), Math.round(3.5f * getResources().getDisplayMetrics().density));
        float radius = trackHeight / 2f;

        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.RECTANGLE);
        bg.setCornerRadius(radius);
        bg.setColor(Color.argb(62, 255, 255, 255));

        GradientDrawable secFill = new GradientDrawable();
        secFill.setShape(GradientDrawable.RECTANGLE);
        secFill.setCornerRadius(radius);
        secFill.setColor(Color.argb(96, 255, 255, 255));
        ClipDrawable secClip = new ClipDrawable(secFill, Gravity.START, ClipDrawable.HORIZONTAL);

        GradientDrawable progFill = new GradientDrawable();
        progFill.setShape(GradientDrawable.RECTANGLE);
        progFill.setCornerRadius(radius);
        progFill.setColor(Color.WHITE);
        ClipDrawable progClip = new ClipDrawable(progFill, Gravity.START, ClipDrawable.HORIZONTAL);

        LayerDrawable layers = new LayerDrawable(new Drawable[]{bg, secClip, progClip});
        layers.setId(0, android.R.id.background);
        layers.setId(1, android.R.id.secondaryProgress);
        layers.setId(2, android.R.id.progress);
        for (int i = 0; i < 3; i++) {
            layers.setLayerHeight(i, trackHeight);
            layers.setLayerGravity(i, Gravity.CENTER_VERTICAL);
        }
        return layers;
    }

    private Drawable makeSeekBarThumbDrawable() {
        int size = dp(14);
        GradientDrawable thumb = new GradientDrawable();
        thumb.setShape(GradientDrawable.OVAL);
        thumb.setColor(Color.WHITE);
        thumb.setSize(size, size);
        return thumb;
    }

    private FrameLayout buildCenterControls() {
        FrameLayout shell = new FrameLayout(this);

        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER);
        shell.addView(row, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER
        ));

        FrameLayout rewind = createPlayerCircle(
            HostUiBridge.ICON_REPLAY_10, "↺ 10", 50, NUVIO_GLASS_BG, NUVIO_GLASS_BORDER_STRONG, Color.WHITE,
            "Rewind 10 seconds", v -> {
                seekRelative(-10_000L);
                showHud("-10s");
                scheduleControlsAutoHide();
            }
        );
        LinearLayout.LayoutParams rewindLp = new LinearLayout.LayoutParams(dp(50), dp(50));
        rewindLp.setMargins(0, 0, dp(28), 0);
        row.addView(rewind, rewindLp);

        // Nuvio hero Play/Pause button: crisp white circle with dark glyph
        centerPlaySlot = new FrameLayout(this);
        centerPlaySlot.setBackground(pillBg(Color.argb(244, 255, 255, 255), 32));
        centerPlaySlot.setElevation(dp(8));
        centerPlaySlot.setContentDescription("Play");
        centerPlaySlot.setOnClickListener(v -> {
            if (player == null) return;
            if (player.getPlaybackState() == Player.STATE_ENDED) {
                player.seekTo(0L);
                player.play();
            } else if (player.isPlaying()) {
                player.pause();
            } else {
                player.play();
            }
            scheduleControlsAutoHide();
        });
        row.addView(centerPlaySlot, new LinearLayout.LayoutParams(dp(64), dp(64)));
        updatePlayPauseButton();

        FrameLayout forward = createPlayerCircle(
            HostUiBridge.ICON_FORWARD_10, "10 ↻", 50, NUVIO_GLASS_BG, NUVIO_GLASS_BORDER_STRONG, Color.WHITE,
            "Forward 10 seconds", v -> {
                seekRelative(10_000L);
                showHud("+10s");
                scheduleControlsAutoHide();
            }
        );
        LinearLayout.LayoutParams forwardLp = new LinearLayout.LayoutParams(dp(50), dp(50));
        forwardLp.setMargins(dp(28), 0, 0, 0);
        row.addView(forward, forwardLp);

        return shell;
    }

    private FrameLayout createPlayerCircle(
        String[] icons, String fallback, int sizeDp, int backgroundColor, int strokeColor, int tintColor,
        String description, View.OnClickListener listener
    ) {
        FrameLayout button = new FrameLayout(this);
        button.setBackground(roundedStrokeBg(backgroundColor, strokeColor, sizeDp / 2));
        button.setContentDescription(description);
        button.setClickable(true);
        button.setFocusable(true);
        button.setOnClickListener(listener);

        Drawable icon = HostUiBridge.resolveDrawable(this, icons);
        if (icon != null) {
            ImageView image = new ImageView(this);
            image.setImageDrawable(icon);
            image.setColorFilter(tintColor);
            image.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
            image.setPadding(dp(13), dp(13), dp(13), dp(13));
            button.addView(image, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
            ));
        } else {
            TextView text = new TextView(this);
            text.setText(fallback);
            text.setTextColor(tintColor);
            text.setTextSize(12f);
            text.setTypeface(Typeface.DEFAULT_BOLD);
            text.setGravity(Gravity.CENTER);
            button.addView(text, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
            ));
        }
        return button;
    }

    private void updatePlayPauseButton() {
        if (centerPlaySlot == null) return;
        boolean playing = player != null && player.isPlaying();
        if (lastPlayingUi != null && lastPlayingUi == playing && centerPlaySlot.getChildCount() > 0) return;
        lastPlayingUi = playing;
        centerPlaySlot.removeAllViews();
        centerPlaySlot.setContentDescription(playing ? "Pause" : "Play");

        Drawable icon = HostUiBridge.resolveDrawable(
            this, playing ? HostUiBridge.ICON_PAUSE : HostUiBridge.ICON_PLAY
        );
        if (icon != null) {
            ImageView image = new ImageView(this);
            image.setImageDrawable(icon);
            image.setColorFilter(NUVIO_INK);
            image.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
            image.setPadding(dp(19), dp(19), dp(19), dp(19));
            centerPlaySlot.addView(image, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
            ));
        } else {
            TextView text = new TextView(this);
            text.setText(playing ? "❚❚" : "▶");
            text.setTextColor(NUVIO_INK);
            text.setTextSize(21f);
            text.setGravity(Gravity.CENTER);
            if (!playing) text.setPadding(dp(3), 0, 0, 0);
            centerPlaySlot.addView(text, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
            ));
        }
    }

    private void updateProgressUi() {
        if (player == null || userScrubbing) return;
        long pos = Math.max(0L, player.getCurrentPosition());
        long dur = player.getDuration();
        long posSec = pos / 1000L;
        long durSec = dur > 0L ? dur / 1000L : -1L;
        if (posSec != lastPosSec || durSec != lastDurSec || showRemainingTime != lastShowRemainingUi) {
            lastPosSec = posSec;
            lastDurSec = durSec;
            lastShowRemainingUi = showRemainingTime;
            if (timeCurrent != null) timeCurrent.setText(formatMs(pos));
            if (timeEnd != null) {
                if (dur > 0L) {
                    timeEnd.setText(showRemainingTime ? "-" + formatMs(Math.max(0L, dur - pos)) : formatMs(dur));
                } else {
                    timeEnd.setText("--:--");
                }
            }
        }
        if (seekBar != null && dur > 0L) {
            int progress = (int) Math.min(1000L, Math.max(0L, (pos * 1000L) / dur));
            long buffered = Math.max(pos, player.getBufferedPosition());
            int secondary = (int) Math.min(1000L, Math.max(0L, (buffered * 1000L) / dur));
            if (progress != lastSeekProgress) {
                lastSeekProgress = progress;
                seekBar.setProgress(progress);
            }
            if (secondary != lastBufferedProgress) {
                lastBufferedProgress = secondary;
                seekBar.setSecondaryProgress(secondary);
            }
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
        showHud("Aspect · " + ASPECT_NAMES[mode]);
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
        if (controlsVisible && !screenLocked && !isDrawerOpen()) {
            main.postDelayed(hideControlsRunnable, 3500L);
        }
    }

    private void setScreenLocked(boolean locked) {
        screenLocked = locked;
        if (locked) {
            closeDrawer();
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
            if (locked) main.postDelayed(hideUnlockRunnable, 2400L);
        }
    }

    private void applySubtitleStyle() {
        if (subtitleText == null) return;
        subtitleText.setTextSize(TypedValue.COMPLEX_UNIT_SP, SUB_SIZE_SP[subtitleSizeIdx]);
        int[] colors = {Color.WHITE, Color.YELLOW, Color.CYAN};
        subtitleText.setTextColor(colors[libraryStore.getSubColorIdx()]);
        subtitleText.setTypeface(Typeface.DEFAULT,
            libraryStore.getSubBold() ? Typeface.BOLD : Typeface.NORMAL);
        subtitleText.setBackground(libraryStore.getSubBackground() ? pillBg(Color.argb(155, 0, 0, 0), 6) : null);
        subtitleText.setPadding(dp(14), dp(5), dp(14), dp(5));
        positionSubtitles();
    }

    private void positionSubtitles() {
        if (subtitleText == null || !(subtitleText.getLayoutParams() instanceof FrameLayout.LayoutParams lp)) return;
        int targetDp = controlsVisible && !screenLocked ? 98 : 28;
        if (targetDp == lastSubBottomMarginDp) return;
        lastSubBottomMarginDp = targetDp;
        lp.bottomMargin = dp(targetDp);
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

        FrameLayout backBtn = createIconCircle(
            makeBackArrowDrawable(Color.WHITE), 38, NUVIO_GLASS_BG, NUVIO_GLASS_BORDER,
            "Back", v -> finish()
        );
        topBar.addView(backBtn, new LinearLayout.LayoutParams(dp(38), dp(38)));

        LinearLayout titleCol = new LinearLayout(this);
        titleCol.setOrientation(LinearLayout.VERTICAL);
        titleCol.setPadding(dp(14), 0, dp(12), 0);

        TextView titleView = new TextView(this);
        titleView.setText(title != null && !title.isEmpty() ? title : "Now playing");
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(15.5f);
        titleView.setTypeface(Typeface.DEFAULT_BOLD);
        titleView.setSingleLine(true);
        titleView.setEllipsize(TextUtils.TruncateAt.END);
        titleCol.addView(titleView);

        StringBuilder meta = new StringBuilder();
        if (episodeLabel != null && !episodeLabel.isEmpty()) meta.append(episodeLabel);
        if (streamQuality != null && !streamQuality.isEmpty()) {
            if (meta.length() > 0) meta.append(" · ");
            meta.append(streamQuality);
        }
        if (streamAddon != null && !streamAddon.isEmpty()) {
            if (meta.length() > 0) meta.append(" · ");
            meta.append(streamAddon);
        }
        if (meta.length() > 0) {
            TextView subView = new TextView(this);
            subView.setText(meta.toString());
            subView.setTextColor(NUVIO_MUTED);
            subView.setTextSize(11.5f);
            subView.setSingleLine(true);
            subView.setEllipsize(TextUtils.TruncateAt.END);
            subView.setPadding(0, dp(1), 0, 0);
            titleCol.addView(subView);
        }
        topBar.addView(titleCol, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        FrameLayout lockBtn = createIconCircle(
            makePadlockDrawable(Color.WHITE), 38, NUVIO_GLASS_BG, NUVIO_GLASS_BORDER,
            "Lock screen controls", v -> setScreenLocked(true)
        );
        LinearLayout.LayoutParams lockLp = new LinearLayout.LayoutParams(dp(38), dp(38));
        lockLp.rightMargin = dp(8);
        topBar.addView(lockBtn, lockLp);

        Drawable settingsDrawable = HostUiBridge.resolveDrawable(this, HostUiBridge.ICON_SETTINGS);
        FrameLayout settingsBtn = createIconCircle(
            settingsDrawable != null ? settingsDrawable : makeGearDrawable(Color.WHITE),
            38, NUVIO_GLASS_BG, NUVIO_GLASS_BORDER,
            "Player settings", v -> openSettingsMenu()
        );
        topBar.addView(settingsBtn, new LinearLayout.LayoutParams(dp(38), dp(38)));
    }

    private FrameLayout createIconCircle(
        Drawable drawable, int sizeDp, int backgroundColor, int strokeColor,
        String description, View.OnClickListener listener
    ) {
        FrameLayout button = new FrameLayout(this);
        button.setBackground(roundedStrokeBg(backgroundColor, strokeColor, sizeDp / 2));
        button.setContentDescription(description);
        button.setClickable(true);
        button.setFocusable(true);
        button.setOnClickListener(listener);

        ImageView image = new ImageView(this);
        image.setImageDrawable(drawable);
        image.setColorFilter(Color.WHITE);
        image.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        image.setPadding(dp(10), dp(10), dp(10), dp(10));
        button.addView(image, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ));
        return button;
    }

    private Drawable makeBackArrowDrawable(final int color) {
        return makeLucideDrawable(color, (canvas, stroke, fill) -> {
            canvas.drawLine(19f, 12f, 5f, 12f, stroke);
            Path head = new Path();
            head.moveTo(12f, 19f);
            head.lineTo(5f, 12f);
            head.lineTo(12f, 5f);
            canvas.drawPath(head, stroke);
        });
    }

    private Drawable makeSourcesDrawable(final int color) {
        return makeLucideDrawable(color, (canvas, stroke, fill) -> {
            canvas.drawLine(4f, 8f, 20f, 8f, stroke);
            Path right = new Path();
            right.moveTo(16f, 4f);
            right.lineTo(20f, 8f);
            right.lineTo(16f, 12f);
            canvas.drawPath(right, stroke);
            canvas.drawLine(20f, 16f, 4f, 16f, stroke);
            Path left = new Path();
            left.moveTo(8f, 12f);
            left.lineTo(4f, 16f);
            left.lineTo(8f, 20f);
            canvas.drawPath(left, stroke);
        });
    }

    private Drawable makeAudioDrawable(final int color) {
        return makeLucideDrawable(color, (canvas, stroke, fill) -> {
            canvas.drawLine(2f, 10f, 2f, 13f, stroke);
            canvas.drawLine(6f, 6f, 6f, 17f, stroke);
            canvas.drawLine(10f, 3f, 10f, 21f, stroke);
            canvas.drawLine(14f, 8f, 14f, 15f, stroke);
            canvas.drawLine(18f, 5f, 18f, 18f, stroke);
            canvas.drawLine(22f, 10f, 22f, 13f, stroke);
        });
    }

    private Drawable makeSubtitlesDrawable(final int color) {
        return makeLucideDrawable(color, (canvas, stroke, fill) -> {
            RectF frame = new RectF(2f, 5f, 22f, 19f);
            canvas.drawRoundRect(frame, 2.5f, 2.5f, stroke);
            canvas.drawLine(6f, 15f, 10f, 15f, stroke);
            canvas.drawLine(14f, 15f, 18f, 15f, stroke);
            canvas.drawLine(6f, 11f, 8f, 11f, stroke);
            canvas.drawLine(12f, 11f, 18f, 11f, stroke);
        });
    }

    private Drawable makeEpisodesDrawable(final int color) {
        return makeLucideDrawable(color, (canvas, stroke, fill) -> {
            canvas.drawLine(3f, 6f, 16f, 6f, stroke);
            canvas.drawLine(3f, 12f, 12f, 12f, stroke);
            canvas.drawLine(3f, 18f, 12f, 18f, stroke);
            Path play = new Path();
            play.moveTo(16f, 12f);
            play.lineTo(21f, 15f);
            play.lineTo(16f, 18f);
            play.close();
            canvas.drawPath(play, fill);
        });
    }

    private interface VectorPainter {
        void draw(Canvas canvas, Paint stroke, Paint fill);
    }

    private Drawable makeLucideDrawable(final int color, final VectorPainter painter) {
        return new Drawable() {
            private final Paint stroke = new Paint(Paint.ANTI_ALIAS_FLAG);
            private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);

            {
                stroke.setColor(color);
                stroke.setStyle(Paint.Style.STROKE);
                stroke.setStrokeWidth(2.0f);
                stroke.setStrokeCap(Paint.Cap.ROUND);
                stroke.setStrokeJoin(Paint.Join.ROUND);

                fill.setColor(color);
                fill.setStyle(Paint.Style.FILL);
            }

            @Override
            public void draw(Canvas canvas) {
                float w = getBounds().width();
                float h = getBounds().height();
                if (w <= 0f || h <= 0f) return;
                float scale = Math.min(w, h) / 24f;
                float ox = getBounds().left + (w - 24f * scale) * 0.5f;
                float oy = getBounds().top + (h - 24f * scale) * 0.5f;
                canvas.save();
                canvas.translate(ox, oy);
                canvas.scale(scale, scale);
                painter.draw(canvas, stroke, fill);
                canvas.restore();
            }

            @Override
            public void setAlpha(int alpha) {
                stroke.setAlpha(alpha);
                fill.setAlpha(alpha);
            }

            @Override
            public void setColorFilter(ColorFilter cf) {
                stroke.setColorFilter(cf);
                fill.setColorFilter(cf);
            }

            @Override
            @SuppressWarnings("deprecation")
            public int getOpacity() {
                return PixelFormat.TRANSLUCENT;
            }
        };
    }

    private Drawable makePadlockDrawable(final int color) {
        return new Drawable() {
            private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            private final RectF rect = new RectF();

            @Override
            public void draw(Canvas canvas) {
                float w = getBounds().width();
                float h = getBounds().height();
                float stroke = Math.max(2f, w * 0.11f);
                paint.setColor(color);
                paint.setStyle(Paint.Style.STROKE);
                paint.setStrokeWidth(stroke);
                paint.setStrokeCap(Paint.Cap.ROUND);
                rect.set(w * 0.30f, h * 0.14f, w * 0.70f, h * 0.54f);
                canvas.drawArc(rect, 180f, 180f, false, paint);
                canvas.drawLine(w * 0.30f, h * 0.34f, w * 0.30f, h * 0.48f, paint);
                canvas.drawLine(w * 0.70f, h * 0.34f, w * 0.70f, h * 0.48f, paint);
                rect.set(w * 0.20f, h * 0.46f, w * 0.80f, h * 0.86f);
                canvas.drawRoundRect(rect, w * 0.12f, w * 0.12f, paint);
            }

            @Override public void setAlpha(int alpha) { paint.setAlpha(alpha); }
            @Override public void setColorFilter(ColorFilter cf) { paint.setColorFilter(cf); }
            @Override @SuppressWarnings("deprecation") public int getOpacity() { return PixelFormat.TRANSLUCENT; }
        };
    }

    private Drawable makeGearDrawable(final int color) {
        return new Drawable() {
            private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);

            @Override
            public void draw(Canvas canvas) {
                float cx = getBounds().exactCenterX();
                float cy = getBounds().exactCenterY();
                float r = Math.min(getBounds().width(), getBounds().height()) * 0.30f;
                paint.setColor(color);
                paint.setStyle(Paint.Style.STROKE);
                paint.setStrokeWidth(Math.max(2f, r * 0.34f));
                canvas.drawCircle(cx, cy, r * 0.82f, paint);
                canvas.drawCircle(cx, cy, r * 0.28f, paint);
                paint.setStrokeCap(Paint.Cap.ROUND);
                for (int i = 0; i < 8; i++) {
                    double a = i * Math.PI / 4.0;
                    canvas.drawLine(
                        cx + (float) Math.cos(a) * r * 1.0f,
                        cy + (float) Math.sin(a) * r * 1.0f,
                        cx + (float) Math.cos(a) * r * 1.32f,
                        cy + (float) Math.sin(a) * r * 1.32f,
                        paint
                    );
                }
            }

            @Override public void setAlpha(int alpha) { paint.setAlpha(alpha); }
            @Override public void setColorFilter(ColorFilter cf) { paint.setColorFilter(cf); }
            @Override @SuppressWarnings("deprecation") public int getOpacity() { return PixelFormat.TRANSLUCENT; }
        };
    }

    private void loadMediaItem(String url, String subUrl, long startMs) {
        if (player == null) return;
        hideErrorOverlay();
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

    private boolean openInExternalPlayer() {
        if (streamUrl == null || (!streamUrl.startsWith("https://") && !streamUrl.startsWith("http://"))) return false;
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
            return true;
        } catch (Throwable t) {
            Toast.makeText(this, "No external video player installed.", Toast.LENGTH_SHORT).show();
            return false;
        }
    }

    /** One selectable row inside the Nuvio side drawer. */
    private static final class Choice {
        final String label;
        final String subtitle;
        final String trailing;
        final boolean selected;
        final boolean closeOnClick;
        final Runnable action;

        Choice(String label, Runnable action) {
            this(label, null, null, false, true, action);
        }

        Choice(String label, String subtitle, String trailing, boolean selected, boolean closeOnClick, Runnable action) {
            this.label = label;
            this.subtitle = subtitle;
            this.trailing = trailing;
            this.selected = selected;
            this.closeOnClick = closeOnClick;
            this.action = action;
        }
    }

    private static String formatSpeed(float s) {
        return s == (int) s ? ((int) s) + "×" : s + "×";
    }

    private static String languageName(String code, String fallback) {
        if (code == null || code.isEmpty() || "und".equalsIgnoreCase(code)) return fallback;
        String name = Locale.forLanguageTag(code.toLowerCase(Locale.US)).getDisplayLanguage(Locale.ENGLISH);
        return name.isEmpty() ? code.toUpperCase(Locale.US) : name;
    }

    private void openSettingsMenu() {
        List<Choice> menu = new ArrayList<>();
        menu.add(new Choice("Video quality", null, "›", false, false, this::openQualityMenu));
        menu.add(new Choice("Playback speed", null, formatSpeed(speed), false, false, this::openSpeedMenu));
        menu.add(new Choice("Aspect ratio", null, ASPECT_NAMES[aspectMode], false, false, this::openAspectMenu));
        menu.add(new Choice("Open in external player", "VLC, MX Player, mpv", "↗", false, true, this::openInExternalPlayer));
        openDrawer("Settings", menu);
    }

    private void openAspectMenu() {
        List<Choice> menu = new ArrayList<>();
        for (int i = 0; i < ASPECT_NAMES.length; i++) {
            final int mode = i;
            menu.add(new Choice(ASPECT_NAMES[i], null, null, aspectMode == mode, true, () -> setAspectMode(mode)));
        }
        openDrawer("Aspect ratio", menu, this::openSettingsMenu);
    }

    private void openSpeedMenu() {
        List<Choice> menu = new ArrayList<>();
        for (float s : SPEEDS) {
            menu.add(new Choice(s == 1.0f ? "Normal (1×)" : formatSpeed(s), null, null, s == speed, true, () -> {
                speed = s;
                player.setPlaybackParameters(new PlaybackParameters(s));
                showHud("Speed · " + formatSpeed(s));
            }));
        }
        openDrawer("Playback speed", menu, this::openSettingsMenu);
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
                String sub = f.bitrate > 0 ? String.format(Locale.US, "%.1f Mbps", f.bitrate / 1_000_000f) : null;
                boolean selected = o != null && o.trackIndices.contains(i);
                overridden |= selected;
                final int index = i;
                menu.add(new Choice(label, sub, null, selected, true, () -> selectTrack(g, index)));
            }
        }
        if (menu.size() < 2) {
            Toast.makeText(this, "Single quality stream. Use Sources to switch streams.", Toast.LENGTH_SHORT).show();
            return;
        }
        menu.add(0, new Choice("Auto", "Adaptive quality", null, !overridden, true, () -> player.setTrackSelectionParameters(
            player.getTrackSelectionParameters().buildUpon().clearOverridesOfType(C.TRACK_TYPE_VIDEO).build())));
        openDrawer("Video quality", menu, this::openSettingsMenu);
    }

    private void openAudioMenu() {
        if (player == null) return;
        List<Choice> menu = new ArrayList<>();
        for (Tracks.Group g : player.getCurrentTracks().getGroups()) {
            if (g.getType() != C.TRACK_TYPE_AUDIO) continue;
            for (int i = 0; i < g.length; i++) {
                Format f = g.getTrackFormat(i);
                String label = languageName(f.language, "Track " + (menu.size() + 1));
                StringBuilder sub = new StringBuilder();
                if (f.label != null && !f.label.isEmpty()) sub.append(f.label);
                if (f.channelCount == 2) sub.append(sub.length() > 0 ? " · Stereo" : "Stereo");
                else if (f.channelCount == 6) sub.append(sub.length() > 0 ? " · 5.1" : "5.1");
                else if (f.channelCount == 8) sub.append(sub.length() > 0 ? " · 7.1" : "7.1");
                if (!g.isTrackSupported(i)) sub.append(sub.length() > 0 ? " · unsupported" : "Unsupported");
                final int index = i;
                menu.add(new Choice(label, sub.toString(), null, g.isTrackSelected(i), true, () -> {
                    libraryStore.setAudioLang(f.language != null ? f.language : "");
                    selectTrack(g, index);
                }));
            }
        }
        if (menu.isEmpty()) {
            Toast.makeText(this, "No selectable audio tracks.", Toast.LENGTH_SHORT).show();
            return;
        }
        openDrawer("Audio tracks", menu);
    }

    private void openEpisodesMenu() {
        if (episodeIds == null || episodeIds.length == 0) return;
        List<Choice> menu = new ArrayList<>();
        for (int i = 0; i < episodeIds.length; i++) {
            final String targetId = episodeIds[i];
            final String epLabel = (episodeLabels != null && i < episodeLabels.length) ? episodeLabels[i] : ("Episode " + (i + 1));
            boolean current = targetId.equals(videoId);
            menu.add(new Choice(epLabel, current ? "Now playing" : "Tap to switch episode", null, current, true, () -> {
                if (current) return;
                switchToEpisode(targetId, epLabel);
            }));
        }
        openDrawer("Episodes", menu);
    }

    private void switchToEpisode(String targetId, String targetLabel) {
        if (launchingNext) return;
        launchingNext = true;
        showHud("Loading episode...");
        safeExec(() -> {
            List<StremioClient.StreamCandidate> candidates;
            try {
                candidates = fetchStreams("series", targetId);
            } catch (Throwable t) {
                candidates = Collections.emptyList();
            }
            final List<StremioClient.StreamCandidate> result = candidates;
            main.post(() -> {
                launchingNext = false;
                if (isFinishing() || isDestroyed() || player == null) return;
                if (result.isEmpty()) {
                    Toast.makeText(this, "No HTTP streams found for this episode.", Toast.LENGTH_SHORT).show();
                    return;
                }
                saveCurrentPosition();
                videoId = targetId;
                episodeLabel = targetLabel;
                nextVideoId = null;
                nextBannerDismissed = false;
                subCache.clear();
                subCacheVideoId = null;
                currentSubUrl = null;
                pendingAddonSub = false;
                if (subtitleText != null) {
                    subtitleText.setText("");
                    subtitleText.setVisibility(View.GONE);
                }
                setCaptionsActive(false);
                lastPosSec = -1L;
                lastDurSec = -2L;
                lastSeekProgress = -1;
                lastBufferedProgress = -1;
                useStream(closestStream(result));
                long resumeMs = savedPositionMs();
                loadMediaItem(streamUrl, null, resumeMs);
                offerStartOver(resumeMs);
                rebuildOverlayBar();
                syncNextCountdown();
            });
        });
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
        showHud("Finding sources...");
        safeExec(() -> {
            List<StremioClient.StreamCandidate> streams;
            try {
                streams = fetchStreams(type, id);
            } catch (Throwable t) {
                streams = Collections.emptyList();
            }
            final List<StremioClient.StreamCandidate> result = streams;
            main.post(() -> {
                sheetLoading = false;
                if (isFinishing() || isDestroyed() || player == null || !id.equals(videoId)) return;
                if (result.isEmpty()) {
                    Toast.makeText(this, "No other HTTP streams found.", Toast.LENGTH_SHORT).show();
                    return;
                }
                List<Choice> menu = new ArrayList<>();
                for (StremioClient.StreamCandidate sc : result) {
                    String size = sc.formattedSize();
                    String heading = sc.quality + " · " + sc.addonName + (size.isEmpty() ? "" : " · " + size);
                    menu.add(new Choice(heading, sc.title, null, sc.url.equals(streamUrl), true, () -> {
                        if (player == null) return;
                        long pos = Math.max(0L, player.getCurrentPosition());
                        String sub = currentSubUrl;
                        useStream(sc);
                        rebuildOverlayBar();
                        loadMediaItem(streamUrl, sub, pos);
                    }));
                }
                openDrawer("Sources", menu);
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
        showHud("Loading subtitles...");
        safeExec(() -> {
            final List<StremioClient.SubtitleCandidate> found = new ArrayList<>();
            try {
                for (String url : addonStore.getManifestUrls()) {
                    if (!addonStore.isEnabled(url)) continue;
                    StremioClient.Result<JSONObject> mRes = client.fetchManifest(url);
                    if (mRes.data == null || !StremioClient.supportsResource(mRes.data, "subtitles", subType, id)) continue;
                    String addonName = mRes.data.optString("name", "Subtitle addon");
                    StremioClient.Result<List<StremioClient.SubtitleCandidate>> sRes =
                        client.fetchSubtitles(url, addonName, subType, id);
                    if (sRes.data != null) found.addAll(sRes.data);
                }
            } catch (Throwable ignored) {}
            main.post(() -> {
                sheetLoading = false;
                if (isFinishing() || isDestroyed() || player == null || (id != null && !id.equals(videoId))) return;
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
        menu.add(new Choice("Appearance", "Size & background box", "›", false, false, this::openSubtitleStyleMenu));
        menu.add(new Choice("Off", null, null, off, true, () -> {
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
                String label = languageName(f.language, "Track " + embedded);
                String sub = "Embedded" + (f.label != null ? " · " + f.label : "");
                final int index = i;
                menu.add(new Choice(label, sub, null, !off && g.isTrackSelected(i), true, () -> {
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
            String label = languageName(sc.lang, sc.lang);
            menu.add(new Choice(label, sc.addonName, null, !off && sc.url.equals(currentSubUrl), true, () -> {
                currentSubLang = sc.lang.toLowerCase(Locale.US);
                libraryStore.setSubLang(currentSubLang);
                applyTrackPreferences();
                loadMediaItem(streamUrl, sc.url, player.getCurrentPosition());
                setCaptionsActive(true);
            }));
        }
        openDrawer("Subtitles", menu);
    }

    private static boolean isImageSubtitle(Format f) {
        String kind = (f.sampleMimeType + " " + f.codecs).toLowerCase(Locale.US);
        return kind.contains("pgs") || kind.contains("vobsub") || kind.contains("dvbsubs");
    }

    private void setCaptionsActive(boolean active) {
        captionsActive = active;
        if (dockSubDot != null) dockSubDot.setVisibility(active ? View.VISIBLE : View.GONE);
    }

    private void openSubtitleStyleMenu() {
        List<Choice> menu = new ArrayList<>();
        for (int i = 0; i < SUB_SIZES.length; i++) {
            final int size = i;
            menu.add(new Choice("Size: " + SUB_SIZES[i], null, null, size == subtitleSizeIdx, false, () -> {
                subtitleSizeIdx = size;
                libraryStore.setSubSizeIdx(size);
                applySubtitleStyle();
                openSubtitleStyleMenu();
            }));
        }
        boolean bg = libraryStore.getSubBackground();
        menu.add(new Choice("Background box", bg ? "Visible behind captions" : "Off (drop shadow only)", bg ? "On" : "Off", bg, false, () -> {
            libraryStore.setSubBackground(!bg);
            applySubtitleStyle();
            openSubtitleStyleMenu();
        }));
        openDrawer("Subtitle appearance", menu, this::showSubtitleMenu);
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
        final String targetId = upcomingVideoId();
        final int targetIndex = nextEpisodeIndex();
        final String nextLabel = (targetIndex >= 0 && episodeLabels != null && targetIndex < episodeLabels.length)
            ? episodeLabels[targetIndex] : "";
        switchToEpisode(targetId, nextLabel);
    }

    private void saveCurrentPosition() {
        if (libraryStore == null || !libraryStore.getRememberProgress() || player == null || videoId == null) return;
        long pos = Math.max(0L, player.getCurrentPosition());
        long rawDur = player.getDuration();
        long dur = rawDur > 0L ? rawDur : 0L;
        if (dur > 0L && pos >= (long) (dur * WATCHED_FRACTION)) {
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

    private GradientDrawable roundedStrokeBg(int fillColor, int strokeColor, int radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(fillColor);
        d.setCornerRadius(dp(radiusDp));
        d.setStroke(Math.max(1, dp(1)), strokeColor);
        return d;
    }

    private GradientDrawable drawerBg() {
        GradientDrawable d = new GradientDrawable();
        d.setColor(NUVIO_DRAWER_BG);
        d.setStroke(Math.max(1, dp(1)), NUVIO_DRAWER_BORDER);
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
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (isDrawerOpen()) {
            closeDrawer();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onResume() {
        super.onResume();
        inForeground = true;
        applyImmersiveMode();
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
`;


  return [
    {
      relativePath: `extensions/stremio/src/main/java/${pkgPath}/extension/stremio/HostUiBridge.java`,
      language: 'java',
      summary: 'Zero-dependency runtime bridge reusing YouTube’s existing drawables (CC, gear, play/pause, back, fullscreen), theme colors, ripples, and player session hooks.',
      content: hostUiBridgeSource,
    },
    {
      relativePath: `extensions/stremio/src/main/java/${pkgPath}/extension/stremio/StremioExtension.java`,
      language: 'java',
      summary: 'Update-safe host bridge wiring YouTube’s top bar, CC button, Settings gear, and SponsorBlock/RYD skip guard with Throwable safety.',
      content: stremioExtensionSource,
    },
    {
      relativePath: `extensions/stremio/src/main/java/${pkgPath}/extension/stremio/AddonStore.java`,
      language: 'java',
      summary: useOrgJson
        ? 'Hardware-backed Keystore AES-256-GCM addon URL store using built-in Android org.json (0 KB JSON overhead).'
        : 'Hardware-backed Keystore AES-256-GCM addon URL store using Gson.',
      content: addonStoreSource,
    },
    {
      relativePath: `extensions/stremio/src/main/java/${pkgPath}/extension/stremio/LibraryStore.java`,
      language: 'java',
      summary: 'On-device library, Nuvio collections (pin-to-home/rename/delete), Continue Watching, layout/playback settings, and JSON backup import/export.',
      content: libraryStoreSource,
    },
    {
      relativePath: `extensions/stremio/src/main/java/${pkgPath}/extension/stremio/PosterLoader.java`,
      language: 'java',
      summary: `Zero-dependency ${cacheMb} MB memory LruCache + 30 MB SHA-256 disk poster cache (7-day TTL, auto-trim, no Glide/Coil).`,
      content: posterLoaderSource,
    },
    {
      relativePath: `extensions/stremio/src/main/java/${pkgPath}/extension/stremio/StremioClient.java`,
      language: 'java',
      summary: 'Stremio addon protocol client with disk TTL JSON cache (stale fallback), tight timeouts, proxyHeaders extraction, and strict direct HTTP/HTTPS filtering (torrents skipped).',
      content: stremioClientSource,
    },
    {
      relativePath: `extensions/stremio/src/main/java/${pkgPath}/extension/stremio/StremioActivity.java`,
      language: 'java',
      summary: 'Preview-parity Morphe-themed Nuvio UI: flat 4-tab bar (Home · Search · Library · Settings), Hero carousel, unified Search & Discover, Library CW row, Collections manager, 5-section Settings, and SAF JSON backup/restore.',
      content: stremioActivitySource,
    },
    {
      relativePath: `extensions/stremio/src/main/java/${pkgPath}/extension/stremio/YouTubeStyledPlayerActivity.java`,
      language: 'java',
      summary: reuseHostPlayer
        ? 'Ultra-light VideoView fallback player reusing YouTube overlay icons plus external player (VLC/MX/mpv) handoff.'
        : 'Recommended Media3 ExoPlayer with proxyHeaders forwarding, HLS/MKV/multi-audio/.srt/.vtt subtitles, and external player (VLC/MX/mpv) fallback.',
      content: reuseHostPlayer ? hostReusePlayerSource : standaloneMedia3PlayerSource,
    },
  ];
}
