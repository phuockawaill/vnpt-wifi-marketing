# WiFi Marketing Platform

Nền tảng WiFi Marketing nhiều đơn vị, viết theo tài liệu SRS. Đây là phần lõi của giai đoạn 1, độc lập với bản cũ trong cùng kho mã.

## Chạy thử

Cần cài [Docker Desktop](https://www.docker.com/products/docker-desktop/). Mở PowerShell trong thư mục này rồi chạy lần lượt:

```powershell
docker run --rm -v "${PWD}:/w" -w /w node:24-alpine node scripts/make-env.mjs
docker compose up -d --build
docker compose exec app node dist/demo-data.js
```

- Lệnh thứ nhất tạo file `.env` và in mật khẩu của tài khoản `admin`. File này chứa khóa bí mật, không đưa lên GitHub.
- Lệnh thứ ba nạp dữ liệu giả để xem thử và in mật khẩu của tài khoản `demo`. Bỏ qua lệnh này nếu muốn hệ thống trống.

Sau đó mở:

- Trang quản trị: http://localhost:8080/admin/
- Trang chào khách (khi đã nạp dữ liệu giả): http://localhost:8080/p/demo?client_mac=02:00:00:00:00:01&ap_mac=02:00:5e:00:00:01

Dừng bằng `docker compose down`. Dữ liệu vẫn còn cho lần chạy sau.

## Đã có

- Đơn vị thuê tách biệt dữ liệu ngay trong cơ sở dữ liệu (Row-Level Security), license theo số AP.
- Đăng nhập, khóa tạm khi sai 5 lần, quên mật khẩu, bốn vai trò, nhật ký không sửa xóa được.
- Wifi Network, địa điểm, AP, nhập AP từ Excel hoặc CSV, xuất Excel.
- Trang chào khách tiếng Việt và tiếng Anh, kết nối một chạm, vẫn hiện khi cơ sở dữ liệu tạm ngừng.
- Trang tổng quan theo ngày, giờ, địa điểm và hệ điều hành.

## Chưa có

- Kết nối thiết bị thật. Hiện chỉ có thiết bị giả lập; UniFi, MikroTik và Ruijie là đợt tiếp theo. Mỗi hãng là một file trong `apps/api/src/adapters`.
- Chiến dịch quảng cáo, voucher, OTP, SMS, Zalo (giai đoạn 2 trở đi).
- Redis, ClickHouse, tài liệu OpenAPI, giao diện quản trị tiếng Anh.

## Cấu hình

Xem `.env.example`. Khi chạy thật:

- `PUBLIC_URL` phải là địa chỉ HTTPS mà điện thoại khách mở được.
- `TRUST_PROXY` là số lớp proxy đứng trước, ví dụ 1 khi có Nginx. Sai số này thì giới hạn truy cập tính nhầm IP.
- Sao lưu `MASTER_KEY`. Mất khóa này thì không giải mã được mật khẩu thiết bị đã lưu.
- Chưa có `SMTP_URL` thì thư quên mật khẩu chỉ được ghi vào nhật ký máy chủ.
- Chỉ chạy một bản sao của ứng dụng, vì bộ đếm giới hạn truy cập nằm trong bộ nhớ.

SRS (NFR-PDP-06) yêu cầu dữ liệu khách đặt tại Việt Nam, nên máy chủ nước ngoài chỉ dùng để xem thử với dữ liệu giả.

## Bản xem thử trên Render

Cấu hình nằm ở nhánh `render-xem-thu`: [mở trang tạo dịch vụ](https://render.com/deploy?repo=https://github.com/phuockawaill/vnpt-wifi-marketing/tree/render-xem-thu). Sau khi chạy, xem mật khẩu ở mục Environment của dịch vụ `wifi-marketing-moi`: `DEMO_PASSWORD` cho tài khoản `demo`, `INITIAL_ADMIN_PASSWORD` cho tài khoản `admin`.

Gói miễn phí cho dịch vụ ngủ sau 15 phút không có người mở, cơ sở dữ liệu hết hạn sau 30 ngày, và mỗi tài khoản chỉ có một cơ sở dữ liệu miễn phí.

## Sao lưu và khôi phục

Trên Windows, mở Docker Desktop rồi bấm đúp `sao-luu.bat`. Bản sao lưu nằm trong thư mục `sao-luu`, mỗi lần một file `.sql` đủ cấu trúc và dữ liệu.

Khôi phục vào một cơ sở dữ liệu **trống**:

```powershell
docker run --rm -v "${PWD}/sao-luu:/in" postgres:alpine psql -1 -v ON_ERROR_STOP=1 -f /in/ten-file.sql "<URL cơ sở dữ liệu>"
```

Ứng dụng phải dùng đúng `MASTER_KEY` của bản đã sao lưu. Hãy cất khóa này ở nơi khác với file sao lưu.

## Phát triển

Cần Node.js 22.12 trở lên và PostgreSQL 16. Tài khoản cơ sở dữ liệu không được là superuser.

```sh
npm ci
npm run build
npm start      # cần các biến trong .env.example
```

Kiểm thử cần một cơ sở dữ liệu riêng có chữ `test` trong tên. **Toàn bộ dữ liệu trong đó sẽ bị xóa.**

```sh
TEST_DATABASE_URL=postgresql://wifi:mat-khau@localhost:5432/wifi_test \
TEST_SUPERUSER_URL=postgresql://postgres:mat-khau@localhost:5432/postgres npm test
```
