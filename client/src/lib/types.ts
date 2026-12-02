import 'react';

declare module 'react' {
  interface MediaHTMLAttributes<T> extends HTMLAttributes<T> {
    disableRemotePlayback?: boolean;
  }
}

export interface Track {
  queueItemId?: string;
  videoId: string;
  title: string;
  artist: string;
  artwork: string;
  durationSec: number;
  addedBy?: string;
  playedAt?: number;
}

export interface CatalogPlaylist {
  id: string;
  name: string;
  tag: string;
  description: string;
  tracks: Track[];
}

export type RoomStatus = 'idle' | 'loading' | 'playing' | 'paused';
export type RepeatMode = 'off' | 'all' | 'one';

export interface SyncStats {
  bufferDelayMs: number | null;
  jitterMs: number | null;
  rttMs: number | null;
}

export interface PlaybackSnapshot {
  trackId: string | null;
  track: Track | null;
  state: RoomStatus;
  positionMs: number;
  startedAtServerMs: number;
  durationMs: number;
  generation: number;
  updatedAtServerMs: number;
  error: string | null;
}

export interface RelayStatus {
  mode: 'idle' | 'server' | 'browser' | 'failover';
  label: string;
  clientId: string | null;
  memberName: string | null;
}

export type AudioCaptureMode =
  | 'piped-ffmpeg'
  | 'virtual-cable'
  | 'speaker-loopback'
  | 'pulse'
  | 'silent'
  | 'unknown';

export interface RoomMember {
  id: string;
  socketId: string | null;
  name: string;
  isHost: boolean;
  isMobile: boolean;
  hidden: boolean;
  online: boolean;
  joinedAt: number;
  syncStats?: SyncStats | null;
}

export interface RoomState {
  pin: string;
  name: string;
  hostId: string | null;
  controlsLocked: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  version: number;
  lastActionId: string | null;
  lastClientId: string | null;
  createdAt: number;
  relayStatus: RelayStatus;
  syncConfig: {
    targetBufferMs: number;
  };
  audioCaptureMode?: AudioCaptureMode;
  playback: PlaybackSnapshot;
  queue: Track[];
  history: Track[];
  hasPrevious: boolean;
  members: RoomMember[];
  listenerCount: number;
}

export interface RoomJoinedPayload {
  pin: string;
  roomState: RoomState;
  livekit: {
    url: string;
    token: string;
    participantId: string;
  };
}

export interface RoomError {
  code: 'NOT_FOUND' | 'FULL' | 'INVALID' | 'FORBIDDEN';
  message: string;
}

export interface RoomToast {
  id: string;
  type: 'info' | 'warning' | 'error';
  message: string;
  serverTimeMs: number;
}

export interface CatalogResponse {
  tracks: Track[];
  playlists?: CatalogPlaylist[];
  source: string;
  cached: boolean;
  expiresAt?: number;
}

export interface SearchResponse {
  tracks: Track[];
  query: string;
  source: string;
  cached: boolean;
  expiresAt?: number;
}

export interface ClientDeviceInfo {
  isMobile: boolean;
  hidden: boolean;
}
