/** Nạp dữ liệu giả từ dòng lệnh: node dist/demo-data.js */
import { ensureFirstAdmin } from './bootstrap-admin.js';
import { newToken } from './crypto.js';
import { migrate, pool } from './db.js';
import { seedDemo } from './demo.js';

await migrate();
await ensureFirstAdmin();
const password = `demo-${newToken().slice(0, 10)}-1`;
console.log(await seedDemo(password)
  ? `Đã nạp dữ liệu giả.\n  Quản trị đơn vị: demo\n  Chủ địa điểm:    demo-chu\n  Mật khẩu chung:  ${password}`
  : 'Hệ thống đã có đơn vị nên không nạp dữ liệu giả.');
await pool.end();
