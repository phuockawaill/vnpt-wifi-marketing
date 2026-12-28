// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { adapters, AuthResult, Grant, RedirectContext } from './adapters/index.js';
import { noteCall } from './adapters/heard.js';
import type { Ssid } from './networks.js';
import { activeCampaigns, countGoal, choose, clockAt, counters, Place } from './ads.js';
import { isHttps } from './config.js';
import { CreativeDocument, find, Method, methodsOf, waitOf } from './creative-doc.js';
import { baseOf } from './domains.js';
import { hashDevice, newToken, open, seal, uuid7 } from './crypto.js';
import { asSystem, asTenant, Row } from './db.js';
import { events, PortalEvent } from './events.js';
import { parseBirthday } from './birthday.js';
import { answersBody, browserOf, checkAnswers, GID, NOBODY, recognise, saveAnswers, saveBirthday, saveGuest } from './guests.js';
import { Problem, Public, RateLimit, valid } from './http.js';
import { fullConfig } from './networks.js';
import { normalizePhone, sendOtp, verifyOtp } from './otp.js';
import { Carrier, CARRIERS, isCarrier } from './carriers.js';
import { allowPixel, hasPixel, pixelAllowed, pixelUrls, refusePixel } from './pixels.js';
import { findAp, findNetwork, portalCache } from './portal-cache.js';
import { SessionParams } from './session-params.js';
import { settingsOf } from './settings.js';
import { readTicket, startLogin } from './social.js';
import { SOCIAL } from './social-providers.js';
import { brandMark, escapeHtml, httpUrl, parseUserAgent } from './util.js';
import { redeem } from './vouchers.js';

const SESSION_MS = 15 * 60_000;
const AUTHORIZE_MS = 3000;
/** Quá thời gian này mà chưa chọn được quảng cáo thì khách thấy trang kết nối mặc định. */
const ADS_MS = 1500;

/** Kiểu dáng và mã chạy nằm sẵn trong trang chào: máy khách chưa có mạng, mỗi lượt tải thêm đều làm khách phải chờ. */
const asset = (name: string) => readFileSync(path.join(import.meta.dirname, '..', 'public', name), 'utf8');
const CSS = asset('portal.css');
const SCRIPTS = [asset('render.js'), asset('portal.js')];
const SCRIPT_CSP = `script-src 'self' ${SCRIPTS.map((x) => `'sha256-${createHash('sha256').update(x).digest('base64')}'`).join(' ')}`;

const sessionBody = z.object({
  network_key: z.string().max(50),
  query: z.record(z.string().max(100), z.string().max(4000)).refine((q) => Object.keys(q).length <= 50).default({}),
});
const eventBody = z.object({ type: z.enum(['impression', 'video_complete', 'link_click']), load_ms: z.number().min(0).max(600_000).optional() });
const consent = z.object({ policy_version: z.number().int(), marketing: z.boolean().default(false) }).optional();
const authBody = z.discriminatedUnion('method', [
  z.object({ method: z.literal('click') }),
  z.object({ method: z.literal('survey'), answers: answersBody, consent }),
  z.object({ method: z.literal('otp'), phone: z.string().max(20), code: z.string().regex(/^\d{6}$/, 'Mã gồm 6 chữ số'), birthday: z.string().max(10).default(''), consent }),
  z.object({ method: z.literal('social'), ticket: z.string().max(4000) }),
  z.object({ method: z.literal('voucher'), code: z.string().trim().min(1).max(30) }),
]);
type AuthBody = z.infer<typeof authBody>;
const otpBody = z.object({ phone: z.string().max(20) });
const socialBody = z.object({ provider: z.enum(SOCIAL), consent });
const pixelBody = z.object({ agree: z.boolean(), policy_version: z.number().int() });
const CONSENT_NEEDED = ['survey', 'otp', 'social'];

/** Phiên cổng nằm trọn trong mã đã mã hóa gửi cho trình duyệt, nên máy chủ không cần lưu và chạy được nhiều bản. */
interface Session {
  sid: string;
  exp: number;
  key: string;
  ctx: RedirectContext;
  base: Omit<PortalEvent, 'id' | 'ts' | 'type' | 'latency_ms' | 'auth_method' | 'props'>;
  grant: Grant;
  landing: string;
  day: string;
  /** Cách kết nối được phép; khách quen luôn được bấm nút. */
  methods: Method[];
  version: string | null;
  /** Không cho kết nối trước thời điểm này (chờ xem video). */
  after: number;
}

const pack = (s: Session) => seal('portal', JSON.stringify(s), 'session').toString('base64url');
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
    // Khách vừa vào sóng thì bộ điều khiển có thể chưa thấy máy của khách ngay.
    if (attempt) await new Promise((r) => setTimeout(r, 800));
    const signal = AbortSignal.timeout(adapter.timeoutMs ?? AUTHORIZE_MS);
    try {
      last = await adapter.authorize(cfg, s.ctx, s.grant, signal, s.key);
      if (last.ok) return last;
    } catch (e) {
      last = { ok: false, errorCode: signal.aborted ? 'TIMEOUT' : 'UNREACHABLE' };
      console.error(`Mở mạng lỗi (network ${n.id}, lần ${attempt + 1}):`, (e as Error).message);
    }
  }
  return last;
}

/** Nội dung một phiên bản không đổi sau khi duyệt, nên đọc từ bộ nhớ đệm. */
async function documentOf(versionId: string): Promise<CreativeDocument> {
  const v = await portalCache.get(`v:${versionId}`, () => asSystem((tx) => tx.one('SELECT document FROM creative_versions WHERE id = $1', [versionId])));
  if (!v) throw new Problem(410, 'SESSION_EXPIRED', 'Nội dung đã thay đổi, hãy tải lại trang');
  return v.document;
}

/** Trang chỉ dành cho một nhà mạng thì chặn số mạng khác trước khi gửi mã, để không tốn tin nhắn. */
function needCarrier(block: { carrier: '' | Carrier }, raw: string) {
  const phone = normalizePhone(raw);
  if (!block.carrier || !phone || isCarrier(block.carrier, phone)) return; // số sai dạng thì sendOtp và verifyOtp báo
  const { name, prefixes } = CARRIERS[block.carrier];
  throw new Problem(422, 'CARRIER_NOT_ALLOWED', `Số này không phải đầu số ${name} (${prefixes.join(', ')}). Hãy nhập số ${name} hoặc hỏi nhân viên tại đây.`);
}

/** Mọi lỗi ở phần quảng cáo đều không được chặn khách ra Internet: lỗi hay chậm thì trả về null. */
export async function pickAd(n: Row, place: Omit<Place, 'network_id'>, device: string, ua: ReturnType<typeof parseUserAgent>) {
  if (!n.licensed) return null;
  const work = async () => {
    const list = await activeCampaigns(n.tenant_id, n.timezone);
    if (!list.length) return null;
    const known = await recognise(n.tenant_id, device, n.timezone).catch((e) => {
      console.error('Không đọc được hồ sơ khách:', e.message);
      return NOBODY;
    });
    const now = clockAt(n.timezone);
    const saved = (id: string) => known.shown_today[id] ?? 0;
    const pick = choose(list, { ...place, network_id: n.id }, { ...known, os: ua.os, device_type: ua.device, browser: ua.browser, hour: Math.floor(now.minute / 60), weekday: now.weekday }, now,
      (c) => counters.of(n.tenant_id, c.id, place.location_id, now.day), (c) => counters.seen(c.id, device, now.day, saved(c.id)), device);
    return pick && { ...pick, known, day: now.day, saved: saved(pick.campaign.id) };
  };
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work(), new Promise<null>((r) => { timer = setTimeout(() => { console.error('Chọn quảng cáo quá lâu, dùng trang mặc định'); r(null); }, ADS_MS); })]);
  } catch (e) {
    console.error('Không chọn được quảng cáo, dùng trang mặc định:', (e as Error).message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Có chiến dịch dùng pixel thì trang cổng mới được gọi ra tên miền khác. Đối tác hay chuyển hướng qua nhiều tên miền nên không liệt kê được. */
async function usesPixels(key: string): Promise<boolean> {
  const work = async () => {
    const n = await findNetwork(key);
    return !!n?.licensed && !!n.policy_version && (await activeCampaigns(n.tenant_id, n.timezone)).some(hasPixel);
  };
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([work(), new Promise<boolean>((r) => { timer = setTimeout(r, ADS_MS, false); })]).catch(() => false).finally(() => clearTimeout(timer));
}

/** Đọc chậm hay lỗi thì dùng hình mặc định, trang chào không được chờ. */
async function brandOf(key: string) {
  let timer: NodeJS.Timeout | undefined;
  const work = findNetwork(key).then((n) => (n ? settingsOf(n.tenant_settings) : null));
  return Promise.race([work, new Promise<null>((r) => { timer = setTimeout(r, ADS_MS, null); })]).catch(() => null).finally(() => clearTimeout(timer));
}

/** Đọc sẵn AP của khách trong lúc máy khách đang tải trang, để lượt mở phiên ngay sau đó không phải chờ. */
async function warm(key: string, query: Record<string, unknown>) {
  const n = await findNetwork(key);
  const flat = Object.fromEntries(Object.entries(query).filter((e): e is [string, string] => typeof e[1] === 'string'));
  const mac = n && adapters.get(n.vendor)?.parseRedirect(flat).apMac;
  if (mac) await findAp(n.id, mac);
}

@Public()
@Controller()
export class PortalController {
  // Khách cùng một địa điểm thường ra Internet chung một IP, nên giới hạn chặt theo thiết bị và nới theo IP.
  private readonly perDevice = new RateLimit(30, 60_000);
  private readonly perIp = new RateLimit(3000, 60_000);
  private readonly wrongVouchers = new RateLimit(30, 10 * 60_000);

  @Get('p/:key')
  async page(@Param('key') key: string, @Req() req: Request, @Res() res: Response) {
    void warm(key, req.query).catch(() => {});
    const [brand, pixels] = await Promise.all([brandOf(key), usesPixels(key)]);
    res.setHeader('Content-Security-Policy', `${res.getHeader('Content-Security-Policy')}; ${SCRIPT_CSP}${pixels ? "; connect-src 'self' https:" : ''}`);
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(`<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>WiFi</title>
<link rel="icon" href="data:,">
<style>${CSS}</style>
</head>
<body data-network="${escapeHtml(key)}"${brand ? ` style="--accent:${brand.brand_accent}"` : ''}>
<main id="creative" hidden></main>
<main id="plain">
  ${brandMark(brand?.brand_logo)}
  <h1 id="title">WiFi</h1>
  <p id="message" role="status" aria-live="polite"></p>
  <button id="connect" type="button" hidden></button>
</main>
<footer hidden></footer>
<noscript><p>Hãy bật JavaScript để kết nối WiFi. Please enable JavaScript to connect.</p></noscript>
${SCRIPTS.map((x) => `<script>${x}</script>`).join('\n')}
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
    if (n.domain && req.hostname === n.domain) ctx.base = baseOf(n);
    if (ctx.clientMac && !adapter.portalPath) noteCall(b.network_key, 'login', '');
    let gid = String(req.cookies?.[GID] ?? '');
    if (!/^[\w-]{43}$/.test(gid)) gid = newToken();
    res.cookie(GID, gid, { httpOnly: true, secure: isHttps, sameSite: 'lax', maxAge: 365 * 86_400_000 });
    const device = hashDevice(ctx.clientMac ?? gid);
    this.perDevice.take(device, res);

    const ap = ctx.apMac ? await findAp(n.id, ctx.apMac) : null;
    if (!ap) console.warn(`Network ${n.id}: AP ${ctx.apMac ?? '(không gửi MAC)'} chưa khai báo, dùng cấu hình mặc định`);
    const ua = parseUserAgent(String(req.headers['user-agent'] ?? ''));
    const ssid = (n.ssids as Ssid[]).find((x) => x.name === ctx.ssid);
    // Sóng nội bộ dành cho nhân viên nên không hiện quảng cáo.
    const ad = ssid?.kind === 'staff' ? null : await pickAd(n, { ap_id: ap?.ap_id ?? null, ssid: ssid?.id ?? null, location_id: ap?.location_id ?? null, category: ap?.category ?? '', ward: ap?.ward ?? '' }, device, ua);
    const p: SessionParams = { ...n.session_defaults, ...ap?.session_overrides, ...ssid?.limits, ...ad?.campaign.session_limits };
    const settings = settingsOf(n.tenant_settings);
    let doc = ad?.creative.document ?? null;
    if (doc) {
      // Kênh gửi mã hoặc chính sách vừa bị tắt: bỏ khối đó, khách vẫn còn cách khác để vào mạng.
      const off = (b: CreativeDocument['blocks'][number]) => (b.type === 'otp' && settings[`otp_${b.channel}`] === 'off') || (CONSENT_NEEDED.includes(b.type) && !n.policy_version);
      doc = { ...doc, blocks: doc.blocks.map((b) => (b.type === 'social' ? { ...b, providers: b.providers.filter((p) => settings[`social_${p}`] !== 'off') } : b))
        .filter((b) => !off(b) && !(b.type === 'social' && !b.providers.length)) };
    }
    const known = ad?.known;
    // Trang dành cho một nhà mạng: khách quen chỉ được vào thẳng khi số đã xác thực thuộc nhà mạng đó.
    const carrier = doc && find(doc, 'otp')?.carrier;
    const returning = !!known && (((!carrier || isCarrier(carrier, known.phone_prefix)) && !!known.verified_at && p.returning_days > 0 && Date.now() - known.verified_at.getTime() < p.returning_days * 86_400_000) || known.answered.includes(ad.creative.id));
    const methods = doc ? methodsOf(doc) : [];
    if (!methods.length || (returning && !methods.includes('click') && methods.some((m) => CONSENT_NEEDED.includes(m)))) methods.push('click');
    const wait = doc ? waitOf(doc) : 0;
    const s: Session = {
      sid: uuid7(), exp: Date.now() + SESSION_MS, key: b.network_key, ctx,
      base: {
        tenant_id: n.tenant_id, network_id: n.id, location_id: ap?.location_id ?? null, ap_id: ap?.ap_id ?? null,
        campaign_id: ad?.campaign.id ?? null, creative_id: ad?.creative.id ?? null,
        device_hash: device, os: ua.os, device_type: ua.device, browser: ua.browser,
      },
      grant: { durationMin: p.duration_min, downKbps: p.down_kbps, upKbps: p.up_kbps, quotaMb: p.quota_mb },
      landing: ad?.campaign.landing_url || ap?.landing_url || n.landing_url || '',
      day: ad?.day ?? '', methods, version: ad?.creative.version_id ?? null, after: Date.now() + wait * 1000,
    };
    if (ad) {
      counters.hold(ad.campaign.id, s.sid, s.base.location_id);
      counters.show(ad.campaign.id, device, ad.day, ad.saved);
    }
    let pixel = null;
    if (ad && n.policy_version && hasPixel(ad.campaign)) {
      // Lỗi khi đọc thì coi như khách chưa đồng ý.
      const agreed = await asTenant(n.tenant_id, (tx) => pixelAllowed(tx, device, ad.campaign)).catch(() => false);
      pixel = { partner: ad.campaign.pixel_partner, urls: agreed ? pixelUrls(ad.campaign, s.base.location_id) : null };
    }
    record(s, 'portal_open', { props: ap ? {} : { unknown_ap: true } });
    return {
      session_token: pack(s),
      location_name: ap?.name ?? n.tenant_name, auth_methods: methods, min_wait_s: wait, duration_min: p.duration_min,
      creative: doc, returning, policy_version: n.policy_version ?? null, pixel,
    };
  }

  @Post('portal/v1/sessions/:token/events') @HttpCode(204)
  event(@Param('token') token: string, @Body(valid(eventBody)) b: z.infer<typeof eventBody>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.perIp.take(req.ip ?? '', res);
    record(readSession(token), b.type, { latency_ms: b.load_ms === undefined ? null : Math.round(b.load_ms) });
  }

  /** Khách cho phép hoặc rút lại việc đối tác ghi nhận lượt xem, bấm. Chỉ khách đã cho phép mới nhận được địa chỉ pixel. */
  @Post('portal/v1/sessions/:token/pixel') @HttpCode(200)
  async pixel(@Param('token') token: string, @Body(valid(pixelBody)) b: z.infer<typeof pixelBody>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.perIp.take(req.ip ?? '', res);
    const s = readSession(token);
    this.perDevice.take(s.base.device_hash, res);
    const n = await findNetwork(s.key);
    const c = n && (await activeCampaigns(n.tenant_id, n.timezone)).find((x) => x.id === s.base.campaign_id);
    if (!n || !c || !hasPixel(c)) return { urls: null };
    if (!b.agree) {
      await asTenant(n.tenant_id, (tx) => refusePixel(tx, s.base.device_hash, c));
      return { urls: null };
    }
    this.agreed({ policy_version: b.policy_version, marketing: false }, n);
    await asTenant(n.tenant_id, (tx) => allowPixel(tx, n.tenant_id, s.base.device_hash, s.base.location_id, b.policy_version, c));
    return { urls: pixelUrls(c, s.base.location_id) };
  }

  /** Phiên đã tính lượt bấm, để bấm lại không cộng KPI hai lần. */
  private readonly counted = new Set<string>();

  private agreed(c: z.infer<typeof consent>, n: Row) {
    if (!c || c.policy_version !== n.policy_version) throw new Problem(400, 'CONSENT_REQUIRED', 'Bạn cần đồng ý với chính sách dữ liệu để dùng cách này');
    return c;
  }
  /** Kiểm tra thông tin khách gửi và lưu hồ sơ. Với voucher thì đổi quyền truy cập theo voucher. Trả về cách kết nối ghi vào báo cáo. */
  private async identify(b: AuthBody, s: Session, n: Row, req: Request): Promise<string> {
    const tenantId = s.base.tenant_id;
    if (b.method === 'click') return b.method;
    if (b.method === 'voucher') {
      try {
        s.grant = await redeem(tenantId, b.code, s.base.device_hash, s.base.location_id, s.grant);
      } catch (e) {
        if (e instanceof Problem) this.wrongVouchers.take(req.ip ?? '');
        throw e;
      }
      return b.method;
    }
    const ticket = b.method === 'social' ? readTicket(b.ticket, s.sid) : null;
    const given = this.agreed(ticket ? ticket.consent : b.method === 'social' ? undefined : b.consent, n);
    const visit = { tenantId, device: s.base.device_hash, locationId: s.base.location_id, channel: ticket?.provider ?? b.method, browser: browserOf(req.cookies) };
    const agreed = { policy_version: given.policy_version, purposes: ['wifi', 'stats', ...(given.marketing ? ['marketing'] : [])] };
    if (ticket) {
      // Khách đã đăng nhập xong: không lưu được hồ sơ thì vẫn cho vào mạng.
      await asTenant(tenantId, (tx) => saveGuest(tx, visit, agreed, ticket)).catch((e) => console.error('Không lưu được khách đăng nhập mạng xã hội:', e.message));
      return ticket.provider;
    }
    if (b.method === 'otp') {
      const block = find(await documentOf(s.version!), 'otp')!;
      needCarrier(block, b.phone);
      const birthday = block.ask_birthday && b.birthday;
      if (birthday && !parseBirthday(birthday)) throw new Problem(422, 'BIRTHDAY_INVALID', 'Ngày sinh chưa đúng');
      const phone = await verifyOtp(tenantId, 'connect', b.phone, b.code);
      await asTenant(tenantId, async (tx) => {
        const id = await saveGuest(tx, visit, agreed, { phone });
        if (birthday) await saveBirthday(tx, id, birthday);
      });
      return b.method;
    }
    if (b.method !== 'survey') return b.method;
    const answers = checkAnswers(find(await documentOf(s.version!), 'survey')!, b.answers);
    // Khách đã trả lời xong: không lưu được thì vẫn cho vào mạng.
    await asTenant(tenantId, async (tx) => saveAnswers(tx, tenantId, await saveGuest(tx, visit, agreed, null), s.base.creative_id!, answers))
      .catch((e) => console.error('Không lưu được khảo sát:', e.message));
    record(s, 'survey_submit');
    return b.method;
  }

  /** Bắt đầu đăng nhập mạng xã hội: khách đồng ý trước, rồi mới rời trang. */
  @Post('portal/v1/sessions/:token/social') @HttpCode(200)
  async social(@Param('token') token: string, @Body(valid(socialBody)) b: z.infer<typeof socialBody>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.perIp.take(req.ip ?? '', res);
    const s = readSession(token);
    this.perDevice.take(s.base.device_hash, res);
    const n = await findNetwork(s.key);
    const block = s.version && n ? find(await documentOf(s.version), 'social') : undefined;
    if (!n || !block?.providers.includes(b.provider) || !s.methods.includes('social')) throw new Problem(409, 'METHOD_NOT_ALLOWED', 'Cách kết nối này không dùng được ở đây');
    return startLogin(res, n, s.key, b.provider, s.sid, this.agreed(b.consent, n));
  }

  @Post('portal/v1/sessions/:token/otp') @HttpCode(202)
  async otp(@Param('token') token: string, @Body(valid(otpBody)) b: z.infer<typeof otpBody>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.perIp.take(req.ip ?? '', res);
    const s = readSession(token);
    this.perDevice.take(s.base.device_hash, res);
    const n = await findNetwork(s.key);
    const block = s.version && n ? find(await documentOf(s.version), 'otp') : undefined;
    if (!n || !block || !s.methods.includes('otp')) throw new Problem(409, 'METHOD_NOT_ALLOWED', 'Cách kết nối này không dùng được ở đây');
    needCarrier(block, b.phone);
    const out = await sendOtp(n.tenant_id, n.timezone, settingsOf(n.tenant_settings), 'connect', block.channel, b.phone, s.base.ap_id ?? n.id);
    record(s, 'otp_sent', { id: uuid7() });
    return out;
  }

  @Post('portal/v1/sessions/:token/auth') @HttpCode(200)
  async auth(@Param('token') token: string, @Body(valid(authBody)) b: AuthBody, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.perIp.take(req.ip ?? '', res);
    const s = readSession(token);
    this.perDevice.take(s.base.device_hash, res);
    const n = await findNetwork(s.key);
    if (!n) throw new Problem(404, 'NETWORK_NOT_FOUND', 'Không tìm thấy mạng WiFi này');

    // Trừ hao 1 giây vì đồng hồ của trình duyệt chạy từ lúc nhận được trang.
    if (Date.now() < s.after - 1000) throw new Problem(425, 'TOO_EARLY', 'Hãy chờ xem hết phần giới thiệu');
    if (!s.methods.includes(b.method)) throw new Problem(409, 'METHOD_NOT_ALLOWED', 'Cách kết nối này không dùng được ở đây');
    const auth_method = await this.identify(b, s, n, req);

    const started = Date.now();
    const r = await authorize(n, s);
    const latency_ms = Date.now() - started;
    if (!r.ok) {
      record(s, 'auth_error', { auth_method, latency_ms, props: { code: r.errorCode } });
      // Khách đã xác thực xong, chỉ thiết bị lỗi: cho thử lại bằng nút, không bắt nhập lại mã OTP đã dùng.
      if (b.method !== 'voucher') s.methods = ['click'];
      throw new Problem(503, 'CONTROLLER_UNAVAILABLE', 'Thiết bị WiFi chưa phản hồi, hãy thử lại', undefined, b.method === 'voucher' ? {} : { session_token: pack(s) });
    }
    record(s, 'auth_success', { auth_method, latency_ms });
    if (s.base.campaign_id) {
      if (!this.counted.has(s.sid)) await countGoal(s.base.tenant_id, n.timezone, s.base.campaign_id, n.id, auth_method).catch((e) => console.error('Không cộng được mục tiêu:', e.message));
      if (!this.counted.has(s.sid)) counters.click(s.base.tenant_id, s.base.campaign_id, s.sid, s.base.location_id, s.day);
      this.counted.add(s.sid);
      if (this.counted.size > 50_000) this.counted.delete(this.counted.values().next().value!);
      record(s, 'click', { auth_method });
    }
    const redirect_url = httpUrl(s.landing) ?? s.ctx.originalUrl;
    if (r.mode === 'browser_get') return { mode: r.mode, url: r.url, redirect_url };
    return r.mode === 'done' ? { mode: 'done', redirect_url } : { mode: r.mode, post_url: r.postUrl, fields: r.fields, redirect_url };
  }
}
