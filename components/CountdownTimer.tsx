import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';

interface CountdownTimerProps {
  expiresAt: number;
  onExpire: () => void;
}

function formatRemaining(ms: number): string {
  if (ms <= 0) return '00:00:00';
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');

  if (days > 0) {
    return `${days}일 ${hh}:${mm}:${ss}`;
  }
  return `${hh}:${mm}:${ss}`;
}

export function CountdownTimer({ expiresAt, onExpire }: CountdownTimerProps) {
  const [remainingMs, setRemainingMs] = useState<number>(() => Math.max(0, expiresAt - Date.now()));

  useEffect(() => {
    const tick = () => {
      const next = Math.max(0, expiresAt - Date.now());
      setRemainingMs(next);
      if (next === 0) {
        onExpire();
      }
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt, onExpire]);

  const isUrgent = remainingMs > 0 && remainingMs < 10 * 60 * 1000;

  return (
    <div
      className={`inline-flex items-center gap-1.5 text-xs whitespace-nowrap shrink-0 ${
        isUrgent ? 'text-[#B45309] font-medium' : 'text-[#475569]'
      }`}
      title="폴더 자동 삭제까지 남은 시간"
    >
      <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>만료까지</span>
      <span className="font-mono tabular-nums font-semibold text-[#0F172A]">
        {formatRemaining(remainingMs)}
      </span>
    </div>
  );
}
