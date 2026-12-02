'use client';

import { useState } from 'react';
import {
  X,
  ListMusic,
  Disc3,
  Trash2,
  Users,
  History,
  Play,
  Plus,
  GripVertical,
  ArrowUp,
  ArrowDown,
  Smartphone,
  Laptop,
  Crown,
} from 'lucide-react';
import type { RoomMember, Track } from '@/lib/types';

export type DrawerTab = 'queue' | 'history';

interface QueueDrawerProps {
  open: boolean;
  activeTab: DrawerTab;
  onChangeTab: (tab: DrawerTab) => void;
  onClose: () => void;
  currentTrack: Track | null;
  queue: Track[];
  historyTracks: Track[];
  members: RoomMember[];
  listenerCount: number;
  controlsLockedForMe: boolean;
  onRemoveFromQueue: (queueItemId: string) => void;
  onReorderQueue: (fromIndex: number, toIndex: number) => void;
  onAddToQueue: (track: Track) => void;
  onPlayNow: (track: Track) => void;
  onClearHistory: () => void;
}

function formatDuration(sec: number): string {
  if (!sec || sec <= 0) return 'LIVE';
  const mins = Math.floor(sec / 60);
  const secs = sec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function QueueDrawer({
  open,
  activeTab,
  onChangeTab,
  onClose,
  currentTrack,
  queue,
  historyTracks,
  members,
  listenerCount,
  controlsLockedForMe,
  onRemoveFromQueue,
  onReorderQueue,
  onAddToQueue,
  onPlayNow,
  onClearHistory,
}: QueueDrawerProps) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  if (!open) return null;

  const handleDrop = (targetIdx: number) => {
    if (dragIndex !== null && dragIndex !== targetIdx && !controlsLockedForMe) {
      onReorderQueue(dragIndex, targetIdx);
    }
    setDragIndex(null);
    setOverIndex(null);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Queue and Listeners"
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-stretch sm:justify-end"
    >
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside className="surface-glass animate-drawer-mobile sm:animate-drawer-desktop relative z-10 flex max-h-[85dvh] w-full flex-col rounded-t-[20px] p-5 sm:h-full sm:max-h-none sm:max-w-md sm:rounded-none sm:border-y-0 sm:border-r-0">
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/15 sm:hidden" />

        {/* Drawer Tab Switcher */}
        <div className="mb-4 flex items-center justify-between border-b border-white/[0.08] pb-3">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => onChangeTab('queue')}
              className={`relative flex items-center gap-1.5 pb-1 text-xs font-medium transition-colors ${
                activeTab === 'queue' ? 'text-[#F4F4F5]' : 'text-[#71717A] hover:text-[#A1A1AA]'
              }`}
            >
              <ListMusic className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>Queue</span>
              <span className="font-mono text-[11px] tabular-nums text-[#A1A1AA]">
                {queue.length}
              </span>
              {activeTab === 'queue' && (
                <span className="absolute inset-x-0 -bottom-[13px] h-[2px] bg-[#2EB88A]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => onChangeTab('history')}
              className={`relative flex items-center gap-1.5 pb-1 text-xs font-medium transition-colors ${
                activeTab === 'history'
                  ? 'text-[#F4F4F5]'
                  : 'text-[#71717A] hover:text-[#A1A1AA]'
              }`}
            >
              <History className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>History</span>
              <span className="font-mono text-[11px] tabular-nums text-[#A1A1AA]">
                {historyTracks.length}
              </span>
              {activeTab === 'history' && (
                <span className="absolute inset-x-0 -bottom-[13px] h-[2px] bg-[#2EB88A]" />
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="rounded-[8px] p-1.5 text-[#A1A1AA] transition-colors hover:bg-white/[0.08] hover:text-[#F4F4F5]"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto pr-1">
          {activeTab === 'queue' ? (
            <>
              <div>
                <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-[#71717A]">
                  Now Playing
                </p>
                {currentTrack ? (
                  <div className="flex items-center gap-3 rounded-[12px] border border-[#2EB88A]/30 bg-[#2EB88A]/[0.08] p-2.5">
                    <img
                      src={currentTrack.artwork}
                      alt={currentTrack.title}
                      className="h-11 w-11 shrink-0 rounded-[8px] object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-[#F4F4F5]">
                        {currentTrack.title}
                      </p>
                      <p className="truncate text-xs text-[#A1A1AA]">
                        {currentTrack.artist}
                        {currentTrack.addedBy ? ` · ${currentTrack.addedBy}` : ''}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="surface-subtle flex items-center gap-2.5 rounded-[12px] p-3 text-xs text-[#71717A]">
                    <Disc3 className="h-4 w-4" strokeWidth={1.5} />
                    No active track
                  </div>
                )}
              </div>

              <div>
                <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-[#71717A]">
                  Up Next ({queue.length})
                </p>
                {queue.length === 0 ? (
                  <div className="rounded-[12px] border border-dashed border-white/[0.08] px-4 py-8 text-center text-xs text-[#71717A]">
                    Queue is empty. Add tracks using + from the catalog.
                  </div>
                ) : (
                  <ul className="space-y-1.5">
                    {queue.map((item, idx) => (
                      <li
                        key={item.queueItemId || `${item.videoId}-${idx}`}
                        draggable={!controlsLockedForMe}
                        onDragStart={() => setDragIndex(idx)}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (overIndex !== idx) setOverIndex(idx);
                        }}
                        onDragLeave={() => {
                          if (overIndex === idx) setOverIndex(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          handleDrop(idx);
                        }}
                        onDragEnd={() => {
                          setDragIndex(null);
                          setOverIndex(null);
                        }}
                        className={`flex items-center gap-2 rounded-[12px] border p-2 transition-colors ${
                          overIndex === idx && dragIndex !== idx
                            ? 'border-[#2EB88A]/60 bg-[#2EB88A]/10'
                            : 'border-white/[0.08] bg-white/[0.03]'
                        }`}
                      >
                        {!controlsLockedForMe && (
                          <span
                            className="cursor-grab text-[#71717A] active:cursor-grabbing"
                            title="Drag to reorder"
                          >
                            <GripVertical className="h-4 w-4" strokeWidth={1.5} />
                          </span>
                        )}
                        <img
                          src={item.artwork}
                          alt={item.title}
                          className="h-10 w-10 shrink-0 rounded-[8px] object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-[#F4F4F5]">
                            {item.title}
                          </p>
                          <p className="truncate text-[11px] text-[#A1A1AA]">
                            {item.artist}
                            {item.addedBy ? ` · ${item.addedBy}` : ''}
                          </p>
                        </div>

                        {!controlsLockedForMe && (
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => onReorderQueue(idx, idx - 1)}
                              disabled={idx === 0}
                              aria-label={`Move ${item.title} up`}
                              className="rounded-[8px] p-1 text-[#71717A] hover:bg-white/[0.08] hover:text-[#F4F4F5] disabled:opacity-25"
                            >
                              <ArrowUp className="h-3.5 w-3.5" strokeWidth={1.5} />
                            </button>
                            <button
                              type="button"
                              onClick={() => onReorderQueue(idx, idx + 1)}
                              disabled={idx === queue.length - 1}
                              aria-label={`Move ${item.title} down`}
                              className="rounded-[8px] p-1 text-[#71717A] hover:bg-white/[0.08] hover:text-[#F4F4F5] disabled:opacity-25"
                            >
                              <ArrowDown className="h-3.5 w-3.5" strokeWidth={1.5} />
                            </button>
                            {item.queueItemId && (
                              <button
                                type="button"
                                onClick={() => onRemoveFromQueue(item.queueItemId!)}
                                aria-label={`Remove ${item.title} from queue`}
                                className="rounded-[8px] p-1 text-[#71717A] hover:bg-rose-500/15 hover:text-rose-300"
                              >
                                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                              </button>
                            )}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          ) : (
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <p className="text-[11px] text-[#71717A]">Saved locally for quick replay</p>
                {historyTracks.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearHistory}
                    className="text-[11px] font-medium text-[#A1A1AA] hover:text-rose-300"
                  >
                    Clear
                  </button>
                )}
              </div>

              {historyTracks.length === 0 ? (
                <div className="rounded-[12px] border border-dashed border-white/[0.08] px-4 py-10 text-center text-xs text-[#71717A]">
                  No playback history yet.
                </div>
              ) : (
                <ul className="space-y-1.5">
                  {historyTracks.map((item) => {
                    const isPlayingNow = currentTrack?.videoId === item.videoId;
                    return (
                      <li
                        key={item.videoId}
                        className={`flex items-center gap-3 rounded-[12px] border p-2 ${
                          isPlayingNow
                            ? 'border-[#2EB88A]/35 bg-[#2EB88A]/[0.08]'
                            : 'border-white/[0.08] bg-white/[0.03]'
                        }`}
                      >
                        <img
                          src={item.artwork}
                          alt={item.title}
                          className="h-10 w-10 shrink-0 rounded-[8px] object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-[#F4F4F5]">
                            {item.title}
                          </p>
                          <p className="truncate text-[11px] text-[#A1A1AA]">
                            {item.artist}
                            {item.durationSec > 0 ? ` · ${formatDuration(item.durationSec)}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={controlsLockedForMe}
                            onClick={() => onPlayNow(item)}
                            aria-label={`Play ${item.title} now`}
                            className="flex h-8 w-8 items-center justify-center rounded-[8px] border border-white/[0.08] bg-white/[0.04] text-[#F4F4F5] hover:bg-white/[0.1] disabled:opacity-35"
                          >
                            <Play className="h-3.5 w-3.5" strokeWidth={1.5} />
                          </button>
                          <button
                            type="button"
                            disabled={controlsLockedForMe}
                            onClick={() => onAddToQueue(item)}
                            aria-label={`Queue ${item.title}`}
                            className="flex h-8 w-8 items-center justify-center rounded-[8px] border border-white/[0.08] bg-white/[0.04] text-[#A1A1AA] hover:text-[#F4F4F5] disabled:opacity-35"
                          >
                            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {/* Room Members */}
          <div>
            <p className="mb-2 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.06em] text-[#71717A]">
              <Users className="h-3.5 w-3.5 text-[#2EB88A]" strokeWidth={1.5} />
              Listeners ({listenerCount})
            </p>
            <div className="space-y-1.5">
              {members.map((m) => (
                <div
                  key={m.id}
                  className="surface-subtle flex items-center justify-between gap-2 rounded-[10px] px-3 py-2 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        m.online ? 'bg-[#2EB88A]' : 'bg-[#71717A]'
                      }`}
                    />
                    {m.isMobile ? (
                      <Smartphone className="h-3.5 w-3.5 shrink-0 text-[#71717A]" strokeWidth={1.5} />
                    ) : (
                      <Laptop className="h-3.5 w-3.5 shrink-0 text-[#71717A]" strokeWidth={1.5} />
                    )}
                    <span className="truncate font-medium text-[#F4F4F5]">{m.name}</span>
                    {m.isHost && (
                      <span className="inline-flex items-center gap-0.5 rounded-[6px] border border-white/[0.08] bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-[#A1A1AA]">
                        <Crown className="h-2.5 w-2.5 text-[#2EB88A]" strokeWidth={1.5} />
                        Host
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-[#71717A]">
                    {m.online
                      ? typeof m.syncStats?.bufferDelayMs === 'number'
                        ? `${m.syncStats.bufferDelayMs} ms`
                        : 'online'
                      : 'reconnecting'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
