'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { JoinScreen } from '@/components/JoinScreen';
import { useSyncWave } from '@/components/SyncWaveProvider';

export default function HomePage() {
  const router = useRouter();
  const sw = useSyncWave();
  const [localError, setLocalError] = useState<string | null>(null);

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
      initialMode="create"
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
