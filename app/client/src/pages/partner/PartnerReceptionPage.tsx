import {
  Ban,
  CalendarClock,
  CheckCircle2,
  DoorClosed,
  KeyRound,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ApiClientError } from '../../api/client.ts';
import { api } from '../../api/endpoints.ts';
import type {
  BookingDetailDto,
  BookingListItemDto,
  BookingStatus,
  HotelManagementDto,
  RoomDto,
  TodayCheckinItemDto,
} from '../../api/types.ts';
import { ConflictAlertBanner } from '../../components/ConflictAlertBanner.tsx';
import { StatusBadge } from '../../components/StatusBadge.tsx';
import { formatDateVi, formatVnd, toIsoDate } from '../../lib/format.ts';

type ReceptionTab = 'all_bookings' | 'today_q16';

export function PartnerReceptionPage() {
  const [tab, setTab] = useState<ReceptionTab>('all_bookings');
  const [hotels, setHotels] = useState<HotelManagementDto[]>([]);
  const [hotelId, setHotelId] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'' | BookingStatus>('');
  const [q16Date, setQ16Date] = useState<string>(() => toIsoDate(0));

  const [bookings, setBookings] = useState<BookingListItemDto[]>([]);
  const [todayItems, setTodayItems] = useState<TodayCheckinItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | string | null>(null);
  const [autoRefreshedMsg, setAutoRefreshedMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Check-in Modal State
  const [checkinDetail, setCheckinDetail] = useState<BookingDetailDto | null>(null);
  const [availByRoomType, setAvailByRoomType] = useState<Record<string, RoomDto[]>>({});
  const [allRoomsByType, setAllRoomsByType] = useState<Record<string, RoomDto[]>>({});
  const [selectedRoomByLine, setSelectedRoomByLine] = useState<Record<number, string>>({});
  const [includeBusyForGistDemo, setIncludeBusyForGistDemo] = useState(false);
  const [loadingCheckinModal, setLoadingCheckinModal] = useState(false);

  const loadReceptionData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [allRes, todayRes] = await Promise.all([
        api.getPartnerBookings({
          hotelId: hotelId || undefined,
          status: statusFilter || undefined,
          page: 1,
          pageSize: 50,
        }),
        api.getPartnerTodayCheckins({
          hotelId: hotelId || undefined,
          date: q16Date || undefined,
        }),
      ]);
      setBookings(allRes.items);
      setTodayItems(todayRes.items);
    } catch (err) {
      setError(err instanceof Error ? err : 'Không tải được dữ liệu lễ tân');
    } finally {
      setLoading(false);
    }
  }, [hotelId, statusFilter, q16Date]);

  useEffect(() => {
    void api
      .getPartnerHotels()
      .then((res) => setHotels(res.items))
      .catch(() => {
        // Non-blocking
      });
  }, []);

  useEffect(() => {
    void loadReceptionData();
  }, [loadReceptionData]);

  const loadCheckinRoomChoices = useCallback(
    async (detail: BookingDetailDto, loadAllToo: boolean) => {
      const uniqueRoomTypeIds = Array.from(new Set(detail.items.map((it) => it.roomTypeId)));
      const q19Results = await Promise.all(
        uniqueRoomTypeIds.map(async (rtId) => {
          const res = await api.getAvailableRoomsQ19(rtId, {
            checkIn: detail.checkInDate,
            checkOut: detail.checkOutDate,
          });
          return [rtId, res.items] as const;
        }),
      );
      const q19Map: Record<string, RoomDto[]> = {};
      for (const [rtId, list] of q19Results) {
        q19Map[rtId] = list;
      }
      setAvailByRoomType(q19Map);

      if (loadAllToo) {
        const allRes = await Promise.all(
          uniqueRoomTypeIds.map(async (rtId) => {
            const res = await api.getPartnerRooms(rtId);
            return [rtId, res.items] as const;
          }),
        );
        const allMap: Record<string, RoomDto[]> = {};
        for (const [rtId, list] of allRes) {
          allMap[rtId] = list;
        }
        setAllRoomsByType(allMap);
      }

      // Auto-suggest distinct Q19 rooms across lines
      const used = new Set<string>();
      const defaults: Record<number, string> = {};
      for (const item of detail.items) {
        const candidates = q19Map[item.roomTypeId] ?? [];
        const pick = candidates.find((r) => !used.has(r.id)) ?? candidates[0];
        if (pick) {
          defaults[item.lineNo] = pick.id;
          used.add(pick.id);
        }
      }
      setSelectedRoomByLine(defaults);
    },
    [],
  );

  async function openCheckinModal(bookingId: string) {
    setLoadingCheckinModal(true);
    setError(null);
    setAutoRefreshedMsg(null);
    setIncludeBusyForGistDemo(false);
    setAllRoomsByType({});
    try {
      const detail = await api.getBookingDetail(bookingId);
      setCheckinDetail(detail);
      await loadCheckinRoomChoices(detail, false);
    } catch (err) {
      setError(err instanceof Error ? err : 'Không tải được chi tiết đơn check-in');
    } finally {
      setLoadingCheckinModal(false);
    }
  }

  async function handleToggleGistDemo(checked: boolean) {
    setIncludeBusyForGistDemo(checked);
    if (checkinDetail && checked) {
      const missingType = checkinDetail.items.some(
        (it) => !(it.roomTypeId in allRoomsByType),
      );
      if (missingType) {
        await loadCheckinRoomChoices(checkinDetail, true);
      }
    }
  }

  async function handleConfirmCheckIn() {
    if (!checkinDetail) return;
    const roomIds = checkinDetail.items
      .map((item) => selectedRoomByLine[item.lineNo])
      .filter((id): id is string => Boolean(id));

    if (roomIds.length !== checkinDetail.items.length) {
      setError('Vui lòng chọn đủ phòng vật lý cho từng dòng hạng phòng trong đơn.');
      return;
    }

    setBusy(true);
    setError(null);
    setAutoRefreshedMsg(null);
    setNotice(null);
    try {
      const res = await api.checkInBooking(checkinDetail.id, roomIds);
      setNotice(
        `Check-in thành công đơn ${checkinDetail.bookingCode} (đã gán ${res.assignedRoomIds.length} phòng vật lý).`,
      );
      setCheckinDetail(null);
      await loadReceptionData();
    } catch (err) {
      if (err instanceof ApiClientError && err.isConflict409) {
        setError(err);
        await loadCheckinRoomChoices(checkinDetail, includeBusyForGistDemo);
        setAutoRefreshedMsg(
          'Danh sách phòng trống Q19 vừa được làm mới từ PostgreSQL để tránh trùng lịch GiST.',
        );
      } else {
        setError(err instanceof Error ? err : 'Check-in thất bại');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckOut(bookingId: string, bookingCode: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.checkOutBooking(bookingId);
      setNotice(`Đã Check-out hoàn tất đơn ${bookingCode} và mở đánh giá cho khách.`);
      await loadReceptionData();
    } catch (err) {
      setError(err instanceof Error ? err : 'Check-out thất bại');
    } finally {
      setBusy(false);
    }
  }

  async function handlePartnerCancel(bookingId: string, bookingCode: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.cancelBooking(
        bookingId,
        'Đối tác xử lý hủy theo yêu cầu lễ tân',
        `partner-cancel-${bookingId}-${Date.now()}`,
      );
      setNotice(`Đã hủy đơn ${bookingCode}. Hoàn tiền: ${formatVnd(res.refundAmount)}.`);
      await loadReceptionData();
    } catch (err) {
      setError(err instanceof Error ? err : 'Hủy đơn thất bại');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header & Tabs */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900">
              Lễ tân Vận hành · Check-in / Check-out
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Gán phòng vật lý theo <code className="font-mono text-xs">Q19</code> qua thủ tục{' '}
              <code className="font-mono text-xs">sp_check_in_booking</code> (ràng buộc{' '}
              <code className="font-mono text-xs">EXCLUDE USING GiST 23P01</code>) & trả phòng{' '}
              <code className="font-mono text-xs">sp_check_out_booking</code>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('all_bookings')}
              className={`cursor-pointer rounded-xl px-4 py-2 text-xs font-bold ${
                tab === 'all_bookings'
                  ? 'bg-primary text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Tất cả đơn lưu trú
            </button>
            <button
              type="button"
              onClick={() => setTab('today_q16')}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold ${
                tab === 'today_q16'
                  ? 'bg-primary text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Check-in theo ngày (Q16)</span>
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-slate-100 pt-4">
          <div>
            <label htmlFor="rec-hotel" className="mb-1 block text-xs font-bold text-slate-700">
              Khách sạn
            </label>
            <select
              id="rec-hotel"
              value={hotelId}
              onChange={(e) => setHotelId(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
            >
              <option value="">Tất cả khách sạn</option>
              {hotels.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.code} — {h.name}
                </option>
              ))}
            </select>
          </div>

          {tab === 'all_bookings' ? (
            <div>
              <label htmlFor="rec-status" className="mb-1 block text-xs font-bold text-slate-700">
                Trạng thái đơn
              </label>
              <select
                id="rec-status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as '' | BookingStatus)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
              >
                <option value="">Tất cả trạng thái</option>
                <option value="CONFIRMED">CONFIRMED (Chờ Check-in)</option>
                <option value="CHECKED_IN">CHECKED_IN (Đang lưu trú)</option>
                <option value="COMPLETED">COMPLETED (Đã trả phòng)</option>
                <option value="HOLD">HOLD (Đang giữ chỗ)</option>
                <option value="CANCELLED">CANCELLED (Đã hủy)</option>
              </select>
            </div>
          ) : (
            <div>
              <label htmlFor="rec-q16-date" className="mb-1 block text-xs font-bold text-slate-700">
                Ngày nhận phòng (Q16)
              </label>
              <input
                id="rec-q16-date"
                type="date"
                value={q16Date}
                onChange={(e) => setQ16Date(e.target.value)}
                className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          )}

          <button
            type="button"
            onClick={() => void loadReceptionData()}
            disabled={loading}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Làm mới</span>
          </button>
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
          onRefresh={() => {
            if (checkinDetail) {
              void loadCheckinRoomChoices(checkinDetail, includeBusyForGistDemo);
            } else {
              void loadReceptionData();
            }
          }}
          autoRefreshedMessage={autoRefreshedMsg}
          onDismiss={() => setError(null)}
        />
      )}

      {/* Check-in Room Assignment Panel */}
      {checkinDetail && (
        <section className="rounded-2xl border-2 border-primary bg-white p-5 shadow-md">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <KeyRound className="h-5 w-5 text-primary" aria-hidden="true" />
                <h2 className="text-lg font-extrabold text-slate-900">
                  Gán phòng Check-in cho đơn{' '}
                  <span className="font-mono text-primary">{checkinDetail.bookingCode}</span>
                </h2>
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Khách: <strong>{checkinDetail.customer.fullName}</strong> ·{' '}
                {formatDateVi(checkinDetail.checkInDate)} → {formatDateVi(checkinDetail.checkOutDate)}
              </p>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900">
              <input
                type="checkbox"
                checked={includeBusyForGistDemo}
                onChange={(e) => void handleToggleGistDemo(e.target.checked)}
              />
              <span>Hiện tất cả phòng (demo xung đột 409 P0002 / 23P01 GiST khi chọn phòng bận hoặc trùng lịch)</span>
            </label>
          </div>

          {loadingCheckinModal ? (
            <div className="flex items-center gap-2 py-6 text-xs text-slate-600">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Đang tải danh sách phòng khả dụng Q19...</span>
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              {checkinDetail.items.map((item) => {
                const list = includeBusyForGistDemo
                  ? (allRoomsByType[item.roomTypeId] ?? availByRoomType[item.roomTypeId] ?? [])
                  : (availByRoomType[item.roomTypeId] ?? []);
                return (
                  <div
                    key={item.lineNo}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5"
                  >
                    <div>
                      <span className="font-mono text-xs font-bold text-primary">
                        Dòng #{item.lineNo} · {item.roomTypeCode}
                      </span>
                      <p className="text-sm font-bold text-slate-900">{item.roomTypeName}</p>
                    </div>
                    <div className="min-w-64">
                      <label htmlFor={`assign-line-${item.lineNo}`} className="sr-only">
                        Chọn phòng vật lý dòng {item.lineNo}
                      </label>
                      <select
                        id={`assign-line-${item.lineNo}`}
                        value={selectedRoomByLine[item.lineNo] ?? ''}
                        onChange={(e) =>
                          setSelectedRoomByLine((prev) => ({
                            ...prev,
                            [item.lineNo]: e.target.value,
                          }))
                        }
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs font-semibold"
                      >
                        <option value="">-- Chọn số phòng vật lý --</option>
                        {list.map((room) => (
                          <option key={room.id} value={room.id}>
                            Phòng {room.roomNumber} (Tầng {room.floor ?? '—'}) · {room.status}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              })}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCheckinDetail(null)}
                  className="cursor-pointer rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700"
                >
                  Đóng
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConfirmCheckIn()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-primary px-5 py-2 text-xs font-bold text-white hover:bg-primary-hover disabled:opacity-60"
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>Xác nhận Check-in (sp_check_in_booking)</span>
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Bookings Table */}
      {loading ? (
        <div className="flex min-h-[25vh] items-center justify-center gap-2 text-sm text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />
          <span>Đang tải danh sách đơn...</span>
        </div>
      ) : tab === 'today_q16' ? (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 font-bold text-slate-600">
              <tr>
                <th className="px-4 py-3">Mã đơn</th>
                <th className="px-4 py-3">Khách sạn</th>
                <th className="px-4 py-3">Khách hàng</th>
                <th className="px-4 py-3">Ngày lưu trú</th>
                <th className="px-4 py-3">Số phòng</th>
                <th className="px-4 py-3 text-right">Tổng tiền</th>
                <th className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {todayItems.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Không có khách nào dự kiến check-in ngày {formatDateVi(q16Date)}.
                  </td>
                </tr>
              ) : (
                todayItems.map((row) => (
                  <tr key={row.bookingId} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono font-bold text-primary">{row.bookingCode}</td>
                    <td className="px-4 py-3 font-semibold">{row.hotelCode} · {row.hotelName}</td>
                    <td className="px-4 py-3">{row.customerName}</td>
                    <td className="px-4 py-3 font-mono">
                      {formatDateVi(row.checkInDate)} → {formatDateVi(row.checkOutDate)}
                    </td>
                    <td className="px-4 py-3 font-mono">{row.roomsNeeded}</td>
                    <td className="px-4 py-3 text-right font-mono font-bold tabular-nums">
                      {formatVnd(row.totalAmount)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void openCheckinModal(row.bookingId)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-white hover:bg-primary-hover"
                      >
                        <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Check-in</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="space-y-3">
          {bookings.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
              Chưa có đơn lưu trú nào khớp bộ lọc.
            </div>
          ) : (
            bookings.map((b) => (
              <div
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-extrabold text-primary">
                      {b.bookingCode}
                    </span>
                    <StatusBadge status={b.status} />
                    <span className="text-xs font-semibold text-slate-600">
                      {b.hotel.code} · {b.hotel.name}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700">
                    Khách: <strong>{b.customer?.fullName ?? '—'}</strong> ({b.customer?.email ?? '—'}) ·{' '}
                    <span className="font-mono">
                      {formatDateVi(b.checkInDate)} → {formatDateVi(b.checkOutDate)}
                    </span>
                  </p>
                  <p className="text-xs text-slate-600">
                    Hạng phòng:{' '}
                    {b.items
                      .map((it) =>
                        it.assignedRoom
                          ? `${it.roomTypeCode} (Phòng ${it.assignedRoom.roomNumber})`
                          : `${it.roomTypeCode} ×${it.quantity}`,
                      )
                      .join(', ')}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-mono text-base font-extrabold text-slate-900 tabular-nums">
                    {formatVnd(b.totalAmount)}
                  </span>

                  {b.status === 'CONFIRMED' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void openCheckinModal(b.id)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-bold text-white hover:bg-primary-hover"
                    >
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Check-in & gán phòng</span>
                    </button>
                  )}

                  {b.status === 'CHECKED_IN' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleCheckOut(b.id, b.bookingCode)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                    >
                      <DoorClosed className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Check-out (sp_check_out_booking)</span>
                    </button>
                  )}

                  {['HOLD', 'PENDING_PAYMENT', 'CONFIRMED'].includes(b.status) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handlePartnerCancel(b.id, b.bookingCode)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-100"
                    >
                      <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Hủy đơn</span>
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
