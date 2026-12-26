// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { createHash } from 'node:crypto';
import { config } from '../config.js';
import { issueAccount } from '../radius.js';
import { httpUrl, normalizeMac } from '../util.js';
import { connectedUrl } from './back.js';
import { loginHost } from './device-http.js';
import { checkRadius } from './heard.js';
import type { AdapterConfig, AuthResult, ConfigField, ControllerAdapter, Grant, RedirectContext } from './types.js';

/**
 * Các hãng nhận tài khoản từ trình duyệt của khách rồi hỏi lại máy chủ RADIUS của phần mềm.
 * Mỗi hãng chỉ khác ở tên tham số lúc chuyển hướng và ở biểu mẫu đăng nhập.
 */
export const loginHostField: ConfigField = {
  key: 'login_host', label: 'Tên miền trang đăng nhập của thiết bị', type: 'text',
  help: 'Để trống nếu thiết bị dùng địa chỉ IP nội bộ hoặc tên mặc định. Chỉ nhập khi bạn đã cài chứng chỉ riêng, ví dụ wifi.congty.vn.',
};
const pick = (q: Record<string, string>, keys: string[]) => Object.fromEntries(keys.filter((k) => q[k]).map((k) => [k, q[k]!.slice(0, 1000)]));

type Account = { username: string; password: string };
type Vendor = Pick<ControllerAdapter, 'id' | 'displayName' | 'parseRedirect' | 'setupSteps'> & Partial<ControllerAdapter> & {
  /** Trả về null khi lượt này không tới từ thiết bị, hoặc địa chỉ đăng nhập không đáng tin. */
  form(ctx: RedirectContext, a: Account, cfg: AdapterConfig, networkKey: string): Extract<AuthResult, { ok: true }> | null;
};
/** Cấp tài khoản dùng tạm rồi để trình duyệt của khách mang tới thiết bị. */
export function handOver(ctx: RedirectContext, grant: Grant, networkKey: string, form: (a: Account) => Extract<AuthResult, { ok: true }> | null): AuthResult {
  if (!config.RADIUS_PORT) return { ok: false, errorCode: 'RADIUS_OFF' };
  return form(issueAccount(networkKey, ctx.clientMac, grant)) ?? { ok: false, errorCode: 'NOT_FROM_DEVICE' };
}
const make = ({ form, ...v }: Vendor): ControllerAdapter => ({
  tested: 'simulated', limits: { time: true, speed: false, quota: false }, configFields: [loginHostField], walledGarden: () => [],
  radius: () => true,
  authorize: async (cfg, ctx, grant, _signal, networkKey) => handOver(ctx, grant, networkKey, (a) => form(ctx, a, cfg, networkKey)),
  verify: async (_cfg, _signal, networkKey) => checkRadius(networkKey, config.RADIUS_PORT > 0),
  ...v,
});
const post = (postUrl: string, fields: Record<string, string>) => ({ ok: true as const, mode: 'browser_post' as const, postUrl, fields });
const DECLARE = 'Ở đây, tạo địa điểm và khai báo AP bằng địa chỉ MAC.';
const RADIUS = 'Trên thiết bị, thêm máy chủ RADIUS cho cả xác thực và accounting bằng địa chỉ, cổng và khóa chung ở trên. Chọn kiểu PAP nếu được hỏi.';
const TRY = 'Cho điện thoại vào WiFi, bấm kết nối, rồi bấm Kiểm tra ở danh sách Wifi Network.';
const back = (portalUrl: string) => `${portalUrl}?wifi=connected`;

/** https://community.networking.hpe.com/discussion/external-captive-portal-radius-authentication */
const ARUBA_HOSTS = ['securelogin.arubanetworks.com', 'securelogin.hpe.com'];
export const aruba = make({
  id: 'aruba', displayName: 'Aruba',
  parseRedirect: (q) => ({
    clientMac: normalizeMac(q.mac), apMac: normalizeMac(q.apmac), ssid: q.essid ?? '', clientIp: q.ip ?? '', loginUrl: null, originalUrl: httpUrl(q.url), vendor: pick(q, ['switchip', 'mac', 'ip', 'apmac']),
  }),
  form(ctx, a, cfg, key) {
    const { switchip = '', ...rest } = ctx.vendor ?? {};
    if (!ARUBA_HOSTS.includes(switchip.toLowerCase()) && !loginHost(switchip, cfg.login_host)) return null;
    return post(`https://${switchip}/cgi-bin/login`, { user: a.username, password: a.password, cmd: 'authenticate', ...rest, url: connectedUrl(key, ctx) });
  },
  setupSteps: (url) => [DECLARE, RADIUS,
    'Tạo mạng WiFi kiểu Guest. Splash page type chọn External, loại RADIUS Authentication.',
    `Tạo captive portal profile: IP or hostname là ${new URL(url).hostname}, URL là ${new URL(url).pathname}, Port ${new URL(url).port || (url.startsWith('https') ? 443 : 80)}, bật Use HTTPS nếu cổng khách chạy HTTPS. Redirect URL nhập ${back(url)}`,
    'Thêm các tên miền ở trên vào walled garden (Allowlist) của mạng này.',
    'AP bản mới không còn kèm chứng chỉ securelogin.arubanetworks.com. Nếu điện thoại báo chứng chỉ không an toàn, hãy cài chứng chỉ của bạn lên AP và nhập tên miền đó vào cấu hình ở đây.', TRY],
});

/** https://community.ruckuswireless.com/discussion/6152 (Unleashed, ZoneDirector) và chủ đề Virtual SmartZone html login form example */
export const ruckus = make({
  id: 'ruckus', displayName: 'Ruckus',
  configFields: [{ key: 'kind', label: 'Bộ điều khiển', type: 'select', required: true, options: [{ value: 'unleashed', label: 'Unleashed hoặc ZoneDirector' }, { value: 'smartzone', label: 'SmartZone' }] }, loginHostField],
  parseRedirect: (q) => ({
    clientMac: normalizeMac(q.client_mac), apMac: normalizeMac(q.mac), ssid: q.ssid ?? '', clientIp: q.uip ?? '', loginUrl: null, originalUrl: httpUrl(q.url), vendor: pick(q, ['sip']),
  }),
  form(ctx, a, cfg, key) {
    const sip = ctx.vendor?.sip ?? '';
    return loginHost(sip, cfg.login_host) ? post(`http://${sip}:9997/${cfg.kind === 'smartzone' ? 'SubscriberPortal/hotspotlogin' : 'login'}`, { ...a, url: connectedUrl(key, ctx) }) : null;
  },
  setupSteps: (url) => [DECLARE, RADIUS,
    `Tạo Hotspot Service (WISPr). Login Page chọn External và nhập ${url}. Start Page chọn chuyển tới ${back(url)}`,
    'Trong Hotspot Service, chọn máy chủ RADIUS vừa thêm cho Authentication và Accounting, và thêm các tên miền ở trên vào Walled Garden.',
    'Tạo WLAN kiểu Hotspot Service (WISPr), để mở, chọn Hotspot Service vừa tạo.', TRY],
});

/** https://community.cambiumnetworks.com/t/guest-access-wlan-external-hotspot-with-radius-authentication/82858 */
const CAMBIUM = ['ga_ssid', 'ga_ap_mac', 'ga_nas_id', 'ga_srvr', 'ga_cmac', 'ga_rssi', 'ga_Qv', 'ga_orig_url'];
export const cambium = make({
  id: 'cambium', displayName: 'Cambium',
  parseRedirect: (q) => ({
    clientMac: normalizeMac(q.ga_cmac), apMac: normalizeMac(q.ga_ap_mac), ssid: q.ga_ssid ?? '', clientIp: '', loginUrl: null, originalUrl: httpUrl(q.ga_orig_url), vendor: pick(q, CAMBIUM),
  }),
  form(ctx, a, cfg) {
    const v = ctx.vendor ?? {};
    return loginHost(v.ga_srvr ?? '', cfg.login_host) ? post(`http://${v.ga_srvr}:880/cgi-bin/hotspot_login.cgi?${new URLSearchParams(v)}`, { ga_user: a.username, ga_pass: a.password }) : null;
  },
  setupSteps: (url) => [DECLARE, 'Trong cnMaestro hoặc giao diện của AP, mở WLAN cho khách, để mở.', RADIUS,
    `Bật Guest Access, Portal Mode chọn External Hotspot, Access Policy chọn RADIUS. External Page URL nhập ${url}`,
    `Success Action chọn chuyển tới địa chỉ ${back(url)}`, 'Thêm các tên miền ở trên vào Whitelist của Guest Access.', TRY],
});

/** https://docs.fortinet.com/document/fortiap/7.4.3/fortiwifi-and-fortiap-configuration-guide/292926/captive-portal-security */
export const fortinet = make({
  id: 'fortinet', displayName: 'Fortinet',
  parseRedirect: (q) => ({
    clientMac: normalizeMac(q.usermac), apMac: normalizeMac(q.apmac), ssid: q.ssid ?? '', clientIp: q.userip ?? '', loginUrl: httpUrl(q.post), originalUrl: null, vendor: pick(q, ['magic']),
  }),
  form(ctx, a, cfg) {
    const u = ctx.loginUrl ? new URL(ctx.loginUrl) : null;
    if (!u || !ctx.vendor?.magic || !u.pathname.startsWith('/fgtauth') || !loginHost(u.hostname, cfg.login_host)) return null;
    return post(u.href, { magic: ctx.vendor.magic, ...a });
  },
  setupSteps: (url) => [DECLARE, RADIUS, 'Trên FortiGate, tạo User Group có máy chủ RADIUS vừa thêm.',
    `Sửa SSID (hoặc cổng mạng cho khách): Security Mode chọn Captive Portal, Portal Type chọn Authentication, External Authentication Portal nhập ${url}`,
    `User Groups chọn nhóm vừa tạo. Redirect after Captive Portal chọn Specific URL, nhập ${back(url)}`,
    'Tạo chính sách tường lửa cho phép khách tới DNS và các tên miền ở trên trước khi đăng nhập, bật Exempt from Captive Portal cho chính sách đó.',
    'Để FortiGate theo thời gian phiên của từng khách, chạy lệnh: config user setting, set auth-timeout-type hard-timeout, end; và đặt authtimeout của nhóm bằng 0.', TRY],
});

/** https://www.cisco.com/c/en/us/support/docs/wireless/catalyst-9800-series-wireless-controllers/217457-configure-and-troubleshoot-external-web.html */
export const cisco = make({
  id: 'cisco', displayName: 'Cisco Catalyst 9800',
  parseRedirect: (q) => ({
    clientMac: normalizeMac(q.client_mac), apMac: normalizeMac(q.ap_mac), ssid: q.ssid ?? q.wlan ?? '', clientIp: '', loginUrl: httpUrl(q.switch_url), originalUrl: httpUrl(q.redirect), vendor: {},
  }),
  form(ctx, a, cfg, key) {
    const u = ctx.loginUrl ? new URL(ctx.loginUrl) : null;
    return u && u.pathname === '/login.html' && loginHost(u.hostname, cfg.login_host) ? post(u.href, { buttonClicked: '4', err_flag: '0', ...a, redirectUrl: connectedUrl(key, ctx) }) : null;
  },
  setupSteps: (url) => [DECLARE, RADIUS,
    `Trong Web Auth, tạo parameter map kiểu webauth: Redirect for login nhập ${url}, Portal IPv4 Address nhập một địa chỉ IP của cổng khách.`,
    'Trong parameter map đó, đặt Redirect Append for AP MAC là ap_mac, for Client MAC là client_mac, for WLAN SSID là ssid.',
    'Trong parameter map global, đặt Virtual IPv4 Address, thường là 192.0.2.1.',
    'Tạo WLAN cho khách, để mở, bật Web Policy (Layer 3), chọn parameter map và danh sách xác thực dùng RADIUS.',
    'Thêm các tên miền ở trên vào URL Filter kiểu pre-auth của WLAN.', TRY],
});

/** https://documentation.grandstream.com/knowledge-base/external-captive-portal-api-guide/ */
export const grandstream = make({
  id: 'grandstream', displayName: 'Grandstream',
  limits: { time: true, speed: true, quota: false },
  parseRedirect: (q) => ({
    clientMac: normalizeMac(q.client_mac), apMac: normalizeMac(q.ap_mac), ssid: q.ssid ?? '', clientIp: '', loginUrl: httpUrl(q.login_url), originalUrl: httpUrl(q.orig_url),
  }),
  form(ctx, a, cfg, key) {
    const u = ctx.loginUrl ? new URL(ctx.loginUrl) : null;
    if (!u || !loginHost(u.hostname, cfg.login_host)) return null;
    u.search = String(new URLSearchParams({ ...a, redirect: connectedUrl(key, ctx) }));
    return { ok: true, mode: 'browser_get', url: u.href };
  },
  setupSteps: (url) => [DECLARE, 'AP cần firmware 1.0.11.8 trở lên.', RADIUS,
    `Trong GWN Manager hoặc GWN Cloud, vào Captive Portal, Policy, thêm một policy dùng External Portal Server, địa chỉ nhập ${url}`,
    'Trong policy đó, chọn RADIUS Profile vừa tạo và bật RADIUS Accounting nếu có.',
    'Thêm các tên miền ở trên vào Pre Authentication Rules, để khách mở được trang chào.',
    'Mở mạng WiFi cho khách, để mở, bật Captive Portal và chọn policy vừa tạo.', TRY],
});

/** https://coova.github.io, cách mã hóa mật khẩu theo giao thức UAM của ChilliSpot. */
export function uamPassword(password: string, challenge: string, secret: string) {
  const key = createHash('md5').update(Buffer.from(challenge, 'hex')).update(secret).digest();
  const p = Buffer.from(password);
  const padded = Buffer.concat([p, Buffer.alloc((16 - (p.length % 16)) % 16)]);
  return Buffer.from(padded.map((b, i) => b ^ key[i % 16]!)).toString('hex');
}
export const coova = make({
  id: 'coova', displayName: 'CoovaChilli',
  limits: { time: true, speed: true, quota: true },
  configFields: [{ key: 'uam_secret', label: 'UAM secret', type: 'text', secret: true, help: 'Đúng giá trị uamsecret trong cấu hình CoovaChilli. Để trống nếu router không đặt.' }, loginHostField],
  parseRedirect: (q) => ({
    clientMac: normalizeMac(q.mac), apMac: normalizeMac(q.called), ssid: q.ssid ?? '', clientIp: q.ip ?? '', loginUrl: null, originalUrl: httpUrl(q.userurl), vendor: pick(q, ['uamip', 'uamport', 'challenge']),
  }),
  form(ctx, a, cfg, key) {
    const v = ctx.vendor ?? {};
    const port = Number(v.uamport);
    if (!loginHost(v.uamip ?? '', cfg.login_host) || !Number.isInteger(port) || port < 1 || port > 65535 || !/^([0-9a-f]{2}){16,64}$/i.test(v.challenge ?? '')) return null;
    return { ok: true, mode: 'browser_get', url: `http://${v.uamip}:${port}/logon?${new URLSearchParams({ username: a.username, password: uamPassword(a.password, v.challenge!, cfg.uam_secret ?? ''), userurl: connectedUrl(key, ctx) })}` };
  },
  setupSteps: (url) => ['Ở đây, tạo địa điểm và khai báo router bằng địa chỉ MAC của cổng phát WiFi cho khách.',
    'Trong cấu hình CoovaChilli, đặt HS_RADIUS là địa chỉ RADIUS ở trên, HS_RADSECRET là khóa chung ở trên.',
    `Đặt HS_UAMFORMAT (uamserver) là ${url}, HS_UAMSECRET là một mật khẩu tự chọn, rồi nhập đúng mật khẩu đó vào cấu hình ở đây.`,
    'Thêm các tên miền ở trên vào HS_UAMDOMAINS. Khởi động lại CoovaChilli.', TRY],
});
