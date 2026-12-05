/** Formats an integer VND amount using Vietnamese locale grouping. */
export function formatVnd(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${new Intl.NumberFormat('vi-VN').format(safe)} ₫`;
}

/** Returns local calendar YYYY-MM-DD shifted by `offsetDays` from today. */
export function toIsoDate(offsetDays = 0): string {
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays);
  const year = target.getFullYear();
  const month = String(target.getMonth() + 1).padStart(2, '0');
  const day = String(target.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Formats YYYY-MM-DD as dd/MM/yyyy for Vietnamese display. */
export function formatDateVi(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/** Formats an ISO timestamp in Asia/Ho_Chi_Minh local style. */
export function formatDateTimeVi(isoTimestamp: string | null): string {
  if (!isoTimestamp) return '—';
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) return isoTimestamp;
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'medium',
  }).format(dt);
}

export interface CountdownState {
  remainingMs: number;
  expired: boolean;
  formatted: string;
}

/** Computes remaining MM:SS countdown until `holdExpiresAt`. */
export function formatCountdown(holdExpiresAt: string | null, nowMs: number = Date.now()): CountdownState {
  if (!holdExpiresAt) {
    return { remainingMs: 0, expired: true, formatted: '00:00' };
  }
  const expiresMs = Date.parse(holdExpiresAt);
  if (Number.isNaN(expiresMs)) {
    return { remainingMs: 0, expired: true, formatted: '00:00' };
  }
  const remainingMs = Math.max(0, expiresMs - nowMs);
  if (remainingMs === 0) {
    return { remainingMs: 0, expired: true, formatted: '00:00' };
  }
  const totalSeconds = Math.ceil(remainingMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return {
    remainingMs,
    expired: false,
    formatted: `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`,
  };
}
