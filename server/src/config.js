import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import crypto from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

function resolveRoomPin() {
  const configured = (process.env.ROOM_PIN || '').trim();
  if (/^\d{6}$/.test(configured)) {
    return configured;
  }
  return String(crypto.randomInt(100000, 1000000));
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

export const config = {
  port: Number(process.env.PORT || 4000),
  clientOrigin: resolveClientOrigin(),
  roomPin: resolveRoomPin(),
  livekitUrl: process.env.LIVEKIT_URL || 'ws://localhost:7880',
  livekitPublicUrl: process.env.LIVEKIT_PUBLIC_URL || process.env.LIVEKIT_URL || 'ws://localhost:7880',
  livekitApiKey: process.env.LIVEKIT_API_KEY || 'devkey',
  livekitApiSecret: process.env.LIVEKIT_API_SECRET || 'secret',
  livekitRoomName: process.env.LIVEKIT_ROOM_NAME || 'syncwave-main',
  youtubeApiKey: (process.env.YOUTUBE_API_KEY || '').trim(),
  youtubeRegionCode: (process.env.YOUTUBE_REGION_CODE || 'US').trim(),
  pipedInstances: resolvePipedInstances(),
  ffmpegPath: (process.env.FFMPEG_PATH || 'ffmpeg').trim(),
};
