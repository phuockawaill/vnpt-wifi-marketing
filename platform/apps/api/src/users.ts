import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { revokeAll } from './auth.js';
import { uuid7 } from './crypto.js';
import { asSystem, Tx } from './db.js';
import { Actor, audit, like, listQuery, ListQuery, Me, Need, notFound, page, Problem, uuidParam, valid } from './http.js';
import { reportEvery, setReportEvery } from './report-mail.js';
import { hashPassword, passwordSchema } from './passwords.js';

const profile = {
  email: z.email('Email không hợp lệ').max(200),
  full_name: z.string().trim().min(1, 'Hãy nhập họ tên').max(200),
  phone: z.string().trim().max(30).default(''),
  role: z.enum(['super_admin', 'tenant_admin', 'location_owner', 'brand']),
};
const createBody = z.object({
  ...profile,
  // Không cho @ để tên đăng nhập của người này không trùng được với email của người khác.
  username: z.string().trim().regex(/^[a-zA-Z0-9._-]{3,50}$/, 'Từ 3 đến 50 ký tự: chữ không dấu, số, dấu chấm, gạch'),
  password: passwordSchema,
});
const updateBody = z.object({ ...profile, report_every: reportEvery.optional(), status: z.enum(['active', 'locked']) });
const passwordBody = z.object({ password: passwordSchema });

const COLUMNS = `u.id, u.tenant_id, u.email, u.username, u.full_name, u.phone, u.role, u.status, u.totp_on, u.report_every, u.last_login_at, u.created_at,
  coalesce(u.locked_until > now(), false) AS paused`;

/** Tenant của tài khoản được tạo: null (nền tảng) chỉ khi Super Admin không chọn tenant. */
function targetTenant(me: Actor, role: string) {
  if (role === 'super_admin') {
    if (me.role !== 'super_admin') throw new Problem(403, 'FORBIDDEN', me.platform ? 'Hãy chuyển sang khu Quản trị hệ thống để tạo Super Admin' : 'Bạn không tạo được tài khoản Super Admin');
    return null;
  }
  if (!me.tenantId) throw new Problem(400, 'TENANT_REQUIRED', 'Hãy chọn tenant trước');
  return me.tenantId;
}

@Controller('api/v1/users')
export class UserController {
  /** Tìm và khóa tài khoản trong phạm vi đang quản lý: tenant đã chọn, hoặc nhóm Super Admin nếu chưa chọn. */
  private async load(tx: Tx, me: Actor, id: string) {
    const u = await tx.one('SELECT * FROM users WHERE id = $1 AND tenant_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE', [id, me.tenantId]);
    if (!u) throw notFound('tài khoản');
    return u;
  }

  @Need('user:read') @Get()
  list(@Me() me: Actor, @Query(valid(listQuery)) q: ListQuery) {
    return asSystem(async (tx) => page(await tx.rows(
      `SELECT ${COLUMNS} FROM users u WHERE u.tenant_id IS NOT DISTINCT FROM $1::uuid
          AND (u.full_name ILIKE $2 OR u.email ILIKE $2 OR u.username ILIKE $2) AND ($3::uuid IS NULL OR u.id < $3)
        ORDER BY u.id DESC LIMIT $4`, [me.tenantId, like(q.q), q.cursor ?? null, q.limit + 1]), q.limit));
  }

  @Need('user:write') @Post()
  async create(@Me() me: Actor, @Body(valid(createBody)) b: z.infer<typeof createBody>) {
    const tenantId = targetTenant(me, b.role);
    const hash = await hashPassword(b.password);
    return asSystem(async (tx) => {
      const u = await tx.one(
        `INSERT INTO users AS u (id, tenant_id, email, username, password_hash, full_name, phone, role, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING ${COLUMNS}`,
        [uuid7(), tenantId, b.email, b.username, hash, b.full_name, b.phone, b.role, me.userId]);
      await audit(tx, { ...me, tenantId }, 'create', 'user', u!.id, null, u);
      return u;
    });
  }

  @Need('user:write') @Patch(':id')
  update(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(updateBody)) b: z.infer<typeof updateBody>) {
    return asSystem(async (tx) => {
      const before = await this.load(tx, me, id);
      if (id === me.userId && (b.status !== 'active' || b.role !== before.role)) {
        throw new Problem(409, 'SELF_LOCKOUT', 'Bạn không tự khóa hay đổi vai trò của chính mình được');
      }
      if ((b.role === 'super_admin') !== (before.role === 'super_admin')) {
        throw new Problem(422, 'VALIDATION', 'Không chuyển được giữa Super Admin và tài khoản của tenant', [{ field: 'role', message: 'Hãy tạo tài khoản mới' }]);
      }
      const u = await tx.one(
        `UPDATE users AS u SET email=$2, full_name=$3, phone=$4, role=$5, status=$6, updated_at=now(), updated_by=$7,
           locked_until = CASE WHEN $6 = 'active' THEN NULL ELSE locked_until END, failed_logins = 0
          WHERE u.id=$1 RETURNING ${COLUMNS}`, [id, b.email, b.full_name, b.phone, b.role, b.status, me.userId]);
      if (b.report_every !== undefined && before.tenant_id) u!.report_every = await setReportEvery(tx, id, b.report_every);
      if (b.status === 'locked') await revokeAll(tx, id);
      if (b.role !== 'location_owner') await tx.count('UPDATE locations SET owner_user_id = NULL WHERE owner_user_id = $1', [id]);
      await audit(tx, { ...me, tenantId: before.tenant_id }, before.status !== b.status ? (b.status === 'locked' ? 'lock' : 'unlock') : 'update', 'user', id, before, u);
      return u;
    });
  }

  @Need('user:write') @Post(':id/password') @HttpCode(204)
  async setPassword(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(passwordBody)) b: z.infer<typeof passwordBody>) {
    const hash = await hashPassword(b.password);
    await asSystem(async (tx) => {
      const u = await this.load(tx, me, id);
      await tx.count('UPDATE users SET password_hash=$2, failed_logins=0, locked_until=NULL, updated_at=now(), updated_by=$3 WHERE id=$1', [id, hash, me.userId]);
      await revokeAll(tx, id);
      await audit(tx, { ...me, tenantId: u.tenant_id }, 'password_set', 'user', id);
    });
  }
}
