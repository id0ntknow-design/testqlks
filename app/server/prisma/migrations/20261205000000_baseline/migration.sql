BEGIN;

-- =============================================================================
-- 01_schema_tables.sql
-- Lược đồ 16 bảng vật lý cho Hệ thống Đặt phòng Khách sạn Trực tuyến (3 tác nhân)
-- PostgreSQL 18 | btree_gist | Chuẩn >= 3NF | Ràng buộc toàn vẹn BR01-BR14
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- -----------------------------------------------------------------------------
-- NHÓM 1: TÀI KHOẢN VÀ ĐỐI TÁC (2 bảng)
-- -----------------------------------------------------------------------------

-- 1. users: Tài khoản 03 vai trò (A01 ADMIN, A02 PARTNER, A03 CUSTOMER)
CREATE TABLE users (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email         VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    full_name     VARCHAR(150) NOT NULL,
    phone         VARCHAR(20),
    role          VARCHAR(20)  NOT NULL
        CONSTRAINT chk_users_role CHECK (role IN ('ADMIN', 'PARTNER', 'CUSTOMER')),
    is_active     BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- 2. partner_profiles: Hồ sơ kinh doanh của đối tác (1-1 với users, tránh NULL trên users)
CREATE TABLE partner_profiles (
    user_id          BIGINT       PRIMARY KEY
        REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    business_name    VARCHAR(200) NOT NULL,
    tax_code         VARCHAR(50)  NOT NULL UNIQUE,
    contact_phone    VARCHAR(20)  NOT NULL,
    kyc_status       VARCHAR(20)  NOT NULL DEFAULT 'PENDING'
        CONSTRAINT chk_partner_kyc_status CHECK (kyc_status IN ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED')),
    rejection_reason TEXT,
    verified_by      BIGINT
        REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
    verified_at      TIMESTAMPTZ,
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- NHÓM 2: KHÁCH SẠN VÀ DANH MỤC (4 bảng)
-- -----------------------------------------------------------------------------

-- 3. locations: Cây phân cấp địa điểm tự tham chiếu
CREATE TABLE locations (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    parent_id  BIGINT
        REFERENCES locations(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    code       VARCHAR(50)  NOT NULL UNIQUE,
    name       VARCHAR(150) NOT NULL,
    level      VARCHAR(20)  NOT NULL
        CONSTRAINT chk_locations_level CHECK (level IN ('COUNTRY', 'PROVINCE', 'DISTRICT', 'AREA')),
    created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_locations_no_self_parent CHECK (parent_id IS DISTINCT FROM id)
);

-- 4. amenities: Danh mục tiện ích dùng chung
CREATE TABLE amenities (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code       VARCHAR(50)  NOT NULL UNIQUE,
    name       VARCHAR(120) NOT NULL,
    category   VARCHAR(50)  NOT NULL
        CONSTRAINT chk_amenities_category CHECK (category IN ('GENERAL', 'ROOM', 'DINING', 'WELLNESS', 'BUSINESS', 'ACCESSIBILITY')),
    created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- 5. hotels: Thông tin khách sạn thuộc đối tác
CREATE TABLE hotels (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    partner_id      BIGINT       NOT NULL
        REFERENCES partner_profiles(user_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    location_id     BIGINT       NOT NULL
        REFERENCES locations(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    code            VARCHAR(50)  NOT NULL UNIQUE,
    name            VARCHAR(200) NOT NULL,
    address         VARCHAR(300) NOT NULL,
    description     TEXT,
    star_rating     SMALLINT     NOT NULL
        CONSTRAINT chk_hotels_star_rating CHECK (star_rating BETWEEN 1 AND 5),
    approval_status VARCHAR(20)  NOT NULL DEFAULT 'PENDING'
        CONSTRAINT chk_hotels_approval_status CHECK (approval_status IN ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED')),
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- 6. hotel_amenities: Liên kết N-N giữa khách sạn và tiện ích
CREATE TABLE hotel_amenities (
    hotel_id   BIGINT NOT NULL
        REFERENCES hotels(id) ON DELETE CASCADE ON UPDATE CASCADE,
    amenity_id BIGINT NOT NULL
        REFERENCES amenities(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    PRIMARY KEY (hotel_id, amenity_id)
);

-- -----------------------------------------------------------------------------
-- NHÓM 3: PHÒNG VÀ CHÍNH SÁCH (4 bảng)
-- -----------------------------------------------------------------------------

-- 7. cancellation_policies: Chính sách hủy phòng theo khách sạn
CREATE TABLE cancellation_policies (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    hotel_id          BIGINT        NOT NULL
        REFERENCES hotels(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    name              VARCHAR(150)  NOT NULL,
    free_cancel_hours INT           NOT NULL
        CONSTRAINT chk_policies_free_hours CHECK (free_cancel_hours >= 0),
    penalty_percent   NUMERIC(5, 2) NOT NULL
        CONSTRAINT chk_policies_penalty CHECK (penalty_percent BETWEEN 0 AND 100),
    is_default        BOOLEAN       NOT NULL DEFAULT FALSE,
    created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_cancellation_policies_id_hotel UNIQUE (id, hotel_id)
);

-- Mỗi khách sạn có tối đa 01 chính sách mặc định
CREATE UNIQUE INDEX uq_cancellation_policies_default
    ON cancellation_policies (hotel_id)
    WHERE is_default = TRUE;

-- 8. room_types: Hạng phòng thuộc khách sạn
CREATE TABLE room_types (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    hotel_id     BIGINT         NOT NULL
        REFERENCES hotels(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    code         VARCHAR(50)    NOT NULL,
    name         VARCHAR(150)   NOT NULL,
    description  TEXT,
    max_adults   SMALLINT       NOT NULL
        CONSTRAINT chk_room_types_max_adults CHECK (max_adults > 0),
    max_children SMALLINT       NOT NULL DEFAULT 0
        CONSTRAINT chk_room_types_max_children CHECK (max_children >= 0),
    base_price   NUMERIC(18, 0) NOT NULL
        CONSTRAINT chk_room_types_base_price CHECK (base_price >= 0),
    total_rooms  INT            NOT NULL
        CONSTRAINT chk_room_types_total_rooms CHECK (total_rooms > 0),
    is_active    BOOLEAN        NOT NULL DEFAULT TRUE,
    created_at   TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_room_types_hotel_code UNIQUE (hotel_id, code),
    CONSTRAINT uq_room_types_id_hotel UNIQUE (id, hotel_id)
);

-- 9. rooms: Phòng vật lý cụ thể
CREATE TABLE rooms (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    room_type_id BIGINT      NOT NULL
        REFERENCES room_types(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    room_number  VARCHAR(30) NOT NULL,
    floor        SMALLINT,
    status       VARCHAR(20) NOT NULL DEFAULT 'AVAILABLE'
        CONSTRAINT chk_rooms_status CHECK (status IN ('AVAILABLE', 'OCCUPIED', 'MAINTENANCE', 'OUT_OF_SERVICE')),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_rooms_type_number UNIQUE (room_type_id, room_number),
    CONSTRAINT uq_rooms_id_type UNIQUE (id, room_type_id)
);

-- 10. room_inventory: Quỹ phòng và giá theo từng đêm
CREATE TABLE room_inventory (
    room_type_id    BIGINT         NOT NULL
        REFERENCES room_types(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    stay_date       DATE           NOT NULL,
    total_allotment INT            NOT NULL
        CONSTRAINT chk_inventory_allotment CHECK (total_allotment >= 0),
    booked_count    INT            NOT NULL DEFAULT 0
        CONSTRAINT chk_inventory_booked CHECK (booked_count >= 0),
    held_count      INT            NOT NULL DEFAULT 0
        CONSTRAINT chk_inventory_held CHECK (held_count >= 0),
    nightly_price   NUMERIC(18, 0) NOT NULL
        CONSTRAINT chk_inventory_price CHECK (nightly_price >= 0),
    is_closed       BOOLEAN        NOT NULL DEFAULT FALSE,
    updated_at      TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    PRIMARY KEY (room_type_id, stay_date),
    CONSTRAINT chk_inventory_capacity CHECK (booked_count + held_count <= total_allotment)
);

-- -----------------------------------------------------------------------------
-- NHÓM 4: ĐẶT PHÒNG VÀ LƯU TRÚ (5 bảng)
-- -----------------------------------------------------------------------------

-- 11. bookings: Đơn đặt phòng (kèm snapshot điều kiện hủy BR07)
CREATE TABLE bookings (
    id                         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    booking_code               VARCHAR(32)    NOT NULL UNIQUE,
    customer_id                BIGINT         NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    hotel_id                   BIGINT         NOT NULL
        REFERENCES hotels(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    policy_id                  BIGINT         NOT NULL,
    check_in_date              DATE           NOT NULL,
    check_out_date             DATE           NOT NULL,
    guest_count                SMALLINT       NOT NULL
        CONSTRAINT chk_bookings_guest_count CHECK (guest_count > 0),
    status                     VARCHAR(20)    NOT NULL DEFAULT 'HOLD'
        CONSTRAINT chk_bookings_status CHECK (status IN ('HOLD', 'PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED')),
    free_cancel_hours_snapshot INT            NOT NULL
        CONSTRAINT chk_bookings_free_cancel_snap CHECK (free_cancel_hours_snapshot >= 0),
    penalty_percent_snapshot   NUMERIC(5, 2)  NOT NULL
        CONSTRAINT chk_bookings_penalty_snap CHECK (penalty_percent_snapshot BETWEEN 0 AND 100),
    total_amount               NUMERIC(18, 0) NOT NULL
        CONSTRAINT chk_bookings_total CHECK (total_amount >= 0),
    hold_expires_at            TIMESTAMPTZ,
    cancelled_at               TIMESTAMPTZ,
    cancel_reason              TEXT,
    created_at                 TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at                 TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_bookings_dates CHECK (check_out_date > check_in_date),
    CONSTRAINT fk_bookings_policy_hotel FOREIGN KEY (policy_id, hotel_id)
        REFERENCES cancellation_policies(id, hotel_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT uq_bookings_id_hotel UNIQUE (id, hotel_id)
);

-- 12. booking_items: Thực thể yếu chi tiết từng phòng trong đơn + EXCLUDE USING GiST
CREATE TABLE booking_items (
    booking_id       BIGINT         NOT NULL,
    line_no          INT            NOT NULL
        CONSTRAINT chk_booking_items_line_no CHECK (line_no > 0),
    hotel_id         BIGINT         NOT NULL,
    room_type_id     BIGINT         NOT NULL,
    assigned_room_id BIGINT,
    quantity         INT            NOT NULL
        CONSTRAINT chk_booking_items_qty CHECK (quantity > 0),
    nights           INT            NOT NULL
        CONSTRAINT chk_booking_items_nights CHECK (nights > 0),
    unit_price_avg   NUMERIC(18, 0) NOT NULL
        CONSTRAINT chk_booking_items_unit_price CHECK (unit_price_avg >= 0),
    line_total       NUMERIC(18, 0) NOT NULL
        CONSTRAINT chk_booking_items_line_total CHECK (line_total >= 0),
    stay_period      DATERANGE      NOT NULL
        CONSTRAINT chk_booking_items_stay_period CHECK (NOT isempty(stay_period)),
    is_active_stay   BOOLEAN        NOT NULL DEFAULT FALSE,
    PRIMARY KEY (booking_id, line_no),
    CONSTRAINT fk_booking_items_booking FOREIGN KEY (booking_id)
        REFERENCES bookings(id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_booking_items_booking_hotel FOREIGN KEY (booking_id, hotel_id)
        REFERENCES bookings(id, hotel_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_booking_items_room_type_hotel FOREIGN KEY (room_type_id, hotel_id)
        REFERENCES room_types(id, hotel_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_booking_items_assigned_room FOREIGN KEY (assigned_room_id, room_type_id)
        REFERENCES rooms(id, room_type_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT excl_booking_items_room_overlap EXCLUDE USING GIST (
        assigned_room_id WITH =,
        stay_period WITH &&
    ) WHERE (assigned_room_id IS NOT NULL AND is_active_stay = TRUE)
);

-- 13. booking_night_rates: Thực thể yếu snapshot đơn giá từng đêm theo loại phòng
CREATE TABLE booking_night_rates (
    booking_id             BIGINT         NOT NULL
        REFERENCES bookings(id) ON DELETE CASCADE ON UPDATE CASCADE,
    room_type_id           BIGINT         NOT NULL
        REFERENCES room_types(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    stay_date              DATE           NOT NULL,
    quantity               INT            NOT NULL
        CONSTRAINT chk_bnr_qty CHECK (quantity > 0),
    nightly_price_snapshot NUMERIC(18, 0) NOT NULL
        CONSTRAINT chk_bnr_price CHECK (nightly_price_snapshot >= 0),
    PRIMARY KEY (booking_id, room_type_id, stay_date)
);

-- 14. payments: Giao dịch thu tiền (CHARGE) và hoàn tiền (REFUND)
CREATE TABLE payments (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    booking_id      BIGINT         NOT NULL
        REFERENCES bookings(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    payment_type    VARCHAR(20)    NOT NULL
        CONSTRAINT chk_payments_type CHECK (payment_type IN ('CHARGE', 'REFUND')),
    method          VARCHAR(30)    NOT NULL
        CONSTRAINT chk_payments_method CHECK (method IN ('MOCK_CARD', 'MOCK_BANK_TRANSFER', 'MOCK_WALLET', 'INTERNAL_ADJUSTMENT')),
    amount          NUMERIC(18, 0) NOT NULL
        CONSTRAINT chk_payments_amount CHECK (amount > 0),
    status          VARCHAR(20)    NOT NULL DEFAULT 'PENDING'
        CONSTRAINT chk_payments_status CHECK (status IN ('PENDING', 'SUCCESS', 'FAILED')),
    idempotency_key VARCHAR(100)   NOT NULL UNIQUE,
    paid_at         TIMESTAMPTZ,
    created_at      TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

-- 15. reviews: Đánh giá sau lưu trú (1-1 với bookings)
CREATE TABLE reviews (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    booking_id  BIGINT      NOT NULL UNIQUE
        REFERENCES bookings(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    customer_id BIGINT      NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    hotel_id    BIGINT      NOT NULL
        REFERENCES hotels(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    rating      SMALLINT    NOT NULL
        CONSTRAINT chk_reviews_rating CHECK (rating BETWEEN 1 AND 5),
    comment     TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- NHÓM 5: KIỂM TOÁN (1 bảng)
-- -----------------------------------------------------------------------------

-- 16. audit_logs: Nhật ký kiểm toán thay đổi trạng thái đơn & duyệt khách sạn
CREATE TABLE audit_logs (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_id    BIGINT
        REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
    action      VARCHAR(50) NOT NULL,
    entity_type VARCHAR(50) NOT NULL,
    entity_id   VARCHAR(64) NOT NULL,
    old_data    JSONB,
    new_data    JSONB,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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

-- =============================================================================
-- 03_functions.sql
-- 02 Function nghiệp vụ:
--   1. fn_calculate_booking_quote (nhận JSONB đa loại phòng + nạp chồng 1 loại phòng)
--   2. fn_calculate_refund_amount (dựa theo snapshot chính sách hủy trên đơn BR07)
-- =============================================================================

CREATE OR REPLACE FUNCTION fn_calculate_booking_quote(
    p_hotel_id  BIGINT,
    p_items     JSONB,
    p_check_in  DATE,
    p_check_out DATE
)
RETURNS TABLE (
    total_amount NUMERIC(18, 0),
    nights       INT
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_nights        INT;
    v_hotel_ok      BOOLEAN;
    v_total         NUMERIC(18, 0) := 0;
    v_item          RECORD;
    v_avail_nights  INT;
    v_item_subtotal NUMERIC(18, 0);
BEGIN
    IF p_check_in IS NULL OR p_check_out IS NULL OR p_check_out <= p_check_in THEN
        RAISE EXCEPTION 'CHECK_OUT_MUST_BE_AFTER_CHECK_IN'
            USING ERRCODE = 'P0001';
    END IF;

    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'INVALID_BOOKING_ITEMS'
            USING ERRCODE = 'P0001';
    END IF;

    SELECT (h.approval_status = 'APPROVED' AND h.is_active)
      INTO v_hotel_ok
      FROM hotels h
     WHERE h.id = p_hotel_id;

    IF NOT FOUND OR NOT v_hotel_ok THEN
        RAISE EXCEPTION 'HOTEL_NOT_AVAILABLE'
            USING ERRCODE = 'P0001';
    END IF;

    v_nights := (p_check_out - p_check_in);

    FOR v_item IN
        SELECT (elem->>'room_type_id')::BIGINT AS room_type_id,
               SUM((elem->>'quantity')::INT)  AS quantity,
               MIN((elem->>'quantity')::INT)  AS min_qty
          FROM jsonb_array_elements(p_items) AS elem
         GROUP BY (elem->>'room_type_id')::BIGINT
         ORDER BY (elem->>'room_type_id')::BIGINT ASC
    LOOP
        IF v_item.room_type_id IS NULL OR v_item.min_qty IS NULL OR v_item.min_qty <= 0 THEN
            RAISE EXCEPTION 'INVALID_ITEM_QUANTITY'
                USING ERRCODE = 'P0001';
        END IF;

        IF NOT EXISTS (
            SELECT 1
              FROM room_types rt
             WHERE rt.id = v_item.room_type_id
               AND rt.hotel_id = p_hotel_id
               AND rt.is_active = TRUE
        ) THEN
            RAISE EXCEPTION 'ROOM_TYPE_NOT_IN_HOTEL'
                USING ERRCODE = 'P0001';
        END IF;

        SELECT COUNT(*)::INT,
               COALESCE(SUM(ri.nightly_price * v_item.quantity), 0)::NUMERIC(18, 0)
          INTO v_avail_nights, v_item_subtotal
          FROM room_inventory ri
         WHERE ri.room_type_id = v_item.room_type_id
           AND ri.stay_date >= p_check_in
           AND ri.stay_date < p_check_out
           AND ri.is_closed = FALSE
           AND (ri.total_allotment - ri.booked_count - ri.held_count) >= v_item.quantity;

        IF v_avail_nights <> v_nights THEN
            RAISE EXCEPTION 'INSUFFICIENT_ROOM_INVENTORY'
                USING ERRCODE = 'P0002',
                      DETAIL = format('Loại phòng %s không đủ %s phòng trống cho %s đêm.', v_item.room_type_id, v_item.quantity, v_nights);
        END IF;

        v_total := v_total + v_item_subtotal;
    END LOOP;

    total_amount := v_total;
    nights       := v_nights;
    RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION fn_calculate_booking_quote(
    p_room_type_id BIGINT,
    p_check_in     DATE,
    p_check_out    DATE,
    p_qty          INT
)
RETURNS TABLE (
    total_amount NUMERIC(18, 0),
    nights       INT
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_hotel_id BIGINT;
BEGIN
    SELECT rt.hotel_id
      INTO v_hotel_id
      FROM room_types rt
     WHERE rt.id = p_room_type_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ROOM_TYPE_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    RETURN QUERY
    SELECT q.total_amount, q.nights
      FROM fn_calculate_booking_quote(
               v_hotel_id,
               jsonb_build_array(jsonb_build_object('room_type_id', p_room_type_id, 'quantity', p_qty)),
               p_check_in,
               p_check_out
           ) AS q;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. fn_calculate_refund_amount(p_booking_id, p_cancel_time)
--    Đọc snapshot free_cancel_hours_snapshot & penalty_percent_snapshot trên bookings
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_calculate_refund_amount(
    p_booking_id  BIGINT,
    p_cancel_time TIMESTAMPTZ DEFAULT NOW()
)
RETURNS TABLE (
    refundable_amount NUMERIC(18, 0),
    penalty_amount    NUMERIC(18, 0),
    penalty_percent   NUMERIC(5, 2),
    paid_amount       NUMERIC(18, 0),
    is_free_cancel    BOOLEAN
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_check_in       DATE;
    v_free_hours     INT;
    v_policy_penalty NUMERIC(5, 2);
    v_free_deadline  TIMESTAMPTZ;
    v_net_paid       NUMERIC(18, 0);
BEGIN
    SELECT b.check_in_date, b.free_cancel_hours_snapshot, b.penalty_percent_snapshot
      INTO v_check_in, v_free_hours, v_policy_penalty
      FROM bookings b
     WHERE b.id = p_booking_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'BOOKING_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    SELECT GREATEST(
               COALESCE(SUM(CASE WHEN payment_type = 'CHARGE' THEN amount ELSE 0 END), 0) -
               COALESCE(SUM(CASE WHEN payment_type = 'REFUND' THEN amount ELSE 0 END), 0),
               0
           )::NUMERIC(18, 0)
      INTO v_net_paid
      FROM payments
     WHERE booking_id = p_booking_id
       AND status = 'SUCCESS';

    v_free_deadline := ((v_check_in::TIMESTAMP + INTERVAL '14 hours') AT TIME ZONE 'Asia/Ho_Chi_Minh')
                       - make_interval(hours => v_free_hours);

    paid_amount := v_net_paid;

    IF p_cancel_time <= v_free_deadline THEN
        is_free_cancel    := TRUE;
        penalty_percent   := 0.00;
        penalty_amount    := 0;
        refundable_amount := v_net_paid;
    ELSE
        is_free_cancel    := FALSE;
        penalty_percent   := v_policy_penalty;
        penalty_amount    := ROUND(v_net_paid * v_policy_penalty / 100.0, 0);
        refundable_amount := GREATEST(v_net_paid - penalty_amount, 0);
    END IF;

    RETURN NEXT;
END;
$$;

-- =============================================================================
-- 04_procedures.sql
-- Stored Procedures giao dịch nguyên tử (3 SP chính + 3 SP vận hành):
--   1. sp_create_booking_hold (đa phòng/loại phòng JSONB + nạp chồng 1 loại phòng)
--   2. sp_confirm_booking_payment (idempotency_key + held_count -> booked_count)
--   3. sp_cancel_booking (hủy toàn bộ đơn trước check-in, hoàn tiền theo snapshot)
--   4. sp_release_expired_holds (giải phóng đơn HOLD quá hạn)
--   5. sp_check_in_booking & sp_check_out_booking (gán/trả phòng vật lý đồng thời)
-- =============================================================================

CREATE SEQUENCE IF NOT EXISTS seq_booking_code START 1000;

-- -----------------------------------------------------------------------------
-- 1. sp_create_booking_hold
-- -----------------------------------------------------------------------------
CREATE OR REPLACE PROCEDURE sp_create_booking_hold(
    IN  p_customer_id  BIGINT,
    IN  p_hotel_id     BIGINT,
    IN  p_items        JSONB,
    IN  p_check_in     DATE,
    IN  p_check_out    DATE,
    IN  p_guest_count  SMALLINT,
    IN  p_hold_minutes INT,
    OUT p_booking_id   BIGINT,
    OUT p_booking_code VARCHAR
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_hold_mins      INT := COALESCE(p_hold_minutes, 15);
    v_nights         INT;
    v_hotel_ok       BOOLEAN;
    v_policy_id      BIGINT;
    v_free_hours     INT;
    v_penalty_pct    NUMERIC(5, 2);
    v_total          NUMERIC(18, 0) := 0;
    v_total_capacity INT := 0;
    v_item           RECORD;
    v_night_row      RECORD;
    v_locked_nights  INT;
    v_item_room_sum  NUMERIC(18, 0);
    v_line_no        INT := 0;
    v_i              INT;
BEGIN
    PERFORM set_config('app.current_actor_id', COALESCE(p_customer_id::TEXT, ''), TRUE);

    IF p_check_in IS NULL OR p_check_out IS NULL OR p_check_out <= p_check_in THEN
        RAISE EXCEPTION 'CHECK_OUT_MUST_BE_AFTER_CHECK_IN' USING ERRCODE = 'P0001';
    END IF;
    IF p_check_in < (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::DATE THEN
        RAISE EXCEPTION 'CHECK_IN_DATE_IN_PAST' USING ERRCODE = 'P0001';
    END IF;
    IF p_guest_count IS NULL OR p_guest_count <= 0 THEN
        RAISE EXCEPTION 'INVALID_GUEST_COUNT' USING ERRCODE = 'P0001';
    END IF;
    IF v_hold_mins <= 0 THEN
        RAISE EXCEPTION 'INVALID_HOLD_MINUTES' USING ERRCODE = 'P0001';
    END IF;
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'INVALID_BOOKING_ITEMS' USING ERRCODE = 'P0001';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM users WHERE id = p_customer_id AND is_active = TRUE) THEN
        RAISE EXCEPTION 'CUSTOMER_NOT_ACTIVE' USING ERRCODE = 'P0001';
    END IF;

    SELECT (h.approval_status = 'APPROVED' AND h.is_active)
      INTO v_hotel_ok
      FROM hotels h
     WHERE h.id = p_hotel_id;

    IF NOT FOUND OR NOT v_hotel_ok THEN
        RAISE EXCEPTION 'HOTEL_NOT_AVAILABLE' USING ERRCODE = 'P0001';
    END IF;

    SELECT cp.id, cp.free_cancel_hours, cp.penalty_percent
      INTO v_policy_id, v_free_hours, v_penalty_pct
      FROM cancellation_policies cp
     WHERE cp.hotel_id = p_hotel_id
     ORDER BY cp.is_default DESC, cp.id ASC
     LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'CANCELLATION_POLICY_MISSING' USING ERRCODE = 'P0001';
    END IF;

    v_nights := (p_check_out - p_check_in);

    -- Khóa room_inventory theo thứ tự (room_type_id ASC, stay_date ASC) chống deadlock
    FOR v_item IN
        SELECT (elem->>'room_type_id')::BIGINT AS room_type_id,
               SUM((elem->>'quantity')::INT)  AS quantity,
               MIN((elem->>'quantity')::INT)  AS min_qty
          FROM jsonb_array_elements(p_items) AS elem
         GROUP BY (elem->>'room_type_id')::BIGINT
         ORDER BY (elem->>'room_type_id')::BIGINT ASC
    LOOP
        IF v_item.room_type_id IS NULL OR v_item.min_qty IS NULL OR v_item.min_qty <= 0 THEN
            RAISE EXCEPTION 'INVALID_ITEM_QUANTITY' USING ERRCODE = 'P0001';
        END IF;

        PERFORM 1
          FROM room_types rt
         WHERE rt.id = v_item.room_type_id
           AND rt.hotel_id = p_hotel_id
           AND rt.is_active = TRUE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'ROOM_TYPE_NOT_IN_HOTEL' USING ERRCODE = 'P0001';
        END IF;

        SELECT v_total_capacity + ((rt.max_adults + rt.max_children) * v_item.quantity)
          INTO v_total_capacity
          FROM room_types rt
         WHERE rt.id = v_item.room_type_id;

        v_locked_nights := 0;
        FOR v_night_row IN
            SELECT ri.stay_date, ri.total_allotment, ri.booked_count, ri.held_count, ri.nightly_price, ri.is_closed
              FROM room_inventory ri
             WHERE ri.room_type_id = v_item.room_type_id
               AND ri.stay_date >= p_check_in
               AND ri.stay_date < p_check_out
             ORDER BY ri.stay_date ASC
             FOR UPDATE
        LOOP
            IF v_night_row.is_closed THEN
                RAISE EXCEPTION 'ROOM_INVENTORY_CLOSED'
                    USING ERRCODE = 'P0002',
                          DETAIL = format('Loại phòng %s đã đóng bán ngày %s.', v_item.room_type_id, v_night_row.stay_date);
            END IF;
            IF (v_night_row.booked_count + v_night_row.held_count + v_item.quantity) > v_night_row.total_allotment THEN
                RAISE EXCEPTION 'INSUFFICIENT_ROOM_INVENTORY'
                    USING ERRCODE = 'P0002',
                          DETAIL = format('Loại phòng %s không đủ %s phòng trống ngày %s.', v_item.room_type_id, v_item.quantity, v_night_row.stay_date);
            END IF;
            v_locked_nights := v_locked_nights + 1;
            v_total := v_total + (v_night_row.nightly_price * v_item.quantity);
        END LOOP;

        IF v_locked_nights <> v_nights THEN
            RAISE EXCEPTION 'MISSING_INVENTORY_CALENDAR'
                USING ERRCODE = 'P0002',
                      DETAIL = format('Loại phòng %s chưa mở đủ lịch quỹ phòng cho %s đêm.', v_item.room_type_id, v_nights);
        END IF;
    END LOOP;

    IF v_total_capacity < p_guest_count THEN
        RAISE EXCEPTION 'EXCEEDS_MAX_OCCUPANCY' USING ERRCODE = 'P0001';
    END IF;

    p_booking_code := 'BK-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' || LPAD(nextval('seq_booking_code')::TEXT, 6, '0');

    INSERT INTO bookings (
        booking_code, customer_id, hotel_id, policy_id,
        check_in_date, check_out_date, guest_count, status,
        free_cancel_hours_snapshot, penalty_percent_snapshot,
        total_amount, hold_expires_at
    )
    VALUES (
        p_booking_code, p_customer_id, p_hotel_id, v_policy_id,
        p_check_in, p_check_out, p_guest_count, 'HOLD',
        v_free_hours, v_penalty_pct,
        v_total, NOW() + make_interval(mins => v_hold_mins)
    )
    RETURNING id INTO p_booking_id;

    -- Tăng held_count, lưu snapshot giá đêm và tách booking_items mỗi phòng 1 dòng
    FOR v_item IN
        SELECT (elem->>'room_type_id')::BIGINT AS room_type_id,
               SUM((elem->>'quantity')::INT)  AS quantity
          FROM jsonb_array_elements(p_items) AS elem
         GROUP BY (elem->>'room_type_id')::BIGINT
         ORDER BY (elem->>'room_type_id')::BIGINT ASC
    LOOP
        UPDATE room_inventory
           SET held_count = held_count + v_item.quantity,
               updated_at = NOW()
         WHERE room_type_id = v_item.room_type_id
           AND stay_date >= p_check_in
           AND stay_date < p_check_out;

        INSERT INTO booking_night_rates (booking_id, room_type_id, stay_date, quantity, nightly_price_snapshot)
        SELECT p_booking_id, ri.room_type_id, ri.stay_date, v_item.quantity, ri.nightly_price
          FROM room_inventory ri
         WHERE ri.room_type_id = v_item.room_type_id
           AND ri.stay_date >= p_check_in
           AND ri.stay_date < p_check_out
         ORDER BY ri.stay_date ASC;

        SELECT COALESCE(SUM(ri.nightly_price), 0)::NUMERIC(18, 0)
          INTO v_item_room_sum
          FROM room_inventory ri
         WHERE ri.room_type_id = v_item.room_type_id
           AND ri.stay_date >= p_check_in
           AND ri.stay_date < p_check_out;

        FOR v_i IN 1..v_item.quantity LOOP
            v_line_no := v_line_no + 1;
            INSERT INTO booking_items (
                booking_id, line_no, hotel_id, room_type_id, assigned_room_id,
                quantity, nights, unit_price_avg, line_total, stay_period, is_active_stay
            )
            VALUES (
                p_booking_id, v_line_no, p_hotel_id, v_item.room_type_id, NULL,
                1, v_nights, ROUND(v_item_room_sum / v_nights, 0), v_item_room_sum,
                daterange(p_check_in, p_check_out, '[)'), FALSE
            );
        END LOOP;
    END LOOP;
END;
$$;

CREATE OR REPLACE PROCEDURE sp_create_booking_hold(
    IN  p_customer_id  BIGINT,
    IN  p_hotel_id     BIGINT,
    IN  p_room_type_id BIGINT,
    IN  p_check_in     DATE,
    IN  p_check_out    DATE,
    IN  p_qty          INT,
    IN  p_guest_count  SMALLINT,
    IN  p_hold_minutes INT,
    OUT p_booking_id   BIGINT,
    OUT p_booking_code VARCHAR
)
LANGUAGE plpgsql
AS $$
BEGIN
    CALL sp_create_booking_hold(
        p_customer_id,
        p_hotel_id,
        jsonb_build_array(jsonb_build_object('room_type_id', p_room_type_id, 'quantity', p_qty)),
        p_check_in,
        p_check_out,
        p_guest_count,
        p_hold_minutes,
        p_booking_id,
        p_booking_code
    );
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. sp_confirm_booking_payment
-- -----------------------------------------------------------------------------
CREATE OR REPLACE PROCEDURE sp_confirm_booking_payment(
    IN  p_booking_id      BIGINT,
    IN  p_method          VARCHAR,
    IN  p_idempotency_key VARCHAR,
    OUT p_payment_id      BIGINT
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_existing_pay RECORD;
    v_booking      RECORD;
    v_bnr          RECORD;
BEGIN
    IF p_idempotency_key IS NULL OR BTRIM(p_idempotency_key) = '' THEN
        RAISE EXCEPTION 'IDEMPOTENCY_KEY_REQUIRED' USING ERRCODE = 'P0001';
    END IF;

    SELECT id, booking_id, payment_type, status
      INTO v_existing_pay
      FROM payments
     WHERE idempotency_key = p_idempotency_key
     FOR UPDATE;

    IF FOUND THEN
        IF v_existing_pay.booking_id <> p_booking_id OR v_existing_pay.payment_type <> 'CHARGE' THEN
            RAISE EXCEPTION 'IDEMPOTENCY_KEY_CONFLICT' USING ERRCODE = 'P0001';
        END IF;
        IF v_existing_pay.status = 'SUCCESS' THEN
            p_payment_id := v_existing_pay.id;
            RETURN;
        ELSIF v_existing_pay.status = 'FAILED' THEN
            RAISE EXCEPTION 'IDEMPOTENCY_KEY_ALREADY_FAILED' USING ERRCODE = 'P0001';
        END IF;
    END IF;

    SELECT id, customer_id, status, total_amount, hold_expires_at
      INTO v_booking
      FROM bookings
     WHERE id = p_booking_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'BOOKING_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    PERFORM set_config('app.current_actor_id', v_booking.customer_id::TEXT, TRUE);

    IF v_booking.status NOT IN ('HOLD', 'PENDING_PAYMENT') THEN
        RAISE EXCEPTION 'BOOKING_NOT_PAYABLE_IN_CURRENT_STATUS' USING ERRCODE = 'P0001';
    END IF;

    IF v_booking.hold_expires_at IS NOT NULL AND v_booking.hold_expires_at < NOW() THEN
        RAISE EXCEPTION 'BOOKING_HOLD_EXPIRED' USING ERRCODE = 'P0001';
    END IF;

    FOR v_bnr IN
        SELECT bnr.room_type_id, bnr.stay_date, bnr.quantity
          FROM booking_night_rates bnr
         WHERE bnr.booking_id = p_booking_id
         ORDER BY bnr.room_type_id ASC, bnr.stay_date ASC
    LOOP
        PERFORM 1
          FROM room_inventory ri
         WHERE ri.room_type_id = v_bnr.room_type_id
           AND ri.stay_date = v_bnr.stay_date
         FOR UPDATE;

        UPDATE room_inventory
           SET held_count   = held_count - v_bnr.quantity,
               booked_count = booked_count + v_bnr.quantity,
               updated_at   = NOW()
         WHERE room_type_id = v_bnr.room_type_id
           AND stay_date = v_bnr.stay_date;
    END LOOP;

    IF v_existing_pay.id IS NOT NULL AND v_existing_pay.status = 'PENDING' THEN
        UPDATE payments
           SET method  = p_method,
               amount  = v_booking.total_amount,
               status  = 'SUCCESS',
               paid_at = NOW()
         WHERE id = v_existing_pay.id
         RETURNING id INTO p_payment_id;
    ELSE
        INSERT INTO payments (booking_id, payment_type, method, amount, status, idempotency_key, paid_at)
        VALUES (p_booking_id, 'CHARGE', p_method, v_booking.total_amount, 'SUCCESS', p_idempotency_key, NOW())
        RETURNING id INTO p_payment_id;
    END IF;

    UPDATE bookings
       SET status = 'CONFIRMED',
           hold_expires_at = NULL
     WHERE id = p_booking_id;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. sp_cancel_booking: Hủy toàn bộ đơn trước check-in (BR10) & hoàn tiền nếu có
-- -----------------------------------------------------------------------------
CREATE OR REPLACE PROCEDURE sp_cancel_booking(
    IN  p_booking_id      BIGINT,
    IN  p_actor_id        BIGINT,
    IN  p_reason          TEXT,
    IN  p_idempotency_key VARCHAR,
    OUT p_refund_amount   NUMERIC
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_booking    RECORD;
    v_bnr        RECORD;
    v_refund_key VARCHAR(100);
BEGIN
    PERFORM set_config('app.current_actor_id', COALESCE(p_actor_id::TEXT, ''), TRUE);

    SELECT *
      INTO v_booking
      FROM bookings
     WHERE id = p_booking_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'BOOKING_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    IF v_booking.status NOT IN ('HOLD', 'PENDING_PAYMENT', 'CONFIRMED') THEN
        RAISE EXCEPTION 'BOOKING_CANNOT_BE_CANCELLED'
            USING ERRCODE = 'P0001',
                  DETAIL = format('Chỉ hủy được đơn trước check-in (trạng thái hiện tại: %s).', v_booking.status);
    END IF;

    FOR v_bnr IN
        SELECT bnr.room_type_id, bnr.stay_date, bnr.quantity
          FROM booking_night_rates bnr
         WHERE bnr.booking_id = p_booking_id
         ORDER BY bnr.room_type_id ASC, bnr.stay_date ASC
    LOOP
        PERFORM 1
          FROM room_inventory
         WHERE room_type_id = v_bnr.room_type_id
           AND stay_date = v_bnr.stay_date
         FOR UPDATE;

        IF v_booking.status IN ('HOLD', 'PENDING_PAYMENT') THEN
            UPDATE room_inventory
               SET held_count = held_count - v_bnr.quantity,
                   updated_at = NOW()
             WHERE room_type_id = v_bnr.room_type_id AND stay_date = v_bnr.stay_date;
        ELSE
            UPDATE room_inventory
               SET booked_count = booked_count - v_bnr.quantity,
                   updated_at = NOW()
             WHERE room_type_id = v_bnr.room_type_id AND stay_date = v_bnr.stay_date;
        END IF;
    END LOOP;

    UPDATE booking_items
       SET is_active_stay = FALSE
     WHERE booking_id = p_booking_id
       AND is_active_stay = TRUE;

    SELECT COALESCE(r.refundable_amount, 0)
      INTO p_refund_amount
      FROM fn_calculate_refund_amount(p_booking_id, NOW()) AS r;

    IF p_refund_amount > 0 THEN
        v_refund_key := COALESCE(
            NULLIF(BTRIM(p_idempotency_key), ''),
            'refund-' || p_booking_id::TEXT || '-' || REPLACE(clock_timestamp()::TEXT, ' ', 'T')
        );
        INSERT INTO payments (booking_id, payment_type, method, amount, status, idempotency_key, paid_at)
        VALUES (p_booking_id, 'REFUND', 'INTERNAL_ADJUSTMENT', p_refund_amount, 'SUCCESS', v_refund_key, NOW());
    ELSE
        p_refund_amount := 0;
    END IF;

    UPDATE bookings
       SET status        = 'CANCELLED',
           cancelled_at  = NOW(),
           cancel_reason = p_reason
     WHERE id = p_booking_id;
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. sp_release_expired_holds: Giải phóng các đơn HOLD/PENDING_PAYMENT quá hạn
-- -----------------------------------------------------------------------------
CREATE OR REPLACE PROCEDURE sp_release_expired_holds(
    OUT p_released_count INT
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_rec    RECORD;
    v_refund NUMERIC(18, 0);
BEGIN
    p_released_count := 0;
    FOR v_rec IN
        SELECT b.id
          FROM bookings b
         WHERE b.status IN ('HOLD', 'PENDING_PAYMENT')
           AND b.hold_expires_at < NOW()
         ORDER BY b.id ASC
         FOR UPDATE SKIP LOCKED
    LOOP
        CALL sp_cancel_booking(v_rec.id, NULL, 'Hết thời gian giữ chỗ tự động giải phóng', NULL, v_refund);
        p_released_count := p_released_count + 1;
    END LOOP;
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. sp_check_in_booking & sp_check_out_booking (đồng thời toàn đơn BR11-BR12)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE PROCEDURE sp_check_in_booking(
    IN p_booking_id BIGINT,
    IN p_room_ids   BIGINT[],
    IN p_actor_id   BIGINT DEFAULT NULL
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_booking  RECORD;
    v_item_cnt INT;
    v_idx      INT := 0;
    v_item_rec RECORD;
    v_room_id  BIGINT;
BEGIN
    PERFORM set_config('app.current_actor_id', COALESCE(p_actor_id::TEXT, ''), TRUE);

    SELECT id, status INTO v_booking FROM bookings WHERE id = p_booking_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'BOOKING_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_booking.status <> 'CONFIRMED' THEN
        RAISE EXCEPTION 'CHECKIN_REQUIRES_CONFIRMED_STATUS' USING ERRCODE = 'P0001';
    END IF;

    SELECT COUNT(*)::INT INTO v_item_cnt FROM booking_items WHERE booking_id = p_booking_id;
    IF p_room_ids IS NULL
       OR COALESCE(array_ndims(p_room_ids), 0) <> 1
       OR COALESCE(array_length(p_room_ids, 1), 0) <> v_item_cnt
       OR NULL = ANY(p_room_ids)
       OR (SELECT COUNT(DISTINCT x) FROM UNNEST(p_room_ids) AS x) <> v_item_cnt THEN
        RAISE EXCEPTION 'INVALID_OR_DUPLICATE_ROOM_IDS' USING ERRCODE = 'P0001';
    END IF;

    PERFORM 1 FROM rooms WHERE id = ANY(p_room_ids) ORDER BY id ASC FOR UPDATE;

    -- Đối chiếu số lượng phòng truyền vào khớp từng room_type_id trong booking_items
    IF EXISTS (
        WITH req AS (
            SELECT room_type_id, COUNT(*)::INT AS cnt
              FROM booking_items
             WHERE booking_id = p_booking_id
             GROUP BY room_type_id
        ),
        prov AS (
            SELECT r.room_type_id, COUNT(*)::INT AS cnt
              FROM UNNEST(p_room_ids) AS rid
              JOIN rooms r ON r.id = rid
             GROUP BY r.room_type_id
        )
        SELECT 1
          FROM req
          FULL OUTER JOIN prov USING (room_type_id)
         WHERE COALESCE(req.cnt, 0) <> COALESCE(prov.cnt, 0)
    ) THEN
        RAISE EXCEPTION 'ROOM_TYPE_MISMATCH_IN_CHECKIN' USING ERRCODE = 'P0001';
    END IF;

    FOR v_item_rec IN
        SELECT bi.line_no,
               bi.room_type_id,
               bi.quantity,
               r_match.room_id
          FROM (
              SELECT line_no, room_type_id, quantity,
                     ROW_NUMBER() OVER (PARTITION BY room_type_id ORDER BY line_no ASC) AS rn
                FROM booking_items
               WHERE booking_id = p_booking_id
          ) bi
          JOIN (
              SELECT r.id AS room_id, r.room_type_id,
                     ROW_NUMBER() OVER (PARTITION BY r.room_type_id ORDER BY u.ord ASC) AS rn
                FROM UNNEST(p_room_ids) WITH ORDINALITY AS u(rid, ord)
                JOIN rooms r ON r.id = u.rid
          ) r_match
            ON r_match.room_type_id = bi.room_type_id
           AND r_match.rn = bi.rn
         ORDER BY bi.line_no ASC
    LOOP
        IF v_item_rec.quantity <> 1 THEN
            RAISE EXCEPTION 'BULK_ITEM_CANNOT_ASSIGN_SINGLE_ROOM' USING ERRCODE = 'P0001';
        END IF;
        v_room_id := v_item_rec.room_id;

        UPDATE booking_items
           SET assigned_room_id = v_room_id,
               is_active_stay   = TRUE
         WHERE booking_id = p_booking_id
           AND line_no = v_item_rec.line_no;

        UPDATE rooms
           SET status = 'OCCUPIED'
         WHERE id = v_room_id;
    END LOOP;

    UPDATE bookings SET status = 'CHECKED_IN' WHERE id = p_booking_id;
END;
$$;

CREATE OR REPLACE PROCEDURE sp_check_out_booking(
    IN p_booking_id BIGINT,
    IN p_actor_id   BIGINT DEFAULT NULL
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_status VARCHAR(20);
BEGIN
    PERFORM set_config('app.current_actor_id', COALESCE(p_actor_id::TEXT, ''), TRUE);

    SELECT status INTO v_status FROM bookings WHERE id = p_booking_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'BOOKING_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_status <> 'CHECKED_IN' THEN
        RAISE EXCEPTION 'CHECKOUT_REQUIRES_CHECKED_IN_STATUS' USING ERRCODE = 'P0001';
    END IF;

    UPDATE rooms r
       SET status = 'AVAILABLE'
      FROM booking_items bi
     WHERE bi.booking_id = p_booking_id
       AND bi.assigned_room_id = r.id
       AND r.status = 'OCCUPIED';

    UPDATE bookings SET status = 'COMPLETED' WHERE id = p_booking_id;
END;
$$;

-- =============================================================================
-- 05_triggers.sql
-- Triggers nghiệp vụ, kiểm toán, bảo vệ bất biến tài chính & gán phòng
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tự động cập nhật cột updated_at
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_users_updated_at
    BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION fn_touch_updated_at();
CREATE TRIGGER trg_partner_profiles_updated_at
    BEFORE UPDATE ON partner_profiles FOR EACH ROW EXECUTE FUNCTION fn_touch_updated_at();
CREATE TRIGGER trg_hotels_updated_at
    BEFORE UPDATE ON hotels FOR EACH ROW EXECUTE FUNCTION fn_touch_updated_at();
CREATE TRIGGER trg_room_types_updated_at
    BEFORE UPDATE ON room_types FOR EACH ROW EXECUTE FUNCTION fn_touch_updated_at();
CREATE TRIGGER trg_rooms_updated_at
    BEFORE UPDATE ON rooms FOR EACH ROW EXECUTE FUNCTION fn_touch_updated_at();
CREATE TRIGGER trg_room_inventory_updated_at
    BEFORE UPDATE ON room_inventory FOR EACH ROW EXECUTE FUNCTION fn_touch_updated_at();
CREATE TRIGGER trg_bookings_updated_at
    BEFORE UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION fn_touch_updated_at();
CREATE TRIGGER trg_reviews_updated_at
    BEFORE UPDATE ON reviews FOR EACH ROW EXECUTE FUNCTION fn_touch_updated_at();

-- -----------------------------------------------------------------------------
-- 2. trg_validate_review_before (BR12): Chỉ đánh giá đơn COMPLETED của đúng khách & khách sạn
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_validate_review_before()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_booking RECORD;
BEGIN
    SELECT id, customer_id, hotel_id, status
      INTO v_booking
      FROM bookings
     WHERE id = NEW.booking_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'REVIEW_BOOKING_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    IF v_booking.status <> 'COMPLETED' THEN
        RAISE EXCEPTION 'REVIEW_REQUIRES_COMPLETED_BOOKING'
            USING ERRCODE = 'P0001',
                  DETAIL = format('Chỉ được đánh giá đơn đã COMPLETED (hiện tại: %s).', v_booking.status);
    END IF;

    IF NEW.customer_id <> v_booking.customer_id THEN
        RAISE EXCEPTION 'REVIEW_CUSTOMER_MISMATCH' USING ERRCODE = 'P0001';
    END IF;

    IF NEW.hotel_id <> v_booking.hotel_id THEN
        RAISE EXCEPTION 'REVIEW_HOTEL_MISMATCH' USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_validate_review_before
    BEFORE INSERT OR UPDATE ON reviews
    FOR EACH ROW EXECUTE FUNCTION fn_validate_review_before();

-- -----------------------------------------------------------------------------
-- 3. trg_audit_log_changes (BR13): Ghi JSONB old_data / new_data vào audit_logs
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_audit_log_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_actor_id  BIGINT;
    v_entity_id VARCHAR(64);
    v_old_json  JSONB;
    v_new_json  JSONB;
    v_action    VARCHAR(50);
BEGIN
    v_actor_id := NULLIF(current_setting('app.current_actor_id', TRUE), '')::BIGINT;

    IF TG_OP = 'INSERT' THEN
        v_entity_id := NEW.id::TEXT;
        v_old_json  := NULL;
        v_new_json  := to_jsonb(NEW);
        v_action    := 'INSERT';
    ELSIF TG_OP = 'UPDATE' THEN
        v_entity_id := NEW.id::TEXT;
        v_old_json  := to_jsonb(OLD);
        v_new_json  := to_jsonb(NEW);
        IF (v_new_json - 'updated_at') = (v_old_json - 'updated_at') THEN
            RETURN NEW;
        END IF;
        v_action := 'UPDATE';
    ELSE
        v_entity_id := OLD.id::TEXT;
        v_old_json  := to_jsonb(OLD);
        v_new_json  := NULL;
        v_action    := 'DELETE';
    END IF;

    INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, old_data, new_data)
    VALUES (v_actor_id, v_action, TG_TABLE_NAME, v_entity_id, v_old_json, v_new_json);

    RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER trg_audit_log_bookings
    AFTER INSERT OR UPDATE OR DELETE ON bookings
    FOR EACH ROW EXECUTE FUNCTION fn_audit_log_changes();

CREATE TRIGGER trg_audit_log_hotels
    AFTER INSERT OR UPDATE OR DELETE ON hotels
    FOR EACH ROW EXECUTE FUNCTION fn_audit_log_changes();

-- -----------------------------------------------------------------------------
-- 4. trg_enforce_financial_immutability (BR13): Chống xóa & sửa chứng từ payments/audit_logs
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_enforce_financial_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'IMMUTABLE_RECORD_DELETE_FORBIDDEN'
            USING ERRCODE = 'P0003',
                  DETAIL = format('Không được phép xóa vật lý bản ghi trên bảng %s.', TG_TABLE_NAME);
    END IF;

    IF TG_TABLE_NAME = 'audit_logs' THEN
        RAISE EXCEPTION 'IMMUTABLE_RECORD_UPDATE_FORBIDDEN'
            USING ERRCODE = 'P0003',
                  DETAIL = 'Không được phép sửa trực tiếp bản ghi trên audit_logs.';
    ELSIF TG_TABLE_NAME = 'payments' THEN
        IF OLD.status IN ('SUCCESS', 'FAILED') THEN
            RAISE EXCEPTION 'IMMUTABLE_FINALIZED_PAYMENT'
                USING ERRCODE = 'P0003',
                      DETAIL = format('Chứng từ thanh toán ở trạng thái %s không được phép chỉnh sửa.', OLD.status);
        END IF;
        IF NEW.booking_id IS DISTINCT FROM OLD.booking_id
           OR NEW.payment_type IS DISTINCT FROM OLD.payment_type
           OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
           OR NEW.amount IS DISTINCT FROM OLD.amount THEN
            RAISE EXCEPTION 'IMMUTABLE_PENDING_PAYMENT_CORE_FIELDS'
                USING ERRCODE = 'P0003',
                      DETAIL = 'Không được sửa booking_id, payment_type, idempotency_key hoặc amount trên thanh toán PENDING.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_immutable_payments
    BEFORE UPDATE OR DELETE ON payments
    FOR EACH ROW EXECUTE FUNCTION fn_enforce_financial_immutability();

CREATE TRIGGER trg_immutable_audit_logs
    BEFORE UPDATE OR DELETE ON audit_logs
    FOR EACH ROW EXECUTE FUNCTION fn_enforce_financial_immutability();

-- -----------------------------------------------------------------------------
-- 5. trg_validate_room_assignment (BR11): Phòng gán không bảo trì/ngừng hoạt động
--    (Kiểm tra chồng ngày ủy thác cho EXCLUDE USING GiST trên booking_items)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_validate_room_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_room_status    VARCHAR(20);
    v_booking_status VARCHAR(20);
BEGIN
    IF NEW.assigned_room_id IS NOT NULL
       AND (TG_OP = 'INSERT' OR OLD.assigned_room_id IS DISTINCT FROM NEW.assigned_room_id) THEN
        SELECT r.status
          INTO v_room_status
          FROM rooms r
         WHERE r.id = NEW.assigned_room_id
         FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'ASSIGNED_ROOM_NOT_FOUND' USING ERRCODE = 'P0001';
        END IF;

        IF v_room_status IN ('MAINTENANCE', 'OUT_OF_SERVICE') THEN
            RAISE EXCEPTION 'ASSIGNED_ROOM_OUT_OF_SERVICE'
                USING ERRCODE = 'P0002',
                      DETAIL = format('Phòng vật lý id=%s đang ở trạng thái %s.', NEW.assigned_room_id, v_room_status);
        END IF;

        SELECT b.status
          INTO v_booking_status
          FROM bookings b
         WHERE b.id = NEW.booking_id;

        IF v_booking_status IN ('CONFIRMED', 'CHECKED_IN') AND v_room_status <> 'AVAILABLE' THEN
            RAISE EXCEPTION 'ASSIGNED_ROOM_NOT_AVAILABLE'
                USING ERRCODE = 'P0002',
                      DETAIL = format('Phòng vật lý id=%s đang ở trạng thái %s, không thể nhận khách.', NEW.assigned_room_id, v_room_status);
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_validate_room_assignment
    BEFORE INSERT OR UPDATE ON booking_items
    FOR EACH ROW EXECUTE FUNCTION fn_validate_room_assignment();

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

-- =============================================================================
-- 07_roles.sql
-- Phân quyền 03 vai trò PostgreSQL: db_migrator, app_rw, reporting_ro
-- =============================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'db_migrator') THEN
        CREATE ROLE db_migrator NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rw') THEN
        CREATE ROLE app_rw NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'reporting_ro') THEN
        CREATE ROLE reporting_ro NOLOGIN;
    END IF;
END;
$$;

-- Thu hồi quyền mặc định của PUBLIC
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL PROCEDURES IN SCHEMA public FROM PUBLIC;

GRANT ALL ON SCHEMA public TO db_migrator;
GRANT USAGE ON SCHEMA public TO app_rw, reporting_ro;

-- 1. app_rw: Tài khoản kết nối Express/Prisma
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO app_rw;
GRANT DELETE ON
    hotel_amenities,
    booking_items,
    cancellation_policies,
    rooms
    TO app_rw;

REVOKE DELETE ON
    users,
    partner_profiles,
    hotels,
    room_types,
    bookings,
    booking_night_rates,
    payments,
    reviews,
    audit_logs
    FROM app_rw;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_rw;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO app_rw;
GRANT EXECUTE ON ALL PROCEDURES IN SCHEMA public TO app_rw;

-- 2. reporting_ro: Chỉ được SELECT trên 03 view được cấp
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM reporting_ro;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM reporting_ro;
REVOKE ALL ON ALL PROCEDURES IN SCHEMA public FROM reporting_ro;

GRANT SELECT ON
    v_public_hotel_listings,
    v_hotel_daily_occupancy,
    v_hotel_payment_summary
    TO reporting_ro;

COMMIT;
