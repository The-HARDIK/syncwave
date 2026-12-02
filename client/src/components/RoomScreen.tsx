'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  AudioWaveform,
  Users,
  ListMusic,
  LogOut,
  Copy,
  Check,
  Volume2,
  WifiOff,
  AlertCircle,
  Info,
  X,
  History,
} from 'lucide-react';
import { fetchCatalog, searchCatalog } from '@/lib/api';
import type {
  CatalogPlaylist,
  PlaybackProgress,
  RoomState,
  SyncPreset,
  SyncStats,
  Track,
} from '@/lib/types';
import { NowPlayingCard } from './NowPlayingCard';
import { SearchPanel } from './SearchPanel';
import { CatalogGrid } from './CatalogGrid';
import { QueueDrawer, type DrawerTab } from './QueueDrawer';

interface RoomScreenProps {
  roomState: RoomState;
  playbackProgress: PlaybackProgress;
  socketConnected: boolean;
  audioConnected: boolean;
  audioBlocked: boolean;
  isMuted: boolean;
  volume: number;
  syncPreset: SyncPreset;
  roomTargetDelayMs: number;
  autoAlign: boolean;
  localDelayMs: number;
  syncDriftDetected: boolean;
  syncStats: SyncStats;
  onChangeSyncPreset: (preset: SyncPreset) => void;
  onToggleAutoAlign: (autoAlign: boolean) => void;
  onLocalDelayChange: (delayMs: number) => void;
  onResyncAudio: () => void;
  onRetryAudioPlay: () => void;
  onToggleMute: () => void;
  onVolumeChange: (val: number) => void;
  onPlay: () => void;
  onPause: () => void;
  onPrevious: () => void;
  onSkip: () => void;
  onSeek: (positionSec: number) => void;
  onAddToQueue: (track: Track) => void;
  onPlayNow: (track: Track) => void;
  onRemoveFromQueue: (queueItemId: string) => void;
  historyTracks: Track[];
  onClearHistory: () => void;
  onLeave: () => void;
}

export function RoomScreen({
  roomState,
  playbackProgress,
  socketConnected,
  audioConnected,
  audioBlocked,
  isMuted,
  volume,
  syncPreset,
  roomTargetDelayMs,
  autoAlign,
  localDelayMs,
  syncDriftDetected,
  syncStats,
  onChangeSyncPreset,
  onToggleAutoAlign,
  onLocalDelayChange,
  onResyncAudio,
  onRetryAudioPlay,
  onToggleMute,
  onVolumeChange,
  onPlay,
  onPause,
  onPrevious,
  onSkip,
  onSeek,
  onAddToQueue,
  onPlayNow,
  onRemoveFromQueue,
  historyTracks,
  onClearHistory,
  onLeave,
}: RoomScreenProps) {
  const [catalogTracks, setCatalogTracks] = useState<Track[]>([]);
  const [playlists, setPlaylists] = useState<CatalogPlaylist[]>([]);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>('must-listen');
  const [catalogSource, setCatalogSource] = useState<string>('');
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [searchResults, setSearchResults] = useState<Track[] | null>(null);
  const [activeQuery, setActiveQuery] = useState<string | null>(null);
  const [searchMeta, setSearchMeta] = useState<string>('');
  const [searching, setSearching] = useState(false);

  const [queueOpen, setQueueOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('queue');
  const [copiedPin, setCopiedPin] = useState(false);
  const [recentlyAddedIds, setRecentlyAddedIds] = useState<Set<string>>(new Set());
  const [showHostTip, setShowHostTip] = useState(false);
  const [dismissedPlaybackError, setDismissedPlaybackError] = useState<string | null>(null);

  useEffect(() => {
    if (!roomState.playbackError) {
      setDismissedPlaybackError(null);
    }
  }, [roomState.playbackError]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const h = window.location.hostname;
      if (h === 'localhost' || h === '127.0.0.1') {
        setShowHostTip(true);
      }
    }
  }, []);

  const loadCatalog = useCallback(() => {
    setCatalogLoading(true);
    setCatalogError(null);
    return fetchCatalog()
      .then((res) => {
        setCatalogTracks(res.tracks);
        if (Array.isArray(res.playlists) && res.playlists.length > 0) {
          setPlaylists(res.playlists);
        }
        setCatalogSource(
          res.source === 'curated+youtube'
            ? 'Curated Mixes + YouTube Music Charts'
            : res.source === 'curated'
              ? 'Curated Hindi, English, Punjabi, Haryanvi & Soft Mixes'
              : res.source === 'youtube'
                ? res.cached
                  ? 'YouTube Music Trending (cached)'
                  : 'YouTube Music Trending'
                : 'Curated Music Catalog',
        );
      })
      .catch((err) => {
        console.warn('Unable to load catalog:', err);
        setCatalogError(err instanceof Error ? err.message : 'Unable to reach catalog API');
      })
      .finally(() => {
        setCatalogLoading(false);
      });
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const handleSubmitSearch = useCallback(async (query: string) => {
    setSearching(true);
    setActiveQuery(query);
    try {
      const res = await searchCatalog(query);
      setSearchResults(res.tracks);
      setSearchMeta(
        res.cached ? 'Cached 24h result (0 quota units used)' : `Results for "${res.query}"`,
      );
    } catch (err) {
      console.warn('Search error:', err);
      setSearchResults([]);
      setSearchMeta('Search failed — check server connection');
    } finally {
      setSearching(false);
    }
  }, []);

  const handleClearSearch = useCallback(() => {
    setActiveQuery(null);
    setSearchResults(null);
    setSearchMeta('');
  }, []);

  const handleAddTrack = useCallback(
    (track: Track) => {
      onAddToQueue(track);
      setRecentlyAddedIds((prev) => new Set(prev).add(track.videoId));
      setTimeout(() => {
        setRecentlyAddedIds((prev) => {
          const next = new Set(prev);
          next.delete(track.videoId);
          return next;
        });
      }, 1500);
    },
    [onAddToQueue],
  );

  const handleCopyPin = () => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(roomState.pin).catch(() => {});
    } else if (typeof document !== 'undefined') {
      const textarea = document.createElement('textarea');
      textarea.value = roomState.pin;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand('copy');
      } catch {}
      document.body.removeChild(textarea);
    }
    setCopiedPin(true);
    setTimeout(() => setCopiedPin(false), 1500);
  };

  const handleQueuePlaylist = useCallback(
    (tracks: Track[]) => {
      tracks.forEach((track) => onAddToQueue(track));
      setRecentlyAddedIds((prev) => {
        const next = new Set(prev);
        tracks.forEach((t) => next.add(t.videoId));
        return next;
      });
      setTimeout(() => {
        setRecentlyAddedIds((prev) => {
          const next = new Set(prev);
          tracks.forEach((t) => next.delete(t.videoId));
          return next;
        });
      }, 1500);
    },
    [onAddToQueue],
  );

  const activePlaylist =
    playlists.find((p) => p.id === selectedPlaylistId) || playlists[0] || null;
  const displayedTracks =
    searchResults !== null
      ? searchResults
      : activePlaylist
        ? activePlaylist.tracks
        : catalogTracks;

  return (
    <div className="min-h-dvh bg-zinc-950 pb-20">
      {/* Sticky Top Glass Header */}
      <header className="sticky top-0 z-30 border-b border-white/8 bg-zinc-950/80 backdrop-blur-2xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-400/25 bg-gradient-to-br from-emerald-500/20 to-teal-500/10 text-emerald-400">
              <AudioWaveform className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight text-white sm:text-base">
                SyncWave
              </h1>
              <button
                type="button"
                onClick={handleCopyPin}
                className="flex items-center gap-1.5 text-[11px] font-mono font-medium text-zinc-400 transition hover:text-emerald-300"
                title="Copy Room PIN"
              >
                <span>PIN {roomState.pin}</span>
                {copiedPin ? (
                  <Check className="h-3 w-3 text-emerald-400" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Live Listener Count Badge */}
            <button
              type="button"
              onClick={() => setQueueOpen(true)}
              className="flex items-center gap-1.5 rounded-full border border-white/10 bg-zinc-900/90 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-white/20"
              title="View connected listeners"
            >
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse-ring" />
              <Users className="h-3.5 w-3.5 text-zinc-400" />
              <span>{roomState.listenerCount}</span>
            </button>

            {/* Shared Queue Button */}
            <button
              type="button"
              onClick={() => {
                setDrawerTab('queue');
                setQueueOpen(true);
              }}
              className="flex items-center gap-1.5 rounded-full border border-white/10 bg-zinc-900/90 px-3.5 py-1.5 text-xs font-semibold text-zinc-100 transition hover:border-emerald-400/40 hover:bg-zinc-800"
            >
              <ListMusic className="h-3.5 w-3.5 text-emerald-400" />
              <span>Queue</span>
              {roomState.queue.length > 0 && (
                <span className="rounded-full bg-emerald-400 px-1.5 py-0.2 text-[10px] font-bold text-zinc-950">
                  {roomState.queue.length}
                </span>
              )}
            </button>

            {/* History Button */}
            <button
              type="button"
              onClick={() => {
                setDrawerTab('history');
                setQueueOpen(true);
              }}
              className="flex items-center gap-1.5 rounded-full border border-white/10 bg-zinc-900/90 px-3 py-1.5 text-xs font-semibold text-zinc-100 transition hover:border-emerald-400/40 hover:bg-zinc-800"
              title="Recently played tracks (saved locally)"
            >
              <History className="h-3.5 w-3.5 text-emerald-400" />
              <span className="hidden sm:inline">History</span>
              {historyTracks.length > 0 && (
                <span className="rounded-full bg-white/15 px-1.5 py-0.2 text-[10px] font-bold text-zinc-200">
                  {historyTracks.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onLeave}
              aria-label="Leave room"
              title="Leave room"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-zinc-900/90 text-zinc-400 transition hover:border-rose-500/40 hover:text-rose-300"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 pt-6 sm:px-6">
        {!socketConnected && (
          <div className="flex items-center gap-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs font-medium text-amber-200">
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>Reconnecting to SyncWave server...</span>
          </div>
        )}

        {roomState.playbackError && roomState.playbackError !== dismissedPlaybackError && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            <div className="flex min-w-0 items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
              <span>{roomState.playbackError}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={onPlay}
                className="rounded-xl bg-rose-400 px-3 py-1.5 font-semibold text-zinc-950 transition hover:bg-rose-300"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={() => setDismissedPlaybackError(roomState.playbackError ?? null)}
                aria-label="Dismiss playback error"
                className="rounded-lg p-1 text-rose-300 transition hover:bg-rose-500/20 hover:text-rose-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {audioBlocked && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
            <span>Browser paused autoplay. Tap Enable Audio to resume live WebRTC audio.</span>
            <button
              type="button"
              onClick={onRetryAudioPlay}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-1.5 font-semibold text-zinc-950"
            >
              <Volume2 className="h-3.5 w-3.5" />
              Enable Audio
            </button>
          </div>
        )}

        {showHostTip &&
          !isMuted &&
          roomState.audioCaptureMode === 'speaker-loopback' && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-sky-500/20 bg-sky-500/8 px-4 py-2.5 text-xs text-sky-200/90">
            <div className="flex items-center gap-2">
              <Info className="h-4 w-4 shrink-0 text-sky-400" />
              <span>
                Host PC tip: Using Windows <strong>Stereo Mix</strong> plays audio directly out
                of laptop speakers (~200ms ahead of phones) and echoes if this tab stays unmuted.
                Mute this tab to stop echo, or use <strong>VB-Audio Virtual Cable</strong> for
                locked laptop+phone WebRTC sync.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowHostTip(false)}
              aria-label="Dismiss tip"
              className="rounded-lg p-1 text-sky-300/70 hover:bg-sky-500/15 hover:text-sky-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <NowPlayingCard
          track={roomState.currentTrack}
          status={roomState.status}
          playbackProgress={playbackProgress}
          hasPrevious={Boolean(roomState.hasPrevious || roomState.currentTrack)}
          hasNextInQueue={roomState.queue.length > 0}
          listeners={roomState.listeners || []}
          isMuted={isMuted}
          volume={volume}
          audioConnected={audioConnected}
          syncPreset={syncPreset}
          roomTargetDelayMs={roomTargetDelayMs}
          autoAlign={autoAlign}
          localDelayMs={localDelayMs}
          syncDriftDetected={syncDriftDetected}
          syncStats={syncStats}
          onChangeSyncPreset={onChangeSyncPreset}
          onToggleAutoAlign={onToggleAutoAlign}
          onLocalDelayChange={onLocalDelayChange}
          onResyncAudio={onResyncAudio}
          onPlay={onPlay}
          onPause={onPause}
          onPrevious={onPrevious}
          onSkip={onSkip}
          onSeek={onSeek}
          onToggleMute={onToggleMute}
          onVolumeChange={onVolumeChange}
        />

        <SearchPanel
          onSubmitSearch={handleSubmitSearch}
          onClearSearch={handleClearSearch}
          searching={searching}
          activeQuery={activeQuery}
        />

        <CatalogGrid
          title={
            activeQuery
              ? 'Search Results'
              : activePlaylist
                ? activePlaylist.name
                : 'Latest & Must-Listen'
          }
          subtitle={
            activeQuery
              ? searchMeta
              : activePlaylist
                ? activePlaylist.description
                : catalogSource
          }
          tracks={displayedTracks}
          playlists={!activeQuery ? playlists : undefined}
          selectedPlaylistId={selectedPlaylistId}
          onSelectPlaylist={setSelectedPlaylistId}
          onQueuePlaylist={handleQueuePlaylist}
          loading={activeQuery ? searching : catalogLoading}
          error={!activeQuery ? catalogError : null}
          onRetry={() => void loadCatalog()}
          currentVideoId={roomState.currentTrack?.videoId}
          recentlyAddedIds={recentlyAddedIds}
          onAddTrack={handleAddTrack}
          onPlayNow={onPlayNow}
        />
      </main>

      <QueueDrawer
        open={queueOpen}
        activeTab={drawerTab}
        onChangeTab={setDrawerTab}
        onClose={() => setQueueOpen(false)}
        currentTrack={roomState.currentTrack}
        queue={roomState.queue}
        historyTracks={historyTracks}
        listeners={roomState.listeners}
        listenerCount={roomState.listenerCount}
        onRemoveFromQueue={onRemoveFromQueue}
        onAddToQueue={handleAddTrack}
        onPlayNow={onPlayNow}
        onClearHistory={onClearHistory}
      />
    </div>
  );
}
