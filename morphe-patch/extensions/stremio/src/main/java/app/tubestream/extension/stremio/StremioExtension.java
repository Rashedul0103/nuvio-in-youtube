package app.tubestream.extension.stremio;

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
