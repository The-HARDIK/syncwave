import crypto from 'node:crypto';
import { AccessToken } from 'livekit-server-sdk';
import { config } from './config.js';

const PRESET_DELAY_MS = {
  ultra: 50,
  balanced: 80,
  stable: 140,
};

export class RoomManager {
  constructor({ io, audioPipeline }) {
    this.io = io;
    this.audioPipeline = audioPipeline;
    this.pin = config.roomPin;
    this.status = 'idle'; // 'idle' | 'loading' | 'playing' | 'paused'
    this.currentTrack = null;
    this.queue = [];
    this.history = [];
    this.previousStack = [];
    this.listeners = new Map();
    this.preferredRelaySocketId = null;
    this.activeRelayRequest = null;
    this.transitionLock = Promise.resolve();
    this.playbackProgress = { currentTime: 0, duration: 0 };
    this.playbackError = null;
    this.startedAt = 0;
    this.syncConfig = {
      preset: 'balanced',
      targetDelayMs: PRESET_DELAY_MS.balanced,
      autoAlign: true,
    };
    this.lastAutoAlignAt = 0;
    this.lastSyncBroadcastAt = 0;
  }

  setAudioPipeline(audioPipeline) {
    this.audioPipeline = audioPipeline;
  }

  handleTrackEnded(videoId) {
    if (this.currentTrack && this.currentTrack.videoId === videoId) {
      console.log(`[RoomManager] Track ended (${videoId}), advancing queue...`);
      this.skip().catch((err) => console.error('[RoomManager] Auto-skip failed:', err));
    }
  }

  handlePlaybackProgress(progress) {
    const dur = Number(progress.duration || this.currentTrack?.durationSec || 0);
    const cur = Number(progress.currentTime || 0);
    this.playbackProgress = {
      currentTime: cur,
      duration: dur,
    };
    if (this.status === 'playing') {
      this.startedAt = Date.now() - cur * 1000;
    }
    if (this.currentTrack && dur > 0 && !this.currentTrack.durationSec) {
      this.currentTrack.durationSec = Math.round(dur);
    }
    if (this.status === 'playing' && this.currentTrack) {
      this.broadcastState();
    }
  }

  getPublicListeners() {
    return Array.from(this.listeners.values()).map((l) => ({
      id: l.id,
      name: l.name,
      joinedAt: l.joinedAt,
      syncStats: l.syncStats || null,
    }));
  }

  getPublicState() {
    return {
      pin: this.pin,
      status: this.status,
      currentTrack: this.currentTrack,
      queue: this.queue,
      history: this.history,
      hasPrevious: this.previousStack.length > 0,
      listenerCount: this.listeners.size,
      listeners: this.getPublicListeners(),
      syncConfig: this.syncConfig,
      audioCaptureMode: this.audioPipeline?.getStatus()?.captureMode || 'piped-ffmpeg',
      playbackError: this.playbackError,
      startedAt: this.startedAt,
      updatedAt: Date.now(),
      playback: this.playbackProgress,
    };
  }

  broadcastState() {
    this.io.emit('STATE_SYNC', this.getPublicState());
  }

  broadcastSyncUpdate() {
    this.io.emit('SYNC_UPDATE', {
      syncConfig: this.syncConfig,
      listeners: this.getPublicListeners(),
    });
  }

  verifyPin(candidatePin) {
    return String(candidatePin || '').trim() === this.pin;
  }

  async createViewerToken(clientName) {
    const cleanName = String(clientName || '').trim().slice(0, 32);
    const participantId = `listener-${crypto.randomUUID().slice(0, 8)}`;
    const token = new AccessToken(config.livekitApiKey, config.livekitApiSecret, {
      identity: participantId,
      name: cleanName || participantId,
      ttl: '12h',
    });
    token.addGrant({
      roomJoin: true,
      room: config.livekitRoomName,
      canPublish: false,
      canSubscribe: true,
      canPublishData: false,
    });
    return {
      token: await token.toJwt(),
      participantId,
      livekitUrl: config.livekitPublicUrl,
    };
  }

  registerListener(socketId, name) {
    this.listeners.set(socketId, {
      id: socketId,
      name: String(name || 'Listener').slice(0, 32),
      joinedAt: Date.now(),
      syncStats: null,
    });
    if (!this.preferredRelaySocketId) {
      this.preferredRelaySocketId = socketId;
    }
    this.broadcastState();
  }

  unregisterListener(socketId) {
    if (this.preferredRelaySocketId === socketId) {
      this.preferredRelaySocketId = null;
    }
    if (this.activeRelayRequest?.socketId === socketId) {
      const relayId = this.activeRelayRequest.relayId;
      const relayStatus = this.audioPipeline?.getRelayStatus?.();
      if (!relayStatus || !relayStatus.started) {
        this.handleClientRelayFailed(socketId, {
          relayId,
          reason: 'Relaying listener disconnected',
        });
      }
    }
    if (this.listeners.delete(socketId)) {
      this._recomputeAutoSyncTarget(false);
      this.broadcastState();
    }
  }

  setPreferredRelaySocket(socketId) {
    if (socketId && this.listeners.has(socketId)) {
      this.preferredRelaySocketId = socketId;
    }
  }

  _pickRelaySocket(excludeIds = new Set()) {
    const socketsMap = this.io?.sockets?.sockets;
    if (!socketsMap) return null;

    if (
      this.preferredRelaySocketId &&
      !excludeIds.has(this.preferredRelaySocketId) &&
      socketsMap.get(this.preferredRelaySocketId)?.connected
    ) {
      return socketsMap.get(this.preferredRelaySocketId);
    }

    for (const id of this.listeners.keys()) {
      if (excludeIds.has(id)) continue;
      const sock = socketsMap.get(id);
      if (sock?.connected) return sock;
    }
    return null;
  }

  requestClientRelay({ relayId, relayToken, videoId, generation }) {
    const targetSocket = this._pickRelaySocket();
    if (!targetSocket) {
      return {
        dispatched: false,
        reason: 'No connected listener browser available to relay audio',
      };
    }

    this.activeRelayRequest = {
      relayId,
      relayToken,
      videoId,
      generation,
      socketId: targetSocket.id,
      triedSocketIds: new Set([targetSocket.id]),
    };

    targetSocket.emit('AUDIO_RELAY_REQUEST', {
      relayId,
      relayToken,
      videoId,
    });

    return {
      dispatched: true,
      socketId: targetSocket.id,
      listenerName: this.listeners.get(targetSocket.id)?.name || null,
    };
  }

  handleClientRelayFailed(socketId, { relayId, reason } = {}) {
    const req = this.activeRelayRequest;
    if (!req || (relayId && req.relayId !== relayId)) return;

    req.triedSocketIds.add(socketId);
    const nextSocket = this._pickRelaySocket(req.triedSocketIds);
    if (nextSocket) {
      req.socketId = nextSocket.id;
      req.triedSocketIds.add(nextSocket.id);
      console.log(
        `[RoomManager] Retrying browser relay ${req.relayId} on alternate listener ${nextSocket.id}`,
      );
      nextSocket.emit('AUDIO_RELAY_REQUEST', {
        relayId: req.relayId,
        relayToken: req.relayToken,
        videoId: req.videoId,
      });
      return;
    }

    this.activeRelayRequest = null;
    this.audioPipeline?.failRelaySession?.(req.relayId, reason);
  }

  cancelClientRelay() {
    const req = this.activeRelayRequest;
    if (!req) return;
    this.activeRelayRequest = null;
    this.io?.to(req.socketId)?.emit('AUDIO_RELAY_CANCEL', { relayId: req.relayId });
  }

  updateSyncSettings({ preset, autoAlign } = {}) {
    let changed = false;
    if (preset && PRESET_DELAY_MS[preset] !== undefined && this.syncConfig.preset !== preset) {
      this.syncConfig = {
        ...this.syncConfig,
        preset,
        targetDelayMs: PRESET_DELAY_MS[preset],
      };
      changed = true;
    }
    if (typeof autoAlign === 'boolean' && this.syncConfig.autoAlign !== autoAlign) {
      this.syncConfig = {
        ...this.syncConfig,
        autoAlign,
      };
      changed = true;
    }
    if (this.syncConfig.autoAlign) {
      if (this._recomputeAutoSyncTarget(true)) {
        changed = true;
      }
    } else {
      const baseMs = PRESET_DELAY_MS[this.syncConfig.preset] || PRESET_DELAY_MS.balanced;
      if (this.syncConfig.targetDelayMs !== baseMs) {
        this.syncConfig = {
          ...this.syncConfig,
          targetDelayMs: baseMs,
        };
        changed = true;
      }
    }
    if (changed) {
      this.broadcastSyncUpdate();
      this.broadcastState();
    }
    return this.syncConfig;
  }

  reportListenerSync(socketId, rawStats = {}) {
    const listener = this.listeners.get(socketId);
    if (!listener) return;

    const bufferDelayMs = Number.isFinite(Number(rawStats.bufferDelayMs))
      ? Math.max(0, Math.min(2000, Math.round(Number(rawStats.bufferDelayMs))))
      : null;
    const jitterMs = Number.isFinite(Number(rawStats.jitterMs))
      ? Math.max(0, Math.min(1000, Math.round(Number(rawStats.jitterMs))))
      : null;
    const rttMs = Number.isFinite(Number(rawStats.rttMs))
      ? Math.max(0, Math.min(2000, Math.round(Number(rawStats.rttMs))))
      : null;
    const hwLatencyMs = Number.isFinite(Number(rawStats.hwLatencyMs))
      ? Math.max(0, Math.min(400, Math.round(Number(rawStats.hwLatencyMs))))
      : 0;

    listener.syncStats = {
      bufferDelayMs,
      jitterMs,
      rttMs,
      hwLatencyMs,
      updatedAt: Date.now(),
    };

    const targetChanged = this._recomputeAutoSyncTarget(false);
    const now = Date.now();
    if (targetChanged || now - this.lastSyncBroadcastAt >= 1500) {
      this.lastSyncBroadcastAt = now;
      this.broadcastSyncUpdate();
    }
  }

  _recomputeAutoSyncTarget(force) {
    if (!this.syncConfig.autoAlign) return false;

    const now = Date.now();
    const baseMs = PRESET_DELAY_MS[this.syncConfig.preset] || PRESET_DELAY_MS.balanced;
    const freshDelays = [];
    for (const l of this.listeners.values()) {
      const d = l.syncStats?.bufferDelayMs;
      const ts = l.syncStats?.updatedAt || 0;
      if (typeof d === 'number' && now - ts < 8000 && d >= 0 && d <= 350) {
        freshDelays.push(d);
      }
    }

    const desiredRaw = freshDelays.length > 0 ? Math.max(baseMs, ...freshDelays) : baseMs;
    const desired = Math.min(180, Math.max(baseMs, Math.round(desiredRaw / 10) * 10));

    if (!force) {
      const diffBuffer = Math.abs(desired - this.syncConfig.targetDelayMs);
      if (diffBuffer < 10) return false;
      const isIncreasing = desired > this.syncConfig.targetDelayMs;
      if (!isIncreasing && now - this.lastAutoAlignAt < 4000) return false;
    }

    if (desired !== this.syncConfig.targetDelayMs) {
      this.lastAutoAlignAt = now;
      this.syncConfig = {
        ...this.syncConfig,
        targetDelayMs: desired,
      };
      return true;
    }
    return false;
  }

  normalizeTrack(rawTrack, addedBy) {
    if (!rawTrack || !rawTrack.videoId) {
      throw new Error('Track must include a valid videoId');
    }
    const videoId = String(rawTrack.videoId).trim();
    return {
      queueItemId: crypto.randomUUID(),
      videoId,
      title: String(rawTrack.title || 'Untitled Track').trim(),
      artist: String(rawTrack.artist || 'Unknown Artist').trim(),
      artwork:
        String(rawTrack.artwork || '').trim() ||
        `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`,
      durationSec: Number(rawTrack.durationSec || 0),
      addedBy: String(addedBy || 'Listener').trim().slice(0, 32),
    };
  }

  enqueueExclusive(fn) {
    const next = this.transitionLock.then(fn, fn);
    this.transitionLock = next.catch(() => {});
    return next;
  }

  recordHistory(track) {
    if (!track?.videoId) return;
    const entry = {
      videoId: track.videoId,
      title: track.title,
      artist: track.artist,
      artwork: track.artwork,
      durationSec: track.durationSec || 0,
      addedBy: track.addedBy,
      playedAt: Date.now(),
    };
    this.history = [entry, ...this.history.filter((h) => h.videoId !== track.videoId)].slice(
      0,
      30,
    );
  }

  async addToQueue(rawTrack, addedBy) {
    const track = this.normalizeTrack(rawTrack, addedBy);
    this.queue.push(track);
    this.broadcastState();

    if (!this.currentTrack) {
      await this.skip();
    }
    return track;
  }

  async playNow(rawTrack, addedBy) {
    const track = this.normalizeTrack(rawTrack, addedBy);
    this.cancelClientRelay();
    this.audioPipeline?.abortPendingLoad?.();
    return this.enqueueExclusive(async () => {
      this.queue.unshift(track);
      await this._advanceToNextLocked();
      return track;
    });
  }

  removeFromQueue(queueItemId) {
    if (!queueItemId) return false;
    const before = this.queue.length;
    this.queue = this.queue.filter((item) => item.queueItemId !== queueItemId);
    if (this.queue.length !== before) {
      this.broadcastState();
      return true;
    }
    return false;
  }

  async play() {
    if (this.status === 'loading') return;
    return this.enqueueExclusive(async () => {
      if (this.currentTrack && this.status !== 'playing') {
        console.log(`[RoomManager] PLAY -> starting/resuming "${this.currentTrack.title}"`);
        this.playbackError = null;
        const needsResolve =
          !this.audioPipeline?.currentStreamUrl ||
          this.audioPipeline?.currentVideoId !== this.currentTrack.videoId;

        if (needsResolve) {
          this.status = 'loading';
          this.broadcastState();
          try {
            const result = await this.audioPipeline.loadAndPlay(
              this.currentTrack.videoId,
              this.currentTrack.durationSec || 0,
            );
            this.activeRelayRequest = null;
            if (result?.aborted) return;
            if (result?.duration && result.duration > 0) {
              this.currentTrack.durationSec = Math.round(result.duration);
              this.playbackProgress.duration = result.duration;
            }
          } catch (err) {
            this.activeRelayRequest = null;
            console.error(`[RoomManager] PLAY failed for ${this.currentTrack.videoId}:`, err);
            this.playbackError = err?.message || 'Unable to resolve audio stream';
            this.status = 'paused';
            this.broadcastState();
            return;
          }
        } else {
          await this.audioPipeline.play();
        }

        this.status = 'playing';
        this.startedAt = Date.now() - (this.playbackProgress.currentTime || 0) * 1000;
        this.broadcastState();
        return;
      }
      if (!this.currentTrack && this.queue.length > 0) {
        await this._advanceToNextLocked();
      }
    });
  }

  async pause() {
    if (this.status === 'loading') {
      this.cancelClientRelay();
      this.audioPipeline?.abortPendingLoad?.();
    }
    return this.enqueueExclusive(async () => {
      if (this.currentTrack && (this.status === 'playing' || this.status === 'loading')) {
        console.log(`[RoomManager] PAUSE -> pausing "${this.currentTrack.title}"`);
        await this.audioPipeline?.pause();
        const state = this.audioPipeline?.getPlaybackState?.();
        if (state && Number.isFinite(state.currentTime)) {
          this.playbackProgress.currentTime = state.currentTime;
          if (state.duration > 0) this.playbackProgress.duration = state.duration;
        }
        this.status = 'paused';
        this.broadcastState();
      }
    });
  }

  async seek(positionSec) {
    return this.enqueueExclusive(async () => {
      if (!this.currentTrack) return;
      const numericPos = Number(positionSec);
      if (!Number.isFinite(numericPos)) return;

      const maxDuration =
        this.playbackProgress.duration || this.currentTrack.durationSec || 0;
      const clamped =
        maxDuration > 0
          ? Math.max(0, Math.min(numericPos, maxDuration))
          : Math.max(0, numericPos);

      console.log(
        `[RoomManager] SEEK -> ${clamped.toFixed(1)}s on "${this.currentTrack.title}"`,
      );
      await this.audioPipeline?.seekTo(clamped);
      this.startedAt = Date.now() - clamped * 1000;
      this.playbackProgress = {
        currentTime: clamped,
        duration: maxDuration,
      };
      this.broadcastState();
    });
  }

  async skip() {
    this.cancelClientRelay();
    this.audioPipeline?.abortPendingLoad?.();
    return this.enqueueExclusive(async () => {
      await this._advanceToNextLocked({ pushCurrentToPrevious: true });
    });
  }

  async previous() {
    if (this.previousStack.length > 0 || this.status === 'loading') {
      this.cancelClientRelay();
      this.audioPipeline?.abortPendingLoad?.();
    }
    return this.enqueueExclusive(async () => {
      const prevTrack = this.previousStack.pop() || null;
      if (!prevTrack) {
        if (this.currentTrack) {
          console.log(
            `[RoomManager] PREVIOUS -> restarting "${this.currentTrack.title}" (no older track in session)`,
          );
          await this.audioPipeline?.seekTo(0);
          this.startedAt = Date.now();
          this.playbackProgress = {
            currentTime: 0,
            duration: this.playbackProgress.duration || this.currentTrack.durationSec || 0,
          };
          this.broadcastState();
        }
        return;
      }

      if (this.currentTrack) {
        this.queue.unshift(this.currentTrack);
      }
      this.queue.unshift(prevTrack);
      await this._advanceToNextLocked({ pushCurrentToPrevious: false });
    });
  }

  async _advanceToNextLocked({ pushCurrentToPrevious = true } = {}) {
    if (pushCurrentToPrevious && this.currentTrack) {
      this.previousStack.push(this.currentTrack);
      if (this.previousStack.length > 30) {
        this.previousStack.shift();
      }
    }

    const nextTrack = this.queue.shift() || null;
    if (!nextTrack) {
      this.currentTrack = null;
      this.status = 'idle';
      this.playbackError = null;
      this.startedAt = 0;
      this.playbackProgress = { currentTime: 0, duration: 0 };
      this.broadcastState();
      await this.audioPipeline?.stopTrack();
      return;
    }

    this.currentTrack = nextTrack;
    this.status = 'loading';
    this.playbackError = null;
    this.startedAt = 0;
    this.playbackProgress = { currentTime: 0, duration: nextTrack.durationSec || 0 };
    this.recordHistory(nextTrack);
    this.broadcastState();

    try {
      const result = await this.audioPipeline.loadAndPlay(
        nextTrack.videoId,
        nextTrack.durationSec || 0,
      );
      this.activeRelayRequest = null;
      if (!result?.aborted && this.currentTrack?.queueItemId === nextTrack.queueItemId) {
        this.status = 'playing';
        this.playbackError = null;
        this.startedAt = Date.now();
        if (result.duration && result.duration > 0) {
          this.currentTrack.durationSec = Math.round(result.duration);
          this.playbackProgress.duration = result.duration;
        }
        this.broadcastState();
      }
    } catch (err) {
      this.activeRelayRequest = null;
      console.error(`[RoomManager] Failed to load track ${nextTrack.videoId}:`, err);
      if (this.currentTrack?.queueItemId === nextTrack.queueItemId) {
        this.playbackError = err?.message || 'Unable to resolve audio stream';
        this.status = 'paused';
        this.broadcastState();
      }
    }
  }

  async shutdown() {
    await this.audioPipeline?.stopTrack();
  }
}
