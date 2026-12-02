'use client';

import { useEffect, useRef } from 'react';

interface PinCodeInputProps {
  value: string;
  onChange: (pin: string) => void;
  onComplete?: (pin: string) => void;
  disabled?: boolean;
  hasError?: boolean;
}

/**
 * Accessible 6-digit numeric PIN input with per-digit auto-advance,
 * clipboard paste support, keyboard arrow navigation, and backspace handling.
 */
export function PinCodeInput({
  value,
  onChange,
  onComplete,
  disabled = false,
  hasError = false,
}: PinCodeInputProps) {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const lastCompletedRef = useRef<string | null>(null);
  const digits = Array.from({ length: 6 }, (_, i) => value[i] || '');

  useEffect(() => {
    if (value.length < 6) {
      lastCompletedRef.current = null;
    } else if (value.length === 6 && lastCompletedRef.current !== value) {
      lastCompletedRef.current = value;
      onComplete?.(value);
    }
  }, [onComplete, value]);

  const setDigitAt = (index: number, raw: string) => {
    const cleaned = raw.replace(/\D/g, '');
    if (cleaned.length > 1) {
      const nextFull = cleaned.slice(0, 6);
      onChange(nextFull);
      const focusIdx = Math.min(nextFull.length, 5);
      inputRefs.current[focusIdx]?.focus();
      return;
    }

    const next = [...digits];
    next[index] = cleaned;
    const joined = next.join('');
    onChange(joined);
    if (cleaned && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (digits[index]) {
        const next = [...digits];
        next[index] = '';
        onChange(next.join(''));
      } else if (index > 0) {
        const next = [...digits];
        next[index - 1] = '';
        onChange(next.join(''));
        inputRefs.current[index - 1]?.focus();
      }
      e.preventDefault();
      return;
    }

    if (e.key === 'ArrowLeft' && index > 0) {
      inputRefs.current[index - 1]?.focus();
      e.preventDefault();
    } else if (e.key === 'ArrowRight' && index < 5) {
      inputRefs.current[index + 1]?.focus();
      e.preventDefault();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    onChange(pasted);
    inputRefs.current[Math.min(pasted.length, 5)]?.focus();
  };

  return (
    <div role="group" aria-label="6-digit room PIN" className="grid grid-cols-6 gap-2">
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            inputRefs.current[index] = el;
          }}
          type="text"
          inputMode="numeric"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          maxLength={6}
          disabled={disabled}
          suppressHydrationWarning
          aria-label={`Room PIN digit ${index + 1}`}
          value={digit}
          onChange={(e) => setDigitAt(index, e.target.value)}
          onKeyDown={(e) => handleKeyDown(index, e)}
          onPaste={handlePaste}
          onFocus={(e) => e.currentTarget.select()}
          className={`h-12 w-full rounded-[12px] border bg-[#121216] text-center font-mono text-lg font-semibold text-[#F4F4F5] tabular-nums transition-[border-color,background-color] duration-150 ease-out disabled:opacity-50 ${
            hasError
              ? 'border-rose-500/60 bg-rose-500/[0.06]'
              : digit
                ? 'border-white/25 bg-white/[0.07]'
                : 'border-white/[0.08] hover:border-white/20'
          }`}
        />
      ))}
    </div>
  );
}
