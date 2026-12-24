// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { Actor, inTenant, Me, Need, Problem, valid } from './http.js';
import { MARKETING_OK } from './guests.js';
import { ownerOf } from './locations.js';

const date = z.iso.date('Ngày không hợp lệ');
const query = z.object({ from: date, to: date, location_id: z.uuid().optional() }).refine((q) => q.to >= q.from, { path: ['to'], message: 'Ngày kết thúc phải sau ngày bắt đầu' });
const AWAY = 30;

/** Khách mới, khách quay lại và giờ cao điểm. Đếm theo thiết bị, một ngày tới nhiều lần tính một lượt ghé. */
@Controller('api/v1/reports/loyalty')
export class LoyaltyController {
  @Need('guest:read') @Get()
  get(@Me() me: Actor, @Query(valid(query)) q: z.infer<typeof query>) {
    const days = (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 + 1;
    if (days > 366) throw new Problem(422, 'VALIDATION', 'Khoảng ngày tối đa là 366 ngày');
    return inTenant(me, async (tx, tenantId) => {
      const { timezone } = (await tx.one('SELECT timezone FROM tenants WHERE id = $1', [tenantId]))!;
      const place = `e.type = 'auth_success' AND ($2::uuid IS NULL OR e.location_id = $2) AND ($3::uuid IS NULL OR e.location_id IN (SELECT id FROM locations WHERE owner_user_id = $3))`;
      const base = [timezone, q.location_id ?? null, ownerOf(me)];
      const between = `e.ts >= $4::date::timestamp AT TIME ZONE $1 AND e.ts < ($5::date + 1)::timestamp AT TIME ZONE $1`;
      // Một dòng cho mỗi thiết bị mỗi ngày.
      const visits = `v AS (SELECT DISTINCT e.device_hash, (e.ts AT TIME ZONE $1)::date AS day FROM events e WHERE ${place} AND ${between})`;
      const p = [...base, q.from, q.to];
      const series = await tx.rows(
        `WITH ${visits}, n AS (SELECT v.day, count(*) FILTER (WHERE (d.first_seen_at AT TIME ZONE $1)::date >= v.day) AS fresh, count(*) AS total
             FROM v JOIN devices d ON d.tenant_id = $6 AND d.device_hash = v.device_hash GROUP BY 1)
         SELECT to_char(x, 'YYYY-MM-DD') AS day, coalesce(n.fresh, 0) AS fresh, coalesce(n.total - n.fresh, 0) AS again FROM generate_series($4::date, $5::date, interval '1 day') x LEFT JOIN n ON n.day = x::date ORDER BY x`, [...p, tenantId]);
      const people = (await tx.one(
        `WITH ${visits}, k AS (SELECT v.device_hash, count(*) AS n FROM v GROUP BY 1)
         SELECT count(*) AS total, count(*) FILTER (WHERE (d.first_seen_at AT TIME ZONE $1)::date >= $4::date) AS fresh,
                count(*) FILTER (WHERE n = 1) AS once, count(*) FILTER (WHERE n = 2) AS twice, count(*) FILTER (WHERE n BETWEEN 3 AND 5) AS few, count(*) FILTER (WHERE n > 5) AS often
           FROM k JOIN devices d ON d.tenant_id = $6 AND d.device_hash = k.device_hash`, [...p, tenantId]))!;
      // Nhóm khách mới của 30 ngày, đã đủ 30 ngày để xem họ có quay lại không.
      const cohort = (await tx.one(
        `WITH f AS (SELECT e.device_hash, min((e.ts AT TIME ZONE $1)::date) AS day FROM events e WHERE ${place} AND e.ts >= ($4::date - ${2 * AWAY})::timestamp AT TIME ZONE $1 AND e.ts < ($4::date + 1)::timestamp AT TIME ZONE $1 GROUP BY 1),
              c AS (SELECT f.* FROM f JOIN devices d ON d.tenant_id = $5 AND d.device_hash = f.device_hash WHERE (d.first_seen_at AT TIME ZONE $1)::date = f.day AND f.day <= $4::date - ${AWAY})
         SELECT count(*) AS size, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM events e WHERE e.tenant_id = $5 AND e.device_hash = c.device_hash AND ${place}
                  AND e.ts >= (c.day + 1)::timestamp AT TIME ZONE $1 AND e.ts < (c.day + ${AWAY + 1})::timestamp AT TIME ZONE $1)) AS back FROM c`, [...base, q.to, tenantId]))!;
      const heat = await tx.rows(
        `SELECT extract(isodow FROM e.ts AT TIME ZONE $1)::int AS weekday, extract(hour FROM e.ts AT TIME ZONE $1)::int AS hour, count(*) AS n FROM events e WHERE ${place} AND ${between} GROUP BY 1, 2`, p);
      // Trung bình mỗi ngày cùng thứ, để khoảng ngày lẻ tuần không làm lệch thứ hạng.
      const weekdays = Array.from({ length: 7 }, (_, i) => Array.from({ length: Math.min(days, 366) }, (_, k) => new Date(Date.parse(q.from) + k * 86_400_000).getUTCDay() || 7).filter((w) => w === i + 1).length);
      const peaks = heat.map((h) => ({ ...h, average: h.n / Math.max(1, weekdays[h.weekday - 1]!) })).sort((a, b) => b.average - a.average).slice(0, 5);
      const known = (await tx.one(
        `SELECT count(*) AS away, count(*) FILTER (WHERE g.phone_enc IS NOT NULL AND ${MARKETING_OK}) AS reachable FROM guests g
          WHERE g.last_seen_at < now() - interval '${AWAY} days' AND ($1::uuid IS NULL OR g.last_location_id = $1) AND ($2::uuid IS NULL OR g.last_location_id IN (SELECT id FROM locations WHERE owner_user_id = $2))`, [q.location_id ?? null, ownerOf(me)]))!;
      return { series, people, cohort, heat, peaks, known, away_days: AWAY };
    });
  }
}
