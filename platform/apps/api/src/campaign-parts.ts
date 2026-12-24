// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { z } from 'zod';

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/, 'Giờ phải có dạng 18:00');
export const weekdays = z.array(z.number().int().min(1).max(7)).min(1, 'Hãy chọn ít nhất một ngày trong tuần').max(7).default([1, 2, 3, 4, 5, 6, 7]);
export const dayParts = z.array(z.object({ from: time, to: time }).refine((p) => p.from < p.to, 'Giờ kết thúc phải sau giờ bắt đầu')).max(10).default([]);

/** Trạng thái hiển thị suy ra từ lịch, nên không cần việc định kỳ để đổi "đã lên lịch" sang "đang chạy". */
export const STATE = `CASE WHEN c.status <> 'active' THEN c.status WHEN (now() AT TIME ZONE t.timezone)::date < c.starts_on THEN 'scheduled'
  WHEN (now() AT TIME ZONE t.timezone)::date > c.ends_on THEN 'expired' ELSE 'running' END`;
