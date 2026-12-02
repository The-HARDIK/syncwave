'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AudioWaveform,
  ListMusic,
  LogOut,
  Copy,
  Check,
  Share2,
  Volume2,
  WifiOff,
  AlertCircle,
  X,
  History,
  Lock,
  Unlock,
  Play,
  Pause,
  SkipForward,
  Loader2,
} from 'lucide-react';
import { fetchCatalog, searchCatalog } from '@/lib/api';
import { computeLivePositionMs } from '@/lib/clockSync';
import { useSyncWave } from './SyncWaveProvider';
import { NowPlayingCard } from './NowPlayingCard';
import { SearchPanel } from './SearchPanel';
import { CatalogGrid } from './CatalogGrid';
import { QueueDrawer, type DrawerTab } from './QueueDrawer';
import { DebugOverlay } from './DebugOverlay';
import type { CatalogPlaylist, Track } from '@/lib/types';

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function RoomScreen({ onLeaveNavigate }: { onLeaveNavigate: () => void }) {
  const sw = useSyncWave();
  const roomState = sw.roomState;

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
  const [copiedShare, setCopiedShare] = useState(false);
  const [recentlyAddedIds, setRecentlyAddedIds] = useState<Set<string>>(new Set());
  const [dismissedErrorKey, setDismissedErrorKey] = useState<string | null>(null);
  const [debugOpen, setDebugOpen] = useState(false);
  const [miniProgressPct, setMiniProgressPct] = useState(0);

  const logoTapTimestampsRef = useRef<number[]>([]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('debug') === '1') {
        setDebugOpen(true);
      }
    }
  }, []);

  const playbackError = roomState?.playback.error || null;
  useEffect(() => {
    if (!playbackError) setDismissedErrorKey(null);
  }, [playbackError]);

  // Mini-player hairline progress updater (mobile only)
  const playback = roomState?.playback;
  useEffect(() => {
    if (!playback || !playback.track) {
      setMiniProgressPct(0);
      return;
    }
    const update = () => {
      const dur = playback.durationMs || (playback.track?.durationSec || 0) * 1000;
      if (dur <= 0) {
        setMiniProgressPct(playback.state === 'playing' ? 100 : 0);
        return;
      }
      const pos = computeLivePositionMs(playback, sw.serverOffsetMs);
      setMiniProgressPct(Math.min(100, Math.max(0, (pos / dur) * 100)));
    };
    update();
    if (playback.state !== 'playing') return;
    let raf = 0;
    const loop = () => {
      update();
      raf = window.requestAnimationFrame(loop);
    };
    raf = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(raf);
  }, [playback, sw.serverOffsetMs]);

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
            ? 'Curated Mixes & YouTube Charts'
            : res.source === 'curated'
              ? 'Curated Library'
              : 'Music Catalog',
        );
      })
      .catch((err) => {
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
      setSearchMeta(`${res.tracks.length} results for "${res.query}"`);
    } catch {
      setSearchResults([]);
      setSearchMeta('Search failed — verify server connection');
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
      sw.addToQueue(track);
      setRecentlyAddedIds((prev) => new Set(prev).add(track.videoId));
      setTimeout(() => {
        setRecentlyAddedIds((prev) => {
          const next = new Set(prev);
          next.delete(track.videoId);
          return next;
        });
      }, 1400);
    },
    [sw],
  );

  const handleQueuePlaylist = useCallback(
    (tracks: Track[]) => {
      tracks.forEach((t) => sw.addToQueue(t));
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
      }, 1400);
    },
    [sw],
  );

  const copyText = (value: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(value).catch(() => {});
    }
  };

  const handleLogoTap = () => {
    const now = Date.now();
    const recent = [...logoTapTimestampsRef.current.filter((t) => now - t < 750), now];
    logoTapTimestampsRef.current = recent;
    if (recent.length >= 3) {
      logoTapTimestampsRef.current = [];
      setDebugOpen((prev) => !prev);
    }
  };

  if (!roomState) return null;

  const isHost = Boolean(sw.clientId && roomState.hostId === sw.clientId);
  const controlsLockedForMe = roomState.controlsLocked && !isHost;
  const onlineMembers = roomState.members.filter((m) => m.online);
  const activeTrack = roomState.playback.track;
  const activeStatus = roomState.playback.state;
  const isPlaying = activeStatus === 'playing';
  const isLoading = activeStatus === 'loading';

  const activePlaylist =
    playlists.find((p) => p.id === selectedPlaylistId) || playlists[0] || null;
  const displayedTracks =
    searchResults !== null
      ? searchResults
      : activePlaylist
        ? activePlaylist.tracks
        : catalogTracks;

  return (
    <div className="min-h-dvh bg-[#0B0B0D] pb-[calc(6.75rem+env(safe-area-inset-bottom))] sm:pb-16">
      {/* Screen-reader live region for Now Playing changes */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {activeTrack
          ? `Now ${activeStatus}: ${activeTrack.title} by ${activeTrack.artist}`
          : 'No track playing'}
      </div>

      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0B0B0D]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={handleLogoTap}
              title="SyncWave"
              aria-label="SyncWave logo"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-white/[0.08] bg-white/[0.04] text-[#2EB88A]"
            >
              <AudioWaveform className="h-4 w-4" strokeWidth={1.5} />
            </button>

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-semibold tracking-[-0.015em] text-[#F4F4F5] sm:text-base">
                  {roomState.name}
                </h1>
              </div>

              <div className="flex items-center gap-2 text-[11px] text-[#A1A1AA]">
                <button
                  type="button"
                  onClick={() => {
                    copyText(roomState.pin);
                    setCopiedPin(true);
                    setTimeout(() => setCopiedPin(false), 1400);
                  }}
                  aria-label="Copy room PIN"
                  title="Copy room PIN"
                  className="inline-flex items-center gap-1 font-mono tabular-nums hover:text-[#F4F4F5]"
                >
                  <span>PIN {roomState.pin}</span>
                  {copiedPin ? (
                    <Check className="h-3 w-3 text-[#2EB88A]" strokeWidth={1.5} />
                  ) : (
                    <Copy className="h-3 w-3" strokeWidth={1.5} />
                  )}
                </button>

                <span className="text-[#71717A]">·</span>

                <button
                  type="button"
                  onClick={() => {
                    const url =
                      typeof window !== 'undefined'
                        ? `${window.location.origin}/room/${roomState.pin}`
                        : roomState.pin;
                    copyText(url);
                    setCopiedShare(true);
                    setTimeout(() => setCopiedShare(false), 1400);
                  }}
                  aria-label="Copy share invite link"
                  title="Share invite link"
                  className="inline-flex items-center gap-1 hover:text-[#F4F4F5]"
                >
                  {copiedShare ? (
                    <>
                      <Check className="h-3 w-3 text-[#2EB88A]" strokeWidth={1.5} />
                      <span className="text-[#2EB88A]">Copied link</span>
                    </>
                  ) : (
                    <>
                      <Share2 className="h-3 w-3" strokeWidth={1.5} />
                      <span>Share</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* Listener Avatar Stack */}
            <button
              type="button"
              onClick={() => {
                setDrawerTab('queue');
                setQueueOpen(true);
              }}
              aria-label={`${roomState.listenerCount} connected listeners`}
              title="Connected listeners"
              className="hidden items-center gap-2 rounded-[10px] border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 text-xs text-[#F4F4F5] hover:bg-white/[0.08] sm:inline-flex"
            >
              <span className="flex -space-x-1.5">
                {onlineMembers.slice(0, 3).map((m) => (
                  <span
                    key={m.id}
                    className="flex h-5 w-5 items-center justify-center rounded-full border border-[#0B0B0D] bg-white/[0.12] text-[9px] font-semibold text-[#F4F4F5]"
                  >
                    {getInitials(m.name)}
                  </span>
                ))}
              </span>
              <span className="font-mono text-[11px] tabular-nums text-[#A1A1AA]">
                {roomState.listenerCount}
              </span>
            </button>

            {isHost && (
              <button
                type="button"
                onClick={sw.toggleLock}
                aria-label={roomState.controlsLocked ? 'Unlock room controls' : 'Lock room controls'}
                aria-pressed={roomState.controlsLocked}
                title={roomState.controlsLocked ? 'Unlock controls for listeners' : 'Lock controls to host only'}
                className={`flex h-8 items-center gap-1.5 rounded-[10px] border px-2.5 text-xs font-medium transition-colors ${
                  roomState.controlsLocked
                    ? 'border-[#2EB88A]/35 bg-[#2EB88A]/15 text-[#2EB88A]'
                    : 'border-white/[0.08] bg-white/[0.04] text-[#A1A1AA] hover:text-[#F4F4F5]'
                }`}
              >
                {roomState.controlsLocked ? (
                  <Lock className="h-3.5 w-3.5" strokeWidth={1.5} />
                ) : (
                  <Unlock className="h-3.5 w-3.5" strokeWidth={1.5} />
                )}
                <span className="hidden md:inline">
                  {roomState.controlsLocked ? 'Locked' : 'Lock'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setDrawerTab('queue');
                setQueueOpen(true);
              }}
              aria-label="Open queue drawer"
              className="flex h-8 items-center gap-1.5 rounded-[10px] border border-white/[0.08] bg-white/[0.04] px-2.5 text-xs font-medium text-[#F4F4F5] transition-colors hover:bg-white/[0.08]"
            >
              <ListMusic className="h-3.5 w-3.5 text-[#2EB88A]" strokeWidth={1.5} />
              <span className="hidden sm:inline">Queue</span>
              {roomState.queue.length > 0 && (
                <span className="rounded-[6px] bg-white/[0.1] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#F4F4F5]">
                  {roomState.queue.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setDrawerTab('history');
                setQueueOpen(true);
              }}
              aria-label="Open history drawer"
              className="flex h-8 items-center gap-1.5 rounded-[10px] border border-white/[0.08] bg-white/[0.04] px-2.5 text-xs font-medium text-[#F4F4F5] transition-colors hover:bg-white/[0.08]"
            >
              <History className="h-3.5 w-3.5 text-[#A1A1AA]" strokeWidth={1.5} />
              <span className="hidden sm:inline">History</span>
            </button>

            <button
              type="button"
              onClick={() => {
                sw.leaveRoom();
                onLeaveNavigate();
              }}
              aria-label="Leave room"
              title="Leave room"
              className="flex h-8 w-8 items-center justify-center rounded-[10px] border border-white/[0.08] bg-white/[0.04] text-[#A1A1AA] transition-colors hover:border-rose-500/40 hover:text-rose-300"
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 pt-6 sm:px-6">
        {!sw.socketConnected && (
          <div className="flex items-center gap-2.5 rounded-[12px] border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
            <WifiOff className="h-4 w-4 shrink-0" strokeWidth={1.5} />
            <span>Reconnecting to SyncWave server...</span>
          </div>
        )}

        {playbackError && playbackError !== dismissedErrorKey && (
          <div className="flex items-center justify-between gap-3 rounded-[12px] border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            <div className="flex min-w-0 items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" strokeWidth={1.5} />
              <span>{playbackError}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={sw.play}
                className="rounded-[8px] bg-rose-400 px-3 py-1.5 font-medium text-[#0B0B0D]"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={() => setDismissedErrorKey(playbackError)}
                aria-label="Dismiss playback error"
                className="rounded-[8px] p-1 text-rose-300 hover:bg-rose-500/20"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.5} />
              </button>
            </div>
          </div>
        )}

        {sw.audioBlocked && (
          <div className="flex items-center justify-between gap-3 rounded-[12px] border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
            <span>Tap Enable Audio so your browser starts synchronized WebRTC playback.</span>
            <button
              type="button"
              onClick={() => void sw.retryAudioPlay()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-[8px] bg-[#2EB88A] px-3 py-1.5 font-medium text-[#071410]"
            >
              <Volume2 className="h-3.5 w-3.5" strokeWidth={1.5} />
              Enable Audio
            </button>
          </div>
        )}

        <NowPlayingCard
          playback={roomState.playback}
          serverOffsetMs={sw.serverOffsetMs}
          shuffle={roomState.shuffle}
          repeat={roomState.repeat}
          controlsLocked={roomState.controlsLocked}
          isHost={isHost}
          hasPrevious={roomState.hasPrevious}
          hasNextInQueue={roomState.queue.length > 0}
          isMuted={sw.isMuted}
          volume={sw.volume}
          audioConnected={sw.audioConnected}
          targetBufferMs={roomState.syncConfig.targetBufferMs}
          syncDriftDetected={sw.syncDriftDetected}
          syncStats={sw.syncStats}
          relayStatus={roomState.relayStatus}
          onChangeTargetBuffer={sw.setTargetBufferMs}
          onResyncAudio={() => void sw.resyncAudio()}
          onPlay={sw.play}
          onPause={sw.pause}
          onPrevious={sw.previous}
          onSkip={sw.next}
          onSeek={sw.seek}
          onToggleShuffle={sw.toggleShuffle}
          onToggleRepeat={() => sw.toggleRepeat()}
          onToggleMute={sw.toggleMute}
          onVolumeChange={sw.setVolumeValue}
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
                : 'Catalog'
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
          currentVideoId={activeTrack?.videoId}
          isPlaying={isPlaying}
          controlsLockedForMe={controlsLockedForMe}
          recentlyAddedIds={recentlyAddedIds}
          onAddTrack={handleAddTrack}
          onPlayNow={sw.playNow}
        />
      </main>

      {/* Floating 375px Mobile Mini-Player Card */}
      {activeTrack && (
        <div className="pointer-events-none fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 sm:hidden">
          <div className="pointer-events-auto overflow-hidden rounded-[16px] border border-white/[0.12] bg-[#141419]/[0.96] shadow-[0_14px_36px_rgba(0,0,0,0.82)] backdrop-blur-xl">
            <div className="h-[2px] w-full bg-white/[0.1]">
              <div className="h-full bg-[#2EB88A]" style={{ width: `${miniProgressPct}%` }} />
            </div>
            <div className="flex items-center justify-between gap-3 px-3 py-2.5">
              <button
                type="button"
                onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                title="Scroll to player"
              >
                <img
                  src={activeTrack.artwork}
                  alt={activeTrack.title}
                  className="h-10 w-10 shrink-0 rounded-[8px] border border-white/[0.08] object-cover"
                />
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-[#F4F4F5]">{activeTrack.title}</p>
                  <p className="truncate text-[11px] text-[#A1A1AA]">{activeTrack.artist}</p>
                </div>
              </button>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={controlsLockedForMe || isLoading}
                  onClick={isPlaying ? sw.pause : sw.play}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="flex h-11 w-11 items-center justify-center rounded-full bg-[#F4F4F5] text-[#0B0B0D] disabled:opacity-35"
                >
                  {isLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
                  ) : isPlaying ? (
                    <Pause className="h-4 w-4" strokeWidth={1.75} />
                  ) : (
                    <Play className="h-4 w-4 translate-x-0.5" strokeWidth={1.75} />
                  )}
                </button>
                <button
                  type="button"
                  disabled={controlsLockedForMe}
                  onClick={sw.next}
                  aria-label="Next track"
                  className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-white/[0.08] bg-white/[0.05] text-[#F4F4F5] disabled:opacity-35"
                >
                  <SkipForward className="h-4 w-4" strokeWidth={1.5} />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Toast Stack */}
      {sw.toasts.length > 0 && (
        <div className="fixed bottom-20 left-4 z-50 flex max-w-xs flex-col gap-2 sm:bottom-4">
          {sw.toasts.map((t) => (
            <div
              key={t.id}
              className="surface-glass flex items-center justify-between gap-2.5 rounded-[12px] px-3.5 py-2.5 text-xs text-[#F4F4F5]"
            >
              <span>{t.message}</span>
              <button
                type="button"
                onClick={() => sw.dismissToast(t.id)}
                aria-label="Dismiss notification"
                className="rounded p-0.5 text-[#A1A1AA] hover:text-[#F4F4F5]"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.5} />
              </button>
            </div>
          ))}
        </div>
      )}

      <QueueDrawer
        open={queueOpen}
        activeTab={drawerTab}
        onChangeTab={setDrawerTab}
        onClose={() => setQueueOpen(false)}
        currentTrack={activeTrack}
        queue={roomState.queue}
        historyTracks={sw.historyTracks}
        members={roomState.members}
        listenerCount={roomState.listenerCount}
        controlsLockedForMe={controlsLockedForMe}
        onRemoveFromQueue={sw.removeFromQueue}
        onReorderQueue={sw.reorderQueue}
        onAddToQueue={handleAddTrack}
        onPlayNow={sw.playNow}
        onClearHistory={sw.clearHistory}
      />

      <DebugOverlay
        open={debugOpen}
        onClose={() => setDebugOpen(false)}
        roomState={roomState}
        serverOffsetMs={sw.serverOffsetMs}
        clockRttMs={sw.clockRttMs}
        syncStats={sw.syncStats}
        connectionQuality={sw.connectionQuality}
        droppedPackets={sw.droppedPackets}
        audioConnected={sw.audioConnected}
        audioBlocked={sw.audioBlocked}
        socketConnected={sw.socketConnected}
      />
    </div>
  );
}
