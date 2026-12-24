// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
/** Nạp dữ liệu giả từ dòng lệnh: node dist/demo-data.js */
import { ensureFirstAdmin } from './bootstrap-admin.js';
import { newToken } from './crypto.js';
import { migrate, pool } from './db.js';
import { seedDemo, seedPositionsDemo } from './demo.js';
import { seedMarketingDemo } from './demo-marketing.js';

await migrate();
await ensureFirstAdmin();
const password = `demo-${newToken().slice(0, 10)}-1`;
const done = await seedDemo(password);
if (done) {
  await seedMarketingDemo(password);
  await seedPositionsDemo();
}
console.log(done
  ? `Đã nạp dữ liệu giả.\n  Quản trị đơn vị: demo\n  Chủ địa điểm:    demo-chu\n  Nhà quảng cáo:   demo-nhanhang\n  Mật khẩu chung:  ${password}`
  : 'Hệ thống đã có đơn vị nên không nạp dữ liệu giả.');
await pool.end();
