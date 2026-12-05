# Đặc tả Thiết kế Backend REST API — Hệ thống Đặt phòng Khách sạn (3 Tác nhân · 16 Bảng)

- **Ngày thiết kế:** 2026-12-05
- **Đề cương đối chiếu:** [De_cuong_do_an_CSDL_Dat_phong_khach_san_3_tac_nhan_16_bang.md](../../../De_cuong_do_an_CSDL_Dat_phong_khach_san_3_tac_nhan_16_bang.md)
- **Thiết kế CSDL đối chiếu:** [2026-12-03-postgresql-16-tables-design.md](./2026-12-03-postgresql-16-tables-design.md)
- **Nguồn SQL thật:** [01_schema_tables.sql](../../../database/init/01_schema_tables.sql) – [08_seed_demo.sql](../../../database/init/08_seed_demo.sql), [q01_to_q20.sql](../../../database/queries/q01_to_q20.sql)

---

## 1. Kiến trúc & Ranh giới Truy cập Dữ liệu

### 1.1 Kiến trúc tổng thể

```text
React (Vite + TS, 3 cổng A01/A02/A03)
   │  HTTPS / JSON + JWT Bearer + Idempotency-Key
   ▼
Express REST API (/api/v1 + OpenAPI/Swagger tại /api-docs)
   ├─ Middlewares: RequestId → CORS/Helmet → Zod Validation → JWT Auth → RBAC & BR01 Ownership → Error Mapper
   ├─ Services: Cache-aside & Invalidation (node-redis) + Bounded Retry (40P01/40001)
   └─ Data Access Layer (PostgreSQL role: app_rw)
         ├─ Prisma Client (prisma db pull từ PostgreSQL 18 — ≥ 06 nghiệp vụ ORM)
         └─ Raw Parameterized SQL ($queryRaw / $executeRaw cho 5 SP, 2 Function, 3 View, Q01–Q20)
   │
   ├──► Redis 7 (cache danh mục & tìm kiếm ngắn hạn; REDIS_ENABLED toggle cho đo DT07)
   └──► PostgreSQL 18 (chân lý ACID, FOR UPDATE, EXCLUDE USING GiST, Triggers)
```

### 1.2 Quy ước đồng bộ Prisma & Tuần tự dữ liệu
- **Đồng bộ schema bằng `prisma db pull`:** Tuyệt đối **không** chạy `prisma migrate` đè lên các đối tượng SQL thuần (`btree_gist`, `EXCLUDE USING GiST`, partial/covering indexes, functions, procedures, triggers, views, roles). Mọi thay đổi DDL bắt nguồn từ `database/init/*.sql` (hoặc migration SQL được kiểm soát), sau đó chạy `npx prisma db pull && npx prisma generate`.
- **Cột `booking_items.stay_period`:** Prisma introspect kiểu `DATERANGE` thành `Unsupported("daterange")`. Các thao tác ghi `booking_items` đi qua `sp_create_booking_hold` / `sp_check_in_booking` / `sp_cancel_booking`; các truy vấn đọc `booking_items` bằng Prisma ORM dùng `select` loại trừ `stay_period` (hoặc dùng `check_in_date` / `check_out_date` trên `bookings`).
- **Chuẩn tuần tự kiểu dữ liệu JSON:**
  - Khóa `BIGINT` (`id`, `hotelId`, `roomTypeId`, `bookingId`, ...) serialize thành **`string`** ở JSON response và validate đầu vào bằng `z.coerce.bigint().positive()`.
  - Tiền tệ VND `NUMERIC(18,0)` serialize thành **`number`** (số nguyên VND, an toàn tới `9e15`, vượt xa giao dịch VND thực tế).
  - Ngày lưu trú (`DATE`) dùng chuẩn `YYYY-MM-DD`; dấu thời gian (`TIMESTAMPTZ`) dùng ISO-8601 UTC (`...Z`).

### 1.3 Ma trận phân chia lớp truy cập dữ liệu (Prisma ORM vs Stored Procedure vs View/SQL)

| Nhóm nghiệp vụ | Tầng truy cập CSDL | Lý do kỹ thuật & đối tượng sử dụng |
| :--- | :--- | :--- |
| **Auth & Hồ sơ đối tác** (`users`, `partner_profiles`) | **Prisma ORM** | CRUD chuẩn trên bảng đơn / 1–1; băm mật khẩu `bcryptjs`/`argon2` ở tầng service. |
| **Danh mục** (`locations`, `amenities`) | **Prisma ORM** + Raw CTE cho cây | CRUD bảng danh mục + `WITH RECURSIVE` lấy cây/nhánh con (`Q04`). |
| **Khách sạn & Duyệt** (`hotels`, `hotel_amenities`) | **Prisma ORM** trong `withAuditActor` | Đáp ứng nghiệp vụ ORM; bọc transaction `SET LOCAL app.current_actor_id` để `trg_audit_log_hotels` ghi đúng `actor_id`. |
| **Chính sách hủy, Loại phòng, Phòng vật lý, Quỹ phòng** (`cancellation_policies`, `room_types`, `rooms`, `room_inventory`) | **Prisma ORM** (+ SQL `Q19` lọc phòng trống) | CRUD + upsert hàng loạt `room_inventory` kiểm tra `total_allotment >= booked_count + held_count` (BR06). |
| **Tìm phòng trống** (`GET /hotels/search`) | **Raw SQL (`Q01` + `Q04` + `Q11`)** + **Redis** | Cần `NOT EXISTS` mọi đêm, CTE đệ quy địa điểm, phép chia tiện ích và kiểm chứng trực tiếp `room_inventory` trên PostgreSQL (BR14). |
| **Báo giá đặt phòng** (`POST /bookings/quote`) | **Function `fn_calculate_booking_quote`** | Dùng chung logic tính giá đa loại phòng từ `room_inventory` (`$queryRaw`). |
| **5 luồng giao dịch đặt & lưu trú** (`hold`, `pay`, `cancel`, `check-in`, `check-out`) + tác vụ hết hạn | **5 Stored Procedures** (`04_procedures.sql`) | Khóa dòng `FOR UPDATE` theo `(room_type_id ASC, stay_date ASC)`, chốt snapshot, chống lặp `idempotency_key`, kích hoạt `EXCLUDE USING GiST`. |
| **Xem chi tiết đơn & Lịch sử** (`GET /bookings/me`, `GET /bookings/:id`) | **Prisma ORM** (`select` bỏ `stay_period`) / `Q03` | Đọc trạng thái, chi tiết phòng, snapshot giá đêm và `payments`. |
| **Đánh giá sau lưu trú** (`reviews`) | **Prisma ORM** | Chèn/đọc `reviews`; trigger `trg_validate_review_before` bảo đảm đơn `COMPLETED` & đúng chủ (BR12). |
| **Báo cáo đối tác & Thống kê** | **Views (`06_views.sql`)** + **`Q08`/`Q10`/`Q13`/`Q14`/`Q16`/`Q17`** | Đọc `v_hotel_daily_occupancy`, `v_hotel_payment_summary` qua `$queryRaw` lọc theo `partner_id` (BR01). |
| **Nhật ký kiểm toán** (`audit_logs`) | **Prisma ORM** / **`Q20`** | Đọc phân trang + lọc `JSONB` cho `ADMIN`. |

---

## 2. Danh sách RESTful Endpoints (`/api/v1`)

### Quy ước chung
- **Base URL:** `/api/v1` (Swagger UI tại `/api-docs`, OpenAPI JSON tại `/api-docs.json`).
- **Xác thực:** Header `Authorization: Bearer <jwt>` chứa payload `{ sub: string, role: "ADMIN" | "PARTNER" | "CUSTOMER", email: string }`.
- **Kiểm soát sở hữu (`BR01`):**
  - `PARTNER`: chỉ được đọc/sửa khách sạn có `hotels.partner_id === req.user.id`, và các `room_types`/`rooms`/`room_inventory`/`cancellation_policies`/`bookings` thuộc khách sạn đó.
  - `CUSTOMER`: chỉ được xem/thanh toán/hủy/đánh giá đơn có `bookings.customer_id === req.user.id`.

### 2.1 Nhóm Auth (`/api/v1/auth`)

| Method | URL | Role | BR01 | Lớp DB | Mô tả |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/register` | `PUBLIC` | — | Prisma (`users`) | Đăng ký tài khoản `CUSTOMER` hoặc `PARTNER` (không cho phép tự đăng ký `ADMIN` — BR02). |
| `POST` | `/api/v1/auth/login` | `PUBLIC` | — | Prisma (`users`) | Đăng nhập email/mật khẩu, kiểm tra `is_active = TRUE`, trả JWT + user profile. |
| `GET` | `/api/v1/auth/me` | `ANY_AUTH` | Tự thân | Prisma (`users`, `partner_profiles`) | Lấy thông tin người dùng hiện tại và trạng thái KYC nếu là `PARTNER`. |

- **Request `POST /api/v1/auth/register`:**
  ```json
  {
    "email": "khach.moi@example.vn",
    "password": "Password@123",
    "fullName": "Nguyễn Minh Khôi",
    "phone": "0912345678",
    "role": "CUSTOMER"
  }
  ```
- **Response `201 Created`:**
  ```json
  {
    "user": { "id": "10", "email": "khach.moi@example.vn", "fullName": "Nguyễn Minh Khôi", "role": "CUSTOMER" },
    "accessToken": "eyJhbGciOiJIUzI1NiIs..."
  }
  ```

### 2.2 Nhóm Catalog (`/api/v1/locations`, `/api/v1/amenities`)

| Method | URL | Role | BR01 | Lớp DB | Mô tả |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/locations/tree` | `PUBLIC` | — | Prisma + Redis | Trả cây địa điểm phân cấp 4 tầng (`COUNTRY → PROVINCE → DISTRICT → AREA`). |
| `POST` | `/api/v1/admin/locations` | `ADMIN` | — | Prisma (`locations`) | Tạo địa điểm mới, kiểm tra `parentId` hợp lệ, xóa cache địa điểm. |
| `PATCH` | `/api/v1/admin/locations/:id` | `ADMIN` | — | Prisma (`locations`) | Sửa tên/cấp địa điểm (`parentId !== id`), xóa cache địa điểm. |
| `GET` | `/api/v1/amenities` | `PUBLIC` | — | Prisma + Redis | Lấy danh sách tiện ích dùng chung. |
| `POST` | `/api/v1/admin/amenities` | `ADMIN` | — | Prisma (`amenities`) | Thêm tiện ích mới, xóa cache tiện ích. |
| `PATCH` | `/api/v1/admin/amenities/:id` | `ADMIN` | — | Prisma (`amenities`) | Cập nhật tiện ích, xóa cache tiện ích. |

### 2.3 Nhóm Public Search, Hotels & Approval (`/api/v1/hotels`, `/api/v1/partner/hotels`, `/api/v1/admin/hotels`)

| Method | URL | Role | BR01 | Lớp DB | Mô tả |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/hotels/search` | `PUBLIC` | — | Raw (`Q01`+`Q04`+`Q11`) + Redis | Tìm khách sạn `APPROVED` còn đủ loại phòng & sức chứa mọi đêm `[checkIn, checkOut)`. Hỗ trợ `?bypassCache=true`. |
| `GET` | `/api/v1/hotels/:id` | `PUBLIC` | — | Raw (`v_public_hotel_listings`) + Prisma | Chi tiết công khai khách sạn (ẩn thông tin đối tác), hạng phòng, chính sách hủy mặc định và đánh giá (`Q02`). |
| `POST` | `/api/v1/partner/profile` | `PARTNER` | Tự thân | Prisma (`partner_profiles`) | Khai báo/cập nhật hồ sơ kinh doanh (`businessName`, `taxCode`, `contactPhone`). |
| `GET` | `/api/v1/partner/hotels` | `PARTNER` | `partner_id = me` | Prisma (`hotels`) | Danh sách khách sạn thuộc đối tác hiện tại. |
| `POST` | `/api/v1/partner/hotels` | `PARTNER` | `partner_id = me` | Prisma + `withAuditActor` | Tạo khách sạn mới (mặc định `approval_status = 'PENDING'`), gắn `hotel_amenities`. |
| `PATCH` | `/api/v1/partner/hotels/:id` | `PARTNER` | `partner_id = me` | Prisma + `withAuditActor` | Cập nhật thông tin/tiện ích khách sạn của mình, xóa cache public & search. |
| `GET` | `/api/v1/admin/hotels` | `ADMIN` | — | Prisma (`hotels`) | Liệt kê tất cả khách sạn lọc theo `approvalStatus` (`PENDING`, `APPROVED`, ...). |
| `PATCH` | `/api/v1/admin/hotels/:id/approval` | `ADMIN` | — | Prisma + `withAuditActor` | Duyệt / từ chối / tạm ngừng khách sạn (`approvalStatus`, `isActive`), ghi `audit_logs` & xóa cache. |

- **Query `GET /api/v1/hotels/search`:**
  `?locationCode=VN-HN&checkIn=2026-12-20&checkOut=2026-12-22&guests=2&roomsNeeded=1&amenityCodes=FREE_WIFI,POOL&starRating=4&bypassCache=false`
- **Response `200 OK`:**
  ```json
  {
    "cache": { "hit": false, "redisEnabled": true },
    "items": [
      {
        "hotelId": "2",
        "hotelCode": "HTL-HN-02",
        "hotelName": "Khách sạn Hồ Tây Serenity",
        "starRating": 5,
        "locationName": "Quận Tây Hồ",
        "avgRating": 4.85,
        "reviewCount": 12,
        "amenityNames": ["Wi-Fi miễn phí", "Hồ bơi ngoài trời", "Bãi đỗ xe miễn phí"],
        "availableRoomTypes": [
          { "roomTypeId": "3", "code": "DLX", "name": "Phòng Deluxe Hướng Hồ Tây", "minAvailableRooms": 4, "estimatedTotalAmount": 3600000 }
        ]
      }
    ]
  }
  ```

### 2.4 Nhóm Rooms, Policies & `room_inventory` (`/api/v1/partner/...`)

| Method | URL | Role | BR01 | Lớp DB | Mô tả |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/partner/hotels/:hotelId/policies` | `PARTNER` | Chủ khách sạn | Prisma (`cancellation_policies`) | Tạo chính sách hủy phòng (nếu `isDefault=true`, bỏ cờ mặc định cũ trong transaction). |
| `PATCH` | `/api/v1/partner/hotels/:hotelId/policies/:policyId` | `PARTNER` | Chủ khách sạn | Prisma (`cancellation_policies`) | Sửa chính sách hủy (không ảnh hưởng snapshot trên đơn cũ — BR07). |
| `POST` | `/api/v1/partner/hotels/:hotelId/room-types` | `PARTNER` | Chủ khách sạn | Prisma (`room_types`) | Khai báo hạng phòng (`code`, `name`, `maxAdults`, `maxChildren`, `basePrice`, `totalRooms`). |
| `PATCH` | `/api/v1/partner/hotels/:hotelId/room-types/:roomTypeId` | `PARTNER` | Chủ khách sạn | Prisma (`room_types`) | Cập nhật thông tin hạng phòng, vô hiệu hóa cache tìm kiếm. |
| `GET` | `/api/v1/partner/room-types/:roomTypeId/rooms` | `PARTNER` | Chủ khách sạn | Prisma (`rooms`) | Danh sách phòng vật lý thuộc hạng phòng. |
| `POST` | `/api/v1/partner/room-types/:roomTypeId/rooms` | `PARTNER` | Chủ khách sạn | Prisma (`rooms`) | Thêm phòng vật lý (`roomNumber`, `floor`). |
| `PATCH` | `/api/v1/partner/room-types/:roomTypeId/rooms/:roomId` | `PARTNER` | Chủ khách sạn | Prisma (`rooms`) | Đổi trạng thái bảo trì/ngừng phục vụ (`AVAILABLE`, `MAINTENANCE`, `OUT_OF_SERVICE`). |
| `DELETE` | `/api/v1/partner/room-types/:roomTypeId/rooms/:roomId` | `PARTNER` | Chủ khách sạn | Prisma (`rooms`) | Xóa phòng chưa từng gán đơn (`ON DELETE RESTRICT` bảo vệ lịch sử). |
| `GET` | `/api/v1/partner/room-types/:roomTypeId/available-rooms` | `PARTNER` | Chủ khách sạn | Raw (`Q19`) | Lọc phòng vật lý khả dụng không trùng `stay_period` trong khoảng `?checkIn=...&checkOut=...`. |
| `GET` | `/api/v1/partner/room-types/:roomTypeId/inventory` | `PARTNER` | Chủ khách sạn | Prisma (`room_inventory`) | Lấy quỹ phòng và giá theo khoảng ngày `?from=...&to=...`. |
| `PUT` | `/api/v1/partner/room-types/:roomTypeId/inventory` | `PARTNER` | Chủ khách sạn | Prisma (`room_inventory` upsert/tx) | Mở/đóng bán, đổi `nightlyPrice` & `totalAllotment` cho khoảng ngày `[from, to]`; bảo toàn `totalAllotment >= bookedCount + heldCount` (BR06) & xóa cache search. |

### 2.5 Nhóm Bookings — 5 Luồng Stored Procedures & Đọc đơn

| Method | URL | Role | BR01 | Lớp DB | Mô tả |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/bookings/quote` | `PUBLIC` / `CUSTOMER` | — | Function `fn_calculate_booking_quote` | Tính báo giá xem trước cho 1 hoặc nhiều loại phòng cùng khách sạn. |
| `POST` | `/api/v1/bookings/hold` | `CUSTOMER` | `customer_id = me` | **SP `sp_create_booking_hold`** | Giữ chỗ All-or-nothing nhiều phòng/loại phòng trong 15 phút, chốt snapshot giá đêm & chính sách hủy, vô hiệu hóa cache search. |
| `POST` | `/api/v1/bookings/:id/pay` | `CUSTOMER` | Chủ đơn | **SP `sp_confirm_booking_payment`** | Thanh toán mô phỏng bắt buộc header `Idempotency-Key`; chuyển `HOLD → CONFIRMED`, `held_count → booked_count`. |
| `POST` | `/api/v1/bookings/:id/cancel` | `CUSTOMER` / `PARTNER` | Chủ đơn hoặc chủ KS | **SP `sp_cancel_booking`** | Hủy toàn bộ đơn trước check-in (`HOLD`/`CONFIRMED`), tính hoàn tiền theo snapshot chính sách, trả quỹ & xóa cache search. |
| `GET` | `/api/v1/bookings/me` | `CUSTOMER` | `customer_id = me` | Prisma (`bookings`) | Danh sách đơn đặt của khách hàng hiện tại (dùng `idx_bookings_customer_created`). |
| `GET` | `/api/v1/bookings/:id` | `CUSTOMER` / `PARTNER` / `ADMIN` | Chủ đơn / Chủ KS | Prisma / Raw (`Q03`) | Chi tiết đơn, danh sách `booking_items`, `booking_night_rates` và lịch sử `payments`. |
| `GET` | `/api/v1/partner/bookings/today-checkins` | `PARTNER` | `partner_id = me` | Raw (`Q16`) | Danh sách đơn `CONFIRMED` nhận phòng hôm nay của đối tác. |
| `POST` | `/api/v1/partner/bookings/:id/check-in` | `PARTNER` | Chủ khách sạn | **SP `sp_check_in_booking`** | Gán đồng thời mảng `roomIds` cho toàn bộ phòng trong đơn; kích hoạt `EXCLUDE USING GiST`. |
| `POST` | `/api/v1/partner/bookings/:id/check-out` | `PARTNER` | Chủ khách sạn | **SP `sp_check_out_booking`** | Hoàn thành đồng thời toàn đơn (`CHECKED_IN → COMPLETED`), trả phòng vật lý về `AVAILABLE`. |
| `POST` | `/api/v1/admin/jobs/release-expired-holds` | `ADMIN` | — | **SP `sp_release_expired_holds`** | Kích hoạt giải phóng toàn bộ đơn giữ chỗ quá hạn `hold_expires_at < NOW()` (cũng chạy theo interval nền). |

- **Request `POST /api/v1/bookings/hold`:**
  ```json
  {
    "hotelId": "1",
    "checkInDate": "2026-12-20",
    "checkOutDate": "2026-12-22",
    "guestCount": 4,
    "holdMinutes": 15,
    "items": [
      { "roomTypeId": "2", "quantity": 2 },
      { "roomTypeId": "1", "quantity": 1 }
    ]
  }
  ```
- **Response `201 Created`:**
  ```json
  {
    "bookingId": "42",
    "bookingCode": "BK-20261205-001042",
    "status": "HOLD",
    "totalAmount": 6000000,
    "holdExpiresAt": "2026-12-05T09:05:00.000Z"
  }
  ```
- **Request `POST /api/v1/bookings/:id/pay` (Header: `Idempotency-Key: pay-42-attempt-1`):**
  ```json
  { "method": "MOCK_CARD" }
  ```
- **Response `200 OK`:**
  ```json
  { "paymentId": "101", "bookingId": "42", "status": "CONFIRMED", "paymentStatus": "SUCCESS" }
  ```
- **Request `POST /api/v1/partner/bookings/:id/check-in`:**
  ```json
  { "roomIds": ["19", "20", "24"] }
  ```

### 2.6 Nhóm Reviews (`/api/v1/bookings/:id/review`, `/api/v1/hotels/:id/reviews`)

| Method | URL | Role | BR01 | Lớp DB | Mô tả |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/bookings/:id/review` | `CUSTOMER` | Chủ đơn | Prisma (`reviews`) | Gửi đánh giá 1–5 sao (tối đa 1 lần cho đơn `COMPLETED`; trigger DB + `UNIQUE(booking_id)` kiểm chứng). |
| `GET` | `/api/v1/hotels/:id/reviews` | `PUBLIC` | — | Prisma (`reviews`) | Danh sách đánh giá công khai của khách sạn theo thứ tự mới nhất. |

### 2.7 Nhóm Partner Reports (`/api/v1/partner/reports/...`)

| Method | URL | Role | BR01 | Lớp DB | Mô tả |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/partner/reports/occupancy` | `PARTNER` | `hotels.partner_id = me` | View `v_hotel_daily_occupancy` + `Q09` | Công suất đặt phòng theo ngày/tháng cho các khách sạn của đối tác. |
| `GET` | `/api/v1/partner/reports/payments` | `PARTNER` | `partner_id = me` | View `v_hotel_payment_summary` + `Q08`/`Q10` | Tổng hợp tiền thu, tiền hoàn và lũy kế ròng theo khách sạn/tháng. |
| `GET` | `/api/v1/partner/reports/overview` | `PARTNER` | `partner_id = me` | Raw (`Q13`, `Q14`, `Q17`) | Tỷ lệ hủy, công suất tháng và các đơn hoàn thành chưa có đánh giá. |

### 2.8 Nhóm Admin Audit Logs (`/api/v1/admin/audit-logs`)

| Method | URL | Role | BR01 | Lớp DB | Mô tả |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/admin/audit-logs` | `ADMIN` | — | Raw (`Q20`) / Prisma (`audit_logs`) | Tra cứu nhật ký thay đổi `bookings`, `hotels` (lọc theo `entityType`, `entityId`, `actorId`, `from`, `to`, phân trang). |

---

## 3. Chuẩn hóa Xử lý Lỗi & Ngữ cảnh Audit

### 3.1 Cấu trúc JSON lỗi thống nhất
```json
{
  "error": {
    "code": "INSUFFICIENT_ROOM_INVENTORY",
    "message": "Loại phòng không đủ số lượng trống cho các đêm đã chọn.",
    "details": "Loại phòng 2 không đủ 2 phòng trống ngày 2026-12-20.",
    "requestId": "req-8a3f1c"
  }
}
```

### 3.2 Bảng ánh xạ mã lỗi PostgreSQL & Prisma sang HTTP

> **Lưu ý kỹ thuật Prisma `$queryRaw` / `$executeRaw`:** Khi gọi thủ tục hoặc SQL thuần qua Prisma, lỗi PostgreSQL được bọc trong `PrismaClientKnownRequestError` với `error.code === 'P2010'` và mã SQLSTATE gốc nằm ở `error.meta?.code` (cùng thông điệp tại `error.meta?.message`). Error mapper phải bóc `sqlState = err.meta?.code ?? err.code` và `pgMessage = err.meta?.message ?? err.message`.

| SQLSTATE / Prisma Code | Điều kiện / Mã thông điệp PostgreSQL | HTTP | Error `code` chuẩn API |
| :--- | :--- | :--- | :--- |
| `P0002` | `INSUFFICIENT_ROOM_INVENTORY`, `ROOM_INVENTORY_CLOSED`, `MISSING_INVENTORY_CALENDAR`, `ASSIGNED_ROOM_NOT_AVAILABLE`, `ASSIGNED_ROOM_OUT_OF_SERVICE` | `409 Conflict` | Theo mã thông điệp gốc |
| `23P01` | Vi phạm `excl_booking_items_room_overlap` (`EXCLUDE USING GiST`) | `409 Conflict` | `ROOM_SCHEDULE_OVERLAP` |
| `23505` / `P2002` | Trùng `email`, `tax_code`, `booking_code`, `idempotency_key`, `reviews(booking_id)`, `rooms` | `409 Conflict` | `UNIQUE_CONSTRAINT_VIOLATION` |
| `P0001` | `BOOKING_HOLD_EXPIRED`, `BOOKING_NOT_PAYABLE_IN_CURRENT_STATUS`, `BOOKING_CANNOT_BE_CANCELLED`, `CHECKIN_REQUIRES_CONFIRMED_STATUS`, `CHECKOUT_REQUIRES_CHECKED_IN_STATUS`, `IDEMPOTENCY_KEY_CONFLICT`, `IDEMPOTENCY_KEY_ALREADY_FAILED`, `HOTEL_NOT_AVAILABLE` | `409 Conflict` | Theo mã thông điệp gốc |
| `P0001` | `CHECK_OUT_MUST_BE_AFTER_CHECK_IN`, `CHECK_IN_DATE_IN_PAST`, `INVALID_GUEST_COUNT`, `INVALID_HOLD_MINUTES`, `INVALID_BOOKING_ITEMS`, `INVALID_ITEM_QUANTITY`, `ROOM_TYPE_NOT_IN_HOTEL`, `EXCEEDS_MAX_OCCUPANCY`, `INVALID_OR_DUPLICATE_ROOM_IDS`, `ROOM_TYPE_MISMATCH_IN_CHECKIN`, `REVIEW_REQUIRES_COMPLETED_BOOKING`, `REVIEW_CUSTOMER_MISMATCH`, `REVIEW_HOTEL_MISMATCH` | `400 Bad Request` | Theo mã thông điệp gốc |
| `P0001` | `BOOKING_NOT_FOUND`, `ROOM_TYPE_NOT_FOUND`, `ASSIGNED_ROOM_NOT_FOUND`, `REVIEW_BOOKING_NOT_FOUND` | `404 Not Found` | Theo mã thông điệp gốc |
| `23514` | Vi phạm `CHECK` (ngày, `booked_count + held_count <= total_allotment`, `rating 1..5`) | `400 Bad Request` | `CHECK_CONSTRAINT_VIOLATION` |
| `23503` / `23001` / `P2003` | Vi phạm FK / `ON DELETE RESTRICT` | `409 Conflict` | `REFERENCED_RECORD_IN_USE` |
| `P0003` | `IMMUTABLE_*` từ trigger bảo vệ `payments` / `audit_logs` | `403 Forbidden` | `IMMUTABLE_RECORD` |
| `42501` | `insufficient_privilege` (role `reporting_ro` / `app_rw` bị chặn quyền) | `403 Forbidden` | `DB_PERMISSION_DENIED` |
| `40P01` / `40001` | Deadlock / Serialization failure | Retry tối đa 3 lần (jitter 20–80ms) → `503` | `CONCURRENT_TRANSACTION_RETRY_EXHAUSTED` |
| `ZodError` | Lỗi validate dữ liệu đầu vào tại Express middleware | `400 Bad Request` | `VALIDATION_ERROR` |

### 3.3 Truyền ngữ cảnh Audit (`app.current_actor_id`)
- **Qua 5 Stored Procedures:** Mỗi SP (`sp_create_booking_hold`, `sp_confirm_booking_payment`, `sp_cancel_booking`, `sp_check_in_booking`, `sp_check_out_booking`) tự gọi `PERFORM set_config('app.current_actor_id', COALESCE(p_actor_id::TEXT, ''), TRUE);` trong transaction.
- **Qua Prisma ORM (đặc biệt trên `hotels` có `trg_audit_log_hotels`):** Mọi thao tác tạo/cập nhật/duyệt khách sạn phải chạy qua helper `withAuditActor(actorId, fn)`:
  ```ts
  export async function withAuditActor<T>(
    actorId: bigint | null,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_actor_id', ${actorId ? actorId.toString() : ''}, TRUE)`;
      return fn(tx);
    });
  }
  ```

---

## 4. Chiến lược Redis Cache

### 4.1 Quy ước Key & TTL

| Key Pattern | Nội dung lưu | TTL | Mục đích |
| :--- | :--- | :--- | :--- |
| `ota:v1:locations:tree` | Cây JSON 4 tầng `locations` | `3600s` (1h) | Phục vụ bộ lọc khu vực trang chủ. |
| `ota:v1:locations:desc:{code}` | Mảng `location_id` con cháu từ `WITH RECURSIVE` | `3600s` (1h) | Giảm lặp CTE đệ quy khi search theo tỉnh/thành. |
| `ota:v1:amenities:list` | Danh mục `amenities` | `3600s` (1h) | Phục vụ checkbox lọc tiện ích. |
| `ota:v1:search:ver` | Số nguyên phiên bản tìm kiếm (tăng bằng `INCR`) | Không TTL | Vô hiệu hóa toàn bộ key search trong $O(1)$ không cần `KEYS *`. |
| `ota:v1:search:v{ver}:{sha256(normQuery)}` | Kết quả JSON từ `GET /hotels/search` | `60s` | Cache ngắn hạn kết quả tìm kiếm; gắn `REDIS_ENABLED` & `bypassCache` cho đo DT07. |
| `ota:v1:hotel:public:{hotelId}` | Chi tiết khách sạn từ `v_public_hotel_listings` + `room_types` | `300s` (5m) | Tăng tốc trang chi tiết khách sạn. |

### 4.2 Ma trận vô hiệu hóa Cache (Cache Invalidation Matrix)

| Sự kiện ghi thành công trên PostgreSQL | Hành động vô hiệu hóa Redis | Đảm bảo quy tắc |
| :--- | :--- | :--- |
| `POST/PATCH /admin/locations` | `DEL ota:v1:locations:tree` + `INCR ota:v1:search:ver` + xóa `ota:v1:locations:desc:*` (dùng `SCAN`) | Cây địa điểm luôn mới. |
| `POST/PATCH /admin/amenities` | `DEL ota:v1:amenities:list` + `INCR ota:v1:search:ver` | Danh mục tiện ích khớp ngay. |
| `PATCH /admin/hotels/:id/approval`, `POST/PATCH /partner/hotels/:id` | `DEL ota:v1:hotel:public:{id}` + `INCR ota:v1:search:ver` | Khách sạn vừa duyệt/khóa phản ánh tức thì (BR03). |
| `POST/PATCH /partner/.../room-types`, `PUT .../inventory` | `DEL ota:v1:hotel:public:{hotelId}` + `INCR ota:v1:search:ver` | Đóng bán/đổi giá/đổi quỹ cập nhật ngay (BR14). |
| `POST /bookings/hold`, `POST /bookings/:id/pay`, `POST /bookings/:id/cancel`, `sp_release_expired_holds` | `INCR ota:v1:search:ver` | **DT07 / BR14:** Đặt hoặc trả phòng cuối xong, lần tìm kế tiếp không hiển thị phòng đã hết. |
| `POST /bookings/:id/review` | `DEL ota:v1:hotel:public:{hotelId}` + `INCR ota:v1:search:ver` | Cập nhật `avgRating` & `reviewCount` trên chi tiết & tìm kiếm. |

### 4.3 Nguyên tắc an toàn & Chế độ đo DT07
- **Graceful Degradation:** Khi `REDIS_ENABLED=false` hoặc Redis mất kết nối, lớp cache tự bỏ qua (read-through trực tiếp PostgreSQL) và không làm sập API.
- **Chân lý ACID tại PostgreSQL:** Redis **không** giữ tồn phòng; mọi quyết định trừ quỹ trong `sp_create_booking_hold` và `sp_confirm_booking_payment` luôn khóa và kiểm tra trực tiếp trên `room_inventory` của PostgreSQL.
