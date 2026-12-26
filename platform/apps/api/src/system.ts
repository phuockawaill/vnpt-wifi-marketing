// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { adapters } from './adapters/index.js';
import { period, series, totals } from './dashboard.js';
import { asSystem } from './db.js';
import { Need, valid } from './http.js';
import { AP_ON } from './locations.js';
import { serverSteps } from './readiness.js';
import { FAILURES_TO_WARN } from './state.js';
import { licenseState } from './tenants.js';

const TIMEZONE = 'Asia/Ho_Chi_Minh';

/** Khu quản trị hệ thống. Chỉ có số tổng của từng đơn vị, không có thông tin khách. */
@Controller('api/v1/system')
export class SystemController {
  @Need('system:read') @Get('overview')
  async overview(@Query(valid(period)) { days }: z.output<typeof period>) {
    const server = await serverSteps();
    return asSystem(async (tx) => {
      const tenants = await tx.rows(
        `WITH e AS (SELECT tenant_id, count(*) FILTER (WHERE type = 'auth_success') AS connections, count(*) FILTER (WHERE type = 'auth_error') AS errors
                      FROM events WHERE ts >= (date_trunc('day', now() AT TIME ZONE $1) - ($2::int - 1) * interval '1 day') AT TIME ZONE $1 GROUP BY 1),
              a AS (SELECT tenant_id, count(*) AS used_aps, count(*) FILTER (WHERE ${AP_ON}) AS aps_on FROM access_points WHERE deleted_at IS NULL GROUP BY 1),
              n AS (SELECT tenant_id, count(*) FILTER (WHERE check_failures >= $3) AS networks_down FROM networks WHERE deleted_at IS NULL GROUP BY 1)
         SELECT t.id, t.name, t.code, t.status, l.max_aps, l.expires_on, l.expires_on - (now() AT TIME ZONE t.timezone)::date AS days_left,
                coalesce(a.used_aps, 0) AS used_aps, coalesce(a.aps_on, 0) AS aps_on, coalesce(n.networks_down, 0) AS networks_down,
                coalesce(e.connections, 0) AS connections, coalesce(e.errors, 0) AS errors
           FROM tenants t LEFT JOIN licenses l ON l.tenant_id = t.id LEFT JOIN e ON e.tenant_id = t.id LEFT JOIN a ON a.tenant_id = t.id LEFT JOIN n ON n.tenant_id = t.id
          WHERE t.deleted_at IS NULL ORDER BY connections DESC, t.name`, [TIMEZONE, days, FAILURES_TO_WARN]);
      const vendors = await tx.rows(
        `SELECT n.vendor, count(DISTINCT n.id) AS networks, count(a.id) AS aps FROM networks n JOIN tenants t ON t.id = n.tenant_id AND t.deleted_at IS NULL
           LEFT JOIN locations l ON l.network_id = n.id AND l.deleted_at IS NULL LEFT JOIN access_points a ON a.location_id = l.id AND a.deleted_at IS NULL
          WHERE n.deleted_at IS NULL GROUP BY 1 ORDER BY 3 DESC, 2 DESC, 1`);
      const admins = (await tx.one(
        `SELECT count(*) AS total, count(*) FILTER (WHERE NOT totp_on) AS without_two_factor FROM users WHERE role = 'super_admin' AND status = 'active'`))!;
      const { bytes } = (await tx.one('SELECT pg_database_size(current_database()) AS bytes'))!;
      return {
        ...await totals(tx, TIMEZONE, days), series: await series(tx, TIMEZONE, days),
        tenants: tenants.map((t) => ({ ...t, license: licenseState(t.days_left) })),
        vendors: vendors.map((v) => ({ ...v, name: adapters.get(v.vendor)?.displayName ?? v.vendor })),
        admins, server, database_bytes: bytes, uptime_seconds: Math.floor(process.uptime()),
      };
    });
  }
}
