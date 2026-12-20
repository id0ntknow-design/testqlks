import { CheckCircle2, Clock, Loader2, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/endpoints.ts';
import type { HotelApprovalStatus, HotelManagementDto } from '../../api/types.ts';
import { ConflictAlertBanner } from '../../components/ConflictAlertBanner.tsx';
import { StatusBadge } from '../../components/StatusBadge.tsx';

const FILTER_OPTIONS: Array<{ value: '' | HotelApprovalStatus; label: string }> = [
  { value: '', label: 'Tất cả khách sạn' },
  { value: 'PENDING', label: 'Chờ duyệt (PENDING)' },
  { value: 'APPROVED', label: 'Đã duyệt (APPROVED)' },
  { value: 'REJECTED', label: 'Từ chối (REJECTED)' },
  { value: 'SUSPENDED', label: 'Tạm ngưng (SUSPENDED)' },
];

export function AdminHotelsPage() {
  const [statusFilter, setStatusFilter] = useState<'' | HotelApprovalStatus>('');
  const [hotels, setHotels] = useState<HotelManagementDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [releasingHolds, setReleasingHolds] = useState(false);
  const [error, setError] = useState<Error | string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadHotels = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAdminHotels({
        approvalStatus: statusFilter || undefined,
      });
      setHotels(res.items);
    } catch (err) {
      setError(err instanceof Error ? err : 'Không tải được danh sách khách sạn');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadHotels();
  }, [loadHotels]);

  async function handleApproval(hotelId: string, approvalStatus: HotelApprovalStatus) {
    setBusyId(hotelId);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.updateAdminHotelApproval(hotelId, {
        approvalStatus,
        isActive: approvalStatus === 'APPROVED',
      });
      setNotice(
        `Đã cập nhật trạng thái của ${updated.name}.`,
      );
      await loadHotels();
    } catch (err) {
      setError(err instanceof Error ? err : 'Cập nhật phê duyệt thất bại');
    } finally {
      setBusyId(null);
    }
  }

  async function handleReleaseExpiredHolds() {
    setReleasingHolds(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.releaseExpiredHolds();
      setNotice(
        `Đã giải phóng ${res.releasedCount} đơn giữ chỗ hết hạn.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err : 'Chạy tác vụ giải phóng giữ chỗ thất bại');
    } finally {
      setReleasingHolds(false);
    }
  }

  return (
    <div className="workspace-page space-y-6">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="page-title">Duyệt khách sạn</h1>
            <p className="page-description">Xem hồ sơ và quyết định khách sạn nào được mở bán.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">

            <button
              type="button"
              onClick={() => void loadHotels()}
              disabled={loading}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Làm mới</span>
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.value || 'ALL'}
              type="button"
              aria-pressed={statusFilter === opt.value}
              onClick={() => setStatusFilter(opt.value)}
              className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-bold ${
                statusFilter === opt.value
                  ? 'border-primary bg-primary text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      {notice && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">
          {notice}
        </div>
      )}

      {error && (
        <ConflictAlertBanner
          error={error}
          onRefresh={() => void loadHotels()}
          onDismiss={() => setError(null)}
        />
      )}

      {loading ? (
        <div className="flex min-h-[25vh] items-center justify-center gap-2 text-sm text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />
          <span>Đang tải danh sách khách sạn...</span>
        </div>
      ) : hotels.length === 0 ? (
        <p className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
          Không có hồ sơ khách sạn ở trạng thái này.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {hotels.map((hotel) => {
            const isBusy = busyId === hotel.id;
            return (
              <article
                key={hotel.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-extrabold text-primary">
                      {hotel.code}
                    </span>
                    <StatusBadge status={hotel.approvalStatus} />
                  </div>
                  <h2 className="text-lg font-extrabold text-slate-900">{hotel.name}</h2>
                  <p className="text-xs text-slate-600">
                    {hotel.address} · {hotel.location.name} · {hotel.starRating} sao
                  </p>
                  {hotel.partner && (
                    <p className="text-xs text-slate-700">
                      Đối tác: <strong>{hotel.partner.businessName}</strong> · MST{' '}
                      <span className="font-mono">{hotel.partner.taxCode}</span> · KYC{' '}
                      <strong>{hotel.partner.kycStatus}</strong>
                    </p>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
                  <button
                    type="button"
                    disabled={isBusy || hotel.approvalStatus === 'APPROVED'}
                    onClick={() => void handleApproval(hotel.id, 'APPROVED')}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Phê duyệt</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy || hotel.approvalStatus === 'REJECTED'}
                    onClick={() => void handleApproval(hotel.id, 'REJECTED')}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-45"
                  >
                    <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Từ chối</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy || hotel.approvalStatus === 'SUSPENDED'}
                    onClick={() => void handleApproval(hotel.id, 'SUSPENDED')}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-100 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-200 disabled:opacity-45"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Tạm ngưng</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
      <details className="catalog-add">
        <summary>Tác vụ hệ thống</summary>
            <button
              type="button"
              disabled={releasingHolds}
              onClick={() => void handleReleaseExpiredHolds()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100"
            >
              <Clock className="h-4 w-4" aria-hidden="true" />
              <span>
                {releasingHolds ? 'Đang xử lý…' : 'Giải phóng giữ chỗ hết hạn'}
              </span>
            </button>
      </details>
    </div>
  );
}
