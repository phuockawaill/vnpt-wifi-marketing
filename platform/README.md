# WiFi Marketing Platform

Nền tảng WiFi Marketing nhiều đơn vị, viết theo tài liệu SRS. Gồm giai đoạn 1 (nền tảng, kết nối) và phần chính của giai đoạn 2, 3 (quảng cáo, khách, voucher).

## Chạy thử

Cần cài [Docker Desktop](https://www.docker.com/products/docker-desktop/). Mở PowerShell trong thư mục này rồi chạy lần lượt:

```powershell
docker run --rm -v "${PWD}:/w" -w /w node:24-alpine node scripts/make-env.mjs
docker compose up -d --build
docker compose exec app node dist/demo-data.js
```

- Lệnh thứ nhất tạo file `.env` và in mật khẩu của tài khoản `admin`. File này chứa khóa bí mật, không đưa lên GitHub.
- Lệnh thứ ba nạp dữ liệu giả để xem thử và in mật khẩu của các tài khoản mẫu. Bỏ qua lệnh này nếu muốn hệ thống trống.

Sau đó mở:

- Trang quản trị: http://localhost:8080/admin/
- Trang chào khách (khi đã nạp dữ liệu giả): http://localhost:8080/p/demo?client_mac=02:00:00:00:00:01&ap_mac=02:00:5e:00:00:01

Dừng bằng `docker compose down`. Dữ liệu vẫn còn cho lần chạy sau.

## Đã có

- Đơn vị thuê tách biệt dữ liệu ngay trong cơ sở dữ liệu (Row-Level Security), license theo số AP.
- Đăng nhập, đăng nhập hai lớp bằng ứng dụng xác thực (tùy chọn theo tài khoản, có mã dự phòng), khóa tạm khi sai 5 lần, quên mật khẩu, vai trò và nhóm quyền, nhật ký không sửa xóa được.
- Hai mảng việc, đổi ở mục Tài khoản cuối thanh bên: Quản trị và Vận hành khai thác. Với tài khoản nền tảng, Quản trị là khu hệ thống, Vận hành khai thác là đơn vị đang chọn. Với quản trị đơn vị, Quản trị là người dùng, nhóm quyền, cấu hình, kết nối phần mềm, nhật ký; phần còn lại là Vận hành khai thác.
- Hai khu tách biệt về quyền: Hệ thống (đơn vị, license, tài khoản hệ thống, nhật ký hệ thống) và Đơn vị (việc bên trong một đơn vị). Máy chủ xét quyền theo khu ở từng yêu cầu; mỗi lần người của hệ thống vào một đơn vị được ghi vào nhật ký của đơn vị đó.
- Nhóm quyền cho vai trò Nhân viên: bảy nhóm có sẵn trong đơn vị (Vận hành khai thác, Vận hành, Khai thác, Chăm sóc khách, Duyệt nội dung, Kế toán, Chỉ xem), hai nhóm hệ thống, và nhóm tự tạo với từng mục Không, Xem hoặc Làm. Một người có thể ở nhiều nhóm. Nhân viên hệ thống được giao một số hoặc mọi đơn vị và tự chuyển qua lại. Quản lý tài khoản và nhóm quyền chỉ dành cho Super Admin và quản trị đơn vị.
- Wifi Network, AP xếp theo khu vực (xã, phường) rồi điểm phát (địa điểm). Thêm AP thì chọn hoặc tạo luôn khu vực và điểm phát. Mỗi AP có tọa độ riêng, hiện trên bản đồ khi phóng gần. Nhập AP từ Excel hoặc CSV, xuất Excel.
- Trang quảng cáo dựng theo khối (văn bản, ảnh, slide, video, đếm ngược, liên kết, khảo sát, OTP, voucher), xem trước, phiên bản, gửi duyệt và duyệt. Có khối mã HTML, CSS, JavaScript tự viết, chạy trong khung cách ly (`public/code.html`): không gọi ra ngoài, không đọc được phiên đăng nhập.
- Kết quả khảo sát: số tổng hợp, từng phiếu, xuất Excel không kèm số điện thoại và email.
- Chiến dịch theo nơi, ngày, khung giờ, đối tượng, chỉ tiêu lượt bấm, tần suất và mức ưu tiên. Thay đổi có hiệu lực ngay ở cổng khách.
- Voucher: tạo lô, in phiếu kèm mã QR vào WiFi, thu hồi, giới hạn thiết bị và địa điểm.
- Khách: hồ sơ từ khảo sát và OTP, số điện thoại và email được mã hóa, xuất Excel có lý do, khách tự xem, rút đồng ý và xóa dữ liệu, tự xóa khi quá hạn lưu.
- Trang chào khách tiếng Việt và tiếng Anh, vẫn cho kết nối khi phần quảng cáo hoặc cơ sở dữ liệu gặp lỗi.
- Một chiến dịch có tối đa 20 nội dung, mỗi nội dung một kiểu (bấm để kết nối, xác thực SMS, thuê bao Vinaphone, phiếu khảo sát, mạng xã hội, voucher), có ngày, khung giờ và điểm WiFi riêng, tạo ngay trong biểu mẫu chiến dịch. Nội dung trùng cả giờ và nơi thì luân phiên theo tỉ trọng. Không có nội dung nào cho lúc đó hay nơi đó thì nhường chiến dịch khác. Thử nghiệm A/B chỉ dùng khi các nội dung chạy cùng giờ và cùng nơi.
- Miễn phí cho thuê bao Vinaphone: chỉ gửi mã cho đầu số 081 đến 085, 088, 091, 094. Thuê bao đã chuyển mạng giữ số được tính theo đầu số cũ; muốn chắc chắn cần dịch vụ tra cứu của nhà mạng, thay ở `carriers.ts`.
- Nút "Vì sao chưa hiện?" ở từng chiến dịch: nêu lý do khách chưa thấy (bản nháp, lịch, KPI, trang chưa duyệt, địa điểm chưa có AP, chiến dịch ưu tiên cao hơn, đối tượng, license) theo đúng quy tắc của cổng khách, kèm chỗ sửa.
- Thêm Wifi Network thì chọn hãng là hiện luôn hướng dẫn cài trên thiết bị với địa chỉ cổng khách thật. Chiến dịch chọn chạy ở những mạng WiFi nào, đặt giờ và mục tiêu riêng ở từng mạng (thời gian, lượt truy cập, khách để lại số điện thoại, phiếu khảo sát). Đạt mục tiêu thì dừng ở mạng đó hoặc chỉ báo ở "Cần chú ý". Nhiều khách vào cùng lúc có thể làm vượt mục tiêu một ít.
- Một AP phát nhiều sóng: khai báo các SSID ở Wifi Network (khách, VIP, nội bộ), mỗi sóng có thời gian, tốc độ, dung lượng riêng; sóng nội bộ không hiện quảng cáo. Chiến dịch chọn được sóng, hoặc chọn thẳng một số AP; ở AP chọn thẳng nó đứng trên mọi chiến dịch khác. Chiến dịch cũng đặt được giới hạn phiên riêng. Thứ tự áp dụng: chiến dịch, sóng, địa điểm, Wifi Network. MikroTik và Meraki không gửi tên sóng nên mỗi sóng phải là một Wifi Network.
- Trang đầu của mỗi mảng, tự làm mới 30 giây một lần, xem theo hôm nay, 7 ngày, 30 ngày và so với cùng thời gian của kỳ trước. Quản trị: mọi đơn vị, AP, license, hãng thiết bị, tình trạng máy chủ. Vận hành khai thác: lượt kết nối, khách, AP, chiến dịch đang chạy, điểm phát đông khách, khách vừa kết nối, doanh thu; mục nào thiếu quyền thì không hiện. Bộ lọc và xuất Excel nằm ở Báo cáo chi tiết.
- Sự cố điểm phát: kiểm tra 5 phút một lần, tự mở khi thiết bị điều khiển báo AP mất kết nối quá 10 phút, khi AP đã từng có khách mà quá 24 giờ không ai vào, hoặc khi thiết bị điều khiển hỏng ba lần kiểm tra liên tiếp. Giao người xử lý, ghi chú, chỉ đường, tự đóng khi hết lỗi. Lỗi cũ mà người dùng đã đóng thì không mở lại. Chủ địa điểm báo được sự cố ở nơi của mình. Thư báo cần `SMTP_URL`.
- Chạy, tạm dừng, đổi ngày kết thúc nhiều chiến dịch cùng lúc. Tìm nhanh (Ctrl K) mục menu, chiến dịch, trang, địa điểm, AP, Wifi Network, đơn, voucher từ mọi trang, theo quyền của người dùng; không tìm trong hồ sơ khách.
- Báo cáo kết nối và quảng cáo (xem, bấm, CTR), theo giờ, địa điểm, chiến dịch, cách kết nối; xuất Excel.
- Kết nối AP Ruijie quản lý bằng Ruijie Cloud theo chuẩn WiFiDog (viết theo RG-AP720-L): thời gian phiên, dung lượng, ngắt khách khi hết hạn. Tốc độ đặt trên Ruijie Cloud. Chưa thử trên thiết bị thật.
- Chọn hãng thiết bị khi thêm Wifi Network, mỗi hãng ghi rõ đã thử tới đâu:

  | Hãng | Cách mở mạng | Phần mềm đặt được | Đã thử |
  | --- | --- | --- | --- |
  | Ruijie Cloud | WiFiDog | thời gian, dung lượng | AP thật đã nhận cấu hình, chưa có điện thoại nào thử |
  | UniFi | API, gọi thẳng hoặc qua đám mây UniFi | thời gian, tốc độ, dung lượng | giả lập |
  | TP-Link Omada | API hotspot | thời gian, tốc độ, dung lượng (bản cũ chỉ thời gian) | giả lập |
  | Cisco Meraki | click-through | thời gian | giả lập |
  | MikroTik | RADIUS, hoặc API RouterOS 7 (không đặt được tốc độ) | thời gian, tốc độ, dung lượng | giả lập |
  | CoovaChilli, OpenWrt | RADIUS | thời gian, tốc độ, dung lượng | giả lập |
  | Aruba, Cisco Catalyst 9800, Ruckus, Cambium, Fortinet | RADIUS | thời gian | giả lập |
  | Grandstream | RADIUS | thời gian, tốc độ | giả lập |
  | Router chuẩn WiFiDog | WiFiDog | thời gian, dung lượng | giả lập |

  "Giả lập" là thử với máy giả viết theo tài liệu của hãng. RADIUS được thử bằng `radclient` của FreeRADIUS.
- Trang Sẵn sàng vận hành: nêu điều còn thiếu của máy chủ và từng Wifi Network, có nút chạy thử trọn đường của một khách mà không ghi vào báo cáo.
- AP chuẩn WiFiDog báo sống mỗi phút; im quá 10 phút thì tự mở sự cố. Thời gian và dung lượng do thiết bị báo được lưu 90 ngày, không kèm thông tin khách.
- Máy chủ RADIUS đi kèm (xác thực và accounting, PAP và CHAP), mỗi mạng một khóa chung riêng. Bật bằng `RADIUS_PORT`; không chạy được trên Render vì ở đó chỉ có HTTP.
- UniFi, Meraki: lấy danh sách AP từ thiết bị điều khiển. UniFi, Omada, Meraki, MikroTik (API): kiểm tra kết nối 5 phút một lần, hỏng ba lần liên tiếp thì báo ở mục Cần chú ý.
- Liên kết công khai có hạn: xem trước trang quảng cáo (7 ngày), số liệu tổng hợp của chiến dịch (30 ngày), thu hồi được.
- Nhóm khách đã lưu: một bộ điều kiện dùng để lọc, xuất danh sách và nhắm chiến dịch.
- Báo cáo tuần, tháng gửi qua email cho từng người theo đúng phạm vi họ được xem, kèm file Excel (cần `SMTP_URL`).
- Kết nối phần mềm khác: khóa API có giới hạn quyền, webhook ký HMAC-SHA256 (khách chia sẻ thông tin, voucher được dùng, chiến dịch đạt KPI) có gửi lại khi lỗi. Hướng dẫn nằm trong trang Kết nối phần mềm.
- Khách vào WiFi bằng Google, Facebook, Zalo (đang giả lập, xem dưới): đồng ý trước khi đăng nhập, gộp hồ sơ theo tài khoản, tự xem và xóa dữ liệu bằng chính tài khoản đó.
- Gửi tin SMS, Zalo cho khách theo nhóm (đang giả lập): chỉ tới khách còn đồng ý nhận ưu đãi, nhãn [QC], liên kết từ chối, từ 7 đến 22 giờ, tối đa 3 tin mỗi khách trong 24 giờ theo Nghị định 91/2020/NĐ-CP, hẹn giờ, hủy, xem kết quả từng người.
- Thử nghiệm A/B giữa các trang của một chiến dịch: mỗi thiết bị chỉ thấy một trang, giữ nguyên tỉ lệ hoặc tự dồn cho trang có tỉ lệ bấm cao hơn. Mỗi trang cần 100 thiết bị xem thì mới kết luận hay dồn; chế độ tự dồn luôn giữ 10% khách chia đều. Chọn trang tốt hơn bằng một nút.
- Pixel của bên thứ ba cho từng chiến dịch (lượt xem, lượt bấm; biến `{campaign_id}`, `{location_id}`, `{ts}`). Để trống là tắt. Chỉ gọi khi khách đánh dấu cho phép đúng đối tác đó (Điều 28 Luật Bảo vệ dữ liệu cá nhân 2025), lưu bằng chứng, bỏ dấu là rút lại. Pixel chạy từ trình duyệt của khách, thường tới nơi sau khi đã có mạng; muốn đếm lượt xem trước khi kết nối thì thêm tên miền của đối tác vào danh sách cho phép của thiết bị WiFi. Với thiết bị nhận form đăng nhập từ trình duyệt thì bắt buộc phải thêm. Đối tác ở nước ngoài: bộ phận pháp chế cần xem nghĩa vụ khi chuyển dữ liệu xuyên biên giới.
- Thư viện mẫu trang chào theo ngành (cà phê, khách sạn, bệnh viện, cơ quan nhà nước, cửa hàng, trường học, du lịch, làm đẹp). Nút "Xem trên điện thoại" hiện mã QR mở trang đang soạn, có hạn 7 ngày.
- Thương hiệu từng đơn vị: tên, logo, màu chính hiện ở trang chào, trang dữ liệu của khách và trang quản trị.
- Tên miền riêng cho cổng khách của từng đơn vị (Cấu hình). Chỉ dùng sau khi phần mềm tự mở thử tên miền và thấy đúng máy chủ này; kiểm lại mỗi giờ, hỏng thì báo ở Cần chú ý. Bộ cài máy chủ tự xin chứng chỉ; trên Render phải thêm tên miền trong Custom Domains trước.
- Khách hàng quảng cáo: hồ sơ bên đặt quảng cáo, gán vào chiến dịch và đơn. Tạo đơn từ chiến dịch, hoặc tạo chiến dịch từ dòng của đơn. Chiến dịch gắn với đơn luôn đứng tên khách hàng của đơn đó.
- Bán quảng cáo: gói quảng cáo, báo giá in được hoặc lưu PDF, chốt đơn, ghi thu tiền. Ba cách tính tiền: theo 1.000 lượt xem, theo lượt bấm, trọn gói. Giấy in từ phần mềm không thay cho hóa đơn.
- Đối soát theo kỳ: doanh thu tính trên số đã chạy của đơn đã chốt (chưa gồm thuế, không tính quá số đã bán; trọn gói tính theo số ngày đã qua, kể cả ngày tạm dừng), chia về địa điểm theo nơi khách xem hoặc bấm, rồi nhân tỉ lệ của chủ địa điểm. Đổi tỉ lệ thì kỳ cũ tính lại, nên xuất Excel khi chốt kỳ.
- Trang riêng cho nhà quảng cáo (tiến độ chiến dịch, đơn và số tiền còn phải trả) và chủ địa điểm (tình trạng WiFi, lượt kết nối, phần doanh thu được hưởng). Mỗi người chỉ thấy phần của mình.
- Bản đồ điểm WiFi kèm tình trạng AP, chọn tọa độ ngay trên bản đồ. Có viền tỉnh Đắk Lắk và 102 phường, xã từ 01/07/2025 (`apps/api/public/dak-lak.json`, giấy phép MIT). Đặt `GOOGLE_MAPS_KEY` thì dùng nền Google Maps, khóa hỏng thì tự về nền dự phòng. Không có khóa thì ảnh nền lấy từ OpenStreetMap, chỉ hợp cho lượng truy cập nhỏ; đổi nhà cung cấp bằng `MAP_TILES`, `MAP_CREDIT`, `MAP_CREDIT_URL`.
- Báo cáo Khách quay lại: khách mới và khách quay lại theo ngày, số ngày ghé, tỉ lệ quay lại trong 30 ngày, giờ cao điểm. Đếm theo điện thoại, nên máy đổi địa chỉ mạng ngẫu nhiên bị tính là khách mới.
- Tin tự động (đang giả lập như mọi tin khác): chúc sinh nhật mỗi năm một lần, mời khách vắng mặt quá số ngày đã chọn, mỗi lần vắng một tin. Chạy sau 9 giờ sáng, theo cùng giới hạn với tin gửi tay. Ngày sinh chỉ hỏi ngày và tháng, khách không bắt buộc trả lời.
- Mục Cần chú ý ở trang tổng quan; xem và đổi ưu tiên chiến dịch theo địa điểm.

## Đang giả lập

- Thiết bị WiFi: có một thiết bị giả lập để chạy thử. Cách nối các hãng nằm trong `apps/api/src/adapters`.
- Google, Facebook, Zalo: khách tự gõ tên trên một trang thử, không qua tài khoản thật, nên ai cũng nhận là người khác được. Nối thật là thêm một mục vào `apps/api/src/social-providers.ts`, cần ứng dụng đăng ký với từng nhà cung cấp và mở các tên miền của họ trong danh sách cho phép của thiết bị WiFi.
- Tin chăm sóc khách: chạy đủ các bước nhưng không tin nào tới khách. Trước khi gửi thật cần tên định danh (brandname) và cách từ chối bằng tin nhắn trả lời theo yêu cầu của nhà cung cấp.
- Tin OTP: mã hiện ngay trên màn hình, không gửi SMS hay Zalo thật. Nhà cung cấp mới được thêm vào `apps/api/src/messaging.ts`. Không bật kênh giả lập cho khách thật, vì ai cũng đọc được mã.

## Chưa có

- Trang quảng cáo HTML tải lên.
- API quản lý của Ruijie Cloud đã viết xong phần lấy danh sách AP và trạng thái, nhưng chưa gọi thử bằng App ID thật. App ID do Ruijie cấp, xin qua service_rj@ruijienetworks.com.
- Ngắt phiên đang chạy khi thu hồi voucher hoặc hết dung lượng.
- Redis, ClickHouse, tài liệu OpenAPI, giao diện quản trị tiếng Anh.

## Khác với SRS

- Cách xác thực lấy từ các khối trên trang quảng cáo, không chọn riêng.
- Ảnh và video lưu trong cơ sở dữ liệu. Ảnh được nén thành WebP; video giữ nguyên, tối đa 20 MB.
- Chỉ trang quảng cáo cần duyệt; chiến dịch do quản trị đơn vị tạo nên không có bước duyệt riêng.
- Bộ đếm chỉ tiêu nằm trong bộ nhớ và được tính lại từ sự kiện khi khởi động, nên chỉ chạy một bản sao của ứng dụng.

## Chạy thật

Một lệnh dựng máy chủ Ubuntu hoặc Debian có HTTPS, sao lưu mỗi đêm kèm khôi phục thử, và cảnh báo qua email hoặc Zalo: xem [may-chu/HUONG-DAN.md](may-chu/HUONG-DAN.md).

## Cấu hình

Xem `.env.example`. Khi tự dựng theo cách khác:

- AP Ruijie gọi máy chủ qua HTTP cổng 80 (`/wifidog/<mã mạng>/auth`), nên proxy đứng trước phải cho đường dẫn `/wifidog/` chạy cả HTTP, không chuyển hướng sang HTTPS.
- `PUBLIC_URL` phải là địa chỉ HTTPS mà điện thoại khách mở được.
- `TRUST_PROXY` là số lớp proxy đứng trước, ví dụ 1 khi có Nginx. Sai số này thì giới hạn truy cập tính nhầm IP.
- `RADIUS_PORT=1812` bật RADIUS, dùng cả cổng kế tiếp cho accounting. Mở hai cổng UDP này cho AP và router.
- Phần mềm chỉ gọi thiết bị ở địa chỉ công khai. Thiết bị nằm cùng mạng nội bộ hoặc VPN với máy chủ thì đặt `DEVICE_ALLOW_PRIVATE=1`; đừng bật khi nhiều đơn vị không quen nhau dùng chung máy chủ.
- Sao lưu `MASTER_KEY`. Mất khóa này thì không giải mã được mật khẩu thiết bị đã lưu.
- Chưa có `SMTP_URL` thì không gửi được thư nào: thư quên mật khẩu chỉ được ghi vào nhật ký máy chủ, báo cáo định kỳ không gửi. Dạng: `smtps://tai-khoan:mat-khau@smtp.nha-cung-cap.vn:465`. Gói miễn phí của Render chặn cổng 25, 465, 587, nên ở đó cần nhà cung cấp có cổng 2525 hoặc nâng gói.
- Chỉ chạy một bản sao của ứng dụng, vì bộ đếm giới hạn truy cập nằm trong bộ nhớ.

SRS (NFR-PDP-06) yêu cầu dữ liệu khách đặt tại Việt Nam, nên máy chủ nước ngoài chỉ dùng để xem thử với dữ liệu giả.

## Bản xem thử trên Render

Cấu hình nằm ở nhánh `render-xem-thu`: [mở trang tạo dịch vụ](https://render.com/deploy?repo=https://github.com/phuockawaill/vnpt-wifi-marketing/tree/render-xem-thu). Sau khi chạy, xem mật khẩu ở mục Environment của dịch vụ `wifi-marketing-moi`: `DEMO_PASSWORD` cho tài khoản `demo`, `demo-chu` và `demo-nhanhang`, `INITIAL_ADMIN_PASSWORD` cho tài khoản `admin`.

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

## Mất điện thoại dùng đăng nhập hai lớp

Nhập một mã dự phòng ở bước nhập mã, hoặc nhờ quản trị đơn vị hay một Super Admin khác tắt giúp trong mục Người dùng. Nếu chỉ có một Super Admin và mất cả mã dự phòng, người giữ cơ sở dữ liệu chạy:

```sql
BEGIN;
SELECT set_config('app.bypass', 'on', true);
UPDATE users SET totp_on = false, totp_enc = NULL, totp_step = 0, recovery_hashes = '{}' WHERE username = 'admin';
COMMIT;
```

## Bản quyền

© 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Trung tâm Kinh doanh Giải pháp, Viễn thông Đắk Lắk. Bảo lưu mọi quyền. Không phải mã nguồn mở, xem [LICENSE](LICENSE).
