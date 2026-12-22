import { CheckCircle2, Info, ShieldCheck, AlertTriangle } from 'lucide-react';
import type { PatchConfig, TabPlacementStrategy } from '../types/stremio';

interface CompatibilityViewProps {
  config: PatchConfig;
  onSelectPlacement: (placement: TabPlacementStrategy) => void;
}

const MATRIX_ROWS = [
  {
    officialPatch: 'Navigation bar (hide/reorder tabs, floating glass)',
    topBar: { level: 'safe', note: 'Untouched — injects into top toolbar menu only.' },
    youMenu: { level: 'safe', note: 'Untouched — lives inside You menu list.' },
    bottomSlot: { level: 'warn', note: 'Post-layout append needed to avoid index drift.' },
  },
  {
    officialPatch: 'Hide Shorts / Hide Create button',
    topBar: { level: 'safe', note: 'Zero overlap.' },
    youMenu: { level: 'safe', note: 'Zero overlap.' },
    bottomSlot: { level: 'warn', note: 'Hiding sibling tabs can shift position.' },
  },
  {
    officialPatch: 'SponsorBlock & Return YouTube Dislike',
    topBar: { level: 'safe', note: 'Isolated inside StremioActivity.' },
    youMenu: { level: 'safe', note: 'Isolated inside StremioActivity.' },
    bottomSlot: { level: 'safe', note: 'Isolated inside StremioActivity.' },
  },
  {
    officialPatch: 'Theme / Dark AMOLED / Custom colors',
    topBar: { level: 'safe', note: 'Reads host uiMode; never overwrites YT theme.' },
    youMenu: { level: 'safe', note: 'Reads host uiMode; never overwrites YT theme.' },
    bottomSlot: { level: 'safe', note: 'Reads host uiMode; never overwrites YT theme.' },
  },
  {
    officialPatch: 'Video quality, Playback speed & Swipe controls',
    topBar: { level: 'safe', note: 'v1 uses separate Media3 ExoPlayer activity.' },
    youMenu: { level: 'safe', note: 'v1 uses separate Media3 ExoPlayer activity.' },
    bottomSlot: { level: 'safe', note: 'v1 uses separate Media3 ExoPlayer activity.' },
  },
  {
    officialPatch: 'GmsCore / MicroG support (non-rooted Vivo)',
    topBar: { level: 'safe', note: 'No Google Play Services dependency in Stremio module.' },
    youMenu: { level: 'safe', note: 'No Google Play Services dependency in Stremio module.' },
    bottomSlot: { level: 'safe', note: 'No Google Play Services dependency in Stremio module.' },
  },
];

function StatusText({ level, note }: { level: string; note: string }) {
  return (
    <div className="space-y-0.5">
      <div className="flex items-center gap-1.5 text-xs font-medium">
        {level === 'safe' ? (
          <>
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="text-emerald-700 dark:text-emerald-400">Compatible</span>
          </>
        ) : (
          <>
            <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="text-amber-700 dark:text-amber-400">Caution</span>
          </>
        )}
      </div>
      <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-snug">{note}</p>
    </div>
  );
}

export function CompatibilityView({ config, onSelectPlacement }: CompatibilityViewProps) {
  return (
    <div className="space-y-8">
      {/* Placement Selector & Conflict Matrix */}
      <section className="space-y-4">
        <div className="space-y-1">
          <h2 className="font-display text-xl font-semibold tracking-tight">
            Placement & official Morphe patch compatibility
          </h2>
          <p className="text-sm text-neutral-600 dark:text-neutral-400 max-w-2xl">
            Official Morphe patches modify YouTube’s bottom navigation bar heavily across releases. Putting Stremio in the top toolbar gives one-tap access with the lowest risk of breaking your existing patches.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {(
            [
              {
                id: 'top-bar' as const,
                title: 'Top action bar icon',
                verdict: 'Recommended default',
                desc: 'Places a single Stremio button beside Search in YouTube’s top toolbar. Never modifies bottom tab indices.',
              },
              {
                id: 'you-menu' as const,
                title: 'You menu entry',
                verdict: 'Safest fallback',
                desc: 'Adds a clean row inside the You/Library screen. Survives even aggressive top-bar and bottom-bar redesigns.',
              },
              {
                id: 'bottom-slot' as const,
                title: 'Bottom tab slot',
                verdict: 'Higher clash risk',
                desc: 'Appends a Stremio tab after YouTube creates its pivot bar. Requires testing after updates to official Hide/Reorder patches.',
              },
            ]
          ).map((opt) => {
            const active = config.placement === opt.id;
            return (
              <button
                key={opt.id}
                onClick={() => onSelectPlacement(opt.id)}
                className={`p-5 rounded-xl border text-left space-y-2 transition-colors ${
                  active
                    ? 'border-[#FF0033] bg-[#FF0033]/[0.04]'
                    : 'border-neutral-200 dark:border-white/10 hover:bg-neutral-50 dark:hover:bg-white/[0.03]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-sm font-semibold">{opt.title}</span>
                  <span className={`text-[11px] font-medium ${active ? 'text-[#FF0033]' : 'text-neutral-500 dark:text-neutral-400'}`}>
                    {active ? 'Selected' : 'Choose'}
                  </span>
                </div>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">{opt.verdict}</p>
                <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed pt-1">
                  {opt.desc}
                </p>
              </button>
            );
          })}
        </div>

        <div className="rounded-xl border border-neutral-200 dark:border-white/10 overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[700px]">
            <thead>
              <tr className="border-b border-neutral-200 dark:border-white/10 bg-neutral-50 dark:bg-[#161616] text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                <th className="py-3 px-4 w-[28%]">Official Morphe Patch</th>
                <th className="py-3 px-4 w-[24%]">Top bar icon</th>
                <th className="py-3 px-4 w-[24%]">You menu entry</th>
                <th className="py-3 px-4 w-[24%]">Bottom tab slot</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-white/10 bg-white dark:bg-[#121212]">
              {MATRIX_ROWS.map((row) => (
                <tr key={row.officialPatch}>
                  <td className="py-3.5 px-4 text-xs font-medium text-neutral-900 dark:text-neutral-100 align-top">
                    {row.officialPatch}
                  </td>
                  <td className="py-3.5 px-4 align-top">
                    <StatusText level={row.topBar.level} note={row.topBar.note} />
                  </td>
                  <td className="py-3.5 px-4 align-top">
                    <StatusText level={row.youMenu.level} note={row.youMenu.note} />
                  </td>
                  <td className="py-3.5 px-4 align-top">
                    <StatusText level={row.bottomSlot.level} note={row.bottomSlot.note} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Player Architecture & Privacy Split */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        <section className="rounded-xl border border-neutral-200 dark:border-white/10 p-5 space-y-3 bg-white dark:bg-[#141414]">
          <div className="flex items-center gap-2">
            <Info className="h-4.5 w-4.5 text-[#FF0033]" />
            <h3 className="font-display text-base font-semibold">Player strategy: v1 now, v2 later</h3>
          </div>
          <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
            Version 1 ships with a dedicated <span className="font-mono text-xs">YouTubeStyledPlayerActivity</span> powered by AndroidX Media3 ExoPlayer. It mirrors YouTube’s controls (play/pause, ±10s double-tap seek, scrubber, fullscreen, speed, subtitle & audio selection, resume point, next episode) without risking crashes inside YouTube’s changing SABR playback engine.
          </p>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
            Once v1 is verified on your Vivo Android 12 phone, <span className="font-mono">docs/V2_NATIVE_PLAYER_ROADMAP.md</span> outlines an optional toggle to hand direct HTTP URLs to YouTube’s internal MediaSource factory while bypassing SponsorBlock and Return YouTube Dislike calls.
          </p>
        </section>

        <section className="rounded-xl border border-neutral-200 dark:border-white/10 p-5 space-y-3 bg-white dark:bg-[#141414]">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400" />
            <h3 className="font-display text-base font-semibold">Private addon key protection</h3>
          </div>
          <ul className="space-y-2 text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
            <li>• On Android, manifest URLs are encrypted via the hardware-backed Android Keystore (AES-256-GCM) inside <span className="font-mono text-xs">MODE_PRIVATE</span> storage.</li>
            <li>• URLs containing debrid or API keys are masked in the UI and never written to Logcat or crash traces.</li>
            <li>• In this web preview, addon calls travel in POST bodies through the local proxy so secret tokens never show up in URL query logs.</li>
            <li>• All torrent / <span className="font-mono text-xs">infoHash</span> streams are strictly filtered out — HTTP and HTTPS direct links only.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}
