-- =============================================================================
-- database/performance/benchmark_indexes.sql
-- Benchmark EXPLAIN (ANALYZE, BUFFERS) cho Q01, Q15, Q16 trên dữ liệu scale (>= 100k dòng)
--   - Pass 1 (BEFORE): Tạm thời DROP các secondary index trong 02_indexes.sql
--                      (giữ nguyên toàn bộ PK, UNIQUE, và GiST constraint)
--   - Pass 2 (AFTER):  Tạo lại chính xác các secondary index từ 02_indexes.sql
-- =============================================================================

\set ON_ERROR_STOP on
\pset pager off

\echo '======================================================================='
\echo 'DATASET ROW COUNTS'
\echo '======================================================================='
SELECT
    (SELECT COUNT(*) FROM hotels)              AS total_hotels,
    (SELECT COUNT(*) FROM room_types)          AS total_room_types,
    (SELECT COUNT(*) FROM room_inventory)      AS total_room_inventory,
    (SELECT COUNT(*) FROM bookings)            AS total_bookings,
    (SELECT COUNT(*) FROM booking_items)       AS total_booking_items,
    (SELECT COUNT(*) FROM booking_night_rates) AS total_booking_night_rates;

\echo '======================================================================='
\echo 'PASS 1 (BEFORE): DROP 02_indexes.sql SECONDARY INDEXES + ANALYZE'
\echo '======================================================================='
DROP INDEX IF EXISTS idx_hotels_location_approved;
DROP INDEX IF EXISTS idx_inventory_avail_cover;
DROP INDEX IF EXISTS idx_bookings_customer_created;
DROP INDEX IF EXISTS idx_bookings_hotel_status_checkin;
DROP INDEX IF EXISTS idx_bookings_active_holds;
DROP INDEX IF EXISTS idx_booking_items_assigned_room;
DROP INDEX IF EXISTS idx_locations_parent;
DROP INDEX IF EXISTS idx_audit_entity_time;
DROP INDEX IF EXISTS idx_audit_new_data_gin;
DROP INDEX IF EXISTS idx_payments_booking_type_status;

ANALYZE;

\echo '--- [BEFORE] Q01: Tim phong trong theo diem den (VN-HN, CURRENT_DATE+1..+3, qty=2) ---'
EXPLAIN (ANALYZE, BUFFERS)
WITH RECURSIVE target_dates AS (
    SELECT CURRENT_DATE + 1 AS check_in,
           CURRENT_DATE + 3 AS check_out,
           2::INT           AS qty_needed,
           'VN-HN'::TEXT    AS province_code
),
recursive_locs AS (
    SELECT l.id
      FROM locations l, target_dates td
     WHERE l.code = td.province_code
    UNION ALL
    SELECT c.id
      FROM locations c
      JOIN recursive_locs p ON c.parent_id = p.id
)
SELECT h.code AS hotel_code,
       h.name AS hotel_name,
       rt.code AS room_type_code,
       rt.name AS room_type_name,
       MIN(ri.total_allotment - ri.booked_count - ri.held_count) AS min_available_rooms,
       SUM(ri.nightly_price * td.qty_needed) AS estimated_total_amount
FROM target_dates td
JOIN hotels h ON h.location_id IN (SELECT id FROM recursive_locs)
JOIN room_types rt ON rt.hotel_id = h.id
JOIN room_inventory ri ON ri.room_type_id = rt.id
WHERE h.approval_status = 'APPROVED'
  AND h.is_active = TRUE
  AND rt.is_active = TRUE
  AND ri.is_closed = FALSE
  AND ri.stay_date >= td.check_in
  AND ri.stay_date < td.check_out
  AND NOT EXISTS (
      SELECT 1
        FROM generate_series(td.check_in, td.check_out - 1, INTERVAL '1 day') AS d(stay_dt)
        LEFT JOIN room_inventory ri2
          ON ri2.room_type_id = rt.id
         AND ri2.stay_date = d.stay_dt::DATE
       WHERE ri2.room_type_id IS NULL
          OR ri2.is_closed = TRUE
          OR (ri2.total_allotment - ri2.booked_count - ri2.held_count) < td.qty_needed
  )
GROUP BY h.code, h.name, rt.code, rt.name
ORDER BY estimated_total_amount ASC;

\echo '--- [BEFORE] Q15: Don giu cho qua han can giai phong (HOLD/PENDING_PAYMENT & hold_expires_at < NOW()) ---'
EXPLAIN (ANALYZE, BUFFERS)
SELECT b.id,
       b.booking_code,
       h.code AS hotel_code,
       b.hold_expires_at,
       b.total_amount
FROM bookings b
JOIN hotels h ON h.id = b.hotel_id
WHERE b.status IN ('HOLD', 'PENDING_PAYMENT')
  AND b.hold_expires_at < NOW()
ORDER BY b.hold_expires_at ASC;

\echo '--- [BEFORE] Q16: Don da xac nhan nhan phong hom nay cua doi tac doitac.hanoi@hotelota.vn ---'
EXPLAIN (ANALYZE, BUFFERS)
SELECT b.booking_code,
       h.code AS hotel_code,
       h.name AS hotel_name,
       u.full_name AS customer_name,
       b.check_in_date,
       b.check_out_date,
       COUNT(bi.line_no) AS rooms_needed
FROM bookings b
JOIN hotels h ON h.id = b.hotel_id
JOIN users partner ON partner.id = h.partner_id
JOIN users u ON u.id = b.customer_id
JOIN booking_items bi ON bi.booking_id = b.id
WHERE partner.email = 'doitac.hanoi@hotelota.vn'
  AND b.status = 'CONFIRMED'
  AND b.check_in_date = CURRENT_DATE
GROUP BY b.id, b.booking_code, h.code, h.name, u.full_name, b.check_in_date, b.check_out_date
ORDER BY b.booking_code;

\echo '======================================================================='
\echo 'PASS 2 (AFTER): RECREATE 02_indexes.sql SECONDARY INDEXES + ANALYZE'
\echo '======================================================================='
CREATE INDEX idx_hotels_location_approved
    ON hotels (location_id)
    WHERE approval_status = 'APPROVED' AND is_active = TRUE;

CREATE INDEX idx_inventory_avail_cover
    ON room_inventory (room_type_id, stay_date)
    INCLUDE (total_allotment, booked_count, held_count, nightly_price)
    WHERE is_closed = FALSE;

CREATE INDEX idx_bookings_customer_created
    ON bookings (customer_id, created_at DESC);

CREATE INDEX idx_bookings_hotel_status_checkin
    ON bookings (hotel_id, status, check_in_date);

CREATE INDEX idx_bookings_active_holds
    ON bookings (hold_expires_at)
    WHERE status IN ('HOLD', 'PENDING_PAYMENT');

CREATE INDEX idx_booking_items_assigned_room
    ON booking_items (assigned_room_id)
    WHERE assigned_room_id IS NOT NULL;

CREATE INDEX idx_locations_parent
    ON locations (parent_id);

CREATE INDEX idx_audit_entity_time
    ON audit_logs (entity_type, entity_id, created_at DESC);

CREATE INDEX idx_audit_new_data_gin
    ON audit_logs USING GIN (new_data);

CREATE INDEX idx_payments_booking_type_status
    ON payments (booking_id, payment_type, status);

ANALYZE;

\echo '--- [AFTER] Q01: Tim phong trong theo diem den (VN-HN, CURRENT_DATE+1..+3, qty=2) ---'
EXPLAIN (ANALYZE, BUFFERS)
WITH RECURSIVE target_dates AS (
    SELECT CURRENT_DATE + 1 AS check_in,
           CURRENT_DATE + 3 AS check_out,
           2::INT           AS qty_needed,
           'VN-HN'::TEXT    AS province_code
),
recursive_locs AS (
    SELECT l.id
      FROM locations l, target_dates td
     WHERE l.code = td.province_code
    UNION ALL
    SELECT c.id
      FROM locations c
      JOIN recursive_locs p ON c.parent_id = p.id
)
SELECT h.code AS hotel_code,
       h.name AS hotel_name,
       rt.code AS room_type_code,
       rt.name AS room_type_name,
       MIN(ri.total_allotment - ri.booked_count - ri.held_count) AS min_available_rooms,
       SUM(ri.nightly_price * td.qty_needed) AS estimated_total_amount
FROM target_dates td
JOIN hotels h ON h.location_id IN (SELECT id FROM recursive_locs)
JOIN room_types rt ON rt.hotel_id = h.id
JOIN room_inventory ri ON ri.room_type_id = rt.id
WHERE h.approval_status = 'APPROVED'
  AND h.is_active = TRUE
  AND rt.is_active = TRUE
  AND ri.is_closed = FALSE
  AND ri.stay_date >= td.check_in
  AND ri.stay_date < td.check_out
  AND NOT EXISTS (
      SELECT 1
        FROM generate_series(td.check_in, td.check_out - 1, INTERVAL '1 day') AS d(stay_dt)
        LEFT JOIN room_inventory ri2
          ON ri2.room_type_id = rt.id
         AND ri2.stay_date = d.stay_dt::DATE
       WHERE ri2.room_type_id IS NULL
          OR ri2.is_closed = TRUE
          OR (ri2.total_allotment - ri2.booked_count - ri2.held_count) < td.qty_needed
  )
GROUP BY h.code, h.name, rt.code, rt.name
ORDER BY estimated_total_amount ASC;

\echo '--- [AFTER] Q15: Don giu cho qua han can giai phong (HOLD/PENDING_PAYMENT & hold_expires_at < NOW()) ---'
EXPLAIN (ANALYZE, BUFFERS)
SELECT b.id,
       b.booking_code,
       h.code AS hotel_code,
       b.hold_expires_at,
       b.total_amount
FROM bookings b
JOIN hotels h ON h.id = b.hotel_id
WHERE b.status IN ('HOLD', 'PENDING_PAYMENT')
  AND b.hold_expires_at < NOW()
ORDER BY b.hold_expires_at ASC;

\echo '--- [AFTER] Q16: Don da xac nhan nhan phong hom nay cua doi tac doitac.hanoi@hotelota.vn ---'
EXPLAIN (ANALYZE, BUFFERS)
SELECT b.booking_code,
       h.code AS hotel_code,
       h.name AS hotel_name,
       u.full_name AS customer_name,
       b.check_in_date,
       b.check_out_date,
       COUNT(bi.line_no) AS rooms_needed
FROM bookings b
JOIN hotels h ON h.id = b.hotel_id
JOIN users partner ON partner.id = h.partner_id
JOIN users u ON u.id = b.customer_id
JOIN booking_items bi ON bi.booking_id = b.id
WHERE partner.email = 'doitac.hanoi@hotelota.vn'
  AND b.status = 'CONFIRMED'
  AND b.check_in_date = CURRENT_DATE
GROUP BY b.id, b.booking_code, h.code, h.name, u.full_name, b.check_in_date, b.check_out_date
ORDER BY b.booking_code;
