// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { Problem } from './http.js';

export const SOCIAL = ['google', 'facebook', 'zalo'] as const;
export type Social = (typeof SOCIAL)[number];
export const SOCIAL_NAMES: Record<Social, string> = { google: 'Google', facebook: 'Facebook', zalo: 'Zalo' };

/** Chỉ giữ ba thông tin tối thiểu theo FR-GA-05; ảnh đại diện không dùng nên không lấy. */
export interface SocialProfile { subject: string; name: string; email: string }

/**
 * Cách nối với nhà cung cấp. Luồng là OAuth 2.0 dạng authorization code: khách được chuyển tới startUrl,
 * nhà cung cấp chuyển về /oauth/<tên>/callback kèm tham số, máy chủ đổi các tham số đó lấy hồ sơ.
 * Nối thật = thêm một mục vào SOCIAL_CHANNELS.
 */
export interface SocialChannel {
  id: string;
  name: string;
  startUrl(provider: Social, state: string): string;
  profile(provider: Social, query: Record<string, string>): Promise<SocialProfile>;
}
const fake = z.object({ name: z.string().trim().min(1).max(100), email: z.union([z.literal(''), z.email().max(200)]).default('') });
export const SOCIAL_CHANNELS: SocialChannel[] = [
  {
    id: 'simulator', name: 'Giả lập: khách tự nhập tên, không qua tài khoản thật',
    startUrl: (provider, state) => `/oauth/${provider}/gia-lap?state=${state}`,
    async profile(provider, query) {
      const p = fake.safeParse(query);
      if (!p.success) throw new Problem(422, 'VALIDATION', 'Tên hoặc email chưa đúng');
      const { name, email } = p.data;
      return { name, email, subject: createHash('sha256').update(`${provider}:${(email || name).toLowerCase()}`).digest('hex') };
    },
  },
];
export const socialChannelOf = (id: string) => SOCIAL_CHANNELS.find((c) => c.id === id);
