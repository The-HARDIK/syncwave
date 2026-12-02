import type { Socket } from 'socket.io-client';
import type { PlaybackSnapshot } from './types';

export interface ClockSyncResult {
  offsetMs: number;
  rttMs: number;
  sampleCount: number;
}

function sendPing(socket: Socket): Promise<{ rttMs: number; offsetMs: number } | null> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let settled = false;
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, 2000);

    socket.emit('clock:ping', { t0 }, (resp?: { t0?: number; serverMs?: number }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      const t1 = Date.now();
      const serverMs = Number(resp?.serverMs || 0);
      if (!serverMs) {
        resolve(null);
        return;
      }
      const rttMs = Math.max(0, t1 - t0);
      const offsetMs = serverMs + rttMs / 2 - t1;
      resolve({ rttMs, offsetMs });
    });
  });
}

/**
 * NTP-style clock sync: collects ~5 RTT samples and picks the lowest-RTT
 * measurement to minimize queueing asymmetry skew on Wi-Fi / mobile networks.
 */
export async function runClockSync(
  socket: Socket,
  samples = 5,
): Promise<ClockSyncResult | null> {
  if (!socket.connected) return null;

  const readings: Array<{ rttMs: number; offsetMs: number }> = [];
  for (let i = 0; i < samples; i++) {
    if (!socket.connected) break;
    const sample = await sendPing(socket);
    if (sample) readings.push(sample);
    if (i < samples - 1) {
      await new Promise((r) => setTimeout(r, 40));
    }
  }

  if (readings.length === 0) return null;
  readings.sort((a, b) => a.rttMs - b.rttMs);
  const best = readings[0];
  return {
    offsetMs: Math.round(best.offsetMs),
    rttMs: Math.round(best.rttMs),
    sampleCount: readings.length,
  };
}

/**
 * Computes deterministic playback position at current wall time anchored to server state.
 */
export function computeLivePositionMs(
  playback: PlaybackSnapshot | null | undefined,
  serverOffsetMs: number,
): number {
  if (!playback || !playback.trackId) return 0;
  if (playback.state === 'playing' && playback.startedAtServerMs > 0) {
    const serverNowMs = Date.now() + serverOffsetMs;
    const elapsedMs = playback.positionMs + Math.max(0, serverNowMs - playback.startedAtServerMs);
    return playback.durationMs > 0 ? Math.min(elapsedMs, playback.durationMs) : elapsedMs;
  }
  return playback.positionMs || 0;
}
