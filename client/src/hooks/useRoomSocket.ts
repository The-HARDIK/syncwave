'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  detectDeviceInfo,
  getOrCreateClientId,
  getSavedDisplayName,
  getServerUrl,
  saveDisplayName,
} from '@/lib/api';
import { runClockSync } from '@/lib/clockSync';
import type {
  RepeatMode,
  RoomError,
  RoomJoinedPayload,
  RoomState,
  RoomToast,
  Track,
} from '@/lib/types';

type RoomAction =
  | { type: 'RESET' }
  | { type: 'JOINED'; payload: RoomState }
  | { type: 'SNAPSHOT'; payload: RoomState };

function roomStateReducer(state: RoomState | null, action: RoomAction): RoomState | null {
  if (action.type === 'RESET') return null;
  if (action.type === 'JOINED') return action.payload;
  const next = action.payload;
  if (!state || state.pin !== next.pin) return state;
  if (next.version <= state.version) return state;
  return next;
}

function makeActionId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `act-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export interface UseRoomSocketOptions {
  onJoinedLivekit?: (joined: RoomJoinedPayload) => void;
  onLeftRoom?: () => void;
  onRelayRequest?: (payload: { relayId: string; relayToken: string; videoId: string; pin: string }) => void;
  onRelayCancel?: (payload: { relayId?: string; pin?: string }) => void;
}

export function useRoomSocket(options: UseRoomSocketOptions = {}) {
  const [roomState, dispatch] = useReducer(roomStateReducer, null);
  const [clientId, setClientId] = useState<string>('client-pending');
  const [socketConnected, setSocketConnected] = useState(false);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [clockRttMs, setClockRttMs] = useState<number | null>(null);
  const [lastError, setLastError] = useState<RoomError | null>(null);
  const [toasts, setToasts] = useState<RoomToast[]>([]);
  const [joining, setJoining] = useState(false);
  const [creating, setCreating] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const clientIdRef = useRef<string>('client-pending');
  const displayNameRef = useRef<string>('');
  const activePinRef = useRef<string | null>(null);
  const roomStateRef = useRef<RoomState | null>(null);
  const callbacksRef = useRef(options);

  roomStateRef.current = roomState;
  callbacksRef.current = options;

  const pushToast = useCallback((toast: Omit<RoomToast, 'id' | 'serverTimeMs'> & Partial<RoomToast>) => {
    const entry: RoomToast = {
      id: toast.id || makeActionId(),
      type: toast.type || 'info',
      message: toast.message,
      serverTimeMs: toast.serverTimeMs || Date.now(),
    };
    setToasts((prev) => [...prev.slice(-3), entry]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== entry.id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const syncClockNow = useCallback(async (sock: Socket) => {
    const res = await runClockSync(sock, 5);
    if (res) {
      setServerOffsetMs(res.offsetMs);
      setClockRttMs(res.rttMs);
    }
  }, []);

  useEffect(() => {
    const resolvedId = getOrCreateClientId();
    clientIdRef.current = resolvedId;
    setClientId(resolvedId);
    displayNameRef.current = getSavedDisplayName();

    const serverUrl = getServerUrl();
    const sock = io(serverUrl, {
      transports: ['polling', 'websocket'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 4000,
      reconnectionAttempts: Infinity,
    });
    socketRef.current = sock;

    const onConnect = () => {
      setSocketConnected(true);
      void syncClockNow(sock);
      // Re-attach cleanly to active room within 30s grace window after mobile blip
      if (activePinRef.current) {
        sock.emit(
          'room:join',
          {
            pin: activePinRef.current,
            clientId: clientIdRef.current,
            displayName: displayNameRef.current,
            deviceInfo: detectDeviceInfo(),
          },
          (ack?: { ok?: boolean } & Partial<RoomJoinedPayload> & Partial<RoomError>) => {
            if (ack?.ok && ack.roomState) {
              dispatch({ type: 'JOINED', payload: ack.roomState });
              if (ack.livekit) {
                callbacksRef.current.onJoinedLivekit?.(ack as RoomJoinedPayload);
              }
            }
          },
        );
      }
    };

    const onDisconnect = () => {
      setSocketConnected(false);
    };

    const onRoomState = (nextState: RoomState) => {
      dispatch({ type: 'SNAPSHOT', payload: nextState });
    };

    const onRoomError = (err: RoomError) => {
      setLastError(err);
      if (err.code === 'FORBIDDEN' || err.code === 'NOT_FOUND' || err.code === 'FULL') {
        pushToast({ type: 'error', message: err.message });
      }
    };

    const onRoomToast = (toast: RoomToast) => {
      pushToast(toast);
    };

    const onRelayReq = (payload: {
      relayId: string;
      relayToken: string;
      videoId: string;
      pin: string;
    }) => {
      callbacksRef.current.onRelayRequest?.(payload);
    };

    const onRelayCancel = (payload: { relayId?: string; pin?: string }) => {
      callbacksRef.current.onRelayCancel?.(payload);
    };

    sock.on('connect', onConnect);
    sock.on('disconnect', onDisconnect);
    sock.on('room:state', onRoomState);
    sock.on('room:error', onRoomError);
    sock.on('room:toast', onRoomToast);
    sock.on('audio:relay-request', onRelayReq);
    sock.on('audio:relay-cancel', onRelayCancel);

    const clockInterval = setInterval(() => {
      if (sock.connected) void syncClockNow(sock);
    }, 30_000);

    const onVisibilityChange = () => {
      if (activePinRef.current && sock.connected) {
        const info = detectDeviceInfo();
        sock.emit('client:visibility', {
          pin: activePinRef.current,
          clientId: clientIdRef.current,
          hidden: info.hidden,
          isMobile: info.isMobile,
        });
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      clearInterval(clockInterval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      sock.off('connect', onConnect);
      sock.off('disconnect', onDisconnect);
      sock.off('room:state', onRoomState);
      sock.off('room:error', onRoomError);
      sock.off('room:toast', onRoomToast);
      sock.off('audio:relay-request', onRelayReq);
      sock.off('audio:relay-cancel', onRelayCancel);
      sock.disconnect();
      socketRef.current = null;
    };
  }, [pushToast, syncClockNow]);

  const ensureConnected = useCallback((): Promise<Socket> => {
    const sock = socketRef.current;
    if (!sock) return Promise.reject(new Error('Socket client not initialized'));
    if (sock.connected) return Promise.resolve(sock);

    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          sock.off('connect', handleConnect);
          sock.off('connect_error', handleErr);
          reject(new Error(`Unable to reach SyncWave server (${getServerUrl()})`));
        }
      }, 10000);

      const handleConnect = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        sock.off('connect_error', handleErr);
        resolve(sock);
      };

      const handleErr = (err: Error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        sock.off('connect', handleConnect);
        reject(new Error(err.message || 'Socket connection failed'));
      };

      sock.once('connect', handleConnect);
      sock.once('connect_error', handleErr);
    });
  }, []);

  const createRoom = useCallback(
    async ({ roomName, displayName }: { roomName?: string; displayName?: string }) => {
      setCreating(true);
      setLastError(null);
      try {
        const cleanName = String(displayName || '').trim();
        if (cleanName) {
          saveDisplayName(cleanName);
          displayNameRef.current = cleanName;
        }
        const sock = await ensureConnected();
        return await new Promise<{ pin: string; name: string }>((resolve, reject) => {
          sock.emit(
            'room:create',
            {
              roomName: String(roomName || '').trim(),
              displayName: cleanName || displayNameRef.current,
              clientId: clientIdRef.current,
            },
            (ack?: { ok?: boolean; pin?: string; name?: string; code?: RoomError['code']; message?: string }) => {
              if (!ack?.ok || !ack.pin) {
                const err: RoomError = {
                  code: ack?.code || 'INVALID',
                  message: ack?.message || 'Unable to create room',
                };
                setLastError(err);
                reject(new Error(err.message));
                return;
              }
              resolve({ pin: ack.pin, name: ack.name || `Room ${ack.pin}` });
            },
          );
        });
      } finally {
        setCreating(false);
      }
    },
    [ensureConnected],
  );

  const joinRoom = useCallback(
    async (rawPin: string, displayName?: string) => {
      const cleanPin = rawPin.replace(/\D/g, '').slice(0, 6);
      setJoining(true);
      setLastError(null);
      try {
        const cleanName = String(displayName || '').trim();
        if (cleanName) {
          saveDisplayName(cleanName);
          displayNameRef.current = cleanName;
        }
        const sock = await ensureConnected();
        const joined = await new Promise<RoomJoinedPayload>((resolve, reject) => {
          sock.emit(
            'room:join',
            {
              pin: cleanPin,
              displayName: cleanName || displayNameRef.current,
              clientId: clientIdRef.current,
              deviceInfo: detectDeviceInfo(),
            },
            (ack?: { ok?: boolean; code?: RoomError['code']; message?: string } & Partial<RoomJoinedPayload>) => {
              if (!ack?.ok || !ack.roomState || !ack.livekit) {
                const err: RoomError = {
                  code: ack?.code || 'INVALID',
                  message: ack?.message || 'Unable to join room',
                };
                setLastError(err);
                reject(new Error(err.message));
                return;
              }
              resolve(ack as RoomJoinedPayload);
            },
          );
        });

        activePinRef.current = joined.pin;
        dispatch({ type: 'JOINED', payload: joined.roomState });
        callbacksRef.current.onJoinedLivekit?.(joined);
        return joined;
      } finally {
        setJoining(false);
      }
    },
    [ensureConnected],
  );

  const leaveRoom = useCallback(() => {
    const pin = activePinRef.current;
    activePinRef.current = null;
    if (pin && socketRef.current?.connected) {
      socketRef.current.emit('room:leave', { pin, clientId: clientIdRef.current });
    }
    dispatch({ type: 'RESET' });
    setLastError(null);
    callbacksRef.current.onLeftRoom?.();
  }, []);

  const emitIntent = useCallback((event: string, extra: Record<string, unknown> = {}) => {
    const pin = activePinRef.current || roomStateRef.current?.pin;
    const sock = socketRef.current;
    if (!pin || !sock) return;
    sock.emit(event, {
      ...extra,
      pin,
      clientId: clientIdRef.current,
      actionId: makeActionId(),
    });
  }, []);

  const emitSyncReport = useCallback(
    (stats: { bufferDelayMs: number | null; jitterMs: number | null; rttMs: number | null }) => {
      const pin = activePinRef.current;
      const sock = socketRef.current;
      if (!pin || !sock?.connected) return;
      sock.emit('sync:report', {
        ...stats,
        pin,
        clientId: clientIdRef.current,
      });
    },
    [],
  );

  const emitRelayFailed = useCallback((relayId: string, reason: string) => {
    const pin = activePinRef.current;
    const sock = socketRef.current;
    if (!pin || !sock?.connected) return;
    sock.emit('audio:relay-failed', {
      pin,
      clientId: clientIdRef.current,
      relayId,
      reason,
    });
  }, []);

  return {
    socketRef,
    clientId,
    roomState,
    socketConnected,
    serverOffsetMs,
    clockRttMs,
    lastError,
    clearError: () => setLastError(null),
    toasts,
    dismissToast,
    pushToast,
    joining,
    creating,
    createRoom,
    joinRoom,
    leaveRoom,
    emitSyncReport,
    emitRelayFailed,
    play: useCallback(() => emitIntent('player:play'), [emitIntent]),
    pause: useCallback(() => emitIntent('player:pause'), [emitIntent]),
    seek: useCallback((positionMs: number) => emitIntent('player:seek', { positionMs }), [emitIntent]),
    next: useCallback(() => emitIntent('player:next'), [emitIntent]),
    previous: useCallback(() => emitIntent('player:previous'), [emitIntent]),
    toggleRepeat: useCallback(
      (mode?: RepeatMode) => emitIntent('player:repeat', mode ? { mode } : {}),
      [emitIntent],
    ),
    toggleShuffle: useCallback(() => emitIntent('player:shuffle'), [emitIntent]),
    toggleLock: useCallback(() => emitIntent('room:toggle-lock'), [emitIntent]),
    addToQueue: useCallback((track: Track) => emitIntent('queue:add', { track }), [emitIntent]),
    playNow: useCallback((track: Track) => emitIntent('queue:play-now', { track }), [emitIntent]),
    removeFromQueue: useCallback(
      (queueItemId: string) => emitIntent('queue:remove', { queueItemId }),
      [emitIntent],
    ),
    reorderQueue: useCallback(
      (fromIndex: number, toIndex: number) =>
        emitIntent('queue:reorder', { fromIndex, toIndex }),
      [emitIntent],
    ),
    setTargetBufferMs: useCallback(
      (targetBufferMs: number) => emitIntent('sync:settings', { targetBufferMs }),
      [emitIntent],
    ),
  };
}
