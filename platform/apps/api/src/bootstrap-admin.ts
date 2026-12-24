// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { config } from './config.js';
import { uuid7 } from './crypto.js';
import { asSystem } from './db.js';
import { hashPassword, passwordSchema } from './passwords.js';

/** Tạo Super Admin đầu tiên từ biến môi trường, chỉ khi hệ thống chưa có Super Admin nào. */
export async function ensureFirstAdmin() {
  if (await asSystem((tx) => tx.one(`SELECT 1 FROM users WHERE role = 'super_admin' LIMIT 1`))) return;
  const { INITIAL_ADMIN_EMAIL: email, INITIAL_ADMIN_PASSWORD: password } = config;
  if (!email || !password) {
    console.warn('Chưa có Super Admin. Hãy đặt INITIAL_ADMIN_EMAIL và INITIAL_ADMIN_PASSWORD rồi khởi động lại.');
    return;
  }
  const ok = passwordSchema.safeParse(password);
  if (!ok.success) throw new Error(`INITIAL_ADMIN_PASSWORD: ${ok.error.issues[0]!.message}`);
  const hash = await hashPassword(password);
  await asSystem((tx) => tx.count(
    `INSERT INTO users (id, email, username, password_hash, full_name, role) VALUES ($1, $2, 'admin', $3, 'Super Admin', 'super_admin') ON CONFLICT DO NOTHING`,
    [uuid7(), email, hash]));
  console.log(`Đã tạo Super Admin: ${email} (tên đăng nhập: admin)`);
}
