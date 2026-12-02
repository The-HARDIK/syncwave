import type { Room } from 'livekit-client';
import type { RoomStatus, Track } from './types';

// Tiny 8kHz 16-bit mono silent WAV so iOS Safari unlocks <audio> inside a user gesture
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRiwAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQgAAAAAAAAAAAAAAA==';

let sharedAudioContext: AudioContext | null = null;
let lastMetadataKey: string | null = null;
let wakeLockSentinel: WakeLockSentinel | null = null;

export function ensureAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioContext) {
    sharedAudioContext = new AudioCtx({ latencyHint: 'playback' });
  }
  if (sharedAudioContext.state === 'suspended') {
    void sharedAudioContext.resume().catch(() => {});
  }
  return sharedAudioContext;
}

/**
 * Unlocks both Web Audio and the permanent <audio id="sync-player"> element
 * synchronously inside a user tap/click handler (required on iOS Safari & mobile Chrome).
 */
export function unlockAudioSync(audioEl: HTMLAudioElement | null): void {
  ensureAudioContext();
  if (!audioEl) return;

  audioEl.setAttribute('playsinline', '');
  audioEl.disableRemotePlayback = true;

  if (!audioEl.srcObject) {
    audioEl.muted = false;
    audioEl.src = SILENT_WAV_DATA_URI;
  }

  const playPromise = audioEl.play();
  if (playPromise && typeof playPromise.catch === 'function') {
    playPromise.catch(() => {
      // Subsequent attachRemoteAudioStream / Enable Audio tap retries cleanly
    });
  }
}

/**
 * Resumes LiveKit audio, AudioContext, and paused <audio> playback safely after
 * a mobile gesture or visibility return without muting or detaching the stream.
 */
export async function resumeAudioSession(
  lkRoom: Room | null,
  audioEl: HTMLAudioElement | null,
): Promise<boolean> {
  if (sharedAudioContext && sharedAudioContext.state === 'suspended') {
    await sharedAudioContext.resume().catch(() => {});
  }
  if (lkRoom) {
    await lkRoom.startAudio().catch(() => {});
  }
  if (audioEl && audioEl.srcObject) {
    try {
      if (audioEl.paused) {
        await audioEl.play();
      }
      return true;
    } catch {
      return false;
    }
  }
  return lkRoom ? lkRoom.canPlaybackAudio : true;
}

/**
 * Attaches the live WebRTC MediaStreamTrack to the permanent <audio id="sync-player">.
 */
export async function attachRemoteAudioStream(
  audioEl: HTMLAudioElement | null,
  mediaStreamTrack: MediaStreamTrack,
): Promise<boolean> {
  if (!audioEl) return false;

  const remoteMediaStream = new MediaStream([mediaStreamTrack]);
  audioEl.removeAttribute('src');
  audioEl.srcObject = remoteMediaStream;
  audioEl.setAttribute('playsinline', '');
  audioEl.disableRemotePlayback = true;

  try {
    await audioEl.play();
    return true;
  } catch {
    return false;
  }
}

/**
 * Applies native local volume & mute cleanly on <audio id="sync-player">.
 * Local play/pause buttons never pause this element; live playback stays continuous.
 */
export function applyAudioOutputSettings(
  audioEl: HTMLAudioElement | null,
  opts: { volume: number; muted: boolean },
): void {
  if (!audioEl) return;
  const safeVol = Math.max(0, Math.min(1, opts.volume));
  audioEl.muted = opts.muted || safeVol === 0;
  audioEl.volume = safeVol;
}

/**
 * Re-binds the active MediaStreamTrack onto #sync-player if user taps manual Re-sync.
 */
export async function resyncAudioElement(
  audioEl: HTMLAudioElement | null,
  mediaStreamTrack: MediaStreamTrack | null,
  outputOpts?: { volume: number; muted: boolean },
): Promise<boolean> {
  if (!audioEl || !mediaStreamTrack) return false;
  audioEl.pause();
  audioEl.srcObject = null;
  await new Promise((r) => setTimeout(r, 25));
  const ok = await attachRemoteAudioStream(audioEl, mediaStreamTrack);
  if (outputOpts) {
    applyAudioOutputSettings(audioEl, outputOpts);
  }
  return ok;
}

type ReceiverWithDelay = RTCRtpReceiver & {
  playoutDelayHint?: number;
  jitterBufferTarget?: number | null;
};

/**
 * Sets a stable music-appropriate WebRTC playout buffer target (300-600ms) while preserving
 * WebRTC's adaptive jitter buffer instead of starving mobile receivers with ultra-low delays.
 */
export function applyMusicBufferTarget(
  track: unknown,
  publication?: unknown,
  targetBufferMs = 400,
): void {
  const safeMs = Math.max(300, Math.min(600, Number(targetBufferMs) || 400));
  const delaySec = Number((safeMs / 1000).toFixed(2));

  const pubTrack = (publication as { track?: unknown } | undefined)?.track;
  const candidate = (pubTrack || track) as {
    receiver?: ReceiverWithDelay;
    rtpReceiver?: ReceiverWithDelay;
    setPlayoutDelay?: (delayInSeconds: number) => void;
  } | null;

  if (!candidate) return;

  try {
    candidate.setPlayoutDelay?.(delaySec);
  } catch {
    // Ignore unsupported browsers
  }

  const receiver = candidate.receiver ?? candidate.rtpReceiver;
  if (!receiver) return;

  try {
    if ('playoutDelayHint' in receiver) {
      receiver.playoutDelayHint = delaySec;
    }
    if ('jitterBufferTarget' in receiver) {
      // Null keeps browser adaptive NetEQ active if user prefers automatic scaling; setting 300-600ms gives smooth headroom
      receiver.jitterBufferTarget = safeMs;
    }
  } catch {
    // Ignore read-only receiver fields
  }
}

export interface MediaSessionHandlers {
  onPlay?: () => void;
  onPause?: () => void;
  onNext?: () => void;
  onPrevious?: () => void;
  onSeekTo?: (seconds: number) => void;
}

export function syncMediaSession(
  track: Track | null,
  status: RoomStatus,
  handlers?: MediaSessionHandlers,
): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

  try {
    const ms = navigator.mediaSession;
    const metadataKey = track ? `${track.videoId}:${track.title}` : '__idle__';

    if (metadataKey !== lastMetadataKey && typeof MediaMetadata !== 'undefined') {
      lastMetadataKey = metadataKey;
      if (track) {
        ms.metadata = new MediaMetadata({
          title: track.title,
          artist: track.artist,
          album: 'SyncWave',
          artwork: track.artwork
            ? [
                { src: track.artwork, sizes: '480x360', type: 'image/jpeg' },
                { src: track.artwork, sizes: '512x512', type: 'image/jpeg' },
              ]
            : [],
        });
      } else {
        ms.metadata = new MediaMetadata({
          title: 'SyncWave',
          artist: 'Ready for playback',
          album: 'SyncWave',
        });
      }
    }

    ms.playbackState =
      status === 'playing' ? 'playing' : status === 'paused' ? 'paused' : 'none';

    if (handlers) {
      ms.setActionHandler('play', handlers.onPlay ?? null);
      ms.setActionHandler('pause', handlers.onPause ?? null);
      ms.setActionHandler('nexttrack', handlers.onNext ?? null);
      ms.setActionHandler('previoustrack', handlers.onPrevious ?? null);
      ms.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number' && handlers.onSeekTo) {
          handlers.onSeekTo(details.seekTime);
        }
      });
    }
  } catch {
    // Restricted mobile WebViews or HTTP origins may disallow MediaSession API
  }
}

export async function acquireScreenWakeLock(): Promise<void> {
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
  if (wakeLockSentinel && !wakeLockSentinel.released) return;
  try {
    wakeLockSentinel = await navigator.wakeLock.request('screen');
  } catch {
    // Wake lock request rejected (battery saver / background tab)
  }
}

export async function releaseScreenWakeLock(): Promise<void> {
  if (!wakeLockSentinel) return;
  try {
    await wakeLockSentinel.release();
  } catch {
    // Ignore
  }
  wakeLockSentinel = null;
}
