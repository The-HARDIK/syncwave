'use client';

import { Plus, Check, RefreshCw, AlertCircle, Play, ListPlus, Sparkles } from 'lucide-react';
import type { CatalogPlaylist, Track } from '@/lib/types';

interface CatalogGridProps {
  title: string;
  subtitle?: string;
  tracks: Track[];
  playlists?: CatalogPlaylist[];
  selectedPlaylistId?: string;
  onSelectPlaylist?: (playlistId: string) => void;
  onQueuePlaylist?: (tracks: Track[]) => void;
  loading: boolean;
  error?: string | null;
  onRetry?: () => void;
  currentVideoId?: string | null;
  recentlyAddedIds: Set<string>;
  onAddTrack: (track: Track) => void;
  onPlayNow?: (track: Track) => void;
}

const PLAYLIST_ACCENTS: Record<string, string> = {
  'must-listen': 'from-emerald-500/25 via-teal-500/15 to-zinc-900 border-emerald-400/35',
  hindi: 'from-rose-500/25 via-orange-500/15 to-zinc-900 border-rose-400/35',
  punjabi: 'from-amber-500/25 via-yellow-500/15 to-zinc-900 border-amber-400/35',
  haryanvi: 'from-violet-500/25 via-fuchsia-500/15 to-zinc-900 border-violet-400/35',
  english: 'from-sky-500/25 via-indigo-500/15 to-zinc-900 border-sky-400/35',
  soft: 'from-teal-500/25 via-cyan-500/15 to-zinc-900 border-teal-400/35',
  'trending-live': 'from-red-500/25 via-pink-500/15 to-zinc-900 border-red-400/35',
};

function formatDuration(sec: number): string {
  if (!sec || sec <= 0) return 'LIVE';
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const secs = sec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function CatalogGrid({
  title,
  subtitle,
  tracks,
  playlists,
  selectedPlaylistId,
  onSelectPlaylist,
  onQueuePlaylist,
  loading,
  error,
  onRetry,
  currentVideoId,
  recentlyAddedIds,
  onAddTrack,
  onPlayNow,
}: CatalogGridProps) {
  const activePlaylist = playlists?.find((p) => p.id === selectedPlaylistId) || playlists?.[0];

  return (
    <section className="space-y-5">
      {playlists && playlists.length > 0 && onSelectPlaylist && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-bold tracking-tight text-white sm:text-base">
                Curated Vibe Playlists
              </h3>
            </div>
            {activePlaylist && onQueuePlaylist && activePlaylist.tracks.length > 0 && (
              <button
                type="button"
                onClick={() => onQueuePlaylist(activePlaylist.tracks)}
                className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500 hover:text-zinc-950"
              >
                <ListPlus className="h-3.5 w-3.5" />
                Queue {activePlaylist.name}
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            {playlists.map((pl) => {
              const isSelected = activePlaylist?.id === pl.id;
              const accent =
                PLAYLIST_ACCENTS[pl.id] ||
                'from-zinc-700/25 via-zinc-800/15 to-zinc-900 border-white/15';
              return (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => onSelectPlaylist(pl.id)}
                  className={`group relative overflow-hidden rounded-2xl border bg-gradient-to-br p-3 text-left transition ${
                    isSelected
                      ? `${accent} ring-1 ring-white/25 shadow-lg`
                      : 'border-white/8 bg-zinc-900/60 from-zinc-900 to-zinc-950 hover:border-white/20 hover:bg-zinc-900'
                  }`}
                >
                  <span className="inline-block rounded-full bg-black/40 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-300">
                    {pl.tag}
                  </span>
                  <p className="mt-2 truncate text-xs font-bold text-white sm:text-sm">
                    {pl.name}
                  </p>
                  <p className="mt-0.5 line-clamp-1 text-[11px] text-zinc-400">
                    {pl.tracks.length} tracks
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex items-baseline justify-between gap-2">
        <div>
          <h3 className="text-base font-bold tracking-tight text-white sm:text-lg">{title}</h3>
          {subtitle && <p className="text-xs text-zinc-500">{subtitle}</p>}
        </div>
      </div>

      {error ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-3xl border border-rose-500/20 bg-rose-500/5 px-5 py-10 text-center">
          <AlertCircle className="h-6 w-6 text-rose-400" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-rose-200">Unable to load tracks</p>
            <p className="text-xs text-rose-300/75">{error}</p>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          )}
        </div>
      ) : loading ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div
              key={idx}
              className="h-24 animate-pulse rounded-2xl border border-white/5 bg-zinc-900/55"
            />
          ))}
        </div>
      ) : tracks.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-zinc-900/40 px-4 py-10 text-center text-sm text-zinc-500">
          No tracks found. Try another search term.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {tracks.map((track) => {
            const added = recentlyAddedIds.has(track.videoId);
            const isNowPlaying = currentVideoId === track.videoId;
            return (
              <div
                key={track.videoId}
                className={`group flex items-center gap-3.5 rounded-2xl border p-2.5 transition duration-200 ${
                  isNowPlaying
                    ? 'border-emerald-500/40 bg-emerald-500/10'
                    : 'border-white/8 bg-zinc-900/55 hover:border-white/20 hover:bg-zinc-900/90'
                }`}
              >
                <button
                  type="button"
                  onClick={() => (onPlayNow ? onPlayNow(track) : onAddTrack(track))}
                  title="Play now"
                  className="relative h-16 w-20 shrink-0 overflow-hidden rounded-xl bg-zinc-950 text-left shadow-md"
                >
                  <img
                    src={track.artwork}
                    alt={track.title}
                    className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                  />
                  <span className="absolute bottom-1 right-1 rounded-md bg-black/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-zinc-100 backdrop-blur-sm">
                    {formatDuration(track.durationSec)}
                  </span>
                  <div
                    className={`absolute inset-0 flex items-center justify-center bg-black/45 transition ${
                      isNowPlaying ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                    }`}
                  >
                    <Play className="h-5 w-5 fill-emerald-400 text-emerald-400" />
                  </div>
                </button>

                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-xs font-semibold leading-snug text-zinc-100 group-hover:text-white">
                    {track.title}
                  </p>
                  <p className="mt-1 truncate text-[11px] text-zinc-400">{track.artist}</p>
                </div>

                <button
                  type="button"
                  onClick={() => onAddTrack(track)}
                  aria-label={`Add ${track.title} to queue`}
                  title="Add to queue"
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border text-xs font-medium transition active:scale-90 ${
                    added
                      ? 'border-emerald-400/50 bg-emerald-500 text-zinc-950 shadow-md shadow-emerald-500/25'
                      : 'border-white/10 bg-zinc-950/90 text-zinc-200 hover:border-emerald-400/60 hover:bg-emerald-400 hover:text-zinc-950'
                  }`}
                >
                  {added ? <Check className="h-4 w-4 stroke-[2.5]" /> : <Plus className="h-4 w-4" />}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
