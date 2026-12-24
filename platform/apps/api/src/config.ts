// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { z } from 'zod';

const bool = z.enum(['0', '1']).default('0').transform((v) => v === '1');

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  DATABASE_SSL: bool,
  // 32 byte dạng base64. Dùng để suy ra các khóa mã hóa, băm và ký.
  MASTER_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'phải là 32 byte dạng base64'),
  PUBLIC_URL: z.url().transform((u) => u.replace(/\/+$/, '')),
  PORT: z.coerce.number().default(8080),
  // Số lớp proxy đứng trước ứng dụng (để đọc đúng IP khách). 0 = không có proxy.
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  // Chỉ để thử trên máy của người lập trình: cho webhook gọi http và địa chỉ mạng nội bộ.
  WEBHOOK_ALLOW_PRIVATE: bool,
  // Bật khi thiết bị điều khiển WiFi nằm cùng mạng nội bộ hoặc VPN với máy chủ. Tắt thì chỉ gọi địa chỉ công khai.
  DEVICE_ALLOW_PRIVATE: bool,
  // Cổng UDP xác thực RADIUS, cổng kế tiếp nhận accounting. 0 = tắt; nơi chỉ cho HTTP như Render thì phải tắt.
  RADIUS_PORT: z.coerce.number().int().min(0).max(65534).default(0),
  SMTP_URL: z.string().default(''),
  MAIL_FROM: z.string().default('WiFi Marketing <no-reply@localhost>'),
  // Nơi nhận cảnh báo khi hệ thống lỗi, cách nhau bằng dấu phẩy. Xem monitor.ts.
  ALERT_EMAILS: z.string().default(''),
  ZALO_BOT_TOKEN: z.string().default(''),
  ZALO_CHAT_IDS: z.string().default(''),
  INITIAL_ADMIN_EMAIL: z.string().default(''),
  INITIAL_ADMIN_PASSWORD: z.string().default(''),
  // Ảnh nền bản đồ. Máy chủ của OpenStreetMap chỉ hợp cho lượng truy cập nhỏ; dùng nhiều thì đổi sang nhà cung cấp khác.
  MAP_TILES: z.url().default('https://tile.openstreetmap.org/{z}/{x}/{y}.png'),
  MAP_CREDIT: z.string().default('© OpenStreetMap'),
  MAP_CREDIT_URL: z.url().default('https://www.openstreetmap.org/copyright'),
  // Có khóa Maps JavaScript API thì bản đồ dùng nền Google Maps. Khóa này trình duyệt nào mở trang quản trị cũng thấy, nên phải giới hạn theo tên miền trong Google Cloud.
  GOOGLE_MAPS_KEY: z.string().trim().default(''),
  // Có giá trị thì nạp dữ liệu giả ở lần chạy đầu. Chỉ dùng cho bản xem thử.
  DEMO_PASSWORD: z.string().default(''),
});

const parsed = schema.safeParse({
  ...process.env,
  // Render tự cấp địa chỉ công khai của dịch vụ qua biến này.
  PUBLIC_URL: process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL,
});
if (!parsed.success) {
  console.error('Thiếu hoặc sai biến môi trường:');
  for (const i of parsed.error.issues) console.error(`  ${i.path.join('.')}: ${i.message}`);
  process.exit(1);
}
export const config = parsed.data;
export const isHttps = config.PUBLIC_URL.startsWith('https:');
