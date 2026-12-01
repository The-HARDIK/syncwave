'use client';

import { X, ListMusic, Disc3, Trash2, Users, History, Play, Plus } from 'lucide-react';
import type { RoomListener, Track } from '@/lib/types';

export type DrawerTab = 'queue' | 'history';

interface QueueDrawerProps {
  open: boolean;
  activeTab: DrawerTab;
  onChangeTab: (tab: DrawerTab) => void;
  onClose: () => void;
  currentTrack: Track | null;
  queue: Track[];
  historyTracks: Track[];
  listeners?: RoomListener[];
  listenerCount: number;
  onRemoveFromQueue: (queueItemId: string) => void;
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
  listeners,
  listenerCount,
  onRemoveFromQueue,
  onAddToQueue,
  onPlayNow,
  onClearHistory,
}: QueueDrawerProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-stretch sm:justify-end">
      <div
        className="fixed inset-0 bg-black/65 backdrop-blur-sm animate-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside className="relative z-10 flex max-h-[85dvh] w-full flex-col rounded-t-3xl border-t border-white/10 bg-zinc-950 p-5 shadow-2xl sm:h-full sm:max-h-none sm:max-w-md sm:rounded-none sm:border-l sm:border-t-0 animate-slide-in-right">
        {/* Mobile drag handle indicator */}
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-zinc-800 sm:hidden" />

        <div className="mb-4 flex items-center justify-between border-b border-white/10 pb-3.5">
          <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-zinc-900/90 p-1">
            <button
              type="button"
              onClick={() => onChangeTab('queue')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'queue'
                  ? 'bg-emerald-500 text-zinc-950'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              <ListMusic className="h-3.5 w-3.5" />
              <span>Queue</span>
              <span
                className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                  activeTab === 'queue'
                    ? 'bg-zinc-950/20 text-zinc-950'
                    : 'bg-white/10 text-zinc-300'
                }`}
              >
                {queue.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onChangeTab('history')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'history'
                  ? 'bg-emerald-500 text-zinc-950'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              <History className="h-3.5 w-3.5" />
              <span>History</span>
              <span
                className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                  activeTab === 'history'
                    ? 'bg-zinc-950/20 text-zinc-950'
                    : 'bg-white/10 text-zinc-300'
                }`}
              >
                {historyTracks.length}
              </span>
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close queue drawer"
            className="rounded-xl p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto pr-1">
          {activeTab === 'queue' ? (
            <>
              {/* Now Playing */}
              <div>
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  Now Playing
                </p>
                {currentTrack ? (
                  <div className="flex items-center gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                    <img
                      src={currentTrack.artwork}
                      alt={currentTrack.title}
                      className="h-12 w-12 shrink-0 rounded-xl object-cover shadow"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-white">
                        {currentTrack.title}
                      </p>
                      <p className="truncate text-xs text-emerald-300/85">
                        {currentTrack.artist}
                        {currentTrack.addedBy ? ` • ${currentTrack.addedBy}` : ''}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2.5 rounded-2xl border border-white/10 bg-zinc-900/40 p-3 text-xs text-zinc-500">
                    <Disc3 className="h-4 w-4" />
                    No active track
                  </div>
                )}
              </div>

              {/* Up Next */}
              <div>
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  Up Next ({queue.length})
                </p>
                {queue.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-zinc-800 px-4 py-8 text-center text-xs text-zinc-500">
                    Queue is empty. Tap + on any track to queue it up.
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {queue.map((item, idx) => (
                      <li
                        key={item.queueItemId || `${item.videoId}-${idx}`}
                        className="group flex items-center gap-3 rounded-2xl border border-white/8 bg-zinc-900/55 p-2.5 transition hover:border-white/15"
                      >
                        <span className="w-5 text-center font-mono text-xs text-zinc-500">
                          {idx + 1}
                        </span>
                        <img
                          src={item.artwork}
                          alt={item.title}
                          className="h-11 w-11 shrink-0 rounded-xl object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold text-zinc-100">{item.title}</p>
                          <p className="truncate text-[11px] text-zinc-400">
                            {item.artist}
                            {item.addedBy ? ` • ${item.addedBy}` : ''}
                          </p>
                        </div>
                        {item.queueItemId && (
                          <button
                            type="button"
                            onClick={() => onRemoveFromQueue(item.queueItemId!)}
                            aria-label={`Remove ${item.title} from queue`}
                            title="Remove from queue"
                            className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-rose-500/15 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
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
                <p className="text-[11px] font-medium text-zinc-400">
                  Saved in local memory • Instant replay (0 API calls)
                </p>
                {historyTracks.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearHistory}
                    className="text-[11px] font-semibold text-zinc-500 transition hover:text-rose-300"
                  >
                    Clear
                  </button>
                )}
              </div>

              {historyTracks.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-zinc-800 px-4 py-10 text-center text-xs text-zinc-500">
                  No recently played songs yet. Any track you play is saved here for instant
                  replay without extra API calls.
                </div>
              ) : (
                <ul className="space-y-2">
                  {historyTracks.map((item) => {
                    const isPlayingNow = currentTrack?.videoId === item.videoId;
                    return (
                      <li
                        key={item.videoId}
                        className={`group flex items-center gap-3 rounded-2xl border p-2.5 transition ${
                          isPlayingNow
                            ? 'border-emerald-500/35 bg-emerald-500/10'
                            : 'border-white/8 bg-zinc-900/55 hover:border-white/20'
                        }`}
                      >
                        <img
                          src={item.artwork}
                          alt={item.title}
                          className="h-11 w-11 shrink-0 rounded-xl object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold text-zinc-100">{item.title}</p>
                          <p className="truncate text-[11px] text-zinc-400">
                            {item.artist}
                            {item.durationSec > 0 ? ` • ${formatDuration(item.durationSec)}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onPlayNow(item)}
                            title="Play now"
                            aria-label={`Play ${item.title} now`}
                            className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-zinc-950 text-zinc-200 transition hover:border-emerald-400/50 hover:bg-emerald-500 hover:text-zinc-950"
                          >
                            <Play className="h-3.5 w-3.5 fill-current" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onAddToQueue(item)}
                            title="Add to queue"
                            aria-label={`Queue ${item.title}`}
                            className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-zinc-950 text-zinc-200 transition hover:border-white/25 hover:bg-zinc-800"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {/* Active Listeners */}
          <div>
            <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              <Users className="h-3.5 w-3.5 text-emerald-400" />
              Connected Listeners ({listenerCount})
            </p>
            {listeners && listeners.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {listeners.map((listener) => (
                  <span
                    key={listener.id}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-zinc-900/75 px-3 py-1 text-xs font-medium text-zinc-200"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    {listener.name}
                    {typeof listener.syncStats?.bufferDelayMs === 'number' && (
                      <span className="font-mono text-[10px] text-emerald-300/80">
                        {listener.syncStats.bufferDelayMs}ms
                      </span>
                    )}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs text-zinc-500">{listenerCount} device(s) connected</p>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
