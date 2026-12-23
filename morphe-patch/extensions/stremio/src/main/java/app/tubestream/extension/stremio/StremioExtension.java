package app.tubestream.extension.stremio;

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
            if (true) {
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
