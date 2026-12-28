// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { asSystem, Row, Tx } from './db.js';
import { Actor, audit, inTenant, like, listQuery, Me, Need, page, Problem, valid } from './http.js';
import { GENDERS } from './guests.js';
import { ownerOf } from './locations.js';
import { SOCIAL_NAMES } from './social-providers.js';
import { xlsx, XLSX_TYPE } from './xlsx.js';

const date = z.iso.date('Ngày không hợp lệ');
const reportQuery = z.object({ from: date, to: date, location_id: z.uuid().optional(), network_id: z.uuid().optional(), campaign_id: z.uuid().optional(), creative_id: z.uuid().optional() })
  .refine((q) => q.to >= q.from, { path: ['to'], message: 'Ngày kết thúc phải sau ngày bắt đầu' });
type ReportQuery = z.infer<typeof reportQuery>;
const auditQuery = listQuery.extend({ resource: z.string().max(50).optional() });

const DAY = 86_400_000;
export const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
const lengthOf = (q: ReportQuery) => (Date.parse(q.to) - Date.parse(q.from)) / DAY + 1;

/** Điều kiện chung của mọi báo cáo. Ngày tính theo múi giờ của tenant ($1). */
const WHERE = `e.ts >= ($2::date)::timestamp AT TIME ZONE $1 AND e.ts < ($3::date + 1)::timestamp AT TIME ZONE $1
  AND ($4::uuid IS NULL OR e.location_id = $4) AND ($5::uuid IS NULL OR e.network_id = $5)
  AND ($6::uuid IS NULL OR e.location_id IN (SELECT id FROM locations WHERE owner_user_id = $6))
  AND ($7::uuid IS NULL OR e.campaign_id = $7)
  AND ($8::uuid IS NULL OR e.campaign_id IN (SELECT id FROM campaigns WHERE brand_user_id = $8))
  AND ($9::uuid IS NULL OR e.creative_id = $9)`;
const params = (me: Pick<Actor, 'role' | 'userId'>, tz: string, q: ReportQuery) => [tz, q.from, q.to, q.location_id ?? null, q.network_id ?? null, ownerOf(me),
  q.campaign_id ?? null, me.role === 'brand' ? me.userId : null, q.creative_id ?? null];

async function totals(tx: Tx, p: unknown[]): Promise<Row> {
  return (await tx.one(
    `SELECT * FROM (
       SELECT count(*) FILTER (WHERE type = 'portal_open') AS opens,
              count(*) FILTER (WHERE type = 'impression') AS impressions,
              count(*) FILTER (WHERE type = 'impression' AND campaign_id IS NOT NULL) AS ad_views,
              count(*) FILTER (WHERE type = 'click') AS clicks,
              count(*) FILTER (WHERE type = 'auth_success') AS connections,
              count(*) FILTER (WHERE type = 'auth_error') AS errors,
              round(percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms) FILTER (WHERE type = 'impression'))::int AS load_ms
         FROM events e WHERE ${WHERE}) n
     CROSS JOIN (
       SELECT count(*) AS devices, count(*) FILTER (WHERE d.first_seen_at >= ($2::date)::timestamp AT TIME ZONE $1) AS new_devices
         FROM (SELECT DISTINCT e.tenant_id, e.device_hash FROM events e WHERE ${WHERE} AND e.type = 'auth_success') x
         LEFT JOIN devices d ON d.tenant_id = x.tenant_id AND d.device_hash = x.device_hash) m`, p))!;
}

export const METHOD_NAMES: Record<string, string> = { click: 'Bấm nút', survey: 'Khảo sát', otp: 'Mã điện thoại', voucher: 'Voucher', ...SOCIAL_NAMES };

export async function overview(tx: Tx, me: Pick<Actor, 'role' | 'userId'>, tenantId: string, q: ReportQuery) {
  const days = lengthOf(q);
  const { timezone } = (await tx.one('SELECT timezone FROM tenants WHERE id = $1', [tenantId]))!;
  const p = params(me, timezone, q);
  const before = params(me, timezone, { ...q, from: addDays(q.from, -days), to: addDays(q.from, -1) });
  const hourly = days === 1;
  // Giới tính, nhóm tuổi: chỉ có ở khách đã đồng ý chia sẻ.
  const people = (expr: string) => tx.rows(
    `SELECT ${expr} AS name, count(DISTINCT g.id) AS connections FROM events e
       JOIN guest_devices x ON x.tenant_id = e.tenant_id AND x.device_hash = e.device_hash JOIN guests g ON g.id = x.guest_id
      WHERE ${WHERE} AND e.type = 'auth_success' AND ${expr} IS NOT NULL GROUP BY 1 ORDER BY 1`, p);
  return {
    current: await totals(tx, p),
    previous: await totals(tx, before),
    granularity: hourly ? 'hour' : 'day',
    series: await tx.rows(
      `WITH b AS (SELECT generate_series(($2::date)::timestamp, ($3::date)::timestamp + interval '${hourly ? '23 hours' : '0'}', interval '1 ${hourly ? 'hour' : 'day'}') AS t),
            c AS (SELECT date_trunc('${hourly ? 'hour' : 'day'}', e.ts AT TIME ZONE $1) AS t,
                         count(*) FILTER (WHERE type = 'auth_success') AS connections, count(*) FILTER (WHERE type = 'portal_open') AS opens,
                         count(*) FILTER (WHERE type = 'impression' AND campaign_id IS NOT NULL) AS ad_views, count(*) FILTER (WHERE type = 'click') AS clicks
                    FROM events e WHERE ${WHERE} GROUP BY 1)
       SELECT to_char(b.t, 'YYYY-MM-DD"T"HH24:MI') AS t, coalesce(c.connections, 0) AS connections, coalesce(c.opens, 0) AS opens,
              coalesce(c.ad_views, 0) AS ad_views, coalesce(c.clicks, 0) AS clicks FROM b LEFT JOIN c USING (t) ORDER BY b.t`, p),
    locations: await tx.rows(
      `SELECT coalesce(l.name, 'AP chưa khai báo') AS name, count(*) FILTER (WHERE e.type = 'auth_success') AS connections,
              count(*) FILTER (WHERE e.type = 'auth_error') AS errors
         FROM events e LEFT JOIN locations l ON l.id = e.location_id WHERE ${WHERE}
        GROUP BY e.location_id, l.name HAVING count(*) FILTER (WHERE e.type IN ('auth_success', 'auth_error')) > 0
        ORDER BY 2 DESC, 1 LIMIT 10`, p),
    os: await tx.rows(`SELECT os AS name, count(*) AS connections FROM events e WHERE ${WHERE} AND type = 'auth_success' GROUP BY 1 ORDER BY 2 DESC`, p),
    methods: (await tx.rows(`SELECT auth_method AS name, count(*) AS connections FROM events e WHERE ${WHERE} AND type = 'auth_success' GROUP BY 1 ORDER BY 2 DESC`, p))
      .map((r) => ({ ...r, name: METHOD_NAMES[r.name] ?? r.name })),
    campaigns: await tx.rows(
      `SELECT c.id, c.name, r.name AS creative_name, count(*) FILTER (WHERE e.type = 'impression') AS views, count(*) FILTER (WHERE e.type = 'click') AS clicks,
              count(DISTINCT e.device_hash) FILTER (WHERE e.type = 'impression') AS devices
         FROM events e JOIN campaigns c ON c.id = e.campaign_id JOIN creatives r ON r.id = e.creative_id WHERE ${WHERE}
        GROUP BY c.id, r.id ORDER BY 4 DESC LIMIT 50`, p),
    heat: await tx.rows(
      `SELECT extract(isodow FROM e.ts AT TIME ZONE $1)::int AS weekday, extract(hour FROM e.ts AT TIME ZONE $1)::int AS hour, count(*) AS n
         FROM events e WHERE ${WHERE} AND type = 'auth_success' GROUP BY 1, 2`, p),
    genders: (await people("nullif(g.gender, '')")).map((r) => ({ ...r, name: GENDERS[r.name] })),
    ages: await people(`CASE width_bucket(extract(year FROM now())::int - g.birth_year, ARRAY[18, 25, 35, 45, 55])
      WHEN 0 THEN 'Dưới 18' WHEN 1 THEN '18 đến 24' WHEN 2 THEN '25 đến 34' WHEN 3 THEN '35 đến 44' WHEN 4 THEN '45 đến 54' WHEN 5 THEN 'Từ 55' END`),
  };
}

export function reportSheet(r: Awaited<ReturnType<typeof overview>>) {
  const ctr = (views: number, clicks: number) => (views ? `${((clicks / views) * 100).toFixed(1)}%` : '');
  const day = (t: string) => (r.granularity === 'hour' ? t.replace('T', ' ') : t.slice(0, 10));
  return xlsx('Báo cáo', [34, 30, 16, 16, 16, 12], [
    ['Thời gian', 'Lượt mở cổng', 'Lượt kết nối', 'Xem quảng cáo', 'Bấm quảng cáo', 'CTR'],
    ...r.series.map((s) => [day(s.t), String(s.opens), String(s.connections), String(s.ad_views), String(s.clicks), ctr(s.ad_views, s.clicks)]),
    ['Tổng', String(r.current.opens), String(r.current.connections), String(r.current.ad_views), String(r.current.clicks), ctr(r.current.ad_views, r.current.clicks)],
    [], ['Chiến dịch', 'Trang quảng cáo', 'Lượt xem', 'Lượt bấm', 'Thiết bị', 'CTR'],
    ...r.campaigns.map((c) => [c.name, c.creative_name, String(c.views), String(c.clicks), String(c.devices), ctr(c.views, c.clicks)]),
    [], ['Địa điểm', 'Lượt kết nối', 'Lượt lỗi'], ...r.locations.map((l) => [l.name, String(l.connections), String(l.errors)]),
  ]);
}

@Controller('api/v1')
export class ReportController {
  private check(q: ReportQuery) {
    if (lengthOf(q) > 366) throw new Problem(422, 'VALIDATION', 'Khoảng ngày tối đa là 366 ngày');
  }
  @Need('report:read') @Get('reports/overview')
  overview(@Me() me: Actor, @Query(valid(reportQuery)) q: ReportQuery) {
    this.check(q);
    return inTenant(me, (tx, tenantId) => overview(tx, me, tenantId, q));
  }

  @Need('report:read') @Get('reports/export')
  async export(@Me() me: Actor, @Query(valid(reportQuery)) q: ReportQuery, @Res() res: Response) {
    this.check(q);
    const r = await inTenant(me, async (tx, tenantId) => {
      await audit(tx, me, 'export', 'report', null, null, q);
      return overview(tx, me, tenantId, q);
    });
    res.type(XLSX_TYPE).setHeader('Content-Disposition', 'attachment; filename="bao-cao.xlsx"');
    res.send(reportSheet(r));
  }

  @Need('audit:read') @Get('audit-logs')
  audit(@Me() me: Actor, @Query(valid(auditQuery)) q: z.infer<typeof auditQuery>) {
    // Khu quản trị hệ thống chỉ thấy thao tác cấp hệ thống; việc bên trong từng đơn vị thì xem ở đơn vị đó.
    const read = async (tx: Tx) => page(await tx.rows(
      `SELECT * FROM audit_logs WHERE (${me.tenantId === null ? "tenant_id IS NULL OR resource IN ('tenant', 'license')" : 'true'}) AND ($1::uuid IS NULL OR id < $1) AND ($2::text IS NULL OR resource = $2) AND (actor_name ILIKE $3 OR action ILIKE $3)
        ORDER BY id DESC LIMIT $4`, [q.cursor ?? null, q.resource ?? null, like(q.q), q.limit + 1]), q.limit);
    return me.tenantId === null ? asSystem(read) : inTenant(me, read);
  }
}
