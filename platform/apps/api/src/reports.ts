import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { Row, Tx } from './db.js';
import { Actor, inTenant, like, listQuery, Me, Need, page, Problem, valid } from './http.js';
import { ownerOf } from './locations.js';

const date = z.iso.date('Ngày không hợp lệ');
const reportQuery = z.object({ from: date, to: date, location_id: z.uuid().optional(), network_id: z.uuid().optional() })
  .refine((q) => q.to >= q.from, { path: ['to'], message: 'Ngày kết thúc phải sau ngày bắt đầu' });
type ReportQuery = z.infer<typeof reportQuery>;
const auditQuery = listQuery.extend({ resource: z.string().max(50).optional() });

const DAY = 86_400_000;
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
const lengthOf = (q: ReportQuery) => (Date.parse(q.to) - Date.parse(q.from)) / DAY + 1;

/** Điều kiện chung của mọi báo cáo. Ngày tính theo múi giờ của tenant ($1). */
const WHERE = `e.ts >= ($2::date)::timestamp AT TIME ZONE $1 AND e.ts < ($3::date + 1)::timestamp AT TIME ZONE $1
  AND ($4::uuid IS NULL OR e.location_id = $4) AND ($5::uuid IS NULL OR e.network_id = $5)
  AND ($6::uuid IS NULL OR e.location_id IN (SELECT id FROM locations WHERE owner_user_id = $6))`;
const params = (me: Actor, tz: string, q: ReportQuery) => [tz, q.from, q.to, q.location_id ?? null, q.network_id ?? null, ownerOf(me)];

async function totals(tx: Tx, p: unknown[]): Promise<Row> {
  return (await tx.one(
    `SELECT count(*) FILTER (WHERE type = 'portal_open') AS opens,
            count(*) FILTER (WHERE type = 'impression') AS impressions,
            count(*) FILTER (WHERE type = 'auth_success') AS connections,
            count(*) FILTER (WHERE type = 'auth_error') AS errors,
            count(DISTINCT device_hash) FILTER (WHERE type = 'auth_success') AS devices,
            count(DISTINCT device_hash) FILTER (WHERE type = 'auth_success' AND EXISTS (
              SELECT 1 FROM devices d WHERE d.tenant_id = e.tenant_id AND d.device_hash = e.device_hash
                 AND d.first_seen_at >= ($2::date)::timestamp AT TIME ZONE $1)) AS new_devices,
            round(percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms) FILTER (WHERE type = 'impression'))::int AS load_ms
       FROM events e WHERE ${WHERE}`, p))!;
}

@Controller('api/v1')
export class ReportController {
  @Need('report:read') @Get('reports/overview')
  overview(@Me() me: Actor, @Query(valid(reportQuery)) q: ReportQuery) {
    const days = lengthOf(q);
    if (days > 366) throw new Problem(422, 'VALIDATION', 'Khoảng ngày tối đa là 366 ngày');
    return inTenant(me, async (tx, tenantId) => {
      const { timezone } = (await tx.one('SELECT timezone FROM tenants WHERE id = $1', [tenantId]))!;
      const p = params(me, timezone, q);
      const before = params(me, timezone, { ...q, from: addDays(q.from, -days), to: addDays(q.from, -1) });
      const hourly = days === 1;
      return {
        current: await totals(tx, p),
        previous: await totals(tx, before),
        granularity: hourly ? 'hour' : 'day',
        series: await tx.rows(
          `WITH b AS (SELECT generate_series(($2::date)::timestamp, ($3::date)::timestamp + interval '${hourly ? '23 hours' : '0'}', interval '1 ${hourly ? 'hour' : 'day'}') AS t),
                c AS (SELECT date_trunc('${hourly ? 'hour' : 'day'}', e.ts AT TIME ZONE $1) AS t,
                             count(*) FILTER (WHERE type = 'auth_success') AS connections, count(*) FILTER (WHERE type = 'portal_open') AS opens
                        FROM events e WHERE ${WHERE} GROUP BY 1)
           SELECT to_char(b.t, 'YYYY-MM-DD"T"HH24:MI') AS t, coalesce(c.connections, 0) AS connections, coalesce(c.opens, 0) AS opens
             FROM b LEFT JOIN c USING (t) ORDER BY b.t`, p),
        locations: await tx.rows(
          `SELECT coalesce(l.name, 'AP chưa khai báo') AS name, count(*) FILTER (WHERE e.type = 'auth_success') AS connections,
                  count(*) FILTER (WHERE e.type = 'auth_error') AS errors
             FROM events e LEFT JOIN locations l ON l.id = e.location_id WHERE ${WHERE}
            GROUP BY e.location_id, l.name HAVING count(*) FILTER (WHERE e.type IN ('auth_success', 'auth_error')) > 0
            ORDER BY 2 DESC, 1 LIMIT 10`, p),
        os: await tx.rows(`SELECT os AS name, count(*) AS connections FROM events e WHERE ${WHERE} AND type = 'auth_success' GROUP BY 1 ORDER BY 2 DESC`, p),
      };
    });
  }

  @Need('audit:read') @Get('audit-logs')
  audit(@Me() me: Actor, @Query(valid(auditQuery)) q: z.infer<typeof auditQuery>) {
    return inTenant(me, async (tx) => page(await tx.rows(
      `SELECT * FROM audit_logs WHERE ($1::uuid IS NULL OR id < $1) AND ($2::text IS NULL OR resource = $2) AND (actor_name ILIKE $3 OR action ILIKE $3)
        ORDER BY id DESC LIMIT $4`, [q.cursor ?? null, q.resource ?? null, like(q.q), q.limit + 1]), q.limit));
  }
}
