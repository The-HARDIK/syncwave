import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

function resolveDefaultRoomPin() {
  const configured = (process.env.ROOM_PIN || '').trim();
  return /^\d{6}$/.test(configured) ? configured : null;
}

function resolveClientOrigin() {
  const raw = (process.env.CLIENT_ORIGIN || 'http://localhost:3000').trim();
  if (raw === '*') {
    return '*';
  }
  const origins = raw
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean);
  return Array.from(new Set(origins));
}

function resolvePipedInstances() {
  const raw = (process.env.PIPED_INSTANCES || '').trim();
  if (!raw) return [];
  return raw
    .split(',')
    .map((url) => url.trim().replace(/\/$/, ''))
    .filter(Boolean);
}

function toHttpUrl(wsUrl) {
  return String(wsUrl || '')
    .trim()
    .replace(/^wss:\/\//i, 'https://')
    .replace(/^ws:\/\//i, 'http://');
}

const livekitUrl = process.env.LIVEKIT_URL || 'ws://localhost:7880';

export const config = {
  port: Number(process.env.PORT || 4000),
  clientOrigin: resolveClientOrigin(),
  defaultRoomPin: resolveDefaultRoomPin(),
  livekitUrl,
  livekitHttpUrl: toHttpUrl(livekitUrl),
  livekitPublicUrl: process.env.LIVEKIT_PUBLIC_URL || livekitUrl,
  livekitApiKey: process.env.LIVEKIT_API_KEY || 'devkey',
  livekitApiSecret: process.env.LIVEKIT_API_SECRET || 'secret',
  livekitRoomPrefix: (process.env.LIVEKIT_ROOM_NAME || 'syncwave').trim(),
  youtubeApiKey: (process.env.YOUTUBE_API_KEY || '').trim(),
  youtubeRegionCode: (process.env.YOUTUBE_REGION_CODE || 'US').trim(),
  pipedInstances: resolvePipedInstances(),
  ffmpegPath: (process.env.FFMPEG_PATH || 'ffmpeg').trim(),
  maxRooms: Math.max(1, Number(process.env.MAX_ROOMS || 20)),
  maxRoomMembers: Math.max(2, Number(process.env.MAX_ROOM_MEMBERS || 25)),
  roomEmptyTtlMs: Math.max(30_000, Number(process.env.ROOM_EMPTY_TTL_MS || 10 * 60 * 1000)),
  reconnectGraceMs: Math.max(5_000, Number(process.env.RECONNECT_GRACE_MS || 30 * 1000)),
};
