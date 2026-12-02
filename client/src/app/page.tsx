
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  RemoteAudioTrack,
  Room,
  RoomEvent,
  Track as LiveKitTrack,
} from 'livekit-client';
import { io, type Socket } from 'socket.io-client';
import { getServerUrl, joinRoom, resolveLivekitUrl } from '@/lib/api';
import { relayTrackAudioInBrowser } from '@/lib/audioRelay';
import {
  applyAudioOutputSettings,
  applyLowLatencyReceiver,
  attachRemoteAudioStream,
  disposeAudioPipeline,
  resyncAudioElement,
  syncMediaSession,
  unlockAudioSync,
} from '@/lib/audioUnlock';
import {
  SYNC_PRESET_DELAY_SEC,
  type PlaybackProgress,
  type RoomState,
  type RoomSyncConfig,
  type SyncPreset,
  type SyncStats,
  type Track,
} from '@/lib/types';
import { JoinScreen } from '@/components/JoinScreen';
import { RoomScreen } from '@/components/RoomScreen';

export default function HomePage() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const livekitRoomRef = useRef<Room | null>(null);
  const remoteTrackRef = useRef<RemoteAudioTrack | null>(null);
  const remotePublicationRef = useRef<unknown>(null);
  const attachedTrackIdRef = useRef<string | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const relayAbortRef = useRef<{ relayId: string; controller: AbortController } | null>(null);
  const targetDelaySecRef = useRef<number>(SYNC_PRESET_DELAY_SEC.balanced);
  const joinedRef = useRef(false);

  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);

  const [audioConnected, setAudioConnected] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [localDelayMs, setLocalDelayMs] = useState(0);
  const [syncDriftDetected, setSyncDriftDetected] = useState(false);
  const [historyTracks, setHistoryTracks] = useState<Track[]>([]);

  const isMutedRef = useRef(isMuted);
  const volumeRef = useRef(volume);
  const localDelayMsRef = useRef(localDelayMs);
  isMutedRef.current = isMuted;
  volumeRef.current = volume;
  localDelayMsRef.current = localDelayMs;

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('syncwave_local_delay_ms');
      if (saved !== null) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 500) {
          setLocalDelayMs(parsed);
        }
      }
      const savedHistory = window.localStorage.getItem('syncwave_history_v1');
      if (savedHistory) {
        const parsedHistory = JSON.parse(savedHistory) as Track[];
        if (Array.isArray(parsedHistory)) {
          setHistoryTracks(parsedHistory.slice(0, 40));
        }
      }
    } catch {
      // Ignore storage errors on restricted mobile browsers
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
        if (t?.videoId && !map.has(t.videoId)) {
          map.set(t.videoId, t);
        }
      }
      const merged = Array.from(map.values()).slice(0, 40);
      try {
        window.localStorage.setItem('syncwave_history_v1', JSON.stringify(merged));
      } catch {
        // Ignore storage quota issues
      }
      return merged;
    });
  }, []);

  const [syncPreset, setSyncPreset] = useState<SyncPreset>('balanced');
  const [roomTargetDelayMs, setRoomTargetDelayMs] = useState<number>(80);
  const [autoAlign, setAutoAlign] = useState<boolean>(true);
  const appliedTargetSecRef = useRef<number | null>(null);
  const [syncStats, setSyncStats] = useState<SyncStats>({
    bufferDelayMs: null,
    jitterMs: null,
    rttMs: null,
  });
  const [playbackProgress, setPlaybackProgress] = useState<PlaybackProgress>({
    currentTime: 0,
    duration: 0,
  });

  const applyEffectiveOutputSettings = useCallback(() => {
    applyAudioOutputSettings(
      audioRef.current,
      remoteTrackRef.current?.mediaStreamTrack || null,
      {
        volume: volumeRef.current,
        muted: isMutedRef.current,
        delayMs: localDelayMsRef.current,
      },
    );
  }, []);

  const applyRoomTargetDelay = useCallback((delayMs: number) => {
    const delaySec = Math.max(0.04, Math.min(0.4, delayMs / 1000));
    targetDelaySecRef.current = delaySec;
    if (
      remoteTrackRef.current &&
      (appliedTargetSecRef.current === null ||
        Math.abs(appliedTargetSecRef.current - delaySec) > 0.002)
    ) {
      appliedTargetSecRef.current = delaySec;
      applyLowLatencyReceiver(
        remoteTrackRef.current,
        remotePublicationRef.current,
        delaySec,
      );
    }
  }, []);

  const applySyncConfigFromServer = useCallback(
    (cfg?: RoomSyncConfig) => {
      if (!cfg) return;
      setSyncPreset(cfg.preset);
      setRoomTargetDelayMs(cfg.targetDelayMs);
      setAutoAlign(cfg.autoAlign);
      applyRoomTargetDelay(cfg.targetDelayMs);
    },
    [applyRoomTargetDelay],
  );

  const cleanupSession = useCallback(async () => {
    if (relayAbortRef.current) {
      relayAbortRef.current.controller.abort();
      relayAbortRef.current = null;
    }
    socketRef.current?.disconnect();
    socketRef.current = null;
    remoteTrackRef.current = null;
    remotePublicationRef.current = null;
    attachedTrackIdRef.current = null;
    appliedTargetSecRef.current = null;
    disposeAudioPipeline();
    if (livekitRoomRef.current) {
      await livekitRoomRef.current.disconnect().catch(() => { });
      livekitRoomRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.srcObject = null;
      audioRef.current.removeAttribute('src');
    }
    setSocketConnected(false);
    setAudioConnected(false);
    setAudioBlocked(false);
    setSyncDriftDetected(false);
    joinedRef.current = false;
    setRoomState(null);
    setSyncStats({ bufferDelayMs: null, jitterMs: null, rttMs: null });
    setPlaybackProgress({ currentTime: 0, duration: 0 });
  }, []);

  useEffect(() => {
    return () => {
      void cleanupSession();
    };
  }, [cleanupSession]);

  // Poll LiveKit WebRTC stats every 2s without resetting receiver buffer targets mid-stream
  useEffect(() => {
    if (!audioConnected) return;

    let prevDelay = 0;
    let prevEmitted = 0;
    let highDriftStreak = 0;

    const timer = setInterval(async () => {
      const track = remoteTrackRef.current;
      if (!track || typeof track.getRTCStatsReport !== 'function') return;

      try {
        const stats = await track.getRTCStatsReport();
        if (!stats) return;

        let bufferDelayMs: number | null = null;
        let jitterMs: number | null = null;
        let rttMs: number | null = null;

        stats.forEach((report) => {
          if (report.type === 'inbound-rtp' && report.kind === 'audio') {
            if (typeof report.jitter === 'number') {
              jitterMs = Math.round(report.jitter * 1000);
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

        setSyncStats((prev) => ({
          bufferDelayMs: bufferDelayMs ?? prev.bufferDelayMs,
          jitterMs: jitterMs ?? prev.jitterMs,
          rttMs: rttMs ?? prev.rttMs,
        }));

        if (bufferDelayMs !== null) {
          socketRef.current?.emit('SYNC_REPORT', {
            bufferDelayMs,
            jitterMs,
            rttMs,
          });
          const targetMs = Math.round(targetDelaySecRef.current * 1000);
          if (bufferDelayMs > targetMs + 140) {
            highDriftStreak++;
            if (highDriftStreak >= 3) {
              setSyncDriftDetected(true);
            }
          } else {
            highDriftStreak = 0;
            setSyncDriftDetected(false);
          }
        }
      } catch {
        // Ignore transient stats read failures
      }
    }, 2000);

    return () => clearInterval(timer);
  }, [audioConnected]);

  const handleBeforeJoinSync = useCallback(() => {
    // Runs synchronously inside the "Join Room" tap handler
    unlockAudioSync(audioRef.current);
  }, []);

  const handleJoin = useCallback(
    async (pin: string, clientName: string) => {
      setJoining(true);
      setJoinError(null);
      try {
        const res = await joinRoom(pin, clientName);
        const serverUrl = getServerUrl();
        const livekitUrl = resolveLivekitUrl(res.livekitUrl);

        // 1. Connect Socket.io control plane (polling first avoids transient LAN websocket handshake errors, then upgrades)
        const socket = io(serverUrl, {
          auth: { pin, clientName: clientName || res.participantId },
          transports: ['polling', 'websocket'],
          reconnection: true,
          reconnectionDelay: 1000,
          reconnectionDelayMax: 3000,
          reconnectionAttempts: Infinity,
        });
        socketRef.current = socket;

        socket.on('connect', () => {
          setSocketConnected(true);
        });

        socket.on('disconnect', () => {
          setSocketConnected(false);
        });

        socket.on('STATE_SYNC', (nextState: RoomState) => {
          setRoomState(nextState);
          if (nextState.syncConfig) {
            applySyncConfigFromServer(nextState.syncConfig);
          }
          const incomingHistory: Track[] = [];
          if (nextState.currentTrack) incomingHistory.push(nextState.currentTrack);
          if (Array.isArray(nextState.history)) incomingHistory.push(...nextState.history);
          if (incomingHistory.length > 0) {
            mergeIntoHistory(incomingHistory);
          }
          if (nextState.playback) {
            setPlaybackProgress({
              currentTime: nextState.playback.currentTime || 0,
              duration:
                nextState.playback.duration || nextState.currentTrack?.durationSec || 0,
            });
          } else if (!nextState.currentTrack) {
            setPlaybackProgress({ currentTime: 0, duration: 0 });
          }
        });

        socket.on(
          'SYNC_UPDATE',
          (payload: { syncConfig?: RoomSyncConfig; listeners?: RoomState['listeners'] }) => {
            if (payload.syncConfig) {
              applySyncConfigFromServer(payload.syncConfig);
            }
            if (payload.listeners) {
              setRoomState((prev) =>
                prev ? { ...prev, listeners: payload.listeners } : prev,
              );
            }
          },
        );

        socket.on('PROGRESS_SYNC', (progress: PlaybackProgress) => {
          setPlaybackProgress({
            currentTime: progress.currentTime || 0,
            duration: progress.duration || 0,
          });
        });

        socket.on(
          'AUDIO_RELAY_REQUEST',
          (payload: { relayId?: string; relayToken?: string; videoId?: string }) => {
            const relayId = String(payload?.relayId || '').trim();
            const relayToken = String(payload?.relayToken || '').trim();
            const videoId = String(payload?.videoId || '').trim();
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
                socket.emit('AUDIO_RELAY_FAILED', { relayId, reason });
              })
              .finally(() => {
                if (relayAbortRef.current?.relayId === relayId) {
                  relayAbortRef.current = null;
                }
              });
          },
        );

        socket.on('AUDIO_RELAY_CANCEL', (payload: { relayId?: string }) => {
          const relayId = String(payload?.relayId || '').trim();
          if (
            relayAbortRef.current &&
            (!relayId || relayAbortRef.current.relayId === relayId)
          ) {
            relayAbortRef.current.controller.abort();
            relayAbortRef.current = null;
          }
        });

        socket.on('connect_error', (err) => {
          console.warn('[Socket.io] Connection warning:', err.message);
          setSocketConnected(false);
          if (!joinedRef.current) {
            setJoinError(`Realtime sync error (${serverUrl}): ${err.message}`);
          }
        });

        // 2. Connect LiveKit WebRTC room
        const lkRoom = new Room({
          adaptiveStream: false,
          dynacast: false,
        });
        livekitRoomRef.current = lkRoom;

        const attachTrack = async (track: RemoteAudioTrack, publication?: unknown) => {
          remoteTrackRef.current = track;
          remotePublicationRef.current = publication;
          appliedTargetSecRef.current = targetDelaySecRef.current;
          applyLowLatencyReceiver(track, publication, targetDelaySecRef.current);

          const msTrack = track.mediaStreamTrack;
          if (!msTrack) return;

          if (attachedTrackIdRef.current === msTrack.id) {
            applyEffectiveOutputSettings();
            return;
          }
          attachedTrackIdRef.current = msTrack.id;

          const played = await attachRemoteAudioStream(audioRef.current, msTrack);
          applyEffectiveOutputSettings();
          setAudioConnected(true);
          setAudioBlocked(!played);
          // Re-apply receiver hints shortly after RTP stream settles
          setTimeout(() => {
            if (remoteTrackRef.current === track) {
              applyLowLatencyReceiver(track, publication, targetDelaySecRef.current);
            }
          }, 600);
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
            appliedTargetSecRef.current = null;
            disposeAudioPipeline();
            setAudioConnected(false);
          }
        });

        lkRoom.on(RoomEvent.AudioPlaybackStatusChanged, () => {
          setAudioBlocked(!lkRoom.canPlaybackAudio);
        });

        lkRoom.on(RoomEvent.Disconnected, () => {
          remoteTrackRef.current = null;
          remotePublicationRef.current = null;
          attachedTrackIdRef.current = null;
          disposeAudioPipeline();
          setAudioConnected(false);
        });

        try {
          await lkRoom.connect(livekitUrl, res.token);
        } catch (lkErr) {
          const msg = lkErr instanceof Error ? lkErr.message : String(lkErr);
          throw new Error(`LiveKit WebRTC failed (${livekitUrl}): ${msg}`);
        }

        joinedRef.current = true;
        setRoomState(res.roomState);
        const initialHistory: Track[] = [];
        if (res.roomState.currentTrack) initialHistory.push(res.roomState.currentTrack);
        if (Array.isArray(res.roomState.history)) initialHistory.push(...res.roomState.history);
        if (initialHistory.length > 0) {
          mergeIntoHistory(initialHistory);
        }
        if (res.roomState.syncConfig) {
          applySyncConfigFromServer(res.roomState.syncConfig);
        }
        if (res.roomState.playback) {
          setPlaybackProgress(res.roomState.playback);
        }

        // Attach already-subscribed audio track if present right after connect
        for (const participant of lkRoom.remoteParticipants.values()) {
          for (const pub of participant.audioTrackPublications.values()) {
            if (pub.track instanceof RemoteAudioTrack) {
              await attachTrack(pub.track, pub);
            }
          }
        }
      } catch (err) {
        await cleanupSession();
        setJoinError(err instanceof Error ? err.message : 'Unable to join room');
      } finally {
        setJoining(false);
      }
    },
    [applyEffectiveOutputSettings, applySyncConfigFromServer, cleanupSession, mergeIntoHistory],
  );

  const emitPlay = useCallback(() => {
    socketRef.current?.emit('PLAY');
  }, []);

  const emitPause = useCallback(() => {
    socketRef.current?.emit('PAUSE');
  }, []);

  const emitSkip = useCallback(() => {
    socketRef.current?.emit('SKIP');
  }, []);

  const emitPrevious = useCallback(() => {
    socketRef.current?.emit('PREVIOUS');
  }, []);

  const emitSeek = useCallback((positionSec: number) => {
    setPlaybackProgress((prev) => ({
      ...prev,
      currentTime: positionSec,
    }));
    socketRef.current?.emit('SEEK', { positionSec });
  }, []);

  const emitQueueAdd = useCallback((track: Track) => {
    socketRef.current?.emit('QUEUE_ADD', { track });
  }, []);

  const emitPlayNow = useCallback((track: Track) => {
    socketRef.current?.emit('PLAY_NOW', { track });
  }, []);

  const emitQueueRemove = useCallback((queueItemId: string) => {
    socketRef.current?.emit('QUEUE_REMOVE', { queueItemId });
  }, []);

  const handleClearHistory = useCallback(() => {
    setHistoryTracks([]);
    try {
      window.localStorage.removeItem('syncwave_history_v1');
    } catch {
      // Ignore storage error
    }
  }, []);

  // Keep lock-screen / Control Center MediaSession metadata updated without auto-emitting transport controls
  const hasRoom = Boolean(roomState);
  const currentTrack = roomState?.currentTrack ?? null;
  const currentStatus = roomState?.status ?? 'idle';
  useEffect(() => {
    if (!hasRoom) return;
    syncMediaSession(currentTrack, currentStatus);
  }, [hasRoom, currentTrack, currentStatus]);

  const handleRetryAudioPlay = useCallback(async () => {
    if (livekitRoomRef.current) {
      await livekitRoomRef.current.startAudio().catch(() => { });
    }
    if (audioRef.current) {
      try {
        await audioRef.current.play();
        setAudioBlocked(false);
      } catch {
        setAudioBlocked(true);
      }
    }
  }, []);

  const handleChangeSyncPreset = useCallback(
    (preset: SyncPreset) => {
      const nextMs = Math.round(SYNC_PRESET_DELAY_SEC[preset] * 1000);
      setSyncPreset(preset);
      setRoomTargetDelayMs(nextMs);
      applyRoomTargetDelay(nextMs);
      socketRef.current?.emit('SYNC_SETTINGS', { preset });
    },
    [applyRoomTargetDelay],
  );

  const handleToggleAutoAlign = useCallback((nextAuto: boolean) => {
    setAutoAlign(nextAuto);
    socketRef.current?.emit('SYNC_SETTINGS', { autoAlign: nextAuto });
  }, []);

  const handleLocalDelayChange = useCallback((nextDelayMs: number) => {
    const clamped = Math.max(0, Math.min(300, Math.round(nextDelayMs / 2) * 2));
    setLocalDelayMs(clamped);
    localDelayMsRef.current = clamped;
    try {
      window.localStorage.setItem('syncwave_local_delay_ms', String(clamped));
    } catch {
      // Ignore storage failures
    }
    applyEffectiveOutputSettings();
  }, [applyEffectiveOutputSettings]);

  const handleResyncAudio = useCallback(async () => {
    const track = remoteTrackRef.current;
    if (!track) return;
    appliedTargetSecRef.current = targetDelaySecRef.current;
    applyLowLatencyReceiver(
      track,
      remotePublicationRef.current,
      targetDelaySecRef.current,
    );
    if (track.mediaStreamTrack) {
      const ok = await resyncAudioElement(audioRef.current, track.mediaStreamTrack, {
        volume: volumeRef.current,
        muted: isMutedRef.current,
        delayMs: localDelayMsRef.current,
      });
      setAudioBlocked(!ok);
      setSyncDriftDetected(false);
    }
  }, []);

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      isMutedRef.current = next;
      applyEffectiveOutputSettings();
      return next;
    });
  }, [applyEffectiveOutputSettings]);

  const handleVolumeChange = useCallback((val: number) => {
    const safeVal = Math.max(0, Math.min(1, Number(val.toFixed(2))));
    setVolume(safeVal);
    volumeRef.current = safeVal;
    const nextMuted = safeVal === 0;
    setIsMuted(nextMuted);
    isMutedRef.current = nextMuted;
    applyEffectiveOutputSettings();
  }, [applyEffectiveOutputSettings]);

  // Global keyboard shortcuts when inside room:
  // Space -> Play / Pause, Ctrl+Right -> Next, Ctrl+Left -> Previous, Shift+Up/Down -> Volume
  useEffect(() => {
    if (!hasRoom) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName || '';
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }

      if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (tag === 'BUTTON') return;
        e.preventDefault();
        if (currentStatus === 'playing') {
          emitPause();
        } else if (currentTrack || (roomState?.queue.length ?? 0) > 0) {
          emitPlay();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.code === 'ArrowRight') {
        e.preventDefault();
        emitSkip();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.code === 'ArrowLeft') {
        e.preventDefault();
        emitPrevious();
        return;
      }

      if (e.shiftKey && e.code === 'ArrowUp') {
        e.preventDefault();
        handleVolumeChange(Math.min(1, (isMutedRef.current ? 0 : volumeRef.current) + 0.06));
        return;
      }

      if (e.shiftKey && e.code === 'ArrowDown') {
        e.preventDefault();
        handleVolumeChange(Math.max(0, volumeRef.current - 0.06));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    currentStatus,
    currentTrack,
    emitPause,
    emitPlay,
    emitPrevious,
    emitSkip,
    handleVolumeChange,
    hasRoom,
    roomState?.queue.length,
  ]);

  return (
    <>
      {/* Single persistent reusable audio element on our domain (never unmounts) */}
      <audio
        id="sync-player"
        ref={audioRef}
        playsInline
        autoPlay
        disableRemotePlayback
        className="hidden"
      />

      {!roomState ? (
        <JoinScreen
          onBeforeJoinSync={handleBeforeJoinSync}
          onJoin={handleJoin}
          joining={joining}
          error={joinError}
        />
      ) : (
        <RoomScreen
          roomState={roomState}
          playbackProgress={playbackProgress}
          socketConnected={socketConnected}
          audioConnected={audioConnected}
          audioBlocked={audioBlocked}
          isMuted={isMuted}
          volume={volume}
          syncPreset={syncPreset}
          roomTargetDelayMs={roomTargetDelayMs}
          autoAlign={autoAlign}
          localDelayMs={localDelayMs}
          syncDriftDetected={syncDriftDetected}
          syncStats={syncStats}
          onChangeSyncPreset={handleChangeSyncPreset}
          onToggleAutoAlign={handleToggleAutoAlign}
          onLocalDelayChange={handleLocalDelayChange}
          onResyncAudio={() => void handleResyncAudio()}
          onRetryAudioPlay={handleRetryAudioPlay}
          onToggleMute={handleToggleMute}
          onVolumeChange={handleVolumeChange}
          onPlay={emitPlay}
          onPause={emitPause}
          onPrevious={emitPrevious}
          onSkip={emitSkip}
          onSeek={emitSeek}
          onAddToQueue={emitQueueAdd}
          onPlayNow={emitPlayNow}
          onRemoveFromQueue={emitQueueRemove}
          historyTracks={historyTracks}
          onClearHistory={handleClearHistory}
          onLeave={() => void cleanupSession()}
        />
      )}
    </>
  );
}
