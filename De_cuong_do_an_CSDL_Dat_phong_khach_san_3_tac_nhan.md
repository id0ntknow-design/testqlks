# Đề cương và kế hoạch thực hiện đồ án Cơ sở dữ liệu

## DT07 – Xây dựng hệ thống đặt phòng khách sạn trực tuyến

**Học phần** Đồ án Cơ sở dữ liệu · **Nhóm** 05 thành viên · **Giảng viên hướng dẫn** ....................................

## I. Tổng quan đề tài

### 1. Bối cảnh và mục tiêu

Khách hàng cần biết loại phòng nào còn đủ chỗ trong toàn bộ thời gian lưu trú. Khi hai khách cùng đặt phòng cuối hoặc khi dữ liệu tìm kiếm bị cũ, hệ thống có thể xác nhận vượt quỹ phòng hoặc hiển thị phòng đã hết. Đề tài xây dựng ứng dụng đặt phòng cho nhiều khách sạn và dùng ứng dụng để kiểm chứng hai vấn đề này trên PostgreSQL và Redis.

- Thiết kế CSDL quan hệ **16 bảng**, chuẩn hóa đến 3NF, triển khai bằng migration và chứng minh các ràng buộc qua kiểm thử trên PostgreSQL thật.
- Xử lý giao dịch giữ phòng (hỗ trợ nhiều phòng và nhiều loại phòng trong cùng một khách sạn), xác nhận thanh toán mô phỏng, hủy toàn bộ đơn và nhận/trả phòng đồng thời. Chứng minh cả việc ngăn vượt quỹ phòng theo loại và việc ngăn gán trùng phòng vật lý theo khoảng ngày.
- Xây dựng 20 truy vấn, 03 view, 03 thủ tục, 02 hàm, trigger nghiệp vụ/kiểm toán/bất biến, chỉ mục và phân quyền CSDL. Đo hiệu năng truy vấn trên dữ liệu sinh tự động và so sánh tìm phòng khi bật/tắt Redis.
- Tích hợp API và giao diện đủ dùng cho 03 vai trò để trình diễn luồng đặt phòng từ tìm kiếm đến hoàn thành lưu trú.

### 2. Phạm vi triển khai

Hệ thống phục vụ nhiều khách sạn tại Việt Nam, mỗi khách sạn thuộc một đối tác. Mỗi đơn đặt **một hoặc nhiều phòng thuộc một hoặc nhiều loại phòng trong cùng một khách sạn**, trong cùng một khoảng ngày liên tục `[check_in_date, check_out_date)`. Để giữ phạm vi gọn và chặt chẽ, hệ thống khóa 03 nguyên tắc vận hành:
1. **Giữ chỗ toàn bộ hoặc không (All-or-nothing):** Nếu bất kỳ loại phòng hoặc đêm nào thiếu chỗ/đóng bán, toàn bộ giao dịch giữ phòng rollback.
2. **Check-in / Check-out đồng thời:** Gán phòng vật lý cho toàn bộ các phòng trong đơn khi check-in và hoàn thành toàn bộ đơn khi check-out (không hỗ trợ check-in/out lẻ từng phòng).
3. **Chỉ hủy toàn bộ đơn:** Không hỗ trợ hủy lẻ một phòng trong đơn nhiều phòng.

Hệ thống chốt giá từng đêm và điều kiện hủy tại thời điểm đặt, thanh toán và hoàn tiền mô phỏng bằng VND, gán phòng vật lý lúc check-in và cho phép đánh giá sau check-out. Quản trị viên duyệt khách sạn, quản lý danh mục và tra cứu nhật ký. Đối tác theo dõi đơn đặt, công suất đặt phòng và tiền thu/hoàn theo khách sạn của mình.

Khuyến mãi, phiếu hỗ trợ, đối soát hoa hồng, chi trả đối tác (payout), hủy/check-in lẻ từng phòng và kết nối cổng thanh toán thật được đưa vào hướng phát triển.

### 3. Công nghệ

| Thành phần | Công nghệ dự kiến |
| --- | --- |
| Giao diện | React, TypeScript và Vite cho ba vai trò (`ADMIN`, `PARTNER`, `CUSTOMER`). |
| API và tài liệu API | Node.js, Express, TypeScript và OpenAPI/Swagger UI. |
| Kiểm tra dữ liệu đầu vào | Zod tại lớp xử lý yêu cầu Express, dùng cho bộ lọc tìm phòng, ngày lưu trú, danh sách loại phòng và thanh toán. |
| ORM và migration | Prisma ORM và Prisma Migrate (nguồn chân lý duy nhất cho cả DDL và custom SQL có phiên bản). |
| CSDL và cache | PostgreSQL (kèm extension `btree_gist`) và Redis (`node-redis`). |
| Kiểm thử và triển khai | Vitest, Testcontainers cho Node.js và Docker Compose. Hai phiên SQL song song để tái hiện lỗi đồng thời. Có thể dùng k6 để đo API dưới tải. |

React, Express và Prisma là stack ứng dụng nhóm chọn cho đề tài. PostgreSQL và Redis phục vụ các yêu cầu về toàn vẹn dữ liệu, giao dịch và đo hiệu năng của DT07.

## II. Phân tích yêu cầu

### 1. Tác nhân

| Mã | Tác nhân | Quyền và phạm vi |
| --- | --- | --- |
| A01 | Quản trị viên | Duyệt hoặc ngừng hiển thị khách sạn, quản lý danh mục địa điểm và tiện ích, tra cứu nhật ký kiểm toán. |
| A02 | Đối tác khách sạn | Quản lý hồ sơ, khách sạn và phòng của mình. Cập nhật quỹ phòng và giá, nhận/trả phòng, xem báo cáo của mình. |
| A03 | Khách hàng | Tìm phòng, tạo đơn giữ chỗ (1 hoặc nhiều phòng/loại phòng cùng khách sạn), thanh toán, xem hoặc hủy đơn của mình, đánh giá sau lưu trú. |

### 2. Danh mục use case

| Mã | Use case | Tác nhân | Kết quả hoặc điều kiện chính |
| --- | --- | --- | --- |
| UC01 | Đăng ký tài khoản | A02, A03 | Tạo tài khoản khách hàng hoặc đối tác với email duy nhất. |
| UC02 | Đăng nhập | A01, A02, A03 | Xác thực tài khoản và cấp quyền theo vai trò. |
| UC03 | Quản lý địa điểm và tiện ích | A01 | Cập nhật cây địa điểm và danh mục tiện ích dùng chung. |
| UC04 | Khai báo hồ sơ và khách sạn | A02 | Tạo hoặc cập nhật hồ sơ đối tác, khách sạn, gắn địa điểm và tiện ích, gửi duyệt. |
| UC05 | Duyệt hoặc ngừng hiển thị khách sạn | A01 | Đưa khách sạn vào hoặc ra khỏi kết quả tìm kiếm. |
| UC06 | Quản lý loại phòng và phòng vật lý | A02 | Khai báo loại phòng, sức chứa, phòng vật lý và chính sách hủy của khách sạn mình. |
| UC07 | Cập nhật giá và quỹ phòng theo ngày | A02 | Mở/đóng bán, đổi giá và số phòng mở bán mà vẫn bảo toàn số đã giữ và đã đặt. |
| UC08 | Tìm phòng trống | A03 | Lọc theo địa điểm, ngày ở, sức chứa và tiện ích. Chỉ trả các loại phòng còn đủ chỗ cho mọi đêm yêu cầu. |
| UC09 | Tạo đơn giữ phòng | A03 | Giữ một hoặc nhiều phòng (cùng khách sạn) trong 15 phút, lưu snapshot giá từng đêm và điều kiện hủy áp dụng cho đơn. |
| UC10 | Thanh toán mô phỏng | A03 | Xác nhận đơn còn hạn. Gửi lại cùng khóa và nội dung vẫn chỉ ghi nhận một lần thu. |
| UC11 | Xem đơn của tôi | A03 | Xem trạng thái đơn, chi tiết hạng mục phòng, giá đã chốt và lịch sử thu/hoàn tiền. |
| UC12 | Hủy đơn | A03 | Hủy toàn bộ đơn đủ điều kiện, trả lại quỹ phòng và ghi nhận hoàn tiền nếu có. |
| UC13 | Check-in và gán phòng | A02 | Gán đồng thời các phòng vật lý đúng loại (không trùng) cho toàn bộ các dòng phòng của đơn đã xác nhận, kiểm tra trùng ngày. |
| UC14 | Check-out | A02 | Xác nhận khách trả phòng và hoàn thành đồng thời toàn bộ đơn. |
| UC15 | Đánh giá lưu trú | A03 | Gửi tối đa một đánh giá cho đơn đã hoàn thành của mình. |
| UC16 | Xem báo cáo khách sạn | A02 | Xem công suất đặt phòng và số tiền thu, hoàn theo kỳ cho khách sạn của mình. |
| UC17 | Tra cứu nhật ký kiểm toán | A01 | Xem người thực hiện, thời điểm và dữ liệu thay đổi ở các thao tác được theo dõi. |

### 3. Quy tắc nghiệp vụ

| Mã | Quy tắc có thể kiểm chứng | Use case |
| --- | --- | --- |
| BR01 | Đối tác chỉ thao tác dữ liệu của khách sạn mình. Khách hàng chỉ xem, thanh toán, hủy và đánh giá đơn của mình. | UC04, UC06–UC07, UC09–UC16 |
| BR02 | Email, mã đặt phòng, mã số thuế đối tác, mã địa điểm, mã tiện ích, mã khách sạn là duy nhất toàn hệ thống; mã loại phòng duy nhất trong khách sạn và số phòng duy nhất trong loại phòng. Tài khoản quản trị được cấp nội bộ. | UC01–UC06, UC09 |
| BR03 | Chỉ khách sạn đã duyệt (`APPROVED`) và đang hoạt động (`is_active = TRUE`) được hiển thị và nhận đơn mới. | UC05, UC08–UC09 |
| BR04 | Ngày trả phòng sau ngày nhận phòng (`check_out_date > check_in_date`). Đơn mới bắt đầu từ hôm nay trở đi theo giờ Việt Nam. Khoảng lưu trú gồm ngày nhận phòng và kết thúc trước ngày trả phòng. | UC08–UC09 |
| BR05 | Một đơn có thể gồm một hoặc nhiều phòng thuộc một hoặc nhiều loại phòng **trong cùng một khách sạn**, trong cùng khoảng lưu trú. Giữ chỗ theo nguyên tắc toàn bộ hoặc không (All-or-nothing): mọi loại phòng và mọi đêm phải có dòng quỹ phòng, đang mở bán và đủ số lượng yêu cầu. | UC07–UC09 |
| BR06 | Số phòng đang giữ và đã đặt đều không âm, tổng hai số không vượt quỹ mở bán (`booked_count + held_count <= total_allotment`). Khi cập nhật quỹ, đối tác phải bảo toàn số đã giữ và đã đặt. | UC07, UC09–UC10, UC12 |
| BR07 | Đơn giữ nguyên giá từng đêm (`booking_night_rates`) và điều kiện hủy (`free_cancel_hours_snapshot`, `penalty_percent_snapshot` trên `bookings`) đã chốt lúc giữ phòng. Thay đổi giá hoặc chính sách sau đó chỉ áp dụng cho đơn mới. | UC06–UC07, UC09–UC12 |
| BR08 | Đơn giữ phòng hết hạn sau 15 phút. Tác vụ hết hạn giải phóng quỹ đúng một lần. Đơn quá hạn không được thanh toán. | UC09–UC10, UC12 |
| BR09 | Đơn còn hạn chỉ được xác nhận sau khi ghi nhận đúng số tiền. Yêu cầu thanh toán gửi lại cùng `idempotency_key` và cùng đơn trả về kết quả đã ghi nhận; khóa đã thất bại không được tái sử dụng. | UC10 |
| BR10 | Khách có thể hủy **toàn bộ đơn** đang giữ hoặc đã xác nhận trước giờ nhận phòng dự kiến (không hỗ trợ hủy lẻ từng phòng). Đơn đã thu tiền được hoàn theo điều kiện đã chốt. Đổi trạng thái, trả quỹ và ghi hoàn tiền diễn ra trong cùng giao dịch. | UC12 |
| BR11 | Check-in chỉ áp dụng **đồng thời cho toàn bộ các phòng** của đơn đã xác nhận (`CONFIRMED`). Mỗi dòng phòng trong đơn được gán một phòng vật lý riêng biệt (không trùng trong cùng đơn), đúng loại phòng và cùng khách sạn. Hai lượt gán cùng phòng có khoảng lưu trú chồng nhau bị CSDL từ chối (`EXCLUDE USING GiST`). | UC13 |
| BR12 | Check-out áp dụng đồng thời cho toàn bộ đơn đã check-in (`CHECKED_IN` → `COMPLETED`). Chỉ khách sở hữu đơn đã hoàn thành mới được đánh giá, tối đa một lần, từ 1 đến 5 sao. | UC14–UC15 |
| BR13 | Thay đổi trạng thái đơn hoặc trạng thái duyệt khách sạn phải được ghi nhật ký (`audit_logs`) kèm thời điểm và người thực hiện. Chứng từ thanh toán đã hoàn tất (`SUCCESS`/`FAILED`) và bản ghi `audit_logs` không được phép xóa vật lý hoặc sửa trực tiếp. | UC05, UC09–UC14, UC17 |
| BR14 | Kết quả tìm phòng kiểm tra quỹ hiện tại trên PostgreSQL. Sau khi phòng cuối được giữ hoặc đặt thành công, lần tìm kế tiếp không còn hiển thị loại phòng đó trong cùng khoảng ngày. | UC08–UC10 |

### 4. Luồng nghiệp vụ chính

1. Khách chọn khu vực, số người và khoảng lưu trú. Hệ thống tìm các loại phòng đủ sức chứa và kiểm tra còn đủ chỗ cho từng đêm.
2. Khi khách giữ một hoặc nhiều phòng (có thể nhiều loại phòng cùng khách sạn), giao dịch khóa các dòng `room_inventory` theo thứ tự tăng dần `(room_type_id ASC, stay_date ASC)` để chống deadlock, kiểm tra lại đủ quỹ toàn bộ đêm, tăng `held_count`, lưu `bookings` (kèm snapshot điều kiện hủy), tách `booking_items` mỗi phòng 1 dòng (`quantity = 1`) và lưu `booking_night_rates`.
3. Thanh toán mô phỏng chuyển đơn từ `HOLD` sang `CONFIRMED` và chuyển số phòng từ `held_count` sang `booked_count` theo từng `(room_type_id, stay_date)`. Tác vụ định kỳ giải phóng chỗ giữ của đơn quá hạn. Thanh toán, hết hạn và hủy cùng khóa dòng đơn trước khi kiểm tra trạng thái để chỉ áp dụng một chuyển trạng thái tại một thời điểm. Hủy hợp lệ chuyển đơn sang `CANCELLED`, trả toàn bộ quỹ phòng và hoàn tiền theo điều kiện hủy đã chốt nếu đã thu.
4. Đối tác gán đồng thời phòng vật lý cho từng dòng `booking_items` khi check-in (`CHECKED_IN`, kích hoạt cờ giữ lịch cho `EXCLUDE USING GiST`). Sau khi khách trả phòng, đối tác xác nhận check-out (`COMPLETED`) và khách có thể gửi đánh giá.

**Ví dụ tính tiền.** Khách đặt 02 phòng Deluxe trong 02 đêm lần lượt giá 1.000.000 đồng và 1.200.000 đồng/phòng/đêm, tổng thanh toán `(1.000.000 + 1.200.000) × 2 = 4.400.000` đồng. Nếu chính sách đã chốt cho phép hủy miễn phí đến 48 giờ trước giờ nhận phòng dự kiến, khách hủy đúng hạn được hoàn 4.400.000 đồng và trả lại 02 phòng cho cả 02 đêm. Nếu hủy sau mốc miễn phí nhưng trước giờ nhận phòng, mức phạt 25% tương ứng 1.100.000 đồng và số tiền hoàn là 3.300.000 đồng.

## III. Định hướng thiết kế cơ sở dữ liệu

| Nhóm dữ liệu | Các bảng dự kiến | Nội dung |
| --- | --- | --- |
| Tài khoản và đối tác | `users`, `partner_profiles` | Tài khoản 03 vai trò và hồ sơ kinh doanh đối tác (`business_name`, `tax_code`, `contact_phone`, `kyc_status` — tách 1–1 tránh cột `NULL` trên `users`). |
| Khách sạn và danh mục | `locations`, `amenities`, `hotels`, `hotel_amenities` | Cây địa điểm phân cấp, trạng thái duyệt khách sạn và tiện ích N–N. |
| Phòng và chính sách | `room_types`, `rooms`, `room_inventory`, `cancellation_policies` | Loại phòng, phòng vật lý, quỹ và giá theo đêm, điều kiện hủy. |
| Đặt phòng và lưu trú | `bookings`, `booking_items`, `booking_night_rates`, `payments`, `reviews` | Đơn đặt phòng (kèm snapshot chính sách hủy), chi tiết từng phòng và gán phòng vật lý, snapshot giá từng đêm, giao dịch thu/hoàn và đánh giá 1–1. |
| Kiểm toán | `audit_logs` | Người thực hiện, thời điểm, dữ liệu trước và sau thay đổi (`JSONB`). |

Dự kiến **16 bảng vật lý**. Mô hình bảo đảm đủ ≥ 10 thực thể, các quan hệ **1–1** (`users`–`partner_profiles`, `bookings`–`reviews`), **1–N**, **N–N** (`hotels`–`amenities`), **phân cấp tự tham chiếu** (`locations.parent_id`), và **02 thực thể yếu khóa ghép** (`booking_items(booking_id, line_no)` và `booking_night_rates(booking_id, room_type_id, stay_date)`). Báo cáo trình bày khóa ứng viên, phụ thuộc hàm và chứng minh 3NF cho ít nhất 03 bảng, đồng thời thuyết minh việc lưu snapshot giá/chính sách hủy và cột đồng bộ phục vụ `EXCLUDE USING GiST`.

**Quản lý migration thống nhất (1 nguồn chân lý):** Toàn bộ DDL và SQL tùy chỉnh (`btree_gist`, `EXCLUDE USING GiST`, thủ tục, hàm, trigger, view) được quản lý có phiên bản qua **Prisma Migrate**. Chạy `prisma migrate deploy` bằng vai trò `db_migrator` trước bước seed và khởi động API; thư mục `database/programmability/` lưu bản SQL nguồn có chú thích để đối chiếu báo cáo. Mỗi bảng xác định đầy đủ `PRIMARY KEY`, `FOREIGN KEY` (ghi rõ `ON DELETE`/`ON UPDATE`), composite FK (`(room_type_id, hotel_id)`, `(assigned_room_id, room_type_id)`), `UNIQUE`, `CHECK`, `NOT NULL` và `DEFAULT`. Từ điển dữ liệu bao phủ 100% cột.

**Hai lớp kiểm soát đặt trùng**

| Lớp | Cơ chế dự kiến | Minh chứng |
| --- | --- | --- |
| Quỹ phòng theo loại và theo đêm | Khóa các dòng `room_inventory` theo thứ tự `(room_type_id ASC, stay_date ASC) FOR UPDATE` khi giữ, thanh toán hoặc hủy. Dùng `CHECK (booked_count >= 0 AND held_count >= 0 AND booked_count + held_count <= total_allotment)`. | Hai phiên cùng giữ phòng cuối. Sau khi áp dụng giao dịch và khóa, đúng một phiên thành công. |
| Lịch gán phòng vật lý | Trên `booking_items`, lưu `stay_period DATERANGE` (`[check_in_date, check_out_date)`) và `is_active_stay BOOLEAN` (đồng bộ từ `bookings`), kết hợp `EXCLUDE USING GiST (assigned_room_id WITH =, stay_period WITH &&) WHERE (assigned_room_id IS NOT NULL AND is_active_stay = TRUE)` (dùng extension `btree_gist`). | Hai lượt gán cùng phòng chồng ngày (kể cả trong cùng 1 đơn hoặc 2 đơn khác nhau) bị chặn. Hai lượt liền kề (ngày trả trùng ngày nhận) hoặc đơn đã `CANCELLED` được chấp nhận. |

## IV. Lập trình, phân quyền và phục hồi CSDL

| Hạng mục | Nội dung dự kiến |
| --- | --- |
| 03 stored procedure | `sp_create_booking_hold` (nhận danh sách `(room_type_id, quantity)`, khóa quỹ tăng dần, chốt snapshot giá & chính sách hủy, tách `booking_items` mỗi phòng 1 dòng); `sp_confirm_booking_payment` (xác nhận thanh toán, kiểm tra hạn và chống lặp `idempotency_key`); `sp_cancel_booking` (hủy toàn bộ đơn, hoàn tiền theo snapshot chính sách nếu có và trả quỹ theo `booking_night_rates`). |
| 02 function | `fn_calculate_booking_quote` tính tổng giá cho danh sách hạng phòng và khoảng ngày hợp lệ; `fn_calculate_refund_amount` tính số tiền hoàn theo điều kiện hủy đã chốt trên đơn và thời điểm hủy. |
| 03 view | `v_public_hotel_listings` (view phân quyền, chỉ công bố các trường công khai của khách sạn đã duyệt, ẩn thông tin đối tác/mã số thuế); `v_hotel_daily_occupancy` tổng hợp tỷ lệ phòng đã đặt theo ngày; `v_hotel_payment_summary` tổng hợp tiền thu và hoàn theo khách sạn. |
| 03 trigger | (1) Trigger nghiệp vụ trên `reviews` kiểm tra người đánh giá và đơn `COMPLETED`; (2) Trigger kiểm toán trên `bookings`, `hotels` ghi `old_data`/`new_data` JSONB vào `audit_logs`; (3) Trigger bảo vệ bất biến `payments` đã hoàn tất (`SUCCESS`/`FAILED`) và `audit_logs` (BR13). |
| 03 vai trò CSDL | `db_migrator` sở hữu lược đồ và chạy migration; `app_rw` có quyền thao tác bảng nghiệp vụ và `EXECUTE` thủ tục/hàm (bị `REVOKE DELETE` trên `payments`, `audit_logs`, `bookings`); `reporting_ro` chỉ `SELECT` trên 03 view được cấp, không đọc trực tiếp `users` hay `partner_profiles`. |
| Sao lưu và phục hồi | Viết `backup.sh` (`pg_dump -Fc`) và `restore.sh` (`pg_restore`). Sao lưu, mô phỏng xóa nhầm, phục hồi và đối chiếu số bảng, số đơn, tổng thu và tổng hoàn khớp 100%. |

API dùng tài khoản `app_rw`, truy vấn tham số hóa và mật khẩu băm bằng Argon2 hoặc bcrypt. Thông tin kết nối và khóa bí mật lưu trong biến môi trường (`.env.example`).

## V. Truy vấn nghiệp vụ và tối ưu

Lưu truy vấn trong `database/queries.sql`. Các truy vấn nối bảng đơn với `booking_items` và `payments` bắt buộc tổng hợp trước bằng CTE để tránh nhân bản tổng tiền (fan-out).

| Mã | Câu hỏi nghiệp vụ | Kỹ thuật SQL |
| --- | --- | --- |
| Q01 | Loại phòng nào còn đủ số lượng chỗ cho toàn bộ khoảng lưu trú tại điểm đến? | `JOIN` ≥ 3 bảng, `NOT EXISTS` kiểm tra tập ngày yêu cầu |
| Q02 | Mỗi khách sạn có bao nhiêu đánh giá, kể cả khách sạn chưa được đánh giá? | `LEFT OUTER JOIN`, `COUNT` |
| Q03 | Một đơn đã chốt giá bao nhiêu cho từng loại phòng/đêm và đã thu hoặc hoàn bao nhiêu? | `JOIN` ≥ 4 bảng, pre-aggregate `payments` qua CTE trước khi ghép |
| Q04 | Tỉnh hoặc thành phố được chọn có những địa điểm con và khách sạn nào? | CTE đệ quy (`WITH RECURSIVE`) trên `locations` |
| Q05 | Khách sạn nào có ít nhất 10 đánh giá và điểm trung bình từ 4,5? | `GROUP BY`, `HAVING` |
| Q06 | Mỗi khách sạn được xếp hạng thế nào theo số đêm phòng đã hoàn thành lưu trú trong thành phố? | CTE, `DENSE_RANK() OVER (PARTITION BY ...)` |
| Q07 | Khách sạn nào có giá trung bình của loại phòng đang mở bán cao hơn mặt bằng cùng địa điểm? | Truy vấn con tương quan (correlated subquery) |
| Q08 | Mỗi tháng, từng khách sạn ghi nhận bao nhiêu tiền thu, tiền hoàn và chênh lệch? | CTE tổng hợp `payments`, `DATE_TRUNC`, `FILTER (WHERE ...)` |
| Q09 | Loại phòng nào có trên 15 ngày mở bán nhưng đã hết chỗ trong tháng? | `GROUP BY`, `HAVING` |
| Q10 | Tiền thu ròng lũy kế theo ngày của từng khách sạn trong kỳ thay đổi thế nào? | `SUM(...) OVER (ORDER BY ...)` |
| Q11 | Khách sạn nào có đầy đủ mọi tiện ích khách chọn? | Phép chia quan hệ bằng `NOT EXISTS` kép |
| Q12 | Khách sạn đã duyệt nào chưa có đơn tạo trong 30 ngày qua ở trạng thái xác nhận, đã nhận phòng hoặc hoàn thành? | `NOT EXISTS` |
| Q13 | Khách sạn nào có tỷ lệ hủy cao nhất trong kỳ, trong nhóm có từ 20 đơn? | CTE, tổng hợp theo trạng thái, `HAVING`, `NULLIF` |
| Q14 | Công suất đặt phòng theo tháng của mỗi khách sạn thay đổi thế nào? | Tổng hợp theo tháng, `NULLIF` |
| Q15 | Những đơn đang giữ nào đã đến hạn giải phóng chỗ? | Lọc trạng thái `HOLD` và `hold_expires_at < NOW()` |
| Q16 | Những đơn đã xác nhận nào sẽ nhận phòng hôm nay ở khách sạn của đối tác? | `JOIN`, lọc theo chủ sở hữu và `check_in_date = CURRENT_DATE` |
| Q17 | Những khách sạn nào có đơn đã hoàn thành nhưng chưa được khách đánh giá? | `LEFT JOIN`, kiểm tra `reviews.id IS NULL` |
| Q18 | Đơn nào có `bookings.total_amount` khác tổng `quantity × nightly_price_snapshot` trong `booking_night_rates`? | `JOIN`, `GROUP BY`, `HAVING` |
| Q19 | Phòng vật lý nào đúng loại và còn có thể gán trong khoảng ngày được chọn? | `NOT EXISTS`, kiểm tra giao khoảng ngày trên `booking_items` |
| Q20 | Ai đã đổi trạng thái đơn hoặc duyệt khách sạn trong 30 ngày gần nhất? | Tra cứu `audit_logs`, ghép `users` và đọc `JSONB` |

### Chỉ mục và cách đo

| Chỉ mục dự kiến | Mục đích |
| --- | --- |
| `hotels(location_id)` dạng partial (`approval_status = 'APPROVED' AND is_active = TRUE`) | Giảm tập ứng viên theo khu vực khi tìm phòng. |
| `room_inventory(room_type_id, stay_date)` dạng partial (`is_closed = FALSE`) kèm `INCLUDE (total_allotment, booked_count, held_count, nightly_price)` | Index-only scan đọc quỹ phòng theo loại và khoảng ngày. |
| `bookings(customer_id, created_at DESC)` | Danh sách đơn của khách theo thời gian mới nhất. |
| `bookings(hotel_id, status, check_in_date)` | Tra cứu nhanh đơn cần check-in theo khách sạn và ngày. |
| `bookings(hold_expires_at)` dạng partial (`status = 'HOLD'`) | Tìm nhanh các đơn giữ đến hạn giải phóng. |
| `booking_items(assigned_room_id)` dạng partial (`assigned_room_id IS NOT NULL`) | Hỗ trợ kiểm tra phòng trống Q19 và lịch gán phòng. |

Đo trước và sau khi thêm chỉ mục cho **ít nhất ba truy vấn** (dự kiến Q01, Q15 và Q16). Lưu câu lệnh, tham số, quy mô dữ liệu, kế hoạch `EXPLAIN (ANALYZE, BUFFERS)` và thời gian thực thi.

## VI. Tích hợp ứng dụng và Redis

**Kiến trúc.** Giao diện React gọi REST API Express. Express dùng Zod để kiểm tra đầu vào và Prisma ORM để truy cập PostgreSQL. API gọi thủ tục lưu trữ bằng truy vấn SQL tham số hóa. Redis lưu dữ liệu danh mục (`locations`, `amenities`) và danh sách ứng viên tìm phòng ngắn hạn. PostgreSQL luôn kiểm tra trạng thái khách sạn và quỹ phòng theo ngày khi trả kết quả tìm kiếm và khi giữ phòng. Khi thay đổi danh mục hoặc quỹ/giá, API làm mới khóa cache liên quan sau khi ghi thành công.

**Nghiệp vụ tích hợp.** Dùng Prisma ORM cho ít nhất 06 nghiệp vụ đầu–cuối: quản lý địa điểm và tiện ích (UC03), khai báo khách sạn (UC04), quản lý loại phòng và phòng (UC06), cập nhật quỹ theo ngày (UC07), tìm phòng (UC08), xem đơn (UC11), check-in/check-out (UC13–UC14) và gửi đánh giá (UC15). API giữ phòng (UC09) gọi `sp_create_booking_hold` qua Prisma, ánh xạ lỗi hết phòng hoặc xung đột trạng thái thành HTTP 409. Cung cấp Swagger UI và giao diện đủ cho 03 vai trò.

**Kiểm chứng riêng DT07.** Chạy lặp cùng truy vấn tìm phòng khi tắt Redis và khi bật Redis (đã làm nóng cache), ghi p50/p95 và đối chiếu kết quả. Sau đó giữ và thanh toán phòng cuối, tìm lại ngay với cùng bộ lọc để chứng minh loại phòng đã hết chỗ không còn xuất hiện; khi hủy hoặc giải phóng hết hạn, loại phòng xuất hiện trở lại.

## VII. Dữ liệu, kiểm thử và nghiệm thu

### 1. Dữ liệu kiểm thử

- Script seed chạy lại được trên CSDL mới, sinh dữ liệu tiếng Việt giả lập và giữ đúng 100% ràng buộc.
- Bộ demo nhỏ có khách sạn đã duyệt, nhiều loại phòng, đơn đặt nhiều phòng và một tình huống còn phòng cuối.
- Bộ đo hiệu năng có **ít nhất 10.000 dòng `bookings` và 100.000 dòng `room_inventory`** (ví dụ 100 khách sạn × 3 loại phòng × 365 ngày = 109.500 dòng).

### 2. Ca tự động trên PostgreSQL thật (Vitest + Testcontainers)

| Mã | Tình huống và kết quả mong đợi |
| --- | --- |
| T01 | Ngày trả không sau ngày nhận (`check_out_date <= check_in_date`). CSDL từ chối. |
| T02 | `booked_count + held_count > total_allotment`. CSDL từ chối cập nhật. |
| T03 | Xóa bản ghi cha còn tham chiếu (`ON DELETE RESTRICT`) hoặc xóa/sửa trực tiếp `payments` `SUCCESS`/`audit_logs`. CSDL từ chối. |
| T04 | Tạo hai tài khoản cùng email hoặc trùng mã đặt phòng. CSDL từ chối bản ghi thứ hai. |
| T05 | Yêu cầu giữ ở khách sạn chưa duyệt hoặc trộn loại phòng của 2 khách sạn khác nhau. Thủ tục/FK từ chối, quỹ không đổi. |
| T06 | Đơn đặt nhiều loại phòng có một đêm thiếu quỹ hoặc đóng bán (All-or-nothing). Giao dịch rollback toàn bộ, quỹ mọi loại phòng giữ nguyên. |
| T07 | Đổi giá và chính sách hủy sau khi giữ. Đơn cũ vẫn giữ nguyên snapshot giá đêm và điều kiện hủy đã chốt. |
| T08 | Thanh toán hợp lệ. Ghi đúng một khoản thu và chuyển quỹ từ `held_count` sang `booked_count` cho mọi loại phòng và đêm. |
| T09 | Gửi lại cùng `idempotency_key` thanh toán. Kết quả giữ nguyên, số giao dịch thu không tăng. |
| T10 | Thanh toán đơn quá hạn (`hold_expires_at < NOW()`). Yêu cầu bị từ chối, không phát sinh khoản thu. |
| T11 | Chạy tác vụ hết hạn hai lần. Số chỗ giữ chỉ được giải phóng đúng một lần. |
| T12 | Hủy toàn bộ đơn đúng hạn hoặc trễ hạn. Tiền hoàn đúng snapshot chính sách, quỹ mọi loại phòng được trả và đơn đổi trạng thái trong cùng giao dịch. |
| T13 | Gán cùng phòng vật lý cho hai khoảng lưu trú chồng nhau (hoặc gán trùng phòng trong cùng 1 đơn). `EXCLUDE USING GiST` từ chối. |
| T14 | Gán cùng phòng cho hai khoảng liền kề (ngày trả trùng ngày nhận). CSDL chấp nhận. |
| T15 | Đánh giá đơn chưa `COMPLETED` hoặc do người khác đặt. Trigger từ chối. |
| T16 | Đánh giá hợp lệ sau check-out, sau đó thêm đánh giá thứ hai cho cùng đơn. CSDL chấp nhận lần đầu và chặn lần sau (`UNIQUE`). |
| T17 | Đổi trạng thái đơn hoặc duyệt khách sạn. Trigger lưu `old_data`, `new_data` và `actor_id` vào `audit_logs`. |
| T18 | Dùng vai trò `reporting_ro` đọc 03 view và thử đọc `users`/`partner_profiles`. Chỉ truy vấn view thành công. |

### 3. Kịch bản nghiệm thu và bảo vệ

- **Giao dịch đồng thời:** Hai phiên SQL song song tái hiện overbooking khi thiếu khóa và chứng minh còn đúng 1 đơn thành công sau khi bật khóa `FOR UPDATE` theo thứ tự `(room_type_id, stay_date)`.
- **Yêu cầu riêng DT07:** Đo tìm phòng bật/tắt Redis, trình diễn tìm lại ngay sau khi đặt phòng cuối, và demo 2 ca `EXCLUDE USING GiST` (chồng ngày bị chặn vs liền kề được nhận).
- **Hiệu năng và vận hành:** Báo cáo `EXPLAIN (ANALYZE, BUFFERS)` trước/sau chỉ mục cho ≥ 03 truy vấn; demo `backup.sh`/`restore.sh`; chạy sạch bằng `docker compose up`.
- **Tích hợp:** ≥ 06 nghiệp vụ qua Prisma ORM, gọi `sp_create_booking_hold` từ API, Swagger UI và toàn bộ 18 ca Testcontainers xanh.

## VIII. Kế hoạch và phân công

| Mốc | Đầu ra |
| --- | --- |
| M1 · Tuần 2 | Chốt phạm vi DT07 (3 tác nhân, 16 bảng, khóa 3 quy tắc nhiều phòng), use case, BR01–BR14 và kịch bản nghiệm thu. |
| M2 · Tuần 5 | Hoàn thành ERD, chuẩn hóa 3NF, từ điển dữ liệu, DDL và Prisma Migrate chạy được (gồm `btree_gist` + `EXCLUDE USING GiST`). |
| M3 · Tuần 7 | Hoàn thành 20 truy vấn, 03 view, 03 thủ tục, 02 hàm, 03 trigger, 06 chỉ mục, phân quyền 03 role và seed 10k/100k. |
| M4 · Theo lịch giảng viên công bố | Tích hợp ≥ 06 nghiệp vụ ORM + API gọi SP, hoàn thành 18 ca Testcontainers, đo chỉ mục, đo Redis và chạy `docker compose up` trên máy sạch. |
| Tuần 12 | Chốt báo cáo PDF, slide, video demo và gắn tag `final` cho repo. |
| Tuần 13 | Bảo vệ theo lịch môn (15 phút trình bày, 10 phút demo, 15 phút vấn đáp). |

| Thành viên | Phần việc chính |
| --- | --- |
| 1 | Trưởng nhóm, đặc tả yêu cầu, điều phối mốc, theo dõi thay đổi và tổng hợp báo cáo. |
| 2 | ERD, chuẩn hóa 3NF, từ điển dữ liệu, Prisma Migrate (`16 bảng` + `btree_gist`) và script seed. |
| 3 | Thủ tục, hàm, trigger, phân quyền 03 roles, sao lưu/phục hồi và kịch bản hai phiên SQL song song. |
| 4 | Express, Prisma ORM, các nghiệp vụ đặt phòng và giao diện React cho 03 vai trò. |
| 5 | Redis, 20 truy vấn và chỉ mục, Testcontainers (18 ca), Docker Compose và đo hiệu năng. |

## IX. Báo cáo cuối kỳ

| Chương | Nội dung |
| --- | --- |
| 1. Tổng quan | Bài toán, phạm vi DT07 (3 tác nhân, 16 bảng), mục tiêu và lý do chọn stack React, Express, Prisma, Redis, PostgreSQL. |
| 2. Phân tích yêu cầu | 03 tác nhân, 17 use case, luồng chính, 14 quy tắc nghiệp vụ (BR01–BR14) và ví dụ tính tiền đối chứng. |
| 3. Thiết kế CSDL | ERD 16 thực thể, phụ thuộc hàm, chuẩn hóa 3NF, thuyết minh snapshot/phi chuẩn hóa có kiểm soát và lược đồ vật lý. |
| 4. Cài đặt CSDL | Prisma Migrate + SQL tùy chỉnh, ràng buộc, view phân quyền, thủ tục, hàm, trigger, phân quyền 03 roles và phục hồi. |
| 5. Truy vấn và tối ưu | 20 truy vấn tiêu biểu, 06 chỉ mục và kết quả `EXPLAIN (ANALYZE, BUFFERS)` trước/sau. |
| 6. Giao dịch và đồng thời | Kịch bản lỗi overbooking/deadlock, khóa `FOR UPDATE` theo thứ tự `(room_type_id, stay_date)`, `EXCLUDE USING GiST` và kết quả kiểm chứng. |
| 7. Tích hợp ứng dụng | Ánh xạ Prisma ORM, Express API + Zod + Swagger, 18 ca Testcontainers, kết quả demo Redis và triển khai Docker Compose. |
| 8. Kết luận | Kết quả đạt được, hạn chế và hướng mở rộng. |

Báo cáo PDF 30–50 trang, Times New Roman cỡ 13, giãn dòng 1,3, lề trái 3 cm và các lề còn lại 2 cm. Phụ lục gồm từ điển dữ liệu 100% cột, bảng phân công và mục khai báo sử dụng AI nếu có.

## X. Sản phẩm nộp

1. **Repo mã nguồn gắn tag `final`.** Có `README.md` hướng dẫn chạy trong tối đa 5 lệnh và ghi phiên bản công nghệ, `CONTRIBUTING.md`, `docker-compose.yml` và `.env.example`. Lưu ERD nguồn, ảnh xuất, báo cáo và slide trong `docs/`. Prisma Migrate là nguồn quản lý phiên bản lược đồ chính; `database/` lưu tài liệu tham chiếu `programmability/`, `security/`, `queries.sql`, `seed/`, `performance/` và `backup/`. Lưu mã ứng dụng và bộ kiểm thử trong `app/` và `tests/`.
2. **Báo cáo PDF** theo mục IX.
3. **Slide bảo vệ** cho phần trình bày 15 phút.
4. **Video demo tối đa 7 phút**, ưu tiên luồng đặt nhiều phòng, kết quả thử đặt trùng (`FOR UPDATE` + `EXCLUDE USING GiST`) và kịch bản Redis.

**Tài liệu đối chiếu.** *Đồ án Cơ sở dữ liệu*, tài liệu hướng dẫn của học phần, các slide 08, 10–13, 15–17 và 20.
