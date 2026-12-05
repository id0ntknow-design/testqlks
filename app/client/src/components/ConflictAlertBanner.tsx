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

  let title = 'Không thể thực hiện yêu cầu';
  let guidance = 'Vui lòng kiểm tra lại dữ liệu đầu vào và thử lại.';

  if (isConflict && kind === 'INVENTORY_EXHAUSTED') {
    title = 'Xung đột đồng thời HTTP 409 · Quỹ phòng không đủ (P0002)';
    guidance =
      'Phòng cuối vừa được khách khác giữ chỗ hoặc quỹ phòng đã bị khóa/giảm thấp hơn số lượng đặt. Hệ thống đã tự động tải lại tồn phòng thực tế từ PostgreSQL.';
  } else if (isConflict && kind === 'ROOM_OVERLAP') {
    title = 'Xung đột lịch phòng vật lý HTTP 409 · Ràng buộc GiST (23P01)';
    guidance =
      'Ràng buộc EXCLUDE USING GiST đã chặn gán phòng vật lý do bị trùng khoảng ngày lưu trú (stay_period). Hệ thống đã tự động làm mới danh sách phòng trống Q19.';
  } else if (isConflict && kind === 'ROOM_UNAVAILABLE') {
    title = 'Phòng vật lý không khả dụng HTTP 409 · Ràng buộc phòng (P0002)';
    guidance =
      'Phòng được chọn hiện đang OCCUPIED, MAINTENANCE hoặc OUT_OF_SERVICE. Hệ thống đã tự động làm mới danh sách phòng trống Q19.';
  } else if (isConflict) {
    title = `Xung đột dữ liệu HTTP 409 (${apiErr?.code ?? 'CONFLICT'})`;
    guidance =
      'Trạng thái nghiệp vụ hoặc ràng buộc duy nhất đã thay đổi bởi phiên làm việc khác. Hãy làm mới dữ liệu trước khi thao tác tiếp.';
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
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          {isConflict ? (
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
          ) : (
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
          )}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-bold">{title}</p>
              {apiErr && (
                <span className="rounded bg-white/80 px-2 py-0.5 font-mono text-xs font-semibold text-slate-800 border border-slate-200">
                  {apiErr.status} · {apiErr.code}
                </span>
              )}
              {apiErr?.requestId && (
                <span className="font-mono text-xs text-slate-600">
                  req:{apiErr.requestId}
                </span>
              )}
            </div>
            <p className="text-sm leading-relaxed">{message}</p>
            {isConflict && <p className="text-xs text-red-800">{guidance}</p>}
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
