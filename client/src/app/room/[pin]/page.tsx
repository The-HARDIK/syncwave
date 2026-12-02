'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { JoinScreen } from '@/components/JoinScreen';
import { RoomScreen } from '@/components/RoomScreen';
import { useSyncWave } from '@/components/SyncWaveProvider';

export default function RoomPinPage() {
  const params = useParams<{ pin: string }>();
  const router = useRouter();
  const sw = useSyncWave();

  const routePin = String(params?.pin || '').replace(/\D/g, '').slice(0, 6);
  const [joinFailedMsg, setJoinFailedMsg] = useState<string | null>(null);
  const attemptedPinRef = useRef<string | null>(null);

  useEffect(() => {
    if (!routePin || routePin.length !== 6) {
      setJoinFailedMsg('Invalid room PIN format');
      return;
    }
    if (sw.roomState?.pin === routePin) {
      setJoinFailedMsg(null);
      return;
    }
    if (attemptedPinRef.current === routePin) return;
    attemptedPinRef.current = routePin;

    sw.joinRoom(routePin).catch((err) => {
      setJoinFailedMsg(err instanceof Error ? err.message : 'Room not found or expired');
    });
  }, [routePin, sw]);

  if (sw.roomState?.pin === routePin) {
    return <RoomScreen onLeaveNavigate={() => router.push('/')} />;
  }

  if (joinFailedMsg) {
    return (
      <JoinScreen
        initialMode="join"
        initialPin={routePin}
        onBeforeAudioGesture={sw.unlockAudioGesture}
        onCreateRoom={async (opts) => {
          const created = await sw.createRoom(opts);
          router.push(`/room/${created.pin}`);
        }}
        onJoinRoom={async (pin, displayName) => {
          setJoinFailedMsg(null);
          await sw.joinRoom(pin, displayName);
          if (pin !== routePin) {
            router.replace(`/room/${pin}`);
          }
        }}
        busy={sw.joining || sw.creating}
        socketConnected={sw.socketConnected}
        error={joinFailedMsg}
        onClearError={() => setJoinFailedMsg(null)}
      />
    );
  }

  return (
    <div className="landing-grid-bg flex min-h-dvh items-center justify-center px-4">
      <div className="surface-glass flex items-center gap-3 rounded-[16px] px-5 py-4 text-sm text-[#F4F4F5]">
        <Loader2 className="h-4 w-4 animate-spin text-[#2EB88A]" strokeWidth={1.5} />
        <span className="font-mono tabular-nums">Joining room {routePin}...</span>
      </div>
    </div>
  );
}
