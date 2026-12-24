// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { uuid7 } from './crypto.js';
import { asSystem, Row, Tx } from './db.js';
import { Actor, audit, inTenant, like, listQuery, ListQuery, Me, Need, notFound, page, Problem, uuidParam, valid } from './http.js';

const timezone = z.string().refine((tz) => {
  try { return !!new Intl.DateTimeFormat('vi', { timeZone: tz }); } catch { return false; }
}, 'Múi giờ không hợp lệ');
const createTenant = z.object({
  name: z.string().trim().min(1, 'Hãy nhập tên').max(200),
  code: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,30}$/, 'Chỉ dùng chữ thường không dấu, số và dấu gạch ngang'),
  contact_name: z.string().trim().max(200).default(''),
  contact_email: z.union([z.literal(''), z.email('Email không hợp lệ')]).default(''),
  contact_phone: z.string().trim().max(30).default(''),
  timezone: timezone.default('Asia/Ho_Chi_Minh'),
  locale: z.enum(['vi', 'en']).default('vi'),
});
const updateTenant = createTenant.omit({ code: true }).extend({ status: z.enum(['active', 'suspended']) });
const date = z.iso.date('Ngày không hợp lệ');
const licenseBody = z.object({ max_aps: z.number().int().min(0).max(1_000_000), starts_on: date, expires_on: date })
  .refine((l) => l.expires_on >= l.starts_on, { path: ['expires_on'], message: 'Ngày hết hạn phải sau ngày bắt đầu' });

export const GRACE_DAYS = 15;
// "Hôm nay" tính theo múi giờ của tenant. License dùng được tới hết ngày expires_on.
const LICENSE_SQL = `
  SELECT l.*, l.expires_on - (now() AT TIME ZONE t.timezone)::date AS days_left,
         (SELECT count(*) FROM access_points a WHERE a.tenant_id = t.id AND a.deleted_at IS NULL) AS used_aps
    FROM licenses l JOIN tenants t ON t.id = l.tenant_id WHERE l.tenant_id = $1`;

export function licenseState(daysLeft: number | null | undefined): 'none' | 'active' | 'grace' | 'expired' {
  if (daysLeft === null || daysLeft === undefined) return 'none';
  return daysLeft >= 0 ? 'active' : daysLeft >= -GRACE_DAYS ? 'grace' : 'expired';
}
const showLicense = (l?: Row) => (l ? { ...l, state: licenseState(l.days_left) } : null);

/** Giữ chỗ cho `adding` AP mới. Khóa dòng license nên các yêu cầu song song không vượt được hạn mức. */
export async function reserveAps(tx: Tx, tenantId: string, adding: number) {
  await tx.one('SELECT 1 FROM licenses WHERE tenant_id = $1 FOR UPDATE', [tenantId]);
  const l = await tx.one(LICENSE_SQL, [tenantId]);
  const left = l ? Math.max(0, l.max_aps - l.used_aps) : 0;
  if (adding > left) {
    throw new Problem(409, 'LICENSE_AP_LIMIT', l
      ? `Vượt số AP của license: được cấp ${l.max_aps}, đang dùng ${l.used_aps}, còn thêm được ${left}`
      : 'Tenant chưa được cấp license nên chưa thêm được AP');
  }
}

@Controller('api/v1')
export class TenantController {
  @Need('tenant:read') @Get('tenants')
  list(@Query(valid(listQuery)) q: ListQuery) {
    return asSystem(async (tx) => page(await tx.rows(
      `SELECT t.*, l.max_aps, l.expires_on,
              (SELECT count(*) FROM access_points a WHERE a.tenant_id = t.id AND a.deleted_at IS NULL) AS used_aps
         FROM tenants t LEFT JOIN licenses l ON l.tenant_id = t.id
        WHERE t.deleted_at IS NULL AND (t.name ILIKE $1 OR t.code ILIKE $1) AND ($2::uuid IS NULL OR t.id < $2)
        ORDER BY t.id DESC LIMIT $3`, [like(q.q), q.cursor ?? null, q.limit + 1]), q.limit));
  }

  @Need('tenant:write') @Post('tenants')
  create(@Me() me: Actor, @Body(valid(createTenant)) b: z.infer<typeof createTenant>) {
    return asSystem(async (tx) => {
      const t = await tx.one(
        `INSERT INTO tenants (id, name, code, contact_name, contact_email, contact_phone, timezone, locale, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING *`,
        [uuid7(), b.name, b.code, b.contact_name, b.contact_email, b.contact_phone, b.timezone, b.locale, me.userId]);
      await audit(tx, { ...me, tenantId: t!.id }, 'create', 'tenant', t!.id, null, t);
      return t;
    });
  }

  @Need('tenant:write') @Patch('tenants/:id')
  update(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(updateTenant)) b: z.infer<typeof updateTenant>) {
    return asSystem(async (tx) => {
      const before = await tx.one('SELECT * FROM tenants WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
      if (!before) throw notFound('tenant');
      const t = await tx.one(
        `UPDATE tenants SET name=$2, contact_name=$3, contact_email=$4, contact_phone=$5, timezone=$6, locale=$7, status=$8,
           updated_at=now(), updated_by=$9 WHERE id=$1 RETURNING *`,
        [id, b.name, b.contact_name, b.contact_email, b.contact_phone, b.timezone, b.locale, b.status, me.userId]);
      await audit(tx, { ...me, tenantId: id }, 'update', 'tenant', id, before, t);
      return t;
    });
  }

  @Need('license:write') @Put('tenants/:id/license')
  setLicense(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(licenseBody)) b: z.infer<typeof licenseBody>) {
    return asSystem(async (tx) => {
      if (!await tx.one('SELECT 1 FROM tenants WHERE id = $1 AND deleted_at IS NULL', [id])) throw notFound('tenant');
      const before = await tx.one('SELECT * FROM licenses WHERE tenant_id = $1 FOR UPDATE', [id]);
      const l = await tx.one(
        `INSERT INTO licenses (id, tenant_id, max_aps, starts_on, expires_on, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$6)
         ON CONFLICT (tenant_id) DO UPDATE SET max_aps=$3, starts_on=$4, expires_on=$5, updated_by=$6, updated_at=now() RETURNING *`,
        [uuid7(), id, b.max_aps, b.starts_on, b.expires_on, me.userId]);
      await audit(tx, { ...me, tenantId: id }, before ? 'update' : 'create', 'license', l!.id, before, l);
      return showLicense(await tx.one(LICENSE_SQL, [id]));
    });
  }

  @Need('license:read') @Get('license')
  license(@Me() me: Actor) {
    return inTenant(me, async (tx, tenantId) => ({ license: showLicense(await tx.one(LICENSE_SQL, [tenantId])) }));
  }
}
