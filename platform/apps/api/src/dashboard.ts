// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { STATE } from './campaign-parts.js';
import { Row, Tx } from './db.js';
import { Actor, inTenant, Me, Need, Problem, valid } from './http.js';
import { AP_ON } from './locations.js';
import { METHOD_NAMES } from './reports.js';
import { reconcile } from './revenue.js';

export const period = z.object({ days: z.enum(['1', '7', '30']).default('1').transform(Number) });

/** `n` ngày gần nhất tới lúc này ($1 múi giờ, $2 số ngày). Kỳ trước dừng ở cùng giờ, để buổi sáng không bị so với cả ngày hôm qua. */
const LOCAL_FROM = `(date_trunc('day', now() AT TIME ZONE $1) - ($2::int - 1) * interval '1 day')`;
const FROM = `(${LOCAL_FROM} AT TIME ZONE $1)`;
const PREV = `((${LOCAL_FROM} - $2::int * interval '1 day') AT TIME ZONE $1)`;
const CUR = `e.ts >= ${FROM}`;
const BEFORE = `e.ts < now() - $2::int * interval '1 day'`;

/** Số tổng của kỳ này và kỳ trước. RLS giới hạn trong đơn vị đang mở; ở khu hệ thống là mọi đơn vị. */
export async function totals(tx: Tx, tz: string, days: number): Promise<{ now: Row; before: Row }> {
  // Lượt giữa hai kỳ (hôm qua, sau giờ này) không thuộc kỳ nào. Đếm thiết bị khác nhau thì chỉ đọc lượt kết nối, vì phần này tốn nhất.
  const PART = `CASE WHEN ${CUR} THEN 'now' WHEN ${BEFORE} THEN 'before' END`;
  const rows = await tx.rows(
    `SELECT n.*, coalesce(d.devices, 0) AS devices FROM (
       SELECT ${PART} AS part, count(*) FILTER (WHERE type = 'auth_success') AS connections, count(*) FILTER (WHERE type = 'auth_error') AS errors,
              count(*) FILTER (WHERE type = 'impression' AND campaign_id IS NOT NULL) AS views, count(*) FILTER (WHERE type = 'click') AS clicks, count(*) FILTER (WHERE type = 'survey_submit') AS surveys
         FROM events e WHERE e.ts >= ${PREV} GROUP BY 1) n
       LEFT JOIN (SELECT part, count(*) AS devices FROM (SELECT DISTINCT ${PART} AS part, device_hash FROM events e WHERE e.ts >= ${PREV} AND e.type = 'auth_success') x GROUP BY 1) d ON d.part = n.part
      WHERE n.part IS NOT NULL`, [tz, days]);
  const pick = (name: string) => {
    const { part: _, ...r } = rows.find((x) => x.part === name) ?? { connections: 0, errors: 0, views: 0, clicks: 0, surveys: 0, devices: 0 };
    return r;
  };
  return { now: pick('now'), before: pick('before') };
}

/** Lượt kết nối theo giờ (một ngày) hoặc theo ngày, kèm cột cùng vị trí của trọn kỳ trước. */
export function series(tx: Tx, tz: string, days: number) {
  const unit = days === 1 ? 'hour' : 'day';
  return tx.rows(
    `WITH b AS (SELECT generate_series(${LOCAL_FROM}, date_trunc('day', now() AT TIME ZONE $1) + interval '${days === 1 ? '23 hours' : '0'}', interval '1 ${unit}') AS t),
          c AS (SELECT date_trunc('${unit}', e.ts AT TIME ZONE $1) AS t, count(*) AS n FROM events e WHERE e.ts >= ${PREV} AND e.type = 'auth_success' GROUP BY 1)
     SELECT to_char(b.t, 'YYYY-MM-DD"T"HH24:MI') AS t, coalesce(x.n, 0) AS connections, coalesce(y.n, 0) AS before
       FROM b LEFT JOIN c x ON x.t = b.t LEFT JOIN c y ON y.t = b.t - $2::int * interval '1 day' ORDER BY b.t`, [tz, days]);
}

/** Bảng điều khiển của một đơn vị. Chủ địa điểm và nhà quảng cáo có trang đầu riêng, vì ở đây là số của cả đơn vị. */
@Controller('api/v1/dashboard')
export class DashboardController {
  @Need('report:read') @Get()
  get(@Me() me: Actor, @Query(valid(period)) { days }: z.output<typeof period>) {
    if (me.role === 'location_owner' || me.role === 'brand') throw new Problem(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện việc này');
    const can = (p: string) => me.permissions.includes(p);
    return inTenant(me, async (tx, tenantId) => {
      const t = (await tx.one(`SELECT timezone, to_char(now() AT TIME ZONE timezone, 'YYYY-MM-DD') AS today, EXISTS (SELECT 1 FROM ad_orders WHERE status = 'accepted') AS sells FROM tenants WHERE id = $1`, [tenantId]))!;
      const p = [t.timezone, days];
      return {
        ...await totals(tx, t.timezone, days),
        series: await series(tx, t.timezone, days),
        new_devices: (await tx.one(`SELECT count(*) AS n FROM devices WHERE first_seen_at >= ${FROM}`, p))!.n,
        aps: await tx.one(`SELECT count(*) AS total, count(*) FILTER (WHERE ${AP_ON}) AS active, count(*) FILTER (WHERE last_seen_at IS NULL AND reported_at IS NULL) AS unused FROM access_points WHERE deleted_at IS NULL`),
        locations: await tx.rows(
          `SELECT l.id, l.name, l.ward, e.n AS connections, a.aps, a.aps_on FROM locations l
             JOIN (SELECT location_id, count(*) AS n FROM events e WHERE ${CUR} AND type = 'auth_success' GROUP BY 1) e ON e.location_id = l.id
             CROSS JOIN LATERAL (SELECT count(*) AS aps, count(*) FILTER (WHERE ${AP_ON}) AS aps_on FROM access_points WHERE location_id = l.id AND deleted_at IS NULL) a
            WHERE l.deleted_at IS NULL ORDER BY e.n DESC, l.name LIMIT 5`, p),
        campaigns: !can('campaign:read') ? null : await tx.rows(
          `SELECT x.*, count(*) OVER () AS running FROM (
             SELECT c.id, c.name, c.ends_on, c.ends_on - (now() AT TIME ZONE t.timezone)::date AS days_left, ${STATE} AS state,
                    count(e.id) FILTER (WHERE e.type = 'impression') AS views, count(e.id) FILTER (WHERE e.type = 'click') AS clicks
               FROM campaigns c JOIN tenants t ON t.id = c.tenant_id LEFT JOIN events e ON e.campaign_id = c.id AND ${CUR}
              WHERE c.deleted_at IS NULL AND c.status = 'active' GROUP BY c.id, t.id) x
            WHERE state = 'running' ORDER BY views DESC, name LIMIT 5`, p),
        guests: !can('guest:read') ? null : (await tx.one(
          `SELECT count(*) FILTER (WHERE first_seen_at >= ${FROM}) AS new, count(*) AS total, count(*) FILTER (WHERE phone_mask <> '') AS with_phone FROM guests`, p)),
        // Chưa bán đơn nào thì không hiện mục tiền toàn số 0.
        money: can('revenue:read') && t.sells ? (await reconcile(tx, tenantId, `${t.today.slice(0, 7)}-01`, t.today)).totals : null,
        recent: (await tx.rows(
          `SELECT e.ts, l.name AS location, a.name AS ap, e.os, e.auth_method AS method, c.name AS campaign FROM events e
             LEFT JOIN locations l ON l.id = e.location_id LEFT JOIN access_points a ON a.id = e.ap_id LEFT JOIN campaigns c ON c.id = e.campaign_id
            WHERE e.type = 'auth_success' AND e.ts > now() - interval '30 days' ORDER BY e.ts DESC LIMIT 5`)).map((r) => ({ ...r, method: METHOD_NAMES[r.method] ?? r.method })),
      };
    });
  }
}
