import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Film,
  Home,
  Info,
  Library,
  Loader2,
  Play,
  Plus,
  Puzzle,
  Search,
  SlidersHorizontal,
  Trash2,
  Tv,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  addonSupportsResource,
  catalogSupportsExtra,
  extractYear,
  fetchAddonManifest,
  fetchCatalog,
  fetchMetaFromAddons,
  fetchStreamsFromAddons,
  fetchSubtitlesFromAddons,
  formatTimeSec,
  getCatalogGenreOptions,
  PUBLIC_SUGGESTED_ADDONS,
  redactManifestUrl,
} from '../lib/stremioClient';
import { loadNuvioLayout, saveNuvioLayout } from '../lib/storage';
import type {
  InstalledAddon,
  LibraryEntry,
  NuvioLayoutPrefs,
  PatchConfig,
  ResolvedHttpStream,
  StremioCatalogDef,
  StremioMetaDetail,
  StremioMetaPreview,
  StremioSubtitleTrack,
  StremioVideoEpisode,
  WatchProgressEntry,
} from '../types/stremio';
import { YouTubePlayerOverlay } from './YouTubePlayerOverlay';

interface MobilePreviewProps {
  addons: InstalledAddon[];
  onAddonsChange: (next: InstalledAddon[]) => void;
  library: LibraryEntry[];
  onLibraryChange: (next: LibraryEntry[]) => void;
  progressList: WatchProgressEntry[];
  onProgressChange: (next: WatchProgressEntry[]) => void;
  watchedIds: Record<string, boolean>;
  onWatchedChange: (next: Record<string, boolean>) => void;
  patchConfig: PatchConfig;
  theme: 'dark' | 'light';
}

type HostView = 'youtube-home' | 'youtube-you' | 'stremio';
type StremioTab = 'home' | 'search' | 'library' | 'addons';

interface CatalogRowState {
  key: string;
  title: string;
  type: string;
  addonName: string;
  items: StremioMetaPreview[];
  loading: boolean;
  error?: string;
}

function PosterImage({
  src,
  alt,
  className,
}: {
  src?: string;
  alt: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center p-2 text-center bg-neutral-200 dark:bg-[#212121] text-neutral-500 dark:text-neutral-400 ${
          className ?? ''
        }`}
      >
        <Film className="h-5 w-5 mb-1.5 opacity-60" />
        <span className="text-[10px] font-medium leading-tight line-clamp-3">{alt}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`object-cover bg-neutral-200 dark:bg-[#212121] ${className ?? ''}`}
    />
  );
}

export function MobilePreview({
  addons,
  onAddonsChange,
  library,
  onLibraryChange,
  progressList,
  onProgressChange,
  watchedIds,
  onWatchedChange,
  patchConfig,
  theme,
}: MobilePreviewProps) {
  const [hostView, setHostView] = useState<HostView>('stremio');
  const [stremioTab, setStremioTab] = useState<StremioTab>('home');

  // NuvioMobile-Enhanced home layout preferences
  const [layoutPrefs, setLayoutPrefs] = useState<NuvioLayoutPrefs>(() => loadNuvioLayout());
  const [showLayoutSheet, setShowLayoutSheet] = useState(false);
  const [heroIndex, setHeroIndex] = useState(0);
  const [heroMuted, setHeroMuted] = useState(() => !loadNuvioLayout().heroStartWithSound);

  // Filtering & catalogs
  const [typeFilter, setTypeFilter] = useState<'all' | 'movie' | 'series'>('all');
  const [genreFilter, setGenreFilter] = useState<string>('All');
  const [catalogRows, setCatalogRows] = useState<CatalogRowState[]>([]);

  // Search
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<StremioMetaPreview[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchErrors, setSearchErrors] = useState<string[]>([]);
  const [searchSubmitted, setSearchSubmitted] = useState(false);

  // Addons install state
  const [manifestInput, setManifestInput] = useState('');
  const [installingAddon, setInstallingAddon] = useState(false);
  const [addonInstallError, setAddonInstallError] = useState<string | null>(null);
  const [revealedUrls, setRevealedUrls] = useState<Record<string, boolean>>({});

  // Details & Streams
  const [selectedPreview, setSelectedPreview] = useState<StremioMetaPreview | null>(null);
  const [metaDetail, setMetaDetail] = useState<StremioMetaDetail | null>(null);
  const [metaLoading, setMetaLoading] = useState(false);
  const [metaErrors, setMetaErrors] = useState<string[]>([]);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);

  const [streamSheetTarget, setStreamSheetTarget] = useState<{
    videoId: string;
    label: string;
    season?: number;
    episode?: number;
  } | null>(null);
  const [streams, setStreams] = useState<ResolvedHttpStream[]>([]);
  const [skippedTorrents, setSkippedTorrents] = useState(0);
  const [streamErrors, setStreamErrors] = useState<{ addonName: string; message: string }[]>([]);
  const [streamsLoading, setStreamsLoading] = useState(false);

  // Player overlay
  const [activePlayback, setActivePlayback] = useState<{
    stream: ResolvedHttpStream;
    videoId: string;
    title: string;
    subtitleLabel?: string;
    season?: number;
    episode?: number;
    initialPos: number;
  } | null>(null);
  const [addonSubtitles, setAddonSubtitles] = useState<StremioSubtitleTrack[]>([]);
  const [subtitlesLoading, setSubtitlesLoading] = useState(false);

  useEffect(() => {
    saveNuvioLayout(layoutPrefs);
  }, [layoutPrefs]);

  // Derive available catalogs & genre options from installed addons
  const allCatalogs = useMemo(() => {
    const out: { addon: InstalledAddon; catalog: StremioCatalogDef }[] = [];
    for (const addon of addons) {
      for (const cat of addon.manifest.catalogs ?? []) {
        if (cat.type === 'movie' || cat.type === 'series') {
          const isSearchOnly = cat.extra?.some((e) => e.name === 'search' && e.isRequired);
          if (!isSearchOnly) out.push({ addon, catalog: cat });
        }
      }
    }
    return out;
  }, [addons]);

  const availableGenres = useMemo(() => {
    const set = new Set<string>();
    for (const { catalog } of allCatalogs) {
      if (typeFilter !== 'all' && catalog.type !== typeFilter) continue;
      for (const opt of getCatalogGenreOptions(catalog)) {
        set.add(opt);
      }
    }
    return ['All', ...Array.from(set).slice(0, 14)];
  }, [allCatalogs, typeFilter]);

  useEffect(() => {
    if (!availableGenres.includes(genreFilter)) {
      setGenreFilter('All');
    }
  }, [availableGenres, genreFilter]);

  // Fetch catalog rows whenever addons, typeFilter, or genreFilter change
  useEffect(() => {
    let cancelled = false;
    const filtered = allCatalogs.filter(({ catalog }) => {
      if (typeFilter !== 'all' && catalog.type !== typeFilter) return false;
      if (genreFilter !== 'All') {
        const opts = getCatalogGenreOptions(catalog);
        if (!opts.includes(genreFilter)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      setCatalogRows([]);
      return;
    }

    const capped = filtered.slice(0, 6);
    setCatalogRows(
      capped.map(({ addon, catalog }) => ({
        key: `${addon.manifest.id}:${catalog.type}:${catalog.id}`,
        title: catalog.name ? `${catalog.name}` : `${catalog.type === 'series' ? 'Series' : 'Movies'}`,
        type: catalog.type,
        addonName: addon.manifest.name,
        items: [],
        loading: true,
      }))
    );

    capped.forEach(({ addon, catalog }) => {
      const key = `${addon.manifest.id}:${catalog.type}:${catalog.id}`;
      fetchCatalog(addon, catalog, {
        genre: genreFilter !== 'All' ? genreFilter : undefined,
      })
        .then((items) => {
          if (cancelled) return;
          setCatalogRows((prev) =>
            prev.map((row) =>
              row.key === key ? { ...row, items: items.slice(0, 18), loading: false } : row
            )
          );
        })
        .catch((err) => {
          if (cancelled) return;
          setCatalogRows((prev) =>
            prev.map((row) =>
              row.key === key
                ? {
                    ...row,
                    loading: false,
                    error: err instanceof Error ? err.message : 'Addon catalog unavailable.',
                  }
                : row
            )
          );
        });
    });

    return () => {
      cancelled = true;
    };
  }, [allCatalogs, typeFilter, genreFilter]);

  // NuvioMobile-Enhanced behavior: auto-hide empty or still-loading catalog shelves
  const visibleCatalogRows = useMemo(
    () => catalogRows.filter((r) => !r.loading && (r.items.length > 0 || Boolean(r.error))),
    [catalogRows]
  );
  const anyCatalogLoading = catalogRows.some((r) => r.loading);

  // Build featured hero slides from loaded addon catalog items
  const heroItems = useMemo(() => {
    const seen = new Set<string>();
    const list: StremioMetaPreview[] = [];
    for (const row of visibleCatalogRows) {
      for (const item of row.items) {
        const key = `${item.type}:${item.id}`;
        if (!seen.has(key) && (item.background || item.poster)) {
          seen.add(key);
          list.push(item);
        }
        if (list.length >= 6) return list;
      }
    }
    return list;
  }, [visibleCatalogRows]);

  useEffect(() => {
    if (heroIndex >= heroItems.length) {
      setHeroIndex(0);
    }
  }, [heroItems.length, heroIndex]);

  // NuvioMobile-Enhanced rule: auto-advance hero carousel ONLY when trailer autoplay is OFF
  useEffect(() => {
    if (
      hostView !== 'stremio' ||
      stremioTab !== 'home' ||
      selectedPreview ||
      heroItems.length <= 1 ||
      layoutPrefs.heroTrailerAutoplay
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setHeroIndex((idx) => (idx + 1) % heroItems.length);
    }, 6500);
    return () => window.clearInterval(timer);
  }, [hostView, stremioTab, selectedPreview, heroItems.length, layoutPrefs.heroTrailerAutoplay]);

  const activeHero = heroItems[heroIndex] ?? null;

  const installAddon = async (urlToInstall: string) => {
    setAddonInstallError(null);
    setInstallingAddon(true);
    try {
      const installed = await fetchAddonManifest(urlToInstall);
      const exists = addons.some((a) => a.manifestUrl === installed.manifestUrl);
      const next = exists
        ? addons.map((a) => (a.manifestUrl === installed.manifestUrl ? installed : a))
        : [...addons, installed];
      onAddonsChange(next);
      setManifestInput('');
    } catch (err) {
      setAddonInstallError(err instanceof Error ? err.message : 'Failed to install addon.');
    } finally {
      setInstallingAddon(false);
    }
  };

  const removeAddon = (manifestUrl: string) => {
    onAddonsChange(addons.filter((a) => a.manifestUrl !== manifestUrl));
  };

  const runSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    setSearchLoading(true);
    setSearchSubmitted(true);
    setSearchErrors([]);
    setSearchResults([]);

    const searchable: { addon: InstalledAddon; catalog: StremioCatalogDef }[] = [];
    for (const addon of addons) {
      for (const cat of addon.manifest.catalogs ?? []) {
        if (
          (cat.type === 'movie' || cat.type === 'series') &&
          catalogSupportsExtra(cat, 'search')
        ) {
          searchable.push({ addon, catalog: cat });
        }
      }
    }

    if (searchable.length === 0) {
      setSearchLoading(false);
      setSearchErrors(['No installed addon supports search. Add Cinemeta or a catalog addon.']);
      return;
    }

    const seen = new Set<string>();
    const combined: StremioMetaPreview[] = [];
    const errs: string[] = [];

    await Promise.all(
      searchable.slice(0, 6).map(async ({ addon, catalog }) => {
        try {
          const items = await fetchCatalog(addon, catalog, { search: q });
          for (const item of items) {
            const key = `${item.type}:${item.id}`;
            if (!seen.has(key)) {
              seen.add(key);
              combined.push(item);
            }
          }
        } catch (err) {
          errs.push(`${addon.manifest.name}: ${err instanceof Error ? err.message : 'Search failed'}`);
        }
      })
    );

    setSearchResults(combined);
    setSearchErrors(errs);
    setSearchLoading(false);
  };

  const openDetails = async (item: StremioMetaPreview, autoStreams = false) => {
    setSelectedPreview(item);
    setMetaDetail(null);
    setMetaErrors([]);
    setStreamSheetTarget(null);
    setMetaLoading(true);

    const { meta, errors } = await fetchMetaFromAddons(addons, item.type, item.id);
    setMetaLoading(false);
    setMetaErrors(errors);
    if (meta) {
      setMetaDetail(meta);
      const seasons = Array.from(
        new Set((meta.videos ?? []).map((v) => v.season ?? 1).filter((s) => s >= 0))
      ).sort((a, b) => a - b);
      setSelectedSeason(seasons.includes(1) ? 1 : seasons[0] ?? 1);
      if (autoStreams && meta.type === 'movie') {
        openStreamPickerFor(item, meta.id, meta.name);
      }
    } else if (autoStreams && item.type === 'movie') {
      openStreamPickerFor(item, item.id, item.name);
    }
  };

  const openStreamPickerFor = async (
    targetItem: StremioMetaPreview,
    videoId: string,
    label: string,
    season?: number,
    episode?: number
  ) => {
    setStreamSheetTarget({ videoId, label, season, episode });
    setStreams([]);
    setSkippedTorrents(0);
    setStreamErrors([]);
    setStreamsLoading(true);

    const result = await fetchStreamsFromAddons(addons, targetItem.type, videoId);
    setStreams(result.streams);
    setSkippedTorrents(result.skippedNonHttpCount);
    setStreamErrors(result.addonErrors);
    setStreamsLoading(false);
  };

  const openStreamPicker = (
    videoId: string,
    label: string,
    season?: number,
    episode?: number
  ) => {
    if (!selectedPreview) return;
    openStreamPickerFor(selectedPreview, videoId, label, season, episode);
  };

  const startPlayback = async (stream: ResolvedHttpStream) => {
    if (!selectedPreview || !streamSheetTarget) return;
    const saved = progressList.find((p) => p.videoId === streamSheetTarget.videoId);
    setActivePlayback({
      stream,
      videoId: streamSheetTarget.videoId,
      title: selectedPreview.name,
      subtitleLabel: streamSheetTarget.label !== selectedPreview.name ? streamSheetTarget.label : undefined,
      season: streamSheetTarget.season,
      episode: streamSheetTarget.episode,
      initialPos: saved?.positionSec ?? 0,
    });
    setSubtitlesLoading(true);
    setAddonSubtitles([]);
    const subs = await fetchSubtitlesFromAddons(addons, selectedPreview.type, streamSheetTarget.videoId);
    setAddonSubtitles(subs.tracks);
    setSubtitlesLoading(false);
  };

  const handleSaveProgress = (pos: number, dur: number) => {
    if (!activePlayback || !selectedPreview) return;
    const entry: WatchProgressEntry = {
      metaId: selectedPreview.id,
      videoId: activePlayback.videoId,
      type: selectedPreview.type,
      name: selectedPreview.name,
      poster: selectedPreview.poster,
      episodeLabel: activePlayback.subtitleLabel,
      season: activePlayback.season,
      episode: activePlayback.episode,
      positionSec: pos,
      durationSec: dur,
      updatedAt: Date.now(),
      lastStreamUrl: activePlayback.stream.url,
      lastStreamTitle: activePlayback.stream.title,
    };
    const filtered = progressList.filter((p) => p.videoId !== entry.videoId);
    onProgressChange(pos > 2 ? [entry, ...filtered].slice(0, 20) : filtered);
  };

  const toggleWatched = (videoId: string) => {
    onWatchedChange({
      ...watchedIds,
      [videoId]: !watchedIds[videoId],
    });
  };

  const toggleSaved = (meta: StremioMetaPreview) => {
    const exists = library.some((e) => e.id === meta.id && e.type === meta.type);
    if (exists) {
      onLibraryChange(library.filter((e) => !(e.id === meta.id && e.type === meta.type)));
    } else {
      onLibraryChange([
        {
          id: meta.id,
          type: meta.type,
          name: meta.name,
          poster: meta.poster,
          year: extractYear(meta.releaseInfo, meta.year),
          imdbRating: meta.imdbRating ? String(meta.imdbRating) : undefined,
          savedAt: Date.now(),
        },
        ...library,
      ]);
    }
  };

  const activeMeta = metaDetail ?? selectedPreview;
  const seasonList = useMemo(() => {
    const eps = metaDetail?.videos ?? [];
    return Array.from(new Set(eps.map((v) => v.season ?? 1).filter((s) => s >= 0))).sort(
      (a, b) => a - b
    );
  }, [metaDetail]);

  const seasonEpisodes = useMemo<StremioVideoEpisode[]>(() => {
    return (metaDetail?.videos ?? [])
      .filter((v) => (v.season ?? 1) === selectedSeason)
      .sort((a, b) => (a.episode ?? a.number ?? 0) - (b.episode ?? b.number ?? 0));
  }, [metaDetail, selectedSeason]);

  const findNextEpisode = (): StremioVideoEpisode | null => {
    if (!activePlayback || !metaDetail?.videos?.length) return null;
    const sorted = [...metaDetail.videos].sort((a, b) => {
      const sa = a.season ?? 1;
      const sb = b.season ?? 1;
      if (sa !== sb) return sa - sb;
      return (a.episode ?? a.number ?? 0) - (b.episode ?? b.number ?? 0);
    });
    const idx = sorted.findIndex((v) => v.id === activePlayback.videoId);
    return idx >= 0 && idx < sorted.length - 1 ? sorted[idx + 1] : null;
  };

  const nextEpisode = findNextEpisode();
  const hasStreamAddon = addons.some((a) => addonSupportsResource(a.manifest, 'stream'));
  const isSaved = activeMeta ? library.some((l) => l.id === activeMeta.id) : false;
  const isHeroSaved = activeHero ? library.some((l) => l.id === activeHero.id) : false;

  const isNuvioFullHero =
    hostView === 'stremio' &&
    stremioTab === 'home' &&
    !selectedPreview &&
    (Boolean(activeHero) || addons.length === 0);

  return (
    <div
      className={`relative mx-auto w-full max-w-[390px] rounded-[36px] border-[8px] border-neutral-900 dark:border-[#242424] bg-white dark:bg-[#0F0F0F] shadow-2xl overflow-hidden flex flex-col h-[780px] ${
        theme === 'dark' ? 'text-[#F1F1F1]' : 'text-[#0F0F0F]'
      }`}
    >
      {/* Android 12 Status Bar */}
      <div
        className={`h-7 px-5 flex items-center justify-between text-[11px] font-medium shrink-0 tabular-nums z-30 ${
          isNuvioFullHero
            ? 'absolute top-0 inset-x-0 bg-gradient-to-b from-black/70 to-transparent text-white'
            : 'bg-white dark:bg-[#0F0F0F] text-neutral-700 dark:text-neutral-300'
        }`}
      >
        <span>9:41</span>
        <div
          className="h-3 w-3 rounded-full bg-neutral-900 dark:bg-neutral-700"
          aria-hidden="true"
        />
        <span>5G · 88%</span>
      </div>

      {/* Main Viewport */}
      <div className="relative flex-1 flex flex-col min-h-0 bg-white dark:bg-[#0F0F0F]">
        {/* TOP HEADER — YouTube Header when on YouTube, Floating Nuvio Bar when on Hero Home */}
        {hostView !== 'stremio' ? (
          <div className="h-12 px-3 flex items-center justify-between gap-2 border-b border-neutral-200 dark:border-white/10 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="h-5 w-7 rounded-[5px] bg-[#FF0033] flex items-center justify-center shrink-0">
                <Play className="h-3 w-3 fill-white text-white ml-0.5" />
              </div>
              <span className="font-display text-[15px] font-bold tracking-tight truncate">
                {hostView === 'youtube-you' ? 'You' : 'YouTube'}
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {patchConfig.placement === 'top-bar' && (
                <button
                  onClick={() => {
                    setHostView('stremio');
                    setStremioTab('home');
                    setSelectedPreview(null);
                  }}
                  aria-label="Open Nuvio / Stremio"
                  className="h-8 px-2.5 rounded-full bg-neutral-100 dark:bg-white/12 hover:bg-[#FF0033] hover:text-white text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Puzzle className="h-3.5 w-3.5" />
                  <span>Nuvio</span>
                </button>
              )}
              <button
                onClick={() => {
                  setHostView('stremio');
                  setStremioTab('search');
                  setSelectedPreview(null);
                }}
                aria-label="Search"
                className="h-9 w-9 rounded-full flex items-center justify-center hover:bg-neutral-100 dark:hover:bg-white/10 transition-colors"
              >
                <Search className="h-4.5 w-4.5" />
              </button>
            </div>
          </div>
        ) : (
          <div
            className={`h-12 px-3 flex items-center justify-between gap-2 shrink-0 z-30 ${
              isNuvioFullHero
                ? 'absolute top-7 inset-x-0 bg-gradient-to-b from-black/55 to-transparent text-white'
                : 'border-b border-neutral-200 dark:border-white/10 bg-white dark:bg-[#0F0F0F]'
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                onClick={() => {
                  if (selectedPreview) {
                    setSelectedPreview(null);
                    setStreamSheetTarget(null);
                  } else {
                    setHostView('youtube-home');
                  }
                }}
                aria-label={selectedPreview ? 'Back' : 'Back to YouTube'}
                className={`h-9 w-9 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                  isNuvioFullHero
                    ? 'hover:bg-white/15'
                    : 'hover:bg-neutral-100 dark:hover:bg-white/10'
                }`}
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <span className="font-display text-[15px] font-bold tracking-tight truncate">
                {selectedPreview
                  ? selectedPreview.name
                  : stremioTab === 'home'
                  ? 'Nuvio'
                  : stremioTab === 'search'
                  ? 'Search'
                  : stremioTab === 'library'
                  ? 'Library'
                  : 'Addons'}
              </span>
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              {!selectedPreview && stremioTab === 'home' && (
                <button
                  onClick={() => setShowLayoutSheet(true)}
                  aria-label="Home layout settings"
                  title="Nuvio Enhanced home layout"
                  className={`h-9 w-9 rounded-full flex items-center justify-center transition-colors ${
                    isNuvioFullHero
                      ? 'hover:bg-white/15'
                      : 'hover:bg-neutral-100 dark:hover:bg-white/10'
                  }`}
                >
                  <SlidersHorizontal className="h-4 w-4" />
                </button>
              )}
              <button
                onClick={() => {
                  setStremioTab('search');
                  setSelectedPreview(null);
                }}
                aria-label="Search addons"
                className={`h-9 w-9 rounded-full flex items-center justify-center transition-colors ${
                  isNuvioFullHero
                    ? 'hover:bg-white/15'
                    : 'hover:bg-neutral-100 dark:hover:bg-white/10'
                }`}
              >
                <Search className="h-4.5 w-4.5" />
              </button>
            </div>
          </div>
        )}

        {/* CONTENT BODY */}
        <div className="flex-1 overflow-y-auto thin-scrollbar min-h-0">
          {/* YOUTUBE HOME (Shows where the Nuvio button lives before tapping it) */}
          {hostView === 'youtube-home' && (
            <div className="p-4 space-y-4">
              <div className="rounded-xl bg-neutral-100 dark:bg-[#1A1A1A] p-4 space-y-2.5">
                <p className="text-sm font-semibold">Tap the Nuvio button inside YouTube</p>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  {patchConfig.placement === 'top-bar'
                    ? 'The Nuvio button sits right beside Search in YouTube’s top bar so official Morphe bottom-bar patches keep working unchanged.'
                    : patchConfig.placement === 'bottom-slot'
                    ? 'The Nuvio button sits inside YouTube’s bottom tab bar (appended after official Morphe Hide/Reorder patches).'
                    : 'The Nuvio row sits inside YouTube’s “You” tab so neither bar is modified.'}
                </p>
                <button
                  onClick={() => {
                    setHostView('stremio');
                    setStremioTab('home');
                  }}
                  className="h-9 px-3.5 rounded-lg bg-[#FF0033] hover:bg-[#E0002D] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                >
                  Open Nuvio Home
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="space-y-3 opacity-60">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="space-y-2">
                    <div className="aspect-video rounded-xl bg-neutral-200 dark:bg-[#212121]" />
                    <div className="flex gap-2.5">
                      <div className="h-8 w-8 rounded-full bg-neutral-200 dark:bg-[#212121] shrink-0" />
                      <div className="space-y-1.5 flex-1">
                        <div className="h-3 w-4/5 rounded bg-neutral-200 dark:bg-[#212121]" />
                        <div className="h-2.5 w-1/2 rounded bg-neutral-200 dark:bg-[#212121]" />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* YOUTUBE "YOU" TAB (Alternative Entry Point) */}
          {hostView === 'youtube-you' && (
            <div className="p-4 space-y-3">
              <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                Library & Patched Entries
              </p>
              <button
                onClick={() => {
                  setHostView('stremio');
                  setStremioTab('home');
                  setSelectedPreview(null);
                }}
                className="w-full p-3.5 rounded-xl bg-neutral-100 dark:bg-[#1E1E1E] hover:bg-neutral-200/70 dark:hover:bg-[#272727] flex items-center justify-between transition-colors text-left"
              >
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 rounded-lg bg-[#FF0033] text-white flex items-center justify-center">
                    <Puzzle className="h-4.5 w-4.5" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold">Nuvio / Stremio</p>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums">
                      {addons.length} addon{addons.length === 1 ? '' : 's'} · {library.length} saved
                    </p>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-neutral-400" />
              </button>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed pt-1">
                In the “You Menu” placement strategy, the patch never modifies YouTube’s bottom navigation bar or top toolbar.
              </p>
            </div>
          )}

          {/* NUVIOMOBILE-ENHANCED HOME / STREMIO SECTION */}
          {hostView === 'stremio' && !selectedPreview && (
            <div className="pb-6">
              {/* HOME TAB — modeled directly on luqmanfadlli/NuvioMobile-Enhanced */}
              {stremioTab === 'home' && (
                <div className="space-y-5">
                  {/* FULL-BLEED HERO CAROUSEL */}
                  {activeHero && (
                    <div className="relative h-[480px] w-full overflow-hidden bg-neutral-950">
                      <PosterImage
                        src={activeHero.background || activeHero.poster}
                        alt={activeHero.name}
                        className={`w-full h-full object-center transition-transform duration-700 ${
                          layoutPrefs.heroTrailerAutoplay ? 'scale-[1.06]' : 'scale-100'
                        }`}
                      />

                      {/* Ambient Scrim fading seamlessly into Light/Dark page canvas */}
                      <div
                        className={`absolute inset-0 ${
                          theme === 'dark'
                            ? 'bg-gradient-to-t from-[#0F0F0F] via-[#0F0F0F]/45 to-black/35'
                            : 'bg-gradient-to-t from-white via-white/40 to-black/40'
                        }`}
                      />

                      {/* Hero Carousel Controls (Prev/Next + Mute Toggle when Trailer Autoplay is enabled) */}
                      <div className="absolute right-3 top-[86px] flex items-center gap-1.5 z-20">
                        {layoutPrefs.heroTrailerAutoplay && (
                          <button
                            onClick={() => setHeroMuted((m) => !m)}
                            aria-label={heroMuted ? 'Unmute trailer preview' : 'Mute trailer preview'}
                            className="h-8 w-8 rounded-full bg-black/50 backdrop-blur-md text-white flex items-center justify-center hover:bg-black/70 transition-colors"
                          >
                            {heroMuted ? (
                              <VolumeX className="h-4 w-4" />
                            ) : (
                              <Volume2 className="h-4 w-4" />
                            )}
                          </button>
                        )}
                        {heroItems.length > 1 && (
                          <>
                            <button
                              onClick={() =>
                                setHeroIndex((i) => (i - 1 + heroItems.length) % heroItems.length)
                              }
                              aria-label="Previous featured title"
                              className="h-8 w-8 rounded-full bg-black/45 backdrop-blur-md text-white flex items-center justify-center hover:bg-black/70 transition-colors"
                            >
                              <ChevronLeft className="h-4 w-4" />
                            </button>
                            <button
                              onClick={() => setHeroIndex((i) => (i + 1) % heroItems.length)}
                              aria-label="Next featured title"
                              className="h-8 w-8 rounded-full bg-black/45 backdrop-blur-md text-white flex items-center justify-center hover:bg-black/70 transition-colors"
                            >
                              <ChevronRight className="h-4 w-4" />
                            </button>
                          </>
                        )}
                      </div>

                      {/* Bottom Hero Title, Metadata & Integrated Quick Actions */}
                      <div className="absolute bottom-0 inset-x-0 px-4 pb-4 space-y-2.5 z-20">
                        {activeHero.logo ? (
                          <img
                            src={activeHero.logo}
                            alt={activeHero.name}
                            referrerPolicy="no-referrer"
                            className="max-h-14 max-w-[230px] object-contain object-left drop-shadow-md"
                          />
                        ) : (
                          <h2 className="font-display text-2xl font-bold leading-tight tracking-tight line-clamp-2">
                            {activeHero.name}
                          </h2>
                        )}

                        <p className="text-[11px] font-medium text-neutral-700 dark:text-neutral-200 tabular-nums">
                          {[
                            activeHero.type === 'series' ? 'Series' : 'Movie',
                            !layoutPrefs.hideReleaseDates
                              ? extractYear(activeHero.releaseInfo, activeHero.year)
                              : '',
                            layoutPrefs.showHeroRatings && activeHero.imdbRating
                              ? `IMDb ${activeHero.imdbRating}`
                              : '',
                            activeHero.genres?.[0] ?? '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>

                        {activeHero.description && (
                          <p className="text-xs text-neutral-700 dark:text-neutral-300 line-clamp-2 leading-relaxed">
                            {activeHero.description}
                          </p>
                        )}

                        {layoutPrefs.heroTrailerAutoplay && (
                          <p className="text-[10px] text-neutral-600 dark:text-neutral-300/80">
                            Carousel auto-advance paused while trailer mode is active
                          </p>
                        )}

                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            onClick={() => openDetails(activeHero, true)}
                            className="flex-1 h-10 rounded-xl bg-neutral-900 text-white dark:bg-white dark:text-[#0F0F0F] text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:opacity-90 transition-opacity"
                          >
                            <Play className="h-3.5 w-3.5 fill-current" />
                            Watch
                          </button>
                          <button
                            onClick={() => toggleSaved(activeHero)}
                            aria-label={isHeroSaved ? 'Remove from library' : 'Save to library'}
                            className={`h-10 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 backdrop-blur-md transition-colors ${
                              isHeroSaved
                                ? 'bg-[#FF0033] text-white'
                                : 'bg-black/15 dark:bg-white/15 hover:bg-black/25 dark:hover:bg-white/25'
                            }`}
                          >
                            <Bookmark className={`h-3.5 w-3.5 ${isHeroSaved ? 'fill-current' : ''}`} />
                            {isHeroSaved ? 'Saved' : 'My list'}
                          </button>
                          <button
                            onClick={() => openDetails(activeHero)}
                            aria-label="More details"
                            className="h-10 w-10 rounded-xl bg-black/15 dark:bg-white/15 hover:bg-black/25 dark:hover:bg-white/25 backdrop-blur-md flex items-center justify-center shrink-0 transition-colors"
                          >
                            <Info className="h-4 w-4" />
                          </button>
                        </div>

                        {/* Carousel Slide Progress Indicators */}
                        {heroItems.length > 1 && (
                          <div className="flex items-center justify-center gap-1.5 pt-1">
                            {heroItems.map((slide, idx) => (
                              <button
                                key={`${slide.type}:${slide.id}`}
                                onClick={() => setHeroIndex(idx)}
                                aria-label={`Go to slide ${idx + 1}`}
                                className={`h-1 rounded-full transition-all ${
                                  idx === heroIndex
                                    ? 'w-6 bg-[#FF0033]'
                                    : 'w-2 bg-neutral-400/50 dark:bg-white/35'
                                }`}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Type & Genre Filters right beneath the Hero */}
                  {addons.length > 0 && (
                    <div className="space-y-2.5 px-3.5">
                      <div className="flex items-center gap-1 p-0.5 rounded-lg bg-neutral-100 dark:bg-[#1E1E1E]">
                        {(
                          [
                            { id: 'all', label: 'All' },
                            { id: 'movie', label: 'Movies' },
                            { id: 'series', label: 'Series' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            onClick={() => setTypeFilter(opt.id)}
                            className={`flex-1 h-7 rounded-md text-[11px] font-medium transition-colors ${
                              typeFilter === opt.id
                                ? 'bg-white dark:bg-[#303030] text-neutral-900 dark:text-white shadow-sm'
                                : 'text-neutral-600 dark:text-neutral-400'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                      {availableGenres.length > 1 && (
                        <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                          {availableGenres.map((genre) => (
                            <button
                              key={genre}
                              onClick={() => setGenreFilter(genre)}
                              className={`px-2.5 h-7 rounded-lg text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                                genreFilter === genre
                                  ? 'bg-[#FF0033] text-white'
                                  : 'bg-neutral-100 dark:bg-[#212121] text-neutral-700 dark:text-neutral-300'
                              }`}
                            >
                              {genre}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Continue Watching Shelf (16:9 Widescreen Modern Streaming Cards) */}
                  {progressList.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="px-3.5 flex items-baseline justify-between">
                        <h3 className="font-display text-[15px] font-bold tracking-tight">
                          Continue watching
                        </h3>
                        <span className="text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums">
                          {progressList.length}
                        </span>
                      </div>
                      <div className="flex gap-3 overflow-x-auto no-scrollbar px-3.5 snap-x snap-mandatory">
                        {progressList.map((entry) => {
                          const pct =
                            entry.durationSec > 0
                              ? Math.min(100, Math.round((entry.positionSec / entry.durationSec) * 100))
                              : 10;
                          return (
                            <button
                              key={entry.videoId}
                              onClick={() =>
                                openDetails({
                                  id: entry.metaId,
                                  type: entry.type,
                                  name: entry.name,
                                  poster: entry.poster,
                                })
                              }
                              className="w-[196px] shrink-0 text-left space-y-1.5 group snap-start"
                            >
                              <div className="relative aspect-video rounded-xl overflow-hidden bg-neutral-900">
                                <PosterImage
                                  src={entry.poster}
                                  alt={entry.name}
                                  className="w-full h-full object-center group-hover:scale-[1.04] transition-transform duration-200"
                                />
                                <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
                                <div className="absolute right-2.5 bottom-3 h-7 w-7 rounded-full bg-white/90 text-[#0F0F0F] flex items-center justify-center shadow-md group-hover:scale-105 transition-transform">
                                  <Play className="h-3 w-3 fill-current ml-0.5" />
                                </div>
                                <div className="absolute bottom-0 inset-x-0 h-1 bg-white/25">
                                  <div className="h-full bg-[#FF0033]" style={{ width: `${pct}%` }} />
                                </div>
                              </div>
                              <div className="space-y-0.5">
                                <p className="text-xs font-semibold truncate">{entry.name}</p>
                                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate tabular-nums">
                                  {entry.type === 'series' ? 'Ready · ' : ''}
                                  {entry.episodeLabel || formatTimeSec(entry.positionSec)}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Cinematic Empty-State Streaming Hero (Zero fake movie data) */}
                  {addons.length === 0 && (
                    <div className="space-y-5">
                      <div className="relative h-[470px] w-full overflow-hidden bg-[#0F0F0F]">
                        <img
                          src="/src/assets/images/streaming_welcome_backdrop_1797921152982.jpg"
                          alt="Cinema atmosphere"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover object-center"
                        />
                        <div
                          className={`absolute inset-0 ${
                            theme === 'dark'
                              ? 'bg-gradient-to-t from-[#0F0F0F] via-[#0F0F0F]/55 to-black/45'
                              : 'bg-gradient-to-t from-white via-white/85 to-black/40'
                          }`}
                        />
                        <div className="absolute bottom-0 inset-x-0 px-4 pb-5 space-y-3 z-20">
                          <p
                            className={`text-[11px] font-medium ${
                              theme === 'dark' ? 'text-white/80' : 'text-neutral-700'
                            }`}
                          >
                            Nuvio · Powered by your Stremio addons
                          </p>
                          <h2
                            className={`font-display text-[26px] font-bold leading-[1.12] tracking-tight text-balance ${
                              theme === 'dark' ? 'text-white' : 'text-neutral-900'
                            }`}
                          >
                            Your streaming home, right inside YouTube
                          </h2>
                          <p
                            className={`text-xs leading-relaxed ${
                              theme === 'dark' ? 'text-neutral-300' : 'text-neutral-700'
                            }`}
                          >
                            Connect your addons to unlock the full-bleed hero carousel, Top 10 ranked rows, 16:9 Continue Watching, and direct HTTP playback.
                          </p>
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              onClick={() => installAddon(PUBLIC_SUGGESTED_ADDONS[0].url)}
                              disabled={installingAddon}
                              className="flex-1 h-10 rounded-xl bg-[#FF0033] hover:bg-[#E0002D] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
                            >
                              {installingAddon ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <Plus className="h-4 w-4" />
                              )}
                              Load Cinemeta
                            </button>
                            <button
                              onClick={() => setStremioTab('addons')}
                              className={`h-10 px-3.5 rounded-xl text-xs font-semibold backdrop-blur-md transition-colors whitespace-nowrap ${
                                theme === 'dark'
                                  ? 'bg-white/15 hover:bg-white/25 text-white'
                                  : 'bg-neutral-900 hover:bg-neutral-800 text-white'
                              }`}
                            >
                              Add manifest
                            </button>
                          </div>
                          {addonInstallError && (
                            <p className="text-[11px] text-[#FF4E45]">{addonInstallError}</p>
                          )}
                        </div>
                      </div>

                      {/* Clean Architecture Preview Strip */}
                      <div className="px-4 grid grid-cols-3 gap-2.5">
                        {[
                          { label: 'Hero banner', sub: 'Live backdrops' },
                          { label: 'Top 10 row', sub: 'Ranked posters' },
                          { label: 'HTTP player', sub: 'Subs & audio' },
                        ].map((card) => (
                          <div
                            key={card.label}
                            className="p-3 rounded-xl bg-neutral-100 dark:bg-[#191919] space-y-0.5"
                          >
                            <p className="text-[11px] font-semibold truncate">{card.label}</p>
                            <p className="text-[10px] text-neutral-500 dark:text-neutral-400 truncate">
                              {card.sub}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Quiet loading state (auto-hides empty shelves just like NuvioMobile-Enhanced) */}
                  {addons.length > 0 && visibleCatalogRows.length === 0 && anyCatalogLoading && (
                    <div className="px-4 py-12 flex items-center justify-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                      <Loader2 className="h-4 w-4 animate-spin text-[#FF0033]" />
                      <span>Loading addon shelves...</span>
                    </div>
                  )}

                  {/* Home Catalog Shelves (First row renders modern Top 10 Ranked Shelf when in carousel mode) */}
                  {visibleCatalogRows.map((row, rowIdx) => {
                    const useGrid = layoutPrefs.shelfRows >= 2;
                    const isTopTenRow = !useGrid && rowIdx === 0 && !row.error && row.items.length >= 3;
                    const visibleItems = useGrid
                      ? row.items.slice(0, layoutPrefs.shelfRows * 3)
                      : isTopTenRow
                      ? row.items.slice(0, 10)
                      : row.items;
                    return (
                      <div key={row.key} className="space-y-2.5">
                        <div className="px-3.5 flex items-baseline justify-between gap-2">
                          <h3 className="font-display text-[15px] font-bold tracking-tight truncate">
                            {isTopTenRow ? `Top 10 · ${row.title}` : row.title}
                          </h3>
                          <span className="text-[10px] text-neutral-500 dark:text-neutral-400 shrink-0">
                            {row.type === 'series' ? 'Series' : 'Movie'} · {row.addonName}
                          </span>
                        </div>

                        {row.error ? (
                          <div className="mx-3.5 p-2.5 rounded-lg bg-neutral-100 dark:bg-[#1E1E1E] text-[11px] text-[#FF4E45] flex items-start gap-2">
                            <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                            <span>{row.error}</span>
                          </div>
                        ) : useGrid ? (
                          <div className="grid grid-cols-3 gap-2.5 px-3.5">
                            {visibleItems.map((item) => (
                              <button
                                key={`${item.type}:${item.id}`}
                                onClick={() => openDetails(item)}
                                className="text-left space-y-1 group"
                              >
                                <div className="aspect-[2/3] rounded-xl overflow-hidden">
                                  <PosterImage
                                    src={item.poster}
                                    alt={item.name}
                                    className="w-full h-full group-hover:scale-[1.03] transition-transform duration-200"
                                  />
                                </div>
                                <p className="text-[11px] font-medium truncate">{item.name}</p>
                                <p className="text-[10px] text-neutral-500 dark:text-neutral-400 truncate tabular-nums">
                                  {[
                                    !layoutPrefs.hideReleaseDates
                                      ? extractYear(item.releaseInfo, item.year)
                                      : '',
                                    layoutPrefs.showHeroRatings && item.imdbRating
                                      ? String(item.imdbRating)
                                      : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </p>
                              </button>
                            ))}
                          </div>
                        ) : isTopTenRow ? (
                          <div className="flex gap-3.5 overflow-x-auto no-scrollbar px-3.5 snap-x snap-mandatory">
                            {visibleItems.map((item, idx) => (
                              <button
                                key={`${item.type}:${item.id}`}
                                onClick={() => openDetails(item)}
                                className="relative flex items-end shrink-0 group snap-start pl-6"
                              >
                                <span
                                  aria-hidden="true"
                                  className="font-display text-[72px] font-extrabold leading-[0.82] tracking-tighter text-neutral-300 dark:text-white/20 select-none tabular-nums absolute left-0 bottom-5 z-0"
                                >
                                  {idx + 1}
                                </span>
                                <div className="relative z-10 w-[108px] space-y-1 text-left">
                                  <div className="aspect-[2/3] rounded-xl overflow-hidden shadow-lg ring-1 ring-black/10 dark:ring-white/10">
                                    <PosterImage
                                      src={item.poster}
                                      alt={item.name}
                                      className="w-full h-full group-hover:scale-[1.04] transition-transform duration-200"
                                    />
                                  </div>
                                  <p className="text-[11px] font-medium truncate">{item.name}</p>
                                </div>
                              </button>
                            ))}
                          </div>
                        ) : (
                          <div className="flex gap-2.5 overflow-x-auto no-scrollbar px-3.5 snap-x snap-mandatory">
                            {visibleItems.map((item) => (
                              <button
                                key={`${item.type}:${item.id}`}
                                onClick={() => openDetails(item)}
                                className="w-[112px] shrink-0 text-left space-y-1 group snap-start"
                              >
                                <div className="aspect-[2/3] rounded-xl overflow-hidden">
                                  <PosterImage
                                    src={item.poster}
                                    alt={item.name}
                                    className="w-full h-full group-hover:scale-[1.03] transition-transform duration-200"
                                  />
                                </div>
                                <p className="text-[11px] font-medium truncate">{item.name}</p>
                                <p className="text-[10px] text-neutral-500 dark:text-neutral-400 truncate tabular-nums">
                                  {[
                                    !layoutPrefs.hideReleaseDates
                                      ? extractYear(item.releaseInfo, item.year)
                                      : '',
                                    layoutPrefs.showHeroRatings && item.imdbRating
                                      ? String(item.imdbRating)
                                      : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </p>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* SEARCH TAB */}
              {stremioTab === 'search' && (
                <div className="p-3.5 space-y-3">
                  <form onSubmit={runSearch} className="flex gap-2">
                    <div className="relative flex-1">
                      <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-400" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search movies or series..."
                        className="w-full h-9 pl-8 pr-3 rounded-lg bg-neutral-100 dark:bg-[#212121] text-xs outline-none focus:ring-1 focus:ring-[#FF0033]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={searchLoading}
                      className="h-9 px-3 rounded-lg bg-[#FF0033] hover:bg-[#E0002D] text-white text-xs font-medium shrink-0 disabled:opacity-60"
                    >
                      {searchLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Go'}
                    </button>
                  </form>

                  {searchErrors.map((msg, i) => (
                    <p key={i} className="text-[11px] text-[#FF4E45] flex items-start gap-1.5">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                      <span>{msg}</span>
                    </p>
                  ))}

                  {!searchLoading && searchSubmitted && searchResults.length === 0 && (
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 text-center py-6">
                      No matching titles returned across your addons.
                    </p>
                  )}

                  <div className="grid grid-cols-3 gap-2.5">
                    {searchResults.map((item) => (
                      <button
                        key={`${item.type}:${item.id}`}
                        onClick={() => openDetails(item)}
                        className="text-left space-y-1"
                      >
                        <div className="aspect-[2/3] rounded-xl overflow-hidden">
                          <PosterImage src={item.poster} alt={item.name} className="w-full h-full" />
                        </div>
                        <p className="text-[11px] font-medium truncate">{item.name}</p>
                        <p className="text-[10px] text-neutral-500 dark:text-neutral-400 truncate">
                          {item.type === 'series' ? 'Series' : 'Movie'}
                          {!layoutPrefs.hideReleaseDates && extractYear(item.releaseInfo, item.year)
                            ? ` · ${extractYear(item.releaseInfo, item.year)}`
                            : ''}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* LIBRARY TAB */}
              {stremioTab === 'library' && (
                <div className="p-3.5 space-y-4">
                  <div className="flex items-baseline justify-between">
                    <h3 className="text-sm font-semibold">Saved library</h3>
                    <span className="text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums">
                      {library.length} item{library.length === 1 ? '' : 's'}
                    </span>
                  </div>

                  {library.length === 0 ? (
                    <div className="py-10 text-center space-y-1.5">
                      <Bookmark className="h-6 w-6 mx-auto text-neutral-400" />
                      <p className="text-xs font-medium">Your library is empty</p>
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                        Tap My list on the hero or any movie/series to keep it here.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-2.5">
                      {library.map((item) => (
                        <button
                          key={`${item.type}:${item.id}`}
                          onClick={() =>
                            openDetails({
                              id: item.id,
                              type: item.type,
                              name: item.name,
                              poster: item.poster,
                              year: item.year,
                              imdbRating: item.imdbRating,
                            })
                          }
                          className="text-left space-y-1"
                        >
                          <div className="aspect-[2/3] rounded-xl overflow-hidden">
                            <PosterImage src={item.poster} alt={item.name} className="w-full h-full" />
                          </div>
                          <p className="text-[11px] font-medium truncate">{item.name}</p>
                          <p className="text-[10px] text-neutral-500 dark:text-neutral-400 truncate">
                            {item.type === 'series' ? 'Series' : 'Movie'}
                            {!layoutPrefs.hideReleaseDates && item.year ? ` · ${item.year}` : ''}
                          </p>
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="pt-2 border-t border-neutral-200 dark:border-white/10 flex items-center justify-between text-[11px] text-neutral-500 dark:text-neutral-400">
                    <span>Watched episodes & movies</span>
                    <span className="tabular-nums font-medium text-neutral-800 dark:text-neutral-200">
                      {Object.values(watchedIds).filter(Boolean).length}
                    </span>
                  </div>
                </div>
              )}

              {/* ADDONS TAB */}
              {stremioTab === 'addons' && (
                <div className="p-3.5 space-y-4">
                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold">Install addon</h3>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        installAddon(manifestInput);
                      }}
                      className="flex gap-2"
                    >
                      <input
                        type="url"
                        value={manifestInput}
                        onChange={(e) => setManifestInput(e.target.value)}
                        placeholder="https://.../manifest.json"
                        className="flex-1 h-9 px-3 rounded-lg bg-neutral-100 dark:bg-[#212121] text-xs outline-none focus:ring-1 focus:ring-[#FF0033] font-mono"
                      />
                      <button
                        type="submit"
                        disabled={installingAddon || !manifestInput.trim()}
                        className="h-9 px-3 rounded-lg bg-[#FF0033] hover:bg-[#E0002D] text-white text-xs font-medium shrink-0 disabled:opacity-50"
                      >
                        {installingAddon ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Add'}
                      </button>
                    </form>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
                      Links stay saved locally and secret keys are masked. The preview proxy never logs manifest URLs.
                    </p>
                    {addonInstallError && (
                      <div className="p-2.5 rounded-lg bg-[#FF0033]/10 text-[#FF4E45] text-[11px] flex items-start gap-2">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        <span>{addonInstallError}</span>
                      </div>
                    )}
                  </div>

                  {/* Quick Official Public Addons */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                      Official public addons
                    </p>
                    {PUBLIC_SUGGESTED_ADDONS.map((sug) => {
                      const already = addons.some((a) => a.manifestUrl === sug.url);
                      return (
                        <div
                          key={sug.url}
                          className="p-2.5 rounded-lg bg-neutral-100 dark:bg-[#1A1A1A] flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold truncate">{sug.name}</p>
                            <p className="text-[10px] text-neutral-500 dark:text-neutral-400 truncate">
                              {sug.role}
                            </p>
                          </div>
                          <button
                            onClick={() => installAddon(sug.url)}
                            disabled={already || installingAddon}
                            className={`h-7 px-2.5 rounded-md text-[11px] font-medium shrink-0 transition-colors ${
                              already
                                ? 'bg-neutral-200 dark:bg-white/10 text-neutral-500 dark:text-neutral-400'
                                : 'bg-neutral-900 text-white dark:bg-white dark:text-[#0F0F0F]'
                            }`}
                          >
                            {already ? 'Added' : 'Install'}
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {/* Installed List */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                      Installed ({addons.length})
                    </p>
                    {addons.length === 0 && (
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 py-2">
                        No addons installed yet.
                      </p>
                    )}
                    {addons.map((addon) => {
                      const isRevealed = Boolean(revealedUrls[addon.manifestUrl]);
                      const resNames = (addon.manifest.resources ?? [])
                        .map((r) => (typeof r === 'string' ? r : r.name))
                        .slice(0, 4)
                        .join(' · ');
                      return (
                        <div
                          key={addon.manifestUrl}
                          className="p-3 rounded-lg border border-neutral-200 dark:border-white/10 space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-semibold truncate">
                                {addon.manifest.name}{' '}
                                <span className="font-normal text-neutral-500 dark:text-neutral-400">
                                  v{addon.manifest.version}
                                </span>
                              </p>
                              <p className="text-[10px] text-neutral-500 dark:text-neutral-400 truncate">
                                {resNames || 'catalog'}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                onClick={() =>
                                  setRevealedUrls((p) => ({
                                    ...p,
                                    [addon.manifestUrl]: !p[addon.manifestUrl],
                                  }))
                                }
                                aria-label="Toggle reveal link"
                                className="h-7 w-7 rounded-md flex items-center justify-center hover:bg-neutral-100 dark:hover:bg-white/10 text-neutral-500"
                              >
                                {isRevealed ? (
                                  <EyeOff className="h-3.5 w-3.5" />
                                ) : (
                                  <Eye className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <button
                                onClick={() => removeAddon(addon.manifestUrl)}
                                aria-label={`Remove ${addon.manifest.name}`}
                                className="h-7 w-7 rounded-md flex items-center justify-center hover:bg-[#FF0033]/15 text-[#FF4E45]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                          <p className="text-[10px] font-mono text-neutral-500 dark:text-neutral-400 break-all">
                            {isRevealed ? addon.manifestUrl : redactManifestUrl(addon.manifestUrl)}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* DETAILS VIEW */}
          {hostView === 'stremio' && selectedPreview && activeMeta && (
            <div className="p-3.5 space-y-4">
              <div className="flex gap-3">
                <div className="w-[100px] aspect-[2/3] rounded-xl overflow-hidden shrink-0">
                  <PosterImage src={activeMeta.poster} alt={activeMeta.name} className="w-full h-full" />
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <h2 className="text-[15px] font-bold leading-snug">{activeMeta.name}</h2>
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums">
                    {[
                      activeMeta.type === 'series' ? 'Series' : 'Movie',
                      !layoutPrefs.hideReleaseDates
                        ? extractYear(activeMeta.releaseInfo, activeMeta.year)
                        : '',
                      activeMeta.imdbRating ? `IMDb ${activeMeta.imdbRating}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {activeMeta.genres && activeMeta.genres.length > 0 && (
                    <p className="text-[11px] text-neutral-600 dark:text-neutral-300">
                      {activeMeta.genres.slice(0, 3).join(' · ')}
                    </p>
                  )}
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      onClick={() => toggleSaved(activeMeta)}
                      className={`h-8 px-2.5 rounded-lg text-[11px] font-medium flex items-center gap-1 transition-colors ${
                        isSaved
                          ? 'bg-neutral-900 text-white dark:bg-white dark:text-[#0F0F0F]'
                          : 'bg-neutral-100 dark:bg-[#212121] text-neutral-800 dark:text-neutral-200'
                      }`}
                    >
                      <Bookmark className={`h-3.5 w-3.5 ${isSaved ? 'fill-current' : ''}`} />
                      {isSaved ? 'Saved' : 'Save'}
                    </button>
                    {activeMeta.type === 'movie' && (
                      <button
                        onClick={() => toggleWatched(activeMeta.id)}
                        className="h-8 px-2.5 rounded-lg bg-neutral-100 dark:bg-[#212121] text-[11px] font-medium flex items-center gap-1"
                      >
                        <Check
                          className={`h-3.5 w-3.5 ${
                            watchedIds[activeMeta.id] ? 'text-[#FF0033]' : 'opacity-40'
                          }`}
                        />
                        {watchedIds[activeMeta.id] ? 'Watched' : 'Mark'}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {metaLoading && (
                <div className="flex items-center gap-2 text-xs text-neutral-500">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Loading full details...</span>
                </div>
              )}

              {metaErrors.length > 0 && (
                <p className="text-[11px] text-[#FF4E45]">{metaErrors[0]}</p>
              )}

              {activeMeta.description && (
                <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
                  {activeMeta.description}
                </p>
              )}

              {activeMeta.cast && activeMeta.cast.length > 0 && (
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
                  <span className="font-medium text-neutral-800 dark:text-neutral-200">Cast: </span>
                  {activeMeta.cast.slice(0, 5).join(', ')}
                </p>
              )}

              {activeMeta.type === 'movie' && (
                <button
                  onClick={() => openStreamPicker(activeMeta.id, activeMeta.name)}
                  className="w-full h-10 rounded-xl bg-[#FF0033] hover:bg-[#E0002D] text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Play className="h-3.5 w-3.5 fill-white" />
                  Find HTTP streams
                </button>
              )}

              {activeMeta.type === 'series' && seasonList.length > 0 && (
                <div className="space-y-2.5 pt-1">
                  <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
                    {seasonList.map((s) => (
                      <button
                        key={s}
                        onClick={() => setSelectedSeason(s)}
                        className={`h-7 px-3 rounded-lg text-[11px] font-medium whitespace-nowrap shrink-0 ${
                          selectedSeason === s
                            ? 'bg-neutral-900 text-white dark:bg-white dark:text-[#0F0F0F]'
                            : 'bg-neutral-100 dark:bg-[#212121] text-neutral-600 dark:text-neutral-300'
                        }`}
                      >
                        {s === 0 ? 'Specials' : `Season ${s}`}
                      </button>
                    ))}
                  </div>
                  <div className="divide-y divide-neutral-200 dark:divide-white/10">
                    {seasonEpisodes.map((ep) => {
                      const epNum = ep.episode ?? ep.number ?? 0;
                      const epTitle = ep.title || ep.name || `Episode ${epNum}`;
                      const isWatched = Boolean(watchedIds[ep.id]);
                      const prog = progressList.find((p) => p.videoId === ep.id);
                      return (
                        <div key={ep.id} className="py-2.5 flex items-center justify-between gap-2">
                          <button
                            onClick={() =>
                              openStreamPicker(
                                ep.id,
                                `S${selectedSeason}E${epNum} · ${epTitle}`,
                                selectedSeason,
                                epNum
                              )
                            }
                            className="flex-1 min-w-0 text-left space-y-0.5"
                          >
                            <p className="text-xs font-medium truncate">
                              {epNum}. {epTitle}
                            </p>
                            {prog && (
                              <p className="text-[10px] text-[#FF0033] tabular-nums">
                                Resume at {formatTimeSec(prog.positionSec)}
                              </p>
                            )}
                          </button>
                          <button
                            onClick={() => toggleWatched(ep.id)}
                            aria-label="Toggle episode watched"
                            className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                              isWatched
                                ? 'bg-[#FF0033]/15 text-[#FF0033]'
                                : 'bg-neutral-100 dark:bg-[#212121] text-neutral-400'
                            }`}
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* NuvioMobile-Enhanced Layout Settings Bottom Sheet */}
        {showLayoutSheet && (
          <div className="absolute inset-0 z-40 flex flex-col justify-end bg-black/55">
            <div className="rounded-t-2xl bg-white dark:bg-[#1A1A1A] p-4 space-y-4 animate-sheet-up">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold">Home layout</p>
                <button
                  onClick={() => setShowLayoutSheet(false)}
                  aria-label="Close layout settings"
                  className="h-8 w-8 rounded-full flex items-center justify-center hover:bg-neutral-100 dark:hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                  Shelf rows per catalog (1–4)
                </p>
                <div className="grid grid-cols-4 gap-1.5">
                  {([1, 2, 3, 4] as const).map((n) => (
                    <button
                      key={n}
                      onClick={() => setLayoutPrefs((p) => ({ ...p, shelfRows: n }))}
                      className={`h-9 rounded-lg text-xs font-semibold tabular-nums transition-colors ${
                        layoutPrefs.shelfRows === n
                          ? 'bg-[#FF0033] text-white'
                          : 'bg-neutral-100 dark:bg-[#262626]'
                      }`}
                    >
                      {n} row{n === 1 ? '' : 's'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5 text-xs">
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span>Show hero ratings</span>
                  <input
                    type="checkbox"
                    checked={layoutPrefs.showHeroRatings}
                    onChange={(e) =>
                      setLayoutPrefs((p) => ({ ...p, showHeroRatings: e.target.checked }))
                    }
                    className="accent-[#FF0033] h-4 w-4"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span>Hide release dates</span>
                  <input
                    type="checkbox"
                    checked={layoutPrefs.hideReleaseDates}
                    onChange={(e) =>
                      setLayoutPrefs((p) => ({ ...p, hideReleaseDates: e.target.checked }))
                    }
                    className="accent-[#FF0033] h-4 w-4"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span>Hero trailer autoplay</span>
                  <input
                    type="checkbox"
                    checked={layoutPrefs.heroTrailerAutoplay}
                    onChange={(e) =>
                      setLayoutPrefs((p) => ({ ...p, heroTrailerAutoplay: e.target.checked }))
                    }
                    className="accent-[#FF0033] h-4 w-4"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span>Start trailer with sound</span>
                  <input
                    type="checkbox"
                    checked={layoutPrefs.heroStartWithSound}
                    onChange={(e) => {
                      const val = e.target.checked;
                      setLayoutPrefs((p) => ({ ...p, heroStartWithSound: val }));
                      setHeroMuted(!val);
                    }}
                    className="accent-[#FF0033] h-4 w-4"
                  />
                </label>
              </div>
            </div>
          </div>
        )}

        {/* Stream Picker Bottom Sheet */}
        {streamSheetTarget && (
          <div className="absolute inset-0 z-40 flex flex-col justify-end bg-black/55">
            <div className="max-h-[72%] rounded-t-2xl bg-white dark:bg-[#1A1A1A] flex flex-col animate-sheet-up">
              <div className="px-4 py-3 border-b border-neutral-200 dark:border-white/10 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold truncate">Select HTTP stream</p>
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                    {streamSheetTarget.label}
                  </p>
                </div>
                <button
                  onClick={() => setStreamSheetTarget(null)}
                  aria-label="Close streams"
                  className="h-8 w-8 rounded-full flex items-center justify-center hover:bg-neutral-100 dark:hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="p-3 overflow-y-auto thin-scrollbar space-y-2">
                {streamsLoading && (
                  <div className="py-6 flex items-center justify-center gap-2 text-xs text-neutral-500">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Querying addons for direct HTTP streams...</span>
                  </div>
                )}

                {!streamsLoading && !hasStreamAddon && (
                  <div className="p-3 rounded-lg bg-neutral-100 dark:bg-[#242424] text-xs space-y-1.5">
                    <p className="font-medium">No stream addon installed yet</p>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
                      Cinemeta provides catalogs and metadata only. Install your own Stremio HTTP or debrid addon manifest URL in the Addons tab to list playable direct links.
                    </p>
                  </div>
                )}

                {!streamsLoading && streamErrors.map((err, i) => (
                  <p key={i} className="text-[11px] text-[#FF4E45] flex items-start gap-1.5">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>
                      {err.addonName}: {err.message}
                    </span>
                  </p>
                ))}

                {!streamsLoading && hasStreamAddon && streams.length === 0 && (
                  <div className="py-5 text-center space-y-1">
                    <p className="text-xs font-medium">No direct HTTP streams available</p>
                    {skippedTorrents > 0 && (
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums">
                        {skippedTorrents} torrent/P2P result{skippedTorrents === 1 ? '' : 's'} filtered out.
                      </p>
                    )}
                  </div>
                )}

                {!streamsLoading && skippedTorrents > 0 && streams.length > 0 && (
                  <p className="text-[10px] text-neutral-500 dark:text-neutral-400 tabular-nums px-1">
                    Showing direct HTTP/debrid only · {skippedTorrents} torrent link
                    {skippedTorrents === 1 ? '' : 's'} skipped
                  </p>
                )}

                {streams.map((st, idx) => (
                  <button
                    key={`${st.addonId}:${idx}`}
                    onClick={() => startPlayback(st)}
                    className="w-full p-3 rounded-lg border border-neutral-200 dark:border-white/10 hover:bg-neutral-50 dark:hover:bg-[#242424] text-left space-y-1 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-[#FF0033]">{st.quality}</span>
                      <span className="text-neutral-500 dark:text-neutral-400 truncate tabular-nums">
                        {st.addonName}
                        {st.sizeLabel ? ` · ${st.sizeLabel}` : ''}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-800 dark:text-neutral-200 line-clamp-2 leading-snug">
                      {st.title}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Active YouTube-Styled Video Player Overlay */}
        {activePlayback && (
          <YouTubePlayerOverlay
            stream={activePlayback.stream}
            title={activePlayback.title}
            subtitleLabel={activePlayback.subtitleLabel}
            videoId={activePlayback.videoId}
            initialPositionSec={activePlayback.initialPos}
            addonSubtitles={addonSubtitles}
            subtitlesLoading={subtitlesLoading}
            hasNextEpisode={Boolean(nextEpisode)}
            nextEpisodeTitle={nextEpisode?.title || nextEpisode?.name}
            onProgress={handleSaveProgress}
            onEnded={() => toggleWatched(activePlayback.videoId)}
            onNextEpisode={() => {
              if (!nextEpisode) return;
              const epNum = nextEpisode.episode ?? nextEpisode.number ?? 0;
              const sNum = nextEpisode.season ?? selectedSeason;
              setActivePlayback(null);
              openStreamPicker(
                nextEpisode.id,
                `S${sNum}E${epNum} · ${nextEpisode.title || nextEpisode.name || `Episode ${epNum}`}`,
                sNum,
                epNum
              );
            }}
            onClose={() => setActivePlayback(null)}
          />
        )}

        {/* BOTTOM NAVIGATION BAR (YouTube bar when on YouTube, Nuvio bar inside Nuvio) */}
        {hostView !== 'stremio' ? (
          <div className="h-14 border-t border-neutral-200 dark:border-white/10 bg-white dark:bg-[#0F0F0F] px-2 flex items-center justify-around shrink-0">
            <button
              onClick={() => {
                setHostView('youtube-home');
                setSelectedPreview(null);
              }}
              className={`flex flex-col items-center justify-center gap-0.5 min-w-[54px] text-[10px] font-medium ${
                hostView === 'youtube-home'
                  ? 'text-neutral-900 dark:text-white'
                  : 'text-neutral-500 dark:text-neutral-400'
              }`}
            >
              <Home className="h-4.5 w-4.5" />
              <span>Home</span>
            </button>

            <button
              onClick={() => {
                setHostView('youtube-home');
                setSelectedPreview(null);
              }}
              className="flex flex-col items-center justify-center gap-0.5 min-w-[54px] text-[10px] font-medium text-neutral-500 dark:text-neutral-400"
            >
              <Tv className="h-4.5 w-4.5" />
              <span>Subs</span>
            </button>

            {patchConfig.placement === 'bottom-slot' && (
              <button
                onClick={() => {
                  setHostView('stremio');
                  setStremioTab('home');
                  setSelectedPreview(null);
                }}
                className="flex flex-col items-center justify-center gap-0.5 min-w-[54px] text-[10px] font-medium text-[#FF0033]"
              >
                <Puzzle className="h-4.5 w-4.5" />
                <span>Nuvio</span>
              </button>
            )}

            <button
              onClick={() => {
                setHostView('youtube-you');
                setSelectedPreview(null);
              }}
              className={`flex flex-col items-center justify-center gap-0.5 min-w-[54px] text-[10px] font-medium ${
                hostView === 'youtube-you'
                  ? 'text-neutral-900 dark:text-white'
                  : 'text-neutral-500 dark:text-neutral-400'
              }`}
            >
              <User className="h-4.5 w-4.5" />
              <span>You</span>
            </button>
          </div>
        ) : (
          <div className="h-14 border-t border-neutral-200 dark:border-white/10 bg-white/95 dark:bg-[#0F0F0F]/95 backdrop-blur-md px-2 flex items-center justify-around shrink-0">
            {(
              [
                { id: 'home', label: 'Home', icon: Home },
                { id: 'search', label: 'Search', icon: Search },
                { id: 'library', label: 'Library', icon: Library },
                { id: 'addons', label: 'Addons', icon: Puzzle },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = stremioTab === tab.id && !selectedPreview;
              return (
                <button
                  key={tab.id}
                  onClick={() => {
                    setStremioTab(tab.id);
                    setSelectedPreview(null);
                    setStreamSheetTarget(null);
                  }}
                  className={`flex flex-col items-center justify-center gap-0.5 min-w-[60px] text-[10px] font-medium transition-colors ${
                    active
                      ? 'text-[#FF0033]'
                      : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="h-4.5 w-4.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Android 12 Gesture Pill */}
      <div className="h-4 bg-white dark:bg-[#0F0F0F] flex items-center justify-center shrink-0">
        <div className="h-1 w-24 rounded-full bg-neutral-300 dark:bg-white/25" />
      </div>
    </div>
  );
}
