// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { z } from 'zod';
import { httpUrl } from './util.js';

const int = (max: number) => z.number().int().min(0).max(max);
/** Tham số phiên của khách (FR-NET-03). 0 = không giới hạn, trừ thời gian phiên. */
export const sessionParams = z.object({
  duration_min: z.number().int().min(1).max(43_200).default(60),
  down_kbps: int(10_000_000).default(0),
  up_kbps: int(10_000_000).default(0),
  quota_mb: int(10_000_000).default(0),
  returning_days: int(365).default(0),
});
export type SessionParams = z.infer<typeof sessionParams>;
/** Phần địa điểm ghi đè: chỉ lưu những trường có nhập. */
export const sessionOverrides = z.object({
  duration_min: z.number().int().min(1).max(43_200), down_kbps: int(10_000_000), up_kbps: int(10_000_000),
  quota_mb: int(10_000_000), returning_days: int(365),
}).partial();
/** Phần một sóng (SSID) hoặc một chiến dịch ghi đè. */
export const sessionLimits = sessionOverrides.omit({ returning_days: true });
export const landingUrl = z.union([z.literal(''), z.string().refine((u) => httpUrl(u), 'Địa chỉ phải bắt đầu bằng http:// hoặc https://')]).default('');
