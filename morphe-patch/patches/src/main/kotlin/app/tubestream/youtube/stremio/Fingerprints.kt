package app.tubestream.youtube.stremio

import app.morphe.patcher.fingerprint

/**
 * Fingerprints reuse YouTube's own UI & overlay controls instead of duplicating assets.
 * Placement strategy: Top-Left Logo Tap (Recommended — zero visual change; keeps YouTube, Premium, or any custom Morphe logo intact)
 */
internal val TopBarLogoFingerprint = fingerprint {
    returns("V")
    parameters("Landroid/view/ViewGroup;")
    strings("youtube_logo", "toolbar_logo")
}

internal val PlayerCaptionButtonFingerprint = fingerprint {
    returns("V")
    parameters("Landroid/view/View;")
    strings("captions_button", "player_overlays_captions")
}

internal val PlayerSettingsMenuFingerprint = fingerprint {
    returns("V")
    parameters("Landroid/view/View;")
    strings("player_overflow_menu", "menu_settings")
}

internal val YouTubeThemeCheckFingerprint = fingerprint {
    returns("Z")
    parameters("Landroid/content/Context;")
    strings("app_theme_appearance_dark", "dark_theme_enabled")
}
