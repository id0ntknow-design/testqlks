import {
  BedDouble,
  Building2,
  CalendarCog,
  Hotel,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiClientError } from '../../api/client.ts';
import { api } from '../../api/endpoints.ts';
import type {
  AmenityDto,
  CancellationPolicyDto,
  HotelManagementDto,
  LocationTreeNode,
  RoomDto,
  RoomInventoryDto,
  RoomStatus,
  RoomTypeDto,
} from '../../api/types.ts';
import { ConflictAlertBanner } from '../../components/ConflictAlertBanner.tsx';
import { StatusBadge } from '../../components/StatusBadge.tsx';
import { useAuth } from '../../context/AuthContext.tsx';
import { formatDateVi, formatVnd, toIsoDate } from '../../lib/format.ts';

function flattenLocations(
  nodes: LocationTreeNode[],
  depth = 0,
): Array<{ id: string; label: string }> {
  const out: Array<{ id: string; label: string }> = [];
  for (const node of nodes) {
    out.push({ id: node.id, label: `${'— '.repeat(depth)}${node.name} (${node.code})` });
    if (node.children.length > 0) {
      out.push(...flattenLocations(node.children, depth + 1));
    }
  }
  return out;
}

type PartnerSubTab = 'inventory' | 'room_types' | 'rooms' | 'policies';

export function PartnerHotelsPage() {
  const { user, refreshMe } = useAuth();
  const [hotels, setHotels] = useState<HotelManagementDto[]>([]);
  const [selectedHotelId, setSelectedHotelId] = useState<string>('');
  const [locations, setLocations] = useState<Array<{ id: string; label: string }>>([]);
  const [amenities, setAmenities] = useState<AmenityDto[]>([]);
  const [subTab, setSubTab] = useState<PartnerSubTab>('inventory');

  // Selected hotel details
  const [policies, setPolicies] = useState<CancellationPolicyDto[]>([]);
  const [roomTypes, setRoomTypes] = useState<RoomTypeDto[]>([]);
  const [selectedRoomTypeId, setSelectedRoomTypeId] = useState<string>('');
  const [rooms, setRooms] = useState<RoomDto[]>([]);
  const [inventory, setInventory] = useState<RoomInventoryDto[]>([]);
  const [invFrom, setInvFrom] = useState(() => toIsoDate(0));
  const [invTo, setInvTo] = useState(() => toIsoDate(14));

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | string | null>(null);
  const [autoRefreshedMsg, setAutoRefreshedMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // KYC form
  const [showKycForm, setShowKycForm] = useState(false);
  const [businessName, setBusinessName] = useState(user?.partnerProfile?.businessName ?? '');
  const [taxCode, setTaxCode] = useState(user?.partnerProfile?.taxCode ?? '');
  const [contactPhone, setContactPhone] = useState(user?.partnerProfile?.contactPhone ?? '');

  useEffect(() => {
    setBusinessName(user?.partnerProfile?.businessName ?? '');
    setTaxCode(user?.partnerProfile?.taxCode ?? '');
    setContactPhone(user?.partnerProfile?.contactPhone ?? '');
  }, [user]);

  // Create Hotel form
  const [showCreateHotel, setShowCreateHotel] = useState(false);
  const [hotelCode, setHotelCode] = useState('');
  const [hotelName, setHotelName] = useState('');
  const [hotelAddress, setHotelAddress] = useState('');
  const [hotelLocationId, setHotelLocationId] = useState('');
  const [hotelStars, setHotelStars] = useState(4);
  const [hotelAmenityIds, setHotelAmenityIds] = useState<string[]>([]);

  // Create Policy form
  const [policyName, setPolicyName] = useState('');
  const [freeCancelHours, setFreeCancelHours] = useState(24);
  const [penaltyPercent, setPenaltyPercent] = useState(25);

  // Create Room Type form
  const [rtCode, setRtCode] = useState('');
  const [rtName, setRtName] = useState('');
  const [rtBasePrice, setRtBasePrice] = useState(1200000);
  const [rtTotalRooms, setRtTotalRooms] = useState(5);

  // Create Room form
  const [roomNumber, setRoomNumber] = useState('');
  const [roomFloor, setRoomFloor] = useState('2');

  // Bulk Inventory form
  const [bulkFrom, setBulkFrom] = useState(() => toIsoDate(1));
  const [bulkTo, setBulkTo] = useState(() => toIsoDate(7));
  const [bulkAllotment, setBulkAllotment] = useState(5);
  const [bulkPrice, setBulkPrice] = useState(1200000);
  const [bulkClosed, setBulkClosed] = useState(false);

  const loadHotelsAndCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const [hotelsRes, locRes, amRes] = await Promise.all([
        api.getPartnerHotels(),
        api.getLocationsTree(),
        api.getAmenities(),
      ]);
      setHotels(hotelsRes.items);
      const flat = flattenLocations(locRes.items);
      setLocations(flat);
      if (flat.length > 0) {
        setHotelLocationId((prev) => prev || flat[flat.length - 1]!.id);
      }
      setAmenities(amRes.items);
      if (hotelsRes.items.length > 0) {
        setSelectedHotelId((prev) =>
          prev && hotelsRes.items.some((h) => h.id === prev) ? prev : hotelsRes.items[0]!.id,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err : 'Không tải được dữ liệu đối tác');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadHotelChildren = useCallback(async () => {
    if (!selectedHotelId) return;
    try {
      const [polRes, rtRes] = await Promise.all([
        api.getHotelPolicies(selectedHotelId),
        api.getPartnerRoomTypes(selectedHotelId),
      ]);
      setPolicies(polRes.items);
      setRoomTypes(rtRes.items);
      if (
        rtRes.items.length > 0 &&
        !rtRes.items.some((r) => r.id === selectedRoomTypeId)
      ) {
        setSelectedRoomTypeId(rtRes.items[0]!.id);
      } else if (rtRes.items.length === 0) {
        setSelectedRoomTypeId('');
      }
    } catch (err) {
      setError(err instanceof Error ? err : 'Không tải được hạng phòng & chính sách');
    }
  }, [selectedHotelId, selectedRoomTypeId]);

  const loadRoomTypeDetails = useCallback(async () => {
    if (!selectedRoomTypeId) {
      setRooms([]);
      setInventory([]);
      return;
    }
    try {
      const [roomsRes, invRes] = await Promise.all([
        api.getPartnerRooms(selectedRoomTypeId),
        api.getRoomInventory(selectedRoomTypeId, { from: invFrom, to: invTo }),
      ]);
      setRooms(roomsRes.items);
      setInventory(invRes.items);
    } catch (err) {
      setError(err instanceof Error ? err : 'Không tải được phòng vật lý / quỹ phòng');
    }
  }, [selectedRoomTypeId, invFrom, invTo]);

  useEffect(() => {
    void loadHotelsAndCatalog();
  }, [loadHotelsAndCatalog]);

  useEffect(() => {
    void loadHotelChildren();
  }, [loadHotelChildren]);

  useEffect(() => {
    void loadRoomTypeDetails();
  }, [loadRoomTypeDetails]);

  async function handleSaveKyc(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.upsertPartnerProfile({
        businessName: businessName.trim(),
        taxCode: taxCode.trim(),
        contactPhone: contactPhone.trim(),
      });
      await refreshMe();
      setShowKycForm(false);
      setNotice('Đã lưu hồ sơ doanh nghiệp KYC.');
    } catch (err) {
      setError(err instanceof Error ? err : 'Lưu hồ sơ đối tác thất bại');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateHotel(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await api.createPartnerHotel({
        locationId: hotelLocationId,
        code: hotelCode.trim().toUpperCase(),
        name: hotelName.trim(),
        address: hotelAddress.trim(),
        starRating: hotelStars,
        amenityIds: hotelAmenityIds,
      });
      setHotelCode('');
      setHotelName('');
      setHotelAddress('');
      setShowCreateHotel(false);
      setNotice(`Đã đăng ký khách sạn ${created.code} (PENDING chờ Admin duyệt).`);
      await loadHotelsAndCatalog();
      setSelectedHotelId(created.id);
    } catch (err) {
      setError(err instanceof ApiClientError || err instanceof Error ? err : 'Tạo khách sạn thất bại');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreatePolicy(e: FormEvent) {
    e.preventDefault();
    if (!selectedHotelId) return;
    setBusy(true);
    setError(null);
    try {
      await api.createHotelPolicy(selectedHotelId, {
        name: policyName.trim(),
        freeCancelHours,
        penaltyPercent,
        isDefault: policies.length === 0,
      });
      setPolicyName('');
      await loadHotelChildren();
    } catch (err) {
      setError(err instanceof Error ? err : 'Tạo chính sách thất bại');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateRoomType(e: FormEvent) {
    e.preventDefault();
    if (!selectedHotelId) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api.createPartnerRoomType(selectedHotelId, {
        code: rtCode.trim().toUpperCase(),
        name: rtName.trim(),
        maxAdults: 2,
        maxChildren: 1,
        basePrice: rtBasePrice,
        totalRooms: rtTotalRooms,
      });
      setRtCode('');
      setRtName('');
      await loadHotelChildren();
      setSelectedRoomTypeId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err : 'Tạo hạng phòng thất bại');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateRoom(e: FormEvent) {
    e.preventDefault();
    if (!selectedRoomTypeId) return;
    setBusy(true);
    setError(null);
    try {
      await api.createPartnerRoom(selectedRoomTypeId, {
        roomNumber: roomNumber.trim(),
        floor: roomFloor ? Number(roomFloor) : null,
        status: 'AVAILABLE',
      });
      setRoomNumber('');
      await loadRoomTypeDetails();
    } catch (err) {
      setError(err instanceof Error ? err : 'Tạo phòng vật lý thất bại');
    } finally {
      setBusy(false);
    }
  }

  async function handleRoomStatusChange(roomId: string, status: RoomStatus) {
    if (!selectedRoomTypeId) return;
    setBusy(true);
    setError(null);
    try {
      await api.updatePartnerRoom(selectedRoomTypeId, roomId, { status });
      await loadRoomTypeDetails();
    } catch (err) {
      setError(err instanceof Error ? err : 'Cập nhật trạng thái phòng thất bại');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteRoom(roomId: string) {
    if (!selectedRoomTypeId) return;
    setBusy(true);
    setError(null);
    try {
      await api.deletePartnerRoom(selectedRoomTypeId, roomId);
      setNotice('Đã xóa phòng vật lý chưa phát sinh đơn.');
      await loadRoomTypeDetails();
    } catch (err) {
      setError(err instanceof Error ? err : 'Không thể xóa phòng');
    } finally {
      setBusy(false);
    }
  }

  async function handleBulkInventory(e: FormEvent) {
    e.preventDefault();
    if (!selectedRoomTypeId) return;
    setBusy(true);
    setError(null);
    setAutoRefreshedMsg(null);
    setNotice(null);
    try {
      await api.upsertRoomInventory(selectedRoomTypeId, {
        from: bulkFrom,
        to: bulkTo,
        totalAllotment: bulkAllotment,
        nightlyPrice: bulkPrice,
        isClosed: bulkClosed,
      });
      setNotice(`Đã cập nhật quỹ phòng ${bulkFrom} → ${bulkTo}.`);
      await loadRoomTypeDetails();
    } catch (err) {
      if (err instanceof ApiClientError && err.isConflict409) {
        setError(err);
        await loadRoomTypeDetails();
        setAutoRefreshedMsg('Lịch quỹ phòng đã được làm mới tự động.');
      } else {
        setError(err instanceof Error ? err : 'Cập nhật quỹ phòng thất bại');
      }
    } finally {
      setBusy(false);
    }
  }

  const selectedHotel = hotels.find((h) => h.id === selectedHotelId) ?? null;

  return (
    <div className="space-y-6">
      {/* Header + KYC Status */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900">
              Quản lý Khách sạn, Hạng phòng & Quỹ phòng
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Quản lý tài sản lưu trú sở hữu (<code className="font-mono text-xs">BR01</code>), cập nhật giá/quỹ từng ngày (<code className="font-mono text-xs">BR06</code> chống hạ thấp dưới số đã giữ).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowKycForm((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
            >
              <Building2 className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>
                KYC: {user?.partnerProfile?.kycStatus ?? 'CHƯA KHAI BÁO'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setShowCreateHotel((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-white hover:bg-primary-hover"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Đăng ký khách sạn mới</span>
            </button>
          </div>
        </div>

        {showKycForm && (
          <form onSubmit={(e) => void handleSaveKyc(e)} className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-4">
            <input
              type="text"
              required
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              placeholder="Tên công ty / hộ kinh doanh"
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs sm:col-span-2"
            />
            <input
              type="text"
              required
              value={taxCode}
              onChange={(e) => setTaxCode(e.target.value)}
              placeholder="Mã số thuế"
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
            <div className="flex gap-2">
              <input
                type="text"
                required
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                placeholder="SĐT liên hệ"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="shrink-0 cursor-pointer rounded-xl bg-cta px-3.5 py-2 text-xs font-bold text-white"
              >
                Lưu KYC
              </button>
            </div>
          </form>
        )}

        {showCreateHotel && (
          <form onSubmit={(e) => void handleCreateHotel(e)} className="mt-4 space-y-3 border-t border-slate-100 pt-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
              <input
                type="text"
                required
                value={hotelCode}
                onChange={(e) => setHotelCode(e.target.value)}
                placeholder="Mã KS (VD: HTL-HN-99)"
                className="rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs"
              />
              <input
                type="text"
                required
                value={hotelName}
                onChange={(e) => setHotelName(e.target.value)}
                placeholder="Tên khách sạn"
                className="rounded-xl border border-slate-300 px-3 py-2 text-xs sm:col-span-2"
              />
              <select
                value={hotelLocationId}
                onChange={(e) => setHotelLocationId(e.target.value)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </select>
              <select
                value={hotelStars}
                onChange={(e) => setHotelStars(Number(e.target.value))}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                {[1, 2, 3, 4, 5].map((s) => (
                  <option key={s} value={s}>
                    {s} sao
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="text"
                required
                value={hotelAddress}
                onChange={(e) => setHotelAddress(e.target.value)}
                placeholder="Địa chỉ đầy đủ"
                className="min-w-64 flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
              <div className="flex flex-wrap gap-1.5">
                {amenities.slice(0, 6).map((a) => {
                  const checked = hotelAmenityIds.includes(a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() =>
                        setHotelAmenityIds((prev) =>
                          checked ? prev.filter((x) => x !== a.id) : [...prev, a.id],
                        )
                      }
                      className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                        checked
                          ? 'border-primary bg-primary text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700'
                      }`}
                    >
                      {a.name}
                    </button>
                  );
                })}
              </div>
              <button
                type="submit"
                disabled={busy}
                className="cursor-pointer rounded-xl bg-cta px-4 py-2 text-xs font-bold text-white"
              >
                Gửi đăng ký (PENDING)
              </button>
            </div>
          </form>
        )}
      </section>

      {notice && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">
          {notice}
        </div>
      )}

      {error && (
        <ConflictAlertBanner
          error={error}
          onRefresh={() => void loadRoomTypeDetails()}
          autoRefreshedMessage={autoRefreshedMsg}
          onDismiss={() => setError(null)}
        />
      )}

      {loading ? (
        <div className="flex min-h-[25vh] items-center justify-center gap-2 text-sm text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />
          <span>Đang tải danh sách khách sạn đối tác...</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Hotel Sidebar */}
          <aside className="space-y-3 lg:col-span-4">
            {hotels.map((h) => {
              const active = h.id === selectedHotelId;
              return (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => setSelectedHotelId(h.id)}
                  className={`w-full cursor-pointer rounded-2xl border p-4 text-left transition-colors ${
                    active
                      ? 'border-primary bg-blue-50/70 shadow-sm'
                      : 'border-slate-200 bg-white hover:border-blue-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-extrabold text-primary">{h.code}</span>
                    <StatusBadge status={h.approvalStatus} />
                  </div>
                  <p className="mt-1.5 text-sm font-bold text-slate-900">{h.name}</p>
                  <p className="mt-0.5 text-xs text-slate-600">{h.location.name} · {h.starRating} sao</p>
                </button>
              );
            })}
          </aside>

          {/* Hotel Management Detail Panel */}
          <section className="space-y-4 lg:col-span-8">
            {selectedHotel ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <Hotel className="h-5 w-5 text-primary" aria-hidden="true" />
                      <h2 className="text-lg font-extrabold text-slate-900">{selectedHotel.name}</h2>
                    </div>
                    <p className="text-xs text-slate-600">{selectedHotel.address}</p>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: 'inventory', label: 'Quỹ phòng & Giá ngày', Icon: CalendarCog },
                        { id: 'room_types', label: 'Hạng phòng', Icon: BedDouble },
                        { id: 'rooms', label: 'Phòng vật lý', Icon: Hotel },
                        { id: 'policies', label: 'Chính sách hủy', Icon: ShieldCheck },
                      ] as const
                    ).map(({ id, label, Icon }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setSubTab(id)}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold ${
                          subTab === id
                            ? 'bg-primary text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Room Type Selector shared between Inventory and Rooms */}
                {(subTab === 'inventory' || subTab === 'rooms') && (
                  <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 p-3 border border-slate-200">
                    <label htmlFor="partner-rt-select" className="text-xs font-bold text-slate-700">
                      Hạng phòng đang chọn:
                    </label>
                    <select
                      id="partner-rt-select"
                      value={selectedRoomTypeId}
                      onChange={(e) => setSelectedRoomTypeId(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
                    >
                      {roomTypes.map((rt) => (
                        <option key={rt.id} value={rt.id}>
                          {rt.code} — {rt.name} ({formatVnd(rt.basePrice)})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {subTab === 'inventory' && (
                  <div className="space-y-4">
                    <form
                      onSubmit={(e) => void handleBulkInventory(e)}
                      className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-6"
                    >
                      <div>
                        <label htmlFor="inv-from" className="mb-1 block text-[11px] font-bold text-slate-600">
                          Từ ngày
                        </label>
                        <input
                          id="inv-from"
                          type="date"
                          required
                          value={bulkFrom}
                          onChange={(e) => setBulkFrom(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label htmlFor="inv-to" className="mb-1 block text-[11px] font-bold text-slate-600">
                          Đến ngày
                        </label>
                        <input
                          id="inv-to"
                          type="date"
                          required
                          value={bulkTo}
                          onChange={(e) => setBulkTo(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label htmlFor="inv-allot" className="mb-1 block text-[11px] font-bold text-slate-600">
                          Tổng quỹ (BR06)
                        </label>
                        <input
                          id="inv-allot"
                          type="number"
                          min={0}
                          required
                          value={bulkAllotment}
                          onChange={(e) => setBulkAllotment(Number(e.target.value))}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label htmlFor="inv-price" className="mb-1 block text-[11px] font-bold text-slate-600">
                          Giá / đêm (VND)
                        </label>
                        <input
                          id="inv-price"
                          type="number"
                          min={0}
                          step={50000}
                          required
                          value={bulkPrice}
                          onChange={(e) => setBulkPrice(Number(e.target.value))}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                        />
                      </div>
                      <label className="flex items-center gap-2 pt-5 text-xs font-semibold text-slate-700">
                        <input
                          type="checkbox"
                          checked={bulkClosed}
                          onChange={(e) => setBulkClosed(e.target.checked)}
                        />
                        <span>Đóng bán</span>
                      </label>
                      <div className="flex items-end">
                        <button
                          type="submit"
                          disabled={busy || !selectedRoomTypeId}
                          className="w-full cursor-pointer rounded-xl bg-cta px-3 py-2 text-xs font-bold text-white hover:bg-cta-hover"
                        >
                          Lưu hàng loạt
                        </button>
                      </div>
                    </form>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span>Xem lịch từ</span>
                        <input
                          type="date"
                          value={invFrom}
                          onChange={(e) => setInvFrom(e.target.value)}
                          className="rounded-lg border border-slate-300 px-2 py-1"
                        />
                        <span>đến</span>
                        <input
                          type="date"
                          value={invTo}
                          onChange={(e) => setInvTo(e.target.value)}
                          className="rounded-lg border border-slate-300 px-2 py-1"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => void loadRoomTypeDetails()}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 font-semibold hover:bg-slate-50"
                      >
                        <RefreshCw className="h-3 w-3" aria-hidden="true" />
                        <span>Tải lại lịch</span>
                      </button>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-slate-200">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50 font-bold text-slate-600">
                          <tr>
                            <th className="px-3 py-2">Ngày lưu trú</th>
                            <th className="px-3 py-2">Tổng quỹ</th>
                            <th className="px-3 py-2">Đã xác nhận</th>
                            <th className="px-3 py-2">Đang giữ</th>
                            <th className="px-3 py-2">Còn trống</th>
                            <th className="px-3 py-2 text-right">Giá bán / đêm</th>
                            <th className="px-3 py-2">Trạng thái</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-mono">
                          {inventory.map((row) => (
                            <tr key={row.stayDate} className={row.isClosed ? 'bg-red-50/40' : ''}>
                              <td className="px-3 py-2">{formatDateVi(row.stayDate)}</td>
                              <td className="px-3 py-2">{row.totalAllotment}</td>
                              <td className="px-3 py-2">{row.bookedCount}</td>
                              <td className="px-3 py-2">{row.heldCount}</td>
                              <td className="px-3 py-2 font-bold text-emerald-700">{row.availableRooms}</td>
                              <td className="px-3 py-2 text-right tabular-nums">{formatVnd(row.nightlyPrice)}</td>
                              <td className="px-3 py-2 font-sans">
                                {row.isClosed ? 'Đã đóng bán' : 'Đang mở'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {subTab === 'room_types' && (
                  <div className="space-y-4">
                    <form onSubmit={(e) => void handleCreateRoomType(e)} className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-5">
                      <input
                        type="text"
                        required
                        value={rtCode}
                        onChange={(e) => setRtCode(e.target.value)}
                        placeholder="Mã (DLX)"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                      />
                      <input
                        type="text"
                        required
                        value={rtName}
                        onChange={(e) => setRtName(e.target.value)}
                        placeholder="Tên hạng phòng"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-2"
                      />
                      <input
                        type="number"
                        required
                        min={0}
                        value={rtBasePrice}
                        onChange={(e) => setRtBasePrice(Number(e.target.value))}
                        placeholder="Giá gốc"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                      />
                      <div className="flex gap-2">
                        <input
                          type="number"
                          required
                          min={1}
                          value={rtTotalRooms}
                          onChange={(e) => setRtTotalRooms(Number(e.target.value))}
                          className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs"
                        />
                        <button
                          type="submit"
                          disabled={busy}
                          className="flex-1 cursor-pointer rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-white"
                        >
                          Thêm
                        </button>
                      </div>
                    </form>

                    <div className="space-y-2">
                      {roomTypes.map((rt) => (
                        <div key={rt.id} className="flex items-center justify-between rounded-xl border border-slate-200 p-3 text-xs">
                          <div>
                            <span className="font-mono font-extrabold text-primary">{rt.code}</span>
                            <span className="ml-2 font-bold text-slate-900">{rt.name}</span>
                            <p className="mt-0.5 text-slate-600">
                              {rt.totalRooms} phòng · {rt.maxAdults}NL/{rt.maxChildren}TE
                            </p>
                          </div>
                          <span className="font-mono text-sm font-extrabold text-slate-900 tabular-nums">
                            {formatVnd(rt.basePrice)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {subTab === 'rooms' && (
                  <div className="space-y-4">
                    <form onSubmit={(e) => void handleCreateRoom(e)} className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <input
                        type="text"
                        required
                        value={roomNumber}
                        onChange={(e) => setRoomNumber(e.target.value)}
                        placeholder="Số phòng (VD: 501)"
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs"
                      />
                      <input
                        type="number"
                        value={roomFloor}
                        onChange={(e) => setRoomFloor(e.target.value)}
                        placeholder="Tầng"
                        className="w-24 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs"
                      />
                      <button
                        type="submit"
                        disabled={busy || !selectedRoomTypeId}
                        className="cursor-pointer rounded-lg bg-primary px-4 py-1.5 text-xs font-bold text-white"
                      >
                        Thêm phòng vật lý
                      </button>
                    </form>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {rooms.map((r) => (
                        <div key={r.id} className="flex items-center justify-between rounded-xl border border-slate-200 p-3 text-xs">
                          <div>
                            <span className="font-mono text-sm font-extrabold text-slate-900">
                              Phòng {r.roomNumber}
                            </span>
                            <span className="ml-2 text-slate-500">Tầng {r.floor ?? '—'}</span>
                            <div className="mt-1">
                              <StatusBadge status={r.status} />
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <select
                              aria-label={`Trạng thái phòng ${r.roomNumber}`}
                              value={r.status}
                              onChange={(e) => void handleRoomStatusChange(r.id, e.target.value as RoomStatus)}
                              className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px]"
                            >
                              <option value="AVAILABLE">AVAILABLE</option>
                              <option value="MAINTENANCE">MAINTENANCE</option>
                              <option value="OUT_OF_SERVICE">OUT_OF_SERVICE</option>
                            </select>
                            <button
                              type="button"
                              onClick={() => void handleDeleteRoom(r.id)}
                              title="Xóa phòng (ON DELETE RESTRICT chặn nếu đã gán đơn)"
                              className="cursor-pointer rounded-lg border border-red-200 bg-red-50 p-1.5 text-red-700 hover:bg-red-100"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {subTab === 'policies' && (
                  <div className="space-y-4">
                    <form onSubmit={(e) => void handleCreatePolicy(e)} className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-4">
                      <input
                        type="text"
                        required
                        value={policyName}
                        onChange={(e) => setPolicyName(e.target.value)}
                        placeholder="Tên chính sách"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-2"
                      />
                      <input
                        type="number"
                        required
                        min={0}
                        value={freeCancelHours}
                        onChange={(e) => setFreeCancelHours(Number(e.target.value))}
                        placeholder="Giờ miễn phí"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                      />
                      <div className="flex gap-2">
                        <input
                          type="number"
                          required
                          min={0}
                          max={100}
                          value={penaltyPercent}
                          onChange={(e) => setPenaltyPercent(Number(e.target.value))}
                          placeholder="% phạt"
                          className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs"
                        />
                        <button
                          type="submit"
                          disabled={busy}
                          className="flex-1 cursor-pointer rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-white"
                        >
                          Thêm
                        </button>
                      </div>
                    </form>
                    <div className="space-y-2">
                      {policies.map((p) => (
                        <div key={p.id} className="flex items-center justify-between rounded-xl border border-slate-200 p-3 text-xs">
                          <div>
                            <span className="font-bold text-slate-900">{p.name}</span>
                            {p.isDefault && (
                              <span className="ml-2 rounded bg-blue-50 px-2 py-0.5 font-bold text-primary">
                                Mặc định
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-slate-700">
                            Miễn phí trước {p.freeCancelHours}h · Phạt {p.penaltyPercent}%
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
                Chọn hoặc đăng ký một khách sạn ở cột trái để cấu hình hạng phòng và quỹ phòng.
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
