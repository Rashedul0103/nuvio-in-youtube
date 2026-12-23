# Update-Safe Design & Reliability Guide

| Concern | Solution |
|---|---|
| **YouTube & Morphe updates** | Defaults to tapping YouTube's existing **top-left logo slot** with **zero visual changes** — ID, description, and leftmost-child position fallbacks plus hierarchy listeners keep it working even when Morphe Custom Branding shows Premium or a custom logo. All hooks use `methodOrNull` and `Throwable` guards. |
| **Video Playback** | **Media3 ExoPlayer** (recommended default) with `DefaultHttpDataSource` custom `proxyHeaders`, HLS, MKV, multi-audio, playback speed, `.srt`/`.vtt` subtitles, plus **"Open in external player"** (VLC/MX/mpv) fallback. |
| **Direct HTTP only** | Strict direct HTTP/HTTPS filtering skips torrent/`infoHash` entries cleanly. |
| **Speed & Offline Resilience** | `PosterLoader` memory `LruCache` + 30 MB SHA-256 disk cache; `StremioClient` 15-min catalog & 1-hr meta disk TTL cache with stale fallback + tight 5s/9s timeouts. Streams are never cached. |
| **Zero Data Loss on Reinstall** | **Export / Import JSON backup** in **Settings → Data & Storage** using Android Storage Access Framework (zero extra permissions). **Keep the same signing keystore** in Morphe Manager so updating patched YouTube preserves all app data automatically. |
| **Security** | Addon manifest URLs encrypted with Android Keystore AES-256-GCM; manifest URLs and `proxyHeaders` are never logged; redirects strictly checked for HTTP/HTTPS. |
