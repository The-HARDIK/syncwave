'use client';

import { X } from 'lucide-react';
import type { RoomState, SyncStats } from '@/lib/types';

interface DebugOverlayProps {
  open: boolean;
  onClose: () => void;
  roomState: RoomState;
  serverOffsetMs: number;
  clockRttMs: number | null;
  syncStats: SyncStats;
  connectionQuality: string;
  droppedPackets: number;
  audioConnected: boolean;
  audioBlocked: boolean;
  socketConnected: boolean;
}

export function DebugOverlay({
  open,
  onClose,
  roomState,
  serverOffsetMs,
  clockRttMs,
  syncStats,
  connectionQuality,
  droppedPackets,
  audioConnected,
  audioBlocked,
  socketConnected,
}: DebugOverlayProps) {
  if (!open) return null;

  const rows: Array<[string, string]> = [
    ['Room PIN', roomState.pin],
    ['State Version', String(roomState.version)],
    ['Playback Gen', String(roomState.playback.generation)],
    ['Playback State', roomState.playback.state],
    ['Socket', socketConnected ? 'connected' : 'disconnected'],
    ['WebRTC Audio', audioConnected ? (audioBlocked ? 'blocked' : 'streaming') : 'offline'],
    ['LiveKit Quality', connectionQuality],
    ['Clock Offset', `${serverOffsetMs >= 0 ? '+' : ''}${serverOffsetMs} ms`],
    ['Clock RTT', clockRttMs !== null ? `${clockRttMs} ms` : '—'],
    ['Buffer Delay', syncStats.bufferDelayMs !== null ? `${syncStats.bufferDelayMs} ms` : '—'],
    ['Jitter', syncStats.jitterMs !== null ? `${syncStats.jitterMs} ms` : '—'],
    ['Packets Lost', String(droppedPackets)],
    ['Relay Mode', `${roomState.relayStatus.mode} (${roomState.relayStatus.label})`],
  ];

  return (
    <aside
      aria-label="SyncWave Debug Telemetry"
      className="surface-glass fixed bottom-20 right-4 z-50 w-72 rounded-[16px] p-4 text-xs sm:bottom-4"
    >
      <div className="mb-2.5 flex items-center justify-between border-b border-white/[0.08] pb-2">
        <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA]">
          Telemetry Debug
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close telemetry overlay"
          className="rounded-[8px] p-1 text-[#A1A1AA] hover:bg-white/[0.08] hover:text-[#F4F4F5]"
        >
          <X className="h-3.5 w-3.5" strokeWidth={1.5} />
        </button>
      </div>
      <dl className="space-y-1.5 font-mono text-[11px] tabular-nums">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-center justify-between gap-2">
            <dt className="text-[#71717A]">{label}</dt>
            <dd className="truncate text-[#F4F4F5]" title={value}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}
