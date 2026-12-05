-- =============================================================================
-- 06_views.sql
-- 03 View nghiệp vụ & phân quyền (v_public_hotel_listings ẩn thông tin đối tác)
-- =============================================================================

-- 1. v_public_hotel_listings (View phân quyền cho khách hàng & reporting_ro)
--    Chỉ công bố khách sạn APPROVED & is_active = TRUE; ẩn partner_id, tax_code, contact_phone
CREATE OR REPLACE VIEW v_public_hotel_listings AS
SELECT
    h.id        AS hotel_id,
    h.code      AS hotel_code,
    h.name      AS hotel_name,
    h.address,
    h.description,
    h.star_rating,
    COALESCE((
        SELECT ROUND(AVG(r.rating)::NUMERIC, 2)::NUMERIC(3, 2)
          FROM reviews r
         WHERE r.hotel_id = h.id
    ), 0.00::NUMERIC(3, 2)) AS avg_rating,
    COALESCE((
        SELECT COUNT(*)::INT
          FROM reviews r
         WHERE r.hotel_id = h.id
    ), 0) AS review_count,
    l.id        AS location_id,
    l.code      AS location_code,
    l.name      AS location_name,
    l.level     AS location_level,
    l.parent_id AS parent_location_id,
    (
        SELECT MIN(rt.base_price)
          FROM room_types rt
         WHERE rt.hotel_id = h.id
           AND rt.is_active = TRUE
    ) AS min_base_price,
    COALESCE((
        SELECT ARRAY_AGG(a.name ORDER BY a.name)
          FROM hotel_amenities ha
          JOIN amenities a ON a.id = ha.amenity_id
         WHERE ha.hotel_id = h.id
    ), ARRAY[]::VARCHAR[]) AS amenity_names
FROM hotels h
JOIN locations l ON l.id = h.location_id
WHERE h.approval_status = 'APPROVED'
  AND h.is_active = TRUE;

-- 2. v_hotel_daily_occupancy: Tỷ lệ phòng đã đặt theo khách sạn và ngày
CREATE OR REPLACE VIEW v_hotel_daily_occupancy AS
SELECT
    h.id   AS hotel_id,
    h.code AS hotel_code,
    h.name AS hotel_name,
    ri.stay_date,
    SUM(ri.total_allotment)::INT AS total_allotment,
    SUM(ri.booked_count)::INT    AS booked_count,
    SUM(ri.held_count)::INT      AS held_count,
    SUM(ri.total_allotment - ri.booked_count - ri.held_count)::INT AS available_rooms,
    ROUND(
        SUM(ri.booked_count)::NUMERIC * 100.0 / NULLIF(SUM(ri.total_allotment), 0),
        2
    ) AS occupancy_rate_pct
FROM hotels h
JOIN room_types rt ON rt.hotel_id = h.id
JOIN room_inventory ri ON ri.room_type_id = rt.id
GROUP BY h.id, h.code, h.name, ri.stay_date;

-- 3. v_hotel_payment_summary: Tổng hợp tiền thu và hoàn theo từng khách sạn
CREATE OR REPLACE VIEW v_hotel_payment_summary AS
WITH booking_pay AS (
    SELECT p.booking_id,
           COALESCE(SUM(p.amount) FILTER (WHERE p.payment_type = 'CHARGE' AND p.status = 'SUCCESS'), 0)::NUMERIC(18, 0) AS charged_amt,
           COALESCE(SUM(p.amount) FILTER (WHERE p.payment_type = 'REFUND' AND p.status = 'SUCCESS'), 0)::NUMERIC(18, 0) AS refunded_amt
      FROM payments p
     GROUP BY p.booking_id
)
SELECT
    h.id   AS hotel_id,
    h.code AS hotel_code,
    h.name AS hotel_name,
    h.partner_id,
    COUNT(DISTINCT b.id) FILTER (WHERE b.status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED')) AS active_or_completed_bookings,
    COALESCE(SUM(bp.charged_amt), 0)::NUMERIC(18, 0) AS total_charged,
    COALESCE(SUM(bp.refunded_amt), 0)::NUMERIC(18, 0) AS total_refunded,
    COALESCE(SUM(bp.charged_amt - bp.refunded_amt), 0)::NUMERIC(18, 0) AS net_collected
FROM hotels h
LEFT JOIN bookings b ON b.hotel_id = h.id
LEFT JOIN booking_pay bp ON bp.booking_id = b.id
GROUP BY h.id, h.code, h.name, h.partner_id;
