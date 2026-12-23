# Chạy thật trên máy chủ tại Việt Nam

Hướng dẫn này dựng phần mềm trên một máy chủ riêng, có HTTPS, tự sao lưu mỗi đêm và tự báo khi hệ thống lỗi.

## 1. Chuẩn bị

| Cần có | Ghi chú |
| --- | --- |
| Máy chủ ảo tại Việt Nam | Ubuntu 24.04, 2 vCPU, 4 GB RAM, ổ từ 20 GB, có địa chỉ IP công khai |
| Tên miền | Ví dụ `wifi.donvi.vn`. Tạo bản ghi **A** trỏ về địa chỉ IP của máy chủ |
| Cổng mạng | Mở TCP 22, 80, 443 trong tường lửa ở trang quản lý của nhà cung cấp. Mở thêm UDP 1812, 1813 nếu dùng MikroTik, Aruba, Cisco, Ruckus, Cambium, Fortinet hoặc CoovaChilli; nên chỉ cho phép địa chỉ IP của các điểm WiFi |
| Tài khoản gửi thư (SMTP) | Để nhận cảnh báo và gửi báo cáo. Có thể bổ sung sau |

Cổng 80 bắt buộc phải mở: AP Ruijie có thể gọi máy chủ qua HTTP, và HTTPS cũng cần cổng này để xin chứng chỉ.

## 2. Cài đặt

Mở PowerShell trong thư mục có file `ma-nguon-gd1.zip`, thay `IP` bằng địa chỉ máy chủ:

```powershell
scp ma-nguon-gd1.zip root@IP:/root/
ssh root@IP
```

Trên máy chủ:

```sh
apt-get update && apt-get install -y unzip
unzip ma-nguon-gd1.zip
bash wifi-marketing/may-chu/wifi.sh cai-dat
```

Trình cài đặt hỏi tên miền, email, tài khoản gửi thư, rồi tự cài Docker, tạo khóa bí mật, chạy phần mềm và in mật khẩu của tài khoản `admin`.

Làm ngay sau khi cài:

1. Đăng nhập, đổi mật khẩu và bật đăng nhập hai lớp trong hộp Tài khoản.
2. Từ máy tính của bạn, tải file khóa về cất ở nơi an toàn: `scp root@IP:/root/wifi-marketing/.env .` **Mất file này thì không mở được bản sao lưu nào.** Không gửi file này cho ai và không để cùng chỗ với bản sao lưu.
3. Gửi thử một cảnh báo: `bash wifi-marketing/may-chu/wifi.sh thu-canh-bao`

## 3. Nối điểm phát WiFi

Máy chủ mới bắt đầu trống, không có dữ liệu mẫu.

1. Tạo đơn vị, địa điểm, Wifi Network loại Ruijie Cloud và khai báo AP.
2. Bấm **Hướng dẫn** ở Wifi Network để lấy địa chỉ cổng khách mới, rồi thay địa chỉ cũ trong Ruijie Cloud. Thêm tên miền mới vào Allowlist.
3. Dùng điện thoại kết nối thử, rồi bấm **Kiểm tra** ở Wifi Network để xem thiết bị đã gọi tới bước nào.

Tin OTP, tin chăm sóc khách và đăng nhập Google, Facebook, Zalo còn giả lập. Không bật các mục này cho khách thật.

### Tên miền riêng cho từng đơn vị

Vào **Cấu hình**, mục **Tên miền riêng**, nhập tên miền rồi tạo bản ghi CNAME theo hướng dẫn trên màn hình. Bấm **Kiểm tra**: máy chủ tự xin chứng chỉ HTTPS và chuyển cổng khách sang tên miền đó. Địa chỉ cũ vẫn chạy.

## 4. Lệnh thường dùng

Chạy trong `/root/wifi-marketing`, dạng `bash may-chu/wifi.sh LỆNH`:

| Lệnh | Việc |
| --- | --- |
| `trang-thai` | Xem phần mềm, lần sao lưu gần nhất, ổ đĩa |
| `sao-luu` | Sao lưu ngay |
| `khoi-phuc FILE` | Lấy lại dữ liệu từ một bản sao lưu |
| `cap-nhat FILE.zip` | Sao lưu, lên bản mới, tự quay về bản cũ nếu bản mới không chạy |
| `ap-dung` | Áp dụng thay đổi trong file `.env` |
| `thu-canh-bao` | Gửi thử một cảnh báo |

## 5. Sao lưu

Mỗi đêm lúc 2 giờ, phần mềm xuất toàn bộ dữ liệu, mã hóa, rồi **khôi phục thử chính file đó** trước khi ghi nhận là thành công. Bản sao lưu nằm trong thư mục `sao-luu`, giữ 30 bản gần nhất.

Các bản này nằm cùng ổ đĩa với phần mềm, nên cần thêm một bản ở nơi khác:

- Bật sao lưu hoặc snapshot tự động ở trang quản lý của nhà cung cấp máy chủ.
- Hoặc mỗi tuần bấm đúp `tai-sao-luu.bat` trên máy tính Windows để tải bản mới nhất về.

Dựng lại trên máy chủ khác: giải nén mã nguồn, chép file `.env` cũ vào `wifi-marketing/`, chạy `cai-dat`, chép file sao lưu vào `wifi-marketing/sao-luu/`, rồi chạy `khoi-phuc FILE`.

Sau khi khôi phục, dữ liệu trước đó được giữ trong cơ sở dữ liệu `wifi_truoc_khoi_phuc` cho tới lần khôi phục sau.

## 6. Cảnh báo

Mỗi phút hệ thống kiểm tra ứng dụng, cơ sở dữ liệu, HTTPS, đường HTTP cho thiết bị WiFi, ổ đĩa và sao lưu. Lỗi kéo dài khoảng 3 phút thì gửi cảnh báo, 6 giờ nhắc lại một lần, và báo khi đã ổn.

**Email:** khai `SMTP_URL`, `MAIL_FROM`, `ALERT_EMAILS` trong file `.env`, rồi chạy `ap-dung`. Nhiều người nhận thì cách nhau bằng dấu phẩy.

**Zalo** (tùy chọn): tạo một bot trên Zalo Bot Platform, điền `ZALO_BOT_TOKEN` vào `.env`, chạy `bash may-chu/wifi.sh zalo` và nhắn cho bot một tin. Chép dòng `ZALO_CHAT_IDS=` được in ra vào `.env`, rồi chạy `ap-dung`.

**Khi cả máy chủ dừng** thì cảnh báo trên cũng dừng. Hãy đăng ký thêm một dịch vụ theo dõi từ bên ngoài, ví dụ UptimeRobot, và cho nó mở địa chỉ `https://TÊN-MIỀN/healthz`.

## 7. Giới hạn

Phần mềm chạy một bản trên một máy chủ. Máy chủ dừng thì trang chào dừng theo, và khách mới có thể không vào được WiFi cho tới khi máy chủ chạy lại. Mức này hợp với chạy thử một điểm.
