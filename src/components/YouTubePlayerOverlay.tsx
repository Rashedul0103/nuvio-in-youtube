import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  AudioLines,
  Check,
  ChevronRight,
  Copy,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  SkipForward,
  SlidersHorizontal,
  Subtitles,
} from 'lucide-react';
import { formatTimeSec } from '../lib/stremioClient';
import type { ResolvedHttpStream, StremioSubtitleTrack } from '../types/stremio';

interface BrowserAudioTrack {
  id?: string;
  label?: string;
  language?: string;
  enabled: boolean;
}

interface YouTubePlayerOverlayProps {
  stream: ResolvedHttpStream;
  title: string;
  subtitleLabel?: string;
  videoId: string;
  initialPositionSec: number;
  addonSubtitles: StremioSubtitleTrack[];
  subtitlesLoading: boolean;
  hasNextEpisode: boolean;
  nextEpisodeTitle?: string;
  reuseHostOverlay?: boolean;
  hostPlayerReuse?: boolean;
  onProgress: (positionSec: number, durationSec: number) => void;
  onEnded: () => void;
  onNextEpisode: () => void;
  onClose: () => void;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export function YouTubePlayerOverlay({
  stream,
  title,
  subtitleLabel,
  videoId,
  initialPositionSec,
  addonSubtitles,
  subtitlesLoading,
  hasNextEpisode,
  nextEpisodeTitle,
  reuseHostOverlay = true,
  hostPlayerReuse = true,
  onProgress,
  onEnded,
  onNextEpisode,
  onClose,
}: YouTubePlayerOverlayProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hideTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' } | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(initialPositionSec);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [activeMenu, setActiveMenu] = useState<'none' | 'settings' | 'speed' | 'subs' | 'audio'>('none');
  const [seekFeedback, setSeekFeedback] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const [selectedSubId, setSelectedSubId] = useState<string>('off');
  const [activeSubBlobUrl, setActiveSubBlobUrl] = useState<string | null>(null);
  const [subError, setSubError] = useState<string | null>(null);
  const [subLoadingOne, setSubLoadingOne] = useState(false);
  const [audioTracks, setAudioTracks] = useState<BrowserAudioTrack[]>([]);
  const [selectedAudioIdx, setSelectedAudioIdx] = useState<number>(0);

  const scheduleHide = () => {
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      if (activeMenu === 'none') setControlsVisible(false);
    }, 3200);
  };

  useEffect(() => {
    setErrorText(null);
    setSelectedSubId('off');
    setActiveSubBlobUrl(null);
    setSubError(null);
    setCurrentTime(initialPositionSec);
  }, [stream.url, videoId, initialPositionSec]);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      if (activeSubBlobUrl) URL.revokeObjectURL(activeSubBlobUrl);
    };
  }, [activeSubBlobUrl]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleLoadedMetadata = () => {
    const vid = videoRef.current;
    if (!vid) return;
    setDuration(Number.isFinite(vid.duration) ? vid.duration : 0);
    if (initialPositionSec > 5 && initialPositionSec < (vid.duration || Infinity) - 5) {
      vid.currentTime = initialPositionSec;
    }
    vid.playbackRate = speed;

    // Inspect browser-supported audioTracks if available
    const rawTracks = (vid as unknown as { audioTracks?: ArrayLike<BrowserAudioTrack> }).audioTracks;
    if (rawTracks && rawTracks.length > 0) {
      const list: BrowserAudioTrack[] = [];
      for (let i = 0; i < rawTracks.length; i += 1) {
        list.push(rawTracks[i]);
        if (rawTracks[i].enabled) setSelectedAudioIdx(i);
      }
      setAudioTracks(list);
    } else {
      setAudioTracks([]);
    }

    vid.play().catch(() => {
      setIsPlaying(false);
      setControlsVisible(true);
    });
  };

  const togglePlay = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      vid.play().catch(() => setErrorText('Browser could not start playback for this stream codec.'));
    } else {
      vid.pause();
    }
    setControlsVisible(true);
    scheduleHide();
  };

  const seekBy = (delta: number) => {
    const vid = videoRef.current;
    if (!vid) return;
    const next = Math.max(0, Math.min(vid.duration || Infinity, vid.currentTime + delta));
    vid.currentTime = next;
    setCurrentTime(next);
    setSeekFeedback(delta > 0 ? `+${delta}s` : `${delta}s`);
    window.setTimeout(() => setSeekFeedback(null), 650);
    scheduleHide();
  };

  const handleSurfaceClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeMenu !== 'none') {
      setActiveMenu('none');
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;
    const side: 'left' | 'right' = relX < 0.5 ? 'left' : 'right';
    const now = Date.now();

    if (lastTapRef.current && lastTapRef.current.side === side && now - lastTapRef.current.time < 280) {
      lastTapRef.current = null;
      seekBy(side === 'left' ? -10 : 10);
      return;
    }
    lastTapRef.current = { time: now, side };
    setControlsVisible((v) => !v);
    if (!controlsVisible) scheduleHide();
  };

  const changeSpeed = (nextSpeed: number) => {
    setSpeed(nextSpeed);
    if (videoRef.current) videoRef.current.playbackRate = nextSpeed;
    setActiveMenu('none');
    scheduleHide();
  };

  const selectSubtitle = async (sub: StremioSubtitleTrack | null) => {
    setSubError(null);
    if (activeSubBlobUrl) {
      URL.revokeObjectURL(activeSubBlobUrl);
      setActiveSubBlobUrl(null);
    }
    if (!sub) {
      setSelectedSubId('off');
      setActiveMenu('none');
      return;
    }
    setSelectedSubId(sub.id);
    setSubLoadingOne(true);
    try {
      const res = await fetch('/api/stremio/subtitle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: sub.url }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: 'Subtitle failed to load.' }));
        throw new Error(data.error || 'Subtitle unavailable.');
      }
      const vttText = await res.text();
      const blob = new Blob([vttText], { type: 'text/vtt' });
      const blobUrl = URL.createObjectURL(blob);
      setActiveSubBlobUrl(blobUrl);
      setActiveMenu('none');
    } catch (err) {
      setSubError(err instanceof Error ? err.message : 'Subtitle track failed to load.');
    } finally {
      setSubLoadingOne(false);
    }
  };

  const selectAudioTrack = (index: number) => {
    const vid = videoRef.current;
    const rawTracks = (vid as unknown as { audioTracks?: ArrayLike<BrowserAudioTrack> })?.audioTracks;
    if (rawTracks) {
      for (let i = 0; i < rawTracks.length; i += 1) {
        rawTracks[i].enabled = i === index;
      }
      setSelectedAudioIdx(index);
    }
    setActiveMenu('none');
  };

  const toggleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => {});
    }
  };

  const copyStreamUrl = () => {
    navigator.clipboard?.writeText(stream.url).catch(() => {});
    setCopiedUrl(true);
    window.setTimeout(() => setCopiedUrl(false), 1800);
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 z-50 flex flex-col bg-[#0F0F0F] text-[#F1F1F1] select-none"
    >
      {/* Video Surface */}
      <div
        onClick={handleSurfaceClick}
        className="relative flex-1 bg-black flex items-center justify-center overflow-hidden"
      >
        <video
          ref={videoRef}
          src={stream.url}
          playsInline
          crossOrigin="anonymous"
          className="w-full h-full object-contain bg-black"
          onLoadedMetadata={handleLoadedMetadata}
          onPlay={() => {
            setIsPlaying(true);
            scheduleHide();
          }}
          onPause={() => {
            setIsPlaying(false);
            if (videoRef.current) {
              onProgress(videoRef.current.currentTime, videoRef.current.duration || duration);
            }
          }}
          onTimeUpdate={() => {
            if (!videoRef.current) return;
            const t = videoRef.current.currentTime;
            const d = videoRef.current.duration || duration;
            setCurrentTime(t);
            if (Math.floor(t) % 5 === 0) {
              onProgress(t, d);
            }
          }}
          onEnded={() => {
            onProgress(0, duration);
            onEnded();
          }}
          onError={() => {
            setIsPlaying(false);
            setControlsVisible(true);
            setErrorText(
              'This stream could not play inside the browser preview (codec, CORS, or broken HTTP link). On Android 12, Media3 ExoPlayer plays MKV/AC3/HLS debrid streams natively.'
            );
          }}
        >
          {activeSubBlobUrl && (
            <track kind="subtitles" src={activeSubBlobUrl} default label={selectedSubId} />
          )}
        </video>

        {/* Double-tap Seek Flash */}
        {seekFeedback && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="px-4 py-2 rounded-full bg-black/75 text-white text-sm font-medium tabular-nums">
              {seekFeedback}
            </div>
          </div>
        )}

        {/* Controls Scrim */}
        {(controlsVisible || errorText) && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute inset-0 flex flex-col justify-between bg-gradient-to-b from-black/75 via-transparent to-black/85 pointer-events-none"
          >
            {/* Top Bar */}
            <div className="flex items-center justify-between gap-2 px-3 py-2.5 pointer-events-auto">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  onClick={() => {
                    if (videoRef.current) {
                      onProgress(videoRef.current.currentTime, videoRef.current.duration || duration);
                    }
                    onClose();
                  }}
                  aria-label="Close player"
                  className="h-9 w-9 rounded-full flex items-center justify-center hover:bg-white/15 transition-colors shrink-0"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
                <div className="min-w-0">
                  <p className="text-[13px] font-medium truncate">{title}</p>
                  <p className="text-[11px] text-white/70 truncate">
                    {subtitleLabel ? `${subtitleLabel} · ` : ''}
                    {stream.addonName} · {stream.quality}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  onClick={() => setActiveMenu(activeMenu === 'subs' ? 'none' : 'subs')}
                  aria-label="Captions"
                  title="YouTube CC button → Stremio addon subtitles"
                  className="relative h-9 w-9 rounded-full flex flex-col items-center justify-center hover:bg-white/15 transition-colors"
                >
                  <Subtitles className="h-4.5 w-4.5" />
                  <span
                    className={`absolute bottom-1.5 w-5 h-[2.5px] rounded-full transition-colors ${
                      selectedSubId !== 'off' ? 'bg-[#FF0033]' : 'bg-transparent'
                    }`}
                  />
                </button>
                {reuseHostOverlay ? (
                  <button
                    onClick={() => setActiveMenu(activeMenu === 'settings' ? 'none' : 'settings')}
                    aria-label="Settings"
                    title="YouTube Settings gear → Speed & Audio"
                    className="h-9 w-9 rounded-full flex items-center justify-center hover:bg-white/15 transition-colors"
                  >
                    <Settings className="h-4.5 w-4.5" />
                  </button>
                ) : (
                  <>
                    <button
                      onClick={() => setActiveMenu(activeMenu === 'audio' ? 'none' : 'audio')}
                      aria-label="Audio tracks"
                      className="h-9 w-9 rounded-full flex items-center justify-center hover:bg-white/15 transition-colors"
                    >
                      <AudioLines className="h-4.5 w-4.5" />
                    </button>
                    <button
                      onClick={() => setActiveMenu(activeMenu === 'speed' ? 'none' : 'speed')}
                      aria-label="Playback speed"
                      className="h-9 w-9 rounded-full flex items-center justify-center hover:bg-white/15 transition-colors"
                    >
                      <SlidersHorizontal className="h-4 w-4" />
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Center Transport Controls */}
            {!errorText && (
              <div className="flex items-center justify-center gap-7 pointer-events-auto">
                <button
                  onClick={() => seekBy(-10)}
                  aria-label="Rewind 10 seconds"
                  className="h-11 w-11 rounded-full bg-black/45 flex items-center justify-center hover:bg-black/70 transition-colors"
                >
                  <RotateCcw className="h-5 w-5" />
                </button>
                <button
                  onClick={togglePlay}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="h-14 w-14 rounded-full bg-black/60 flex items-center justify-center hover:bg-black/80 transition-colors"
                >
                  {isPlaying ? <Pause className="h-7 w-7 fill-white" /> : <Play className="h-7 w-7 fill-white ml-0.5" />}
                </button>
                <button
                  onClick={() => seekBy(10)}
                  aria-label="Forward 10 seconds"
                  className="h-11 w-11 rounded-full bg-black/45 flex items-center justify-center hover:bg-black/70 transition-colors"
                >
                  <RotateCw className="h-5 w-5" />
                </button>
              </div>
            )}

            {/* Bottom Scrubber & Next Episode */}
            <div className="px-3 pb-3 pt-2 pointer-events-auto space-y-2">
              <div className="flex items-center justify-between text-[11px] text-white/85 tabular-nums">
                <span>
                  {formatTimeSec(currentTime)} <span className="text-white/50">/ {formatTimeSec(duration)}</span>
                </span>
                <div className="flex items-center gap-2">
                  {hasNextEpisode && (
                    <button
                      onClick={onNextEpisode}
                      className="flex items-center gap-1 px-2.5 py-1 rounded bg-white/15 hover:bg-white/25 text-[11px] font-medium whitespace-nowrap transition-colors"
                      title={nextEpisodeTitle}
                    >
                      <SkipForward className="h-3.5 w-3.5" />
                      Next ep
                    </button>
                  )}
                  <span className="text-white/65">{speed}×</span>
                  <button
                    onClick={toggleFullscreen}
                    aria-label="Toggle fullscreen"
                    className="h-7 w-7 flex items-center justify-center rounded hover:bg-white/15 transition-colors"
                  >
                    {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="relative h-5 flex items-center">
                <div className="w-full h-1 rounded-full bg-white/25 overflow-hidden">
                  <div className="h-full bg-[#FF0033]" style={{ width: `${progressPct}%` }} />
                </div>
                <input
                  type="range"
                  min={0}
                  max={duration || 1}
                  step={0.5}
                  value={Math.min(currentTime, duration || 1)}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (videoRef.current) videoRef.current.currentTime = val;
                    setCurrentTime(val);
                  }}
                  aria-label="Seek timeline"
                  className="absolute inset-0 w-full opacity-0 cursor-pointer"
                />
              </div>
            </div>
          </div>
        )}

        {/* Graceful Error Card (Never Crashes Host) */}
        {errorText && (
          <div className="absolute inset-0 flex items-center justify-center p-5 bg-black/80 pointer-events-auto">
            <div className="w-full max-w-[320px] rounded-xl bg-[#1F1F1F] border border-white/10 p-4 space-y-3 text-left">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="h-5 w-5 text-[#FF4E45] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold">Stream unavailable in preview</p>
                  <p className="text-xs text-white/70 leading-relaxed">{errorText}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  onClick={copyStreamUrl}
                  className="flex-1 h-9 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                >
                  {copiedUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedUrl ? 'Copied' : 'Copy HTTP link'}
                </button>
                <button
                  onClick={onClose}
                  className="h-9 px-3.5 rounded-lg bg-[#FF0033] hover:bg-[#E0002D] text-xs font-medium text-white transition-colors"
                >
                  Back
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Sheet Submenus (Settings / Speed / Subtitles / Audio) */}
      {activeMenu !== 'none' && (
        <div className="border-t border-white/10 bg-[#181818] max-h-[45%] overflow-y-auto thin-scrollbar p-3 space-y-2 animate-sheet-up">
          {activeMenu === 'settings' && (
            <>
              <p className="text-xs font-semibold text-white/80 px-1">Player settings (YouTube Gear)</p>
              <button
                onClick={() => setActiveMenu('subs')}
                className="w-full px-2.5 py-2.5 rounded-lg hover:bg-white/8 text-xs flex items-center justify-between"
              >
                <span className="flex items-center gap-2.5">
                  <Subtitles className="h-4 w-4 text-white/75" />
                  <span>Captions</span>
                </span>
                <span className="flex items-center gap-1 text-white/55">
                  {selectedSubId === 'off' ? 'Off' : 'Addon track'}
                  <ChevronRight className="h-3.5 w-3.5" />
                </span>
              </button>
              <button
                onClick={() => setActiveMenu('speed')}
                className="w-full px-2.5 py-2.5 rounded-lg hover:bg-white/8 text-xs flex items-center justify-between"
              >
                <span className="flex items-center gap-2.5">
                  <SlidersHorizontal className="h-4 w-4 text-white/75" />
                  <span>Playback speed</span>
                </span>
                <span className="flex items-center gap-1 text-white/55 tabular-nums">
                  {speed === 1 ? 'Normal' : `${speed}×`}
                  <ChevronRight className="h-3.5 w-3.5" />
                </span>
              </button>
              <button
                onClick={() => setActiveMenu('audio')}
                className="w-full px-2.5 py-2.5 rounded-lg hover:bg-white/8 text-xs flex items-center justify-between"
              >
                <span className="flex items-center gap-2.5">
                  <AudioLines className="h-4 w-4 text-white/75" />
                  <span>Audio track</span>
                </span>
                <span className="flex items-center gap-1 text-white/55">
                  {audioTracks.length > 0 ? `${audioTracks.length} tracks` : 'Default'}
                  <ChevronRight className="h-3.5 w-3.5" />
                </span>
              </button>
            </>
          )}

          {activeMenu === 'speed' && (
            <>
              <p className="text-xs font-semibold text-white/80 px-1">Playback speed</p>
              <div className="grid grid-cols-3 gap-1.5">
                {SPEED_OPTIONS.map((opt) => (
                  <button
                    key={opt}
                    onClick={() => changeSpeed(opt)}
                    className={`h-9 rounded-lg text-xs font-medium tabular-nums transition-colors ${
                      speed === opt ? 'bg-[#FF0033] text-white' : 'bg-white/8 text-white/85 hover:bg-white/15'
                    }`}
                  >
                    {opt}×
                  </button>
                ))}
              </div>
            </>
          )}

          {activeMenu === 'subs' && (
            <>
              <div className="flex items-center justify-between px-1">
                <p className="text-xs font-semibold text-white/80">Subtitles</p>
                {(subtitlesLoading || subLoadingOne) && (
                  <span className="text-[11px] text-white/50">Loading...</span>
                )}
              </div>
              {subError && <p className="text-[11px] text-[#FF6B63] px-1">{subError}</p>}
              <button
                onClick={() => selectSubtitle(null)}
                className={`w-full text-left px-2.5 py-2 rounded-lg text-xs flex items-center justify-between ${
                  selectedSubId === 'off' ? 'bg-white/15 font-medium' : 'hover:bg-white/8'
                }`}
              >
                <span>Off</span>
                {selectedSubId === 'off' && <Check className="h-3.5 w-3.5 text-[#FF0033]" />}
              </button>
              {addonSubtitles.length === 0 && !subtitlesLoading && (
                <p className="text-[11px] text-white/55 px-2.5 py-2 leading-relaxed">
                  No addon subtitles returned yet. Install a subtitle addon (such as OpenSubtitles v3) to browse tracks by language.
                </p>
              )}
              {addonSubtitles.slice(0, 20).map((sub) => (
                <button
                  key={sub.id}
                  onClick={() => selectSubtitle(sub)}
                  className={`w-full text-left px-2.5 py-2 rounded-lg text-xs flex items-center justify-between ${
                    selectedSubId === sub.id ? 'bg-white/15 font-medium' : 'hover:bg-white/8'
                  }`}
                >
                  <span>
                    {sub.lang} <span className="text-white/50">· {sub.addonName}</span>
                  </span>
                  {selectedSubId === sub.id && <Check className="h-3.5 w-3.5 text-[#FF0033]" />}
                </button>
              ))}
            </>
          )}

          {activeMenu === 'audio' && (
            <>
              <p className="text-xs font-semibold text-white/80 px-1">Audio tracks</p>
              {audioTracks.length === 0 ? (
                <p className="text-[11px] text-white/60 px-2.5 py-2 leading-relaxed">
                  Default track active. On Android 12, the patched Media3 ExoPlayer detects and switches all embedded multi-language audio tracks (AAC, EAC3, AC3, Opus) directly.
                </p>
              ) : (
                audioTracks.map((track, idx) => (
                  <button
                    key={track.id || idx}
                    onClick={() => selectAudioTrack(idx)}
                    className={`w-full text-left px-2.5 py-2 rounded-lg text-xs flex items-center justify-between ${
                      selectedAudioIdx === idx ? 'bg-white/15 font-medium' : 'hover:bg-white/8'
                    }`}
                  >
                    <span>{track.label || track.language || `Track ${idx + 1}`}</span>
                    {selectedAudioIdx === idx && <Check className="h-3.5 w-3.5 text-[#FF0033]" />}
                  </button>
                ))
              )}
            </>
          )}
        </div>
      )}

      {/* Below-player metadata strip */}
      <div className="px-3 py-2.5 bg-[#0F0F0F] border-t border-white/10 flex items-center justify-between gap-2 text-[11px] text-white/65">
        <span className="truncate">
          {hostPlayerReuse ? 'YT Player · CC → Addon Subs' : 'Media3 Fallback'} · {stream.sourceLabel}
          {stream.sizeLabel ? ` · ${stream.sizeLabel}` : ''}
        </span>
        <span className="shrink-0 tabular-nums">Progress saved locally</span>
      </div>
    </div>
  );
}
