import {
  Ban,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  Star,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiClientError } from '../../api/client.ts';
import { api } from '../../api/endpoints.ts';
import type {
  BookingDetailDto,
  BookingListItemDto,
  BookingStatus,
  PaymentMethod,
} from '../../api/types.ts';
import { ConflictAlertBanner } from '../../components/ConflictAlertBanner.tsx';
import { CountdownTimer } from '../../components/CountdownTimer.tsx';
import { StatusBadge } from '../../components/StatusBadge.tsx';
import { formatDateTimeVi, formatDateVi, formatVnd } from '../../lib/format.ts';

const STATUS_FILTERS: Array<{ value: '' | BookingStatus; label: string }> = [
  { value: '', label: 'Tất cả' },
  { value: 'HOLD', label: 'Đang giữ chỗ' },
  { value: 'CONFIRMED', label: 'Đã xác nhận' },
  { value: 'CHECKED_IN', label: 'Đang lưu trú' },
  { value: 'COMPLETED', label: 'Hoàn tất' },
  { value: 'CANCELLED', label: 'Đã hủy' },
];

export function MyBookingsPage() {
  const [statusFilter, setStatusFilter] = useState<'' | BookingStatus>('');
  const [bookings, setBookings] = useState<BookingListItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detailById, setDetailById] = useState<Record<string, BookingDetailDto>>({});
  const [busyBookingId, setBusyBookingId] = useState<string | null>(null);
  const [cancelReasons, setCancelReasons] = useState<Record<string, string>>({});

  // Review state
  const [reviewOpenId, setReviewOpenId] = useState<string | null>(null);
  const [reviewRating, setReviewRating] = useState<number>(5);
  const [reviewComment, setReviewComment] = useState<string>('');

  const loadBookings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getMyBookings({
        status: statusFilter || undefined,
        page: 1,
        pageSize: 30,
      });
      setBookings(res.items);
    } catch (err) {
      setError(err instanceof Error ? err : 'Không tải được danh sách đơn');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadBookings();
  }, [loadBookings]);

  async function toggleDetail(bookingId: string) {
    if (expandedId === bookingId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(bookingId);
    try {
      const detail = await api.getBookingDetail(bookingId);
      setDetailById((prev) => ({ ...prev, [bookingId]: detail }));
    } catch (err) {
      setError(err instanceof Error ? err : 'Không tải được chi tiết đơn');
    }
  }

  async function handlePay(bookingId: string, method: PaymentMethod = 'MOCK_CARD') {
    setBusyBookingId(bookingId);
    setError(null);
    setNotice(null);
    try {
      const key = `my-${bookingId}-${Date.now()}`;
      const res = await api.payBooking(bookingId, { method }, key);
      setNotice(`Thanh toán thành công đơn #${res.bookingId} (giao dịch #${res.paymentId}).`);
      await loadBookings();
      if (expandedId === bookingId) {
        const detail = await api.getBookingDetail(bookingId);
        setDetailById((prev) => ({ ...prev, [bookingId]: detail }));
      }
    } catch (err) {
      setError(err instanceof Error ? err : 'Thanh toán thất bại');
      await loadBookings();
    } finally {
      setBusyBookingId(null);
    }
  }

  async function handleCancel(bookingId: string) {
    setBusyBookingId(bookingId);
    setError(null);
    setNotice(null);
    try {
      const reason = cancelReasons[bookingId]?.trim() || 'Khách hàng thay đổi lịch trình';
      const res = await api.cancelBooking(bookingId, reason, `cancel-${bookingId}-${Date.now()}`);
      setNotice(
        `Đã hủy đơn #${res.bookingId}. Số tiền hoàn lại: ${formatVnd(res.refundAmount)}.`,
      );
      await loadBookings();
      if (expandedId === bookingId) {
        const detail = await api.getBookingDetail(bookingId);
        setDetailById((prev) => ({ ...prev, [bookingId]: detail }));
      }
    } catch (err) {
      setError(err instanceof ApiClientError || err instanceof Error ? err : 'Hủy đơn thất bại');
      await loadBookings();
    } finally {
      setBusyBookingId(null);
    }
  }

  async function handleSubmitReview(e: FormEvent, bookingId: string) {
    e.preventDefault();
    setBusyBookingId(bookingId);
    setError(null);
    setNotice(null);
    try {
      await api.createBookingReview(bookingId, {
        rating: reviewRating,
        comment: reviewComment.trim() || undefined,
      });
      setNotice('Gửi đánh giá thành công!');
      setReviewOpenId(null);
      setReviewComment('');
      await loadBookings();
    } catch (err) {
      setError(err instanceof ApiClientError || err instanceof Error ? err : 'Gửi đánh giá thất bại');
    } finally {
      setBusyBookingId(null);
    }
  }

  return (
    <div className="guest-page space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="page-title">Đơn đặt phòng của tôi</h1>
            <p className="page-description">Xem lịch lưu trú, thanh toán và quản lý các chuyến đi của bạn.</p>
        </div>
        <button
          type="button"
          onClick={() => void loadBookings()}
          disabled={loading}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Làm mới danh sách</span>
        </button>
      </div>

      {/* Filter pills */}
      <div className="flex flex-wrap gap-2">
        {STATUS_FILTERS.map((f) => (
          <button
            key={f.value || 'ALL'}
            type="button"
            aria-pressed={statusFilter === f.value}
            onClick={() => setStatusFilter(f.value)}
            className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-bold transition-colors ${
              statusFilter === f.value
                ? 'border-primary bg-primary text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {notice && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900"
        >
          {notice}
        </div>
      )}

      {error && (
        <ConflictAlertBanner
          error={error}
          onRefresh={() => void loadBookings()}
          refreshing={loading}
          onDismiss={() => setError(null)}
        />
      )}

      {loading ? (
        <div className="flex min-h-[25vh] items-center justify-center gap-2 text-sm text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />
          <span>Đang tải đơn đặt phòng...</span>
        </div>
      ) : bookings.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-600">
          Chưa có đơn đặt phòng phù hợp.
        </div>
      ) : (
        <div className="space-y-4">
          {bookings.map((booking) => {
            const isExpanded = expandedId === booking.id;
            const detail = detailById[booking.id];
            const isBusy = busyBookingId === booking.id;
            const canCancel = ['HOLD', 'PENDING_PAYMENT', 'CONFIRMED'].includes(booking.status);

            return (
              <article
                key={booking.id}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-2">
                    <h2 className="text-xl font-bold text-slate-900">{booking.hotel.name}</h2>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-slate-100 px-2.5 py-0.5 font-mono text-xs font-extrabold text-primary">
                        {booking.bookingCode}
                      </span>
                      <StatusBadge status={booking.status} />
                      {booking.status === 'HOLD' && (
                        <CountdownTimer holdExpiresAt={booking.holdExpiresAt} />
                      )}
                    </div>

                    <p className="text-xs text-slate-600">
                      {formatDateVi(booking.checkInDate)} → {formatDateVi(booking.checkOutDate)} ·{' '}
                      {booking.guestCount} khách ·{' '}
                      {booking.items.map((it) => `${it.quantity}× ${it.roomTypeName}`).join(', ')}
                    </p>
                  </div>

                  <div className="text-right">
                    <span className="block text-xs text-slate-500">Tổng tiền</span>
                    <span className="font-mono text-xl font-extrabold text-primary tabular-nums">
                      {formatVnd(booking.totalAmount)}
                    </span>
                  </div>
                </div>

                {/* Action Bar */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => void toggleDetail(booking.id)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                  >
                    {isExpanded ? (
                      <ChevronUp className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>{isExpanded ? 'Thu gọn chi tiết' : 'Xem chi tiết đơn'}</span>
                  </button>

                  <div className="flex flex-wrap items-center gap-2">
                    {booking.status === 'HOLD' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handlePay(booking.id)}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-bold text-white hover:bg-primary-hover disabled:opacity-60"
                      >
                        <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Thanh toán mô phỏng</span>
                      </button>
                    )}

                    {canCancel && (
                      <details className="catalog-add max-w-full">
                        <summary>Hủy đơn</summary>
                        <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={cancelReasons[booking.id] ?? ''}
                          onChange={(e) =>
                            setCancelReasons((prev) => ({
                              ...prev,
                              [booking.id]: e.target.value,
                            }))
                          }
                          placeholder="Lý do hủy (tuỳ chọn)"
                          aria-label={`Lý do hủy đơn ${booking.bookingCode}`}
                          className="rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleCancel(booking.id)}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-60"
                        >
                          <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Xác nhận hủy</span>
                        </button>
                        </div>
                      </details>
                    )}

                    {booking.status === 'COMPLETED' && !booking.review && (
                      <button
                        type="button"
                        onClick={() => {
                          setReviewOpenId(reviewOpenId === booking.id ? null : booking.id);
                          setReviewRating(5);
                        }}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-cta px-3.5 py-2 text-xs font-bold text-white hover:bg-cta-hover"
                      >
                        <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Viết đánh giá</span>
                      </button>
                    )}

                    {booking.review && (
                      <span className="inline-flex items-center gap-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 font-mono text-xs font-bold text-amber-800">
                        <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" aria-hidden="true" />
                        <span>Đã đánh giá {booking.review.rating}/5</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Inline Review Form */}
                {reviewOpenId === booking.id && (
                  <form
                    onSubmit={(e) => void handleSubmitReview(e, booking.id)}
                    className="mt-4 space-y-3 rounded-xl border border-amber-200 bg-amber-50/50 p-4"
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-xs font-bold text-slate-800">Chấm điểm sao:</span>
                      <div className="flex items-center gap-1">
                        {[1, 2, 3, 4, 5].map((score) => (
                          <button
                            key={score}
                            type="button"
                            onClick={() => setReviewRating(score)}
                            aria-label={`Chọn ${score} sao`}
                            className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold ${
                              reviewRating >= score
                                ? 'bg-amber-500 text-white'
                                : 'bg-white text-slate-600 border border-slate-200'
                            }`}
                          >
                            <span>{score}</span>
                            <Star
                              className={`h-3 w-3 ${reviewRating >= score ? 'fill-white text-white' : 'text-amber-500'}`}
                              aria-hidden="true"
                            />
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label htmlFor={`review-cmt-${booking.id}`} className="mb-1 block text-xs font-bold text-slate-700">
                        Nhận xét trải nghiệm lưu trú
                      </label>
                      <textarea
                        id={`review-cmt-${booking.id}`}
                        rows={2}
                        value={reviewComment}
                        onChange={(e) => setReviewComment(e.target.value)}
                        placeholder="Phòng sạch sẽ, nhân viên nhiệt tình..."
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setReviewOpenId(null)}
                        className="cursor-pointer rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700"
                      >
                        Đóng
                      </button>
                      <button
                        type="submit"
                        disabled={isBusy}
                        className="cursor-pointer rounded-xl bg-primary px-4 py-1.5 text-xs font-bold text-white hover:bg-primary-hover"
                      >
                        Gửi đánh giá
                      </button>
                    </div>
                  </form>
                )}

                {/* Expanded Detail Snapshot */}
                {isExpanded && detail && (
                  <div className="mt-4 grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 md:grid-cols-2">
                    <div className="space-y-2">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                        Giá từng đêm và chính sách hủy
                      </h3>
                      <p className="text-xs text-slate-700">
                        <strong>{detail.policySnapshot.name}</strong> (miễn phí trước{' '}
                        {detail.policySnapshot.freeCancelHours}h, phạt{' '}
                        {detail.policySnapshot.penaltyPercent}%)
                      </p>
                      <div className="max-h-40 overflow-auto rounded-lg border border-slate-200 bg-white">
                        <table className="w-full text-left font-mono text-xs">
                          <thead className="bg-slate-100 text-slate-600">
                            <tr>
                              <th className="px-2.5 py-1.5">Ngày ở</th>
                              <th className="px-2.5 py-1.5">SL</th>
                              <th className="px-2.5 py-1.5 text-right">Giá mỗi đêm</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {detail.nightRates.map((nr, idx) => (
                              <tr key={`${nr.roomTypeId}-${nr.stayDate}-${idx}`}>
                                <td className="px-2.5 py-1.5">{formatDateVi(nr.stayDate)}</td>
                                <td className="px-2.5 py-1.5">{nr.quantity}</td>
                                <td className="px-2.5 py-1.5 text-right tabular-nums">
                                  {formatVnd(nr.nightlyPriceSnapshot)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                        Giao dịch thanh toán / Hoàn tiền
                      </h3>
                      <p className="font-mono text-xs text-slate-700">
                        Đã thu: <strong>{formatVnd(detail.totalCharged)}</strong> · Đã hoàn:{' '}
                        <strong>{formatVnd(detail.totalRefunded)}</strong>
                      </p>
                      <div className="space-y-1.5">
                        {detail.payments.length === 0 ? (
                          <p className="text-xs text-slate-500">Chưa có giao dịch thanh toán nào.</p>
                        ) : (
                          detail.payments.map((pay) => (
                            <div
                              key={pay.id}
                              className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                            >
                              <div>
                                <span className="font-mono font-bold text-slate-900">
                                  {pay.paymentType} · {pay.method}
                                </span>
                                <span className="block text-[11px] text-slate-500">
                                  {formatDateTimeVi(pay.paidAt ?? pay.createdAt)}
                                </span>
                              </div>
                              <span className="font-mono font-bold text-slate-900 tabular-nums">
                                {formatVnd(pay.amount)}
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
