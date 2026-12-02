import http from 'node:http';
import os from 'node:os';
import express from 'express';
import cors from 'cors';
import { Server as SocketIOServer } from 'socket.io';
import { config } from './config.js';
import { RoomManager } from './roomManager.js';
import { AudioPipeline } from './audioPipeline.js';
import { getCatalog, getQuotaStats, searchTracks } from './youtubeService.js';

const LAN_ORIGIN_REGEX =
  /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?$/i;

const configuredOrigins =
  config.clientOrigin === '*'
    ? '*'
    : Array.from(
        new Set([
          ...config.clientOrigin,
          'http://localhost:3000',
          'http://127.0.0.1:3000',
        ]),
      );

function corsOriginValidator(origin, callback) {
  if (!origin) {
    return callback(null, true);
  }
  if (configuredOrigins === '*') {
    return callback(null, true);
  }
  const normalized = origin.replace(/\/$/, '');
  if (configuredOrigins.includes(normalized) || LAN_ORIGIN_REGEX.test(normalized)) {
    return callback(null, true);
  }
  console.warn(`[CORS] Blocked request from origin: ${origin}`);
  return callback(new Error(`CORS origin not allowed: ${origin}`), false);
}

function getLanAddresses() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const entries of Object.values(nets)) {
    for (const info of entries || []) {
      if (info.family === 'IPv4' && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return ips;
}

const app = express();
app.use(
  cors({
    origin: corsOriginValidator,
    credentials: true,
  }),
);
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

let roomManager = null;
const audioPipeline = new AudioPipeline({
  onTrackEnded: (videoId) => roomManager?.handleTrackEnded(videoId),
  onPlaybackProgress: (progress) => roomManager?.handlePlaybackProgress(progress),
  onRelayNeeded: (payload) => roomManager?.requestClientRelay(payload),
  onError: (err) => console.error('[AudioPipeline] Error:', err),
});
roomManager = new RoomManager({ io, audioPipeline });

// Health & diagnostics
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    room: {
      pinConfigured: Boolean(roomManager.pin),
      status: roomManager.status,
      listenerCount: roomManager.listeners.size,
      queueLength: roomManager.queue.length,
    },
    audio: audioPipeline.getStatus(),
    youtube: getQuotaStats(),
  });
});

// Pair into the active room via 6-digit PIN
app.post('/api/room/join', async (req, res) => {
  try {
    const { pin, clientName } = req.body || {};
    if (!roomManager.verifyPin(pin)) {
      return res.status(401).json({ error: 'Invalid 6-digit room PIN' });
    }

    const credentials = await roomManager.createViewerToken(clientName);
    return res.json({
      ...credentials,
      roomState: roomManager.getPublicState(),
    });
  } catch (err) {
    console.error('[POST /api/room/join]', err);
    return res.status(500).json({ error: 'Unable to issue room credentials' });
  }
});

// Quota-safe Home Trending Music Catalog (videos.list, 6h cache)
app.get('/api/catalog', async (_req, res) => {
  try {
    const result = await getCatalog();
    res.json(result);
  } catch (err) {
    console.error('[GET /api/catalog]', err);
    res.status(500).json({ error: 'Failed to load music catalog' });
  }
});

// Explicit submit-only Search (search.list, 24h cache)
app.get('/api/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) {
      return res.status(400).json({ error: 'Search query `q` is required' });
    }
    const result = await searchTracks(q);
    res.json(result);
  } catch (err) {
    console.error('[GET /api/search]', err);
    res.status(500).json({ error: 'Failed to search tracks' });
  }
});

// Progressive client-assisted audio relay endpoint (when server datacenter IPs are blocked)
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

      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const result = await audioPipeline.handleRelayChunk({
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
      return res.status(500).json({ ok: false, error: err?.message || 'Relay chunk upload error' });
    }
  },
);

// Socket.io Real-Time Control Plane
io.use((socket, next) => {
  const pin = socket.handshake.auth?.pin;
  if (!roomManager.verifyPin(pin)) {
    return next(new Error('INVALID_PIN'));
  }
  return next();
});

io.on('connection', (socket) => {
  const clientName = socket.handshake.auth?.clientName || 'Listener';
  roomManager.registerListener(socket.id, clientName);

  // Immediately push authoritative room state to the newly connected listener
  socket.emit('STATE_SYNC', roomManager.getPublicState());

  socket.on('QUEUE_ADD', async (payload, ack) => {
    try {
      roomManager.setPreferredRelaySocket(socket.id);
      const track = payload?.track || payload;
      const added = await roomManager.addToQueue(track, clientName);
      if (typeof ack === 'function') ack({ ok: true, track: added });
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
    }
  });

  socket.on('PLAY_NOW', async (payload, ack) => {
    try {
      roomManager.setPreferredRelaySocket(socket.id);
      const track = payload?.track || payload;
      const played = await roomManager.playNow(track, clientName);
      if (typeof ack === 'function') ack({ ok: true, track: played });
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
    }
  });

  socket.on('QUEUE_REMOVE', (payload, ack) => {
    try {
      const removed = roomManager.removeFromQueue(payload?.queueItemId);
      if (typeof ack === 'function') ack({ ok: removed });
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
    }
  });

  socket.on('PLAY', async (_payload, ack) => {
    try {
      roomManager.setPreferredRelaySocket(socket.id);
      await roomManager.play();
      if (typeof ack === 'function') ack({ ok: true });
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
    }
  });

  socket.on('PAUSE', async (_payload, ack) => {
    try {
      await roomManager.pause();
      if (typeof ack === 'function') ack({ ok: true });
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
    }
  });

  socket.on('SKIP', async (_payload, ack) => {
    try {
      roomManager.setPreferredRelaySocket(socket.id);
      await roomManager.skip();
      if (typeof ack === 'function') ack({ ok: true });
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
    }
  });

  socket.on('PREVIOUS', async (_payload, ack) => {
    try {
      roomManager.setPreferredRelaySocket(socket.id);
      await roomManager.previous();
      if (typeof ack === 'function') ack({ ok: true });
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
    }
  });

  socket.on('AUDIO_RELAY_FAILED', (payload) => {
    try {
      roomManager.handleClientRelayFailed(socket.id, payload || {});
    } catch {
      // Ignore malformed relay reports
    }
  });

  socket.on('SEEK', async (payload, ack) => {
    try {
      await roomManager.seek(Number(payload?.positionSec));
      if (typeof ack === 'function') ack({ ok: true });
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
    }
  });

  socket.on('SYNC_SETTINGS', (payload, ack) => {
    try {
      const next = roomManager.updateSyncSettings(payload || {});
      if (typeof ack === 'function') ack({ ok: true, syncConfig: next });
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
    }
  });

  socket.on('SYNC_REPORT', (payload) => {
    try {
      roomManager.reportListenerSync(socket.id, payload || {});
    } catch {
      // Ignore malformed telemetry
    }
  });

  socket.on('disconnect', () => {
    roomManager.unregisterListener(socket.id);
  });
});

httpServer.listen(config.port, '0.0.0.0', async () => {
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
  console.log(`  Room PIN         : ${roomManager.pin}`);
  console.log(`  CORS Origins     : ${corsDisplay}`);
  console.log(`  LiveKit Internal : ${config.livekitUrl} (${config.livekitRoomName})`);
  console.log(`  LIVEKIT_PUBLIC_URL: ${config.livekitPublicUrl}`);
  console.log('===============================================');
  console.log('');

  await audioPipeline.start();
});

async function shutdown() {
  console.log('\n[SyncWave] Shutting down...');
  await audioPipeline.stop();
  await roomManager.shutdown();
  httpServer.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
