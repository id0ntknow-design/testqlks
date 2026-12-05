# Benchmark Hiệu Năng Quy Mô >= 100.000 Dòng (Task 6)

Báo cáo tổng hợp số liệu thực đo trên PostgreSQL 18 (`postgres:18-alpine`), Redis 7 (`redis:7-alpine`) và backend Express/Prisma (`app/server`), phục vụ Chương 5 & Chương 6.

## 1. Quy Mô Dữ Liệu Thực Nghiệm (`database/seeds/seed_scale.sql`)

Thực thi `seed_scale.sql` trên cơ sở dữ liệu sạch (`08_seed_demo.sql` + `seed_scale.sql`) bằng role `db_migrator`:

| Bảng | Số dòng thực đo | Ngưỡng yêu cầu |
| --- | ---: | --- |
| `hotels` | 101 | >= 100 |
| `room_types` | 294 | >= 285 |
| `room_inventory` | **107.310** | >= 100.000 |
| `bookings` | **100.007** | >= 100.000 |
| `booking_items` | 100.008 | >= 100.000 |
| `booking_night_rates` | **250.011** | >= 200.000 |

## 2. Benchmark Chỉ Mục SQL (`database/performance/benchmark_indexes.sql`)

Phương pháp đo:
- Chạy `EXPLAIN (ANALYZE, BUFFERS)` cho `Q01`, `Q15`, `Q16` trên tập dữ liệu 107.310 `room_inventory` và 100.007 `bookings`.
- **Pass 1 (BEFORE)**: Tạm thời `DROP` 10 secondary index định nghĩa trong `database/init/02_indexes.sql` (giữ nguyên toàn bộ `PRIMARY KEY`, `UNIQUE` và `EXCLUDE USING GIST`), chạy `ANALYZE`.
- **Pass 2 (AFTER)**: Tạo lại chính xác 10 secondary index từ `02_indexes.sql`, chạy `ANALYZE`.
- Ghi chú `Q01`: bổ sung điều kiện `AND ri.is_closed = FALSE` (tương đương ngữ nghĩa với `NOT EXISTS (... ri2.is_closed = TRUE ...)` đã có trong `Q01`) để bộ tối ưu khớp điều kiện partial index `idx_inventory_avail_cover` (`WHERE is_closed = FALSE`); kết quả trả về giữ nguyên 97 dòng.
- Log đầy đủ: [explain_raw.log](explain_raw.log).

| Truy vấn | Pass | Scan Type chính | Planning Time (ms) | Execution Time (ms) | Shared Buffers (Total) | Cải thiện Execution Time |
| --- | --- | --- | ---: | ---: | ---: | --- |
| **Q01** (Tìm phòng trống `VN-HN`, +1..+3, qty=2) | BEFORE | `Bitmap Heap Scan` + `Bitmap Index Scan` (`room_inventory_pkey`) | 2.492 | 6.267 | `hit=5610` | — |
| **Q01** | AFTER | **`Index Only Scan`** (`idx_inventory_avail_cover`, `Heap Fetches: 18`) | 1.088 | **4.160** | `hit=5309 read=305` | **1.51x** (-33.6%) |
| **Q15** (Đơn giữ chỗ quá hạn `HOLD`/`PENDING_PAYMENT`) | BEFORE | `Seq Scan on bookings` (lọc bỏ 100.006 dòng) | 0.483 | 12.179 | `hit=1727` | — |
| **Q15** | AFTER | **`Index Scan`** (`idx_bookings_active_holds`) | 0.378 | **0.074** | `hit=4 read=2` (tổng 6) | **164.58x** (-99.4%) |
| **Q16** (Đơn `CONFIRMED` check-in hôm nay của đối tác Hà Nội) | BEFORE | `Index Scan` (`uq_bookings_id_hotel`, lọc bỏ ~1003 dòng/lượt x 33) | 1.477 | 47.828 | `hit=24359` | — |
| **Q16** | AFTER | **`Index Scan`** (`idx_bookings_hotel_status_checkin`) | 1.020 | **0.337** | `hit=76 read=36` (tổng 112) | **141.92x** (-99.3%) |

## 3. Benchmark Redis Cache-Aside (`app/server/tests/perf/redis_benchmark.ts`)

Chạy trên Express `createApp()` (ephemeral port `127.0.0.1`), kết nối trực tiếp PostgreSQL (`app_rw`, port `5433`) và Redis (`localhost:6379`) với dữ liệu `seed_scale.sql`:
- Endpoint đo: `GET /api/v1/hotels/search?locationCode=VN-HN&checkIn=2026-12-06&checkOut=2026-12-08&guests=2&roomsNeeded=1` (33 khách sạn khớp điều kiện).
- Số lượt đo mỗi chế độ: **200 requests** tuần tự (khi `REDIS_ENABLED=true` có 1 lượt prime lạnh trước khi đo 200 lượt warm cache; công thức percentile nearest-rank `sorted[ceil(p * N) - 1]`).

| Chế độ | Requests | Cache Hits / Misses | Min (ms) | Avg (ms) | p50 (ms) | p95 (ms) | Max (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `REDIS_ENABLED=false` (PostgreSQL) | 200 | 0 / 200 | 5.807 | 10.075 | 9.466 | 15.383 | 65.956 |
| `REDIS_ENABLED=true` (Warm Cache) | 200 | 200 / 0 | 0.691 | 1.567 | 1.202 | 3.055 | 6.664 |
| **Speedup (OFF / ON)** | — | — | **8.40x** | **6.43x** | **7.88x** | **5.04x** | **9.90x** |

## 4. Kiểm Chứng Invalidation Phòng Cuối (DT07: Hold → Pay → Cancel)

Kịch bản thực thi qua HTTP API thực trên phòng có `totalAllotment = 1` cho 2 đêm tương lai (`+40`..`+42`):

| Bước | Hành động HTTP | `ota:v1:search:ver` | `GET /hotels/search` ngay sau đó (`cache.hit`) | Kết quả tồn phòng hiển thị |
| --- | --- | ---: | --- | --- |
| 1 | Prime cache (`GET /hotels/search` lần 1 → lần 2) | `5` | Lần 1: `false` → Lần 2: `true` | `1` khách sạn, `minAvailableRooms = 1` |
| 2 | `POST /api/v1/bookings/hold` (giữ 1 phòng cuối, `bookingId=100008`, status `HOLD`) | `6` | `false` (tự động miss do version tăng) | **`0` khách sạn** (phòng cuối biến mất ngay) |
| 3 | `POST /api/v1/bookings/100008/pay` (`MOCK_CARD`, `Idempotency-Key`, status `CONFIRMED`) | `7` | `false` (version tiếp tục tăng) | **`0` khách sạn** (vẫn không còn phòng) |
| 4 | `POST /api/v1/bookings/100008/cancel` (status `CANCELLED`, `refund=2400000`) | `8` | `false` (rebuild) → lần kế `true` | **`1` khách sạn, `minAvailableRooms = 1`** (mở bán lại ngay) |
