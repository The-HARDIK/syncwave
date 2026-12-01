'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Disc3,
  Loader2,
  Radio,
  SlidersHorizontal,
  RefreshCw,
} from 'lucide-react';
import type {
  PlaybackProgress,
  RoomListener,
  RoomStatus,
  SyncPreset,
  SyncStats,
  Track,
} from '@/lib/types';

interface NowPlayingCardProps {
  track: Track | null;
  status: RoomStatus;
  playbackProgress: PlaybackProgress;
  hasPrevious: boolean;
  hasNextInQueue: boolean;
  listeners: RoomListener[];
  isMuted: boolean;
  volume: number;
  audioConnected: boolean;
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
  onPlay: () => void;
  onPause: () => void;
  onPrevious: () => void;
  onSkip: () => void;
  onSeek: (positionSec: number) => void;
  onToggleMute: () => void;
  onVolumeChange: (val: number) => void;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.floor(sec);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function NowPlayingCard({
  track,
  status,
  playbackProgress,
  hasPrevious,
  hasNextInQueue,
  listeners,
  isMuted,
  volume,
  audioConnected,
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
  onPlay,
  onPause,
  onPrevious,
  onSkip,
  onSeek,
  onToggleMute,
  onVolumeChange,
}: NowPlayingCardProps) {
  const [showSyncMenu, setShowSyncMenu] = useState(false);
  const [resyncing, setResyncing] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [displayTime, setDisplayTime] = useState(playbackProgress.currentTime || 0);
  const scrubTimeRef = useRef<number>(playbackProgress.currentTime || 0);
  const isScrubbingRef = useRef(false);

  const isPlaying = status === 'playing';
  const isLoading = status === 'loading';

  useEffect(() => {
    if (!isScrubbing) {
      const next = playbackProgress.currentTime || 0;
      setDisplayTime(next);
      scrubTimeRef.current = next;
    }
  }, [playbackProgress.currentTime, track?.videoId, isScrubbing]);

  useEffect(() => {
    if (!isPlaying || isScrubbing) return;
    const timer = setInterval(() => {
      setDisplayTime((prev) => {
        const maxDur = playbackProgress.duration || track?.durationSec || 0;
        const next = prev + 0.5;
        return maxDur > 0 ? Math.min(next, maxDur) : next;
      });
    }, 500);
    return () => clearInterval(timer);
  }, [isPlaying, isScrubbing, playbackProgress.duration, track?.durationSec]);

  const duration = playbackProgress.duration || track?.durationSec || 0;
  const elapsed = Math.min(displayTime, duration || Infinity);
  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (elapsed / duration) * 100)) : 0;
  const canSeek = Boolean(track && duration > 0 && !isLoading);

  const commitSeek = () => {
    isScrubbingRef.current = false;
    if (!canSeek) {
      setIsScrubbing(false);
      return;
    }
    const targetSec = Math.max(0, Math.min(scrubTimeRef.current, duration));
    setIsScrubbing(false);
    setDisplayTime(targetSec);
    onSeek(targetSec);
  };

  const handleResyncClick = () => {
    setResyncing(true);
    onResyncAudio();
    setTimeout(() => setResyncing(false), 600);
  };

  return (
    <section className="relative overflow-hidden rounded-3xl border border-white/10 bg-zinc-900/65 p-5 shadow-2xl backdrop-blur-xl sm:p-7">
      {/* Dynamic Ambient Artwork Aura */}
      {track?.artwork && (
        <div
          className="pointer-events-none absolute -inset-12 opacity-25 blur-3xl saturate-150 transition-all duration-1000"
          style={{
            backgroundImage: `url(${track.artwork})`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
          }}
        />
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-zinc-950/60 via-zinc-950/45 to-zinc-950/85" />

      <div className="relative space-y-5">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          {/* Track Artwork + Metadata */}
          <div className="flex items-center gap-4 min-w-0 sm:gap-5">
            <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-2xl border border-white/15 bg-zinc-950 shadow-2xl sm:h-28 sm:w-28">
              {track?.artwork ? (
                <img
                  src={track.artwork}
                  alt={track.title}
                  className={`h-full w-full object-cover transition duration-700 ${
                    isPlaying ? 'scale-[1.03]' : 'scale-100'
                  }`}
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-zinc-700">
                  <Disc3 className="h-10 w-10" />
                </div>
              )}

              {/* Live Animated Soundwave Overlay */}
              {isPlaying && (
                <div className="absolute bottom-1.5 right-1.5 flex h-5 items-end gap-0.5 rounded-md bg-black/70 px-1.5 py-1 backdrop-blur-md">
                  <span className="soundwave-bar w-0.5 rounded-full bg-emerald-400" />
                  <span className="soundwave-bar w-0.5 rounded-full bg-emerald-400" />
                  <span className="soundwave-bar w-0.5 rounded-full bg-emerald-400" />
                  <span className="soundwave-bar w-0.5 rounded-full bg-emerald-400" />
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                    isPlaying
                      ? 'border border-emerald-400/30 bg-emerald-500/15 text-emerald-300'
                      : isLoading
                        ? 'border border-amber-400/30 bg-amber-500/15 text-amber-300'
                        : 'border border-white/10 bg-zinc-800/80 text-zinc-400'
                  }`}
                >
                  <Radio className={`h-3 w-3 ${isPlaying ? 'animate-pulse' : ''}`} />
                  {isPlaying
                    ? 'Live Sync'
                    : isLoading
                      ? 'Loading Track...'
                      : status === 'paused'
                        ? 'Paused'
                        : 'Room Idle'}
                </span>

                <button
                  type="button"
                  onClick={() => setShowSyncMenu((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                    syncDriftDetected
                      ? 'border-amber-400/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                      : audioConnected
                        ? 'border-white/10 bg-white/5 text-zinc-300 hover:border-emerald-400/40 hover:text-emerald-200'
                        : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                  }`}
                  title="WebRTC audio buffer & sync tuning"
                >
                  <SlidersHorizontal className="h-3 w-3 text-emerald-400" />
                  {audioConnected
                    ? syncStats.bufferDelayMs !== null
                      ? `${syncStats.bufferDelayMs}ms${localDelayMs > 0 ? ` +${localDelayMs}ms` : ''} sync`
                      : 'WebRTC Ready'
                    : 'Connecting Stream...'}
                </button>
              </div>

              <h2 className="truncate text-lg font-bold tracking-tight text-white sm:text-2xl">
                {track ? track.title : 'Ready to Jam'}
              </h2>
              <p className="mt-0.5 truncate text-xs text-zinc-300/80 sm:text-sm">
                {track
                  ? `${track.artist}${track.addedBy ? ` • Added by ${track.addedBy}` : ''}`
                  : 'Pick any song below or search YouTube to start synchronized playback.'}
              </p>
            </div>
          </div>

          {/* Transport & Local Volume Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end sm:gap-4">
            <div className="flex items-center gap-2 rounded-full border border-white/10 bg-zinc-950/70 px-3.5 py-2 backdrop-blur-md">
              <button
                type="button"
                onClick={onToggleMute}
                aria-label={isMuted ? 'Unmute local audio' : 'Mute local audio'}
                className="text-zinc-300 transition hover:text-white"
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="h-4 w-4 text-rose-400" />
                ) : (
                  <Volume2 className="h-4 w-4" />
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
                aria-label="Local volume"
                className="w-20 sm:w-24"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleResyncClick}
                disabled={!audioConnected}
                title="Flush local buffer & re-sync with room"
                aria-label="Re-sync audio"
                className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-zinc-950/75 text-zinc-300 transition hover:border-emerald-400/40 hover:text-emerald-300 active:scale-95 disabled:opacity-35"
              >
                <RefreshCw className={`h-4 w-4 ${resyncing ? 'animate-spin text-emerald-400' : ''}`} />
              </button>

              <button
                type="button"
                onClick={onPrevious}
                disabled={!hasPrevious}
                title="Previous track (Ctrl + Left)"
                aria-label="Previous track"
                className="flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-zinc-950/75 text-zinc-100 transition hover:border-white/25 hover:bg-zinc-800 active:scale-95 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <SkipBack className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={isPlaying ? onPause : onPlay}
                disabled={isLoading || (!track && !hasNextInQueue)}
                title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="flex h-13 w-13 items-center justify-center rounded-full bg-white text-zinc-950 shadow-[0_0_24px_-4px_rgba(255,255,255,0.45)] transition hover:scale-105 hover:bg-emerald-400 hover:shadow-emerald-400/40 active:scale-95 disabled:cursor-not-allowed disabled:opacity-35"
              >
                {isLoading ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : isPlaying ? (
                  <Pause className="h-5 w-5 fill-current" />
                ) : (
                  <Play className="h-5 w-5 translate-x-0.5 fill-current" />
                )}
              </button>

              <button
                type="button"
                onClick={onSkip}
                disabled={!track && !hasNextInQueue}
                title="Next track (Ctrl + Right)"
                aria-label="Skip track"
                className="flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-zinc-950/75 text-zinc-100 transition hover:border-white/25 hover:bg-zinc-800 active:scale-95 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <SkipForward className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Interactive Synchronized Progress & Scrub Bar */}
        {track && (
          <div className="space-y-1.5 pt-1">
            <div className="group relative flex h-5 items-center">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10 transition-all group-hover:h-2">
                <div
                  className={`h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-300 ${
                    isScrubbing ? '' : 'transition-[width] duration-300'
                  } ${isPlaying ? 'progress-bar-fill' : ''}`}
                  style={{ width: `${duration > 0 ? progressPct : isPlaying ? 100 : 0}%` }}
                />
              </div>

              {canSeek && (
                <>
                  {/* Draggable thumb indicator */}
                  <div
                    className={`pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_10px_rgba(52,211,153,0.7)] ring-2 ring-emerald-400 transition-opacity ${
                      isScrubbing ? 'scale-110 opacity-100' : 'opacity-0 group-hover:opacity-100'
                    }`}
                    style={{ left: `${progressPct}%` }}
                  />
                  <input
                    type="range"
                    min={0}
                    max={duration}
                    step={0.5}
                    value={elapsed}
                    aria-label="Seek track position"
                    onPointerDown={() => {
                      isScrubbingRef.current = true;
                      setIsScrubbing(true);
                    }}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      scrubTimeRef.current = val;
                      setDisplayTime(val);
                      if (!isScrubbingRef.current && canSeek) {
                        onSeek(val);
                      }
                    }}
                    onPointerUp={commitSeek}
                    onPointerCancel={() => {
                      isScrubbingRef.current = false;
                      setIsScrubbing(false);
                    }}
                    onKeyUp={(e) => {
                      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                        commitSeek();
                      }
                    }}
                    className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
                  />
                </>
              )}
            </div>
            <div className="flex items-center justify-between font-mono text-[11px] text-zinc-400">
              <span>{formatTime(elapsed)}</span>
              <span>{duration > 0 ? formatTime(duration) : 'LIVE'}</span>
            </div>
          </div>
        )}

        {/* Sync Buffer Tuning Panel (Collapsible) */}
        {showSyncMenu && (
          <div className="space-y-3.5 rounded-2xl border border-white/10 bg-zinc-950/85 px-4 py-3.5 text-xs backdrop-blur-md">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="font-semibold text-zinc-100">
                  Room WebRTC Buffer Target ({roomTargetDelayMs}ms)
                </p>
                <p className="text-[11px] text-zinc-400">
                  Synced across all devices
                  {syncStats.jitterMs !== null ? ` • Jitter: ${syncStats.jitterMs}ms` : ''}
                  {syncStats.rttMs !== null ? ` • RTT: ${syncStats.rttMs}ms` : ''}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onToggleAutoAlign(!autoAlign)}
                  className={`rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition ${
                    autoAlign
                      ? 'border border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                      : 'border border-white/10 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                  }`}
                  title="Automatically match room target buffer to the slowest Wi-Fi device"
                >
                  Auto-Align: {autoAlign ? 'ON' : 'OFF'}
                </button>

                {(
                  [
                    { id: 'ultra', label: 'Low (50ms)' },
                    { id: 'balanced', label: 'Balanced (80ms)' },
                    { id: 'stable', label: 'WiFi Safe (140ms)' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeSyncPreset(opt.id)}
                    className={`rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition ${
                      syncPreset === opt.id
                        ? 'bg-emerald-500 text-zinc-950'
                        : 'border border-white/10 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {listeners.some((l) => typeof l.syncStats?.bufferDelayMs === 'number') && (
              <div className="flex flex-wrap items-center gap-2 border-t border-white/8 pt-2.5 text-[11px] text-zinc-400">
                <span className="font-medium text-zinc-300">Devices:</span>
                {listeners.map((l) => (
                  <span
                    key={l.id}
                    className="rounded-lg border border-white/8 bg-white/5 px-2 py-0.5 text-zinc-300"
                  >
                    {l.name}:{' '}
                    <span className="font-mono text-emerald-300">
                      {typeof l.syncStats?.bufferDelayMs === 'number'
                        ? `${l.syncStats.bufferDelayMs}ms`
                        : '—'}
                    </span>
                  </span>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/8 pt-3">
              <div className="space-y-0.5">
                <p className="font-semibold text-zinc-100">
                  This Device Fine-Tune Delay:{' '}
                  <span className="font-mono text-emerald-400">+{localDelayMs}ms</span>
                </p>
                <p className="text-[11px] text-zinc-400">
                  2ms precision nudge on whichever WebRTC device sounds early
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onLocalDelayChange(localDelayMs - 2)}
                  disabled={localDelayMs <= 0}
                  className="rounded-lg border border-white/10 bg-zinc-900 px-2 py-1 font-mono text-[11px] text-zinc-200 hover:bg-zinc-800 disabled:opacity-35"
                >
                  -2ms
                </button>
                <input
                  type="range"
                  min={0}
                  max={300}
                  step={2}
                  suppressHydrationWarning
                  value={localDelayMs}
                  onChange={(e) => onLocalDelayChange(Number(e.target.value))}
                  aria-label="Device audio delay offset in milliseconds"
                  className="w-28 sm:w-36"
                />
                <button
                  type="button"
                  onClick={() => onLocalDelayChange(localDelayMs + 2)}
                  disabled={localDelayMs >= 300}
                  className="rounded-lg border border-white/10 bg-zinc-900 px-2 py-1 font-mono text-[11px] text-zinc-200 hover:bg-zinc-800 disabled:opacity-35"
                >
                  +2ms
                </button>
                {localDelayMs > 0 && (
                  <button
                    type="button"
                    onClick={() => onLocalDelayChange(0)}
                    className="rounded-lg border border-white/10 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-400 hover:text-white"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>

            <div className="hidden items-center justify-between border-t border-white/5 pt-2 text-[10px] text-zinc-500 sm:flex">
              <span>Shortcuts:</span>
              <span className="font-mono">
                Space (Play/Pause) • Ctrl+←/→ (Prev/Next) • Shift+↑/↓ (Volume)
              </span>
            </div>

            {syncDriftDetected && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                <span>
                  This device&apos;s WebRTC buffer drifted above the room target. Tap Re-sync to
                  flush it.
                </span>
                <button
                  type="button"
                  onClick={handleResyncClick}
                  className="shrink-0 rounded-lg bg-amber-400 px-2.5 py-1 font-semibold text-zinc-950"
                >
                  Re-sync Now
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
