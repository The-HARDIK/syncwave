'use client';

import { Plus, Check, RefreshCw, AlertCircle, Play, ListPlus } from 'lucide-react';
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
  isPlaying?: boolean;
  controlsLockedForMe?: boolean;
  recentlyAddedIds: Set<string>;
  onAddTrack: (track: Track) => void;
  onPlayNow: (track: Track) => void;
}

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
  isPlaying = false,
  controlsLockedForMe = false,
  recentlyAddedIds,
  onAddTrack,
  onPlayNow,
}: CatalogGridProps) {
  const activePlaylist = playlists?.find((p) => p.id === selectedPlaylistId) || playlists?.[0];

  return (
    <section aria-label="Track Catalog" className="space-y-5">
      {/* Horizontally Scrollable Playlist Chip Row */}
      {playlists && playlists.length > 0 && onSelectPlaylist && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA]">
              Playlists
            </h3>
            {activePlaylist && onQueuePlaylist && activePlaylist.tracks.length > 0 && (
              <button
                type="button"
                disabled={controlsLockedForMe}
                onClick={() => onQueuePlaylist(activePlaylist.tracks)}
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-[#F4F4F5] transition-colors duration-150 hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ListPlus className="h-3.5 w-3.5 text-[#2EB88A]" strokeWidth={1.5} />
                Queue {activePlaylist.name}
              </button>
            )}
          </div>

          <div className="no-scrollbar -mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
            {playlists.map((pl) => {
              const isSelected = activePlaylist?.id === pl.id;
              return (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => onSelectPlaylist(pl.id)}
                  className={`relative shrink-0 rounded-[12px] border px-3.5 py-2 text-left transition-colors duration-150 ease-out ${
                    isSelected
                      ? 'border-white/20 bg-white/[0.08] text-[#F4F4F5]'
                      : 'border-white/[0.08] bg-white/[0.03] text-[#A1A1AA] hover:border-white/15 hover:text-[#F4F4F5]'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium whitespace-nowrap">{pl.name}</span>
                    <span className="font-mono text-[11px] tabular-nums text-[#71717A]">
                      {pl.tracks.length}
                    </span>
                  </div>
                  {isSelected && (
                    <span className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-[#2EB88A]" />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex items-baseline justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate text-base font-semibold tracking-[-0.015em] text-[#F4F4F5]">
            {title}
          </h3>
          {subtitle && <p className="mt-0.5 truncate text-xs text-[#71717A]">{subtitle}</p>}
        </div>
      </div>

      {error ? (
        <div className="surface-subtle flex flex-col items-center justify-center gap-3 rounded-[16px] px-5 py-10 text-center">
          <AlertCircle className="h-5 w-5 text-rose-400" strokeWidth={1.5} />
          <div className="space-y-1">
            <p className="text-sm font-medium text-[#F4F4F5]">Unable to load tracks</p>
            <p className="text-xs text-[#A1A1AA]">{error}</p>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#F4F4F5] px-3.5 py-2 text-xs font-medium text-[#0B0B0D] transition-opacity hover:opacity-90"
            >
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
              Retry
            </button>
          )}
        </div>
      ) : loading ? (
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div
              key={idx}
              className="skeleton-shimmer h-16 rounded-[12px] border border-white/[0.06]"
            />
          ))}
        </div>
      ) : tracks.length === 0 ? (
        <div className="surface-subtle rounded-[16px] px-4 py-10 text-center text-sm text-[#71717A]">
          No tracks found. Try another search term.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {tracks.map((track) => {
            const added = recentlyAddedIds.has(track.videoId);
            const isNowPlaying = currentVideoId === track.videoId;
            return (
              <div
                key={track.videoId}
                className={`group flex items-center gap-3 rounded-[12px] border p-2 transition-colors duration-150 ease-out ${
                  isNowPlaying
                    ? 'border-[#2EB88A]/35 bg-[#2EB88A]/[0.08]'
                    : 'border-white/[0.08] bg-white/[0.03] hover:border-white/15 hover:bg-white/[0.055]'
                }`}
              >
                <button
                  type="button"
                  disabled={controlsLockedForMe}
                  onClick={() => onPlayNow(track)}
                  title={`Play ${track.title}`}
                  aria-label={`Play ${track.title}`}
                  className="relative h-12 w-12 shrink-0 overflow-hidden rounded-[8px] bg-[#121216] disabled:cursor-not-allowed"
                >
                  <img
                    src={track.artwork}
                    alt={track.title}
                    className="h-full w-full object-cover"
                  />
                  <div
                    className={`absolute inset-0 flex items-center justify-center bg-black/55 transition-opacity duration-150 ${
                      isNowPlaying ? 'opacity-0 group-hover:opacity-100' : 'opacity-0 group-hover:opacity-100'
                    }`}
                  >
                    <Play className="h-4 w-4 text-[#F4F4F5]" strokeWidth={1.75} />
                  </div>
                </button>

                <button
                  type="button"
                  disabled={controlsLockedForMe}
                  onClick={() => onPlayNow(track)}
                  className="min-w-0 flex-1 text-left disabled:cursor-not-allowed"
                >
                  <div className="flex items-center gap-2">
                    {isNowPlaying && (
                      <span
                        aria-hidden="true"
                        className="flex h-3 shrink-0 items-end gap-[2px]"
                      >
                        <span
                          className={`w-[2px] rounded-full bg-[#2EB88A] ${
                            isPlaying ? 'eq-bar h-3' : 'h-1.5'
                          }`}
                        />
                        <span
                          className={`w-[2px] rounded-full bg-[#2EB88A] ${
                            isPlaying ? 'eq-bar h-3' : 'h-2.5'
                          }`}
                        />
                        <span
                          className={`w-[2px] rounded-full bg-[#2EB88A] ${
                            isPlaying ? 'eq-bar h-3' : 'h-1.5'
                          }`}
                        />
                      </span>
                    )}
                    <p
                      title={track.title}
                      className={`truncate text-sm font-medium ${
                        isNowPlaying ? 'text-[#2EB88A]' : 'text-[#F4F4F5]'
                      }`}
                    >
                      {track.title}
                    </p>
                  </div>
                  <p title={track.artist} className="mt-0.5 truncate text-xs text-[#A1A1AA]">
                    {track.artist}
                  </p>
                </button>

                <span className="hidden font-mono text-[11px] tabular-nums text-[#71717A] sm:inline">
                  {formatDuration(track.durationSec)}
                </span>

                <button
                  type="button"
                  disabled={controlsLockedForMe}
                  onClick={() => onAddTrack(track)}
                  aria-label={`Add ${track.title} to queue`}
                  title="Add to queue"
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-35 ${
                    added
                      ? 'border-[#2EB88A]/45 bg-[#2EB88A] text-[#071410]'
                      : 'border-white/[0.08] bg-white/[0.04] text-[#A1A1AA] hover:border-white/20 hover:text-[#F4F4F5]'
                  }`}
                >
                  {added ? (
                    <Check className="h-4 w-4" strokeWidth={1.75} />
                  ) : (
                    <Plus className="h-4 w-4" strokeWidth={1.5} />
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
