// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { open, seal, sha256 } from './crypto.js';
import { asSystem, Row, Tx } from './db.js';
import { Actor, audit, Me, Need, notFound, Problem, RateLimit, uuidParam, valid } from './http.js';
import { checkPassword } from './passwords.js';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;
const RECOVERY_CODES = 10;

/** Base32 (RFC 4648), không đệm: dạng khóa mà các ứng dụng xác thực nhận. */
export function base32(data: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of data) {
    value = (value << 8) | byte;
    for (bits += 8; bits >= 5; bits -= 5) out += ALPHABET[(value >>> (bits - 5)) & 31];
    value &= (1 << bits) - 1;
  }
  return bits ? out + ALPHABET[(value << (5 - bits)) & 31] : out;
}
/** Mã 6 số theo RFC 6238 (HMAC-SHA1, khung 30 giây). */
export function totp(key: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', key).update(counter).digest();
  return String((h.readUInt32BE(h[19]! & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const keyOf = (u: Row) => Buffer.from(open('secrets', u.totp_enc, `totp:${u.id}`), 'base64');
const recoveryHash = (userId: string, code: string) => sha256(`${userId}:${code}`);

/** Kiểm tra và dùng luôn một mã. Dòng người dùng phải đang được khóa (FOR UPDATE), để một mã không dùng được hai lần. */
export async function useCode(tx: Tx, u: Row, input: string): Promise<'app' | 'recovery' | null> {
  const code = input.replace(/[\s-]/g, '').toUpperCase();
  if (/^\d{6}$/.test(code)) {
    const key = keyOf(u);
    const now = Math.floor(Date.now() / 1000 / STEP_SECONDS);
    // Lệch một khung về mỗi phía, phòng khi đồng hồ điện thoại chạy sai.
    for (const step of [now - 1, now, now + 1]) {
      if (step > Number(u.totp_step) && same(totp(key, step), code)) {
        await tx.count('UPDATE users SET totp_step = $2 WHERE id = $1', [u.id, step]);
        return 'app';
      }
    }
    return null;
  }
  const used = await tx.count('UPDATE users SET recovery_hashes = array_remove(recovery_hashes, $2) WHERE id = $1 AND $2 = ANY (recovery_hashes)', [u.id, recoveryHash(u.id, code)]);
  return used ? 'recovery' : null;
}

const OFF = `UPDATE users SET totp_on = false, totp_enc = NULL, totp_step = 0, recovery_hashes = '{}', updated_at = now() WHERE id = $1`;
const wrong = (field: string, message: string) => new Problem(422, 'VALIDATION', 'Dữ liệu chưa hợp lệ', [{ field, message }]);
const code = z.string().trim().min(6, 'Hãy nhập đủ mã').max(30);
const setupBody = z.object({ password: z.string().min(1).max(200) });
const onBody = z.object({ code });
const offBody = z.object({ password: z.string().min(1).max(200), code });

@Controller('api/v1')
export class TwoFactorController {
  private readonly limit = new RateLimit(20, 15 * 60_000);

  private async confirm(me: Actor, password: string) {
    this.limit.take(me.userId);
    const u = await asSystem((tx) => tx.one('SELECT password_hash FROM users WHERE id = $1', [me.userId]));
    if (!await checkPassword(u!.password_hash, password)) throw wrong('password', 'Mật khẩu không đúng');
  }
  private mine = (tx: Tx, me: Actor) => tx.one('SELECT * FROM users WHERE id = $1 FOR UPDATE', [me.userId]) as Promise<Row>;

  /** Bước 1: tạo khóa mới. Chưa có hiệu lực cho tới khi nhập đúng một mã ở bước 2. */
  @Need('self') @Post('me/two-factor/setup') @HttpCode(200)
  async setup(@Me() me: Actor, @Body(valid(setupBody)) b: z.infer<typeof setupBody>) {
    await this.confirm(me, b.password);
    const key = randomBytes(20);
    return asSystem(async (tx) => {
      const u = await this.mine(tx, me);
      if (u.totp_on) throw new Problem(409, 'TWO_FACTOR_ON', 'Đăng nhập hai lớp đang bật. Hãy tắt trước khi cài lại.');
      await tx.count('UPDATE users SET totp_enc = $2, totp_step = 0 WHERE id = $1', [u.id, seal('secrets', key.toString('base64'), `totp:${u.id}`)]);
      const secret = base32(key);
      return { secret, uri: `otpauth://totp/${encodeURIComponent(`WiFi Marketing:${u.username}`)}?secret=${secret}&issuer=${encodeURIComponent('WiFi Marketing')}` };
    });
  }

  /** Bước 2: bật, và trả mã dự phòng đúng một lần. */
  @Need('self') @Post('me/two-factor/enable') @HttpCode(200)
  async enable(@Me() me: Actor, @Body(valid(onBody)) b: z.infer<typeof onBody>) {
    this.limit.take(me.userId);
    return asSystem(async (tx) => {
      const u = await this.mine(tx, me);
      if (u.totp_on || !u.totp_enc) throw new Problem(409, 'TWO_FACTOR_STATE', 'Hãy bắt đầu cài đặt lại từ đầu');
      if (await useCode(tx, u, b.code) !== 'app') throw wrong('code', 'Mã không đúng. Hãy kiểm tra giờ trên điện thoại rồi nhập mã đang hiện.');
      const codes = Array.from({ length: RECOVERY_CODES }, () => base32(randomBytes(10)));
      await tx.count('UPDATE users SET totp_on = true, recovery_hashes = $2, updated_at = now() WHERE id = $1', [u.id, codes.map((c) => recoveryHash(u.id, c))]);
      await tx.count('UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL', [u.id, me.sessionId]);
      await audit(tx, me, 'two_factor_on', 'user', u.id);
      return { recovery_codes: codes.map((c) => c.match(/.{4}/g)!.join('-')) };
    });
  }

  @Need('self') @Post('me/two-factor/disable') @HttpCode(204)
  async disable(@Me() me: Actor, @Body(valid(offBody)) b: z.infer<typeof offBody>) {
    await this.confirm(me, b.password);
    await asSystem(async (tx) => {
      const u = await this.mine(tx, me);
      if (!u.totp_on) return;
      if (!await useCode(tx, u, b.code)) throw wrong('code', 'Mã không đúng hoặc đã dùng');
      await tx.count(OFF, [u.id]);
      await audit(tx, me, 'two_factor_off', 'user', u.id);
    });
  }

  /** Người quản lý tắt giúp khi người dùng mất điện thoại. */
  @Need('user:write') @Post('users/:id/two-factor/disable') @HttpCode(204)
  async disableFor(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    if (id === me.userId) throw new Problem(409, 'SELF', 'Hãy tắt trong mục Tài khoản của bạn, cần mật khẩu và mã');
    await asSystem(async (tx) => {
      const u = await tx.one('SELECT * FROM users WHERE id = $1 AND tenant_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE', [id, me.tenantId]);
      if (!u) throw notFound('tài khoản');
      await tx.count(OFF, [id]);
      await tx.count('UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
      await audit(tx, { ...me, tenantId: u.tenant_id }, 'two_factor_reset', 'user', id);
    });
  }
}
