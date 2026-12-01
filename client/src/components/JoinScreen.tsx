'use client';

import { useState, useRef } from 'react';
import { AudioWaveform, Lock, ArrowRight, Loader2, Radio, Sparkles } from 'lucide-react';

interface JoinScreenProps {
  onBeforeJoinSync: () => void;
  onJoin: (pin: string, clientName: string) => Promise<void>;
  joining: boolean;
  error: string | null;
}

export function JoinScreen({ onBeforeJoinSync, onJoin, joining, error }: JoinScreenProps) {
  const [pin, setPin] = useState('');
  const [name, setName] = useState('');
  const pinInputRef = useRef<HTMLInputElement | null>(null);
  const lastAutoSubmittedPinRef = useRef<string | null>(null);

  const sanitizedPin = pin.replace(/\D/g, '').slice(0, 6);

  const triggerJoin = (targetPin: string) => {
    if (targetPin.length !== 6 || joining) return;
    onBeforeJoinSync();
    void onJoin(targetPin, name.trim());
  };

  const handlePinChange = (rawValue: string) => {
    const nextPin = rawValue.replace(/\D/g, '').slice(0, 6);
    setPin(nextPin);
    if (nextPin.length < 6) {
      lastAutoSubmittedPinRef.current = null;
      return;
    }
    if (!joining && lastAutoSubmittedPinRef.current !== nextPin) {
      lastAutoSubmittedPinRef.current = nextPin;
      triggerJoin(nextPin);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    lastAutoSubmittedPinRef.current = sanitizedPin;
    triggerJoin(sanitizedPin);
  };

  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-zinc-950 px-5 py-10">
      {/* Layered ambient gradient orbs */}
      <div className="pointer-events-none absolute -top-44 left-1/2 h-[28rem] w-[28rem] -translate-x-1/2 rounded-full bg-emerald-500/12 blur-[120px]" />
      <div className="pointer-events-none absolute -bottom-44 right-1/4 h-80 w-80 rounded-full bg-teal-500/8 blur-[110px]" />

      <div className="relative w-full max-w-[400px] animate-fade-in">
        {/* Card Container */}
        <div className="rounded-[2rem] border border-white/10 bg-zinc-900/75 p-7 shadow-[0_24px_80px_-12px_rgba(0,0,0,0.75)] backdrop-blur-2xl sm:p-8">
          <div className="mb-7 flex flex-col items-center text-center">
            <div className="relative mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-emerald-400/25 bg-gradient-to-br from-emerald-500/20 to-teal-500/10 text-emerald-400 shadow-lg shadow-emerald-500/10">
              <AudioWaveform className="h-8 w-8" />
              <span className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-emerald-400 text-[8px] font-bold text-zinc-950 shadow">
                <Radio className="h-2.5 w-2.5" />
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white">SyncWave</h1>
            <p className="mt-1.5 text-sm text-zinc-400">
              Enter the 6-digit room PIN to listen in real-time sync.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <div className="mb-2 flex items-center justify-between">
                <label
                  htmlFor="room-pin"
                  className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400"
                >
                  <Lock className="h-3.5 w-3.5 text-emerald-400/80" />
                  Room PIN
                </label>
                <span className="text-[11px] font-medium text-zinc-500">
                  {sanitizedPin.length}/6 digits
                </span>
              </div>

              {/* Interactive visual 6-slot PIN wrapper backed by native single input for seamless mobile paste/autofill */}
              <div
                onClick={() => pinInputRef.current?.focus()}
                className="relative cursor-text"
              >
                <input
                  ref={pinInputRef}
                  id="room-pin"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  suppressHydrationWarning
                  value={sanitizedPin}
                  onChange={(e) => handlePinChange(e.target.value)}
                  aria-label="6-digit room PIN"
                  className="peer absolute inset-0 z-10 h-full w-full cursor-text opacity-0"
                />
                <div className="grid grid-cols-6 gap-2">
                  {Array.from({ length: 6 }).map((_, idx) => {
                    const digit = sanitizedPin[idx] || '';
                    const isActive = idx === Math.min(sanitizedPin.length, 5);
                    return (
                      <div
                        key={idx}
                        className={`flex h-13 items-center justify-center rounded-xl border font-mono text-xl font-bold transition-all duration-150 ${
                          digit
                            ? 'border-emerald-500/50 bg-emerald-500/10 text-white shadow-[0_0_16px_-4px_rgba(16,185,129,0.3)]'
                            : isActive
                              ? 'border-zinc-600 bg-zinc-950/90 text-zinc-600 peer-focus:border-emerald-500/70 peer-focus:ring-2 peer-focus:ring-emerald-500/20'
                              : 'border-zinc-800 bg-zinc-950/80 text-zinc-700'
                        }`}
                      >
                        {digit || '•'}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div>
              <label
                htmlFor="listener-name"
                className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-zinc-400"
              >
                Display Name <span className="font-normal text-zinc-600">(optional)</span>
              </label>
              <input
                id="listener-name"
                type="text"
                maxLength={24}
                suppressHydrationWarning
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Alex's iPhone"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950/90 px-4 py-3 text-sm text-zinc-100 placeholder:text-zinc-600 transition focus:border-emerald-500/60 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>

            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium leading-relaxed text-rose-300">
                {error}
              </div>
            )}

            <button
              type="submit"
              suppressHydrationWarning
              disabled={joining || sanitizedPin.length !== 6}
              className="group relative flex w-full items-center justify-center gap-2 overflow-hidden rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 px-5 py-3.5 text-sm font-bold text-zinc-950 shadow-lg shadow-emerald-500/20 transition hover:brightness-105 active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-35 disabled:shadow-none"
            >
              {joining ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Syncing WebRTC Audio...</span>
                </>
              ) : (
                <>
                  <span>Join Listening Room</span>
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </>
              )}
            </button>
          </form>

          <div className="mt-6 flex items-center justify-center gap-1.5 border-t border-white/5 pt-4 text-[11px] text-zinc-500">
            <Sparkles className="h-3.5 w-3.5 text-emerald-400/70" />
            <span>Auto-joins on 6th digit • Unlocks instant sync audio</span>
          </div>
        </div>
      </div>
    </div>
  );
}
