// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const NOTICE = '© 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Trung tâm Kinh doanh Giải pháp, Viễn thông Đắk Lắk. Bảo lưu mọi quyền.';
/** SHA-256 của hồ sơ tác giả do tác giả giữ riêng. Ai đưa ra được đúng file đó thì chứng minh được mình là tác giả. */
export const AUTHOR_PROOF = '4e935e9eb7849763da6699a3e50c76d8b54c74cc40208d175e689a6927da9a25';
const SEAL = 'bd376707827a2f30c180516326fea6a0ab43f67184f262e11b84193263306d95';

/** Dòng bản quyền bị sửa, hoặc bị gỡ khỏi giấy phép hay trang quản trị, thì phần mềm không khởi động. */
export function checkCopyright(licenseFile: string, adminDir: string) {
  const stop = (where: string): never => { throw new Error(`Dòng bản quyền đã bị sửa hoặc gỡ: ${where}. Phần mềm không khởi động.`); };
  if (createHash('sha256').update(`${NOTICE}\n${AUTHOR_PROOF}`).digest('hex') !== SEAL) stop('mã nguồn máy chủ');
  const license = existsSync(licenseFile) ? readFileSync(licenseFile, 'utf8') : '';
  if (!license.includes(NOTICE) || !license.includes(AUTHOR_PROOF)) stop('LICENSE');
  const assets = path.join(adminDir, 'assets');
  if (existsSync(assets) && !readdirSync(assets).some((f) => f.endsWith('.js') && readFileSync(path.join(assets, f), 'utf8').includes(NOTICE))) stop('trang quản trị');
}
