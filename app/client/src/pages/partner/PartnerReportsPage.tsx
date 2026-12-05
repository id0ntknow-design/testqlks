import {
  AlertCircle,
  BarChart3,
  Building2,
  Loader2,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api/endpoints.ts';
import type {
  HotelManagementDto,
  PartnerOccupancyReport,
  PartnerOverviewReport,
  PartnerPaymentsReport,
} from '../../api/types.ts';
import { ConflictAlertBanner } from '../../components/ConflictAlertBanner.tsx';
import { formatDateVi, formatVnd, toIsoDate } from '../../lib/format.ts';

export function PartnerReportsPage() {
  const [hotels, setHotels] = useState<HotelManagementDto[]>([]);
  const [hotelId, setHotelId] = useState<string>('');
  const [fromDate, setFromDate] = useState(() => toIsoDate(-7));
  const [toDate, setToDate] = useState(() => toIsoDate(14));

  const [occupancy, setOccupancy] = useState<PartnerOccupancyReport | null>(null);
  const [payments, setPayments] = useState<PartnerPaymentsReport | null>(null);
  const [overview, setOverview] = useState<PartnerOverviewReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | string | null>(null);

  const loadReports = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const selectedHotelId = hotelId || undefined;
      const [occRes, payRes, ovRes] = await Promise.all([
        api.getPartnerOccupancyReport({
          hotelId: selectedHotelId,
          from: fromDate || undefined,
          to: toDate || undefined,
        }),
        api.getPartnerPaymentsReport({ hotelId: selectedHotelId }),
        api.getPartnerOverviewReport({ hotelId: selectedHotelId }),
      ]);
      setOccupancy(occRes);
      setPayments(payRes);
      setOverview(ovRes);
    } catch (err) {
      setError(err instanceof Error ? err : 'Không tải được báo cáo vận hành');
    } finally {
      setLoading(false);
    }
  }, [hotelId, fromDate, toDate]);

  useEffect(() => {
    void api
      .getPartnerHotels()
      .then((res) => setHotels(res.items))
      .catch(() => {
        // Non-blocking
      });
  }, []);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const kpiTotals = useMemo(() => {
    const summaries = payments?.hotelSummaries ?? [];
    const totalCharged = summaries.reduce((acc, s) => acc + s.totalCharged, 0);
    const totalRefunded = summaries.reduce((acc, s) => acc + s.totalRefunded, 0);
    const netCollected = summaries.reduce((acc, s) => acc + s.netCollected, 0);
    const activeOrders = summaries.reduce((acc, s) => acc + s.activeOrCompletedBookings, 0);

    const cancelStats = overview?.cancellationStats ?? [];
    const totalOrders = cancelStats.reduce((acc, c) => acc + c.totalOrders, 0);
    const cancelledOrders = cancelStats.reduce((acc, c) => acc + c.cancelledOrders, 0);
    const cancelPct = totalOrders > 0 ? ((cancelledOrders / totalOrders) * 100).toFixed(1) : '0.0';

    return { totalCharged, totalRefunded, netCollected, activeOrders, cancelPct, cancelledOrders, totalOrders };
  }, [payments, overview]);

  return (
    <div className="space-y-6">
      {/* Filters */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900">
              Báo cáo Công suất & Doanh thu Đối tác
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Đọc trực tiếp từ View <code className="font-mono text-xs">v_hotel_daily_occupancy</code>,{' '}
              <code className="font-mono text-xs">v_hotel_payment_summary</code> và các truy vấn phân tích{' '}
              <code className="font-mono text-xs">Q08–Q10, Q13–Q14, Q17</code>.
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor="rep-hotel" className="mb-1 block text-xs font-bold text-slate-700">
                Khách sạn
              </label>
              <select
                id="rep-hotel"
                value={hotelId}
                onChange={(e) => setHotelId(e.target.value)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
              >
                <option value="">Tất cả khách sạn của tôi</option>
                {hotels.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.code} — {h.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="rep-from" className="mb-1 block text-xs font-bold text-slate-700">
                Từ ngày (công suất)
              </label>
              <input
                id="rep-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label htmlFor="rep-to" className="mb-1 block text-xs font-bold text-slate-700">
                Đến ngày
              </label>
              <input
                id="rep-to"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={() => void loadReports()}
              disabled={loading}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-white hover:bg-primary-hover"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Cập nhật báo cáo</span>
            </button>
          </div>
        </div>
      </section>

      {error && (
        <ConflictAlertBanner
          error={error}
          onRefresh={() => void loadReports()}
          refreshing={loading}
          onDismiss={() => setError(null)}
        />
      )}

      {loading && !payments ? (
        <div className="flex min-h-[25vh] items-center justify-center gap-2 text-sm text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />
          <span>Đang tổng hợp số liệu...</span>
        </div>
      ) : (
        <>
          {/* KPI Summary Cards */}
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Tổng tiền thu (CHARGE)
              </span>
              <p className="mt-2 font-mono text-2xl font-extrabold text-primary tabular-nums">
                {formatVnd(kpiTotals.totalCharged)}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Tổng tiền hoàn (REFUND)
              </span>
              <p className="mt-2 font-mono text-2xl font-extrabold text-amber-700 tabular-nums">
                {formatVnd(kpiTotals.totalRefunded)}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Doanh thu ròng thực thu
              </span>
              <p className="mt-2 font-mono text-2xl font-extrabold text-emerald-700 tabular-nums">
                {formatVnd(kpiTotals.netCollected)}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Tỷ lệ hủy đơn (Q13)
              </span>
              <p className="mt-2 font-mono text-2xl font-extrabold text-slate-900 tabular-nums">
                {kpiTotals.cancelPct}%
              </p>
              <span className="text-xs text-slate-500">
                {kpiTotals.cancelledOrders}/{kpiTotals.totalOrders} đơn · {kpiTotals.activeOrders} đơn hoạt động
              </span>
            </div>
          </section>

          {/* Daily Occupancy Visual Bars + Payment Summary */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-7">
              <div className="mb-4 flex items-center gap-2">
                <BarChart3 className="h-5 w-5 text-primary" aria-hidden="true" />
                <h2 className="text-base font-extrabold text-slate-900">
                  Công suất phòng theo ngày (v_hotel_daily_occupancy)
                </h2>
              </div>
              {!occupancy || occupancy.dailyOccupancy.length === 0 ? (
                <p className="text-sm text-slate-500">Không có dữ liệu công suất trong khoảng ngày này.</p>
              ) : (
                <div className="max-h-96 space-y-2.5 overflow-y-auto pr-1">
                  {occupancy.dailyOccupancy.slice(0, 30).map((row) => {
                    const pct = Math.min(100, Math.max(0, row.occupancyRatePct));
                    return (
                      <div key={`${row.hotelId}-${row.stayDate}`} className="space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-mono font-bold text-slate-800">
                            {formatDateVi(row.stayDate)} · {row.hotelCode}
                          </span>
                          <span className="font-mono text-slate-600 tabular-nums">
                            Đã đặt {row.bookedCount} · Giữ {row.heldCount} / Tổng {row.totalAllotment} ({pct.toFixed(1)}%)
                          </span>
                        </div>
                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-primary transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-5">
              <div className="mb-4 flex items-center gap-2">
                <Building2 className="h-5 w-5 text-primary" aria-hidden="true" />
                <h2 className="text-base font-extrabold text-slate-900">
                  Doanh thu theo khách sạn
                </h2>
              </div>
              <div className="space-y-3">
                {(payments?.hotelSummaries ?? []).map((h) => (
                  <div
                    key={h.hotelId}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900">
                        {h.hotelCode} · {h.hotelName}
                      </span>
                      <span className="font-mono font-extrabold text-emerald-700 tabular-nums">
                        {formatVnd(h.netCollected)}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-slate-600 tabular-nums">
                      Thu: {formatVnd(h.totalCharged)} · Hoàn: {formatVnd(h.totalRefunded)} · Đơn: {h.activeOrCompletedBookings}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* Monthly Breakdown Q08 & Unreviewed Q17 / Sold Out Q09 */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="mb-3 flex items-center gap-2">
                <TrendingUp className="h-5 w-5 text-primary" aria-hidden="true" />
                <h2 className="text-base font-extrabold text-slate-900">
                  Tổng hợp thu/hoàn theo tháng (Q08)
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 font-bold text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Tháng</th>
                      <th className="px-3 py-2">Khách sạn</th>
                      <th className="px-3 py-2 text-right">Thực thu</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {(payments?.monthlyBreakdown ?? []).map((m, idx) => (
                      <tr key={`${m.hotelId}-${m.payMonth}-${idx}`}>
                        <td className="px-3 py-2">{m.payMonth.slice(0, 7)}</td>
                        <td className="px-3 py-2 font-sans font-semibold text-slate-800">{m.hotelCode}</td>
                        <td className="px-3 py-2 text-right font-bold text-emerald-700 tabular-nums">
                          {formatVnd(m.netCollected)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="mb-3 flex items-center gap-2">
                <AlertCircle className="h-5 w-5 text-amber-600" aria-hidden="true" />
                <h2 className="text-base font-extrabold text-slate-900">
                  Hạng phòng bán hết (Q09) & Đơn chưa đánh giá (Q17)
                </h2>
              </div>
              <div className="space-y-4 text-xs">
                <div>
                  <h3 className="mb-1.5 font-bold text-slate-700">Số ngày kín phòng theo hạng (Q09)</h3>
                  {!occupancy || occupancy.soldOutRoomTypes.length === 0 ? (
                    <p className="text-slate-500">Chưa có hạng phòng nào hết sạch quỹ ngày.</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {occupancy.soldOutRoomTypes.map((s) => (
                        <span
                          key={s.roomTypeId}
                          className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 font-mono font-semibold text-amber-900"
                        >
                          {s.hotelCode}/{s.roomTypeCode}: {s.soldOutDays} ngày kín
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h3 className="mb-1.5 font-bold text-slate-700">
                    Đơn COMPLETED chưa được khách đánh giá (Q17)
                  </h3>
                  {!overview || overview.unreviewedCompletedBookings.length === 0 ? (
                    <p className="text-slate-500">Tất cả đơn hoàn tất đều đã có đánh giá.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {overview.unreviewedCompletedBookings.map((u) => (
                        <div
                          key={u.bookingId}
                          className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5"
                        >
                          <span className="font-mono font-bold text-slate-800">
                            {u.bookingCode} ({u.hotelCode})
                          </span>
                          <span className="text-slate-600">
                            Trả phòng: {formatDateVi(u.checkOutDate)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
