// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Controller, Get, Param, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { isHttps } from './config.js';
import { newToken, open, seal } from './crypto.js';
import { Row } from './db.js';
import { Problem, Public, RateLimit, valid } from './http.js';
import { findNetwork } from './portal-cache.js';
import { settingsOf } from './settings.js';
import { SOCIAL, Social, socialChannelOf, SOCIAL_NAMES, SocialProfile } from './social-providers.js';
import { escapeHtml } from './util.js';

const COOKIE = 'oauth';
const LOGIN_MS = 10 * 60_000;
const TICKET_MS = 5 * 60_000;

/** Việc đang làm dở, nằm trong cookie đã mã hóa của đúng trình duyệt đã bắt đầu. */
interface Login { state: string; provider: Social; key: string; for: string; consent?: { policy_version: number; marketing: boolean }; exp: number }
/** Kết quả đăng nhập, gửi về trang qua phần # của địa chỉ nên không nằm trong nhật ký máy chủ nào. */
interface Ticket extends SocialProfile { provider: Social; for: string; consent?: Login['consent']; exp: number }

const pack = (v: object, use: string) => seal('portal', JSON.stringify(v), use).toString('base64url');
function unpack<T extends { exp: number }>(raw: unknown, use: string): T | null {
  try {
    const v: T = JSON.parse(open('portal', Buffer.from(String(raw), 'base64url'), use));
    return v.exp > Date.now() ? v : null;
  } catch {
    return null;
  }
}

/** `purpose` buộc kết quả vào đúng phiên cổng hoặc đúng trang dữ liệu đã bắt đầu. */
export function startLogin(res: Response, n: Row, key: string, provider: Social, purpose: string, consent?: Login['consent']) {
  const channel = socialChannelOf(settingsOf(n.tenant_settings)[`social_${provider}`]);
  if (!channel) throw new Problem(409, 'CHANNEL_OFF', `Đăng nhập bằng ${SOCIAL_NAMES[provider]} đang tắt`);
  const state = newToken();
  const login: Login = { state, provider, key, for: purpose, consent, exp: Date.now() + LOGIN_MS };
  res.cookie(COOKIE, pack(login, 'oauth'), { httpOnly: true, secure: isHttps, sameSite: 'lax', maxAge: LOGIN_MS, path: '/oauth' });
  return { url: channel.startUrl(provider, state) };
}
export function readTicket(raw: string, purpose: string): Ticket {
  const t = unpack<Ticket>(raw, 'oauth-ticket');
  if (!t || t.for !== purpose) throw new Problem(410, 'SOCIAL_EXPIRED', 'Lần đăng nhập này đã hết hạn, hãy thử lại');
  return t;
}

const provider = valid(z.enum(SOCIAL));
const query = valid(z.record(z.string().max(100), z.string().max(4000)));

@Public()
@Controller('oauth/:provider')
export class SocialController {
  private readonly perIp = new RateLimit(300, 60_000);

  private current(req: Request, provider: Social, q: Record<string, string>): Login | null {
    const l = unpack<Login>(req.cookies?.[COOKIE], 'oauth');
    return l && l.provider === provider && l.state === q.state ? l : null;
  }

  @Get('callback')
  async callback(@Param('provider', provider) p: Social, @Query(query) q: Record<string, string>, @Req() req: Request, @Res() res: Response) {
    this.perIp.take(req.ip ?? '', res);
    res.setHeader('Cache-Control', 'no-store');
    const l = this.current(req, p, q);
    // Không còn biết khách từ mạng nào tới: không có nơi an toàn để chuyển về.
    if (!l) return void res.status(410).type('html').send(html('Đăng nhập đã hết hạn', '<p>Hãy mở lại trang WiFi rồi đăng nhập lại.</p>'));
    res.clearCookie(COOKIE, { path: '/oauth' });
    const back = `/p/${encodeURIComponent(l.key)}${l.for.startsWith('privacy:') ? '/privacy' : ''}`;
    try {
      const n = await findNetwork(l.key);
      const channel = n && socialChannelOf(settingsOf(n.tenant_settings)[`social_${p}`]);
      if (!channel || q.error) throw new Error(q.error ? 'khách không đồng ý' : 'kênh đã tắt');
      const profile = await channel.profile(p, q);
      const ticket: Ticket = { subject: profile.subject, name: profile.name.slice(0, 100), email: profile.email, provider: p, for: l.for, consent: l.consent, exp: Date.now() + TICKET_MS };
      res.redirect(303, `${back}#social=${pack(ticket, 'oauth-ticket')}`);
    } catch (e) {
      console.error(`Đăng nhập ${p} không xong:`, (e as Error).message);
      res.redirect(303, `${back}#social=failed`);
    }
  }

  /** Trang thay cho nhà cung cấp thật. Cố ý không giống giao diện của Google, Facebook hay Zalo. */
  @Get('gia-lap')
  async simulator(@Param('provider', provider) p: Social, @Query(query) q: Record<string, string>, @Req() req: Request, @Res() res: Response) {
    this.perIp.take(req.ip ?? '', res);
    const l = this.current(req, p, q);
    const n = l && await findNetwork(l.key);
    if (!n || settingsOf(n.tenant_settings)[`social_${p}`] !== 'simulator') throw new Problem(404, 'NOT_FOUND', 'Không tìm thấy trang');
    res.setHeader('Cache-Control', 'no-store');
    const state = escapeHtml(l!.state);
    res.type('html').send(html('Đăng nhập giả lập', `
  <p>Trang này thay cho ${SOCIAL_NAMES[p]} khi chạy thử, không phải trang của ${SOCIAL_NAMES[p]}. Đừng nhập mật khẩu ở đây.</p>
  <form action="callback" method="get">
    <input type="hidden" name="state" value="${state}">
    <label>Tên<input name="name" value="Khách thử" maxlength="100" required></label>
    <label>Email (không bắt buộc)<input name="email" type="email" maxlength="200"></label>
    <button>Đồng ý và tiếp tục</button>
  </form>
  <p><a href="callback?error=access_denied&amp;state=${state}">Hủy</a></p>`));
  }
}
const html = (title: string, body: string) => `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="/static/portal.css">
<script src="/static/noel.js?v=2"></script>
</head>
<body class="page">
<main class="document"><h1>${title}</h1><section>${body}</section></main>
</body>
</html>`;
