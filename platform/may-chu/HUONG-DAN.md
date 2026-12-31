# Chạy trên máy chủ Ubuntu

Hướng dẫn này dựng phần mềm trên một máy chủ riêng, có HTTPS, tự sao lưu mỗi đêm và tự báo khi hệ thống lỗi.

## 1. Chuẩn bị

| Cần có | Ghi chú |
| --- | --- |
| Máy chủ ảo | Ubuntu 24.04, 2 vCPU, 2 GB RAM trở lên (chạy thật nên 4 GB), ổ từ 20 GB, có địa chỉ IP công khai. Dữ liệu khách thật phải đặt tại Việt Nam |
| Tên miền | Ví dụ `wifi.donvi.vn`. Tạo bản ghi **A** trỏ về địa chỉ IP của máy chủ. Chưa có thì trình cài đặt dùng địa chỉ tạm theo IP, dạng `1-2-3-4.sslip.io` |
| Cổng mạng | Mở TCP 80, 443 cho mọi nơi; TCP 22 chỉ cho địa chỉ IP của bạn. Mở thêm UDP 1812, 1813 nếu dùng MikroTik, Aruba, Cisco, Ruckus, Cambium, Fortinet hoặc CoovaChilli; nên chỉ cho phép địa chỉ IP của các điểm WiFi |
| Tài khoản gửi thư (SMTP) | Để nhận cảnh báo và gửi báo cáo. Có thể bổ sung sau |

Cổng 80 bắt buộc phải mở: AP Ruijie chỉ gọi máy chủ qua HTTP, và HTTPS cũng cần cổng này để xin chứng chỉ.

### Máy chủ trên AWS

| Mục | Chạy thử, gói miễn phí | Chạy thật, dữ liệu tại Việt Nam |
| --- | --- | --- |
| Vùng | Vùng AWS gán cho tài khoản, ví dụ Mumbai (`ap-south-1`); gói miễn phí không đổi được | Khu Hà Nội (`ap-southeast-1-han-1a`), bật ở Regions and Zones, tab Local Zones, rồi tạo mạng con trong khu này |
| Loại máy | `t3.small` | `c7i.large` |
| Hệ điều hành | Ubuntu Server 24.04 LTS, 64-bit (x86) | Như bên |
| Ổ đĩa | 30 GB, gp3 | 30 GB, gp3 |
| Địa chỉ IP | Elastic IP | Elastic IP, Network border group `ap-southeast-1-han-1` |

Mở cổng trong **Security Group** của máy. Gắn Elastic IP **trước** khi cài, vì địa chỉ IP tự cấp sẽ đổi khi tắt rồi bật lại máy.

## 2. Cài đặt

**Tự tạo máy AWS và cài luôn, không cần file khóa:** đăng nhập AWS, bấm biểu tượng CloudShell (`>_`) ở thanh trên cùng, dán lệnh dưới đây rồi gõ `TAO` khi được hỏi. Muốn chạy lệnh khác của `wifi.sh` trên máy đó thì thêm tên lệnh vào cuối, ví dụ `trang-thai`; `mat-khau` để xem mật khẩu `admin` lúc mới cài. Cách này cần kho mã trên GitHub đang công khai.

```sh
bash <(curl -fsSL https://raw.githubusercontent.com/phuockawaill/vnpt-wifi-marketing/main/platform/may-chu/aws.sh)
```

**Từ Windows, máy chủ AWS:** bấm đúp `dua-len-aws.bat` đặt cạnh `ma-nguon-gd1.zip`, nhập địa chỉ IP rồi kéo file khóa `.pem` vào cửa sổ.

**Cách khác:** mở PowerShell trong thư mục có file `ma-nguon-gd1.zip`, thay `IP` bằng địa chỉ máy chủ. Máy chủ không phải AWS thường dùng `root` thay cho `ubuntu` và không cần `-i khoa.pem`.

```powershell
scp -i khoa.pem ma-nguon-gd1.zip ubuntu@IP:
ssh -i khoa.pem ubuntu@IP
```

Trên máy chủ:

```sh
sudo apt-get update && sudo apt-get install -y unzip
unzip ma-nguon-gd1.zip
bash wifi-marketing/may-chu/wifi.sh cai-dat
```

Trình cài đặt hỏi tên miền, email, tài khoản gửi thư, rồi tự cài Docker, tạo khóa bí mật, chạy phần mềm và in mật khẩu của tài khoản `admin`.

Làm ngay sau khi cài:

1. Đăng nhập, đổi mật khẩu và bật đăng nhập hai lớp trong hộp Tài khoản.
2. Từ máy tính của bạn, tải file khóa về cất ở nơi an toàn: `ssh -i khoa.pem ubuntu@IP "sudo cat wifi-marketing/.env" > khoa-wifi-marketing.env` **Mất file này thì không mở được bản sao lưu nào.** Không gửi file này cho ai và không để cùng chỗ với bản sao lưu.
3. Gửi thử một cảnh báo: `bash wifi-marketing/may-chu/wifi.sh thu-canh-bao`

### Chuyển dữ liệu từ bản trên Render

Máy chủ mới bắt đầu trống. Muốn mang dữ liệu đang có trên Render sang:

```sh
bash wifi-marketing/may-chu/wifi.sh chuyen-render
```

Lệnh hỏi hai mục, lấy trên Render: **External Database URL** của cơ sở dữ liệu và **MASTER_KEY** trong mục Environment của dịch vụ. Nó thử mở dữ liệu bằng khóa đó trước, sai thì dừng và không đổi gì. Chuyển xong thì đăng nhập bằng tài khoản đang dùng trên Render, và tải lại file `.env`.

Chuyển lúc không có khách, vì dữ liệu phát sinh trên Render sau đó không tự sang. Các tài khoản mẫu `demo` cũng được chép sang; không dùng nữa thì khóa trong mục Người dùng.

### Đổi tên miền

Trỏ tên miền về máy chủ, sửa dòng `DOMAIN` trong file `.env` (`sudo nano wifi-marketing/.env`), rồi chạy `ap-dung`. Sau đó đổi địa chỉ cổng khách trong Ruijie Cloud.

## 3. Nối điểm phát WiFi

1. Tạo đơn vị, địa điểm, Wifi Network loại Ruijie Cloud và khai báo AP.
2. Bấm **Hướng dẫn** ở Wifi Network để lấy địa chỉ cổng khách mới, rồi thay địa chỉ cũ trong Ruijie Cloud. Thêm tên miền mới vào Allowlist.
3. Dùng điện thoại kết nối thử, rồi bấm **Kiểm tra** ở Wifi Network để xem thiết bị đã gọi tới bước nào.

Tin OTP, tin chăm sóc khách và đăng nhập Google, Facebook, Zalo còn giả lập. Không bật các mục này cho khách thật.

### Tên miền riêng cho từng đơn vị

Vào **Cấu hình**, mục **Tên miền riêng**, nhập tên miền rồi tạo bản ghi CNAME theo hướng dẫn trên màn hình. Bấm **Kiểm tra**: máy chủ tự xin chứng chỉ HTTPS và chuyển cổng khách sang tên miền đó. Địa chỉ cũ vẫn chạy.

## 4. Lệnh thường dùng

Chạy trong thư mục `wifi-marketing`, dạng `bash may-chu/wifi.sh LỆNH`:

| Lệnh | Việc |
| --- | --- |
| `trang-thai` | Xem phần mềm, lần sao lưu gần nhất, ổ đĩa |
| `sao-luu` | Sao lưu ngay |
| `chuyen-render` | Chép dữ liệu từ bản trên Render sang |
| `khoi-phuc FILE` | Lấy lại dữ liệu từ một bản sao lưu |
| `cap-nhat FILE.zip` | Sao lưu, lên bản mới, tự quay về bản cũ nếu bản mới không chạy |
| `tu-cap-nhat bat` | Tự lên bản mới khi nhánh `main` trên GitHub thay đổi; `tat` để tắt, `ngay` để làm ngay |
| `khoa-tai` | Hiện khóa để máy tính của bạn tự tải bản sao lưu; `khoa-tai moi` để đổi khóa |
| `ap-dung` | Áp dụng thay đổi trong file `.env` |
| `thu-canh-bao` | Gửi thử một cảnh báo |

### Tự cập nhật từ GitHub

Bật một lần bằng `bash may-chu/wifi.sh tu-cap-nhat bat`. Máy chủ hỏi GitHub 5 phút một lần. Khi nhánh `main` có bản mới, máy chủ tự sao lưu, dựng bản mới rồi thay bản cũ; khách bị gián đoạn vài giây lúc thay. Bản mới không chạy được thì máy chủ quay về bản cũ, gửi cảnh báo, và đợi lần gộp sau.

- Xem kết quả: `trang-thai`. Xem chi tiết: `sudo journalctl -u wifi-tu-cap-nhat -n 100`.
- **Ai gộp được vào `main` thì đưa được mã lên máy chủ**, nên hãy bật xác thực hai lớp cho tài khoản GitHub.
- Cách này cần kho mã đang công khai. Chuyển kho sang riêng tư thì tự cập nhật ngừng và có cảnh báo sau 24 giờ.
- Quay về bản cũ chỉ đổi phần mềm, không đổi dữ liệu. Cần lấy lại dữ liệu trước lúc cập nhật thì dùng `khoi-phuc`.

## 5. Sao lưu

Mỗi đêm lúc 2 giờ, phần mềm xuất toàn bộ dữ liệu, mã hóa, rồi **khôi phục thử chính file đó** trước khi ghi nhận là thành công. Bản sao lưu nằm trong thư mục `sao-luu`, giữ 30 bản gần nhất.

Các bản này nằm cùng ổ đĩa với phần mềm, nên cần thêm một bản ở nơi khác:

- Bật sao lưu hoặc snapshot tự động ở trang quản lý của nhà cung cấp máy chủ.
- Cho máy tính Windows tự tải về mỗi ngày: chạy `khoa-tai` trên máy chủ để lấy khóa tải, đặt `tai-sao-luu.bat` và `tai-sao-luu.ps1` cùng thư mục, bấm đúp file `.bat` rồi dán tên miền và khóa tải. Từ đó 9 giờ mỗi ngày máy tự tải bản mới nhất vào `sao-luu-may-chu`, giữ 30 bản. Máy tắt lúc 9 giờ thì tải khi mở lại.

**File khóa khôi phục là file `.env`** (gồm `BACKUP_PASSWORD` để mở bản sao lưu và `MASTER_KEY` để đọc dữ liệu khách). Trên AWS, chạy `bash aws.sh tai-env` trong CloudShell rồi tải file về. Cất ở nơi khác với bản sao lưu: ai có cả hai thì đọc được dữ liệu khách.

Dựng lại trên máy chủ khác: giải nén mã nguồn, chép file `.env` cũ vào `wifi-marketing/`, chạy `cai-dat`, chép file sao lưu vào `wifi-marketing/sao-luu/`, rồi chạy `khoi-phuc FILE`.

Sau khi khôi phục, dữ liệu trước đó được giữ trong cơ sở dữ liệu `wifi_truoc_khoi_phuc` cho tới lần khôi phục sau.

## 6. Cảnh báo

Mỗi phút hệ thống kiểm tra ứng dụng, cơ sở dữ liệu, HTTPS, đường HTTP cho thiết bị WiFi, ổ đĩa, sao lưu và tự cập nhật. Lỗi kéo dài khoảng 3 phút thì gửi cảnh báo, 6 giờ nhắc lại một lần, và báo khi đã ổn.

**Email:** khai `SMTP_URL`, `MAIL_FROM`, `ALERT_EMAILS` trong file `.env`, rồi chạy `ap-dung`. Nhiều người nhận thì cách nhau bằng dấu phẩy.

**Zalo** (tùy chọn): tạo một bot trên Zalo Bot Platform, điền `ZALO_BOT_TOKEN` vào `.env`, chạy `bash may-chu/wifi.sh zalo` và nhắn cho bot một tin. Chép dòng `ZALO_CHAT_IDS=` được in ra vào `.env`, rồi chạy `ap-dung`.

**Khi cả máy chủ dừng** thì cảnh báo trên cũng dừng. Hãy đăng ký thêm một dịch vụ theo dõi từ bên ngoài, ví dụ UptimeRobot, và cho nó mở địa chỉ `https://TÊN-MIỀN/healthz`.

## 7. Giới hạn

Phần mềm chạy một bản trên một máy chủ. Máy chủ dừng thì trang chào dừng theo, và khách mới có thể không vào được WiFi cho tới khi máy chủ chạy lại. Mức này hợp với chạy thử một điểm.
