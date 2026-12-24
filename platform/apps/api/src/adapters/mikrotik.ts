// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { escapeHtml, httpUrl, normalizeMac } from '../util.js';
import { connectedUrl } from './back.js';
import { callDevice, fingerprintField, loginHost } from './device-http.js';
import { checkRadius } from './heard.js';
import { handOver, loginHostField } from './radius-vendors.js';
import type { AdapterConfig, AuthResult, ControllerAdapter } from './types.js';

/**
 * MikroTik Hotspot, RouterOS 7:
 *  https://manual.mikrotik.com/docs/developer-guides/rest-api và .../hotspot-captive-portal/hotspot-customisation
 */
const viaApi = (cfg: AdapterConfig) => cfg.via === 'api';
async function call(cfg: AdapterConfig, method: string, path: string, signal: AbortSignal, json?: unknown) {
  const r = await callDevice(`${cfg.url!.replace(/\/+$/, '')}/rest${path}`, {
    method, json, signal, fingerprint: cfg.fingerprint, headers: { Authorization: `Basic ${Buffer.from(`${cfg.user}:${cfg.password}`).toString('base64')}` },
  });
  if (r.status === 401) throw new Error('sai tài khoản hoặc mật khẩu của router');
  if (r.status === 403) throw new Error('tài khoản trên router thiếu quyền. Cần các quyền: read, write, api, rest-api');
  if (r.status < 200 || r.status > 299) throw new Error(`router trả lời mã ${r.status}${r.body?.detail ? `: ${r.body.detail}` : ''}`);
  return r.body;
}

export const mikrotik: ControllerAdapter = {
  id: 'mikrotik', noSsid: true,
  displayName: 'MikroTik',
  tested: 'simulated',
  limits: { time: true, speed: true, quota: true },
  timeoutMs: 6000,
  radius: (cfg) => !viaApi(cfg),
  monitored: viaApi,
  configFields: [
    { key: 'via', label: 'Cách nối', type: 'select', required: true, options: [{ value: 'radius', label: 'RADIUS, router tự hỏi máy chủ (nên dùng)' }, { value: 'api', label: 'API của router (RouterOS 7)' }], help: 'RADIUS cần phần mềm chạy trên máy chủ riêng. API cần máy chủ gọi tới được router, và không đặt được tốc độ riêng cho từng khách.' },
    { key: 'url', label: 'Địa chỉ router', type: 'url', required: true, when: { key: 'via', in: ['api'] }, help: 'Dịch vụ www-ssl của router, ví dụ https://router.congty.vn' },
    { ...fingerprintField, when: { key: 'via', in: ['api'] } },
    { key: 'user', label: 'Tài khoản router', type: 'text', required: true, when: { key: 'via', in: ['api'] }, help: 'Tạo riêng một tài khoản cho phần mềm, thuộc nhóm chỉ có quyền read, write, api, rest-api.' },
    { key: 'password', label: 'Mật khẩu router', type: 'text', secret: true, required: true, when: { key: 'via', in: ['api'] } },
    { key: 'ap_mac', label: 'MAC của router', type: 'text', help: 'Đúng MAC đã khai ở mục AP, để biết khách đang ở địa điểm nào. Giá trị này được ghi vào file login.html.' },
    { ...loginHostField, label: 'DNS Name của Hotspot', help: 'Nhập nếu Hotspot Server Profile có đặt DNS Name, ví dụ wifi.congty.vn. Để trống nếu dùng địa chỉ IP.' },
  ],
  parseRedirect: (q) => ({ clientMac: normalizeMac(q.mac), apMac: normalizeMac(q.ap), ssid: '', clientIp: q.ip ?? '', loginUrl: httpUrl(q.login), originalUrl: httpUrl(q.dst) }),
  async authorize(cfg, ctx, grant, signal, networkKey) {
    const u = ctx.loginUrl ? new URL(ctx.loginUrl) : null;
    if (!u || !ctx.clientMac || !loginHost(u.hostname, cfg.login_host)) return { ok: false, errorCode: 'NOT_FROM_DEVICE' };
    // Dùng đường dẫn thay cho form: router thường chỉ có HTTP, và trình duyệt cảnh báo khi trang HTTPS gửi form sang HTTP.
    const open = (a: { username: string; password: string }): Extract<AuthResult, { ok: true }> => {
      u.search = String(new URLSearchParams({ ...a, dst: connectedUrl(networkKey, ctx) }));
      return { ok: true, mode: 'browser_get', url: u.href };
    };
    if (!viaApi(cfg)) return handOver(ctx, grant, networkKey, open);
    // Mỗi máy của khách một tài khoản, tạo lại ở từng lượt để bộ đếm thời gian và dung lượng bắt đầu từ 0.
    const name = `wm-${ctx.clientMac.replaceAll(':', '')}`;
    const password = randomBytes(12).toString('base64url');
    for (const old of await call(cfg, 'GET', `/ip/hotspot/user?name=${name}`, signal)) await call(cfg, 'DELETE', `/ip/hotspot/user/${encodeURIComponent(old['.id'])}`, signal);
    await call(cfg, 'PUT', '/ip/hotspot/user', signal, {
      name, password, 'mac-address': ctx.clientMac, 'limit-uptime': `${grant.durationMin}m`, comment: 'WiFi Marketing', ...(grant.quotaMb && { 'limit-bytes-total': String(grant.quotaMb * 1_000_000) }),
    });
    return open({ username: name, password });
  },
  async verify(cfg, signal, networkKey) {
    if (!viaApi(cfg)) return checkRadius(networkKey, config.RADIUS_PORT > 0);
    const r = await call(cfg, 'GET', '/system/resource', signal);
    const hotspots = (await call(cfg, 'GET', '/ip/hotspot', signal)) as any[];
    const who = `${r['board-name']}, RouterOS ${r.version}`;
    return hotspots.some((h) => h.disabled !== 'true') ? { ok: true, message: `Đã nối ${who}` } : { ok: false, message: `Đã nối ${who} nhưng router chưa có Hotspot nào đang bật` };
  },
  walledGarden: () => [],
  files: (portalUrl, cfg) => [{ name: 'login.html', content: `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>WiFi</title></head>
<body onload="document.forms[0].submit()">
<form action="${escapeHtml(portalUrl)}" method="get">
<!-- MAC của router, đúng như đã khai ở mục AP. Nhiều router dùng chung file này thì sửa dòng dưới cho từng router. -->
<input type="hidden" name="ap" value="${escapeHtml(cfg.ap_mac ?? '')}">
<input type="hidden" name="mac" value="$(mac)">
<input type="hidden" name="ip" value="$(ip)">
<input type="hidden" name="login" value="$(link-login-only)">
<input type="hidden" name="dst" value="$(link-orig)">
<noscript><button>Vào WiFi</button></noscript>
</form></body></html>
` }],
  setupSteps: (portalUrl, cfg) => [
    'Ở đây, tạo địa điểm và khai báo router bằng một địa chỉ MAC của nó, rồi nhập MAC đó vào cấu hình của Wifi Network này.',
    'Trên router, chạy IP, Hotspot, Hotspot Setup cho cổng mạng hoặc WiFi của khách nếu chưa có.',
    'Tải file login.html ở trên, mở Files trên router và chép đè vào thư mục hotspot. Nên giữ lại một bản file cũ.',
    'Trong IP, Hotspot, Server Profiles, thẻ Login: bật HTTP PAP, hoặc HTTPS nếu router có chứng chỉ. Tắt HTTP CHAP và Cookie.',
    `Trong IP, Hotspot, Walled Garden, thêm Dst. Host cho từng tên miền ở trên, trong đó có ${new URL(portalUrl).hostname}.`,
    ...(viaApi(cfg) ? [
      'Trong System, Users, tạo một nhóm chỉ có quyền read, write, api, rest-api và một tài khoản thuộc nhóm đó.',
      'Trong IP, Services, bật www-ssl. Chỉ cho phép địa chỉ IP của máy chủ phần mềm gọi tới (Available From).',
    ] : [
      'Trong mục RADIUS, thêm máy chủ: Service chọn hotspot, địa chỉ, cổng và khóa chung như ở trên, Timeout 3000 ms.',
      'Trong Server Profiles, thẻ RADIUS: bật Use RADIUS và Accounting.',
    ]),
    'Cho điện thoại vào WiFi, bấm kết nối, rồi bấm Kiểm tra ở danh sách Wifi Network.',
  ],
};
