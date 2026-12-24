import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config, isHttps } from './config.js';
import { jwtKey, newToken, sha256, uuid7 } from './crypto.js';
import { asSystem, Row, Tx } from './db.js';
import { Actor, audit, canEnter, clientOf, Me, Need, Problem, Public, RateLimit, unitAdmin, valid } from './http.js';
import { sendMail } from './mail.js';
import { checkPassword, hashPassword, passwordSchema } from './passwords.js';
import { useCode } from './two-factor.js';

const ACCESS_SECONDS = 15 * 60;
const REFRESH_DAYS = 7;
const MAX_FAILS = 5;
const COOKIE = 'wifi_refresh';
const cookieOptions = { httpOnly: true, secure: isHttps, sameSite: 'strict', path: '/api/v1/auth' } as const;

const accessToken = (sessionId: string) =>
  jwt.sign({ sid: sessionId }, jwtKey, { algorithm: 'HS256', expiresIn: ACCESS_SECONDS });
const revokeAll = (tx: Tx, userId: string) =>
  tx.count('UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
const actorOf = (u: Row, req: Request) => ({ userId: u.id, name: u.full_name, tenantId: u.tenant_id, ...clientOf(req) });
const badLogin = () => new Problem(401, 'BAD_CREDENTIALS',
  `Tên đăng nhập hoặc mật khẩu không đúng. Sai ${MAX_FAILS} lần liên tiếp, tài khoản sẽ bị khóa 15 phút.`);

const loginBody = z.object({ login: z.string().trim().min(1).max(200), password: z.string().min(1).max(200), code: z.string().trim().max(30).optional() });
const forgotBody = z.object({ email: z.email().max(200) });
const resetBody = z.object({ token: z.string().max(100), password: passwordSchema });
const changeBody = z.object({ current: z.string().max(200), password: passwordSchema });

const dummyHash = await hashPassword(newToken());

@Controller('api/v1')
export class AuthController {
  private readonly loginLimit = new RateLimit(30, 15 * 60_000);
  private readonly forgotLimit = new RateLimit(5, 60 * 60_000);

  @Public() @Post('auth/login') @HttpCode(200)
  async login(@Body(valid(loginBody)) b: z.infer<typeof loginBody>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.loginLimit.take(req.ip ?? '', res);
    const find = (tx: Tx, lock = '') => tx.one(
      `SELECT u.*, coalesce(u.locked_until > now(), false) AS paused,
              (u.tenant_id IS NULL OR EXISTS (SELECT 1 FROM tenants t WHERE t.id = u.tenant_id AND t.status = 'active' AND t.deleted_at IS NULL)) AS tenant_ok
         FROM users u WHERE lower(u.username) = lower($1) OR lower(u.email) = lower($1)
        ORDER BY (lower(u.username) = lower($1)) DESC LIMIT 1 ${lock}`, [b.login]);

    const seen = await asSystem((tx) => find(tx));
    // Luôn băm một lần để thời gian trả lời không lộ tài khoản có tồn tại hay không.
    const matches = await checkPassword(seen?.password_hash ?? dummyHash, b.password);

    // Các lần thử song song được xếp hàng bằng khóa dòng, nên bộ đếm không bị lách.
    const result = await asSystem(async (tx) => {
      const u = seen && await find(tx, 'FOR UPDATE OF u');
      if (!u) return null;
      if (u.paused) return null;
      const right = matches && u.password_hash === seen.password_hash;
      const usable = u.status === 'active' && u.tenant_ok;
      // Chỉ hỏi mã khi mật khẩu đã đúng. Không xóa bộ đếm ở bước này, để không dò mã được bằng cách gửi lại mật khẩu.
      if (right && usable && u.totp_on && !b.code) return 'need_code' as const;
      const second = right && usable && u.totp_on ? await useCode(tx, u, b.code!) : null;
      if (!right || (usable && u.totp_on && !second)) {
        const fails = u.failed_logins + 1;
        const lock = fails >= MAX_FAILS;
        await tx.count(
          `UPDATE users SET failed_logins = $2, locked_until = CASE WHEN $3 THEN now() + interval '15 minutes' END WHERE id = $1`,
          [u.id, lock ? 0 : fails, lock]);
        await audit(tx, actorOf(u, req), lock ? 'login_blocked' : right ? 'login_code_failed' : 'login_failed', 'user', u.id);
        return right && !lock ? 'bad_code' as const : null;
      }
      if (!usable) return null;
      await tx.count('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = $1', [u.id]);
      const id = uuid7();
      const token = newToken();
      await tx.count(`INSERT INTO user_sessions (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + $4 * interval '1 day')`,
        [id, u.id, sha256(token), REFRESH_DAYS]);
      await audit(tx, actorOf(u, req), second === 'recovery' ? 'login_recovery' : 'login', 'user', u.id);
      return { id, token };
    });
    if (!result) throw badLogin();
    if (result === 'need_code') throw new Problem(401, 'CODE_REQUIRED', 'Hãy nhập mã từ ứng dụng xác thực');
    if (result === 'bad_code') throw new Problem(401, 'CODE_INVALID', 'Mã không đúng hoặc đã dùng. Hãy chờ mã mới rồi nhập lại.');
    res.cookie(COOKIE, result.token, { ...cookieOptions, maxAge: REFRESH_DAYS * 86_400_000 });
    return { access_token: accessToken(result.id), expires_in: ACCESS_SECONDS };
  }

  @Public() @Post('auth/refresh') @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const old = String(req.cookies?.[COOKIE] ?? '');
    const next = newToken();
    const r = await asSystem(async (tx) => {
      const s = await tx.one(
        `SELECT s.id, s.token_hash, s.rotated_at > now() - interval '20 seconds' AS just_rotated
           FROM user_sessions s JOIN users u ON u.id = s.user_id
          WHERE (s.token_hash = $1 OR s.prev_hash = $1) AND s.revoked_at IS NULL AND s.expires_at > now() AND u.status = 'active'
          FOR UPDATE OF s`, [sha256(old)]);
      if (!s) return null;
      if (s.token_hash === sha256(old)) {
        await tx.count(`UPDATE user_sessions SET prev_hash = token_hash, token_hash = $2, rotated_at = now(),
                          expires_at = now() + $3 * interval '1 day' WHERE id = $1`, [s.id, sha256(next), REFRESH_DAYS]);
        return { id: s.id as string, rotated: true };
      }
      // Mã cũ: hai thẻ trình duyệt làm mới cùng lúc thì chấp nhận; để lâu mới dùng lại thì coi là bị lộ.
      if (s.just_rotated) return { id: s.id as string, rotated: false };
      await tx.count('UPDATE user_sessions SET revoked_at = now() WHERE id = $1', [s.id]);
      return null;
    });
    if (!r) {
      res.clearCookie(COOKIE, cookieOptions);
      throw new Problem(401, 'UNAUTHENTICATED', 'Phiên đăng nhập đã hết hạn');
    }
    if (r.rotated) res.cookie(COOKIE, next, { ...cookieOptions, maxAge: REFRESH_DAYS * 86_400_000 });
    return { access_token: accessToken(r.id), expires_in: ACCESS_SECONDS };
  }

  @Need('self') @Post('auth/logout') @HttpCode(204)
  async logout(@Me() me: Actor, @Res({ passthrough: true }) res: Response) {
    await asSystem((tx) => tx.count('UPDATE user_sessions SET revoked_at = now() WHERE id = $1', [me.sessionId]));
    res.clearCookie(COOKIE, cookieOptions);
  }

  @Need('self') @Post('auth/logout-all') @HttpCode(204)
  async logoutAll(@Me() me: Actor, @Res({ passthrough: true }) res: Response) {
    await asSystem(async (tx) => {
      await revokeAll(tx, me.userId);
      await audit(tx, me, 'logout_all', 'user', me.userId);
    });
    res.clearCookie(COOKIE, cookieOptions);
  }

  @Public() @Post('auth/password/forgot') @HttpCode(202)
  async forgot(@Body(valid(forgotBody)) b: z.infer<typeof forgotBody>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.forgotLimit.take(req.ip ?? '', res);
    const token = newToken();
    const u = await asSystem(async (tx) => {
      const u = await tx.one(`SELECT id, email, full_name FROM users WHERE lower(email) = lower($1) AND status = 'active'`, [b.email]);
      if (u) await tx.count(`INSERT INTO password_resets VALUES ($1, $2, now() + interval '30 minutes')`, [sha256(token), u.id]);
      return u;
    });
    // Không chờ gửi thư và luôn trả lời giống nhau, để không dò được email nào có tài khoản.
    if (u) {
      sendMail(u.email, 'Đặt lại mật khẩu WiFi Marketing',
        `Chào ${u.full_name},\n\nMở liên kết sau để đặt mật khẩu mới. Liên kết dùng một lần và hết hạn sau 30 phút:\n` +
        `${config.PUBLIC_URL}/admin/reset#${token}\n\nNếu bạn không yêu cầu, hãy bỏ qua thư này.`,
      ).catch((e) => console.error('Không gửi được thư đặt lại mật khẩu:', e.message));
    }
    return { message: 'Nếu email có tài khoản, liên kết đặt lại mật khẩu đã được gửi.' };
  }

  @Public() @Post('auth/password/reset') @HttpCode(204)
  async reset(@Body(valid(resetBody)) b: z.infer<typeof resetBody>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.loginLimit.take(req.ip ?? '', res);
    const hash = await hashPassword(b.password);
    await asSystem(async (tx) => {
      const r = await tx.one('UPDATE password_resets SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING user_id', [sha256(b.token)]);
      if (!r) throw new Problem(400, 'RESET_INVALID', 'Liên kết đã dùng hoặc đã hết hạn. Hãy yêu cầu liên kết mới.');
      const u = await tx.one('UPDATE users SET password_hash = $2, failed_logins = 0, locked_until = NULL, updated_at = now() WHERE id = $1 RETURNING *', [r.user_id, hash]);
      await tx.count('UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [r.user_id]);
      await revokeAll(tx, r.user_id);
      await audit(tx, actorOf(u!, req), 'password_reset', 'user', r.user_id);
    });
  }

  @Need('self') @Post('me/password') @HttpCode(204)
  async change(@Me() me: Actor, @Body(valid(changeBody)) b: z.infer<typeof changeBody>) {
    this.loginLimit.take(`user:${me.userId}`);
    const u = await asSystem((tx) => tx.one('SELECT password_hash FROM users WHERE id = $1', [me.userId]));
    if (!await checkPassword(u!.password_hash, b.current)) {
      throw new Problem(422, 'VALIDATION', 'Dữ liệu chưa hợp lệ', [{ field: 'current', message: 'Mật khẩu hiện tại không đúng' }]);
    }
    const hash = await hashPassword(b.password);
    await asSystem(async (tx) => {
      await tx.count('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [me.userId, hash]);
      await tx.count('UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL', [me.userId, me.sessionId]);
      await audit(tx, me, 'password_change', 'user', me.userId);
    });
  }

  @Need('self') @Get('me')
  async me(@Me() me: Actor) {
    const r = await asSystem((tx) => tx.one(
      `SELECT u.id, u.email, u.username, u.full_name, u.totp_on, u.report_every, cardinality(u.recovery_hashes) AS recovery_left, t.id AS tenant_id, t.name AS tenant_name,
              t.settings->>'brand_name' AS brand_name, t.settings->>'brand_logo' AS brand_logo
         FROM users u LEFT JOIN tenants t ON t.id = $2::uuid WHERE u.id = $1`, [me.userId, me.tenantId]));
    return { ...r, role: me.role, platform: me.platform, permissions: me.permissions,
      groups: me.access?.names ?? [], can_system: me.platform && (!me.access || me.access.system.length > 0),
      // Để khu hệ thống biết trước tài khoản này làm được vai trò nào khi vào đơn vị.
      unit_permissions: me.access?.unit ?? unitAdmin };
  }

  /** Các đơn vị mà tài khoản nền tảng chuyển sang được. Dùng ở cả hai khu nên không cần quyền tenant:read, chỉ có mã và tên. */
  @Need('self') @Get('me/units')
  async units(@Me() me: Actor) {
    return { data: me.platform && (!me.access || me.access.unit.length) ? await asSystem((tx) => tx.rows(`SELECT t.id, t.name FROM tenants t WHERE ${canEnter('$1')} ORDER BY t.name`, [me.userId])) : [] };
  }

  /** Ghi vào nhật ký của đơn vị mỗi khi người của hệ thống chuyển sang làm việc trong đơn vị đó. */
  @Need('self') @Post('me/enter') @HttpCode(204)
  async enter(@Me() me: Actor) {
    if (!me.platform || !me.tenantId) throw new Problem(409, 'NOT_SWITCHING', 'Chỉ dùng khi chuyển sang một đơn vị');
    await asSystem((tx) => audit(tx, me, 'enter', 'tenant', me.tenantId));
  }
}

export { revokeAll };
