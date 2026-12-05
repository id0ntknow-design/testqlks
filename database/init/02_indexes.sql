-- =============================================================================
-- 02_indexes.sql
-- Hệ thống chỉ mục tối ưu tìm phòng trống, check-in, hết hạn giữ chỗ & kiểm toán
-- =============================================================================

-- 1. Partial index: Giảm tập ứng viên khách sạn đã duyệt theo khu vực
CREATE INDEX idx_hotels_location_approved
    ON hotels (location_id)
    WHERE approval_status = 'APPROVED' AND is_active = TRUE;

-- 2. Covering + Partial index: Index-only scan đọc quỹ phòng ngày mở bán
CREATE INDEX idx_inventory_avail_cover
    ON room_inventory (room_type_id, stay_date)
    INCLUDE (total_allotment, booked_count, held_count, nightly_price)
    WHERE is_closed = FALSE;

-- 3. Composite index: Lịch sử đơn của khách hàng theo thời gian mới nhất
CREATE INDEX idx_bookings_customer_created
    ON bookings (customer_id, created_at DESC);

-- 4. Composite index: Tra cứu đơn cần check-in theo khách sạn, trạng thái và ngày nhận phòng
CREATE INDEX idx_bookings_hotel_status_checkin
    ON bookings (hotel_id, status, check_in_date);

-- 5. Partial index: Tìm nhanh các đơn giữ chỗ hết hạn giải phóng quỹ
CREATE INDEX idx_bookings_active_holds
    ON bookings (hold_expires_at)
    WHERE status IN ('HOLD', 'PENDING_PAYMENT');

-- 6. Partial index: Hỗ trợ kiểm tra phòng vật lý trống (Q19) & lịch gán phòng
CREATE INDEX idx_booking_items_assigned_room
    ON booking_items (assigned_room_id)
    WHERE assigned_room_id IS NOT NULL;

-- 7. B-tree index: Hỗ trợ CTE đệ quy trên cây địa điểm
CREATE INDEX idx_locations_parent
    ON locations (parent_id);

-- 8. Composite + GIN index: Truy vết nhật ký kiểm toán
CREATE INDEX idx_audit_entity_time
    ON audit_logs (entity_type, entity_id, created_at DESC);

CREATE INDEX idx_audit_new_data_gin
    ON audit_logs USING GIN (new_data);

-- 9. Composite index: Tổng hợp giao dịch thanh toán theo đơn
CREATE INDEX idx_payments_booking_type_status
    ON payments (booking_id, payment_type, status);
