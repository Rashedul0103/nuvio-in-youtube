package app.tubestream.extension.stremio;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.SystemClock;
import android.util.Log;
import android.view.ActionMode;
import android.view.DisplayCutout;
import android.view.KeyEvent;
import android.view.KeyboardShortcutGroup;
import android.view.Menu;
import android.view.MenuItem;
import android.view.MotionEvent;
import android.view.SearchEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewParent;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.widget.ImageView;
import android.widget.Toast;

import java.lang.ref.WeakReference;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.WeakHashMap;

/**
 * Isolated entry point called by the Morphe bytecode hook inside YouTube's MainActivity.
 *
 * Makes tapping the top-left logo (YouTube, Premium, Music, or ANY custom Morphe branding)
 * open Nuvio/Stremio with ZERO visual changes using TWO layered mechanisms:
 *   1. Direct OnClickListener binding on the discovered logo view (+ nested views/small wrapper).
 *   2. A transparent, non-destructive Window.Callback top-left logo tap interceptor that catches
 *      taps even on Litho/Canvas-rendered YouTube 20.x–21.x headers or swapped Morphe branding
 *      views — strictly gated to when the Home/feed top bar is visible (never interferes with
 *      the video player, fullscreen, or Back/Navigate Up buttons).
 *
 * Every public method catches Throwable so YouTube can never crash.
 */
public final class StremioExtension {
    private static final String TAG = "TubeStream";
    private static final String PREF_HOST = "tubestream_host_state";
    private static final String KEY_DARK_MODE = "youtube_dark_mode";
    private static final int MENU_ID_STREMIO = 0x5354524D; // "STRM"
    private static final long OPEN_DEBOUNCE_MS = 700L;

    private static final Set<ViewGroup> WATCHED_TOOLBARS =
        Collections.synchronizedSet(Collections.newSetFromMap(new WeakHashMap<>()));
    private static final Set<Activity> ATTACHED_ACTIVITIES =
        Collections.synchronizedSet(Collections.newSetFromMap(new WeakHashMap<>()));

    private static final String[] LOGO_ID_CANDIDATES = {
        "youtube_logo", "header_logo", "yt_toolbar_logo", "topbar_logo",
        "toolbar_logo", "action_bar_logo", "logo", "youtube_logo_container",
        "logo_container", "yt_premium_logo", "youtube_premium_logo", "header_brand",
        "header_logo_container", "toolbar_logo_container", "branding_logo",
        "custom_branding_logo", "revanced_custom_header", "morphe_custom_header",
        "app_bar_logo", "toolbar_branding", "logo_view"
    };

    private static volatile WeakReference<Context> lastHostContext = new WeakReference<>(null);
    private static volatile long lastOpenElapsedMs = 0L;
    private static volatile long lastBindElapsedMs = 0L;

    private StremioExtension() {}

    /**
     * Primary hook target invoked from YouTube's MainActivity lifecycle (onResume / onPostCreate / onStart).
     */
    public static void onHostActivityResume(Activity activity) {
        try {
            if (activity == null || activity.isFinishing() || activity.isDestroyed()) return;
            if (activity instanceof StremioActivity || activity instanceof YouTubeStyledPlayerActivity) return;
            String clsName = activity.getClass().getName();
            if (!clsName.contains("MainActivity") && !clsName.contains("WatchWhileActivity")) return;

            lastHostContext = new WeakReference<>(activity.getApplicationContext());
            installLogoTouchInterceptor(activity);
            syncHostTheme(activity);
            AddonStore.getInstance(activity).ensureInitializedAsync();

            View decor = activity.getWindow() != null ? activity.getWindow().getDecorView() : null;
            if (decor == null) return;

            decor.post(() -> {
                installLogoTouchInterceptor(activity);
                bindLogoInActivityRoot(activity);
            });
            if (ATTACHED_ACTIVITIES.add(activity)) {
                final WeakReference<Activity> ref = new WeakReference<>(activity);
                decor.getViewTreeObserver().addOnGlobalLayoutListener(() -> {
                    Activity act = ref.get();
                    if (act == null || act.isFinishing() || act.isDestroyed()) return;
                    installLogoTouchInterceptor(act);
                    long now = SystemClock.elapsedRealtime();
                    if (now - lastBindElapsedMs < 350L) return;
                    lastBindElapsedMs = now;
                    bindLogoInActivityRoot(act);
                });
            }
            Log.d(TAG, "Hook attached to " + clsName);
        } catch (Throwable t) {
            Log.d(TAG, "onHostActivityResume error: " + t.getClass().getSimpleName());
        }
    }

    /** Backwards-compatible toolbar hook helper. */
    public static void attachLogoEntry(ViewGroup toolbar) {
        try {
            if (toolbar == null) return;
            Context ctx = toolbar.getContext();
            if (ctx != null) lastHostContext = new WeakReference<>(ctx.getApplicationContext());

            if (ctx instanceof Activity activity) {
                installLogoTouchInterceptor(activity);
            }

            if (WATCHED_TOOLBARS.add(toolbar)) {
                toolbar.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
                    if (r - l > 0) bindTopLeftLogoSafely(toolbar);
                });
                toolbar.getViewTreeObserver().addOnGlobalLayoutListener(() -> bindTopLeftLogoSafely(toolbar));
            }
            toolbar.post(() -> bindTopLeftLogoSafely(toolbar));
        } catch (Throwable ignored) {}
    }

    private static void bindLogoInActivityRoot(Activity activity) {
        try {
            View content = activity.findViewById(android.R.id.content);
            if (!(content instanceof ViewGroup root)) return;
            if (isFullscreenHost(activity)) return;
            bindTopLeftLogoSafely(root);
        } catch (Throwable ignored) {}
    }

    private static void bindTopLeftLogoSafely(ViewGroup root) {
        try {
            if (root == null) return;
            View slot = findTopLeftLogoView(root);
            if (slot == null) return;

            // Keep original drawable, text, tint, and sizing 100% untouched — bind click only.
            bindClickRecursively(slot, root);

            // Also bind a tight immediate parent wrapper if it strictly covers the logo area.
            if (slot.getParent() instanceof ViewGroup parent && parent != root) {
                int screenW = root.getResources().getDisplayMetrics().widthPixels;
                if (parent.getWidth() > 0 && parent.getWidth() < screenW * 0.46f) {
                    attachOpenListener(parent);
                }
            }
        } catch (Throwable ignored) {}
    }

    private static void bindClickRecursively(View view, View root) {
        if (view == null || view.getVisibility() != View.VISIBLE) return;
        attachOpenListener(view);
        if (view instanceof ViewGroup vg && view != root) {
            for (int i = 0; i < vg.getChildCount(); i++) {
                bindClickRecursively(vg.getChildAt(i), root);
            }
        }
    }

    private static void attachOpenListener(View v) {
        v.setClickable(true);
        v.setFocusable(true);
        v.setOnClickListener(clicked -> openStremio(clicked.getContext()));
    }

    private static void installLogoTouchInterceptor(Activity activity) {
        try {
            Window window = activity.getWindow();
            if (window == null) return;
            Window.Callback existing = window.getCallback();
            if (existing == null || existing instanceof LogoTapWindowCallback) return;
            window.setCallback(new LogoTapWindowCallback(activity, existing));
            Log.d(TAG, "Wrapped Window.Callback (" + existing.getClass().getSimpleName() + ")");
        } catch (Throwable t) {
            Log.d(TAG, "installLogoTouchInterceptor error: " + t.getClass().getSimpleName());
        }
    }

    /** Returns the view's exact screen-space rectangle matching MotionEvent.getRawX()/getRawY(). */
    private static boolean getScreenRect(View view, Rect out) {
        if (view == null) return false;
        int w = view.getWidth();
        int h = view.getHeight();
        if (w <= 0 || h <= 0) return false;
        int[] loc = new int[2];
        view.getLocationOnScreen(loc);
        out.set(loc[0], loc[1], loc[0] + w, loc[1] + h);
        return true;
    }

    /** Strict visibility check that ignores ghost/alpha=0/hidden ancestor views in YouTube's stack. */
    private static boolean isActuallyVisible(View view) {
        if (view == null || view.getVisibility() != View.VISIBLE || view.getAlpha() <= 0.1f) {
            return false;
        }
        if (!view.isShown()) return false;
        ViewParent parent = view.getParent();
        while (parent instanceof View pv) {
            if (pv.getVisibility() != View.VISIBLE || pv.getAlpha() <= 0.1f) return false;
            parent = pv.getParent();
        }
        return true;
    }

    private static boolean isTopLeftLogoHit(Activity activity, float rawX, float rawY) {
        try {
            if (activity == null || activity.isFinishing() || activity.isDestroyed()) return false;
            if (isFullscreenHost(activity)) return false;

            float density = activity.getResources().getDisplayMetrics().density;
            int screenW = activity.getResources().getDisplayMetrics().widthPixels;
            int statusBarH = getStatusBarHeight(activity);

            int minZoneY = Math.max(0, statusBarH - Math.round(8 * density));
            int maxZoneY = statusBarH + Math.round(88 * density);

            // Quick reject outside the top header strip & left 46% of the screen
            if (rawY < minZoneY || rawY > maxZoneY) return false;
            if (rawX < 0 || rawX > screenW * 0.46f) return false;

            View content = activity.findViewById(android.R.id.content);
            if (!(content instanceof ViewGroup root)) return false;

            // Never intercept when a real visible clickable Back / Navigate Up / Collapse button is at top-left
            if (hasVisibleTopLeftBackButton(root, screenW, statusBarH, density)) {
                Log.d(TAG, "Logo tap ignored: visible top-left back/collapse button");
                return false;
            }

            // 1. Exact screen-space hit against the discovered logo view (YouTube, Premium, or custom logo)
            View logo = findTopLeftLogoView(root);
            if (logo != null && isActuallyVisible(logo)) {
                Rect rect = new Rect();
                if (getScreenRect(logo, rect)) {
                    int pad = Math.round(10 * density);
                    rect.inset(-pad, -pad);
                    if (rect.contains(Math.round(rawX), Math.round(rawY))) {
                        Log.d(TAG, "Logo tap matched view rect=" + rect);
                        return true;
                    }
                }
            }

            // 2. Litho/Canvas/custom-branding fallback: confirm the feed top bar is visible
            //    (via known header descriptions/IDs OR top-right clickable action icons).
            HeaderBounds header = findVisibleHeaderBounds(root, screenW, statusBarH, density);
            if (header == null) {
                Log.d(TAG, "Logo tap ignored: header bounds not detected");
                return false;
            }

            float maxRight = header.searchLeft > 0
                ? Math.min(header.searchLeft - Math.round(2 * density), screenW * 0.44f)
                : screenW * 0.40f;
            float minTop = Math.max(0, Math.min(statusBarH, header.top - Math.round(14 * density)));
            float maxBottom = Math.min(
                statusBarH + Math.round(92 * density),
                Math.max(header.bottom + Math.round(16 * density), statusBarH + Math.round(72 * density))
            );

            boolean hit = rawX >= 0 && rawX <= maxRight && rawY >= minTop && rawY <= maxBottom;
            Log.d(TAG, "Logo tap fallback hit=" + hit + " raw=(" + Math.round(rawX) + "," + Math.round(rawY)
                + ") box=[0.." + Math.round(maxRight) + ", " + Math.round(minTop) + ".." + Math.round(maxBottom) + "]");
            return hit;
        } catch (Throwable t) {
            Log.d(TAG, "isTopLeftLogoHit error: " + t.getClass().getSimpleName());
            return false;
        }
    }

    private static final class HeaderBounds {
        int top = Integer.MAX_VALUE;
        int bottom = 0;
        int searchLeft = 0;
        boolean hasAction = false;
    }

    private static HeaderBounds findVisibleHeaderBounds(ViewGroup root, int screenW, int statusBarH, float density) {
        HeaderBounds hb = new HeaderBounds();
        int minY = Math.max(0, statusBarH - Math.round(8 * density));
        int maxY = statusBarH + Math.round(92 * density);
        scanHeaderActions(root, screenW, minY, maxY, density, hb);
        if (!hb.hasAction || hb.top == Integer.MAX_VALUE || hb.bottom <= hb.top) return null;
        return hb;
    }

    private static void scanHeaderActions(View view, int screenW, int minY, int maxY, float density, HeaderBounds hb) {
        if (view == null || view.getVisibility() != View.VISIBLE || view.getAlpha() <= 0.1f) return;

        Rect r = new Rect();
        boolean hasRect = getScreenRect(view, r);
        if (hasRect && r.top > maxY) return;

        if (hasRect && r.bottom >= minY && r.bottom <= maxY) {
            String desc = view.getContentDescription() != null
                ? view.getContentDescription().toString().toLowerCase() : "";
            String entry = "";
            int id = view.getId();
            if (id != View.NO_ID) {
                try {
                    entry = view.getResources().getResourceEntryName(id).toLowerCase();
                } catch (Throwable ignored) {}
            }

            boolean isSearch = desc.contains("search") || entry.contains("search");
            boolean isNamedHeaderAction = isSearch
                || desc.contains("notification") || entry.contains("notification")
                || desc.contains("settings") || entry.contains("settings")
                || desc.contains("gear") || entry.contains("gear")
                || desc.contains("cast") || entry.contains("media_route")
                || desc.contains("account") || entry.contains("account")
                || desc.contains("create") || desc.contains("upload");

            int minIconPx = Math.round(18 * density);
            int maxIconW = Math.round(76 * density);
            boolean isTopRightClickableIcon = view.isClickable()
                && r.left >= screenW * 0.50f
                && r.width() >= minIconPx && r.width() <= maxIconW
                && r.height() >= minIconPx && r.height() <= Math.round(64 * density);

            if ((isNamedHeaderAction && r.right > screenW * 0.25f) || isTopRightClickableIcon) {
                hb.hasAction = true;
                hb.top = Math.min(hb.top, r.top);
                hb.bottom = Math.max(hb.bottom, r.bottom);
                if (isSearch && (hb.searchLeft == 0 || r.left < hb.searchLeft)) {
                    hb.searchLeft = r.left;
                }
            }
        }

        if (view instanceof ViewGroup vg) {
            for (int i = 0; i < vg.getChildCount(); i++) {
                scanHeaderActions(vg.getChildAt(i), screenW, minY, maxY, density, hb);
            }
        }
    }

    private static boolean hasVisibleTopLeftBackButton(View view, int screenW, int statusBarH, float density) {
        if (view == null || view.getVisibility() != View.VISIBLE || view.getAlpha() <= 0.1f) return false;
        int minY = Math.max(0, statusBarH - Math.round(12 * density));
        int maxY = statusBarH + Math.round(88 * density);
        int maxX = Math.round(screenW * 0.18f);
        int maxBtnW = Math.round(screenW * 0.22f);
        int maxBtnH = Math.round(72 * density);

        Rect r = new Rect();
        boolean hasRect = getScreenRect(view, r);
        if (hasRect && r.top > maxY) return false;

        if (hasRect && view.isClickable() && r.left >= 0 && r.left < maxX
            && r.top >= minY && r.bottom <= maxY
            && r.width() > 0 && r.width() <= maxBtnW && r.height() > 0 && r.height() <= maxBtnH) {
            CharSequence cd = view.getContentDescription();
            if (cd != null && isActuallyVisible(view)) {
                String lower = cd.toString().toLowerCase();
                if (lower.contains("navigate up") || lower.equals("back")
                    || lower.contains("collapse") || lower.contains("minimize")
                    || (view instanceof ImageView && lower.equals("close"))) {
                    return true;
                }
            }
        }

        if (view instanceof ViewGroup vg) {
            for (int i = 0; i < vg.getChildCount(); i++) {
                if (hasVisibleTopLeftBackButton(vg.getChildAt(i), screenW, statusBarH, density)) {
                    return true;
                }
            }
        }
        return false;
    }

    private static View findTopLeftLogoView(ViewGroup root) {
        Context ctx = root.getContext();
        String pkgName = ctx.getPackageName();
        int screenW = ctx.getResources().getDisplayMetrics().widthPixels;
        float density = ctx.getResources().getDisplayMetrics().density;
        int statusBarH = getStatusBarHeight(ctx);
        int minY = Math.max(0, statusBarH - Math.round(8 * density));
        int maxY = statusBarH + Math.round(92 * density);
        int maxRight = Math.round(screenW * 0.48f);

        // 1. Known YouTube / Toolbar / Morphe custom branding resource IDs
        for (String name : LOGO_ID_CANDIDATES) {
            int resId = ctx.getResources().getIdentifier(name, "id", pkgName);
            if (resId != 0) {
                View found = root.findViewById(resId);
                if (found != null && isActuallyVisible(found) && isInsideTopLeftZone(found, maxRight, minY, maxY)) {
                    return found;
                }
            }
        }

        // 2. ContentDescription match (covers YouTube / Premium / Music variants)
        View byDesc = findLogoByDescription(root, maxRight, minY, maxY);
        if (byDesc != null) return byDesc;

        // 3. Universal leftmost ImageView in the top-left header (handles ANY custom Morphe logo)
        return findLeftmostTopImage(root, maxRight, minY, maxY, Math.round(18 * density), Math.round(14 * density));
    }

    private static View findLogoByDescription(ViewGroup parent, int maxRight, int minY, int maxY) {
        for (int i = 0; i < parent.getChildCount(); i++) {
            View child = parent.getChildAt(i);
            if (child == null || child.getVisibility() != View.VISIBLE || child.getAlpha() <= 0.1f) continue;
            CharSequence cd = child.getContentDescription();
            if (cd != null && isActuallyVisible(child) && isInsideTopLeftZone(child, maxRight, minY, maxY)) {
                String lower = cd.toString().toLowerCase();
                if (lower.contains("youtube") || lower.contains("premium")
                    || lower.contains("music") || lower.contains("brand")) {
                    return child;
                }
            }
            if (child instanceof ViewGroup nested) {
                View hit = findLogoByDescription(nested, maxRight, minY, maxY);
                if (hit != null) return hit;
            }
        }
        return null;
    }

    private static View findLeftmostTopImage(View view, int maxRight, int minY, int maxY, int minW, int minH) {
        if (view == null || view.getVisibility() != View.VISIBLE || view.getAlpha() <= 0.1f) return null;
        if (view instanceof ImageView && isActuallyVisible(view) && isInsideTopLeftZone(view, maxRight, minY, maxY)) {
            Rect r = new Rect();
            if (getScreenRect(view, r) && r.width() >= minW && r.height() >= minH && r.left < maxRight / 2) {
                CharSequence cd = view.getContentDescription();
                String lower = cd != null ? cd.toString().toLowerCase() : "";
                if (!lower.contains("navigate up") && !lower.contains("back")
                    && !lower.contains("close") && !lower.contains("search")
                    && !lower.contains("collapse") && !lower.contains("minimize")) {
                    return view;
                }
            }
        }
        if (view instanceof ViewGroup vg) {
            for (int i = 0; i < vg.getChildCount(); i++) {
                View found = findLeftmostTopImage(vg.getChildAt(i), maxRight, minY, maxY, minW, minH);
                if (found != null) return found;
            }
        }
        return null;
    }

    private static boolean isInsideTopLeftZone(View view, int maxRight, int minY, int maxY) {
        Rect r = new Rect();
        if (!getScreenRect(view, r)) return false;
        return r.bottom >= minY && r.bottom <= maxY && r.left >= 0 && r.right <= maxRight;
    }

    private static int getStatusBarHeight(Context ctx) {
        int inset = 0;
        float density = ctx.getResources().getDisplayMetrics().density;
        try {
            if (ctx instanceof Activity activity && activity.getWindow() != null) {
                View decor = activity.getWindow().getDecorView();
                WindowInsets wi = decor != null ? decor.getRootWindowInsets() : null;
                if (wi != null) {
                    if (Build.VERSION.SDK_INT >= 30) {
                        inset = Math.max(inset, wi.getInsets(WindowInsets.Type.statusBars() | WindowInsets.Type.displayCutout()).top);
                    } else {
                        inset = Math.max(inset, wi.getSystemWindowInsetTop());
                        if (Build.VERSION.SDK_INT >= 28) {
                            DisplayCutout cutout = wi.getDisplayCutout();
                            if (cutout != null) inset = Math.max(inset, cutout.getSafeInsetTop());
                        }
                    }
                }
            }
        } catch (Throwable ignored) {}
        if (inset <= 0) {
            try {
                int resId = ctx.getResources().getIdentifier("status_bar_height", "dimen", "android");
                if (resId > 0) inset = ctx.getResources().getDimensionPixelSize(resId);
            } catch (Throwable ignored) {}
        }
        int maxReasonable = Math.round(64 * density);
        return Math.max(0, Math.min(inset, maxReasonable));
    }

    private static boolean isFullscreenHost(Activity activity) {
        try {
            View decor = activity.getWindow().getDecorView();
            int flags = decor.getSystemUiVisibility();
            boolean immersive = (flags & View.SYSTEM_UI_FLAG_FULLSCREEN) != 0
                || (flags & View.SYSTEM_UI_FLAG_HIDE_NAVIGATION) != 0;
            boolean landscape = activity.getResources().getConfiguration().orientation
                == Configuration.ORIENTATION_LANDSCAPE;
            return immersive && landscape;
        } catch (Throwable t) {
            return false;
        }
    }

    /** Alternative strategy: adds a single icon reusing YT's movie/library drawable. */
    public static void attachTopBarEntry(Object menuHost) {
        try {
            if (!(menuHost instanceof Menu menu)) return;
            if (menu.findItem(MENU_ID_STREMIO) != null) return;

            MenuItem item = menu.add(Menu.NONE, MENU_ID_STREMIO, Menu.CATEGORY_SECONDARY, "Stremio");
            item.setShowAsAction(MenuItem.SHOW_AS_ACTION_IF_ROOM);
            Context ctx = lastHostContext.get();
            if (ctx != null) {
                Drawable hostIcon = HostUiBridge.resolveDrawable(ctx, HostUiBridge.ICON_TAB_STREMIO);
                if (hostIcon != null) item.setIcon(hostIcon);
            }
            item.setOnMenuItemClickListener(clicked -> {
                Context target = null;
                View actionView = clicked.getActionView();
                if (actionView != null) target = actionView.getContext();
                if (target == null) target = lastHostContext.get();
                if (target != null) openStremio(target);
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
            if (context == null) return;
            long now = SystemClock.elapsedRealtime();
            if (now - lastOpenElapsedMs < OPEN_DEBOUNCE_MS) return;
            lastOpenElapsedMs = now;

            Intent intent = new Intent(context, StremioActivity.class);
            if (!(context instanceof Activity)) {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            }
            context.startActivity(intent);
        } catch (Throwable t) {
            try {
                Toast.makeText(
                    context,
                    "Could not open Stremio (" + t.getClass().getSimpleName() + ").",
                    Toast.LENGTH_SHORT
                ).show();
            } catch (Throwable ignored) {}
        }
    }

    /**
     * Transparent Window.Callback wrapper forwarding every event verbatim to YouTube,
     * only intercepting a clean short tap directly on the visible top-left logo box.
     */
    private static final class LogoTapWindowCallback implements Window.Callback {
        private final WeakReference<Activity> activityRef;
        private final Window.Callback delegate;
        private boolean armed = false;
        private float downX = 0f;
        private float downY = 0f;
        private long downTime = 0L;

        LogoTapWindowCallback(Activity activity, Window.Callback delegate) {
            this.activityRef = new WeakReference<>(activity);
            this.delegate = delegate;
        }

        @Override
        public boolean dispatchTouchEvent(MotionEvent event) {
            try {
                Activity activity = activityRef.get();
                if (activity != null && event != null) {
                    int action = event.getActionMasked();
                    if (action == MotionEvent.ACTION_DOWN) {
                        downX = event.getRawX();
                        downY = event.getRawY();
                        downTime = event.getEventTime();
                        armed = isTopLeftLogoHit(activity, downX, downY);
                    } else if (action == MotionEvent.ACTION_MOVE && armed) {
                        float slop = 18f * activity.getResources().getDisplayMetrics().density;
                        if (Math.hypot(event.getRawX() - downX, event.getRawY() - downY) > slop) {
                            armed = false;
                        }
                    } else if (action == MotionEvent.ACTION_UP && armed) {
                        armed = false;
                        long held = event.getEventTime() - downTime;
                        if (held < 800L && isTopLeftLogoHit(activity, event.getRawX(), event.getRawY())) {
                            MotionEvent cancel = MotionEvent.obtain(event);
                            cancel.setAction(MotionEvent.ACTION_CANCEL);
                            delegate.dispatchTouchEvent(cancel);
                            cancel.recycle();
                            openStremio(activity);
                            return true;
                        }
                    } else if (action == MotionEvent.ACTION_CANCEL) {
                        armed = false;
                    }
                }
            } catch (Throwable t) {
                armed = false;
                Log.d(TAG, "dispatchTouchEvent error: " + t.getClass().getSimpleName());
            }
            return delegate.dispatchTouchEvent(event);
        }

        @Override public boolean dispatchKeyEvent(KeyEvent event) { return delegate.dispatchKeyEvent(event); }
        @Override public boolean dispatchKeyShortcutEvent(KeyEvent event) { return delegate.dispatchKeyShortcutEvent(event); }
        @Override public boolean dispatchTrackballEvent(MotionEvent event) { return delegate.dispatchTrackballEvent(event); }
        @Override public boolean dispatchGenericMotionEvent(MotionEvent event) { return delegate.dispatchGenericMotionEvent(event); }
        @Override public boolean dispatchPopulateAccessibilityEvent(AccessibilityEvent event) { return delegate.dispatchPopulateAccessibilityEvent(event); }
        @Override public View onCreatePanelView(int featureId) { return delegate.onCreatePanelView(featureId); }
        @Override public boolean onCreatePanelMenu(int featureId, Menu menu) { return delegate.onCreatePanelMenu(featureId, menu); }
        @Override public boolean onPreparePanel(int featureId, View view, Menu menu) { return delegate.onPreparePanel(featureId, view, menu); }
        @Override public boolean onMenuOpened(int featureId, Menu menu) { return delegate.onMenuOpened(featureId, menu); }
        @Override public boolean onMenuItemSelected(int featureId, MenuItem item) { return delegate.onMenuItemSelected(featureId, item); }
        @Override public void onWindowAttributesChanged(WindowManager.LayoutParams attrs) { delegate.onWindowAttributesChanged(attrs); }
        @Override public void onContentChanged() { delegate.onContentChanged(); }
        @Override public void onWindowFocusChanged(boolean hasFocus) { delegate.onWindowFocusChanged(hasFocus); }
        @Override public void onAttachedToWindow() { delegate.onAttachedToWindow(); }
        @Override public void onDetachedFromWindow() { delegate.onDetachedFromWindow(); }
        @Override public void onPanelClosed(int featureId, Menu menu) { delegate.onPanelClosed(featureId, menu); }
        @Override public boolean onSearchRequested() { return delegate.onSearchRequested(); }
        @Override public boolean onSearchRequested(SearchEvent searchEvent) { return delegate.onSearchRequested(searchEvent); }
        @Override public ActionMode onWindowStartingActionMode(ActionMode.Callback callback) { return delegate.onWindowStartingActionMode(callback); }
        @Override public ActionMode onWindowStartingActionMode(ActionMode.Callback callback, int type) { return delegate.onWindowStartingActionMode(callback, type); }
        @Override public void onActionModeStarted(ActionMode mode) { delegate.onActionModeStarted(mode); }
        @Override public void onActionModeFinished(ActionMode mode) { delegate.onActionModeFinished(mode); }
        @Override public void onProvideKeyboardShortcuts(List<KeyboardShortcutGroup> data, Menu menu, int deviceId) {
            if (Build.VERSION.SDK_INT >= 24) {
                delegate.onProvideKeyboardShortcuts(data, menu, deviceId);
            }
        }
        @Override public void onPointerCaptureChanged(boolean hasCapture) {
            if (Build.VERSION.SDK_INT >= 26) {
                delegate.onPointerCaptureChanged(hasCapture);
            }
        }
    }
}
