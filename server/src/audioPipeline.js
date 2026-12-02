import fs from 'node:fs';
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
const AUDIO_SOURCE_QUEUE_MS = 100; // 100ms native LiveKit jitter/ring buffer
const HIGH_WATER_PCM_FRAMES = 30; // Pause FFmpeg stdout at 300ms (~57KB) to keep RAM minimal
const LOW_WATER_PCM_FRAMES = 12; // Resume FFmpeg stdout once queue drains below 120ms
const OPUS_TARGET_BITRATE_BPS = 96000n; // 96 kbps stereo Opus

export const PIPED_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.tokhmi.xyz',
  'https://pipedapi.syncpundit.io',
  'https://pipedapi-libre.kavin.rocks',
  'https://api.piped.private.coffee',
  'https://pipedapi.leptons.xyz',
];

export const INVIDIOUS_INSTANCES = [
  'https://yt.chocolatemoo53.com',
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
  'https://invidious.tiekoetter.com',
];

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let dynamicInvidiousCache = {
  urls: [],
  expiresAt: 0,
};

async function getDynamicInvidiousInstances() {
  const now = Date.now();
  if (dynamicInvidiousCache.urls.length > 0 && now < dynamicInvidiousCache.expiresAt) {
    return dynamicInvidiousCache.urls;
  }
  try {
    const r = await fetch('https://api.invidious.io/instances.json?sort_by=health', {
      headers: { Accept: 'application/json', 'User-Agent': BROWSER_USER_AGENT },
      signal: AbortSignal.timeout(4000),
    });
    if (!r.ok) return [];
    const list = await r.json();
    const urls = (Array.isArray(list) ? list : [])
      .filter((entry) => entry?.[1]?.type === 'https' && typeof entry?.[1]?.uri === 'string')
      .map((entry) => entry[1].uri.trim().replace(/\/$/, ''))
      .filter(Boolean);
    dynamicInvidiousCache = {
      urls,
      expiresAt: now + 30 * 60 * 1000,
    };
    return urls;
  } catch {
    return [];
  }
}

function getCandidatePipedInstances() {
  const configured = Array.isArray(config.pipedInstances) ? config.pipedInstances : [];
  return Array.from(
    new Set(
      [...configured, ...PIPED_INSTANCES]
        .map((url) => String(url || '').trim().replace(/\/$/, ''))
        .filter(Boolean),
    ),
  );
}

function getCandidateProviders(extraInvidious = []) {
  const piped = getCandidatePipedInstances().map((url) => ({ kind: 'piped', url }));
  const invidiousUrls = Array.from(new Set([...INVIDIOUS_INSTANCES, ...extraInvidious]));
  const invidious = invidiousUrls.map((url) => ({ kind: 'invidious', url }));
  // Try configured custom Piped instances first; if none configured or public Piped fails, seamlessly try Invidious
  return [...piped, ...invidious];
}

function pickBestAudioFormat(items, typeField) {
  const valid = items.filter((s) => s && typeof s.url === 'string' && s.url);
  const preferred = valid
    .filter(
      (s) =>
        typeof s[typeField] === 'string' &&
        (s[typeField].includes('audio/mp4') || s[typeField].includes('audio/webm')),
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

/**
 * Resolves the best direct audio-only stream URL for a YouTube videoId via Piped API first,
 * automatically falling back across public Piped instances and Invidious proxy nodes if rate-limited or down.
 */
export async function getAudioStream(videoId, { skipInstances = new Set() } = {}) {
  const cleanId = String(videoId || '').trim();
  if (!cleanId) {
    throw new Error('videoId is required to resolve audio stream');
  }

  let providers = getCandidateProviders().filter((p) => !skipInstances.has(p.url));
  let triedDynamicRefresh = false;
  let lastReason = 'No instances available';

  for (let idx = 0; idx < providers.length; idx++) {
    const { kind, url: instance } = providers[idx];
    try {
      if (kind === 'piped') {
        const response = await fetch(`${instance}/streams/${encodeURIComponent(cleanId)}`, {
          headers: {
            Accept: 'application/json',
            'User-Agent': BROWSER_USER_AGENT,
          },
          signal: AbortSignal.timeout(6000),
        });
        if (!response.ok) {
          lastReason = `${instance} returned HTTP ${response.status}`;
          console.warn(`[Piped] ${lastReason}, trying next instance...`);
        } else {
          const data = await response.json();
          const bestAudio = pickBestAudioFormat(
            Array.isArray(data?.audioStreams) ? data.audioStreams : [],
            'mimeType',
          );
          if (bestAudio?.url) {
            return {
              url: bestAudio.url,
              mimeType: bestAudio.mimeType || 'audio/*',
              bitrate: Number(bestAudio.bitrate || 0),
              duration: Number(data?.duration || 0),
              instance,
              provider: 'piped',
            };
          }
          lastReason = `${instance} returned no playable audioStreams`;
          console.warn(`[Piped] ${lastReason}, trying next instance...`);
        }
      } else {
        const response = await fetch(
          `${instance}/api/v1/videos/${encodeURIComponent(cleanId)}?local=true`,
          {
            headers: {
              Accept: 'application/json',
              'User-Agent': BROWSER_USER_AGENT,
            },
            signal: AbortSignal.timeout(6000),
          },
        );
        if (!response.ok) {
          lastReason = `${instance} returned HTTP ${response.status}`;
          console.warn(`[Invidious] ${lastReason}, trying next instance...`);
        } else {
          const data = await response.json();
          const bestAudio = pickBestAudioFormat(
            Array.isArray(data?.adaptiveFormats) ? data.adaptiveFormats : [],
            'type',
          );
          if (bestAudio?.url) {
            const resolvedUrl = bestAudio.url.startsWith('/')
              ? `${instance}${bestAudio.url}`
              : bestAudio.url;
            return {
              url: resolvedUrl,
              mimeType: bestAudio.type || 'audio/mp4',
              bitrate: Number(bestAudio.bitrate || 0),
              duration: Number(data?.lengthSeconds || 0),
              instance,
              provider: 'invidious',
            };
          }
          lastReason = `${instance} returned no adaptive audio formats`;
          console.warn(`[Invidious] ${lastReason}, trying next instance...`);
        }
      }
    } catch (err) {
      lastReason = `${instance} failed (${err?.message || err})`;
      console.warn(`[StreamResolver] ${lastReason}, trying next...`);
    }

    // If static providers all failed, refresh dynamic Invidious registry once
    if (idx === providers.length - 1 && !triedDynamicRefresh) {
      triedDynamicRefresh = true;
      const extra = await getDynamicInvidiousInstances();
      const existing = new Set(providers.map((p) => p.url));
      const newOnes = extra
        .filter((u) => !existing.has(u) && !skipInstances.has(u))
        .map((url) => ({ kind: 'invidious', url }));
      if (newOnes.length > 0) {
        providers = providers.concat(newOnes);
      }
    }
  }

  throw new Error(`All Piped/Invidious instances failed (${lastReason}).`);
}

function resolveFfmpegBinary() {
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
      return bin;
    }
  }
  return null;
}

export class AudioPipeline {
  constructor({ onTrackEnded, onPlaybackProgress, onError } = {}) {
    this.onTrackEnded = onTrackEnded || (() => {});
    this.onPlaybackProgress = onPlaybackProgress || (() => {});
    this.onError = onError || ((err) => console.error('[AudioPipeline]', err));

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
    this.trackPlaying = false;
    this.streamEof = false;
    this.endedReportedForGeneration = -1;
    this.baseOffsetSec = 0;
    this.framesConsumed = 0;
    this.trackDurationSec = 0;
    this.lastProgressReportMs = 0;

    this.droppedFrames = 0;
    this.totalFrames = 0;
    this.pacedFrames = 0;
    this.nonZeroAudioDetected = false;
    this.maxPeakSample = 0;
  }

  getStatus() {
    return {
      connected: this.connected,
      captureBackend: this.captureBackend,
      captureMode: this.captureMode,
      pipedInstance: this.currentInstance,
      roomName: config.livekitRoomName,
      ffmpegAvailable: Boolean(this.ffmpegBin),
      currentVideoId: this.currentVideoId,
      playing: this.trackPlaying,
      currentTime: this.getCurrentTimeSec(),
      duration: this.trackDurationSec,
      totalFrames: this.totalFrames,
      pacedFrames: this.pacedFrames,
      droppedFrames: this.droppedFrames,
      bufferedFrames: this.pcmFrameQueue.length,
      nonZeroAudioDetected: this.nonZeroAudioDetected,
      maxPeakSample: this.maxPeakSample,
    };
  }

  getCurrentTimeSec() {
    return Math.max(0, this.baseOffsetSec + (this.framesConsumed * FRAME_MS) / 1000);
  }

  getPlaybackState() {
    return {
      currentTime: this.getCurrentTimeSec(),
      duration: this.trackDurationSec,
      paused: !this.trackPlaying,
      ended: this.streamEof && this.pcmFrameQueue.length === 0,
    };
  }

  async createBroadcasterToken() {
    const token = new AccessToken(config.livekitApiKey, config.livekitApiSecret, {
      identity: 'syncwave-broadcaster',
      name: 'SyncWave Stream',
      ttl: '24h',
    });
    token.addGrant({
      roomJoin: true,
      room: config.livekitRoomName,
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
        `[AudioPipeline] Published 96kbps stereo Opus WebRTC track (dtx=false, red=true, queueMs=${AUDIO_SOURCE_QUEUE_MS}) to LiveKit (${config.livekitUrl}, room=${config.livekitRoomName})`,
      );

      this.startPacerLoop();
    } catch (err) {
      this.connected = false;
      console.warn(
        `[AudioPipeline] LiveKit connection failed (${err?.message || err}). Retrying in 5s...`,
      );
      this.scheduleReconnect();
    }
  }

  scheduleReconnect() {
    if (!this.running || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      await this.cleanupLiveKit();
      await this.connectAndPublish();
    }, 5000);
  }

  /**
   * Strict 10.00ms frame pacer driven by process.hrtime.bigint().
   * Streams track PCM at exact 1.0x real-time when playing, and silence when paused/idle.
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

      // If event loop stalled >50ms, snap deadline to avoid dumping burst frames
      if (nowNs - nextDeadlineNs > 50_000_000n) {
        nextDeadlineNs = nowNs;
      }

      while (nowNs >= nextDeadlineNs) {
        let samples = this.silenceSamples;
        if (this.trackPlaying && this.pcmFrameQueue.length > 0) {
          samples = this.pcmFrameQueue.shift();
          this.framesConsumed++;
          this.maybeResumeStdout();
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
      this.ffmpegProc?.stdout &&
      this.pcmFrameQueue.length <= LOW_WATER_PCM_FRAMES
    ) {
      this.stdoutPaused = false;
      this.ffmpegProc.stdout.resume();
    }
  }

  feedAudioSource(int16Samples) {
    if (!this.audioSource) return;

    if (this.pendingCaptureOps > 14) {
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

  async loadAndPlay(videoId, expectedDurationSec = 0) {
    const generation = ++this.loadGeneration;
    this.killFfmpegProcess();
    this.pcmRemainder = Buffer.alloc(0);
    this.pcmFrameQueue = [];
    this.audioSource?.clearQueue();

    this.currentVideoId = videoId;
    this.currentStreamUrl = null;
    this.currentInstance = null;
    this.trackDurationSec = Number(expectedDurationSec || 0);
    this.baseOffsetSec = 0;
    this.framesConsumed = 0;
    this.streamEof = false;
    this.trackPlaying = false;
    this.endedReportedForGeneration = -1;
    this.lastProgressReportMs = 0;

    if (!this.ffmpegBin) {
      this.ffmpegBin = resolveFfmpegBinary();
    }
    if (!this.ffmpegBin) {
      throw new Error(
        `FFmpeg binary not found (${config.ffmpegPath}). Install FFmpeg or set FFMPEG_PATH.`,
      );
    }

    const triedInstances = new Set();
    let lastErr = null;

    while (generation === this.loadGeneration) {
      const resolved = await getAudioStream(videoId, { skipInstances: triedInstances });
      if (generation !== this.loadGeneration) {
        return { aborted: true };
      }

      if (resolved.duration > 0) {
        this.trackDurationSec = resolved.duration;
      }

      this.currentStreamUrl = resolved.url;
      this.currentInstance = resolved.instance;
      this.captureBackend = `piped:${resolved.instance}`;

      console.log(
        `[AudioPipeline] Resolved ${videoId} via ${resolved.instance} (${resolved.mimeType}, ${Math.round(resolved.bitrate / 1000)}kbps, dur=${this.trackDurationSec || '?'}s)`,
      );

      try {
        await this.spawnStreamFfmpeg(resolved.url, 0, generation);
        if (generation !== this.loadGeneration) {
          return { aborted: true };
        }
        this.trackPlaying = true;
        this.maybeResumeStdout();
        this.startTrackWatcher(generation);
        return {
          aborted: false,
          videoId,
          duration: this.trackDurationSec,
        };
      } catch (err) {
        lastErr = err;
        triedInstances.add(resolved.instance);
        this.currentStreamUrl = null;
        this.currentInstance = null;
        console.warn(
          `[AudioPipeline] FFmpeg failed opening stream from ${resolved.instance} (${err.message}); trying next instance...`,
        );
        if (triedInstances.size >= getCandidateProviders().length + 4) {
          break;
        }
      }
    }

    this.trackPlaying = false;
    this.currentStreamUrl = null;
    this.currentInstance = null;
    throw lastErr || new Error(`Unable to stream ${videoId}`);
  }

  async spawnStreamFfmpeg(streamUrl, seekSec, generation, { waitForFirstFrame = true } = {}) {
    this.killFfmpegProcess();
    this.pcmRemainder = Buffer.alloc(0);
    this.pcmFrameQueue = [];
    this.streamEof = false;
    this.stdoutPaused = false;
    this.totalFrames = 0;
    this.droppedFrames = 0;
    this.nonZeroAudioDetected = false;
    this.maxPeakSample = 0;

    const args = [
      '-hide_banner',
      '-loglevel',
      'warning',
      '-user_agent',
      BROWSER_USER_AGENT,
      '-reconnect',
      '1',
      '-reconnect_streamed',
      '1',
      '-reconnect_delay_max',
      '2',
      ...(seekSec > 0 ? ['-ss', Number(seekSec).toFixed(2)] : []),
      '-i',
      streamUrl,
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
      `[AudioPipeline] Spawning FFmpeg for ${this.currentVideoId} (seek=${seekSec.toFixed(1)}s, instance=${this.currentInstance || 'direct'})`,
    );

    const proc = spawn(this.ffmpegBin, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.ffmpegProc = proc;

    let firstFrameResolved = !waitForFirstFrame;
    let firstFrameTimer = null;
    let resolveReady;
    let rejectReady;
    const readyPromise = waitForFirstFrame
      ? new Promise((resolve, reject) => {
          resolveReady = resolve;
          rejectReady = reject;
          firstFrameTimer = setTimeout(() => {
            if (!firstFrameResolved) {
              firstFrameResolved = true;
              reject(new Error('FFmpeg timed out waiting for first audio frame'));
            }
          }, 12000);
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
          const dbfs = (20 * Math.log10(peak / 32768)).toFixed(1);
          console.log(
            `[AudioPipeline] Live non-zero PCM flowing (${this.currentVideoId})! peak=${peak}/32767 (${dbfs} dBFS)`,
          );
        }

        this.pcmFrameQueue.push(aligned);
        finishReady(null);
      }

      this.pcmRemainder =
        offset < combined.length ? Buffer.from(combined.subarray(offset)) : Buffer.alloc(0);

      if (
        !this.stdoutPaused &&
        (this.pcmFrameQueue.length >= HIGH_WATER_PCM_FRAMES || !this.trackPlaying)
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
        console.error(`[FFmpeg stderr] ${line}`);
      }
    });

    proc.on('error', (err) => {
      console.error(`[AudioPipeline] Failed to spawn FFmpeg:`, err.message);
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

      if (this.totalFrames === 0 && (code !== 0 || waitForFirstFrame)) {
        const reason =
          stderrLines.slice(-2).join(' | ') ||
          `Stream returned zero audio frames (code=${code}, signal=${signal})`;
        finishReady(new Error(reason));
        return;
      }

      if (code === 0 || signal === null) {
        // Flush any trailing partial (<10ms) tail cleanly and mark EOF
        this.streamEof = true;
        finishReady(null);
        return;
      }

      // Unexpected mid-stream HTTP drop: attempt transparent seek resume
      const resumeAt = this.getCurrentTimeSec();
      console.warn(
        `[AudioPipeline] FFmpeg exited mid-stream (code=${code}, signal=${signal}) at ${resumeAt.toFixed(1)}s. Attempting stream recovery...`,
      );
      if (this.trackPlaying && this.currentVideoId) {
        this.recoverStreamAt(resumeAt, generation).catch((err) => {
          console.error('[AudioPipeline] Stream recovery failed:', err?.message || err);
          this.streamEof = true;
        });
      }
    });

    await readyPromise;
  }

  async recoverStreamAt(positionSec, generation) {
    if (generation !== this.loadGeneration || !this.currentVideoId) return;
    const resolved = await getAudioStream(this.currentVideoId);
    if (generation !== this.loadGeneration) return;
    this.currentStreamUrl = resolved.url;
    this.currentInstance = resolved.instance;
    this.baseOffsetSec = positionSec;
    this.framesConsumed = 0;
    await this.spawnStreamFfmpeg(resolved.url, positionSec, generation, {
      waitForFirstFrame: false,
    });
  }

  startTrackWatcher(generation) {
    this.stopTrackWatcher();

    this.watcherTimer = setInterval(() => {
      if (generation !== this.loadGeneration || !this.currentVideoId) {
        this.stopTrackWatcher();
        return;
      }

      const currentTime = this.getCurrentTimeSec();

      // Track completed: FFmpeg reached stream EOF and pacer finished draining queued PCM
      if (this.streamEof && this.pcmFrameQueue.length === 0) {
        if (this.endedReportedForGeneration !== generation) {
          const finishedVideoId = this.currentVideoId;
          this.endedReportedForGeneration = generation;
          this.trackPlaying = false;
          this.stopTrackWatcher();
          console.log(
            `[AudioPipeline] Track finished (${finishedVideoId} at ${currentTime.toFixed(1)}s / ${this.trackDurationSec || '?'}s)`,
          );
          this.onTrackEnded(finishedVideoId);
        }
        return;
      }

      // Report live playback progress every 2s while playing
      const now = Date.now();
      if (this.trackPlaying && now - this.lastProgressReportMs >= 2000) {
        this.lastProgressReportMs = now;
        this.onPlaybackProgress({
          currentTime,
          duration: this.trackDurationSec,
          paused: !this.trackPlaying,
        });
      }
    }, 500);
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
      await this.loadAndPlay(this.currentVideoId, this.trackDurationSec);
      return true;
    }
    this.trackPlaying = true;
    if (this.ffmpegProc) {
      this.stdoutPaused = false;
      this.ffmpegProc.stdout?.resume();
    } else if (!this.streamEof) {
      await this.seekTo(this.getCurrentTimeSec());
    }
    return true;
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

  async seekTo(seconds) {
    if (!this.currentVideoId) return false;
    const pos = Math.max(0, Number(seconds) || 0);
    const generation = this.loadGeneration;
    const wasPlaying = this.trackPlaying;

    this.killFfmpegProcess();
    this.pcmRemainder = Buffer.alloc(0);
    this.pcmFrameQueue = [];
    this.audioSource?.clearQueue();
    this.baseOffsetSec = pos;
    this.framesConsumed = 0;
    this.streamEof = false;
    this.lastProgressReportMs = 0;

    let streamUrl = this.currentStreamUrl;
    if (!streamUrl) {
      const resolved = await getAudioStream(this.currentVideoId);
      if (generation !== this.loadGeneration) return false;
      streamUrl = resolved.url;
      this.currentStreamUrl = streamUrl;
      this.currentInstance = resolved.instance;
    }

    try {
      await this.spawnStreamFfmpeg(streamUrl, pos, generation, { waitForFirstFrame: true });
    } catch {
      // Cached stream URL may have expired; re-resolve from Piped and retry seek once
      const refreshed = await getAudioStream(this.currentVideoId);
      if (generation !== this.loadGeneration) return false;
      this.currentStreamUrl = refreshed.url;
      this.currentInstance = refreshed.instance;
      await this.spawnStreamFfmpeg(refreshed.url, pos, generation, { waitForFirstFrame: true });
    }

    if (generation !== this.loadGeneration) return false;
    this.trackPlaying = wasPlaying;
    if (wasPlaying) {
      this.maybeResumeStdout();
    } else if (this.ffmpegProc?.stdout) {
      this.stdoutPaused = true;
      this.ffmpegProc.stdout.pause();
    }
    return true;
  }

  killFfmpegProcess() {
    if (this.ffmpegProc) {
      const oldProc = this.ffmpegProc;
      this.ffmpegProc = null;
      this.stdoutPaused = false;
      try {
        oldProc.kill('SIGTERM');
      } catch {
        // Ignore already-exited process errors
      }
    }
  }

  async stopTrack() {
    this.loadGeneration++;
    this.trackPlaying = false;
    this.streamEof = false;
    this.currentVideoId = null;
    this.currentStreamUrl = null;
    this.currentInstance = null;
    this.baseOffsetSec = 0;
    this.framesConsumed = 0;
    this.trackDurationSec = 0;
    this.stopTrackWatcher();
    this.killFfmpegProcess();
    this.pcmRemainder = Buffer.alloc(0);
    this.pcmFrameQueue = [];
    this.audioSource?.clearQueue();
  }

  async cleanupLiveKit() {
    await this.stopTrack();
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
