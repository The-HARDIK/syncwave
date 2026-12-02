import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import express from 'express';
import cors from 'cors';
import { Server as SocketIOServer } from 'socket.io';
import { config } from './config.js';
import { resolveFfmpegBinary } from './audioPipeline.js';
import { RoomManager } from './roomManager.js';
import { getCatalog, getQuotaStats, searchTracks } from './youtubeService.js';

const LAN_ORIGIN_REGEX =
  /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?$/i;

const configuredOrigins =
  config.clientOrigin === '*'
    ? '*'
    : Array.from(
        new Set([...config.clientOrigin, 'http://localhost:3000', 'http://127.0.0.1:3000']),
      );

function corsOriginValidator(origin, callback) {
  if (!origin) return callback(null, true);
  if (configuredOrigins === '*') return callback(null, true);
  const normalized = origin.replace(/\/$/, '');
  if (configuredOrigins.includes(normalized) || LAN_ORIGIN_REGEX.test(normalized)) {
    return callback(null, true);
  }
  console.warn(`[CORS] Blocked origin: ${origin}`);
  return callback(new Error(`CORS origin not allowed: ${origin}`), false);
}

function getClientIp(reqOrSocket) {
  const headers = reqOrSocket.headers || reqOrSocket.handshake?.headers || {};
  const xff = String(headers['x-forwarded-for'] || '').split(',')[0].trim();
  if (xff) return xff;
  return (
    reqOrSocket.ip ||
    reqOrSocket.socket?.remoteAddress ||
    reqOrSocket.handshake?.address ||
    'unknown'
  );
}

function getLanAddresses() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const entries of Object.values(nets)) {
    for (const info of entries || []) {
      if (info.family === 'IPv4' && !info.internal) ips.push(info.address);
    }
  }
  return ips;
}

const app = express();
app.set('trust proxy', 1);
app.use(cors({ origin: corsOriginValidator, credentials: true }));
app.use(express.json());

const httpServer = http.createServer(app);
const io = new SocketIOServer(httpServer, {
  cors: {
    origin: corsOriginValidator,
    methods: ['GET', 'POST'],
    credentials: true,
  },
  pingInterval: 10000,
  pingTimeout: 5000,
});

const roomManager = new RoomManager({ io });

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    ffmpegAvailable: Boolean(resolveFfmpegBinary()),
    defaultRoomPin: config.defaultRoomPin,
    rooms: roomManager.getHealthSummary(),
    youtube: getQuotaStats(),
  });
});

app.post('/api/room/create', async (req, res) => {
  try {
    const ip = getClientIp(req);
    const { roomName, displayName, clientId } = req.body || {};
    const resolvedClientId = String(clientId || '').trim() || `client-${crypto.randomUUID()}`;
    const room = await roomManager.createRoom({
      roomName,
      displayName,
      clientId: resolvedClientId,
      ip,
    });
    return res.json({ pin: room.pin, name: room.name });
  } catch (err) {
    const status = err.code === 'FULL' ? 503 : err.code === 'INVALID' ? 429 : 500;
    return res.status(status).json({ error: err.message, code: err.code || 'INVALID' });
  }
});

app.post('/api/room/join', async (req, res) => {
  try {
    const ip = getClientIp(req);
    if (!roomManager.checkJoinRateLimit(ip)) {
      return res.status(429).json({ code: 'INVALID', error: 'Too many join attempts. Wait a minute.' });
    }
    const { pin, clientName, displayName, clientId } = req.body || {};
    const cleanPin = String(pin || '').trim();
    if (!/^\d{6}$/.test(cleanPin)) {
      return res.status(400).json({ code: 'INVALID', error: 'Enter a valid 6-digit PIN' });
    }
    const room = roomManager.getRoom(cleanPin);
    if (!room) {
      return res.status(404).json({ code: 'NOT_FOUND', error: 'Room not found or expired' });
    }
    const resolvedClientId = String(clientId || '').trim() || `client-${crypto.randomUUID()}`;
    const livekit = await room.createViewerToken(resolvedClientId, displayName || clientName);
    return res.json({
      pin: room.pin,
      token: livekit.token,
      livekitUrl: livekit.url,
      participantId: livekit.participantId,
      roomState: room.getSnapshot(),
    });
  } catch (err) {
    console.error('[POST /api/room/join]', err);
    return res.status(500).json({ error: 'Unable to join room' });
  }
});

app.get('/api/catalog', async (_req, res) => {
  try {
    res.json(await getCatalog());
  } catch (err) {
    console.error('[GET /api/catalog]', err);
    res.status(500).json({ error: 'Failed to load music catalog' });
  }
});

app.get('/api/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.status(400).json({ error: 'Search query `q` is required' });
    res.json(await searchTracks(q));
  } catch (err) {
    console.error('[GET /api/search]', err);
    res.status(500).json({ error: 'Failed to search tracks' });
  }
});

// Progressive client-assisted audio relay upload
app.post(
  '/api/audio-relay/:relayId/chunk',
  express.raw({ type: 'application/octet-stream', limit: '2mb' }),
  async (req, res) => {
    try {
      const relayId = String(req.params.relayId || '').trim();
      const token = String(req.query.token || req.get('x-relay-token') || '').trim();
      const seq = Number(req.query.seq);
      const done = req.query.done === '1' || req.query.done === 'true';
      const durationSec = Number(req.query.duration || 0);
      const instance = String(req.query.instance || '').trim();

      if (!relayId || !Number.isInteger(seq) || seq < 0) {
        return res.status(400).json({ ok: false, error: 'Invalid relay chunk parameters' });
      }

      const room = roomManager.getRoomByRelayId(relayId);
      if (!room) {
        return res.status(410).json({ ok: false, aborted: true, error: 'Relay session closed' });
      }

      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const result = await room.audioPipeline.handleRelayChunk({
        relayId,
        token,
        seq,
        done,
        buffer,
        durationSec,
        instance,
      });

      return res.status(result.status || (result.ok ? 200 : 400)).json(result);
    } catch (err) {
      console.error('[POST /api/audio-relay/chunk]', err);
      return res.status(500).json({ ok: false, error: err?.message || 'Relay upload error' });
    }
  },
);

io.on('connection', (socket) => {
  const clientIp = getClientIp(socket);

  const leaveCurrentRoom = ({ explicit = false } = {}) => {
    const prevPin = socket.data.pin;
    const prevClientId = socket.data.clientId;
    if (!prevPin) return;
    socket.leave(`room:${prevPin}`);
    const prevRoom = roomManager.getRoom(prevPin);
    if (prevRoom && prevClientId) {
      if (explicit) {
        prevRoom.leaveMember(prevClientId);
      } else {
        prevRoom.handleSocketDisconnect(socket.id);
      }
    }
    socket.data.pin = null;
  };

  const resolveActiveRoom = (payload) => {
    const pin = String(payload?.pin || socket.data.pin || '').trim();
    const room = roomManager.getRoom(pin);
    if (!room) {
      const err = new Error('Room not found or expired');
      err.code = 'NOT_FOUND';
      throw err;
    }
    const clientId = String(payload?.clientId || socket.data.clientId || '').trim();
    if (!clientId || !room.members.has(clientId)) {
      const err = new Error('Not a member of this room');
      err.code = 'INVALID';
      throw err;
    }
    return { room, clientId, actionId: payload?.actionId || null };
  };

  socket.on('clock:ping', (payload, ack) => {
    const resPayload = { t0: Number(payload?.t0 || 0), serverMs: Date.now() };
    socket.emit('clock:pong', resPayload);
    if (typeof ack === 'function') ack(resPayload);
  });

  socket.on('room:create', async (payload, ack) => {
    try {
      const clientId = String(payload?.clientId || '').trim() || `client-${crypto.randomUUID()}`;
      const room = await roomManager.createRoom({
        roomName: payload?.roomName,
        displayName: payload?.displayName,
        clientId,
        ip: clientIp,
      });
      const resPayload = { pin: room.pin, name: room.name };
      socket.emit('room:created', resPayload);
      if (typeof ack === 'function') ack({ ok: true, ...resPayload });
    } catch (err) {
      const errPayload = {
        code: err.code || 'INVALID',
        message: err.message || 'Unable to create room',
      };
      socket.emit('room:error', errPayload);
      if (typeof ack === 'function') ack({ ok: false, ...errPayload });
    }
  });

  socket.on('room:join', async (payload, ack) => {
    try {
      if (!roomManager.checkJoinRateLimit(clientIp)) {
        const rateErr = { code: 'INVALID', message: 'Too many join attempts. Wait a minute.' };
        socket.emit('room:error', rateErr);
        if (typeof ack === 'function') ack({ ok: false, ...rateErr });
        return;
      }

      const cleanPin = String(payload?.pin || '').trim();
      if (!/^\d{6}$/.test(cleanPin)) {
        const invErr = { code: 'INVALID', message: 'PIN must be 6 digits' };
        socket.emit('room:error', invErr);
        if (typeof ack === 'function') ack({ ok: false, ...invErr });
        return;
      }

      const room = roomManager.getRoom(cleanPin);
      if (!room) {
        const nfErr = { code: 'NOT_FOUND', message: 'Room not found or expired' };
        socket.emit('room:error', nfErr);
        if (typeof ack === 'function') ack({ ok: false, ...nfErr });
        return;
      }

      const clientId = String(payload?.clientId || '').trim() || `client-${crypto.randomUUID()}`;
      if (socket.data.pin && socket.data.pin !== cleanPin) {
        leaveCurrentRoom({ explicit: true });
      }

      const joined = room.joinMember({
        clientId,
        socketId: socket.id,
        displayName: payload?.displayName,
        deviceInfo: payload?.deviceInfo || {},
      });

      if (!joined.ok) {
        const joinErr = { code: joined.code || 'FULL', message: joined.message };
        socket.emit('room:error', joinErr);
        if (typeof ack === 'function') ack({ ok: false, ...joinErr });
        return;
      }

      socket.data.pin = cleanPin;
      socket.data.clientId = clientId;
      socket.join(room.getSocketRoomName());

      const livekit = await room.createViewerToken(clientId, joined.member.name);
      const roomState = room.getSnapshot();
      room.broadcastState();

      const resPayload = { pin: cleanPin, roomState, livekit };
      socket.emit('room:joined', resPayload);
      if (typeof ack === 'function') ack({ ok: true, ...resPayload });
    } catch (err) {
      const failErr = { code: 'INVALID', message: err?.message || 'Unable to join room' };
      socket.emit('room:error', failErr);
      if (typeof ack === 'function') ack({ ok: false, ...failErr });
    }
  });

  socket.on('room:leave', () => {
    leaveCurrentRoom({ explicit: true });
  });

  socket.on('client:visibility', (payload) => {
    try {
      const { room, clientId } = resolveActiveRoom(payload);
      room.updateMemberVisibility(clientId, payload || {});
    } catch {
      // Ignore outside active room
    }
  });

  const handleControl = (eventName, handler) => {
    socket.on(eventName, async (payload, ack) => {
      try {
        const ctx = resolveActiveRoom(payload);
        const result = await handler(ctx, payload || {});
        if (typeof ack === 'function') ack({ ok: true, result });
      } catch (err) {
        const code = err.code || 'INVALID';
        const message = err.message || 'Action failed';
        if (code === 'FORBIDDEN' || code === 'NOT_FOUND') {
          socket.emit('room:error', { code, message });
        }
        if (typeof ack === 'function') ack({ ok: false, code, error: message });
      }
    });
  };

  handleControl('room:toggle-lock', ({ room, clientId, actionId }) =>
    room.toggleControlsLock({ clientId, actionId }),
  );
  handleControl('player:play', ({ room, clientId, actionId }) =>
    room.play({ clientId, actionId }),
  );
  handleControl('player:pause', ({ room, clientId, actionId }) =>
    room.pause({ clientId, actionId }),
  );
  handleControl('player:seek', ({ room, clientId, actionId }, p) =>
    room.scheduleSeek({ positionMs: Number(p.positionMs), clientId, actionId }),
  );
  handleControl('player:next', ({ room, clientId, actionId }) =>
    room.skip({ clientId, actionId }),
  );
  handleControl('player:previous', ({ room, clientId, actionId }) =>
    room.previous({ clientId, actionId }),
  );
  handleControl('player:repeat', ({ room, clientId, actionId }, p) =>
    room.cycleRepeat({ mode: p.mode, clientId, actionId }),
  );
  handleControl('player:shuffle', ({ room, clientId, actionId }) =>
    room.toggleShuffle({ clientId, actionId }),
  );
  handleControl('queue:add', ({ room, clientId, actionId }, p) =>
    room.addToQueue({ track: p.track || p, clientId, actionId }),
  );
  handleControl('queue:play-now', ({ room, clientId, actionId }, p) =>
    room.playNow({ track: p.track || p, clientId, actionId }),
  );
  handleControl('queue:remove', ({ room, clientId, actionId }, p) =>
    room.removeFromQueue({ queueItemId: p.queueItemId, clientId, actionId }),
  );
  handleControl('queue:reorder', ({ room, clientId, actionId }, p) =>
    room.reorderQueue({
      fromIndex: p.fromIndex,
      toIndex: p.toIndex,
      clientId,
      actionId,
    }),
  );
  handleControl('sync:settings', ({ room, clientId, actionId }, p) =>
    room.updateSyncSettings({
      targetBufferMs: p.targetBufferMs,
      clientId,
      actionId,
    }),
  );

  socket.on('sync:report', (payload) => {
    try {
      const { room, clientId } = resolveActiveRoom(payload);
      room.updateMemberSyncReport(clientId, payload || {});
    } catch {
      // Ignore malformed telemetry
    }
  });

  socket.on('audio:relay-failed', (payload) => {
    try {
      const { room, clientId } = resolveActiveRoom(payload);
      room.handleClientRelayFailed(clientId, payload || {});
    } catch {
      // Ignore stale failures
    }
  });

  socket.on('disconnect', () => {
    leaveCurrentRoom({ explicit: false });
  });
});

httpServer.listen(config.port, '0.0.0.0', () => {
  const lanIps = getLanAddresses();
  const corsDisplay =
    configuredOrigins === '*'
      ? '* (any origin)'
      : `${configuredOrigins.join(', ')} (+ private LAN IPs)`;

  console.log('');
  console.log('===============================================');
  console.log('  SyncWave Server Running');
  console.log(`  Bind Address     : 0.0.0.0:${config.port}`);
  console.log(`  Local URL        : http://localhost:${config.port}`);
  if (lanIps.length > 0) {
    console.log(`  LAN URL(s)       : ${lanIps.map((ip) => `http://${ip}:${config.port}`).join(', ')}`);
  }
  console.log(`  Dynamic Rooms    : Enabled (max=${config.maxRooms}, emptyTTL=${Math.round(config.roomEmptyTtlMs / 60000)}m)`);
  if (config.defaultRoomPin) {
    console.log(`  Default Room PIN : ${config.defaultRoomPin}`);
  }
  console.log(`  CORS Origins     : ${corsDisplay}`);
  console.log(`  LiveKit Endpoint : ${config.livekitUrl}`);
  console.log('===============================================');
  console.log('');
});

async function shutdown() {
  console.log('\n[SyncWave] Shutting down...');
  await roomManager.shutdown();
  httpServer.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
