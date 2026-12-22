package app.tubestream.youtube.stremio

import app.morphe.patcher.fingerprint

/**
 * Fingerprints intentionally avoid classes heavily rewritten by official
 * MorpheApp/morphe-patches (SponsorBlock, Return YouTube Dislike, Shorts/Player overrides).
 *
 * Placement strategy: Top Action Bar Icon (Lowest conflict with official Morphe patches)
 */
internal val TopBarMenuFingerprint = fingerprint {
    returns("V")
    parameters("Landroid/view/Menu;")
    strings("menu_search", "menu_cast")
}

internal val YouTubeThemeCheckFingerprint = fingerprint {
    returns("Z")
    parameters("Landroid/content/Context;")
    strings("app_theme_appearance_dark", "dark_theme_enabled")
}
