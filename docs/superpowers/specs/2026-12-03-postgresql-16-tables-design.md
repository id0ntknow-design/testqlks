# Thiết kế Cơ sở dữ liệu PostgreSQL — Hệ thống Đặt phòng Khách sạn (3 Tác nhân · 16 Bảng)

- **Ngày thiết kế:** 2026-12-03
- **Đề cương đối chiếu:** [Đề cương 3 tác nhân](../../../De_cuong_do_an_CSDL_Dat_phong_khach_san_3_tac_nhan.md)
- **Phạm vi:** 3 tác nhân (`ADMIN`, `PARTNER`, `CUSTOMER`), **16 bảng vật lý**, hỗ trợ đặt nhiều phòng & nhiều loại phòng cùng khách sạn theo 03 quy tắc khóa (All-or-nothing, Check-in/Check-out đồng thời, Hủy toàn bộ đơn), chống đặt trùng 2 lớp (`FOR UPDATE` trên `room_inventory` + `EXCLUDE USING GiST` với `btree_gist` trên `booking_items`).

---

## 1. Sơ đồ Thực thể – Liên kết (ERD — 16 Thực thể)

```mermaid
erDiagram
    users ||--o| partner_profiles : "1-1 hồ sơ đối tác"
    users ||--o{ partner_profiles : "duyệt (verified_by)"
    users ||--o{ bookings : "đặt phòng (customer_id)"
    users ||--o{ reviews : "viết đánh giá"
    users ||--o{ audit_logs : "thực hiện"

    locations ||--o{ locations : "phân cấp (parent_id)"
    locations ||--o{ hotels : "nằm tại"

    partner_profiles ||--o{ hotels : "sở hữu"

    hotels ||--o{ hotel_amenities : "có"
    amenities ||--o{ hotel_amenities : "gắn cho"
    hotels ||--o{ cancellation_policies : "chính sách hủy"
    hotels ||--o{ room_types : "có hạng phòng"
    hotels ||--o{ bookings : "nhận đơn"
    hotels ||--o{ reviews : "được đánh giá"

    room_types ||--o{ rooms : "gồm phòng vật lý"
    room_types ||--o{ room_inventory : "quỹ & giá theo đêm"
    room_types ||--o{ booking_items : "được đặt"
    room_types ||--o{ booking_night_rates : "chốt giá đêm"

    rooms ||--o{ booking_items : "gán check-in (EXCLUDE GiST)"
    cancellation_policies ||--o{ bookings : "áp dụng"

    bookings ||--|{ booking_items : "thực thể yếu (line_no)"
    bookings ||--|{ booking_night_rates : "thực thể yếu (stay_date)"
    bookings ||--o{ payments : "thu / hoàn tiền"
    bookings ||--o| reviews : "1-1 đánh giá"
```

---

## 2. Chứng minh Chuẩn hóa 3NF (03 Bảng tiêu biểu) & Phi chuẩn hóa có kiểm soát

### 2.1 Chuẩn hóa 3NF / BCNF
1. **`room_inventory(room_type_id, stay_date, total_allotment, booked_count, held_count, nightly_price, is_closed, updated_at)`**
   - Khóa ứng viên duy nhất: `(room_type_id, stay_date)`.
   - Mọi thuộc tính không khóa đều phụ thuộc đầy đủ vào toàn bộ khóa ghép (1NF/2NF) và độc lập lẫn nhau (3NF/BCNF). Thuộc tính tĩnh của loại phòng nằm riêng ở `room_types`.
2. **`amenities(id, code, name, category, created_at)`**
   - Khóa ứng viên gồm `id` và `code`. Từng khóa xác định toàn bộ thuộc tính còn lại.
   - Nhiều tiện nghi có thể cùng tên hoặc cùng nhóm. Các thuộc tính này không xác định lẫn nhau theo quy tắc nghiệp vụ. Các phụ thuộc hàm không tầm thường có vế trái là siêu khóa, nên bảng đạt BCNF.
3. **`hotel_amenities(hotel_id, amenity_id)`**
   - Hai cột tạo thành khóa ứng viên duy nhất. Một khách sạn có nhiều tiện nghi và mỗi tiện nghi có thể thuộc nhiều khách sạn.
   - Bảng chỉ gồm các thuộc tính khóa và đạt BCNF.

### 2.2 Snapshot & cột đồng bộ có kiểm soát
- `bookings.policy_id → hotel_id` vì mỗi chính sách thuộc một khách sạn. Việc lưu `hotel_id` trên đơn hỗ trợ khóa ngoại ghép bảo đảm chính sách đúng khách sạn.
- `booking_night_rates.(booking_id, room_type_id) → quantity` vì số phòng theo hạng cố định trong cả kỳ lưu trú. Việc lặp số lượng theo đêm giúp thủ tục cập nhật quỹ theo đúng khóa `(room_type_id, stay_date)` và đối chiếu tổng tiền từ dữ liệu đã chốt.
- `bookings.free_cancel_hours_snapshot`, `bookings.penalty_percent_snapshot`, `bookings.total_amount`, `booking_night_rates.nightly_price_snapshot`: bất biến tại thời điểm giữ chỗ theo **BR07**, tránh bị ảnh hưởng khi đối tác sửa giá hoặc sửa chính sách hủy về sau.
- `booking_items.hotel_id`: lặp có chủ đích để ép composite FK `(booking_id, hotel_id)` & `(room_type_id, hotel_id)` (BR05).
- `booking_items.stay_period` & `booking_items.is_active_stay`: cần thiết để PostgreSQL thực thi `EXCLUDE USING GiST (assigned_room_id WITH =, stay_period WITH &&) WHERE (assigned_room_id IS NOT NULL AND is_active_stay = TRUE)` ngay trên một bảng.

---

## 3. Từ điển Dữ liệu (100% Cột — 16 Bảng)

1. **`users`**: `id` (`BIGINT IDENTITY PK`), `email` (`VARCHAR(255) UNIQUE NOT NULL`), `password_hash` (`VARCHAR(255) NOT NULL`), `full_name` (`VARCHAR(150) NOT NULL`), `phone` (`VARCHAR(20)`), `role` (`VARCHAR(20) CHECK IN ('ADMIN','PARTNER','CUSTOMER')`), `is_active` (`BOOLEAN DEFAULT TRUE`), `created_at`, `updated_at` (`TIMESTAMPTZ DEFAULT NOW()`).
2. **`partner_profiles`**: `user_id` (`BIGINT PK/FK -> users ON DELETE RESTRICT ON UPDATE CASCADE`), `business_name` (`VARCHAR(200) NOT NULL`), `tax_code` (`VARCHAR(50) UNIQUE NOT NULL`), `contact_phone` (`VARCHAR(20) NOT NULL`), `kyc_status` (`VARCHAR(20) DEFAULT 'PENDING' CHECK IN ('PENDING','APPROVED','REJECTED','SUSPENDED')`), `rejection_reason` (`TEXT`), `verified_by` (`BIGINT FK -> users ON DELETE SET NULL`), `verified_at` (`TIMESTAMPTZ`), `created_at`, `updated_at`.
3. **`locations`**: `id` (`BIGINT IDENTITY PK`), `parent_id` (`BIGINT FK -> locations ON DELETE RESTRICT`), `code` (`VARCHAR(50) UNIQUE NOT NULL`), `name` (`VARCHAR(150) NOT NULL`), `level` (`VARCHAR(20) CHECK IN ('COUNTRY','PROVINCE','DISTRICT','AREA')`), `created_at`, `CHECK (parent_id IS DISTINCT FROM id)`.
4. **`amenities`**: `id` (`BIGINT IDENTITY PK`), `code` (`VARCHAR(50) UNIQUE NOT NULL`), `name` (`VARCHAR(120) NOT NULL`), `category` (`VARCHAR(50) CHECK IN ('GENERAL','ROOM','DINING','WELLNESS','BUSINESS','ACCESSIBILITY')`), `created_at`.
5. **`hotels`**: `id` (`BIGINT IDENTITY PK`), `partner_id` (`BIGINT FK -> partner_profiles ON DELETE RESTRICT`), `location_id` (`BIGINT FK -> locations ON DELETE RESTRICT`), `code` (`VARCHAR(50) UNIQUE NOT NULL`), `name` (`VARCHAR(200) NOT NULL`), `address` (`VARCHAR(300) NOT NULL`), `description` (`TEXT`), `star_rating` (`SMALLINT CHECK 1..5`), `approval_status` (`VARCHAR(20) DEFAULT 'PENDING' CHECK IN ('PENDING','APPROVED','REJECTED','SUSPENDED')`), `is_active` (`BOOLEAN DEFAULT TRUE`), `created_at`, `updated_at`.
6. **`hotel_amenities`**: `hotel_id` (`FK -> hotels ON DELETE CASCADE`), `amenity_id` (`FK -> amenities ON DELETE RESTRICT`), `PK(hotel_id, amenity_id)`.
7. **`cancellation_policies`**: `id` (`BIGINT IDENTITY PK`), `hotel_id` (`FK -> hotels ON DELETE RESTRICT`), `name` (`VARCHAR(150) NOT NULL`), `free_cancel_hours` (`INT CHECK >= 0`), `penalty_percent` (`NUMERIC(5,2) CHECK 0..100`), `is_default` (`BOOLEAN DEFAULT FALSE`), `created_at`, `UNIQUE(id, hotel_id)`, partial `UNIQUE(hotel_id) WHERE is_default = TRUE`.
8. **`room_types`**: `id` (`BIGINT IDENTITY PK`), `hotel_id` (`FK -> hotels ON DELETE RESTRICT`), `code` (`VARCHAR(50) NOT NULL`), `name` (`VARCHAR(150) NOT NULL`), `description` (`TEXT`), `max_adults` (`SMALLINT CHECK > 0`), `max_children` (`SMALLINT DEFAULT 0 CHECK >= 0`), `base_price` (`NUMERIC(18,0) CHECK >= 0`), `total_rooms` (`INT CHECK > 0`), `is_active` (`BOOLEAN DEFAULT TRUE`), `created_at`, `updated_at`, `UNIQUE(hotel_id, code)`, `UNIQUE(id, hotel_id)`.
9. **`rooms`**: `id` (`BIGINT IDENTITY PK`), `room_type_id` (`FK -> room_types ON DELETE RESTRICT`), `room_number` (`VARCHAR(30) NOT NULL`), `floor` (`SMALLINT`), `status` (`VARCHAR(20) DEFAULT 'AVAILABLE' CHECK IN ('AVAILABLE','OCCUPIED','MAINTENANCE','OUT_OF_SERVICE')`), `created_at`, `updated_at`, `UNIQUE(room_type_id, room_number)`, `UNIQUE(id, room_type_id)`.
10. **`room_inventory`**: `room_type_id` (`FK -> room_types ON DELETE RESTRICT`), `stay_date` (`DATE`), `PK(room_type_id, stay_date)`, `total_allotment` (`INT CHECK >= 0`), `booked_count` (`INT DEFAULT 0 CHECK >= 0`), `held_count` (`INT DEFAULT 0 CHECK >= 0`), `nightly_price` (`NUMERIC(18,0) CHECK >= 0`), `is_closed` (`BOOLEAN DEFAULT FALSE`), `updated_at`, `CHECK (booked_count + held_count <= total_allotment)`.
11. **`bookings`**: `id` (`BIGINT IDENTITY PK`), `booking_code` (`VARCHAR(32) UNIQUE NOT NULL`), `customer_id` (`FK -> users ON DELETE RESTRICT`), `hotel_id` (`FK -> hotels ON DELETE RESTRICT`), `policy_id` (`FK (policy_id, hotel_id) -> cancellation_policies(id, hotel_id)`), `check_in_date` (`DATE`), `check_out_date` (`DATE CHECK > check_in_date`), `guest_count` (`SMALLINT CHECK > 0`), `status` (`VARCHAR(20) DEFAULT 'HOLD' CHECK IN ('HOLD','PENDING_PAYMENT','CONFIRMED','CHECKED_IN','COMPLETED','CANCELLED')`), `free_cancel_hours_snapshot` (`INT CHECK >= 0`), `penalty_percent_snapshot` (`NUMERIC(5,2) CHECK 0..100`), `total_amount` (`NUMERIC(18,0) CHECK >= 0`), `hold_expires_at` (`TIMESTAMPTZ`), `cancelled_at` (`TIMESTAMPTZ`), `cancel_reason` (`TEXT`), `created_at`, `updated_at`, `UNIQUE(id, hotel_id)`.
12. **`booking_items`**: `booking_id` (`FK -> bookings ON DELETE CASCADE`), `line_no` (`INT CHECK > 0`), `PK(booking_id, line_no)`, `hotel_id` (`FK (booking_id, hotel_id)`), `room_type_id` (`FK (room_type_id, hotel_id)`), `assigned_room_id` (`FK (assigned_room_id, room_type_id)`), `quantity` (`INT CHECK > 0`), `nights` (`INT CHECK > 0`), `unit_price_avg` (`NUMERIC(18,0) CHECK >= 0`), `line_total` (`NUMERIC(18,0) CHECK >= 0`), `stay_period` (`DATERANGE NOT NULL CHECK NOT isempty`), `is_active_stay` (`BOOLEAN DEFAULT FALSE`), `EXCLUDE USING GIST (assigned_room_id WITH =, stay_period WITH &&) WHERE (assigned_room_id IS NOT NULL AND is_active_stay = TRUE)`.
13. **`booking_night_rates`**: `booking_id` (`FK -> bookings ON DELETE CASCADE`), `room_type_id` (`FK -> room_types ON DELETE RESTRICT`), `stay_date` (`DATE`), `PK(booking_id, room_type_id, stay_date)`, `quantity` (`INT CHECK > 0`), `nightly_price_snapshot` (`NUMERIC(18,0) CHECK >= 0`).
14. **`payments`**: `id` (`BIGINT IDENTITY PK`), `booking_id` (`FK -> bookings ON DELETE RESTRICT`), `payment_type` (`VARCHAR(20) CHECK IN ('CHARGE','REFUND')`), `method` (`VARCHAR(30) CHECK IN ('MOCK_CARD','MOCK_BANK_TRANSFER','MOCK_WALLET','INTERNAL_ADJUSTMENT')`), `amount` (`NUMERIC(18,0) CHECK > 0`), `status` (`VARCHAR(20) DEFAULT 'PENDING' CHECK IN ('PENDING','SUCCESS','FAILED')`), `idempotency_key` (`VARCHAR(100) UNIQUE NOT NULL`), `paid_at` (`TIMESTAMPTZ`), `created_at`.
15. **`reviews`**: `id` (`BIGINT IDENTITY PK`), `booking_id` (`BIGINT UNIQUE FK -> bookings ON DELETE RESTRICT`), `customer_id` (`FK -> users ON DELETE RESTRICT`), `hotel_id` (`FK -> hotels ON DELETE RESTRICT`), `rating` (`SMALLINT CHECK 1..5`), `comment` (`TEXT`), `created_at`, `updated_at`.
16. **`audit_logs`**: `id` (`BIGINT IDENTITY PK`), `actor_id` (`BIGINT FK -> users ON DELETE SET NULL`), `action` (`VARCHAR(50) NOT NULL`), `entity_type` (`VARCHAR(50) NOT NULL`), `entity_id` (`VARCHAR(64) NOT NULL`), `old_data` (`JSONB`), `new_data` (`JSONB`), `created_at`.
