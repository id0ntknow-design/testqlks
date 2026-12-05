-- =============================================================================
-- q01_to_q20.sql
-- Bộ 20 truy vấn nghiệp vụ (Q01 - Q20) theo Mục V đề cương 3 tác nhân (16 bảng)
-- =============================================================================

\echo '=== Q01: Loại phòng còn đủ số lượng chỗ cho toàn bộ khoảng lưu trú tại điểm đến ==='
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

\echo '=== Q02: Mỗi khách sạn có bao nhiêu đánh giá (kể cả khách sạn chưa được đánh giá) ==='
SELECT h.code,
       h.name,
       h.star_rating,
       COUNT(r.id) AS review_count,
       COALESCE(ROUND(AVG(r.rating), 2), 0.00) AS avg_rating
FROM hotels h
LEFT OUTER JOIN reviews r ON r.hotel_id = h.id
WHERE h.approval_status = 'APPROVED'
  AND h.is_active = TRUE
GROUP BY h.id, h.code, h.name, h.star_rating
ORDER BY review_count DESC, h.code ASC;

\echo '=== Q03: Một đơn đã chốt giá bao nhiêu cho từng loại phòng/đêm và đã thu/hoàn bao nhiêu ==='
WITH pay_summary AS (
    SELECT p.booking_id,
           COALESCE(SUM(p.amount) FILTER (WHERE p.status = 'SUCCESS' AND p.payment_type = 'CHARGE'), 0) AS total_charged,
           COALESCE(SUM(p.amount) FILTER (WHERE p.status = 'SUCCESS' AND p.payment_type = 'REFUND'), 0) AS total_refunded
      FROM payments p
     GROUP BY p.booking_id
)
SELECT b.booking_code,
       b.status,
       u.full_name AS customer_name,
       h.name AS hotel_name,
       rt.name AS room_type_name,
       COUNT(DISTINCT bi.line_no) AS room_count,
       JSONB_AGG(DISTINCT JSONB_BUILD_OBJECT('stay_date', bnr.stay_date, 'qty', bnr.quantity, 'price', bnr.nightly_price_snapshot)) AS night_rates,
       COALESCE(ps.total_charged, 0) AS total_charged,
       COALESCE(ps.total_refunded, 0) AS total_refunded
FROM bookings b
JOIN users u ON u.id = b.customer_id
JOIN hotels h ON h.id = b.hotel_id
JOIN booking_items bi ON bi.booking_id = b.id
JOIN room_types rt ON rt.id = bi.room_type_id
JOIN booking_night_rates bnr ON bnr.booking_id = b.id AND bnr.room_type_id = bi.room_type_id
LEFT JOIN pay_summary ps ON ps.booking_id = b.id
WHERE b.booking_code = 'BK-DEMO-REF01'
GROUP BY b.id, b.booking_code, b.status, u.full_name, h.name, rt.name, ps.total_charged, ps.total_refunded;

\echo '=== Q04: Tỉnh/thành phố được chọn có những địa điểm con và khách sạn nào (CTE đệ quy) ==='
WITH RECURSIVE loc_tree AS (
    SELECT id, parent_id, code, name, level, name::TEXT AS path
      FROM locations
     WHERE code = 'VN-HN'
    UNION ALL
    SELECT c.id, c.parent_id, c.code, c.name, c.level, lt.path || ' > ' || c.name
      FROM locations c
      JOIN loc_tree lt ON c.parent_id = lt.id
)
SELECT h.code, h.name, h.star_rating, lt.level, lt.path AS location_hierarchy
FROM hotels h
JOIN loc_tree lt ON lt.id = h.location_id
WHERE h.approval_status = 'APPROVED'
ORDER BY h.star_rating DESC, h.code;

\echo '=== Q05: Khách sạn có nhiều đánh giá và điểm trung bình >= 4.5 (GROUP BY + HAVING) ==='
-- Ngưỡng >= 1 trên bộ demo (trên tập 10k/100k thay >= 10)
SELECT h.code,
       h.name,
       COUNT(r.id) AS review_count,
       ROUND(AVG(r.rating), 2) AS avg_score
FROM hotels h
JOIN reviews r ON r.hotel_id = h.id
GROUP BY h.id, h.code, h.name
HAVING COUNT(r.id) >= 1
   AND AVG(r.rating) >= 4.5
ORDER BY avg_score DESC;

\echo '=== Q06: Xếp hạng khách sạn theo số đêm phòng hoàn thành lưu trú trong thành phố (DENSE_RANK) ==='
WITH RECURSIVE loc_province AS (
    SELECT id, parent_id, name, id AS root_province_id, name AS province_name
      FROM locations
     WHERE level = 'PROVINCE'
    UNION ALL
    SELECT c.id, c.parent_id, c.name, lp.root_province_id, lp.province_name
      FROM locations c
      JOIN loc_province lp ON c.parent_id = lp.id
),
hotel_room_nights AS (
    SELECT lp.province_name,
           h.code,
           h.name,
           COALESCE(SUM(bnr.quantity) FILTER (WHERE b.status = 'COMPLETED'), 0) AS completed_room_nights
      FROM hotels h
      JOIN loc_province lp ON lp.id = h.location_id
      LEFT JOIN bookings b ON b.hotel_id = h.id
      LEFT JOIN booking_night_rates bnr ON bnr.booking_id = b.id
     WHERE h.approval_status = 'APPROVED'
     GROUP BY lp.province_name, h.id, h.code, h.name
)
SELECT province_name,
       code,
       name,
       completed_room_nights,
       DENSE_RANK() OVER (PARTITION BY province_name ORDER BY completed_room_nights DESC) AS city_rank
FROM hotel_room_nights
ORDER BY province_name, city_rank, code;

\echo '=== Q07: Khách sạn có giá trung bình loại phòng mở bán cao hơn mặt bằng cùng địa điểm ==='
SELECT h.code,
       h.name,
       h.location_id,
       ROUND(AVG(rt.base_price), 0) AS hotel_avg_base_price
FROM hotels h
JOIN room_types rt ON rt.hotel_id = h.id
WHERE h.approval_status = 'APPROVED'
  AND rt.is_active = TRUE
GROUP BY h.id, h.code, h.name, h.location_id
HAVING AVG(rt.base_price) > (
    SELECT AVG(rt2.base_price)
      FROM hotels h2
      JOIN room_types rt2 ON rt2.hotel_id = h2.id
     WHERE h2.location_id = h.location_id
       AND h2.approval_status = 'APPROVED'
       AND rt2.is_active = TRUE
)
ORDER BY hotel_avg_base_price DESC;

\echo '=== Q08: Mỗi tháng, từng khách sạn ghi nhận tiền thu, tiền hoàn và chênh lệch ==='
WITH booking_pay_agg AS (
    SELECT DATE_TRUNC('month', COALESCE(p.paid_at, p.created_at))::DATE AS pay_month,
           b.hotel_id,
           COALESCE(SUM(p.amount) FILTER (WHERE p.payment_type = 'CHARGE' AND p.status = 'SUCCESS'), 0) AS charged_amt,
           COALESCE(SUM(p.amount) FILTER (WHERE p.payment_type = 'REFUND' AND p.status = 'SUCCESS'), 0) AS refunded_amt
      FROM payments p
      JOIN bookings b ON b.id = p.booking_id
     GROUP BY DATE_TRUNC('month', COALESCE(p.paid_at, p.created_at))::DATE, b.hotel_id
)
SELECT bpa.pay_month,
       h.code AS hotel_code,
       h.name AS hotel_name,
       bpa.charged_amt AS total_charged,
       bpa.refunded_amt AS total_refunded,
       (bpa.charged_amt - bpa.refunded_amt) AS net_collected
FROM booking_pay_agg bpa
JOIN hotels h ON h.id = bpa.hotel_id
ORDER BY bpa.pay_month DESC, net_collected DESC, h.code;

\echo '=== Q09: Loại phòng có số ngày mở bán đã hết chỗ (booked_count = total_allotment) trong tháng ==='
SELECT h.code AS hotel_code,
       rt.code AS room_type_code,
       rt.name AS room_type_name,
       COUNT(*) FILTER (WHERE ri.is_closed = FALSE AND ri.total_allotment > 0 AND ri.booked_count = ri.total_allotment) AS sold_out_days
FROM room_inventory ri
JOIN room_types rt ON rt.id = ri.room_type_id
JOIN hotels h ON h.id = rt.hotel_id
WHERE ri.stay_date >= DATE_TRUNC('month', CURRENT_DATE)::DATE
  AND ri.stay_date < (DATE_TRUNC('month', CURRENT_DATE) + INTERVAL '1 month')::DATE
GROUP BY h.code, rt.id, rt.code, rt.name
HAVING COUNT(*) FILTER (WHERE ri.is_closed = FALSE AND ri.total_allotment > 0 AND ri.booked_count = ri.total_allotment) >= 0
ORDER BY sold_out_days DESC, h.code;

\echo '=== Q10: Tiền thu ròng lũy kế theo ngày của từng khách sạn trong kỳ (SUM OVER) ==='
WITH daily_hotel_net AS (
    SELECT h.code AS hotel_code,
           DATE_TRUNC('day', COALESCE(p.paid_at, p.created_at))::DATE AS pay_date,
           SUM(CASE WHEN p.payment_type = 'CHARGE' THEN p.amount ELSE -p.amount END) AS daily_net
      FROM payments p
      JOIN bookings b ON b.id = p.booking_id
      JOIN hotels h ON h.id = b.hotel_id
     WHERE p.status = 'SUCCESS'
     GROUP BY h.code, DATE_TRUNC('day', COALESCE(p.paid_at, p.created_at))::DATE
)
SELECT hotel_code,
       pay_date,
       daily_net,
       SUM(daily_net) OVER (PARTITION BY hotel_code ORDER BY pay_date ASC ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS cumulative_net
FROM daily_hotel_net
ORDER BY hotel_code, pay_date;

\echo '=== Q11: Khách sạn sở hữu đầy đủ mọi tiện ích khách chọn (Phép chia quan hệ) ==='
WITH required_amenities AS (
    SELECT id FROM amenities WHERE code IN ('FREE_WIFI', 'POOL', 'PARKING')
)
SELECT h.code, h.name, h.star_rating
FROM hotels h
WHERE h.approval_status = 'APPROVED'
  AND NOT EXISTS (
      SELECT 1
        FROM required_amenities ra
       WHERE NOT EXISTS (
           SELECT 1
             FROM hotel_amenities ha
            WHERE ha.hotel_id = h.id
              AND ha.amenity_id = ra.id
       )
  )
ORDER BY h.code;

\echo '=== Q12: Khách sạn đã duyệt chưa có đơn trong 30 ngày qua ở trạng thái CONFIRMED/CHECKED_IN/COMPLETED ==='
SELECT h.code, h.name
FROM hotels h
WHERE h.approval_status = 'APPROVED'
  AND h.is_active = TRUE
  AND NOT EXISTS (
      SELECT 1
        FROM bookings b
       WHERE b.hotel_id = h.id
         AND b.created_at >= NOW() - INTERVAL '30 days'
         AND b.status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED')
  )
ORDER BY h.code;

\echo '=== Q13: Khách sạn có tỷ lệ hủy cao nhất trong kỳ (HAVING >= 1 trên demo; >= 20 trên 10k) ==='
WITH hotel_cancel_stats AS (
    SELECT h.id,
           h.code,
           h.name,
           COUNT(b.id) AS total_orders,
           COUNT(b.id) FILTER (WHERE b.status = 'CANCELLED') AS cancelled_orders
      FROM hotels h
      JOIN bookings b ON b.hotel_id = h.id
     GROUP BY h.id, h.code, h.name
    HAVING COUNT(b.id) >= 1
)
SELECT code,
       name,
       total_orders,
       cancelled_orders,
       ROUND(cancelled_orders::NUMERIC * 100.0 / NULLIF(total_orders, 0), 2) AS cancel_rate_pct
FROM hotel_cancel_stats
ORDER BY cancel_rate_pct DESC, total_orders DESC, code;

\echo '=== Q14: Công suất đặt phòng theo tháng của mỗi khách sạn ==='
SELECT h.code AS hotel_code,
       h.name AS hotel_name,
       DATE_TRUNC('month', ri.stay_date)::DATE AS stay_month,
       SUM(ri.total_allotment) AS total_allotment,
       SUM(ri.booked_count) AS total_booked,
       ROUND(SUM(ri.booked_count)::NUMERIC * 100.0 / NULLIF(SUM(ri.total_allotment), 0), 2) AS occupancy_pct
FROM hotels h
JOIN room_types rt ON rt.hotel_id = h.id
JOIN room_inventory ri ON ri.room_type_id = rt.id
GROUP BY h.id, h.code, h.name, DATE_TRUNC('month', ri.stay_date)::DATE
ORDER BY stay_month DESC, occupancy_pct DESC, h.code;

\echo '=== Q15: Những đơn đang giữ đã đến hạn giải phóng chỗ ==='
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

\echo '=== Q16: Những đơn đã xác nhận sẽ nhận phòng hôm nay ở khách sạn của đối tác ==='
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

\echo '=== Q17: Những khách sạn có đơn đã hoàn thành nhưng chưa được khách đánh giá ==='
SELECT DISTINCT h.code AS hotel_code,
       h.name AS hotel_name,
       b.booking_code,
       b.check_out_date
FROM bookings b
JOIN hotels h ON h.id = b.hotel_id
LEFT JOIN reviews r ON r.booking_id = b.id
WHERE b.status = 'COMPLETED'
  AND r.id IS NULL
ORDER BY h.code, b.check_out_date;

\echo '=== Q18: Đối chiếu chênh lệch bookings.total_amount và tổng booking_night_rates ==='
SELECT b.id,
       b.booking_code,
       b.total_amount,
       COALESCE(SUM(bnr.quantity * bnr.nightly_price_snapshot), 0) AS sum_night_rates
FROM bookings b
JOIN booking_night_rates bnr ON bnr.booking_id = b.id
GROUP BY b.id, b.booking_code, b.total_amount
HAVING b.total_amount <> COALESCE(SUM(bnr.quantity * bnr.nightly_price_snapshot), 0);

\echo '=== Q19: Phòng vật lý đúng loại còn có thể gán trong khoảng ngày được chọn ==='
SELECT h.code AS hotel_code,
       rt.code AS room_type_code,
       r.id AS room_id,
       r.room_number,
       r.floor,
       r.status
FROM rooms r
JOIN room_types rt ON rt.id = r.room_type_id
JOIN hotels h ON h.id = rt.hotel_id
WHERE h.code = 'HTL-HCM-01'
  AND r.status NOT IN ('MAINTENANCE', 'OUT_OF_SERVICE')
  AND NOT EXISTS (
      SELECT 1
        FROM booking_items bi
       WHERE bi.assigned_room_id = r.id
         AND bi.is_active_stay = TRUE
         AND bi.stay_period && daterange(CURRENT_DATE, CURRENT_DATE + 2, '[)')
  )
ORDER BY rt.code, r.room_number;

\echo '=== Q20: Ai đã đổi trạng thái đơn hoặc duyệt khách sạn trong 30 ngày gần nhất (JSONB) ==='
SELECT al.id,
       al.created_at,
       COALESCE(u.full_name, 'SYSTEM') AS actor_name,
       u.role AS actor_role,
       al.action,
       al.entity_type,
       al.entity_id,
       COALESCE(al.old_data->>'status', al.old_data->>'approval_status') AS old_state,
       COALESCE(al.new_data->>'status', al.new_data->>'approval_status') AS new_state
FROM audit_logs al
LEFT JOIN users u ON u.id = al.actor_id
WHERE al.created_at >= NOW() - INTERVAL '30 days'
ORDER BY al.created_at DESC, al.id DESC
LIMIT 25;
