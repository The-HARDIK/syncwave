import type { RoomStatus, Track } from './types';

// Tiny valid 8kHz 16-bit mono silent WAV so iOS Safari unlocks <audio> inside the tap handler
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRiwAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQgAAAAAAAAAAAAAAA==';

let sharedAudioContext: AudioContext | null = null;
let lastMetadataKey: string | null = null;

interface DelayedPipeline {
  trackId: string;
  sourceNode: MediaStreamAudioSourceNode;
  delayNode: DelayNode;
  gainNode: GainNode;
}

let delayedPipeline: DelayedPipeline | null = null;

function ensureAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioContext) {
    sharedAudioContext = new AudioCtx({ latencyHint: 'interactive' });
  }
  if (sharedAudioContext.state === 'suspended') {
    void sharedAudioContext.resume().catch(() => {});
  }
  return sharedAudioContext;
}

/**
 * Returns the browser + OS audio output pipeline latency in milliseconds
 * (`baseLatency + outputLatency`), allowing fast desktop devices to compensate for
 * higher mobile/Bluetooth hardware mixers.
 */
export function getHardwareLatencyMs(): number {
  const ctx = sharedAudioContext;
  if (!ctx) return 0;
  const extended = ctx as AudioContext & { baseLatency?: number; outputLatency?: number };
  const baseSec = typeof extended.baseLatency === 'number' ? extended.baseLatency : 0;
  const outSec = typeof extended.outputLatency === 'number' ? extended.outputLatency : 0;
  const totalMs = Math.round((baseSec + outSec) * 1000);
  return Number.isFinite(totalMs) && totalMs > 0 ? Math.min(400, totalMs) : 0;
}

export function disposeAudioPipeline(): void {
  if (!delayedPipeline) return;
  try {
    delayedPipeline.sourceNode.disconnect();
    delayedPipeline.delayNode.disconnect();
    delayedPipeline.gainNode.disconnect();
  } catch {
    // Ignore disconnect errors on already-torn-down nodes
  }
  delayedPipeline = null;
}

/**
 * Must be called synchronously inside the user's "Join Room" click/tap handler.
 * Unlocks both Web Audio (AudioContext) and HTMLMediaElement (#sync-player) on iOS Safari.
 */
export function unlockAudioSync(audioEl: HTMLAudioElement | null): void {
  ensureAudioContext();

  if (!audioEl) return;

  audioEl.setAttribute('playsinline', '');
  audioEl.disableRemotePlayback = true;
  audioEl.muted = false;
  audioEl.srcObject = null;
  audioEl.src = SILENT_WAV_DATA_URI;

  const playPromise = audioEl.play();
  if (playPromise && typeof playPromise.catch === 'function') {
    playPromise.catch(() => {
      // If browser still blocks before stream attachment, subsequent attachRemoteAudioStream retries.
    });
  }
}

/**
 * Transitions the already-unlocked #sync-player element from the silent WAV URI
 * to the live LiveKit remote MediaStreamTrack.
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
 * Applies local volume, mute, and optional Web Audio DelayNode offset (0..500ms).
 * When delayMs === 0, audio plays natively through #sync-player for rock-solid background playback.
 * When delayMs > 0, #sync-player stays silently active to keep WebRTC pulling frames while
 * Web Audio DelayNode delays output with millisecond precision.
 */
export function applyAudioOutputSettings(
  audioEl: HTMLAudioElement | null,
  mediaStreamTrack: MediaStreamTrack | null,
  opts: { volume: number; muted: boolean; delayMs: number },
): void {
  const safeVol = Math.max(0, Math.min(1, opts.volume));
  const safeDelayMs = Math.max(0, Math.min(500, opts.delayMs));

  if (safeDelayMs <= 0 || !mediaStreamTrack) {
    disposeAudioPipeline();
    if (audioEl) {
      audioEl.muted = opts.muted || safeVol === 0;
      audioEl.volume = safeVol;
    }
    return;
  }

  const ctx = ensureAudioContext();
  if (!ctx) {
    if (audioEl) {
      audioEl.muted = opts.muted || safeVol === 0;
      audioEl.volume = safeVol;
    }
    return;
  }

  // Keep underlying <audio> element active & silent (LiveKit/Chromium crbug 933677 requirement)
  if (audioEl) {
    audioEl.volume = 0;
    audioEl.muted = true;
  }

  if (!delayedPipeline || delayedPipeline.trackId !== mediaStreamTrack.id) {
    disposeAudioPipeline();
    try {
      const stream = new MediaStream([mediaStreamTrack]);
      const sourceNode = ctx.createMediaStreamSource(stream);
      const delayNode = ctx.createDelay(1.0);
      const gainNode = ctx.createGain();
      sourceNode.connect(delayNode);
      delayNode.connect(gainNode);
      gainNode.connect(ctx.destination);
      delayedPipeline = {
        trackId: mediaStreamTrack.id,
        sourceNode,
        delayNode,
        gainNode,
      };
    } catch {
      // Fallback to native <audio> playback if Web Audio graph creation fails
      if (audioEl) {
        audioEl.muted = opts.muted || safeVol === 0;
        audioEl.volume = safeVol;
      }
      return;
    }
  }

  const delaySec = safeDelayMs / 1000;
  const targetGain = opts.muted ? 0 : safeVol;
  try {
    delayedPipeline.delayNode.delayTime.setTargetAtTime(delaySec, ctx.currentTime, 0.01);
    delayedPipeline.gainNode.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.01);
  } catch {
    delayedPipeline.delayNode.delayTime.value = delaySec;
    delayedPipeline.gainNode.gain.value = targetGain;
  }
}

/**
 * Flushes any accumulated browser/OS audio pipeline buffer locally by cleanly re-binding
 * the active MediaStreamTrack onto #sync-player. Never emits room transport commands.
 */
export async function resyncAudioElement(
  audioEl: HTMLAudioElement | null,
  mediaStreamTrack: MediaStreamTrack | null,
  outputOpts?: { volume: number; muted: boolean; delayMs: number },
): Promise<boolean> {
  if (!audioEl || !mediaStreamTrack) return false;
  disposeAudioPipeline();
  audioEl.pause();
  audioEl.srcObject = null;
  await new Promise((r) => setTimeout(r, 20));
  const ok = await attachRemoteAudioStream(audioEl, mediaStreamTrack);
  if (outputOpts) {
    applyAudioOutputSettings(audioEl, mediaStreamTrack, outputOpts);
  }
  return ok;
}

type ReceiverWithLowLatency = RTCRtpReceiver & {
  playoutDelayHint?: number;
  jitterBufferTarget?: number | null;
};

/**
 * Configures WebRTC jitter-buffer / playout delay directly on the underlying RTCRtpReceiver.
 * `playoutDelayHint` uses seconds (default 0.08s = 80ms);
 * `jitterBufferTarget` uses milliseconds (default 80ms).
 */
export function applyLowLatencyReceiver(
  track: unknown,
  publication?: unknown,
  delaySec = 0.08,
): void {
  const pubTrack = (publication as { track?: unknown } | undefined)?.track;
  const candidate = (pubTrack || track) as {
    receiver?: ReceiverWithLowLatency;
    rtpReceiver?: ReceiverWithLowLatency;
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

  const delayMs = Math.round(delaySec * 1000);

  try {
    if ('playoutDelayHint' in receiver) {
      receiver.playoutDelayHint = delaySec;
    }
    if ('jitterBufferTarget' in receiver) {
      receiver.jitterBufferTarget = delayMs;
    }
  } catch {
    // Ignore read-only/unsupported receiver properties
  }
}

/**
 * Syncs lock-screen / Control Center metadata on iOS Safari & Android Chrome when active track changes.
 * Does NOT wire automated play/pause action callbacks to Socket.io so browser/OS interruptions stay local.
 */
export function syncMediaSession(track: Track | null, status: RoomStatus): void {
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
          album: 'SyncWave Live Room',
          artwork: track.artwork
            ? [
                { src: track.artwork, sizes: '480x360', type: 'image/jpeg' },
                { src: track.artwork, sizes: '512x512', type: 'image/jpeg' },
              ]
            : [],
        });
      } else {
        ms.metadata = new MediaMetadata({
          title: 'SyncWave Room Ready',
          artist: 'Queue a track to begin',
          album: 'SyncWave',
        });
      }
    }

    ms.playbackState =
      status === 'playing' ? 'playing' : status === 'paused' ? 'paused' : 'none';
  } catch {
    // Non-secure HTTP LAN origins or restricted mobile WebViews may disallow MediaSession updates
  }
}
