// Tạo file .env với khóa và mật khẩu ngẫu nhiên. Không ghi đè file đã có, vì mất MASTER_KEY là mất dữ liệu đã mã hóa.
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';

if (existsSync('.env')) {
  console.error('Đã có file .env nên không tạo lại.');
  process.exit(1);
}
const secret = () => randomBytes(18).toString('hex');
const adminPassword = `Wifi-${randomBytes(6).toString('hex')}-1`;
writeFileSync('.env', `# Không đưa file này lên GitHub. Sao lưu MASTER_KEY ở nơi an toàn.
PUBLIC_URL=http://localhost:8080
MASTER_KEY=${randomBytes(32).toString('base64')}
APP_DB_PASSWORD=${secret()}
DB_ADMIN_PASSWORD=${secret()}
INITIAL_ADMIN_EMAIL=admin@example.com
INITIAL_ADMIN_PASSWORD=${adminPassword}
TRUST_PROXY=0
SMTP_URL=
MAIL_FROM=WiFi Marketing <no-reply@localhost>
`, { mode: 0o600 });
console.log(`Đã tạo .env\n  Tên đăng nhập: admin\n  Mật khẩu:      ${adminPassword}`);
