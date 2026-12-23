import { Controller, Get } from '@nestjs/common';
import { asSystem } from './db.js';
import { Need } from './http.js';
import { mailReady } from './mail.js';
import { licenseState } from './tenants.js';

/** Khu quản trị hệ thống. Chỉ có số tổng của từng đơn vị, không có thông tin khách. */
@Controller('api/v1/system')
export class SystemController {
  @Need('system:read') @Get('overview')
  overview() {
    return asSystem(async (tx) => {
      const tenants = await tx.rows(
        `SELECT t.id, t.name, t.code, t.status, l.max_aps, l.expires_on, l.expires_on - (now() AT TIME ZONE t.timezone)::date AS days_left,
                (SELECT count(*) FROM access_points a WHERE a.tenant_id = t.id AND a.deleted_at IS NULL) AS used_aps,
                (SELECT count(*) FROM access_points a WHERE a.tenant_id = t.id AND a.deleted_at IS NULL AND a.last_seen_at < now() - interval '24 hours') AS silent_aps,
                (SELECT count(*) FROM events e WHERE e.tenant_id = t.id AND e.type = 'auth_success' AND e.ts > now() - interval '7 days') AS connections,
                (SELECT count(*) FROM events e WHERE e.tenant_id = t.id AND e.type = 'auth_error' AND e.ts > now() - interval '7 days') AS errors
           FROM tenants t LEFT JOIN licenses l ON l.tenant_id = t.id WHERE t.deleted_at IS NULL ORDER BY connections DESC, t.name`);
      const admins = (await tx.one(
        `SELECT count(*) AS total, count(*) FILTER (WHERE NOT totp_on) AS without_two_factor FROM users WHERE role = 'super_admin' AND status = 'active'`))!;
      const { bytes } = (await tx.one('SELECT pg_database_size(current_database()) AS bytes'))!;
      return {
        tenants: tenants.map((t) => ({ ...t, license: licenseState(t.days_left) })),
        admins, mail_ready: mailReady, database_bytes: bytes, uptime_seconds: Math.floor(process.uptime()),
      };
    });
  }
}
