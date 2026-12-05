import {
  ArrowRight,
  BedDouble,
  Calendar,
  Filter,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  Star,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/endpoints.ts';
import type { AmenityDto, LocationTreeNode, SearchHotelItemDto } from '../../api/types.ts';
import { ConflictAlertBanner } from '../../components/ConflictAlertBanner.tsx';
import { CacheTelemetryBadge } from '../../components/StatusBadge.tsx';
import { formatVnd, toIsoDate } from '../../lib/format.ts';

interface FlatLocationOption {
  code: string;
  label: string;
}

function flattenLocationTree(nodes: LocationTreeNode[], depth = 0): FlatLocationOption[] {
  const out: FlatLocationOption[] = [];
  for (const node of nodes) {
    const prefix = depth > 0 ? `${'— '.repeat(depth)}` : '';
    out.push({ code: node.code, label: `${prefix}${node.name} (${node.code})` });
    if (node.children.length > 0) {
      out.push(...flattenLocationTree(node.children, depth + 1));
    }
  }
  return out;
}

export function SearchPage() {
  const [locations, setLocations] = useState<FlatLocationOption[]>([]);
  const [amenities, setAmenities] = useState<AmenityDto[]>([]);

  const [locationCode, setLocationCode] = useState('VN-HN');
  const [checkIn, setCheckIn] = useState(() => toIsoDate(1));
  const [checkOut, setCheckOut] = useState(() => toIsoDate(3));
  const [guests, setGuests] = useState(2);
  const [roomsNeeded, setRoomsNeeded] = useState(1);
  const [starRating, setStarRating] = useState<string>('');
  const [selectedAmenities, setSelectedAmenities] = useState<string[]>([]);
  const [bypassCache, setBypassCache] = useState(false);

  const [results, setResults] = useState<SearchHotelItemDto[]>([]);
  const [cacheMeta, setCacheMeta] = useState<{ hit: boolean; redisEnabled: boolean } | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | string | null>(null);

  const runSearch = useCallback(
    async (forceBypass?: boolean) => {
      if (checkOut <= checkIn) {
        setError('Ngày trả phòng phải sau ngày nhận phòng ít nhất 1 đêm.');
        return;
      }
      setError(null);
      setLoading(true);
      const started = performance.now();
      try {
        const res = await api.searchHotels({
          locationCode: locationCode || undefined,
          checkIn,
          checkOut,
          guests,
          roomsNeeded,
          starRating: starRating ? Number(starRating) : undefined,
          amenityCodes: selectedAmenities.length > 0 ? selectedAmenities.join(',') : undefined,
          bypassCache: forceBypass ?? bypassCache,
        });
        setResults(res.items);
        setCacheMeta(res.cache);
        setLatencyMs(Math.round(performance.now() - started));
      } catch (err) {
        setError(err instanceof Error ? err : 'Không thể tìm phòng');
      } finally {
        setLoading(false);
      }
    },
    [locationCode, checkIn, checkOut, guests, roomsNeeded, starRating, selectedAmenities, bypassCache],
  );

  useEffect(() => {
    void Promise.all([api.getLocationsTree(), api.getAmenities()])
      .then(([locRes, amRes]) => {
        setLocations(flattenLocationTree(locRes.items));
        setAmenities(amRes.items);
      })
      .catch(() => {
        // Non-blocking catalog bootstrap
      });
  }, []);

  useEffect(() => {
    void runSearch(false);
    // Initial default search only on mount; subsequent updates run via submit or quick refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleAmenity(code: string) {
    setSelectedAmenities((prev) =>
      prev.includes(code) ? prev.filter((item) => item !== code) : [...prev, code],
    );
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void runSearch();
  }

  const queryParamsString = useMemo(() => {
    const p = new URLSearchParams({
      checkIn,
      checkOut,
      guests: String(guests),
      roomsNeeded: String(roomsNeeded),
    });
    return p.toString();
  }, [checkIn, checkOut, guests, roomsNeeded]);

  return (
    <div className="space-y-6">
      {/* Hero & Multi-Criteria Search Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
              Tìm kiếm phòng trống thời gian thực
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Truy vấn cây địa điểm đệ quy (<code className="font-mono text-xs">Q04</code>), kiểm tra quỹ phòng từng đêm (<code className="font-mono text-xs">Q01</code>), chia quan hệ tiện nghi (<code className="font-mono text-xs">Q11</code>) & đệm Redis Versioned Cache (<code className="font-mono text-xs">DT07</code>).
            </p>
          </div>
          {cacheMeta && (
            <CacheTelemetryBadge
              hit={cacheMeta.hit}
              redisEnabled={cacheMeta.redisEnabled}
              latencyMs={latencyMs}
            />
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6">
            <div className="lg:col-span-2">
              <label htmlFor="search-location" className="mb-1 flex items-center gap-1.5 text-xs font-bold text-slate-700">
                <MapPin className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span>Địa điểm (Tỉnh / Quận / Khu vực)</span>
              </label>
              <select
                id="search-location"
                value={locationCode}
                onChange={(e) => setLocationCode(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-primary focus:outline-none focus:ring-2 focus:ring-secondary/30"
              >
                <option value="">Tất cả khu vực</option>
                {locations.map((loc) => (
                  <option key={loc.code} value={loc.code}>
                    {loc.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="search-checkin" className="mb-1 flex items-center gap-1.5 text-xs font-bold text-slate-700">
                <Calendar className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span>Nhận phòng</span>
              </label>
              <input
                id="search-checkin"
                type="date"
                required
                value={checkIn}
                onChange={(e) => setCheckIn(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-primary focus:outline-none focus:ring-2 focus:ring-secondary/30"
              />
            </div>

            <div>
              <label htmlFor="search-checkout" className="mb-1 flex items-center gap-1.5 text-xs font-bold text-slate-700">
                <Calendar className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span>Trả phòng</span>
              </label>
              <input
                id="search-checkout"
                type="date"
                required
                value={checkOut}
                onChange={(e) => setCheckOut(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-primary focus:outline-none focus:ring-2 focus:ring-secondary/30"
              />
            </div>

            <div>
              <label htmlFor="search-guests" className="mb-1 flex items-center gap-1.5 text-xs font-bold text-slate-700">
                <Users className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span>Số khách / Phòng</span>
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  id="search-guests"
                  type="number"
                  min={1}
                  max={50}
                  value={guests}
                  onChange={(e) => setGuests(Math.max(1, Number(e.target.value) || 1))}
                  aria-label="Số khách"
                  className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2.5 text-sm text-slate-900 focus:border-primary focus:outline-none focus:ring-2 focus:ring-secondary/30"
                />
                <input
                  id="search-rooms"
                  type="number"
                  min={1}
                  max={20}
                  value={roomsNeeded}
                  onChange={(e) => setRoomsNeeded(Math.max(1, Number(e.target.value) || 1))}
                  aria-label="Số phòng cần đặt"
                  className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2.5 text-sm text-slate-900 focus:border-primary focus:outline-none focus:ring-2 focus:ring-secondary/30"
                />
              </div>
            </div>

            <div>
              <label htmlFor="search-stars" className="mb-1 flex items-center gap-1.5 text-xs font-bold text-slate-700">
                <Star className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
                <span>Hạng sao tối thiểu</span>
              </label>
              <select
                id="search-stars"
                value={starRating}
                onChange={(e) => setStarRating(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-primary focus:outline-none focus:ring-2 focus:ring-secondary/30"
              >
                <option value="">Tất cả hạng sao</option>
                <option value="3">Từ 3 sao trở lên</option>
                <option value="4">Từ 4 sao trở lên</option>
                <option value="5">5 sao</option>
              </select>
            </div>
          </div>

          {/* Amenity Filter + Controls */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-600">
                <Filter className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Tiện nghi (khớp đủ mọi lựa chọn):</span>
              </span>
              {amenities.map((amenity) => {
                const active = selectedAmenities.includes(amenity.code);
                return (
                  <button
                    key={amenity.id}
                    type="button"
                    onClick={() => toggleAmenity(amenity.code)}
                    aria-pressed={active}
                    className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition-colors duration-200 ${
                      active
                        ? 'border-primary bg-primary text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {amenity.name}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={bypassCache}
                  onChange={(e) => setBypassCache(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-primary focus:ring-secondary"
                />
                <span>Bỏ qua Redis (bypassCache)</span>
              </label>

              <button
                type="submit"
                disabled={loading}
                className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-cta px-5 py-2.5 text-sm font-bold text-white shadow-sm transition-colors duration-200 hover:bg-cta-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 disabled:opacity-60"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Search className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Tìm phòng</span>
              </button>
            </div>
          </div>
        </form>
      </section>

      {error && (
        <ConflictAlertBanner
          error={error}
          onRefresh={() => void runSearch(true)}
          refreshing={loading}
          onDismiss={() => setError(null)}
        />
      )}

      {/* Results Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-slate-900">
          Tìm thấy <span className="font-mono text-primary">{results.length}</span> khách sạn khả dụng
        </h2>
        <button
          type="button"
          onClick={() => void runSearch(true)}
          disabled={loading}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Truy vấn mới từ PostgreSQL</span>
        </button>
      </div>

      {/* Results Grid */}
      {results.length === 0 && !loading ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <BedDouble className="mx-auto h-10 w-10 text-slate-400" aria-hidden="true" />
          <p className="mt-3 text-base font-bold text-slate-800">
            Không có khách sạn nào còn đủ {roomsNeeded} phòng cho {guests} khách trong khoảng ngày này
          </p>
          <p className="mt-1 text-sm text-slate-600">
            Thử nới lỏng bộ lọc tiện nghi hoặc chọn khu vực / khoảng ngày khác.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {results.map((hotel) => (
            <article
              key={hotel.hotelId}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition-colors duration-200 hover:border-blue-300"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-700">
                        {hotel.hotelCode}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-800 border border-amber-200">
                        <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" aria-hidden="true" />
                        <span>{hotel.starRating} sao</span>
                      </span>
                      <span className="text-xs font-medium text-slate-600">
                        {hotel.locationName}
                      </span>
                    </div>
                    <h3 className="mt-2 text-lg font-extrabold text-slate-900">
                      {hotel.hotelName}
                    </h3>
                  </div>

                  <div className="shrink-0 rounded-xl bg-blue-50 px-3 py-1.5 text-right border border-blue-100">
                    <span className="block font-mono text-sm font-extrabold text-primary">
                      {hotel.reviewCount > 0 ? `${hotel.avgRating.toFixed(1)} / 5` : 'Mới'}
                    </span>
                    <span className="block text-[11px] font-medium text-slate-600">
                      {hotel.reviewCount} đánh giá
                    </span>
                  </div>
                </div>

                {hotel.amenityNames.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {hotel.amenityNames.map((name) => (
                      <span
                        key={name}
                        className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700"
                      >
                        {name}
                      </span>
                    ))}
                  </div>
                )}

                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50/70">
                  {hotel.availableRoomTypes.map((rt) => (
                    <div
                      key={rt.roomTypeId}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                    >
                      <div>
                        <span className="font-mono text-xs font-bold text-primary">{rt.code}</span>
                        <span className="ml-2 text-sm font-semibold text-slate-900">{rt.name}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-800 border border-emerald-200">
                          Còn {rt.minAvailableRooms} phòng
                        </span>
                        <span className="font-mono text-sm font-extrabold text-slate-900 tabular-nums">
                          {formatVnd(rt.estimatedTotalAmount)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-4">
                <span className="text-xs text-slate-500">
                  Giá tạm tính cho {roomsNeeded} phòng · {checkIn} → {checkOut}
                </span>
                <Link
                  to={`/hotels/${hotel.hotelId}?${queryParamsString}`}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-white transition-colors duration-200 hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary"
                >
                  <span>Chọn phòng & Giữ chỗ</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
