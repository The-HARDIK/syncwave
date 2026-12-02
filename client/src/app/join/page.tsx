'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { JoinScreen } from '@/components/JoinScreen';
import { useSyncWave } from '@/components/SyncWaveProvider';

function JoinDeepLinkInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const sw = useSyncWave();
  const [localError, setLocalError] = useState<string | null>(null);
  const autoJoinedRef = useRef<string | null>(null);

  const queryPin = (searchParams.get('pin') || '').replace(/\D/g, '').slice(0, 6);

  useEffect(() => {
    if (queryPin.length === 6 && autoJoinedRef.current !== queryPin) {
      autoJoinedRef.current = queryPin;
      sw.joinRoom(queryPin)
        .then(() => router.replace(`/room/${queryPin}`))
        .catch((err) => {
          setLocalError(err instanceof Error ? err.message : 'Unable to join room');
        });
    }
  }, [queryPin, router, sw]);

  const handleCreate = async (opts: { roomName?: string; displayName?: string }) => {
    setLocalError(null);
    try {
      const created = await sw.createRoom(opts);
      router.push(`/room/${created.pin}`);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to create room');
    }
  };

  const handleJoin = async (pin: string, displayName?: string) => {
    setLocalError(null);
    try {
      await sw.joinRoom(pin, displayName);
      router.push(`/room/${pin}`);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to join room');
    }
  };

  return (
    <JoinScreen
      initialMode="join"
      initialPin={queryPin}
      onBeforeAudioGesture={sw.unlockAudioGesture}
      onCreateRoom={handleCreate}
      onJoinRoom={handleJoin}
      busy={sw.creating || sw.joining}
      socketConnected={sw.socketConnected}
      error={localError || sw.lastError?.message || null}
      onClearError={() => {
        setLocalError(null);
        sw.clearError();
      }}
    />
  );
}

export default function JoinPage() {
  return (
    <Suspense
      fallback={
        <div className="landing-grid-bg flex min-h-dvh items-center justify-center bg-[#0B0B0D] text-xs text-[#A1A1AA]">
          Loading room...
        </div>
      }
    >
      <JoinDeepLinkInner />
    </Suspense>
  );
}
