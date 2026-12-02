import crypto from 'node:crypto';
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';
import { AudioPipeline } from './audioPipeline.js';
import { config } from './config.js';

const WEAK_PINS = new Set([
  '000000', '111111', '222222', '333333', '444444', '555555',
  '666666', '777777', '888888', '999999', '123456', '654321',
  '012345', '543210', '121212', '123123', '112233', '696969', '420420',
]);

function isTrivialPin(pin) {
  if (!/^\d{6}$/.test(pin)) return true;
  if (WEAK_PINS.has(pin)) return true;
  const unique = new Set(pin.split(''));
  if (unique.size <= 2) return true;
  // Reject 6-digit ascending or descending step sequences (e.g. 234567 / 876543)
  let asc = true;
  let desc = true;
  for (let i = 1; i < pin.length; i++) {
    const diff = Number(pin[i]) - Number(pin[i - 1]);
    if (diff !== 1) asc = false;
    if (diff !== -1) desc = false;
  }
  return asc || desc;
}

class SlidingRateLimiter {
  constructor() {
    this.buckets = new Map();
  }

  allow(key, maxHits, windowMs) {
    const now = Date.now();
    const list = (this.buckets.get(key) || []).filter((ts) => now - ts < windowMs);
    if (list.length >= maxHits) {
      this.buckets.set(key, list);
      return false;
    }
    list.push(now);
    this.buckets.set(key, list);
    return true;
  }

  cleanup() {
    const now = Date.now();
    for (const [k, list] of this.buckets.entries()) {
      const fresh = list.filter((ts) => now - ts < 10 * 60 * 1000);
      if (fresh.length === 0) this.buckets.delete(k);
      else this.buckets.set(k, fresh);
    }
  }
}

export class RoomInstance {
  constructor({ pin, name, hostId, io, onRegisterRelay, onUnregisterRelay }) {
    this.pin = pin;
    this.name = String(name || '').trim().slice(0, 40) || `Room ${pin}`;
    this.hostId = hostId || null;
    this.controlsLocked = false;
    this.shuffle = false;
    this.repeat = 'off'; // 'off' | 'all' | 'one'
    this.io = io;
    this.onRegisterRelay = onRegisterRelay;
    this.onUnregisterRelay = onUnregisterRelay;

    this.livekitRoomName = `${config.livekitRoomPrefix}-${pin}`;
    this.createdAt = Date.now();
    this.emptySince = Date.now();

    this.version = 1;
    this.lastActionId = null;
    this.lastClientId = null;
    this.lastControlClientId = null;

    this.currentTrack = null;
    this.playbackState = 'idle'; // 'idle' | 'loading' | 'playing' | 'paused'
    this.positionMs = 0;
    this.startedAtServerMs = 0;
    this.durationMs = 0;
    this.playbackGeneration = 0;
    this.updatedAtServerMs = Date.now();
    this.playbackError = null;

    this.queue = [];
    this.history = [];
    this.previousStack = [];
    this.members = new Map(); // keyed by persistent clientId

    this.relayStatus = { mode: 'idle', label: 'Idle', clientId: null, memberName: null };
    this.activeRelayRequest = null;

    // Default stable music jitter-buffer window (300-600ms)
    this.syncConfig = { targetBufferMs: 400 };
    this.transitionLock = Promise.resolve();
    this.pendingSeek = null;
    this.seekDebounceTimer = null;

    this.audioPipeline = new AudioPipeline({
      roomPin: this.pin,
      livekitRoomName: this.livekitRoomName,
      onTrackEnded: (videoId, gen) => this.handleTrackEnded(videoId, gen),
      onTrackDuration: (videoId, durationSec, gen) =>
        this.handleTrackDuration(videoId, durationSec, gen),
      onRelayNeeded: (payload) => this.requestClientRelay(payload),
      onRelayComplete: (relayId) => {
        if (this.activeRelayRequest?.relayId === relayId) {
          this.activeRelayRequest = null;
        }
      },
      onRelayDisposed: (relayId) => {
        this.onUnregisterRelay?.(relayId);
        if (this.activeRelayRequest?.relayId === relayId) {
          this.activeRelayRequest = null;
        }
      },
      onRelayStatusChange: (status) => {
        this.relayStatus = status;
        this.bumpVersion();
        this.broadcastState();
      },
      onError: (err) => console.error(`[Room:${this.pin}] AudioPipeline error:`, err),
    });
  }

  async startPipeline() {
    await this.audioPipeline.start();
  }

  getSocketRoomName() {
    return `room:${this.pin}`;
  }

  bumpVersion({ actionId = null, clientId = null } = {}) {
    this.version += 1;
    this.updatedAtServerMs = Date.now();
    if (actionId) this.lastActionId = actionId;
    if (clientId) this.lastClientId = clientId;
  }

  getLivePositionMs() {
    if (this.playbackState === 'playing' && this.startedAtServerMs > 0) {
      const elapsed = this.positionMs + Math.max(0, Date.now() - this.startedAtServerMs);
      return this.durationMs > 0 ? Math.min(elapsed, this.durationMs) : elapsed;
    }
    return this.positionMs;
  }

  getPublicMembers() {
    return Array.from(this.members.values()).map((m) => ({
      id: m.id,
      socketId: m.socketId,
      name: m.name,
      isHost: m.id === this.hostId,
      isMobile: Boolean(m.isMobile),
      hidden: Boolean(m.hidden),
      online: Boolean(m.online),
      joinedAt: m.joinedAt,
      syncStats: m.syncStats || null,
    }));
  }

  getSnapshot() {
    const members = this.getPublicMembers();
    const onlineCount = members.filter((m) => m.online).length;
    return {
      pin: this.pin,
      name: this.name,
      hostId: this.hostId,
      controlsLocked: this.controlsLocked,
      shuffle: this.shuffle,
      repeat: this.repeat,
      version: this.version,
      lastActionId: this.lastActionId,
      lastClientId: this.lastClientId,
      createdAt: this.createdAt,
      relayStatus: this.relayStatus,
      syncConfig: this.syncConfig,
      audioCaptureMode: this.audioPipeline.captureMode || 'piped-ffmpeg',
      playback: {
        trackId: this.currentTrack?.videoId || null,
        track: this.currentTrack,
        state: this.playbackState,
        positionMs: Math.round(this.positionMs),
        startedAtServerMs: this.startedAtServerMs,
        durationMs: Math.round(this.durationMs),
        generation: this.playbackGeneration,
        updatedAtServerMs: this.updatedAtServerMs,
        error: this.playbackError,
      },
      queue: this.queue,
      history: this.history,
      hasPrevious: this.previousStack.length > 0,
      members,
      listenerCount: onlineCount,
    };
  }

  broadcastState() {
    this.io.to(this.getSocketRoomName()).emit('room:state', this.getSnapshot());
  }

  broadcastToast(type, message) {
    this.io.to(this.getSocketRoomName()).emit('room:toast', {
      id: crypto.randomUUID(),
      type,
      message,
      serverTimeMs: Date.now(),
    });
  }

  async createViewerToken(clientId, displayName) {
    const cleanName = String(displayName || '').trim().slice(0, 32) || 'Listener';
    const token = new AccessToken(config.livekitApiKey, config.livekitApiSecret, {
      identity: clientId,
      name: cleanName,
      ttl: '12h',
    });
    token.addGrant({
      roomJoin: true,
      room: this.livekitRoomName,
      canPublish: false,
      canSubscribe: true,
      canPublishData: false,
    });
    return {
      token: await token.toJwt(),
      url: config.livekitPublicUrl,
      participantId: clientId,
    };
  }

  joinMember({ clientId, socketId, displayName, deviceInfo = {} }) {
    const existing = this.members.get(clientId);
    if (!existing && this.members.size >= config.maxRoomMembers) {
      return { ok: false, code: 'FULL', message: 'Room has reached capacity' };
    }

    const cleanName =
      String(displayName || '').trim().slice(0, 32) ||
      existing?.name ||
      `Listener ${this.members.size + 1}`;

    if (existing) {
      if (existing.graceTimer) {
        clearTimeout(existing.graceTimer);
        existing.graceTimer = null;
      }
      existing.socketId = socketId;
      existing.name = cleanName;
      existing.isMobile = Boolean(deviceInfo.isMobile);
      existing.hidden = Boolean(deviceInfo.hidden);
      existing.online = true;
      existing.disconnectedAt = null;
    } else {
      this.members.set(clientId, {
        id: clientId,
        socketId,
        name: cleanName,
        isMobile: Boolean(deviceInfo.isMobile),
        hidden: Boolean(deviceInfo.hidden),
        online: true,
        joinedAt: Date.now(),
        disconnectedAt: null,
        graceTimer: null,
        syncStats: null,
      });
    }

    if (!this.hostId || !this.members.has(this.hostId)) {
      this.hostId = clientId;
    }

    this.emptySince = null;
    this.bumpVersion({ clientId });
    return { ok: true, member: this.members.get(clientId), reconnected: Boolean(existing) };
  }

  updateMemberVisibility(clientId, { hidden, isMobile } = {}) {
    const m = this.members.get(clientId);
    if (!m) return;
    let changed = false;
    if (typeof hidden === 'boolean' && m.hidden !== hidden) {
      m.hidden = hidden;
      changed = true;
    }
    if (typeof isMobile === 'boolean' && m.isMobile !== isMobile) {
      m.isMobile = isMobile;
      changed = true;
    }
    if (changed) {
      this.bumpVersion({ clientId });
      this.broadcastState();
    }
  }

  updateMemberSyncReport(clientId, rawStats = {}) {
    const m = this.members.get(clientId);
    if (!m) return;
    const bufferDelayMs = Number.isFinite(Number(rawStats.bufferDelayMs))
      ? Math.max(0, Math.min(2000, Math.round(Number(rawStats.bufferDelayMs))))
      : null;
    const jitterMs = Number.isFinite(Number(rawStats.jitterMs))
      ? Math.max(0, Math.min(1000, Math.round(Number(rawStats.jitterMs))))
      : null;
    const rttMs = Number.isFinite(Number(rawStats.rttMs))
      ? Math.max(0, Math.min(2000, Math.round(Number(rawStats.rttMs))))
      : null;

    m.syncStats = { bufferDelayMs, jitterMs, rttMs, updatedAt: Date.now() };
  }

  handleSocketDisconnect(socketId) {
    let found = null;
    for (const m of this.members.values()) {
      if (m.socketId === socketId) {
        found = m;
        break;
      }
    }
    if (!found) return null;

    found.online = false;
    found.socketId = null;
    found.disconnectedAt = Date.now();

    if (this.activeRelayRequest?.clientId === found.id) {
      const relayStatus = this.audioPipeline.getRelayStatus();
      if (!relayStatus || !relayStatus.started) {
        this.handleClientRelayFailed(found.id, {
          relayId: this.activeRelayRequest.relayId,
          reason: `${found.name} disconnected during audio relay`,
        });
      }
    }

    if (found.graceTimer) clearTimeout(found.graceTimer);
    found.graceTimer = setTimeout(() => {
      this._expireMember(found.id);
    }, config.reconnectGraceMs);

    this.bumpVersion();
    this.broadcastState();
    return found.id;
  }

  leaveMember(clientId) {
    this._expireMember(clientId);
  }

  _expireMember(clientId) {
    const m = this.members.get(clientId);
    if (!m) return;
    if (m.graceTimer) clearTimeout(m.graceTimer);
    this.members.delete(clientId);

    if (this.hostId === clientId) {
      const candidates = Array.from(this.members.values()).sort(
        (a, b) => Number(b.online) - Number(a.online) || a.joinedAt - b.joinedAt,
      );
      const nextHost = candidates[0] || null;
      this.hostId = nextHost ? nextHost.id : null;
      if (nextHost) {
        this.broadcastToast('info', `${nextHost.name} is now room host`);
      }
    }

    const anyOnlineOrGrace = this.members.size > 0;
    this.emptySince = anyOnlineOrGrace ? null : this.emptySince || Date.now();
    this.bumpVersion();
    this.broadcastState();
  }

  assertCanControl(clientId) {
    if (this.controlsLocked && clientId !== this.hostId) {
      const err = new Error('Controls are locked by the room host');
      err.code = 'FORBIDDEN';
      throw err;
    }
  }

  toggleControlsLock({ clientId, actionId }) {
    if (clientId !== this.hostId) {
      const err = new Error('Only the host can lock or unlock controls');
      err.code = 'FORBIDDEN';
      throw err;
    }
    this.controlsLocked = !this.controlsLocked;
    this.bumpVersion({ actionId, clientId });
    this.broadcastState();
    return this.controlsLocked;
  }

  updateSyncSettings({ clientId, actionId, targetBufferMs }) {
    this.assertCanControl(clientId);
    const clamped = Math.max(300, Math.min(600, Math.round(Number(targetBufferMs) || 400)));
    this.syncConfig = { targetBufferMs: clamped };
    this.bumpVersion({ actionId, clientId });
    this.broadcastState();
    return this.syncConfig;
  }

  _pickRelayCandidate(excludeClientIds = new Set()) {
    const socketsMap = this.io?.sockets?.sockets;
    if (!socketsMap) return null;

    const candidates = [];
    for (const m of this.members.values()) {
      if (!m.online || !m.socketId || excludeClientIds.has(m.id)) continue;
      const sock = socketsMap.get(m.socketId);
      if (!sock?.connected) continue;

      let score = 0;
      if (!m.isMobile) score += 100; // Prefer desktop/laptop over phones
      if (!m.hidden) score += 50; // Prefer foreground visible tab
      if (m.id !== this.lastControlClientId) score += 10; // Prefer peer not mid-tap
      candidates.push({ member: m, socket: sock, score });
    }

    candidates.sort((a, b) => b.score - a.score || a.member.joinedAt - b.member.joinedAt);
    return candidates[0] || null;
  }

  requestClientRelay({ relayId, relayToken, videoId, generation }) {
    const pick = this._pickRelayCandidate();
    if (!pick) {
      return {
        dispatched: false,
        reason: 'No connected listener browser available to relay audio',
      };
    }

    const req = {
      relayId,
      relayToken,
      videoId,
      generation,
      clientId: pick.member.id,
      socketId: pick.socket.id,
      triedClientIds: new Set([pick.member.id]),
    };
    this.activeRelayRequest = req;
    this.onRegisterRelay?.(relayId, this);

    pick.socket.emit('audio:relay-request', {
      pin: this.pin,
      relayId,
      relayToken,
      videoId,
    });

    return {
      dispatched: true,
      clientId: pick.member.id,
      socketId: pick.socket.id,
      listenerName: pick.member.name,
      failover: false,
    };
  }

  handleClientRelayFailed(clientId, { relayId, reason } = {}) {
    const req = this.activeRelayRequest;
    if (!req || (relayId && req.relayId !== relayId)) return;

    req.triedClientIds.add(clientId);
    const nextPick = this._pickRelayCandidate(req.triedClientIds);
    if (nextPick) {
      req.clientId = nextPick.member.id;
      req.socketId = nextPick.socket.id;
      req.triedClientIds.add(nextPick.member.id);
      this.audioPipeline.updateRelayTargetMember({
        clientId: nextPick.member.id,
        memberName: nextPick.member.name,
        failover: true,
      });
      console.log(
        `[Room:${this.pin}] Failing over relay ${req.relayId} -> ${nextPick.member.name}`,
      );
      nextPick.socket.emit('audio:relay-request', {
        pin: this.pin,
        relayId: req.relayId,
        relayToken: req.relayToken,
        videoId: req.videoId,
      });
      return;
    }

    this.onUnregisterRelay?.(req.relayId);
    this.activeRelayRequest = null;
    this.audioPipeline.failRelaySession(req.relayId, reason);
  }

  cancelClientRelay() {
    const req = this.activeRelayRequest;
    if (!req) return;
    this.activeRelayRequest = null;
    this.onUnregisterRelay?.(req.relayId);
    if (req.socketId) {
      this.io.to(req.socketId).emit('audio:relay-cancel', { pin: this.pin, relayId: req.relayId });
    }
  }

  enqueueExclusive(fn) {
    const next = this.transitionLock.then(fn, fn);
    this.transitionLock = next.catch(() => {});
    return next;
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

  handleTrackDuration(videoId, durationSec, generation) {
    if (
      this.currentTrack &&
      this.currentTrack.videoId === videoId &&
      durationSec > 0 &&
      generation === this.playbackGeneration
    ) {
      const roundedMs = Math.round(durationSec * 1000);
      if (Math.abs(roundedMs - this.durationMs) >= 1000) {
        this.durationMs = roundedMs;
        this.currentTrack.durationSec = Math.round(durationSec);
        this.bumpVersion();
        this.broadcastState();
      }
    }
  }

  handleTrackEnded(videoId, generation) {
    if (
      !this.currentTrack ||
      this.currentTrack.videoId !== videoId ||
      generation !== this.audioPipeline.loadGeneration
    ) {
      return;
    }

    this.enqueueExclusive(async () => {
      if (!this.currentTrack || this.currentTrack.videoId !== videoId) return;
      if (this.repeat === 'one') {
        const res = await this.audioPipeline.seekTo(0, { keepPaused: false }).catch(() => null);
        if (res && !res.aborted) {
          this.playbackState = 'playing';
          this.positionMs = 0;
          this.startedAtServerMs = Date.now();
          this.playbackGeneration = res.generation || this.playbackGeneration + 1;
          this.bumpVersion();
          this.broadcastState();
          return;
        }
      }

      if (this.repeat === 'all') {
        this.queue.push({ ...this.currentTrack, queueItemId: crypto.randomUUID() });
      }
      await this._advanceToNextLocked({ pushCurrentToPrevious: true });
    }).catch((err) => console.error(`[Room:${this.pin}] Track advance failed:`, err));
  }

  async addToQueue({ track: rawTrack, clientId, actionId }) {
    this.assertCanControl(clientId);
    const memberName = this.members.get(clientId)?.name || 'Listener';
    const track = this.normalizeTrack(rawTrack, memberName);
    this.lastControlClientId = clientId;

    this.queue.push(track);
    this.bumpVersion({ actionId, clientId });
    this.broadcastState();

    if (!this.currentTrack) {
      await this.enqueueExclusive(async () => {
        if (!this.currentTrack && this.queue.length > 0) {
          await this._advanceToNextLocked({ clientId, actionId });
        }
      });
    }
    return track;
  }

  async playNow({ track: rawTrack, clientId, actionId }) {
    this.assertCanControl(clientId);
    const memberName = this.members.get(clientId)?.name || 'Listener';
    const track = this.normalizeTrack(rawTrack, memberName);
    this.lastControlClientId = clientId;
    this.cancelClientRelay();
    this.audioPipeline.abortPendingLoad();

    return this.enqueueExclusive(async () => {
      this.queue.unshift(track);
      await this._advanceToNextLocked({ pushCurrentToPrevious: true, clientId, actionId });
      return track;
    });
  }

  removeFromQueue({ queueItemId, clientId, actionId }) {
    this.assertCanControl(clientId);
    if (!queueItemId) return false;
    const before = this.queue.length;
    this.queue = this.queue.filter((item) => item.queueItemId !== queueItemId);
    if (this.queue.length !== before) {
      this.bumpVersion({ actionId, clientId });
      this.broadcastState();
      return true;
    }
    return false;
  }

  reorderQueue({ fromIndex, toIndex, clientId, actionId }) {
    this.assertCanControl(clientId);
    const from = Number(fromIndex);
    const to = Number(toIndex);
    if (
      !Number.isInteger(from) ||
      !Number.isInteger(to) ||
      from < 0 ||
      to < 0 ||
      from >= this.queue.length ||
      to >= this.queue.length ||
      from === to
    ) {
      return false;
    }
    const [item] = this.queue.splice(from, 1);
    this.queue.splice(to, 0, item);
    this.bumpVersion({ actionId, clientId });
    this.broadcastState();
    return true;
  }

  toggleShuffle({ clientId, actionId }) {
    this.assertCanControl(clientId);
    this.shuffle = !this.shuffle;
    this.bumpVersion({ actionId, clientId });
    this.broadcastState();
    return this.shuffle;
  }

  cycleRepeat({ mode, clientId, actionId }) {
    this.assertCanControl(clientId);
    const order = ['off', 'all', 'one'];
    this.repeat =
      mode && order.includes(mode)
        ? mode
        : order[(order.indexOf(this.repeat) + 1) % order.length];
    this.bumpVersion({ actionId, clientId });
    this.broadcastState();
    return this.repeat;
  }

  async play({ clientId, actionId }) {
    this.assertCanControl(clientId);
    this.lastControlClientId = clientId;
    if (this.playbackState === 'loading') return;

    const t0 = Date.now();
    return this.enqueueExclusive(async () => {
      if (this.currentTrack && this.playbackState !== 'playing') {
        this.playbackError = null;
        const needsResolve =
          !this.audioPipeline.currentStreamUrl ||
          this.audioPipeline.currentVideoId !== this.currentTrack.videoId;

        if (needsResolve) {
          this.playbackState = 'loading';
          this.bumpVersion({ actionId, clientId });
          this.broadcastState();
          try {
            const seekSec = Math.max(0, this.positionMs / 1000);
            const result = await this.audioPipeline.loadAndPlay(
              this.currentTrack.videoId,
              this.currentTrack.durationSec || 0,
              { seekSec, autoplay: true },
            );
            if (result?.aborted) return;
            if (result?.duration > 0) {
              this.durationMs = Math.round(result.duration * 1000);
              this.currentTrack.durationSec = Math.round(result.duration);
            }
            this.playbackGeneration = result.generation || this.playbackGeneration + 1;
          } catch (err) {
            this.cancelClientRelay();
            this.playbackError = err?.message || 'Unable to resolve audio stream';
            this.playbackState = 'paused';
            this.bumpVersion({ actionId, clientId });
            this.broadcastState();
            return;
          }
        } else {
          await this.audioPipeline.play();
        }

        this.playbackState = 'playing';
        this.startedAtServerMs = Date.now();
        this.bumpVersion({ actionId, clientId });
        this.broadcastState();
        console.log(
          `[Room:${this.pin}] PLAY action=${actionId} gen=${this.playbackGeneration} (${Date.now() - t0}ms)`,
        );
        return;
      }

      if (!this.currentTrack && this.queue.length > 0) {
        await this._advanceToNextLocked({ clientId, actionId });
      }
    });
  }

  async pause({ clientId, actionId }) {
    this.assertCanControl(clientId);
    this.lastControlClientId = clientId;
    if (this.playbackState === 'loading') {
      this.cancelClientRelay();
      this.audioPipeline.abortPendingLoad();
    }

    return this.enqueueExclusive(async () => {
      if (this.currentTrack && (this.playbackState === 'playing' || this.playbackState === 'loading')) {
        const snapshotPosMs = this.getLivePositionMs();
        await this.audioPipeline.pause();
        const exactSec = this.audioPipeline.getCurrentTimeSec();
        this.positionMs = Number.isFinite(exactSec) && exactSec > 0 ? exactSec * 1000 : snapshotPosMs;
        this.startedAtServerMs = 0;
        this.playbackState = 'paused';
        this.bumpVersion({ actionId, clientId });
        this.broadcastState();
        console.log(
          `[Room:${this.pin}] PAUSE action=${actionId} posMs=${Math.round(this.positionMs)}`,
        );
      }
    });
  }

  scheduleSeek({ positionMs, clientId, actionId }) {
    this.assertCanControl(clientId);
    if (!this.currentTrack) return;
    this.lastControlClientId = clientId;
    this.pendingSeek = { positionMs: Math.max(0, Number(positionMs) || 0), clientId, actionId };

    if (this.seekDebounceTimer) clearTimeout(this.seekDebounceTimer);
    this.seekDebounceTimer = setTimeout(() => {
      this.seekDebounceTimer = null;
      void this._commitSeek();
    }, 150);
  }

  async _commitSeek() {
    const job = this.pendingSeek;
    if (!job) return;
    this.pendingSeek = null;

    const { positionMs, clientId, actionId } = job;
    const t0 = Date.now();

    return this.enqueueExclusive(async () => {
      if (!this.currentTrack) return;
      const keepPaused = this.playbackState !== 'playing';
      const maxDurationMs = this.durationMs || (this.currentTrack.durationSec || 0) * 1000;
      const clampedMs =
        maxDurationMs > 3000
          ? Math.max(0, Math.min(positionMs, maxDurationMs - 1500))
          : Math.max(0, positionMs);

      try {
        const res = await this.audioPipeline.seekTo(clampedMs / 1000, { keepPaused });
        if (res?.aborted) return;
        const confirmedMs = Math.round((res?.positionSec ?? clampedMs / 1000) * 1000);
        this.positionMs = confirmedMs;
        this.startedAtServerMs = keepPaused ? 0 : Date.now();
        this.playbackGeneration = res?.generation || this.playbackGeneration + 1;
        this.playbackError = null;
        this.bumpVersion({ actionId, clientId });
        this.broadcastState();
        console.log(
          `[Room:${this.pin}] SEEK action=${actionId} gen=${this.playbackGeneration} posMs=${confirmedMs} (${Date.now() - t0}ms)`,
        );
      } catch (err) {
        this.playbackError = err?.message || 'Seek failed';
        this.bumpVersion({ actionId, clientId });
        this.broadcastState();
      }
    });
  }

  async skip({ clientId, actionId }) {
    this.assertCanControl(clientId);
    this.lastControlClientId = clientId;
    this.cancelClientRelay();
    this.audioPipeline.abortPendingLoad();
    return this.enqueueExclusive(async () => {
      await this._advanceToNextLocked({ pushCurrentToPrevious: true, clientId, actionId });
    });
  }

  async previous({ clientId, actionId }) {
    this.assertCanControl(clientId);
    this.lastControlClientId = clientId;
    if (this.previousStack.length > 0 || this.playbackState === 'loading') {
      this.cancelClientRelay();
      this.audioPipeline.abortPendingLoad();
    }

    return this.enqueueExclusive(async () => {
      const prevTrack = this.previousStack.pop() || null;
      if (!prevTrack) {
        if (this.currentTrack) {
          const keepPaused = this.playbackState !== 'playing';
          const res = await this.audioPipeline.seekTo(0, { keepPaused });
          if (res?.aborted) return;
          this.positionMs = 0;
          this.startedAtServerMs = keepPaused ? 0 : Date.now();
          this.playbackGeneration = res?.generation || this.playbackGeneration + 1;
          this.bumpVersion({ actionId, clientId });
          this.broadcastState();
        }
        return;
      }

      if (this.currentTrack) this.queue.unshift(this.currentTrack);
      this.queue.unshift(prevTrack);
      await this._advanceToNextLocked({
        pushCurrentToPrevious: false,
        useOrderedFirst: true,
        clientId,
        actionId,
      });
    });
  }

  async _advanceToNextLocked({
    pushCurrentToPrevious = true,
    useOrderedFirst = false,
    clientId = null,
    actionId = null,
    autoSkipAttempt = 0,
  } = {}) {
    if (pushCurrentToPrevious && this.currentTrack) {
      this.previousStack.push(this.currentTrack);
      if (this.previousStack.length > 30) this.previousStack.shift();
    }

    let nextTrack = null;
    if (this.queue.length > 0) {
      if (this.shuffle && !useOrderedFirst) {
        const idx = crypto.randomInt(0, this.queue.length);
        nextTrack = this.queue.splice(idx, 1)[0] || null;
      } else {
        nextTrack = this.queue.shift() || null;
      }
    }

    if (!nextTrack) {
      this.currentTrack = null;
      this.playbackState = 'idle';
      this.playbackError = null;
      this.positionMs = 0;
      this.startedAtServerMs = 0;
      this.durationMs = 0;
      this.playbackGeneration++;
      this.bumpVersion({ actionId, clientId });
      this.broadcastState();
      await this.audioPipeline.stopTrack();
      return;
    }

    this.currentTrack = nextTrack;
    this.playbackState = 'loading';
    this.playbackError = null;
    this.positionMs = 0;
    this.startedAtServerMs = 0;
    this.durationMs = (nextTrack.durationSec || 0) * 1000;
    this.playbackGeneration++;
    this.recordHistory(nextTrack);
    this.bumpVersion({ actionId, clientId });
    this.broadcastState();

    const t0 = Date.now();
    try {
      const result = await this.audioPipeline.loadAndPlay(
        nextTrack.videoId,
        nextTrack.durationSec || 0,
        { seekSec: 0, autoplay: true },
      );
      if (!result?.aborted && this.currentTrack?.queueItemId === nextTrack.queueItemId) {
        this.playbackState = 'playing';
        this.playbackError = null;
        this.positionMs = 0;
        this.startedAtServerMs = Date.now();
        if (result.duration > 0) {
          this.durationMs = Math.round(result.duration * 1000);
          this.currentTrack.durationSec = Math.round(result.duration);
        }
        this.playbackGeneration = result.generation || this.playbackGeneration;
        this.bumpVersion({ actionId, clientId });
        this.broadcastState();
        console.log(
          `[Room:${this.pin}] LOADED ${nextTrack.videoId} gen=${this.playbackGeneration} in ${Date.now() - t0}ms`,
        );
      }
    } catch (err) {
      this.cancelClientRelay();
      console.error(`[Room:${this.pin}] Failed to load ${nextTrack.videoId}:`, err?.message || err);
      if (this.currentTrack?.queueItemId !== nextTrack.queueItemId) return;

      if (this.queue.length > 0 && autoSkipAttempt < 2) {
        this.broadcastToast(
          'warning',
          `Skipped "${nextTrack.title}" (stream unavailable)`,
        );
        await this._advanceToNextLocked({
          pushCurrentToPrevious: false,
          clientId,
          actionId,
          autoSkipAttempt: autoSkipAttempt + 1,
        });
        return;
      }

      this.playbackError = err?.message || 'Unable to resolve audio stream';
      this.playbackState = 'paused';
      this.bumpVersion({ actionId, clientId });
      this.broadcastState();
    }
  }

  async destroy() {
    if (this.seekDebounceTimer) clearTimeout(this.seekDebounceTimer);
    for (const m of this.members.values()) {
      if (m.graceTimer) clearTimeout(m.graceTimer);
    }
    this.cancelClientRelay();
    await this.audioPipeline.stop();
  }
}

export class RoomManager {
  constructor({ io }) {
    this.io = io;
    this.rooms = new Map(); // pin -> RoomInstance
    this.relayIndex = new Map(); // relayId -> RoomInstance
    this.rateLimiter = new SlidingRateLimiter();
    this.roomService =
      config.livekitApiKey && config.livekitApiSecret
        ? new RoomServiceClient(config.livekitHttpUrl, config.livekitApiKey, config.livekitApiSecret)
        : null;

    this.reaperTimer = setInterval(() => {
      void this.sweepExpiredRooms();
      this.rateLimiter.cleanup();
    }, 30_000);
    this.reaperTimer.unref?.();

    if (config.defaultRoomPin) {
      void this._spawnRoom({ pin: config.defaultRoomPin, name: 'Default Lounge', hostId: null });
    }
  }

  allocateUniquePin() {
    for (let i = 0; i < 64; i++) {
      const candidate = String(crypto.randomInt(100000, 1000000));
      if (!isTrivialPin(candidate) && !this.rooms.has(candidate)) {
        return candidate;
      }
    }
    throw new Error('Unable to allocate unique room PIN');
  }

  async _spawnRoom({ pin, name, hostId }) {
    const room = new RoomInstance({
      pin,
      name,
      hostId,
      io: this.io,
      onRegisterRelay: (relayId, instance) => this.relayIndex.set(relayId, instance),
      onUnregisterRelay: (relayId) => this.relayIndex.delete(relayId),
    });
    this.rooms.set(pin, room);
    await room.startPipeline();
    return room;
  }

  async createRoom({ roomName, displayName, clientId, ip }) {
    if (!this.rateLimiter.allow(`create:${ip}`, 10, 5 * 60 * 1000)) {
      const err = new Error('Too many rooms created recently. Wait a moment.');
      err.code = 'INVALID';
      throw err;
    }
    if (this.rooms.size >= config.maxRooms) {
      const err = new Error('Server room limit reached. Try again soon.');
      err.code = 'FULL';
      throw err;
    }
    const pin = this.allocateUniquePin();
    const room = await this._spawnRoom({ pin, name: roomName, hostId: clientId });
    console.log(`[RoomManager] Created room ${pin} ("${room.name}") for host ${displayName || clientId}`);
    return room;
  }

  checkJoinRateLimit(ip) {
    return this.rateLimiter.allow(`join:${ip}`, 20, 60 * 1000);
  }

  getRoom(rawPin) {
    const clean = String(rawPin || '').trim();
    if (!/^\d{6}$/.test(clean)) return null;
    return this.rooms.get(clean) || null;
  }

  getRoomByRelayId(relayId) {
    return this.relayIndex.get(relayId) || null;
  }

  async sweepExpiredRooms() {
    const now = Date.now();
    for (const [pin, room] of this.rooms.entries()) {
      if (config.defaultRoomPin && pin === config.defaultRoomPin) continue;
      if (room.emptySince && now - room.emptySince >= config.roomEmptyTtlMs) {
        console.log(`[RoomManager] Destroying empty room ${pin} after 10m idle`);
        this.rooms.delete(pin);
        await room.destroy();
        if (this.roomService) {
          await this.roomService.deleteRoom(room.livekitRoomName).catch(() => {});
        }
      }
    }
  }

  getHealthSummary() {
    let totalListeners = 0;
    let playingRooms = 0;
    const activeRooms = [];
    for (const room of this.rooms.values()) {
      const snap = room.getSnapshot();
      totalListeners += snap.listenerCount;
      if (snap.playback.state === 'playing') playingRooms++;
      activeRooms.push({
        pin: room.pin,
        name: room.name,
        listeners: snap.listenerCount,
        state: snap.playback.state,
        track: room.currentTrack?.videoId || null,
        relay: room.relayStatus?.mode || 'idle',
      });
    }
    return {
      roomCount: this.rooms.size,
      playingRooms,
      totalListeners,
      rooms: activeRooms,
    };
  }

  async shutdown() {
    if (this.reaperTimer) clearInterval(this.reaperTimer);
    await Promise.all(Array.from(this.rooms.values()).map((r) => r.destroy()));
    this.rooms.clear();
    this.relayIndex.clear();
  }
}
