import {
  ArgumentsHost, CanActivate, Catch, createParamDecorator, ExceptionFilter, ExecutionContext, HttpException,
  Injectable, PipeTransform, SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { jwtKey, sha256, uuid7 } from './crypto.js';
import { asSystem, asTenant, Row, Tx } from './db.js';

/** Lỗi trả về theo RFC 9457 (problem+json). `code` là mã lỗi nghiệp vụ ở mục 8.4 của SRS. */
export class Problem extends Error {
  constructor(
    readonly status: number, readonly code: string, message: string,
    readonly errors?: { field: string; message: string }[],
    /** Trường bổ sung mà RFC 9457 cho phép. */
    readonly extra: Row = {},
  ) {
    super(message);
  }
}
export const notFound = (what: string) => new Problem(404, 'NOT_FOUND', `Không tìm thấy ${what}`);

@Catch()
export class ProblemFilter implements ExceptionFilter {
  catch(e: any, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    let p: Problem;
    if (e instanceof Problem) p = e;
    else if (e instanceof HttpException) p = new Problem(e.getStatus(), 'HTTP_ERROR', e.message);
    else if (e?.type === 'entity.parse.failed') p = new Problem(400, 'BAD_JSON', 'Nội dung gửi lên không phải JSON hợp lệ');
    else if (e?.type === 'entity.too.large') p = new Problem(413, 'TOO_LARGE', 'Nội dung gửi lên quá lớn');
    else if (e?.code === '23505') p = new Problem(409, 'DUPLICATE', DUPLICATES[e.constraint] ?? 'Dữ liệu bị trùng');
    else {
      const id = uuid7();
      console.error(`[${id}]`, e);
      p = new Problem(500, 'INTERNAL', `Có lỗi trong hệ thống (mã tra cứu ${id})`);
    }
    if (res.headersSent) return void res.end();
    res.status(p.status).type('application/problem+json').send(
      JSON.stringify({ type: 'about:blank', title: p.message, status: p.status, code: p.code, errors: p.errors, ...p.extra }),
    );
  }
}
const DUPLICATES: Record<string, string> = {
  users_email: 'Email đã được dùng', users_username: 'Tên đăng nhập đã được dùng',
  segments_name: 'Đã có nhóm khách trùng tên', tenants_code: 'Mã tenant đã được dùng', locations_name: 'Tên địa điểm đã được dùng',
  ad_orders_code: 'Số đơn bị trùng, hãy lưu lại', ap_macs_pkey: 'Địa chỉ MAC đã thuộc AP khác',
};

/** Kiểm tra dữ liệu vào bằng zod: @Body(valid(schema)). */
@Injectable()
class ZodPipe implements PipeTransform {
  constructor(private readonly schema: z.ZodType) {}
  transform(v: unknown) {
    const r = this.schema.safeParse(v ?? {});
    if (r.success) return r.data;
    throw new Problem(422, 'VALIDATION', 'Dữ liệu chưa hợp lệ',
      r.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
  }
}
export const valid = (schema: z.ZodType) => new ZodPipe(schema);
export const uuidParam = valid(z.uuid('Mã không hợp lệ'));

// ---- Phân quyền (mục 2.2 của SRS)
export type Role = 'super_admin' | 'tenant_admin' | 'location_owner' | 'brand';
const MARKETING = ['creative:read', 'creative:write', 'creative:approve', 'campaign:read', 'campaign:write', 'voucher:read', 'voucher:write',
  'guest:read', 'guest:write', 'guest:export', 'settings:read', 'settings:write'] as const;
const PERMISSIONS: Record<Role, readonly string[]> = {
  // Chỉ phần quản trị hệ thống. Muốn làm việc của một đơn vị thì phải chọn đơn vị đó, xem AuthGuard.
  super_admin: ['system:read', 'tenant:read', 'tenant:write', 'license:write', 'user:read', 'user:write', 'audit:read'],
  tenant_admin: ['care:write', 'integration:write', 'license:read', 'user:read', 'user:write', 'network:read', 'network:write',
    'location:read', 'location:write', 'report:read', 'audit:read', 'order:read', 'order:write', 'revenue:read', ...MARKETING],
  location_owner: ['location:read', 'report:read', 'revenue:read', 'creative:read', 'creative:write', 'campaign:read', 'voucher:read', 'voucher:write', 'guest:read'],
  brand: ['report:read', 'order:read', 'creative:read', 'creative:write', 'campaign:read'],
};

const PUBLIC = 'public';
const PERMISSION = 'permission';
export const Public = () => SetMetadata(PUBLIC, true);
/** Quyền cần có. Endpoint không khai báo gì sẽ bị từ chối; 'self' = chỉ cần đăng nhập. */
export const Need = (p: string) => SetMetadata(PERMISSION, p);

export interface Actor {
  userId: string;
  sessionId: string;
  name: string;
  /** Vai trò đang dùng cho yêu cầu này. Super Admin đã chọn đơn vị thì là tenant_admin của đơn vị đó. */
  role: Role;
  /** Tài khoản thuộc nền tảng (Super Admin), dù đang làm việc trong đơn vị nào. */
  platform: boolean;
  /** Tenant đang thao tác. Super Admin chọn bằng header X-Tenant-Id. */
  tenantId: string | null;
  ip: string;
  userAgent: string;
}
export const Me = createParamDecorator((_: unknown, ctx: ExecutionContext): Actor => ctx.switchToHttp().getRequest().actor);
/** Quyền cấp được cho khóa API. Khóa không bao giờ xem được thông tin cá nhân đầy đủ hay đổi cấu hình. */
export const KEY_SCOPES = ['report:read', 'campaign:read', 'location:read', 'guest:read', 'voucher:read', 'voucher:write'] as const;
const NOT_SIGNED_IN = () => new Problem(401, 'UNAUTHENTICATED', 'Bạn cần đăng nhập');
const FORBIDDEN = () => new Problem(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện việc này');
export const permissionsOf = (role: Role) => PERMISSIONS[role];

export const clientOf = (req: Request) => ({
  ip: req.ip ?? '', userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300),
});

@Injectable()
export class AuthGuard implements CanActivate {
  private readonly perKey = new RateLimit(600, 60_000);
  private readonly wrongKeys = new RateLimit(30, 15 * 60_000);

  /** Phần mềm khác gọi bằng X-API-Key: chỉ trong tenant của khóa và đúng các quyền đã cấp. */
  private async useKey(req: Request & { actor: Actor }, key: string, need: string | undefined, res: Response) {
    const client = clientOf(req);
    const k = await asSystem(async (tx) => {
      const k = await tx.one(
        `SELECT k.id, k.name, k.tenant_id, k.scopes, k.last_used_at IS NULL OR k.last_used_at < now() - interval '1 minute' AS stale
           FROM api_keys k JOIN tenants t ON t.id = k.tenant_id
          WHERE k.key_hash = $1 AND k.revoked_at IS NULL AND t.status = 'active' AND t.deleted_at IS NULL`, [sha256(key)]);
      if (k?.stale) await tx.count('UPDATE api_keys SET last_used_at = now() WHERE id = $1', [k.id]);
      return k;
    });
    if (!k) {
      this.wrongKeys.take(client.ip, res);
      throw new Problem(401, 'UNAUTHENTICATED', 'Khóa API không đúng hoặc đã bị thu hồi');
    }
    this.perKey.take(k.id, res);
    const writes = req.method !== 'GET' && req.method !== 'HEAD';
    if (!need || !k.scopes.includes(need) || (writes && !need.endsWith(':write'))) throw FORBIDDEN();
    req.actor = { userId: k.id, sessionId: '', name: `Khóa API: ${k.name}`, role: 'tenant_admin', platform: false, tenantId: k.tenant_id, ...client };
    return true;
  }

  constructor(private readonly reflector: Reflector) {}
  async canActivate(ctx: ExecutionContext) {
    const at = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride(PUBLIC, at)) return true;
    const req = ctx.switchToHttp().getRequest<Request & { actor: Actor }>();

    const need = this.reflector.getAllAndOverride<string>(PERMISSION, at);
    const key = req.headers['x-api-key'];
    if (key) return this.useKey(req, String(key), need, ctx.switchToHttp().getResponse());

    const [scheme, token] = String(req.headers.authorization ?? '').split(' ');
    let claims: { sid?: string } = {};
    try {
      if (scheme === 'Bearer') claims = jwt.verify(token ?? '', jwtKey, { algorithms: ['HS256'] }) as object;
    } catch { /* xử lý chung bên dưới */ }
    // Đọc lại người dùng ở mỗi yêu cầu, để khóa tài khoản hay đổi vai trò có hiệu lực ngay.
    const u = claims.sid && await asSystem((tx) => tx.one(
      `SELECT u.id, u.role, u.tenant_id, u.full_name FROM user_sessions s
         JOIN users u ON u.id = s.user_id LEFT JOIN tenants t ON t.id = u.tenant_id
        WHERE s.id = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.status = 'active'
          AND (u.tenant_id IS NULL OR (t.status = 'active' AND t.deleted_at IS NULL))`, [claims.sid]));
    if (!u) throw NOT_SIGNED_IN();

    // Hai khu tách biệt: chưa chọn đơn vị thì Super Admin chỉ có quyền hệ thống, đã chọn thì chỉ có quyền của quản trị đơn vị.
    // Vai trò đi theo từng yêu cầu chứ không theo phiên, nên hai thẻ trình duyệt mở hai đơn vị không ghi nhầm vào nhau.
    let tenantId: string | null = u.tenant_id;
    let role: Role = u.role;
    const platform = role === 'super_admin';
    if (platform && req.headers['x-tenant-id']) {
      const id = z.uuid().safeParse(req.headers['x-tenant-id']);
      if (!id.success || !await asSystem((tx) => tx.one('SELECT 1 FROM tenants WHERE id = $1 AND deleted_at IS NULL', [id.data]))) {
        throw new Problem(400, 'BAD_TENANT', 'Đơn vị đang chọn không còn tồn tại');
      }
      tenantId = id.data;
      role = 'tenant_admin';
    }
    req.actor = { userId: u.id, sessionId: claims.sid!, name: u.full_name, role, platform, tenantId, ...clientOf(req) };

    if (need === 'self') return true;
    if (!need || !PERMISSIONS[role].includes(need)) throw FORBIDDEN();
    return true;
  }
}

/** Chạy trong phạm vi tenant của người dùng; Super Admin phải chọn tenant trước. */
export function inTenant<T>(me: Actor, fn: (tx: Tx, tenantId: string) => Promise<T>): Promise<T> {
  const id = me.tenantId;
  if (!id) throw new Problem(400, 'TENANT_REQUIRED', 'Hãy chọn tenant trước');
  return asTenant(id, (tx) => fn(tx, id));
}

const HIDDEN = new Set(['password_hash', 'totp_enc', 'totp_step', 'recovery_hashes', 'secrets_enc', 'phone_enc', 'phone_hash', 'email_enc', 'document', 'updated_at', 'updated_by', 'created_at', 'created_by']);
const clean = (r?: Row | null) => r ? JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => !HIDDEN.has(k)))) : null;

/** Ghi nhật ký trong cùng giao dịch với thao tác, để không có thao tác nào thiếu nhật ký. */
export async function audit(
  tx: Tx, me: Partial<Actor> & { ip: string; userAgent: string }, action: string, resource: string,
  id: string | null, before?: Row | null, after?: Row | null,
) {
  await tx.count(
    `INSERT INTO audit_logs (id, tenant_id, actor_id, actor_name, action, resource, resource_id, before, after, ip, user_agent)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [uuid7(), me.tenantId ?? null, me.userId ?? null, me.name ?? '', action, resource, id, clean(before), clean(after), me.ip, me.userAgent],
  );
}

// ---- Danh sách: phân trang con trỏ theo id (UUID v7 nên id giảm dần = mới nhất trước)
export const listQuery = z.object({
  q: z.string().trim().max(100).default(''),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.uuid().optional(),
});
export type ListQuery = z.infer<typeof listQuery>;
export const page = <T extends Row>(rows: T[], limit: number) => ({
  data: rows.slice(0, limit), next_cursor: rows.length > limit ? rows[limit - 1]!.id : null,
});
/** Mẫu cho ILIKE, coi %, _ và \ người dùng gõ là ký tự thường. */
export const like = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;

/** Giới hạn tần suất trong bộ nhớ của một tiến trình. */
export class RateLimit {
  private readonly hits = new Map<string, { n: number; until: number }>();
  constructor(private readonly max: number, private readonly windowMs: number) {
    setInterval(() => {
      const now = Date.now();
      for (const [k, v] of this.hits) if (v.until < now) this.hits.delete(k);
    }, windowMs).unref();
  }
  take(key: string, res?: Response) {
    const now = Date.now();
    let h = this.hits.get(key);
    if (!h || h.until < now) this.hits.set(key, (h = { n: 0, until: now + this.windowMs }));
    if (++h.n > this.max) {
      res?.setHeader('Retry-After', Math.ceil((h.until - now) / 1000));
      throw new Problem(429, 'RATE_LIMITED', 'Bạn thao tác quá nhanh, hãy thử lại sau ít phút');
    }
  }
}
