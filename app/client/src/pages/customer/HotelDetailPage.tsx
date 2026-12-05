import {
  ArrowLeft,
  BedDouble,
  CheckCircle2,
  CreditCard,
  Loader2,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  ShieldCheck,
  Star,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ApiClientError } from '../../api/client.ts';
import { api } from '../../api/endpoints.ts';
import type {
  BookingHoldDto,
  BookingPaymentDto,
  BookingQuoteDto,
  PaymentMethod,
  PublicHotelDetailDto,
  SearchAvailableRoomTypeDto,
} from '../../api/types.ts';
import { ConflictAlertBanner } from '../../components/ConflictAlertBanner.tsx';
import { CountdownTimer } from '../../components/CountdownTimer.tsx';
import { CacheTelemetryBadge, StatusBadge } from '../../components/StatusBadge.tsx';
import { useAuth } from '../../context/AuthContext.tsx';
import { formatDateVi, formatVnd, toIsoDate } from '../../lib/format.ts';

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `pay-${crypto.randomUUID()}`;
  }
  return `pay-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
}

export function HotelDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [checkIn, setCheckIn] = useState(() => searchParams.get('checkIn') || toIsoDate(1));
  const [checkOut, setCheckOut] = useState(() => searchParams.get('checkOut') || toIsoDate(3));
  const [guestCount, setGuestCount] = useState(() =>
    Math.max(1, Number(searchParams.get('guests')) || 2),
  );

  const [hotel, setHotel] = useState<PublicHotelDetailDto | null>(null);
  const [availabilityByRoomType, setAvailabilityByRoomType] = useState<
    Record<string, SearchAvailableRoomTypeDto>
  >({});
  const [searchCacheMeta, setSearchCacheMeta] = useState<{ hit: boolean; redisEnabled: boolean } | null>(
    null,
  );
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [quote, setQuote] = useState<BookingQuoteDto | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);

  const [loadingPage, setLoadingPage] = useState(true);
  const [refreshingAvail, setRefreshingAvail] = useState(false);
  const [error, setError] = useState<Error | string | null>(null);
  const [autoRefreshedMsg, setAutoRefreshedMsg] = useState<string | null>(null);

  // Hold & Payment Modal/Card State
  const [holding, setHolding] = useState(false);
  const [heldBooking, setHeldBooking] = useState<BookingHoldDto | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('MOCK_CARD');
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => generateIdempotencyKey());
  const [paying, setPaying] = useState(false);
  const [paymentResult, setPaymentResult] = useState<BookingPaymentDto | null>(null);

  const loadAvailability = useCallback(
    async (bypassCache: boolean) => {
      if (!id || checkOut <= checkIn) return;
      setRefreshingAvail(true);
      try {
        const searchRes = await api.searchHotels({
          checkIn,
          checkOut,
          guests: 1,
          roomsNeeded: 1,
          bypassCache,
        });
        setSearchCacheMeta(searchRes.cache);
        const match = searchRes.items.find((item) => item.hotelId === id);
        const map: Record<string, SearchAvailableRoomTypeDto> = {};
        if (match) {
          for (const rt of match.availableRoomTypes) {
            map[rt.roomTypeId] = rt;
          }
        }
        setAvailabilityByRoomType(map);
      } finally {
        setRefreshingAvail(false);
      }
    },
    [id, checkIn, checkOut],
  );

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setLoadingPage(true);
    setError(null);
    api
      .getPublicHotelDetail(id)
      .then((detail) => {
        if (!cancelled) setHotel(detail);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err : 'Không tải được thông tin khách sạn');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPage(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    void loadAvailability(false).catch(() => {
      // Non-blocking availability refresh when changing stay dates
    });
  }, [loadAvailability]);

  const selectedItems = useMemo(
    () =>
      Object.entries(quantities)
        .filter(([, qty]) => qty > 0)
        .map(([roomTypeId, quantity]) => ({ roomTypeId, quantity })),
    [quantities],
  );

  useEffect(() => {
    if (!id || selectedItems.length === 0 || checkOut <= checkIn) {
      setQuote(null);
      return;
    }
    let cancelled = false;
    setQuoteLoading(true);
    api
      .quoteBooking({
        hotelId: id,
        checkInDate: checkIn,
        checkOutDate: checkOut,
        items: selectedItems,
      })
      .then((res) => {
        if (!cancelled) setQuote(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setQuote(null);
          if (err instanceof ApiClientError && err.isConflict409) {
            setError(err);
          }
        }
      })
      .finally(() => {
        if (!cancelled) setQuoteLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, checkIn, checkOut, selectedItems]);

  function adjustQty(roomTypeId: string, delta: number, maxLimit: number) {
    setQuantities((prev) => {
      const next = Math.max(0, Math.min(maxLimit, (prev[roomTypeId] ?? 0) + delta));
      return { ...prev, [roomTypeId]: next };
    });
  }

  async function handleHoldBooking() {
    if (!id || selectedItems.length === 0) return;
    if (!user) {
      const qs = new URLSearchParams({
        checkIn,
        checkOut,
        guests: String(guestCount),
      }).toString();
      navigate('/login', { state: { from: `/hotels/${id}?${qs}` } });
      return;
    }
    setError(null);
    setAutoRefreshedMsg(null);
    setHolding(true);
    try {
      const held = await api.holdBooking({
        hotelId: id,
        checkInDate: checkIn,
        checkOutDate: checkOut,
        guestCount,
        holdMinutes: 15,
        items: selectedItems,
      });
      setHeldBooking(held);
      setPaymentResult(null);
      setIdempotencyKey(generateIdempotencyKey());
      await loadAvailability(true);
    } catch (err) {
      if (err instanceof ApiClientError && err.isConflict409) {
        setError(err);
        await loadAvailability(true);
        setAutoRefreshedMsg(
          'Quỹ phòng thực tế vừa được tải lại trực tiếp từ PostgreSQL (bypassCache=true).',
        );
      } else {
        setError(err instanceof Error ? err : 'Giữ chỗ thất bại');
      }
    } finally {
      setHolding(false);
    }
  }

  async function handlePayHeldBooking() {
    if (!heldBooking) return;
    setError(null);
    setPaying(true);
    try {
      const payRes = await api.payBooking(
        heldBooking.bookingId,
        { method: paymentMethod },
        idempotencyKey.trim() || generateIdempotencyKey(),
      );
      setPaymentResult(payRes);
      await loadAvailability(true);
    } catch (err) {
      if (err instanceof ApiClientError && err.isConflict409) {
        setError(err);
        await loadAvailability(true);
      } else {
        setError(err instanceof Error ? err : 'Thanh toán thất bại');
      }
    } finally {
      setPaying(false);
    }
  }

  if (loadingPage) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center gap-2 text-sm text-slate-600">
        <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />
        <span>Đang tải chi tiết khách sạn & quỹ phòng...</span>
      </div>
    );
  }

  if (!hotel) {
    return (
      <div className="space-y-4">
        <ConflictAlertBanner error={error ?? 'Không tìm thấy khách sạn'} />
        <Link to="/search" className="inline-flex items-center gap-1.5 text-sm font-bold text-primary">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Quay lại tìm kiếm</span>
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/search"
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Quay lại danh sách khách sạn</span>
        </Link>

        {searchCacheMeta && (
          <CacheTelemetryBadge
            hit={searchCacheMeta.hit}
            redisEnabled={searchCacheMeta.redisEnabled}
          />
        )}
      </div>

      {error && (
        <ConflictAlertBanner
          error={error}
          onRefresh={() => void loadAvailability(true)}
          refreshing={refreshingAvail}
          autoRefreshedMessage={autoRefreshedMsg}
          onDismiss={() => setError(null)}
        />
      )}

      {/* Hotel Overview */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-700">
                {hotel.hotelCode}
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-800 border border-amber-200">
                <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" aria-hidden="true" />
                <span>{hotel.starRating} sao</span>
              </span>
              <span className="text-xs font-semibold text-slate-600">
                {hotel.location.name} ({hotel.location.code})
              </span>
            </div>
            <h1 className="text-2xl font-extrabold text-slate-900">{hotel.hotelName}</h1>
            <p className="flex items-center gap-1.5 text-sm text-slate-600">
              <MapPin className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>{hotel.address}</span>
            </p>
            {hotel.description && <p className="max-w-3xl text-sm text-slate-700">{hotel.description}</p>}
          </div>

          {hotel.defaultCancellationPolicy && (
            <div className="max-w-xs rounded-xl border border-blue-200 bg-blue-50/70 p-4 text-xs">
              <div className="flex items-center gap-1.5 font-bold text-primary">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>Chính sách hủy mặc định</span>
              </div>
              <p className="mt-1 font-semibold text-slate-900">
                {hotel.defaultCancellationPolicy.name}
              </p>
              <p className="mt-1 text-slate-600">
                Miễn phí trước{' '}
                <span className="font-mono font-bold">
                  {hotel.defaultCancellationPolicy.freeCancelHours}h
                </span>{' '}
                · Phạt trễ{' '}
                <span className="font-mono font-bold">
                  {hotel.defaultCancellationPolicy.penaltyPercent}%
                </span>
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Stay Dates Selector + Room Types + Sticky Booking Hold Panel */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="space-y-4 lg:col-span-8">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 flex-1">
                <div>
                  <label htmlFor="detail-checkin" className="mb-1 block text-xs font-bold text-slate-700">
                    Ngày nhận phòng
                  </label>
                  <input
                    id="detail-checkin"
                    type="date"
                    value={checkIn}
                    onChange={(e) => setCheckIn(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="detail-checkout" className="mb-1 block text-xs font-bold text-slate-700">
                    Ngày trả phòng
                  </label>
                  <input
                    id="detail-checkout"
                    type="date"
                    value={checkOut}
                    onChange={(e) => setCheckOut(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="detail-guests" className="mb-1 block text-xs font-bold text-slate-700">
                    Tổng số khách
                  </label>
                  <input
                    id="detail-guests"
                    type="number"
                    min={1}
                    max={50}
                    value={guestCount}
                    onChange={(e) => setGuestCount(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadAvailability(true)}
                disabled={refreshingAvail}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshingAvail ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Kiểm tra quỹ phòng mới nhất</span>
              </button>
            </div>

            <div className="space-y-3">
              {hotel.roomTypes.map((rt) => {
                const avail = availabilityByRoomType[rt.id];
                const availableCount = avail?.minAvailableRooms ?? 0;
                const currentQty = quantities[rt.id] ?? 0;
                const allowMaxForConflictDemo = Math.max(availableCount + 2, rt.totalRooms);
                return (
                  <div
                    key={rt.id}
                    className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 p-4"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <BedDouble className="h-4 w-4 text-primary" aria-hidden="true" />
                        <span className="font-mono text-xs font-bold text-primary">{rt.code}</span>
                        <h3 className="text-base font-bold text-slate-900">{rt.name}</h3>
                      </div>
                      {rt.description && <p className="text-xs text-slate-600">{rt.description}</p>}
                      <p className="text-xs text-slate-600">
                        Tối đa {rt.maxAdults} người lớn, {rt.maxChildren} trẻ em · Giá gốc{' '}
                        <span className="font-mono font-semibold text-slate-900">
                          {formatVnd(rt.basePrice)}
                        </span>
                        /đêm
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-4">
                      <div className="text-right">
                        <span
                          className={`inline-block rounded-full border px-2.5 py-0.5 font-mono text-xs font-bold ${
                            availableCount > 0
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-red-200 bg-red-50 text-red-700'
                          }`}
                        >
                          {availableCount > 0
                            ? `Còn ${availableCount} phòng trống`
                            : 'Hết quỹ phòng / Đã đóng'}
                        </span>
                        {avail && (
                          <p className="mt-1 font-mono text-xs font-bold text-slate-700 tabular-nums">
                            {formatVnd(avail.estimatedTotalAmount)} / 1 phòng
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-1">
                        <button
                          type="button"
                          aria-label={`Giảm số lượng ${rt.name}`}
                          onClick={() => adjustQty(rt.id, -1, allowMaxForConflictDemo)}
                          disabled={currentQty <= 0}
                          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-white text-slate-700 shadow-2xs hover:bg-slate-100 disabled:opacity-40"
                        >
                          <Minus className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <span className="w-8 text-center font-mono text-sm font-extrabold text-slate-900 tabular-nums">
                          {currentQty}
                        </span>
                        <button
                          type="button"
                          aria-label={`Tăng số lượng ${rt.name}`}
                          onClick={() => adjustQty(rt.id, 1, allowMaxForConflictDemo)}
                          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-white text-slate-700 shadow-2xs hover:bg-slate-100"
                        >
                          <Plus className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-xs text-slate-500">
              Mẹo demo bảo vệ đồ án: có thể chọn số lượng vượt quỹ phòng hoặc 2 tab cùng giữ phòng cuối để trình diễn lỗi <code className="font-mono font-semibold text-red-700">HTTP 409 P0002</code> và cơ chế tự làm mới quỹ phòng.
            </p>
          </div>

          {/* Guest Reviews */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-extrabold text-slate-900">
              Đánh giá từ khách đã hoàn tất lưu trú ({hotel.reviewCount})
            </h2>
            {hotel.reviews.length === 0 ? (
              <p className="mt-2 text-sm text-slate-600">Chưa có đánh giá nào cho khách sạn này.</p>
            ) : (
              <div className="mt-3 space-y-3">
                {hotel.reviews.map((rev) => (
                  <div key={rev.id} className="rounded-xl border border-slate-100 bg-slate-50 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-slate-900">{rev.customerName}</span>
                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 font-mono text-xs font-bold text-amber-800 border border-amber-200">
                        <Star className="h-3 w-3 fill-amber-500 text-amber-500" aria-hidden="true" />
                        <span>{rev.rating}/5</span>
                      </span>
                    </div>
                    {rev.comment && <p className="mt-1.5 text-sm text-slate-700">{rev.comment}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Booking Summary, Hold & Mock Payment */}
        <aside className="space-y-4 lg:col-span-4">
          <div className="sticky top-24 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-extrabold text-slate-900">Tóm tắt & Giữ chỗ nhiều phòng</h2>
            <p className="mt-1 text-xs text-slate-600">
              {formatDateVi(checkIn)} → {formatDateVi(checkOut)} · {guestCount} khách
            </p>

            <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
              {selectedItems.length === 0 ? (
                <p className="text-sm text-slate-500">Chưa chọn hạng phòng nào.</p>
              ) : (
                selectedItems.map((item) => {
                  const rt = hotel.roomTypes.find((r) => r.id === item.roomTypeId);
                  return (
                    <div key={item.roomTypeId} className="flex justify-between text-sm">
                      <span className="font-medium text-slate-700">
                        {rt?.name ?? item.roomTypeId} × {item.quantity}
                      </span>
                      <span className="font-mono text-xs font-semibold text-slate-900">
                        {rt?.code}
                      </span>
                    </div>
                  );
                })
              )}
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-slate-200 pt-3">
              <span className="text-sm font-bold text-slate-700">Tổng tạm tính</span>
              <span className="font-mono text-lg font-extrabold text-primary tabular-nums">
                {quoteLoading
                  ? 'Đang tính...'
                  : quote
                    ? formatVnd(quote.totalAmount)
                    : '0 ₫'}
              </span>
            </div>

            {user && user.role !== 'CUSTOMER' && (
              <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                Bạn đang đăng nhập vai trò <strong>{user.role}</strong>. Hãy chuyển sang <strong>CUSTOMER</strong> trên thanh Demo để thực hiện giữ chỗ.
              </p>
            )}

            <button
              type="button"
              disabled={selectedItems.length === 0 || holding || (Boolean(user) && user?.role !== 'CUSTOMER')}
              onClick={() => void handleHoldBooking()}
              className="mt-4 flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-cta px-4 py-3 text-sm font-bold text-white shadow-sm transition-colors duration-200 hover:bg-cta-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {holding ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              )}
              <span>
                {user ? 'Giữ chỗ 15 phút (sp_create_booking_hold)' : 'Đăng nhập để giữ chỗ'}
              </span>
            </button>

            {heldBooking && (
              <div className="mt-5 space-y-3 rounded-xl border border-blue-200 bg-blue-50/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs font-extrabold text-primary">
                    {heldBooking.bookingCode}
                  </span>
                  <StatusBadge status={paymentResult ? 'CONFIRMED' : heldBooking.status} />
                </div>

                {!paymentResult && (
                  <CountdownTimer holdExpiresAt={heldBooking.holdExpiresAt} />
                )}

                <p className="text-xs text-slate-700">
                  Tổng tiền khóa snapshot:{' '}
                  <strong className="font-mono text-slate-900 tabular-nums">
                    {formatVnd(heldBooking.totalAmount)}
                  </strong>
                </p>

                {!paymentResult ? (
                  <div className="space-y-2.5 border-t border-blue-200 pt-3">
                    <div>
                      <label htmlFor="hold-pay-method" className="mb-1 block text-xs font-bold text-slate-700">
                        Phương thức thanh toán mô phỏng
                      </label>
                      <select
                        id="hold-pay-method"
                        value={paymentMethod}
                        onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                      >
                        <option value="MOCK_CARD">Thẻ nội địa / Quốc tế (MOCK_CARD)</option>
                        <option value="MOCK_BANK_TRANSFER">Chuyển khoản QR (MOCK_BANK_TRANSFER)</option>
                        <option value="MOCK_WALLET">Ví điện tử (MOCK_WALLET)</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="hold-idem-key" className="mb-1 block text-xs font-bold text-slate-700">
                        Idempotency-Key (chống trừ tiền 2 lần)
                      </label>
                      <input
                        id="hold-idem-key"
                        type="text"
                        value={idempotencyKey}
                        onChange={(e) => setIdempotencyKey(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[11px]"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={paying}
                      onClick={() => void handlePayHeldBooking()}
                      className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-white hover:bg-primary-hover disabled:opacity-60"
                    >
                      {paying ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <CreditCard className="h-4 w-4" aria-hidden="true" />
                      )}
                      <span>Thanh toán ngay (sp_confirm_booking_payment)</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2 border-t border-emerald-200 pt-2 text-xs text-emerald-900">
                    <p className="font-bold">
                      Thanh toán thành công! Mã giao dịch #{paymentResult.paymentId}
                    </p>
                    <Link
                      to="/bookings"
                      className="inline-flex items-center gap-1 font-bold text-primary underline"
                    >
                      Xem trong Đơn của tôi
                    </Link>
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
