import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { AccessToken } from 'livekit-server-sdk';
import {
  AudioFrame,
  AudioSource,
  LocalAudioTrack,
  Room,
  TrackPublishOptions,
  TrackSource,
} from '@livekit/rtc-node';
import { config } from './config.js';

const SAMPLE_RATE = 48000;
const CHANNELS = 2;
const FRAME_MS = 10;
const FRAME_NS = BigInt(FRAME_MS) * 1_000_000n; // 10,000,000 ns (10.00 ms)
const SAMPLES_PER_CHANNEL = (SAMPLE_RATE * FRAME_MS) / 1000; // 480
const BYTES_PER_FRAME = SAMPLES_PER_CHANNEL * CHANNELS * 2; // 1920 bytes (s16le)

// Latency & stability budget: 250ms LiveKit ring + 350ms prebuffer + 250..650ms PCM queue
const AUDIO_SOURCE_QUEUE_MS = 250;
const PREBUFFER_PCM_FRAMES = 35; // 350ms before unmuting pacer on start/seek
const HIGH_WATER_PCM_FRAMES = 65; // 650ms pause threshold (~124 KB RAM)
const LOW_WATER_PCM_FRAMES = 25; // 250ms resume threshold
const OPUS_TARGET_BITRATE_BPS = 128000n; // 128 kbps stereo music Opus
const MAX_RELAY_BYTES = 64 * 1024 * 1024;
const RELAY_WAIT_TIMEOUT_MS = 30000;

export const PIPED_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.leptons.xyz',
  'https://pipedapi.nosebs.ru',
  'https://pipedapi-libre.kavin.rocks',
  'https://piped-api.privacy.com.de',
  'https://pipedapi.adminforge.de',
  'https://api.piped.yt',
  'https://pipedapi.drgns.space',
  'https://pipedapi.owo.si',
  'https://pipedapi.ducks.party',
  'https://pipedapi.codespace.cz',
  'https://pipedapi.reallyaweso.me',
  'https://api.piped.private.coffee',
  'https://pipedapi.darkness.services',
  'https://pipedapi.orangenet.cc',
  'https://pipedapi.tokhmi.xyz',
  'https://pipedapi.syncpundit.io',
  'https://watchapi.whatever.social',
];

export const INVIDIOUS_INSTANCES = [
  'https://yt.chocolatemoo53.com',
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
  'https://invidious.tiekoetter.com',
  'https://yewtu.be',
  'https://invidious.perennialte.ch',
];

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let dynamicInvidiousCache = { urls: [], expiresAt: 0 };
let lastWorkingProvider = null;

async function getDynamicInvidiousInstances() {
  const now = Date.now();
  if (dynamicInvidiousCache.urls.length > 0 && now < dynamicInvidiousCache.expiresAt) {
    return dynamicInvidiousCache.urls;
  }
  try {
    const r = await fetch('https://api.invidious.io/instances.json?sort_by=health', {
      headers: { Accept: 'application/json', 'User-Agent': BROWSER_USER_AGENT },
      signal: AbortSignal.timeout(3500),
    });
    if (!r.ok) return [];
    const list = await r.json();
    const valid = (Array.isArray(list) ? list : [])
      .filter((entry) => entry?.[1]?.type === 'https' && typeof entry?.[1]?.uri === 'string')
      .sort((a, b) => Number(Boolean(b?.[1]?.api)) - Number(Boolean(a?.[1]?.api)));
    const urls = valid.map((entry) => entry[1].uri.trim().replace(/\/$/, '')).filter(Boolean);
    dynamicInvidiousCache = { urls, expiresAt: now + 30 * 60 * 1000 };
    return urls;
  } catch {
    return [];
  }
}

function getCandidateProviders(extraInvidious = []) {
  const seen = new Set();
  const list = [];
  const pushUnique = (kind, rawUrl) => {
    const url = String(rawUrl || '').trim().replace(/\/$/, '');
    if (!url || seen.has(url)) return;
    seen.add(url);
    list.push({ kind, url });
  };

  if (lastWorkingProvider?.url && lastWorkingProvider?.kind) {
    pushUnique(lastWorkingProvider.kind, lastWorkingProvider.url);
  }
  const configuredPiped = Array.isArray(config.pipedInstances) ? config.pipedInstances : [];
  for (const url of configuredPiped) pushUnique('piped', url);
  for (const url of INVIDIOUS_INSTANCES) pushUnique('invidious', url);
  for (const url of extraInvidious) pushUnique('invidious', url);
  for (const url of PIPED_INSTANCES) pushUnique('piped', url);
  return list;
}

function pickBestAudioFormat(items, typeField) {
  const valid = items.filter((s) => s && typeof s.url === 'string' && s.url);
  const preferred = valid
    .filter(
      (s) =>
        typeof s[typeField] === 'string' &&
        (s[typeField].includes('audio/webm') || s[typeField].includes('audio/mp4')),
    )
    .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));

  return (
    preferred[0] ||
    valid
      .filter((s) => typeof s[typeField] === 'string' && s[typeField].startsWith('audio/'))
      .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0))[0] ||
    valid[0] ||
    null
  );
}

async function querySingleProvider(provider, cleanId) {
  const { kind, url: instance } = provider;
  if (kind === 'piped') {
    const response = await fetch(`${instance}/streams/${encodeURIComponent(cleanId)}`, {
      headers: { Accept: 'application/json', 'User-Agent': BROWSER_USER_AGENT },
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const bestAudio = pickBestAudioFormat(
      Array.isArray(data?.audioStreams) ? data.audioStreams : [],
      'mimeType',
    );
    if (!bestAudio?.url) throw new Error('no playable audioStreams');
    return {
      url: bestAudio.url,
      mimeType: bestAudio.mimeType || 'audio/*',
      bitrate: Number(bestAudio.bitrate || 0),
      duration: Number(data?.duration || 0),
      instance,
      provider: 'piped',
    };
  }

  const response = await fetch(
    `${instance}/api/v1/videos/${encodeURIComponent(cleanId)}?local=true`,
    {
      headers: { Accept: 'application/json', 'User-Agent': BROWSER_USER_AGENT },
      signal: AbortSignal.timeout(4500),
    },
  );
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  const bestAudio = pickBestAudioFormat(
    Array.isArray(data?.adaptiveFormats) ? data.adaptiveFormats : [],
    'type',
  );
  if (!bestAudio?.url) throw new Error('no adaptive audio formats');
  const resolvedUrl = bestAudio.url.startsWith('/') ? `${instance}${bestAudio.url}` : bestAudio.url;
  return {
    url: resolvedUrl,
    mimeType: bestAudio.type || 'audio/mp4',
    bitrate: Number(bestAudio.bitrate || 0),
    duration: Number(data?.lengthSeconds || 0),
    instance,
    provider: 'invidious',
  };
}

export async function getAudioStream(videoId, { skipInstances = new Set() } = {}) {
  const cleanId = String(videoId || '').trim();
  if (!cleanId) throw new Error('videoId is required to resolve audio stream');

  const extra = await getDynamicInvidiousInstances().catch(() => []);
  const providers = getCandidateProviders(extra).filter((p) => !skipInstances.has(p.url));
  const failureNotes = [];
  const BATCH_SIZE = 6;

  for (let start = 0; start < providers.length; start += BATCH_SIZE) {
    const batch = providers.slice(start, start + BATCH_SIZE);
    try {
      const winner = await Promise.any(
        batch.map(async (provider) => {
          try {
            return await querySingleProvider(provider, cleanId);
          } catch (err) {
            const msg = err?.message || String(err);
            failureNotes.push(`${provider.url.replace(/^https?:\/\//, '')} (${msg})`);
            throw err;
          }
        }),
      );
      lastWorkingProvider = { kind: winner.provider, url: winner.instance };
      return winner;
    } catch {
      // Continue to next batch
    }
  }

  const sampleNotes = failureNotes.slice(0, 4).join(', ');
  throw new Error(
    `Server stream resolvers blocked or unavailable (${sampleNotes || 'no instances available'})`,
  );
}

let cachedFfmpegBin = undefined;
export function resolveFfmpegBinary() {
  if (cachedFfmpegBin !== undefined) return cachedFfmpegBin;
  const candidates = [config.ffmpegPath];
  if (process.platform === 'win32' && config.ffmpegPath === 'ffmpeg') {
    const localAppData = process.env.LOCALAPPDATA || '';
    if (localAppData) {
      candidates.push(path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'));
    }
  }

  for (const bin of candidates) {
    if (!bin) continue;
    if (bin !== 'ffmpeg' && !fs.existsSync(bin)) continue;
    const res = spawnSync(bin, ['-version'], {
      encoding: 'utf8',
      timeout: 4000,
      windowsHide: true,
    });
    if (res.status === 0) {
      cachedFfmpegBin = bin;
      return bin;
    }
  }
  cachedFfmpegBin = null;
  return null;
}

export class AudioPipeline {
  constructor({
    roomPin = 'main',
    livekitRoomName,
    onTrackEnded,
    onTrackDuration,
    onError,
    onRelayNeeded,
    onRelayComplete,
    onRelayDisposed,
    onRelayStatusChange,
  } = {}) {
    this.roomPin = roomPin;
    this.livekitRoomName = livekitRoomName || `${config.livekitRoomPrefix}-${roomPin}`;
    this.onTrackEnded = onTrackEnded || (() => {});
    this.onTrackDuration = onTrackDuration || (() => {});
    this.onError = onError || ((err) => console.error(`[AudioPipeline:${this.roomPin}]`, err));
    this.onRelayNeeded = onRelayNeeded || null;
    this.onRelayComplete = onRelayComplete || null;
    this.onRelayDisposed = onRelayDisposed || null;
    this.onRelayStatusChange = onRelayStatusChange || (() => {});

    this.room = null;
    this.audioSource = null;
    this.audioTrack = null;
    this.ffmpegBin = resolveFfmpegBinary();
    this.ffmpegProc = null;

    this.pacerActive = false;
    this.pacerTimer = null;
    this.pacerImmediate = null;
    this.watcherTimer = null;
    this.reconnectTimer = null;

    this.running = false;
    this.connected = false;
    this.captureBackend = 'piped-ffmpeg';
    this.captureMode = 'piped-ffmpeg';
    this.relayStatus = { mode: 'idle', label: 'Idle', clientId: null, memberName: null };

    this.pcmRemainder = Buffer.alloc(0);
    this.pcmFrameQueue = [];
    this.silenceSamples = new Int16Array(SAMPLES_PER_CHANNEL * CHANNELS);
    this.captureChain = Promise.resolve();
    this.pendingCaptureOps = 0;
    this.stdoutPaused = false;

    this.loadGeneration = 0;
    this.currentVideoId = null;
    this.currentStreamUrl = null;
    this.currentInstance = null;
    this.activeRelay = null;
    this.trackPlaying = false;
    this.streamEof = false;
    this.isSeeking = false;
    this.endedReportedForGeneration = -1;
    this.baseOffsetSec = 0;
    this.framesConsumed = 0;
    this.trackDurationSec = 0;
    this.durationReportedForGeneration = -1;

    this.droppedFrames = 0;
    this.totalFrames = 0;
    this.pacedFrames = 0;
    this.underrunFrames = 0;
    this.nonZeroAudioDetected = false;
    this.maxPeakSample = 0;
  }

  setRelayStatus(next) {
    this.relayStatus = { ...this.relayStatus, ...next };
    this.onRelayStatusChange(this.relayStatus);
  }

  getStatus() {
    return {
      connected: this.connected,
      roomPin: this.roomPin,
      roomName: this.livekitRoomName,
      captureBackend: this.captureBackend,
      captureMode: this.captureMode,
      pipedInstance: this.currentInstance,
      relayStatus: this.relayStatus,
      ffmpegAvailable: Boolean(this.ffmpegBin),
      currentVideoId: this.currentVideoId,
      playing: this.trackPlaying,
      currentTime: this.getCurrentTimeSec(),
      duration: this.trackDurationSec,
      generation: this.loadGeneration,
      totalFrames: this.totalFrames,
      pacedFrames: this.pacedFrames,
      droppedFrames: this.droppedFrames,
      underrunFrames: this.underrunFrames,
      bufferedFrames: this.pcmFrameQueue.length,
      bufferedMs: this.pcmFrameQueue.length * FRAME_MS,
      nonZeroAudioDetected: this.nonZeroAudioDetected,
      maxPeakSample: this.maxPeakSample,
    };
  }

  getRelayStatus() {
    if (!this.activeRelay || this.activeRelay.aborted) return null;
    return {
      relayId: this.activeRelay.relayId,
      videoId: this.activeRelay.videoId,
      started: this.activeRelay.started,
      uploadComplete: this.activeRelay.uploadComplete,
      writtenBytes: this.activeRelay.writtenBytes,
    };
  }

  getCurrentTimeSec() {
    return Math.max(0, this.baseOffsetSec + (this.framesConsumed * FRAME_MS) / 1000);
  }

  abortPendingLoad() {
    this.loadGeneration++;
    this.killFfmpegProcess();
    if (this.activeRelay && !this.activeRelay.started) {
      this.cleanupActiveRelay();
    }
  }

  cleanupActiveRelay() {
    const relay = this.activeRelay;
    if (!relay) return;
    this.activeRelay = null;
    relay.aborted = true;
    relay.notify();
    if (!relay.started && relay.firstChunkReject) {
      const reject = relay.firstChunkReject;
      relay.firstChunkReject = null;
      relay.firstChunkResolve = null;
      reject(new Error('Track load superseded'));
    }
    this.onRelayDisposed?.(relay.relayId);
    const tmpPath = relay.tmpPath;
    if (tmpPath) {
      setTimeout(() => {
        fs.promises.unlink(tmpPath).catch(() => {});
      }, 250);
    }
  }

  async createBroadcasterToken() {
    const token = new AccessToken(config.livekitApiKey, config.livekitApiSecret, {
      identity: `syncwave-broadcaster-${this.roomPin}`,
      name: `SyncWave Stream (${this.roomPin})`,
      ttl: '24h',
    });
    token.addGrant({
      roomJoin: true,
      room: this.livekitRoomName,
      canPublish: true,
      canSubscribe: false,
      canPublishData: false,
    });
    return token.toJwt();
  }

  async start() {
    if (this.running) return;
    this.running = true;
    await this.connectAndPublish();
  }

  async connectAndPublish() {
    if (!this.running) return;
    try {
      const jwt = await this.createBroadcasterToken();
      this.room = new Room();
      await this.room.connect(config.livekitUrl, jwt, {
        autoSubscribe: false,
        dynacast: false,
      });

      this.audioSource = new AudioSource(SAMPLE_RATE, CHANNELS, AUDIO_SOURCE_QUEUE_MS);
      this.audioTrack = LocalAudioTrack.createAudioTrack('syncwave-audio', this.audioSource);
      const publishOpts = new TrackPublishOptions({
        source: TrackSource.SOURCE_MICROPHONE,
        dtx: false,
        red: true,
        audioEncoding: {
          maxBitrate: OPUS_TARGET_BITRATE_BPS,
        },
      });
      await this.room.localParticipant.publishTrack(this.audioTrack, publishOpts);

      this.connected = true;
      console.log(
        `[AudioPipeline:${this.roomPin}] Published 128kbps stereo Opus track (dtx=false, red=true, queueMs=${AUDIO_SOURCE_QUEUE_MS}) to ${this.livekitRoomName}`,
      );

      this.startPacerLoop();
    } catch (err) {
      this.connected = false;
      console.warn(
        `[AudioPipeline:${this.roomPin}] LiveKit connect failed (${err?.message || err}). Retrying in 5s...`,
      );
      this.scheduleReconnect();
    }
  }

  scheduleReconnect() {
    if (!this.running || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      await this.cleanupLiveKit({ keepTrackState: true });
      await this.connectAndPublish();
    }, 5000);
  }

  /**
   * Strict 10.00ms monotonic-clock PCM pacer driven by process.hrtime.bigint().
   * Outputs buffered PCM at 1.0x real-time when playing, or silence on underrun/pause.
   */
  startPacerLoop() {
    this.stopPacerLoop();
    this.pacerActive = true;
    let nextDeadlineNs = process.hrtime.bigint();

    const scheduleNext = (remainingNs) => {
      if (!this.pacerActive || !this.running || !this.audioSource) return;
      if (remainingNs <= 1_500_000n) {
        this.pacerImmediate = setImmediate(tick);
      } else {
        const delayMs = Math.max(1, Number((remainingNs - 1_000_000n) / 1_000_000n));
        this.pacerTimer = setTimeout(tick, delayMs);
      }
    };

    const tick = () => {
      this.pacerTimer = null;
      this.pacerImmediate = null;
      if (!this.pacerActive || !this.running || !this.audioSource) return;

      let nowNs = process.hrtime.bigint();
      if (nowNs - nextDeadlineNs > 60_000_000n) {
        nextDeadlineNs = nowNs;
      }

      while (nowNs >= nextDeadlineNs) {
        let samples = this.silenceSamples;
        if (this.trackPlaying) {
          if (this.pcmFrameQueue.length > 0) {
            samples = this.pcmFrameQueue.shift();
            this.framesConsumed++;
            this.maybeResumeStdout();
          } else if (!this.streamEof && !this.isSeeking) {
            this.underrunFrames++;
          }
        }
        this.feedAudioSource(samples);
        this.pacedFrames++;
        nextDeadlineNs += FRAME_NS;
        nowNs = process.hrtime.bigint();
      }

      scheduleNext(nextDeadlineNs - nowNs);
    };

    this.pacerImmediate = setImmediate(tick);
  }

  stopPacerLoop() {
    this.pacerActive = false;
    if (this.pacerTimer) {
      clearTimeout(this.pacerTimer);
      this.pacerTimer = null;
    }
    if (this.pacerImmediate) {
      clearImmediate(this.pacerImmediate);
      this.pacerImmediate = null;
    }
  }

  maybeResumeStdout() {
    if (
      this.stdoutPaused &&
      this.trackPlaying &&
      this.pcmFrameQueue.length <= LOW_WATER_PCM_FRAMES &&
      this.ffmpegProc?.stdout
    ) {
      this.stdoutPaused = false;
      this.ffmpegProc.stdout.resume();
    }
  }

  feedAudioSource(int16Samples) {
    if (!this.audioSource) return;

    if (this.pendingCaptureOps > 25) {
      this.droppedFrames++;
      this.audioSource.clearQueue();
      this.pendingCaptureOps = 0;
      return;
    }

    const frame = new AudioFrame(int16Samples, SAMPLE_RATE, CHANNELS, SAMPLES_PER_CHANNEL);
    this.pendingCaptureOps++;
    this.captureChain = this.captureChain
      .then(() => this.audioSource?.captureFrame(frame))
      .catch(() => {})
      .finally(() => {
        this.pendingCaptureOps = Math.max(0, this.pendingCaptureOps - 1);
      });
  }

  async loadAndPlay(videoId, expectedDurationSec = 0, { seekSec = 0, autoplay = true } = {}) {
    const startMs = Date.now();
    const generation = ++this.loadGeneration;
    this.killFfmpegProcess();
    this.cleanupActiveRelay();
    this.pcmRemainder = Buffer.alloc(0);
    this.pcmFrameQueue = [];
    this.audioSource?.clearQueue();

    this.currentVideoId = videoId;
    this.currentStreamUrl = null;
    this.currentInstance = null;
    this.trackDurationSec = Number(expectedDurationSec || 0);
    this.baseOffsetSec = Math.max(0, Number(seekSec) || 0);
    this.framesConsumed = 0;
    this.streamEof = false;
    this.trackPlaying = false;
    this.isSeeking = false;
    this.endedReportedForGeneration = -1;
    this.durationReportedForGeneration = -1;

    if (!this.ffmpegBin) this.ffmpegBin = resolveFfmpegBinary();
    if (!this.ffmpegBin) {
      throw new Error(
        `FFmpeg binary not found (${config.ffmpegPath}). Install FFmpeg or set FFMPEG_PATH.`,
      );
    }

    const triedInstances = new Set();
    let lastErr = null;

    while (generation === this.loadGeneration && triedInstances.size < 3) {
      let resolved;
      try {
        resolved = await getAudioStream(videoId, { skipInstances: triedInstances });
      } catch (err) {
        lastErr = err;
        break;
      }

      if (generation !== this.loadGeneration) return { aborted: true };
      if (resolved.duration > 0) this.trackDurationSec = resolved.duration;

      this.currentStreamUrl = resolved.url;
      this.currentInstance = resolved.instance;
      this.captureBackend = `server:${resolved.instance}`;
      this.setRelayStatus({
        mode: 'server',
        label: resolved.instance.replace(/^https?:\/\//, ''),
        clientId: null,
        memberName: null,
      });

      console.log(
        `[AudioPipeline:${this.roomPin}] Resolved ${videoId} (gen=${generation}) via ${resolved.instance} in ${Date.now() - startMs}ms`,
      );

      try {
        await this.spawnStreamFfmpeg(resolved.url, this.baseOffsetSec, generation, {
          waitForPrebuffer: true,
        });
        if (generation !== this.loadGeneration) return { aborted: true };
        this.trackPlaying = autoplay;
        if (autoplay) {
          this.maybeResumeStdout();
        } else if (this.ffmpegProc?.stdout) {
          this.stdoutPaused = true;
          this.ffmpegProc.stdout.pause();
        }
        this.startTrackWatcher(generation);
        return {
          aborted: false,
          videoId,
          generation,
          duration: this.trackDurationSec,
        };
      } catch (err) {
        lastErr = err;
        triedInstances.add(resolved.instance);
        this.currentStreamUrl = null;
        this.currentInstance = null;
        console.warn(
          `[AudioPipeline:${this.roomPin}] FFmpeg failed from ${resolved.instance} (${err.message}); retrying...`,
        );
      }
    }

    if (generation !== this.loadGeneration) return { aborted: true };

    if (typeof this.onRelayNeeded === 'function') {
      try {
        return await this.loadViaClientRelay(videoId, generation, lastErr, {
          seekSec: this.baseOffsetSec,
          autoplay,
        });
      } catch (relayErr) {
        lastErr = relayErr;
      }
    }

    if (generation !== this.loadGeneration) return { aborted: true };

    this.trackPlaying = false;
    this.currentStreamUrl = null;
    this.currentInstance = null;
    this.setRelayStatus({ mode: 'idle', label: 'Unavailable', clientId: null, memberName: null });
    throw lastErr || new Error(`Unable to stream ${videoId}`);
  }

  async loadViaClientRelay(
    videoId,
    generation,
    serverErr,
    { seekSec = 0, autoplay = true } = {},
  ) {
    if (generation !== this.loadGeneration) return { aborted: true };

    this.currentVideoId = videoId;
    this.cleanupActiveRelay();
    const relayId = crypto.randomUUID();
    const token = crypto.randomBytes(24).toString('hex');
    const tmpPath = path.join(os.tmpdir(), `syncwave-relay-${this.roomPin}-${relayId}.audio`);

    const session = {
      relayId,
      token,
      videoId,
      generation,
      tmpPath,
      writtenBytes: 0,
      expectedSeq: 0,
      uploadComplete: false,
      aborted: false,
      started: false,
      durationSec: 0,
      sourceLabel: 'browser-relay',
      memberName: null,
      clientId: null,
      writeQueue: Promise.resolve(),
      waiters: new Set(),
      firstChunkResolve: null,
      firstChunkReject: null,
      notify() {
        for (const w of this.waiters) w();
        this.waiters.clear();
      },
    };
    this.activeRelay = session;

    let relayTimer = null;
    const firstChunkPromise = new Promise((resolve, reject) => {
      session.firstChunkResolve = resolve;
      session.firstChunkReject = reject;
      relayTimer = setTimeout(() => {
        if (!session.started && !session.aborted) {
          reject(
            new Error(
              serverErr?.message
                ? `${serverErr.message}; browser audio relay timed out`
                : 'Browser audio relay timed out',
            ),
          );
        }
      }, RELAY_WAIT_TIMEOUT_MS);
    });

    try {
      const dispatch = await this.onRelayNeeded({
        relayId,
        relayToken: token,
        videoId,
        generation,
      });

      if (!dispatch?.dispatched) {
        throw new Error(
          dispatch?.reason ||
            serverErr?.message ||
            'No active browser session available to relay audio',
        );
      }

      session.memberName = dispatch.listenerName || 'Listener';
      session.clientId = dispatch.clientId || null;
      this.setRelayStatus({
        mode: dispatch.failover ? 'failover' : 'browser',
        label: `Relay via ${session.memberName}`,
        clientId: session.clientId,
        memberName: session.memberName,
      });

      console.log(
        `[AudioPipeline:${this.roomPin}] Awaiting relay ${relayId} (${videoId}, gen=${generation}) from ${session.memberName}`,
      );
      await firstChunkPromise;
    } catch (err) {
      if (relayTimer) clearTimeout(relayTimer);
      if (this.activeRelay === session) this.cleanupActiveRelay();
      if (generation !== this.loadGeneration) return { aborted: true };
      throw err;
    }

    if (relayTimer) clearTimeout(relayTimer);
    if (generation !== this.loadGeneration || session.aborted) return { aborted: true };

    if (session.durationSec > 0) this.trackDurationSec = session.durationSec;
    this.currentStreamUrl = session.tmpPath;
    this.currentInstance = session.sourceLabel;
    this.captureBackend = session.sourceLabel;

    try {
      await this.spawnStreamFfmpeg('pipe:0', seekSec, generation, {
        waitForPrebuffer: true,
        relaySession: session,
      });
    } catch (err) {
      if (this.activeRelay === session) {
        this.currentStreamUrl = null;
        this.currentInstance = null;
        this.cleanupActiveRelay();
      }
      throw err;
    }
    if (generation !== this.loadGeneration) return { aborted: true };

    this.trackPlaying = autoplay;
    if (autoplay) {
      this.maybeResumeStdout();
    } else if (this.ffmpegProc?.stdout) {
      this.stdoutPaused = true;
      this.ffmpegProc.stdout.pause();
    }
    this.startTrackWatcher(generation);
    return {
      aborted: false,
      videoId,
      generation,
      duration: this.trackDurationSec,
    };
  }

  updateRelayTargetMember({ clientId, memberName, failover = false }) {
    if (this.activeRelay && !this.activeRelay.aborted) {
      this.activeRelay.clientId = clientId || null;
      this.activeRelay.memberName = memberName || 'Listener';
    }
    this.setRelayStatus({
      mode: failover ? 'failover' : 'browser',
      label: `Relay via ${memberName || 'Listener'}`,
      clientId: clientId || null,
      memberName: memberName || 'Listener',
    });
  }

  async handleRelayChunk({ relayId, token, seq, done, buffer, durationSec, instance } = {}) {
    const session = this.activeRelay;
    if (!session || session.relayId !== relayId || session.aborted || session.generation !== this.loadGeneration) {
      return { ok: false, aborted: true, status: 410, error: 'Relay session is no longer active' };
    }

    const providedBuf = Buffer.from(String(token || ''));
    const expectedBuf = Buffer.from(session.token);
    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      return { ok: false, status: 403, error: 'Invalid relay token' };
    }

    const writeOp = session.writeQueue.then(async () => {
      if (session.aborted || session.generation !== this.loadGeneration) {
        return { ok: false, aborted: true, status: 410, error: 'Relay session cancelled' };
      }
      if (seq !== session.expectedSeq) {
        return {
          ok: false,
          status: 409,
          error: `Unexpected chunk sequence (expected ${session.expectedSeq}, got ${seq})`,
        };
      }
      const chunkBuf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
      if (session.writtenBytes + chunkBuf.length > MAX_RELAY_BYTES) {
        return { ok: false, status: 413, error: 'Relayed audio exceeds 64MB limit' };
      }
      if (seq === 0 && chunkBuf.length === 0) {
        return { ok: false, status: 400, error: 'Initial relay chunk cannot be empty' };
      }

      if (chunkBuf.length > 0) {
        await fs.promises.appendFile(session.tmpPath, chunkBuf);
        session.writtenBytes += chunkBuf.length;
      }
      session.expectedSeq++;
      if (Number(durationSec) > 0 && !session.durationSec) {
        session.durationSec = Number(durationSec);
        if (this.trackDurationSec <= 0) {
          this.trackDurationSec = session.durationSec;
        }
      }
      if (instance && typeof instance === 'string') {
        session.sourceLabel = `relay:${instance}`;
      }
      if (done) {
        session.uploadComplete = true;
        this.onRelayComplete?.(relayId);
      }
      session.notify();

      if (!session.started && (session.writtenBytes > 0 || session.uploadComplete)) {
        session.started = true;
        const resolve = session.firstChunkResolve;
        session.firstChunkResolve = null;
        session.firstChunkReject = null;
        resolve?.();
      }
      return {
        ok: true,
        aborted: false,
        writtenBytes: session.writtenBytes,
        complete: session.uploadComplete,
      };
    });

    session.writeQueue = writeOp.catch(() => ({ ok: false }));
    return writeOp;
  }

  failRelaySession(relayId, reason) {
    const session = this.activeRelay;
    if (!session || session.relayId !== relayId || session.aborted) return false;
    session.aborted = true;
    session.notify();
    if (!session.started && session.firstChunkReject) {
      const reject = session.firstChunkReject;
      session.firstChunkReject = null;
      session.firstChunkResolve = null;
      reject(new Error(reason || 'Browser audio relay failed'));
    }
    return true;
  }

  async waitForRelayComplete(session, timeoutMs = 4500) {
    if (!session || session.uploadComplete || session.aborted) return session?.uploadComplete;
    const deadline = Date.now() + timeoutMs;
    while (!session.uploadComplete && !session.aborted && Date.now() < deadline) {
      await new Promise((res) => {
        const timer = setTimeout(() => {
          session.waiters.delete(wake);
          res();
        }, 120);
        const wake = () => {
          clearTimeout(timer);
          session.waiters.delete(wake);
          res();
        };
        session.waiters.add(wake);
      });
    }
    return session.uploadComplete && !session.aborted;
  }

  startRelayPump(session, proc) {
    let pumpClosed = false;
    const stopPump = () => {
      pumpClosed = true;
      session.notify();
    };
    proc.once('exit', stopPump);
    proc.stdin?.once('close', stopPump);

    (async () => {
      let fh = null;
      let offset = 0;
      const buf = Buffer.allocUnsafe(65536);
      try {
        fh = await fs.promises.open(session.tmpPath, 'r');
        while (!pumpClosed && !session.aborted && proc === this.ffmpegProc) {
          if (offset < session.writtenBytes) {
            const { bytesRead } = await fh.read(buf, 0, buf.length, offset);
            if (bytesRead > 0) {
              offset += bytesRead;
              const slice = Buffer.from(buf.subarray(0, bytesRead));
              const ok = proc.stdin?.write(slice);
              if (ok === false && !pumpClosed && proc === this.ffmpegProc) {
                await new Promise((res) => {
                  const doneWait = () => {
                    proc.stdin?.off('drain', doneWait);
                    proc.stdin?.off('close', doneWait);
                    proc.off('exit', doneWait);
                    res();
                  };
                  proc.stdin?.once('drain', doneWait);
                  proc.stdin?.once('close', doneWait);
                  proc.once('exit', doneWait);
                });
              }
              continue;
            }
          }

          if (session.aborted) {
            proc.stdin?.destroy();
            break;
          }
          if (session.uploadComplete && offset >= session.writtenBytes) {
            proc.stdin?.end();
            break;
          }

          await new Promise((res) => {
            const timer = setTimeout(() => {
              session.waiters.delete(wake);
              res();
            }, 200);
            const wake = () => {
              clearTimeout(timer);
              session.waiters.delete(wake);
              res();
            };
            session.waiters.add(wake);
          });
        }
      } catch (err) {
        if (!pumpClosed && !session.aborted) {
          console.warn(`[AudioPipeline:${this.roomPin}] Relay pump warn:`, err?.message || err);
        }
      } finally {
        await fh?.close().catch(() => {});
      }
    })();
  }

  async spawnStreamFfmpeg(
    streamUrl,
    seekSec,
    generation,
    { waitForPrebuffer = true, relaySession = null, isSeek = false } = {},
  ) {
    this.killFfmpegProcess();
    this.pcmRemainder = Buffer.alloc(0);
    this.pcmFrameQueue = [];
    this.streamEof = false;
    this.stdoutPaused = false;
    this.totalFrames = 0;
    this.droppedFrames = 0;
    this.nonZeroAudioDetected = false;
    this.maxPeakSample = 0;

    const isPipe = Boolean(relaySession) || streamUrl === 'pipe:0';
    const isHttp = !isPipe && /^https?:\/\//i.test(streamUrl);
    const args = [
      '-hide_banner',
      '-loglevel',
      'warning',
      ...(isHttp
        ? [
            '-user_agent',
            BROWSER_USER_AGENT,
            '-reconnect',
            '1',
            '-reconnect_streamed',
            '1',
            '-reconnect_delay_max',
            '2',
          ]
        : []),
      '-fflags',
      'nobuffer',
      '-flags',
      'low_delay',
      '-probesize',
      '32',
      '-analyzeduration',
      '0',
      ...(!isPipe && seekSec > 0 ? ['-ss', Number(seekSec).toFixed(2)] : []),
      '-i',
      isPipe ? 'pipe:0' : streamUrl,
      ...(isPipe && seekSec > 0 ? ['-ss', Number(seekSec).toFixed(2)] : []),
      '-vn',
      '-ac',
      String(CHANNELS),
      '-ar',
      String(SAMPLE_RATE),
      '-f',
      's16le',
      '-flush_packets',
      '1',
      'pipe:1',
    ];

    console.log(
      `[AudioPipeline:${this.roomPin}] Spawning FFmpeg ${this.currentVideoId} (gen=${generation}, seek=${seekSec.toFixed(2)}s, input=${isPipe ? 'pipe' : isHttp ? 'http' : 'file'})`,
    );

    const proc = spawn(this.ffmpegBin, args, {
      stdio: [isPipe ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.ffmpegProc = proc;
    if (isPipe && proc.stdin) {
      proc.stdin.on('error', () => {});
      if (relaySession) {
        this.startRelayPump(relaySession, proc);
      }
    }

    const requiredFrames = waitForPrebuffer ? PREBUFFER_PCM_FRAMES : 1;
    let firstFrameResolved = !waitForPrebuffer;
    let firstFrameTimer = null;
    let resolveReady;
    let rejectReady;
    const readyPromise = waitForPrebuffer
      ? new Promise((resolve, reject) => {
          resolveReady = resolve;
          rejectReady = reject;
          firstFrameTimer = setTimeout(() => {
            if (!firstFrameResolved) {
              firstFrameResolved = true;
              if (this.pcmFrameQueue.length > 0) {
                resolve();
              } else {
                reject(new Error('FFmpeg timed out waiting for audio prebuffer'));
              }
            }
          }, isPipe && seekSec > 0 ? 20000 : 12000);
        })
      : Promise.resolve();

    const finishReady = (err) => {
      if (firstFrameResolved) return;
      firstFrameResolved = true;
      if (firstFrameTimer) {
        clearTimeout(firstFrameTimer);
        firstFrameTimer = null;
      }
      if (err) rejectReady(err);
      else resolveReady();
    };

    proc.stdout.on('data', (chunk) => {
      if (generation !== this.loadGeneration || this.ffmpegProc !== proc) return;

      const combined =
        this.pcmRemainder.length === 0 ? chunk : Buffer.concat([this.pcmRemainder, chunk]);
      let offset = 0;

      while (offset + BYTES_PER_FRAME <= combined.length) {
        const frameSlice = combined.subarray(offset, offset + BYTES_PER_FRAME);
        offset += BYTES_PER_FRAME;

        const aligned = new Int16Array(SAMPLES_PER_CHANNEL * CHANNELS);
        Buffer.from(aligned.buffer).set(frameSlice);

        this.totalFrames++;
        let peak = 0;
        for (let i = 0; i < aligned.length; i++) {
          const abs = Math.abs(aligned[i]);
          if (abs > peak) peak = abs;
        }

        if (!this.nonZeroAudioDetected && peak > 8) {
          this.nonZeroAudioDetected = true;
          this.maxPeakSample = peak;
        } else if (peak > this.maxPeakSample) {
          this.maxPeakSample = peak;
        }

        this.pcmFrameQueue.push(aligned);
        if (this.pcmFrameQueue.length >= requiredFrames) {
          finishReady(null);
        }
      }

      this.pcmRemainder =
        offset < combined.length ? Buffer.from(combined.subarray(offset)) : Buffer.alloc(0);

      if (
        !this.stdoutPaused &&
        (this.pcmFrameQueue.length >= HIGH_WATER_PCM_FRAMES ||
          (!this.trackPlaying && firstFrameResolved))
      ) {
        this.stdoutPaused = true;
        proc.stdout.pause();
      }
    });

    const stderrLines = [];
    proc.stderr.on('data', (errChunk) => {
      const lines = errChunk
        .toString('utf8')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      for (const line of lines) {
        stderrLines.push(line);
        if (stderrLines.length > 10) stderrLines.shift();
        console.error(`[FFmpeg:${this.roomPin}] ${line}`);
      }
    });

    proc.on('error', (err) => {
      console.error(`[AudioPipeline:${this.roomPin}] Failed to spawn FFmpeg:`, err.message);
      finishReady(err);
    });

    proc.on('exit', (code, signal) => {
      if (this.ffmpegProc !== proc) {
        finishReady(new Error('FFmpeg replaced before ready'));
        return;
      }
      this.ffmpegProc = null;
      this.stdoutPaused = false;

      if (generation !== this.loadGeneration) {
        finishReady(new Error('Track load superseded'));
        return;
      }

      if (this.totalFrames === 0 && (code !== 0 || waitForPrebuffer || isSeek)) {
        const reason =
          stderrLines.slice(-2).join(' | ') ||
          `Stream returned zero audio frames (code=${code}, signal=${signal})`;
        finishReady(new Error(reason));
        return;
      }

      if (code === 0 || signal === null) {
        this.streamEof = true;
        finishReady(null);
        return;
      }

      const resumeAt = this.getCurrentTimeSec();
      console.warn(
        `[AudioPipeline:${this.roomPin}] FFmpeg exited mid-stream (code=${code}) at ${resumeAt.toFixed(1)}s. Recovering...`,
      );
      if (this.trackPlaying && this.currentVideoId) {
        this.recoverStreamAt(resumeAt, generation).catch((err) => {
          console.error(`[AudioPipeline:${this.roomPin}] Recovery failed:`, err?.message || err);
          this.streamEof = true;
        });
      }
    });

    await readyPromise;
  }

  async recoverStreamAt(positionSec, generation) {
    if (generation !== this.loadGeneration || !this.currentVideoId) return;
    if (this.activeRelay && !this.activeRelay.aborted) {
      this.baseOffsetSec = positionSec;
      this.framesConsumed = 0;
      const relayOpts = this.activeRelay.uploadComplete
        ? { waitForPrebuffer: false }
        : { waitForPrebuffer: false, relaySession: this.activeRelay };
      const input = this.activeRelay.uploadComplete ? this.activeRelay.tmpPath : 'pipe:0';
      await this.spawnStreamFfmpeg(input, positionSec, generation, relayOpts);
      return;
    }
    const resolved = await getAudioStream(this.currentVideoId);
    if (generation !== this.loadGeneration) return;
    this.currentStreamUrl = resolved.url;
    this.currentInstance = resolved.instance;
    this.baseOffsetSec = positionSec;
    this.framesConsumed = 0;
    await this.spawnStreamFfmpeg(resolved.url, positionSec, generation, {
      waitForPrebuffer: false,
    });
  }

  startTrackWatcher(generation) {
    this.stopTrackWatcher();

    this.watcherTimer = setInterval(() => {
      if (generation !== this.loadGeneration || !this.currentVideoId) {
        this.stopTrackWatcher();
        return;
      }

      // Guard: never skip track while seeking or before any audio frame has been decoded
      if (
        !this.isSeeking &&
        this.streamEof &&
        this.totalFrames > 0 &&
        this.pcmFrameQueue.length === 0
      ) {
        if (this.endedReportedForGeneration !== generation) {
          const finishedVideoId = this.currentVideoId;
          this.endedReportedForGeneration = generation;
          this.trackPlaying = false;
          this.stopTrackWatcher();
          console.log(
            `[AudioPipeline:${this.roomPin}] Track finished (${finishedVideoId} at ${this.getCurrentTimeSec().toFixed(1)}s / ${this.trackDurationSec || '?'}s)`,
          );
          this.onTrackEnded(finishedVideoId, generation);
        }
        return;
      }

      if (
        this.trackDurationSec > 0 &&
        this.durationReportedForGeneration !== generation
      ) {
        this.durationReportedForGeneration = generation;
        this.onTrackDuration(this.currentVideoId, this.trackDurationSec, generation);
      }
    }, 300);
  }

  stopTrackWatcher() {
    if (this.watcherTimer) {
      clearInterval(this.watcherTimer);
      this.watcherTimer = null;
    }
  }

  async play() {
    if (!this.currentVideoId) return false;
    if (!this.currentStreamUrl) {
      await this.loadAndPlay(this.currentVideoId, this.trackDurationSec, {
        seekSec: this.baseOffsetSec,
        autoplay: true,
      });
      return true;
    }
    if (this.ffmpegProc) {
      this.trackPlaying = true;
      this.stdoutPaused = false;
      this.ffmpegProc.stdout?.resume();
      return true;
    }
    const targetSec = this.streamEof ? 0 : this.getCurrentTimeSec();
    const res = await this.seekTo(targetSec, { keepPaused: false });
    return Boolean(res?.ok !== false && !res?.aborted);
  }

  async pause() {
    this.trackPlaying = false;
    if (this.ffmpegProc?.stdout) {
      this.stdoutPaused = true;
      this.ffmpegProc.stdout.pause();
    }
    this.audioSource?.clearQueue();
    return true;
  }

  async seekTo(seconds, { keepPaused } = {}) {
    if (!this.currentVideoId) return { ok: false, positionSec: 0 };
    const requested = Math.max(0, Number(seconds) || 0);
    const safeCeiling =
      this.trackDurationSec > 3 ? this.trackDurationSec - 1.5 : requested;
    const pos = Math.max(0, Math.min(requested, safeCeiling));

    const generation = ++this.loadGeneration;
    if (this.activeRelay && !this.activeRelay.aborted) {
      this.activeRelay.generation = generation;
    }
    const shouldPlay =
      typeof keepPaused === 'boolean' ? !keepPaused : this.trackPlaying;

    this.isSeeking = true;
    this.trackPlaying = false;
    this.killFfmpegProcess();
    this.pcmRemainder = Buffer.alloc(0);
    this.pcmFrameQueue = [];
    this.audioSource?.clearQueue();
    this.baseOffsetSec = pos;
    this.framesConsumed = 0;
    this.streamEof = false;
    this.endedReportedForGeneration = -1;

    try {
      if (this.activeRelay && !this.activeRelay.aborted) {
        this.activeRelay.generation = generation;
        if (!this.activeRelay.uploadComplete) {
          await this.waitForRelayComplete(this.activeRelay, 4500);
        }
        if (generation !== this.loadGeneration || this.activeRelay.aborted) {
          return { aborted: true };
        }
        const opts = this.activeRelay.uploadComplete
          ? { waitForPrebuffer: true, isSeek: true }
          : { waitForPrebuffer: true, isSeek: true, relaySession: this.activeRelay };
        const input = this.activeRelay.uploadComplete ? this.activeRelay.tmpPath : 'pipe:0';
        await this.spawnStreamFfmpeg(input, pos, generation, opts);
      } else {
        let streamUrl = this.currentStreamUrl;
        if (!streamUrl) {
          try {
            const resolved = await getAudioStream(this.currentVideoId);
            if (generation !== this.loadGeneration) return { aborted: true };
            streamUrl = resolved.url;
            this.currentStreamUrl = streamUrl;
            this.currentInstance = resolved.instance;
          } catch (serverErr) {
            if (typeof this.onRelayNeeded === 'function') {
              const relayRes = await this.loadViaClientRelay(this.currentVideoId, generation, serverErr, {
                seekSec: pos,
                autoplay: shouldPlay,
              });
              this.isSeeking = false;
              return { ...relayRes, positionSec: this.baseOffsetSec };
            }
            throw serverErr;
          }
        }

        try {
          await this.spawnStreamFfmpeg(streamUrl, pos, generation, {
            waitForPrebuffer: true,
            isSeek: true,
          });
        } catch (err) {
          // Stream URL expired or doesn't support offset cleanly; re-resolve or relay
          try {
            const refreshed = await getAudioStream(this.currentVideoId);
            if (generation !== this.loadGeneration) return { aborted: true };
            this.currentStreamUrl = refreshed.url;
            this.currentInstance = refreshed.instance;
            await this.spawnStreamFfmpeg(refreshed.url, pos, generation, {
              waitForPrebuffer: true,
              isSeek: true,
            });
          } catch (retryErr) {
            if (typeof this.onRelayNeeded === 'function') {
              const relayRes = await this.loadViaClientRelay(this.currentVideoId, generation, retryErr || err, {
                seekSec: pos,
                autoplay: shouldPlay,
              });
              this.isSeeking = false;
              return { ...relayRes, positionSec: this.baseOffsetSec };
            }
            throw retryErr;
          }
        }
      }

      if (generation !== this.loadGeneration) return { aborted: true };
      this.trackPlaying = shouldPlay;
      if (shouldPlay) {
        this.maybeResumeStdout();
      } else if (this.ffmpegProc?.stdout) {
        this.stdoutPaused = true;
        this.ffmpegProc.stdout.pause();
      }
      this.startTrackWatcher(generation);
      return { ok: true, aborted: false, positionSec: pos, generation };
    } finally {
      this.isSeeking = false;
    }
  }

  killFfmpegProcess() {
    if (this.ffmpegProc) {
      const oldProc = this.ffmpegProc;
      this.ffmpegProc = null;
      this.stdoutPaused = false;
      try {
        oldProc.stdout?.removeAllListeners('data');
        oldProc.stdin?.destroy();
      } catch {
        // Ignore cleanup errors
      }
      try {
        oldProc.kill('SIGTERM');
      } catch {
        // Ignore already-exited errors
      }
      const forceTimer = setTimeout(() => {
        try {
          if (oldProc.exitCode === null && oldProc.signalCode === null) {
            oldProc.kill('SIGKILL');
          }
        } catch {
          // Ignore
        }
      }, 600);
      forceTimer.unref?.();
    }
  }

  async stopTrack() {
    this.loadGeneration++;
    this.trackPlaying = false;
    this.isSeeking = false;
    this.streamEof = false;
    this.currentVideoId = null;
    this.currentStreamUrl = null;
    this.currentInstance = null;
    this.baseOffsetSec = 0;
    this.framesConsumed = 0;
    this.trackDurationSec = 0;
    this.stopTrackWatcher();
    this.killFfmpegProcess();
    this.cleanupActiveRelay();
    this.pcmRemainder = Buffer.alloc(0);
    this.pcmFrameQueue = [];
    this.audioSource?.clearQueue();
    this.setRelayStatus({ mode: 'idle', label: 'Idle', clientId: null, memberName: null });
  }

  async cleanupLiveKit({ keepTrackState = false } = {}) {
    if (!keepTrackState) {
      await this.stopTrack();
    }
    this.stopPacerLoop();
    this.connected = false;
    if (this.audioTrack) {
      await this.audioTrack.close(true).catch(() => {});
      this.audioTrack = null;
    }
    if (this.audioSource) {
      await this.audioSource.close().catch(() => {});
      this.audioSource = null;
    }
    if (this.room) {
      await this.room.disconnect().catch(() => {});
      this.room = null;
    }
  }

  async stop() {
    this.running = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    await this.cleanupLiveKit();
  }
}
