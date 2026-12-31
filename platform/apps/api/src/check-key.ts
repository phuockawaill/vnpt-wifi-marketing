// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { open } from './crypto.js';
import { asSystem, pool } from './db.js';

/** Dùng khi chuyển dữ liệu sang máy chủ khác: thử mở các mục đã mã hóa bằng MASTER_KEY đang khai báo. Sai khóa thì thoát với mã 1. */
const { networks, guests } = await asSystem(async (tx) => ({
  networks: await tx.rows('SELECT id, secrets_enc FROM networks WHERE secrets_enc IS NOT NULL LIMIT 20'),
  guests: await tx.rows('SELECT id, phone_enc FROM guests WHERE phone_enc IS NOT NULL LIMIT 20'),
}));
await pool.end();
try {
  for (const n of networks) open('secrets', n.secrets_enc, n.id);
  for (const g of guests) open('pii', g.phone_enc, g.id);
} catch {
  console.error('Khóa không mở được dữ liệu đã mã hóa.');
  process.exit(1);
}
const n = networks.length + guests.length;
console.log(n ? `Khóa đúng, đã mở thử ${n} mục.` : 'Dữ liệu chưa có mục nào mã hóa nên không thử được khóa.');
