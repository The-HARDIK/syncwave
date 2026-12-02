'use client';

import { useEffect, useState } from 'react';
import { AudioWaveform, ArrowRight, Loader2, Plus, LogIn } from 'lucide-react';
import { getSavedDisplayName } from '@/lib/api';
import { PinCodeInput } from './PinCodeInput';

export type LandingTab = 'create' | 'join';

interface JoinScreenProps {
  initialMode?: LandingTab;
  initialPin?: string;
  onBeforeAudioGesture: () => void;
  onCreateRoom: (opts: { roomName?: string; displayName?: string }) => Promise<void>;
  onJoinRoom: (pin: string, displayName?: string) => Promise<void>;
  busy: boolean;
  socketConnected: boolean;
  error: string | null;
  onClearError?: () => void;
}

export function JoinScreen({
  initialMode = 'create',
  initialPin = '',
  onBeforeAudioGesture,
  onCreateRoom,
  onJoinRoom,
  busy,
  socketConnected,
  error,
  onClearError,
}: JoinScreenProps) {
  const [mode, setMode] = useState<LandingTab>(initialMode);
  const [roomName, setRoomName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [pin, setPin] = useState(initialPin.replace(/\D/g, '').slice(0, 6));

  useEffect(() => {
    const saved = getSavedDisplayName();
    if (saved) setDisplayName(saved);
  }, []);

  useEffect(() => {
    if (initialPin && /^\d{6}$/.test(initialPin)) {
      setMode('join');
      setPin(initialPin);
    }
  }, [initialPin]);

  const handleTabChange = (next: LandingTab) => {
    setMode(next);
    onClearError?.();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    onBeforeAudioGesture();
    if (mode === 'create') {
      void onCreateRoom({
        roomName: roomName.trim() || undefined,
        displayName: displayName.trim() || undefined,
      });
    } else if (pin.length === 6) {
      void onJoinRoom(pin, displayName.trim() || undefined);
    }
  };

  const handlePinComplete = (fullPin: string) => {
    if (busy || mode !== 'join') return;
    onBeforeAudioGesture();
    void onJoinRoom(fullPin, displayName.trim() || undefined);
  };

  return (
    <div className="landing-grid-bg flex min-h-dvh items-center justify-center px-4 py-8">
      <div className="w-full max-w-[408px]">
        <div className="surface-glass rounded-[20px] p-6 sm:p-8">
          {/* Header */}
          <div className="mb-6 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-[12px] border border-white/[0.08] bg-white/[0.05] text-[#2EB88A]">
                <AudioWaveform className="h-5 w-5" strokeWidth={1.5} />
              </div>
              <div>
                <h1 className="text-lg font-semibold tracking-[-0.02em] text-[#F4F4F5]">
                  SyncWave
                </h1>
                <p className="text-xs text-[#A1A1AA]">Synchronized listening rooms</p>
              </div>
            </div>

            <span
              className="inline-flex items-center gap-1.5 rounded-[8px] border border-white/[0.08] bg-white/[0.035] px-2 py-1 text-[11px] font-medium text-[#A1A1AA]"
              title={socketConnected ? 'Connected to server' : 'Connecting to server'}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  socketConnected ? 'bg-[#2EB88A]' : 'bg-amber-400'
                }`}
              />
              {socketConnected ? 'Ready' : 'Connecting'}
            </span>
          </div>

          {/* Segmented Two-Tab Control */}
          <div
            role="tablist"
            aria-label="Room action"
            className="mb-6 grid grid-cols-2 rounded-[12px] border border-white/[0.08] bg-[#121216] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'create'}
              onClick={() => handleTabChange('create')}
              className={`flex items-center justify-center gap-1.5 rounded-[8px] px-3 py-2 text-xs font-medium transition-colors duration-150 ease-out ${
                mode === 'create'
                  ? 'bg-white/[0.09] text-[#F4F4F5]'
                  : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
              }`}
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
              Create Room
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'join'}
              onClick={() => handleTabChange('join')}
              className={`flex items-center justify-center gap-1.5 rounded-[8px] px-3 py-2 text-xs font-medium transition-colors duration-150 ease-out ${
                mode === 'join'
                  ? 'bg-white/[0.09] text-[#F4F4F5]'
                  : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
              }`}
            >
              <LogIn className="h-3.5 w-3.5" strokeWidth={1.5} />
              Join Room
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'create' ? (
              <div>
                <label
                  htmlFor="room-name"
                  className="mb-1.5 block text-[11px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA]"
                >
                  Room Name <span className="text-[#71717A]">(optional)</span>
                </label>
                <input
                  id="room-name"
                  type="text"
                  maxLength={40}
                  suppressHydrationWarning
                  value={roomName}
                  onChange={(e) => {
                    setRoomName(e.target.value);
                    onClearError?.();
                  }}
                  placeholder="e.g. Late Night Studio"
                  className="h-11 w-full rounded-[12px] border border-white/[0.08] bg-[#121216] px-3.5 text-sm text-[#F4F4F5] placeholder:text-[#71717A] transition-colors duration-150 ease-out hover:border-white/20"
                />
              </div>
            ) : (
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA]">
                    6-Digit Room PIN
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-[#71717A]">
                    {pin.length}/6
                  </span>
                </div>
                <PinCodeInput
                  value={pin}
                  onChange={(val) => {
                    setPin(val);
                    onClearError?.();
                  }}
                  onComplete={handlePinComplete}
                  disabled={busy}
                  hasError={Boolean(error)}
                />
              </div>
            )}

            <div>
              <label
                htmlFor="display-name"
                className="mb-1.5 block text-[11px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA]"
              >
                Display Name <span className="text-[#71717A]">(optional)</span>
              </label>
              <input
                id="display-name"
                type="text"
                maxLength={24}
                suppressHydrationWarning
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  onClearError?.();
                }}
                placeholder="e.g. Alex"
                className="h-11 w-full rounded-[12px] border border-white/[0.08] bg-[#121216] px-3.5 text-sm text-[#F4F4F5] placeholder:text-[#71717A] transition-colors duration-150 ease-out hover:border-white/20"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-[12px] border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy || (mode === 'join' && pin.length !== 6)}
              className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-[12px] bg-[#2EB88A] px-4 text-sm font-semibold text-[#071410] transition-[opacity,transform] duration-150 ease-out hover:opacity-95 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
                  <span>{mode === 'create' ? 'Creating Room...' : 'Joining Room...'}</span>
                </>
              ) : (
                <>
                  <span>{mode === 'create' ? 'Create Listening Room' : 'Join Room'}</span>
                  <ArrowRight className="h-4 w-4" strokeWidth={1.5} />
                </>
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
