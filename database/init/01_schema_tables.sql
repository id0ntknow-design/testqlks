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
