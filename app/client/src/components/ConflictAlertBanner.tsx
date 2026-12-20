import { AlertTriangle, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { ApiClientError } from '../api/client.ts';

interface ConflictAlertBannerProps {
  error: ApiClientError | Error | string | null;
  onRefresh?: () => void;
  refreshing?: boolean;
  autoRefreshedMessage?: string | null;
  onDismiss?: () => void;
}

/** Accessible alert banner spotlighting HTTP 409 P0002 / 23P01 concurrency conflicts and triggering live data recovery. */
export function ConflictAlertBanner({
  error,
  onRefresh,
  refreshing = false,
  autoRefreshedMessage,
  onDismiss,
}: ConflictAlertBannerProps) {
  if (!error) return null;

  const apiErr = error instanceof ApiClientError ? error : null;
  const isConflict = apiErr?.isConflict409 ?? false;
  const kind = apiErr?.conflictKind ?? null;
  const message = typeof error === 'string' ? error : error.message;

  let title = 'Chưa thực hiện được thao tác';
  let guidance = message;
  let diagnostic: string | undefined;

  if (kind === 'INVENTORY_EXHAUSTED') {
    title = 'Không còn đủ phòng';
    guidance = 'Hãy giảm số phòng, chọn hạng phòng khác hoặc đổi ngày lưu trú.';
    diagnostic = 'P0002';
  } else if (kind === 'ROOM_OVERLAP') {
    title = 'Phòng đã có lịch trong kỳ lưu trú';
    guidance = 'Hãy chọn phòng khác cho đơn này.';
    diagnostic = '23P01';
  } else if (kind === 'ROOM_UNAVAILABLE') {
    title = 'Phòng này hiện không khả dụng';
    guidance = 'Hãy chọn một phòng đang sẵn sàng.';
    diagnostic = 'P0002';
  } else if (isConflict) {
    title = 'Dữ liệu vừa thay đổi';
    guidance = 'Hãy làm mới dữ liệu và thử lại.';
  }

  return (
    <div
      role="alert"
      aria-live="assertive"
      className={`rounded-xl border p-4 shadow-sm ${
        isConflict
          ? 'border-red-300 bg-red-50 text-red-950'
          : 'border-amber-300 bg-amber-50 text-amber-950'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          {isConflict ? (
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
          ) : (
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
          )}
          <div className="space-y-1.5">
            <p className="text-sm font-bold">{title}</p>
            <p className="text-sm leading-relaxed">{guidance}</p>
            {apiErr && (
              <details className="text-xs opacity-90">
                <summary className="cursor-pointer">Chi tiết kỹ thuật</summary>
                <p className="mt-1 break-all font-mono">
                  {apiErr.status} · {apiErr.code}{diagnostic && ` · ${diagnostic}`}
                  {apiErr.requestId && ` · ${apiErr.requestId}`}
                </p>
                {isConflict && <p>{message}</p>}
              </details>
            )}
            {autoRefreshedMessage && (
              <p className="text-xs font-semibold text-emerald-800">{autoRefreshedMessage}</p>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 transition-colors duration-200 hover:bg-red-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Làm mới dữ liệu</span>
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Đóng thông báo lỗi"
              className="cursor-pointer rounded-lg p-1 text-slate-600 transition-colors hover:bg-white/70 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
