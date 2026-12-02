'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  RemoteAudioTrack,
  Room,
  RoomEvent,
  Track as LiveKitTrack,
} from 'livekit-client';
import { resolveLivekitUrl } from '@/lib/api';
import { relayTrackAudioInBrowser } from '@/lib/audioRelay';
import {
  acquireScreenWakeLock,
  applyAudioOutputSettings,
  applyMusicBufferTarget,
  attachRemoteAudioStream,
  releaseScreenWakeLock,
  resyncAudioElement,
  resumeAudioSession,
  syncMediaSession,
  unlockAudioSync,
} from '@/lib/audioUnlock';
import { useRoomSocket } from '@/hooks/useRoomSocket';
import type {
  RepeatMode,
  RoomError,
  RoomJoinedPayload,
  RoomState,
  RoomToast,
  SyncStats,
  Track,
} from '@/lib/types';

interface SyncWaveContextValue {
  clientId: string;
  roomState: RoomState | null;
  socketConnected: boolean;
  audioConnected: boolean;
  audioBlocked: boolean;
  connectionQuality: string;
  isMuted: boolean;
  volume: number;
  serverOffsetMs: number;
  clockRttMs: number | null;
  syncStats: SyncStats;
  syncDriftDetected: boolean;
  droppedPackets: number;
  historyTracks: Track[];
  lastError: RoomError | null;
  toasts: RoomToast[];
  joining: boolean;
  creating: boolean;
  clearError: () => void;
  dismissToast: (id: string) => void;
  unlockAudioGesture: () => void;
  retryAudioPlay: () => Promise<void>;
  resyncAudio: () => Promise<void>;
  toggleMute: () => void;
  setVolumeValue: (val: number) => void;
  setTargetBufferMs: (ms: number) => void;
  createRoom: (opts: { roomName?: string; displayName?: string }) => Promise<{ pin: string; name: string }>;
  joinRoom: (pin: string, displayName?: string) => Promise<RoomJoinedPayload>;
  leaveRoom: () => void;
  play: () => void;
  pause: () => void;
  seek: (positionMs: number) => void;
  next: () => void;
  previous: () => void;
  toggleRepeat: (mode?: RepeatMode) => void;
  toggleShuffle: () => void;
  toggleLock: () => void;
  addToQueue: (track: Track) => void;
  playNow: (track: Track) => void;
  removeFromQueue: (queueItemId: string) => void;
  reorderQueue: (fromIndex: number, toIndex: number) => void;
  clearHistory: () => void;
}

const SyncWaveContext = createContext<SyncWaveContextValue | null>(null);

export function useSyncWave(): SyncWaveContextValue {
  const ctx = useContext(SyncWaveContext);
  if (!ctx) {
    throw new Error('useSyncWave must be used within SyncWaveProvider');
  }
  return ctx;
}

export function SyncWaveProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const livekitRoomRef = useRef<Room | null>(null);
  const remoteTrackRef = useRef<RemoteAudioTrack | null>(null);
  const remotePublicationRef = useRef<unknown>(null);
  const attachedTrackIdRef = useRef<string | null>(null);
  const activeLivekitKeyRef = useRef<string | null>(null);
  const relayAbortRef = useRef<{ relayId: string; controller: AbortController } | null>(null);

  const [audioConnected, setAudioConnected] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [connectionQuality, setConnectionQuality] = useState<string>('unknown');
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [historyTracks, setHistoryTracks] = useState<Track[]>([]);
  const [syncDriftDetected, setSyncDriftDetected] = useState(false);
  const [droppedPackets, setDroppedPackets] = useState(0);
  const [syncStats, setSyncStats] = useState<SyncStats>({
    bufferDelayMs: null,
    jitterMs: null,
    rttMs: null,
  });

  const isMutedRef = useRef(isMuted);
  const volumeRef = useRef(volume);
  const targetBufferMsRef = useRef(400);
  const appliedTargetMsRef = useRef<number | null>(null);

  isMutedRef.current = isMuted;
  volumeRef.current = volume;

  useEffect(() => {
    try {
      const savedHistory = window.localStorage.getItem('syncwave_history_v1');
      if (savedHistory) {
        const parsed = JSON.parse(savedHistory) as Track[];
        if (Array.isArray(parsed)) setHistoryTracks(parsed.slice(0, 40));
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const mergeIntoHistory = useCallback((incoming: Track[]) => {
    if (!incoming || incoming.length === 0) return;
    setHistoryTracks((prev) => {
      const map = new Map<string, Track>();
      for (const t of incoming) {
        if (t?.videoId && !map.has(t.videoId)) {
          map.set(t.videoId, {
            videoId: t.videoId,
            title: t.title,
            artist: t.artist,
            artwork: t.artwork,
            durationSec: t.durationSec || 0,
            addedBy: t.addedBy,
            playedAt: t.playedAt || Date.now(),
          });
        }
      }
      for (const t of prev) {
        if (t?.videoId && !map.has(t.videoId)) map.set(t.videoId, t);
      }
      const merged = Array.from(map.values()).slice(0, 40);
      try {
        window.localStorage.setItem('syncwave_history_v1', JSON.stringify(merged));
      } catch {
        // Ignore quota issues
      }
      return merged;
    });
  }, []);

  const applyEffectiveOutput = useCallback(() => {
    applyAudioOutputSettings(audioRef.current, {
      volume: volumeRef.current,
      muted: isMutedRef.current,
    });
  }, []);

  const disconnectLiveKit = useCallback(async () => {
    activeLivekitKeyRef.current = null;
    if (relayAbortRef.current) {
      relayAbortRef.current.controller.abort();
      relayAbortRef.current = null;
    }
    remoteTrackRef.current = null;
    remotePublicationRef.current = null;
    attachedTrackIdRef.current = null;
    appliedTargetMsRef.current = null;

    const existing = livekitRoomRef.current;
    livekitRoomRef.current = null;
    if (existing) {
      await existing.disconnect().catch(() => {});
    }

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.srcObject = null;
      audioRef.current.removeAttribute('src');
    }

    setAudioConnected(false);
    setAudioBlocked(false);
    setConnectionQuality('unknown');
    setSyncDriftDetected(false);
    setDroppedPackets(0);
    setSyncStats({ bufferDelayMs: null, jitterMs: null, rttMs: null });
    void releaseScreenWakeLock();
  }, []);

  const connectLiveKit = useCallback(
    async (joined: RoomJoinedPayload) => {
      const key = `${joined.pin}:${joined.livekit.participantId}:${joined.livekit.token}`;
      if (activeLivekitKeyRef.current === key && livekitRoomRef.current) {
        return;
      }

      await disconnectLiveKit();
      activeLivekitKeyRef.current = key;
      const livekitUrl = resolveLivekitUrl(joined.livekit.url);
      targetBufferMsRef.current = joined.roomState.syncConfig?.targetBufferMs || 400;

      const lkRoom = new Room({
        adaptiveStream: false,
        dynacast: false,
      });
      livekitRoomRef.current = lkRoom;

      const attachTrack = async (track: RemoteAudioTrack, publication?: unknown) => {
        remoteTrackRef.current = track;
        remotePublicationRef.current = publication;
        appliedTargetMsRef.current = targetBufferMsRef.current;
        applyMusicBufferTarget(track, publication, targetBufferMsRef.current);

        const msTrack = track.mediaStreamTrack;
        if (!msTrack) return;

        if (attachedTrackIdRef.current === msTrack.id) {
          applyEffectiveOutput();
          return;
        }
        attachedTrackIdRef.current = msTrack.id;

        const played = await attachRemoteAudioStream(audioRef.current, msTrack);
        applyEffectiveOutput();
        setAudioConnected(true);
        setAudioBlocked(!played);
      };

      lkRoom.on(RoomEvent.TrackSubscribed, async (track, publication) => {
        if (track.kind === LiveKitTrack.Kind.Audio && track instanceof RemoteAudioTrack) {
          await attachTrack(track, publication);
        }
      });

      lkRoom.on(RoomEvent.TrackUnsubscribed, (track) => {
        if (track.kind === LiveKitTrack.Kind.Audio) {
          remoteTrackRef.current = null;
          remotePublicationRef.current = null;
          attachedTrackIdRef.current = null;
          setAudioConnected(false);
        }
      });

      lkRoom.on(RoomEvent.AudioPlaybackStatusChanged, () => {
        setAudioBlocked(!lkRoom.canPlaybackAudio);
      });

      lkRoom.on(RoomEvent.ConnectionQualityChanged, (quality, participant) => {
        if (participant === lkRoom.localParticipant || participant?.identity?.includes('broadcaster')) {
          setConnectionQuality(String(quality));
        }
      });

      lkRoom.on(RoomEvent.Disconnected, () => {
        if (livekitRoomRef.current === lkRoom) {
          remoteTrackRef.current = null;
          remotePublicationRef.current = null;
          attachedTrackIdRef.current = null;
          setAudioConnected(false);
          setConnectionQuality('lost');
        }
      });

      try {
        await lkRoom.connect(livekitUrl, joined.livekit.token);
        await lkRoom.startAudio().catch(() => {});
        setConnectionQuality(String(lkRoom.localParticipant.connectionQuality || 'good'));

        for (const participant of lkRoom.remoteParticipants.values()) {
          for (const pub of participant.audioTrackPublications.values()) {
            if (pub.track instanceof RemoteAudioTrack) {
              await attachTrack(pub.track, pub);
            }
          }
        }
      } catch (err) {
        console.error('[LiveKit] Connect error:', err);
        setAudioConnected(false);
      }
    },
    [applyEffectiveOutput, disconnectLiveKit],
  );

  const emitRelayFailedRef = useRef<(relayId: string, reason: string) => void>(() => {});

  const handleRelayRequest = useCallback(
    (payload: { relayId: string; relayToken: string; videoId: string; pin: string }) => {
      const { relayId, relayToken, videoId } = payload;
      if (!relayId || !relayToken || !videoId) return;

      if (relayAbortRef.current) {
        relayAbortRef.current.controller.abort();
      }
      const controller = new AbortController();
      relayAbortRef.current = { relayId, controller };

      relayTrackAudioInBrowser({
        relayId,
        relayToken,
        videoId,
        signal: controller.signal,
      })
        .catch((err) => {
          if (controller.signal.aborted) return;
          const reason = err instanceof Error ? err.message : String(err);
          emitRelayFailedRef.current(relayId, reason);
        })
        .finally(() => {
          if (relayAbortRef.current?.relayId === relayId) {
            relayAbortRef.current = null;
          }
        });
    },
    [],
  );

  const handleRelayCancel = useCallback((payload: { relayId?: string }) => {
    const relayId = String(payload?.relayId || '').trim();
    if (
      relayAbortRef.current &&
      (!relayId || relayAbortRef.current.relayId === relayId)
    ) {
      relayAbortRef.current.controller.abort();
      relayAbortRef.current = null;
    }
  }, []);

  const sock = useRoomSocket({
    onJoinedLivekit: (joined) => {
      void connectLiveKit(joined);
    },
    onLeftRoom: () => {
      void disconnectLiveKit();
    },
    onRelayRequest: handleRelayRequest,
    onRelayCancel: handleRelayCancel,
  });

  emitRelayFailedRef.current = sock.emitRelayFailed;

  // Apply targetBufferMs & sync history cleanly when authoritative state updates
  const roomState = sock.roomState;
  useEffect(() => {
    if (!roomState) return;
    const incoming: Track[] = [];
    if (roomState.playback.track) incoming.push(roomState.playback.track);
    if (Array.isArray(roomState.history)) incoming.push(...roomState.history);
    if (incoming.length > 0) mergeIntoHistory(incoming);

    const targetMs = roomState.syncConfig?.targetBufferMs || 400;
    targetBufferMsRef.current = targetMs;
    if (
      remoteTrackRef.current &&
      appliedTargetMsRef.current !== targetMs
    ) {
      appliedTargetMsRef.current = targetMs;
      applyMusicBufferTarget(remoteTrackRef.current, remotePublicationRef.current, targetMs);
    }
  }, [mergeIntoHistory, roomState]);

  // Screen Wake Lock + MediaSession sync while inside room
  const playbackTrack = roomState?.playback.track ?? null;
  const playbackStatus = roomState?.playback.state ?? 'idle';
  useEffect(() => {
    if (!roomState) {
      void releaseScreenWakeLock();
      return;
    }
    if (playbackStatus === 'playing') {
      void acquireScreenWakeLock();
    } else {
      void releaseScreenWakeLock();
    }
    syncMediaSession(playbackTrack, playbackStatus, {
      onPlay: sock.play,
      onPause: sock.pause,
      onNext: sock.next,
      onPrevious: sock.previous,
      onSeekTo: (sec) => sock.seek(Math.round(sec * 1000)),
    });
  }, [playbackStatus, playbackTrack, roomState, sock.next, sock.pause, sock.play, sock.previous, sock.seek]);

  // Mobile background/foreground recovery: resume AudioContext & LiveKit playback automatically
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && livekitRoomRef.current) {
        void resumeAudioSession(livekitRoomRef.current, audioRef.current).then((ok) => {
          if (ok) setAudioBlocked(false);
        });
        if (roomState?.playback.state === 'playing') {
          void acquireScreenWakeLock();
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [roomState?.playback.state]);

  // WebRTC stats telemetry every 2s (reports jitter/delay to server & drives quiet sync pill)
  useEffect(() => {
    if (!audioConnected) return;
    let prevDelay = 0;
    let prevEmitted = 0;
    let driftCount = 0;

    const timer = setInterval(async () => {
      const track = remoteTrackRef.current;
      if (!track || typeof track.getRTCStatsReport !== 'function') return;

      try {
        const stats = await track.getRTCStatsReport();
        if (!stats) return;

        let bufferDelayMs: number | null = null;
        let jitterMs: number | null = null;
        let rttMs: number | null = null;
        let packetsLost = 0;

        stats.forEach((report) => {
          if (report.type === 'inbound-rtp' && report.kind === 'audio') {
            if (typeof report.jitter === 'number') {
              jitterMs = Math.round(report.jitter * 1000);
            }
            if (typeof report.packetsLost === 'number') {
              packetsLost = Math.max(0, report.packetsLost);
            }
            if (
              typeof report.jitterBufferDelay === 'number' &&
              typeof report.jitterBufferEmittedCount === 'number'
            ) {
              const deltaDelay = report.jitterBufferDelay - prevDelay;
              const deltaEmitted = report.jitterBufferEmittedCount - prevEmitted;
              prevDelay = report.jitterBufferDelay;
              prevEmitted = report.jitterBufferEmittedCount;
              if (deltaEmitted > 0) {
                bufferDelayMs = Math.round((deltaDelay / deltaEmitted) * 1000);
              }
            }
          }
          if (
            report.type === 'candidate-pair' &&
            report.state === 'succeeded' &&
            typeof report.currentRoundTripTime === 'number'
          ) {
            rttMs = Math.round(report.currentRoundTripTime * 1000);
          }
        });

        setDroppedPackets(packetsLost);
        setSyncStats((prev) => ({
          bufferDelayMs: bufferDelayMs ?? prev.bufferDelayMs,
          jitterMs: jitterMs ?? prev.jitterMs,
          rttMs: rttMs ?? prev.rttMs,
        }));

        if (bufferDelayMs !== null) {
          sock.emitSyncReport({ bufferDelayMs, jitterMs, rttMs });
          if (Math.abs(bufferDelayMs - targetBufferMsRef.current) > 150) {
            driftCount++;
            if (driftCount >= 3) setSyncDriftDetected(true);
          } else {
            driftCount = 0;
            setSyncDriftDetected(false);
          }
        }
      } catch {
        // Ignore transient WebRTC stats errors
      }
    }, 2000);

    return () => clearInterval(timer);
  }, [audioConnected, sock.emitSyncReport]);

  const unlockAudioGesture = useCallback(() => {
    unlockAudioSync(audioRef.current);
    if (livekitRoomRef.current) {
      void resumeAudioSession(livekitRoomRef.current, audioRef.current).then((ok) => {
        if (ok) setAudioBlocked(false);
      });
    }
  }, []);

  const retryAudioPlay = useCallback(async () => {
    const ok = await resumeAudioSession(livekitRoomRef.current, audioRef.current);
    setAudioBlocked(!ok);
  }, []);

  const resyncAudio = useCallback(async () => {
    const track = remoteTrackRef.current;
    if (!track) return;
    applyMusicBufferTarget(track, remotePublicationRef.current, targetBufferMsRef.current);
    if (track.mediaStreamTrack) {
      const ok = await resyncAudioElement(audioRef.current, track.mediaStreamTrack, {
        volume: volumeRef.current,
        muted: isMutedRef.current,
      });
      setAudioBlocked(!ok);
      setSyncDriftDetected(false);
    }
  }, []);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      isMutedRef.current = next;
      applyEffectiveOutput();
      return next;
    });
  }, [applyEffectiveOutput]);

  const setVolumeValue = useCallback(
    (val: number) => {
      const safeVal = Math.max(0, Math.min(1, Number(val.toFixed(2))));
      setVolume(safeVal);
      volumeRef.current = safeVal;
      const nextMuted = safeVal === 0;
      setIsMuted(nextMuted);
      isMutedRef.current = nextMuted;
      applyEffectiveOutput();
    },
    [applyEffectiveOutput],
  );

  // Wrapped controls ensure any tap on a phone also resumes browser audio session cleanly
  const wrapGesture = useCallback(
    <T extends unknown[]>(fn: (...args: T) => void) =>
      (...args: T) => {
        unlockAudioGesture();
        fn(...args);
      },
    [unlockAudioGesture],
  );

  const playWithGesture = useCallback(() => {
    unlockAudioGesture();
    sock.play();
  }, [sock.play, unlockAudioGesture]);

  const pauseWithGesture = useCallback(() => {
    unlockAudioGesture();
    sock.pause();
  }, [sock.pause, unlockAudioGesture]);

  const seekWithGesture = useCallback(
    (ms: number) => {
      unlockAudioGesture();
      sock.seek(ms);
    },
    [sock.seek, unlockAudioGesture],
  );

  const nextWithGesture = useCallback(() => {
    unlockAudioGesture();
    sock.next();
  }, [sock.next, unlockAudioGesture]);

  const previousWithGesture = useCallback(() => {
    unlockAudioGesture();
    sock.previous();
  }, [sock.previous, unlockAudioGesture]);

  const clearHistory = useCallback(() => {
    setHistoryTracks([]);
    try {
      window.localStorage.removeItem('syncwave_history_v1');
    } catch {
      // Ignore
    }
  }, []);

  // Global keyboard shortcuts when inside room
  const hasRoom = Boolean(roomState);
  useEffect(() => {
    if (!hasRoom) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }

      if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (tag === 'BUTTON') return;
        e.preventDefault();
        if (playbackStatus === 'playing') pauseWithGesture();
        else if (playbackTrack || (roomState?.queue.length ?? 0) > 0) playWithGesture();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.code === 'ArrowRight') {
        e.preventDefault();
        nextWithGesture();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.code === 'ArrowLeft') {
        e.preventDefault();
        previousWithGesture();
        return;
      }

      if (e.shiftKey && e.code === 'ArrowUp') {
        e.preventDefault();
        setVolumeValue(Math.min(1, (isMutedRef.current ? 0 : volumeRef.current) + 0.06));
        return;
      }

      if (e.shiftKey && e.code === 'ArrowDown') {
        e.preventDefault();
        setVolumeValue(Math.max(0, volumeRef.current - 0.06));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    hasRoom,
    nextWithGesture,
    pauseWithGesture,
    playbackStatus,
    playbackTrack,
    playWithGesture,
    previousWithGesture,
    roomState?.queue.length,
    setVolumeValue,
  ]);

  return (
    <SyncWaveContext.Provider
      value={{
        clientId: sock.clientId,
        roomState,
        socketConnected: sock.socketConnected,
        audioConnected,
        audioBlocked,
        connectionQuality,
        isMuted,
        volume,
        serverOffsetMs: sock.serverOffsetMs,
        clockRttMs: sock.clockRttMs,
        syncStats,
        syncDriftDetected,
        droppedPackets,
        historyTracks,
        lastError: sock.lastError,
        toasts: sock.toasts,
        joining: sock.joining,
        creating: sock.creating,
        clearError: sock.clearError,
        dismissToast: sock.dismissToast,
        unlockAudioGesture,
        retryAudioPlay,
        resyncAudio,
        toggleMute,
        setVolumeValue,
        setTargetBufferMs: sock.setTargetBufferMs,
        createRoom: sock.createRoom,
        joinRoom: sock.joinRoom,
        leaveRoom: sock.leaveRoom,
        play: playWithGesture,
        pause: pauseWithGesture,
        seek: seekWithGesture,
        next: nextWithGesture,
        previous: previousWithGesture,
        toggleRepeat: sock.toggleRepeat,
        toggleShuffle: sock.toggleShuffle,
        toggleLock: sock.toggleLock,
        addToQueue: useCallback((t: Track) => wrapGesture(sock.addToQueue)(t), [sock.addToQueue, wrapGesture]),
        playNow: useCallback((t: Track) => wrapGesture(sock.playNow)(t), [sock.playNow, wrapGesture]),
        removeFromQueue: sock.removeFromQueue,
        reorderQueue: sock.reorderQueue,
        clearHistory,
      }}
    >
      {/* Permanent audio element mounted once in root provider; never unmounted across routes */}
      <audio
        id="sync-player"
        ref={audioRef}
        playsInline
        autoPlay
        disableRemotePlayback
        className="hidden"
      />
      {children}
    </SyncWaveContext.Provider>
  );
}
