import { Clock, AlertTriangle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatCountdown } from '../lib/format.ts';

interface CountdownTimerProps {
  holdExpiresAt: string | null;
  onExpire?: () => void;
}

/** Live 1-second hold expiration timer with color-and-icon state transitions. */
export function CountdownTimer({ holdExpiresAt, onExpire }: CountdownTimerProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [holdExpiresAt]);

  const state = formatCountdown(holdExpiresAt, nowMs);

  useEffect(() => {
    if (state.expired && onExpire) {
      onExpire();
    }
  }, [state.expired, onExpire]);

  const urgent = !state.expired && state.remainingMs < 3 * 60 * 1000;

  if (state.expired) {
    return (
      <span
        role="status"
        className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 font-mono text-xs font-semibold text-red-700 tabular-nums"
      >
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Hết hạn giữ chỗ (00:00)</span>
      </span>
    );
  }

  return (
    <span
      role="status"
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-xs font-semibold tabular-nums ${
        urgent
          ? 'border-amber-300 bg-amber-50 text-amber-900'
          : 'border-blue-200 bg-blue-50 text-blue-900'
      }`}
    >
      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
      <span>Giữ chỗ còn {state.formatted}</span>
    </span>
  );
}
