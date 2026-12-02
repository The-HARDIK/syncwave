'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  Volume2,
  VolumeX,
  Disc3,
  Loader2,
  SlidersHorizontal,
  RefreshCw,
  Lock,
} from 'lucide-react';
import { computeLivePositionMs } from '@/lib/clockSync';
import type {
  PlaybackSnapshot,
  RelayStatus,
  RepeatMode,
  SyncStats,
} from '@/lib/types';

interface NowPlayingCardProps {
  playback: PlaybackSnapshot;
  serverOffsetMs: number;
  shuffle: boolean;
  repeat: RepeatMode;
  controlsLocked: boolean;
  isHost: boolean;
  hasPrevious: boolean;
  hasNextInQueue: boolean;
  isMuted: boolean;
  volume: number;
  audioConnected: boolean;
  targetBufferMs: number;
  syncDriftDetected: boolean;
  syncStats: SyncStats;
  relayStatus: RelayStatus;
  onChangeTargetBuffer: (ms: number) => void;
  onResyncAudio: () => void;
  onPlay: () => void;
  onPause: () => void;
  onPrevious: () => void;
  onSkip: () => void;
  onSeek: (positionMs: number) => void;
  onToggleShuffle: () => void;
  onToggleRepeat: () => void;
  onToggleMute: () => void;
  onVolumeChange: (val: number) => void;
}

export function formatTimeMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00';
  const totalSec = Math.floor(ms / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function NowPlayingCard({
  playback,
  serverOffsetMs,
  shuffle,
  repeat,
  controlsLocked,
  isHost,
  hasPrevious,
  hasNextInQueue,
  isMuted,
  volume,
  audioConnected,
  targetBufferMs,
  syncDriftDetected,
  syncStats,
  relayStatus,
  onChangeTargetBuffer,
  onResyncAudio,
  onPlay,
  onPause,
  onPrevious,
  onSkip,
  onSeek,
  onToggleShuffle,
  onToggleRepeat,
  onToggleMute,
  onVolumeChange,
}: NowPlayingCardProps) {
  const [showSyncPopover, setShowSyncPopover] = useState(false);
  const [resyncing, setResyncing] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubMs, setScrubMs] = useState(0);
  const [livePositionMs, setLivePositionMs] = useState(() =>
    computeLivePositionMs(playback, serverOffsetMs),
  );

  const isScrubbingRef = useRef(false);
  const scrubMsRef = useRef(0);

  const track = playback.track;
  const status = playback.state;
  const isPlaying = status === 'playing';
  const isLoading = status === 'loading';
  const lockedForMe = controlsLocked && !isHost;

  // Deterministic requestAnimationFrame clock-synced progress counter (no periodic server polling)
  useEffect(() => {
    setLivePositionMs(computeLivePositionMs(playback, serverOffsetMs));
    if (playback.state !== 'playing') return;

    let rafId = 0;
    const tick = () => {
      if (!isScrubbingRef.current) {
        setLivePositionMs(computeLivePositionMs(playback, serverOffsetMs));
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [playback, serverOffsetMs]);

  const durationMs =
    playback.durationMs || (track?.durationSec ? track.durationSec * 1000 : 0);
  const displayedMs = isScrubbing ? scrubMs : livePositionMs;
  const clampedMs = durationMs > 0 ? Math.min(displayedMs, durationMs) : displayedMs;
  const remainingMs = durationMs > 0 ? Math.max(0, durationMs - clampedMs) : 0;
  const progressPct =
    durationMs > 0 ? Math.min(100, Math.max(0, (clampedMs / durationMs) * 100)) : 0;
  const canSeek = Boolean(track && durationMs > 0 && !isLoading && !lockedForMe);

  const commitSeek = () => {
    if (!isScrubbingRef.current) return;
    isScrubbingRef.current = false;
    setIsScrubbing(false);
    if (!canSeek) return;
    const target = Math.max(0, Math.min(scrubMsRef.current, durationMs));
    setLivePositionMs(target);
    onSeek(target);
  };

  useEffect(() => {
    if (!isScrubbing) return;
    const onGlobalRelease = () => {
      if (!isScrubbingRef.current) return;
      isScrubbingRef.current = false;
      setIsScrubbing(false);
      if (!canSeek) return;
      const target = Math.max(0, Math.min(scrubMsRef.current, durationMs));
      setLivePositionMs(target);
      onSeek(target);
    };
    window.addEventListener('pointerup', onGlobalRelease);
    window.addEventListener('touchend', onGlobalRelease);
    window.addEventListener('mouseup', onGlobalRelease);
    return () => {
      window.removeEventListener('pointerup', onGlobalRelease);
      window.removeEventListener('touchend', onGlobalRelease);
      window.removeEventListener('mouseup', onGlobalRelease);
    };
  }, [canSeek, durationMs, isScrubbing, onSeek]);

  const handleResync = () => {
    setResyncing(true);
    onResyncAudio();
    setTimeout(() => setResyncing(false), 500);
  };

  const driftAlert =
    syncDriftDetected ||
    (syncStats.bufferDelayMs !== null &&
      Math.abs(syncStats.bufferDelayMs - targetBufferMs) > 150);

  return (
    <section
      aria-label="Audio Player"
      className="surface-glass rounded-[20px] p-5 sm:p-6"
    >
      <div className="space-y-5">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          {/* Album Art + Track Metadata */}
          <div className="flex min-w-0 items-center gap-4 sm:gap-5">
            <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-[12px] border border-white/[0.08] bg-[#121216] shadow-[0_10px_28px_rgba(0,0,0,0.45)] sm:h-24 sm:w-24">
              {track?.artwork ? (
                <img
                  src={track.artwork}
                  alt={track.title}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-[#71717A]">
                  <Disc3 className="h-9 w-9" strokeWidth={1.5} />
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowSyncPopover((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-[8px] border px-2.5 py-1 text-[11px] font-medium tabular-nums transition-colors duration-150 ease-out ${
                    driftAlert
                      ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                      : 'border-white/[0.08] bg-white/[0.04] text-[#A1A1AA] hover:text-[#F4F4F5]'
                  }`}
                  title="WebRTC audio buffer and relay details"
                >
                  <SlidersHorizontal className="h-3 w-3 text-[#2EB88A]" strokeWidth={1.5} />
                  {audioConnected ? (
                    syncStats.bufferDelayMs !== null ? (
                      <span>Synced · {syncStats.bufferDelayMs} ms</span>
                    ) : (
                      <span>Synced</span>
                    )
                  ) : (
                    <span>Connecting</span>
                  )}
                </button>

                {relayStatus.mode !== 'idle' && (
                  <span className="inline-flex items-center rounded-[8px] border border-white/[0.08] bg-white/[0.035] px-2 py-1 text-[11px] text-[#71717A]">
                    {relayStatus.label}
                  </span>
                )}

                {controlsLocked && (
                  <span className="inline-flex items-center gap-1 rounded-[8px] border border-white/[0.08] bg-white/[0.04] px-2 py-1 text-[11px] text-[#A1A1AA]">
                    <Lock className="h-3 w-3" strokeWidth={1.5} />
                    {isHost ? 'Locked' : 'Host Locked'}
                  </span>
                )}
              </div>

              <h2
                className="truncate text-lg font-semibold tracking-[-0.02em] text-[#F4F4F5] sm:text-2xl"
                title={track ? track.title : undefined}
              >
                {track ? track.title : 'No Track Active'}
              </h2>
              <p
                className="truncate text-xs text-[#A1A1AA] sm:text-sm"
                title={track ? track.artist : undefined}
              >
                {track
                  ? `${track.artist}${track.addedBy ? ` · ${track.addedBy}` : ''}`
                  : 'Select a track from the catalog or search below.'}
              </p>
            </div>
          </div>

          {/* Transport + Volume */}
          <div className="flex flex-wrap items-center justify-between gap-4 lg:justify-end">
            <div className="flex items-center gap-2 rounded-[12px] border border-white/[0.08] bg-white/[0.035] px-3 py-2">
              <button
                type="button"
                onClick={onToggleMute}
                aria-label={isMuted ? 'Unmute volume' : 'Mute volume'}
                className="text-[#A1A1AA] transition-colors duration-150 hover:text-[#F4F4F5]"
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="h-4 w-4 text-rose-400" strokeWidth={1.5} />
                ) : (
                  <Volume2 className="h-4 w-4" strokeWidth={1.5} />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                suppressHydrationWarning
                value={isMuted ? 0 : volume}
                onChange={(e) => onVolumeChange(Number(e.target.value))}
                aria-label="Volume"
                className="w-20 sm:w-24"
              />
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={onToggleShuffle}
                disabled={lockedForMe}
                aria-label="Toggle shuffle"
                aria-pressed={shuffle}
                title="Shuffle"
                className={`flex h-10 w-10 items-center justify-center rounded-[12px] transition-colors duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-35 ${
                  shuffle
                    ? 'bg-[#2EB88A]/15 text-[#2EB88A]'
                    : 'text-[#A1A1AA] hover:bg-white/[0.06] hover:text-[#F4F4F5]'
                }`}
              >
                <Shuffle className="h-4 w-4" strokeWidth={1.5} />
              </button>

              <button
                type="button"
                onClick={onPrevious}
                disabled={lockedForMe || (!hasPrevious && !track)}
                aria-label="Previous track"
                title="Previous track (Ctrl + Left)"
                className="flex h-10 w-10 items-center justify-center rounded-[12px] text-[#F4F4F5] transition-colors duration-150 ease-out hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <SkipBack className="h-4 w-4" strokeWidth={1.5} />
              </button>

              <button
                type="button"
                onClick={isPlaying ? onPause : onPlay}
                disabled={lockedForMe || isLoading || (!track && !hasNextInQueue)}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
                className="flex h-12 w-12 items-center justify-center rounded-full bg-[#F4F4F5] text-[#0B0B0D] transition-[opacity,transform] duration-150 ease-out hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-35"
              >
                {isLoading ? (
                  <Loader2 className="h-5 w-5 animate-spin" strokeWidth={1.5} />
                ) : isPlaying ? (
                  <Pause className="h-5 w-5" strokeWidth={1.75} />
                ) : (
                  <Play className="h-5 w-5 translate-x-0.5" strokeWidth={1.75} />
                )}
              </button>

              <button
                type="button"
                onClick={onSkip}
                disabled={lockedForMe || (!track && !hasNextInQueue)}
                aria-label="Next track"
                title="Next track (Ctrl + Right)"
                className="flex h-10 w-10 items-center justify-center rounded-[12px] text-[#F4F4F5] transition-colors duration-150 ease-out hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <SkipForward className="h-4 w-4" strokeWidth={1.5} />
              </button>

              <button
                type="button"
                onClick={onToggleRepeat}
                disabled={lockedForMe}
                aria-label={`Repeat mode: ${repeat}`}
                title={`Repeat: ${repeat}`}
                className={`flex h-10 w-10 items-center justify-center rounded-[12px] transition-colors duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-35 ${
                  repeat !== 'off'
                    ? 'bg-[#2EB88A]/15 text-[#2EB88A]'
                    : 'text-[#A1A1AA] hover:bg-white/[0.06] hover:text-[#F4F4F5]'
                }`}
              >
                {repeat === 'one' ? (
                  <Repeat1 className="h-4 w-4" strokeWidth={1.5} />
                ) : (
                  <Repeat className="h-4 w-4" strokeWidth={1.5} />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Interactive Scrub Progress Bar */}
        {track && (
          <div className="space-y-2 pt-1">
            <div className="group relative flex h-5 touch-none items-center">
              <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.12] transition-[height] duration-150 group-hover:h-1.5">
                <div
                  className="h-full rounded-full bg-[#2EB88A]"
                  style={{ width: `${durationMs > 0 ? progressPct : isPlaying ? 100 : 0}%` }}
                />
              </div>

              {canSeek && (
                <>
                  <div
                    className={`pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#F4F4F5] shadow-[0_2px_6px_rgba(0,0,0,0.6)] transition-opacity duration-150 ${
                      isScrubbing ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                    }`}
                    style={{ left: `${progressPct}%` }}
                  />
                  <input
                    type="range"
                    min={0}
                    max={durationMs}
                    step={500}
                    value={clampedMs}
                    aria-label="Seek track position"
                    onPointerDown={() => {
                      isScrubbingRef.current = true;
                      scrubMsRef.current = clampedMs;
                      setScrubMs(clampedMs);
                      setIsScrubbing(true);
                    }}
                    onTouchStart={() => {
                      isScrubbingRef.current = true;
                      scrubMsRef.current = clampedMs;
                      setScrubMs(clampedMs);
                      setIsScrubbing(true);
                    }}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      scrubMsRef.current = val;
                      setScrubMs(val);
                      if (!isScrubbingRef.current && canSeek) {
                        setLivePositionMs(val);
                        onSeek(val);
                      }
                    }}
                    onPointerUp={commitSeek}
                    onTouchEnd={commitSeek}
                    onMouseUp={commitSeek}
                    onPointerCancel={() => {
                      if (isScrubbingRef.current) {
                        commitSeek();
                      }
                    }}
                    onKeyUp={(e) => {
                      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                        isScrubbingRef.current = true;
                        commitSeek();
                      }
                    }}
                    className="absolute inset-0 z-10 h-full w-full cursor-pointer touch-none opacity-0"
                  />
                </>
              )}
            </div>

            <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-[#A1A1AA]">
              <span>{formatTimeMs(clampedMs)}</span>
              <span>{durationMs > 0 ? `-${formatTimeMs(remainingMs)}` : 'LIVE'}</span>
            </div>
          </div>
        )}

        {/* Quiet Sync Diagnostics Popover */}
        {showSyncPopover && (
          <div className="surface-subtle rounded-[12px] p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-medium text-[#F4F4F5]">
                  WebRTC Music Jitter Target ({targetBufferMs} ms)
                </p>
                <p className="mt-0.5 text-[11px] tabular-nums text-[#A1A1AA]">
                  Buffer: {syncStats.bufferDelayMs ?? '—'} ms · Jitter: {syncStats.jitterMs ?? '—'} ms · RTT:{' '}
                  {syncStats.rttMs ?? '—'} ms
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {[300, 400, 550].map((ms) => (
                  <button
                    key={ms}
                    type="button"
                    disabled={lockedForMe}
                    onClick={() => onChangeTargetBuffer(ms)}
                    className={`rounded-[8px] px-2.5 py-1.5 font-mono text-[11px] font-medium tabular-nums transition-colors duration-150 disabled:opacity-35 ${
                      targetBufferMs === ms
                        ? 'bg-[#2EB88A] text-[#071410]'
                        : 'border border-white/[0.08] bg-white/[0.04] text-[#A1A1AA] hover:text-[#F4F4F5]'
                    }`}
                  >
                    {ms}ms
                  </button>
                ))}
                <button
                  type="button"
                  onClick={handleResync}
                  disabled={!audioConnected}
                  className="inline-flex items-center gap-1 rounded-[8px] border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-[#F4F4F5] transition-colors hover:bg-white/[0.08] disabled:opacity-35"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${resyncing ? 'animate-spin' : ''}`}
                    strokeWidth={1.5}
                  />
                  Re-sync
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
