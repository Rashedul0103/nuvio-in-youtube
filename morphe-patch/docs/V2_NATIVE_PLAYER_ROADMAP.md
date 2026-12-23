# Player v2 Roadmap: Native YouTube Player Hook

Version 1 ships with `YouTubeStyledPlayerActivity` (AndroidX Media3 ExoPlayer) because:
- It runs safely alongside official Morphe playback patches (SponsorBlock, Video Quality, Playback Speed, Swipe Controls).
- It supports multi-audio track switching and external `.srt` / `.vtt` addon subtitles out of the box without colliding with YouTube's DASH/SABR pipeline.
- Any dead addon or broken HTTP link shows a clear message and never crashes YouTube.

## Moving to v2 (Native YouTube Player)
1. Validate addon installation, Keystore encryption, stream playback, and resume history on your Vivo Android 12 device using v1.
2. Inspect YouTube `21.35.448` for its internal ExoPlayer `MediaSource` factory instead of overriding playback controller hooks.
3. Add a user toggle: "Use experimental native YouTube player" (default OFF).
4. Skip SponsorBlock / RYD API requests when playing Stremio direct HTTP URLs.
