// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { hash, verify } from '@node-rs/argon2';
import { z } from 'zod';

// Argon2id là mặc định của thư viện; tham số theo khuyến nghị của OWASP.
const options = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };
export const hashPassword = (p: string) => hash(p, options);
export const checkPassword = (stored: string, p: string) => verify(stored, p);

export const passwordSchema = z.string()
  .min(10, 'Mật khẩu cần ít nhất 10 ký tự').max(200)
  .regex(/\p{L}/u, 'Mật khẩu cần có chữ').regex(/\d/, 'Mật khẩu cần có số');
