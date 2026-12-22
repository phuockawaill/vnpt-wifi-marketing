import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { adapters, AuthResult, Grant, RedirectContext } from './adapters/index.js';
import { isHttps } from './config.js';
import { hashDevice, newToken, open, seal, uuid7 } from './crypto.js';
import { Row } from './db.js';
import { events, PortalEvent } from './events.js';
import { Problem, Public, RateLimit, valid } from './http.js';
import { fullConfig } from './networks.js';
import { findAp, findNetwork } from './portal-cache.js';
import { SessionParams } from './session-params.js';
import { escapeHtml, httpUrl, parseUserAgent } from './util.js';

const SESSION_MS = 15 * 60_000;
const AUTHORIZE_MS = 3000;
const GID = 'gid';

const sessionBody = z.object({
  network_key: z.string().max(50),
  query: z.record(z.string().max(100), z.string().max(4000)).refine((q) => Object.keys(q).length <= 50).default({}),
});
const eventBody = z.object({ type: z.literal('impression'), load_ms: z.number().min(0).max(600_000).optional() });
const authBody = z.object({ method: z.literal('click') });

/** Phiên cổng nằm trọn trong mã đã mã hóa gửi cho trình duyệt, nên máy chủ không cần lưu và chạy được nhiều bản. */
interface Session {
  sid: string;
  exp: number;
  key: string;
  ctx: RedirectContext;
  base: Omit<PortalEvent, 'id' | 'ts' | 'type' | 'latency_ms' | 'auth_method' | 'props'>;
  grant: Grant;
  landing: string;
}

function readSession(token: string): Session {
  try {
    const s: Session = JSON.parse(open('portal', Buffer.from(token, 'base64url'), 'session'));
    if (s.exp > Date.now()) return s;
  } catch { /* mã sai hoặc bị sửa: xử lý như hết hạn */ }
  throw new Problem(410, 'SESSION_EXPIRED', 'Phiên kết nối đã hết hạn, hãy tải lại trang');
}

/** Mã sự kiện cố định theo phiên: bấm hay gửi lại nhiều lần vẫn chỉ tính một lượt. */
function eventId(sid: string, type: string) {
  const h = createHash('sha256').update(`${sid}:${type}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
function record(s: Session, type: PortalEvent['type'], extra: Partial<PortalEvent> = {}) {
  events.push({
    ...s.base, type, ts: new Date().toISOString(), auth_method: '', latency_ms: null, props: {},
    id: type === 'auth_error' ? uuid7() : eventId(s.sid, type), ...extra,
  });
}

async function authorize(n: Row, s: Session): Promise<AuthResult> {
  const adapter = adapters.get(n.vendor);
  if (!adapter) return { ok: false, errorCode: 'NO_ADAPTER' };
  const cfg = fullConfig(n);
  let last: AuthResult = { ok: false, errorCode: 'UNREACHABLE' };
  for (let attempt = 0; attempt < 2; attempt++) {
    const signal = AbortSignal.timeout(AUTHORIZE_MS);
    try {
      last = await adapter.authorize(cfg, s.ctx, s.grant, signal);
      if (last.ok) return last;
    } catch (e) {
      last = { ok: false, errorCode: signal.aborted ? 'TIMEOUT' : 'UNREACHABLE' };
      console.error(`Mở mạng lỗi (network ${n.id}, lần ${attempt + 1}):`, (e as Error).message);
    }
  }
  return last;
}

@Public()
@Controller()
export class PortalController {
  // Khách cùng một địa điểm thường ra Internet chung một IP, nên giới hạn chặt theo thiết bị và nới theo IP.
  private readonly perDevice = new RateLimit(30, 60_000);
  private readonly perIp = new RateLimit(1200, 60_000);

  @Get('p/:key')
  page(@Param('key') key: string, @Res() res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(`<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>WiFi</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="/static/portal.css">
</head>
<body data-network="${escapeHtml(key)}">
<main>
  <svg class="mark" viewBox="0 0 48 48" aria-hidden="true"><path d="M6 19a26 26 0 0 1 36 0M12.5 26a17 17 0 0 1 23 0M19 33a8 8 0 0 1 10 0"/><circle cx="24" cy="39" r="2.6"/></svg>
  <h1 id="title">WiFi</h1>
  <p id="message" role="status" aria-live="polite"></p>
  <button id="connect" type="button" hidden></button>
  <p id="note"></p>
</main>
<noscript><p>Hãy bật JavaScript để kết nối WiFi. Please enable JavaScript to connect.</p></noscript>
<script src="/static/portal.js"></script>
</body>
</html>`);
  }

  @Post('portal/v1/sessions') @HttpCode(200)
  async create(@Body(valid(sessionBody)) b: z.infer<typeof sessionBody>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.perIp.take(req.ip ?? '', res);
    const n = await findNetwork(b.network_key);
    const adapter = n && adapters.get(n.vendor);
    if (!n || !adapter) throw new Problem(404, 'NETWORK_NOT_FOUND', 'Không tìm thấy mạng WiFi này');

    const ctx = adapter.parseRedirect(b.query);
    let gid = String(req.cookies?.[GID] ?? '');
    if (!/^[\w-]{43}$/.test(gid)) gid = newToken();
    res.cookie(GID, gid, { httpOnly: true, secure: isHttps, sameSite: 'lax', maxAge: 365 * 86_400_000 });
    const device = hashDevice(ctx.clientMac ?? gid);
    this.perDevice.take(device, res);

    const ap = ctx.apMac ? await findAp(n.id, ctx.apMac) : null;
    if (!ap) console.warn(`Network ${n.id}: AP ${ctx.apMac ?? '(không gửi MAC)'} chưa khai báo, dùng cấu hình mặc định`);
    const p: SessionParams = { ...n.session_defaults, ...ap?.session_overrides };
    const ua = parseUserAgent(String(req.headers['user-agent'] ?? ''));
    const s: Session = {
      sid: uuid7(), exp: Date.now() + SESSION_MS, key: b.network_key, ctx,
      base: {
        tenant_id: n.tenant_id, network_id: n.id, location_id: ap?.location_id ?? null, ap_id: ap?.ap_id ?? null,
        device_hash: device, os: ua.os, device_type: ua.device, browser: ua.browser,
      },
      grant: { durationMin: p.duration_min, downKbps: p.down_kbps, upKbps: p.up_kbps, quotaMb: p.quota_mb },
      landing: ap?.landing_url || n.landing_url || '',
    };
    record(s, 'portal_open', { props: ap ? {} : { unknown_ap: true } });
    return {
      session_token: seal('portal', JSON.stringify(s), 'session').toString('base64url'),
      location_name: ap?.name ?? n.tenant_name, auth_methods: ['click'], min_wait_s: 0, duration_min: p.duration_min,
    };
  }

  @Post('portal/v1/sessions/:token/events') @HttpCode(204)
  event(@Param('token') token: string, @Body(valid(eventBody)) b: z.infer<typeof eventBody>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.perIp.take(req.ip ?? '', res);
    record(readSession(token), b.type, { latency_ms: b.load_ms === undefined ? null : Math.round(b.load_ms) });
  }

  @Post('portal/v1/sessions/:token/auth') @HttpCode(200)
  async auth(@Param('token') token: string, @Body(valid(authBody)) b: z.infer<typeof authBody>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.perIp.take(req.ip ?? '', res);
    const s = readSession(token);
    this.perDevice.take(s.base.device_hash, res);
    const n = await findNetwork(s.key);
    if (!n) throw new Problem(404, 'NETWORK_NOT_FOUND', 'Không tìm thấy mạng WiFi này');

    const started = Date.now();
    const r = await authorize(n, s);
    const latency_ms = Date.now() - started;
    if (!r.ok) {
      record(s, 'auth_error', { auth_method: b.method, latency_ms, props: { code: r.errorCode } });
      throw new Problem(503, 'CONTROLLER_UNAVAILABLE', 'Thiết bị WiFi chưa phản hồi, hãy thử lại');
    }
    record(s, 'auth_success', { auth_method: b.method, latency_ms });
    const redirect_url = httpUrl(s.landing) ?? s.ctx.originalUrl;
    return r.mode === 'done' ? { mode: 'done', redirect_url } : { mode: r.mode, post_url: r.postUrl, fields: r.fields, redirect_url };
  }
}
