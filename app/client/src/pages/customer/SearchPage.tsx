import {
  ArrowRight,
  BedDouble,
  Calendar,
  Loader2,
  MapPin,
  Search,
  Star,
  SlidersHorizontal,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/endpoints.ts';
import type { AmenityDto, LocationTreeNode, SearchHotelItemDto } from '../../api/types.ts';
import { ConflictAlertBanner } from '../../components/ConflictAlertBanner.tsx';
import { CacheTelemetryBadge } from '../../components/StatusBadge.tsx';
import './search.css';
import { formatDateVi, formatVnd, toIsoDate } from '../../lib/format.ts';

interface FlatLocationOption {
  code: string;
  label: string;
}

function flattenLocationTree(nodes: LocationTreeNode[], depth = 0): FlatLocationOption[] {
  const out: FlatLocationOption[] = [];
  for (const node of nodes) {
    const prefix = depth > 0 ? `${'— '.repeat(depth)}` : '';
    out.push({ code: node.code, label: `${prefix}${node.name}` });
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

  const [completedSearch, setCompletedSearch] = useState<{
    items: SearchHotelItemDto[];
    checkIn: string;
    checkOut: string;
    roomsNeeded: number;
    params: URLSearchParams;
  } | null>(null);
  const [cacheMeta, setCacheMeta] = useState<{ hit: boolean; redisEnabled: boolean } | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | string | null>(null);

  const runSearch = useCallback(
    async (bypassCache = false) => {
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
          bypassCache,
        });
        setCompletedSearch({
          items: res.items,
          checkIn,
          checkOut,
          roomsNeeded,
          params: new URLSearchParams({
            checkIn,
            checkOut,
            guests: String(guests),
            roomsNeeded: String(roomsNeeded),
          }),
        });
        setCacheMeta(res.cache);
        setLatencyMs(Math.round(performance.now() - started));
      } catch (err) {
        setError(err instanceof Error ? err : 'Không thể tìm phòng');
      } finally {
        setLoading(false);
      }
    },
    [locationCode, checkIn, checkOut, guests, roomsNeeded, starRating, selectedAmenities],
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

  const filterCount = selectedAmenities.length + Number(Boolean(starRating));

  return (
    <div className="stay-search">
      <section className="stay-hero" aria-labelledby="stay-search-title">
        <h1 id="stay-search-title">Tìm khách sạn<br />cho chuyến đi của bạn</h1>
      </section>

      <form onSubmit={handleSubmit} className="stay-form" aria-label="Tìm khách sạn">
        <div className="stay-fields">
          <label className="stay-destination">
            <span><MapPin aria-hidden="true" /> Điểm đến</span>
            <select value={locationCode} onChange={(e) => setLocationCode(e.target.value)}>
              <option value="">Tất cả địa điểm</option>
              {locationCode && !locations.some((location) => location.code === locationCode) && (
                <option value={locationCode}>Hà Nội</option>
              )}
              {locations.map((location) => (
                <option key={location.code} value={location.code}>{location.label}</option>
              ))}
            </select>
          </label>
          <label>
            <span><Calendar aria-hidden="true" /> Nhận phòng</span>
            <input type="date" required value={checkIn} onChange={(e) => setCheckIn(e.target.value)} />
          </label>
          <label>
            <span><Calendar aria-hidden="true" /> Trả phòng</span>
            <input type="date" required value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />
          </label>
          <label>
            <span>Số khách</span>
            <input type="number" min={1} max={50} required value={guests}
              onChange={(e) => setGuests(Number(e.target.value))} />
          </label>
          <label>
            <span>Số phòng</span>
            <input type="number" min={1} max={20} required value={roomsNeeded}
              onChange={(e) => setRoomsNeeded(Number(e.target.value))} />
          </label>
          <button type="submit" className="stay-action stay-submit" disabled={loading}>
            {loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Search aria-hidden="true" />}
            Tìm phòng
          </button>
        </div>
        <details className="stay-filters">
          <summary><SlidersHorizontal aria-hidden="true" /> Bộ lọc{filterCount > 0 && ` (${filterCount})`}</summary>
          <div className="stay-filter-options">
            <label className="stay-star-filter">
              <span>Hạng sao tối thiểu</span>
              <select value={starRating} onChange={(e) => setStarRating(e.target.value)}>
                <option value="">Tất cả hạng sao</option>
                <option value="3">Từ 3 sao</option>
                <option value="4">Từ 4 sao</option>
                <option value="5">5 sao</option>
              </select>
            </label>
            {amenities.length > 0 && (
              <fieldset>
                <legend>Tiện nghi</legend>
                <div className="stay-amenities">
                  {amenities.map((amenity) => (
                    <button key={amenity.id} type="button" className="stay-chip"
                      aria-pressed={selectedAmenities.includes(amenity.code)}
                      onClick={() => toggleAmenity(amenity.code)}>
                      {amenity.name}
                    </button>
                  ))}
                </div>
              </fieldset>
            )}
          </div>
        </details>
      </form>

      {error && (
        <ConflictAlertBanner error={error} onRefresh={() => void runSearch(true)}
          refreshing={loading} onDismiss={() => setError(null)} />
      )}

      <section className="stay-results" aria-labelledby="stay-results-title" aria-busy={loading}>
        <div className="stay-results-heading">
          <div>
            <h2 id="stay-results-title">Khách sạn còn phòng</h2>
            <p role="status">
              {loading ? 'Đang tìm phòng…' : completedSearch &&
                `${completedSearch.items.length} khách sạn · ${formatDateVi(completedSearch.checkIn)} – ${formatDateVi(completedSearch.checkOut)}`}
            </p>
          </div>
        </div>

        {!loading && completedSearch?.items.length === 0 && (
          <div className="stay-empty">
            <BedDouble aria-hidden="true" />
            <h3>Chưa tìm thấy phòng phù hợp</h3>
            <p>Thử đổi ngày, địa điểm hoặc giảm số bộ lọc.</p>
          </div>
        )}

        {completedSearch && (
          <div className="stay-grid">
            {completedSearch.items.map((hotel) => {
              const lowestTotal = Math.min(...hotel.availableRoomTypes.map((room) => room.estimatedTotalAmount));
              return (
                <article className="stay-hotel" key={hotel.hotelId}>
                  <div className="stay-hotel-info">
                    <p className="stay-location"><MapPin aria-hidden="true" />{hotel.locationName}</p>
                    <h3>{hotel.hotelName}</h3>
                    <div className="stay-rating">
                      <span><Star aria-hidden="true" />{hotel.starRating} sao</span>
                      {hotel.reviewCount > 0 && (
                        <span><strong>{hotel.avgRating.toFixed(1)}/5</strong> · {hotel.reviewCount} đánh giá</span>
                      )}
                    </div>
                    {hotel.amenityNames.length > 0 && <p className="stay-perks">{hotel.amenityNames.slice(0, 3).join(' · ')}</p>}
                  </div>
                  <div className="stay-hotel-footer">
                    <div>
                      <span className="stay-price-label">Từ · {completedSearch.roomsNeeded} phòng, cả kỳ lưu trú</span>
                      <strong>{Number.isFinite(lowestTotal) ? formatVnd(lowestTotal) : 'Xem giá phòng'}</strong>
                    </div>
                    <Link className="stay-action" to={`/hotels/${hotel.hotelId}?${completedSearch.params}`}>
                      Xem phòng <ArrowRight aria-hidden="true" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {cacheMeta && (
        <details className="stay-demo">
          <summary>Thông tin demo</summary>
          <div>
            <CacheTelemetryBadge locationScope hit={cacheMeta.hit} redisEnabled={cacheMeta.redisEnabled} latencyMs={latencyMs} />
            <button type="button" disabled={loading} onClick={() => void runSearch(true)}>Tải lại từ PostgreSQL</button>
          </div>
        </details>
      )}
    </div>
  );
}
