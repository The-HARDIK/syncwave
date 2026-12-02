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

export interface PlaybackProgress {
  currentTime: number;
  duration: number;
  serverTime?: number;
}

export interface SyncStats {
  bufferDelayMs: number | null;
  jitterMs: number | null;
  rttMs: number | null;
  hwLatencyMs?: number | null;
}

export interface RoomSyncConfig {
  preset: SyncPreset;
  targetDelayMs: number;
  targetTotalMs?: number;
  autoAlign: boolean;
}

export type AudioCaptureMode =
  | 'piped-ffmpeg'
  | 'virtual-cable'
  | 'speaker-loopback'
  | 'pulse'
  | 'silent'
  | 'unknown';

export interface RoomListener {
  id: string;
  name: string;
  joinedAt: number;
  syncStats?: SyncStats | null;
}

export interface RoomState {
  pin: string;
  status: RoomStatus;
  currentTrack: Track | null;
  queue: Track[];
  history?: Track[];
  hasPrevious?: boolean;
  listenerCount: number;
  listeners?: RoomListener[];
  syncConfig?: RoomSyncConfig;
  audioCaptureMode?: AudioCaptureMode;
  startedAt?: number;
  updatedAt: number;
  playback?: PlaybackProgress;
  playbackError?: string | null;
}

export interface JoinRoomResponse {
  token: string;
  livekitUrl: string;
  participantId: string;
  roomState: RoomState;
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

export type SyncPreset = 'ultra' | 'balanced' | 'stable';

export const SYNC_PRESET_DELAY_SEC: Record<SyncPreset, number> = {
  ultra: 0.05,
  balanced: 0.08,
  stable: 0.14,
};
