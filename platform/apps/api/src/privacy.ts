// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { hashPii, open, seal } from './crypto.js';
import { asSystem, asTenant, Row } from './db.js';
import { browserOf, eraseGuest, fullGuest, OWN_GUEST, subjectHash } from './guests.js';
import { audit, clientOf, Problem, Public, RateLimit, valid } from './http.js';
import { sendOtp, verifyOtp } from './otp.js';
import { findNetwork } from './portal-cache.js';
import { settingsOf } from './settings.js';
import { readTicket, startLogin } from './social.js';
import { SOCIAL, SOCIAL_NAMES } from './social-providers.js';
import { brandMark, escapeHtml } from './util.js';

const TOKEN_MS = 15 * 60_000;
const otpBody = z.object({ phone: z.string().max(20), channel: z.enum(['sms', 'zalo']) });
const verifyBody = z.object({ phone: z.string().max(20), code: z.string().regex(/^\d{6}$/, 'Mã gồm 6 chữ số') });
const socialStart = z.object({ provider: z.enum(SOCIAL) });
const ticketBody = z.object({ ticket: z.string().max(4000) });
const actBody = z.object({ token: z.string().max(2000), action: z.enum(['withdraw', 'delete']) });

/** Trang công khai để khách đọc chính sách, xem, rút đồng ý và xóa dữ liệu của mình (FR-CRM-06). */
@Public()
@Controller()
export class PrivacyController {
  private readonly perIp = new RateLimit(60, 60_000);

  private async network(key: string): Promise<Row> {
    const n = await findNetwork(key);
    if (!n) throw new Problem(404, 'NETWORK_NOT_FOUND', 'Không tìm thấy mạng WiFi này');
    return n;
  }

  @Get('p/:key/privacy')
  async page(@Param('key') key: string, @Req() req: Request, @Res() res: Response) {
    const n = await this.network(key);
    const policy = await asSystem((tx) => tx.one('SELECT version, body, created_at FROM privacy_policies WHERE tenant_id = $1 ORDER BY version DESC LIMIT 1', [n.tenant_id]));
    const browser = browserOf(req.cookies);
    const own = !!browser && !!await asTenant(n.tenant_id, (tx) => tx.one(OWN_GUEST, [n.tenant_id, browser]));
    const s = settingsOf(n.tenant_settings);
    const channels = [s.otp_sms !== 'off' && ['sms', 'SMS'], s.otp_zalo !== 'off' && ['zalo', 'Zalo']].filter(Boolean) as string[][];
    const logins = SOCIAL.filter((p) => s[`social_${p}`] !== 'off');
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(`<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dữ liệu của bạn · ${escapeHtml(n.tenant_name)}</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="/static/portal.css">
</head>
<body class="page" data-network="${escapeHtml(key)}" style="--accent:${s.brand_accent}">
<main class="document">
  ${s.brand_logo ? brandMark(s.brand_logo) : ''}
  <h1>Dữ liệu của bạn</h1>
  <p class="soft">${escapeHtml(n.tenant_name)}</p>
  <section>
    <h2>Chính sách dữ liệu</h2>
    ${policy ? policy.body.split(/\n{2,}/).map((x: string) => `<p>${escapeHtml(x).replace(/\n/g, '<br>')}</p>`).join('\n    ') : '<p>Đơn vị chưa công bố chính sách và không thu dữ liệu cá nhân qua WiFi.</p>'}
    ${s.privacy_contact ? `<p>Liên hệ: ${escapeHtml(s.privacy_contact)}</p>` : ''}
  </section>
  <section>
    <h2>Xem, rút đồng ý hoặc xóa dữ liệu</h2>
    ${own ? '<div id="own"><p>Bạn đã gửi thông tin trên chính máy này, nên xem được ngay.</p><button type="button">Xem dữ liệu của tôi</button></div>' : ''}
    ${channels.length || logins.length ? `<form id="ask"${channels.length ? '' : ' hidden'}>
      <p>Nhập số điện thoại bạn đã dùng để kết nối. Chúng tôi gửi một mã để xác nhận số đó là của bạn.</p>
      <label>Số điện thoại<input name="phone" type="tel" inputmode="tel" autocomplete="tel" required></label>
      <label${channels.length > 1 ? '' : ' hidden'}>Nhận mã qua<select name="channel">${channels.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>
      <button>Nhận mã</button>
    </form>
    <form id="check" hidden><label>Mã 6 số<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label><button>Xem dữ liệu</button></form>
    ${logins.length ? `<div id="logins"><p>${channels.length ? 'Hoặc đ' : 'Đ'}ăng nhập bằng tài khoản bạn đã dùng để kết nối.</p>${logins.map((p) => `<button type="button" class="plain" data-provider="${p}">${SOCIAL_NAMES[p]}</button>`).join('')}</div>` : ''}
` : own ? '' : `<p>Hãy mở lại trang này trên chính máy và trình duyệt bạn đã dùng để gửi thông tin, hoặc liên hệ ${escapeHtml(s.privacy_contact || n.tenant_name)}.</p>`}
    <p id="status" role="status" aria-live="polite"></p>
    <div id="result" hidden></div>
  </section>
</main>
<script src="/static/privacy.js"></script>
</body>
</html>`);
  }

  @Post('portal/v1/privacy/:key/otp') @HttpCode(202)
  async otp(@Param('key') key: string, @Body(valid(otpBody)) b: z.infer<typeof otpBody>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.perIp.take(req.ip ?? '', res);
    const n = await this.network(key);
    return sendOtp(n.tenant_id, n.timezone, settingsOf(n.tenant_settings), 'privacy', b.channel, b.phone, `privacy:${req.ip}`);
  }

  @Post('portal/v1/privacy/:key/verify') @HttpCode(200)
  async verify(@Param('key') key: string, @Body(valid(verifyBody)) b: z.infer<typeof verifyBody>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.perIp.take(req.ip ?? '', res);
    const n = await this.network(key);
    const phone = await verifyOtp(n.tenant_id, 'privacy', b.phone, b.code);
    return this.reveal(n.tenant_id, 'SELECT id FROM guests WHERE phone_hash = $1', [hashPii(n.tenant_id, phone)]);
  }

  @Post('portal/v1/privacy/:key/social') @HttpCode(200)
  async social(@Param('key') key: string, @Body(valid(socialStart)) b: z.infer<typeof socialStart>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.perIp.take(req.ip ?? '', res);
    return startLogin(res, await this.network(key), key, b.provider, `privacy:${key}`);
  }
  @Post('portal/v1/privacy/:key/ticket') @HttpCode(200)
  async ticket(@Param('key') key: string, @Body(valid(ticketBody)) b: z.infer<typeof ticketBody>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.perIp.take(req.ip ?? '', res);
    const n = await this.network(key);
    const t = readTicket(b.ticket, `privacy:${key}`);
    return this.reveal(n.tenant_id, 'SELECT guest_id AS id FROM guest_identities WHERE provider = $1 AND subject_hash = $2', [t.provider, subjectHash(n.tenant_id, t.provider, t.subject)]);
  }

  /** Khách trả lời khảo sát không để lại số điện thoại: nhận ra bằng cookie của chính trình duyệt đã gửi phiếu, không dựa vào địa chỉ MAC vì MAC giả được. */
  @Post('portal/v1/privacy/:key/device') @HttpCode(200)
  async device(@Param('key') key: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.perIp.take(req.ip ?? '', res);
    const n = await this.network(key), browser = browserOf(req.cookies);
    return browser ? this.reveal(n.tenant_id, OWN_GUEST, [n.tenant_id, browser]) : { guest: null };
  }

  /** Dữ liệu của khách vừa chứng minh được mình là ai, kèm mã để rút đồng ý hoặc xóa. */
  private reveal(tenantId: string, find: string, params: unknown[]) {
    return asTenant(tenantId, async (tx) => {
      const g = await tx.one(find, params);
      if (!g) return { guest: null };
      const token = seal('portal', JSON.stringify({ tenant: tenantId, guest: g.id, exp: Date.now() + TOKEN_MS }), 'privacy').toString('base64url');
      return { guest: await fullGuest(tx, g.id), token };
    });
  }

  @Post('portal/v1/privacy/act') @HttpCode(200)
  async act(@Body(valid(actBody)) b: z.infer<typeof actBody>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.perIp.take(req.ip ?? '', res);
    let t: { tenant: string; guest: string; exp: number };
    try {
      t = JSON.parse(open('portal', Buffer.from(b.token, 'base64url'), 'privacy'));
      if (t.exp < Date.now()) throw new Error();
    } catch {
      throw new Problem(410, 'SESSION_EXPIRED', 'Phiên đã hết hạn, hãy lấy mã mới');
    }
    await asTenant(t.tenant, async (tx) => {
      if (!await tx.one('SELECT 1 FROM guests WHERE id = $1 FOR UPDATE', [t.guest])) return;
      if (b.action === 'delete') await eraseGuest(tx, t.tenant, t.guest);
      else {
        await tx.count('UPDATE consents SET withdrawn_at = now() WHERE guest_id = $1 AND withdrawn_at IS NULL', [t.guest]);
        await tx.count(`UPDATE pixel_consents p SET withdrawn_at = now() FROM guest_devices d
          WHERE d.guest_id = $1 AND d.tenant_id = p.tenant_id AND d.device_hash = p.device_hash AND p.withdrawn_at IS NULL`, [t.guest]);
      }
      await audit(tx, { tenantId: t.tenant, name: 'Khách', ...clientOf(req) }, b.action === 'delete' ? 'self_delete' : 'withdraw', 'guest', t.guest);
    });
    return { ok: true };
  }
}
