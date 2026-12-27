// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { isIPv4 } from 'node:net';
import { portalTokenKey } from '../crypto.js';
import { httpUrl, normalizeMac } from '../util.js';
import { ago, heard, working } from './heard.js';
import { hasRuijieApi, ruijieApiFields, ruijieDevices } from './ruijie-api.js';
import type { ControllerAdapter } from './types.js';

/**
 * AP Ruijie (RG-AP720-L và các AP doanh nghiệp khác) quản lý bằng Ruijie Cloud, cổng khách ngoài theo chuẩn WiFiDog:
 *  1. AP chuyển trình duyệt của khách tới <cổng>/login/?gw_id&gw_address&gw_port&mac&apmac&ssid&url
 *  2. Khách bấm kết nối, trình duyệt mở http://gw_address:gw_port/wifidog/auth?token=…
 *  3. AP tự gọi <cổng>/auth/?stage=login&mac&token, và gọi lại định kỳ với stage=counters. "Auth: 0" thì AP ngắt khách.
 * Mã không cần lưu ở máy chủ: hạn dùng và dung lượng nằm ngay trong mã, có chữ ký gắn với mạng và MAC của khách,
 * nên cơ sở dữ liệu lỗi hay máy chủ khởi động lại thì khách đang dùng vẫn không bị ngắt.
 */
const sign = (body: Buffer, networkKey: string, mac: string) =>
  createHmac('sha256', portalTokenKey).update(body).update(`${networkKey}|${mac}`).digest().subarray(0, 16);

/** 32 ký tự, bằng độ dài mã của WiFiDog gốc. */
export function issueToken(networkKey: string, mac: string, durationMin: number, quotaMb: number, now = Date.now()): string {
  const body = Buffer.alloc(8);
  body.writeUInt32BE(Math.floor(now / 1000) + durationMin * 60, 0);
  body.writeUInt32BE(quotaMb, 4);
  return Buffer.concat([body, sign(body, networkKey, mac)]).toString('base64url');
}
export const tokenAllows = (networkKey: string, rawMac: unknown, token: unknown, usedBytes: number, now = Date.now()) => !whyRefused(networkKey, rawMac, token, usedBytes, now);
/** Lý do từ chối, để người cài đặt biết sửa ở đâu. Rỗng = cho vào mạng. */
export function whyRefused(networkKey: string, rawMac: unknown, token: unknown, usedBytes: number, now = Date.now()): string {
  const mac = normalizeMac(rawMac);
  if (typeof token !== 'string' || !token) return 'AP không gửi kèm mã kết nối';
  if (!/^[\w-]{32}$/.test(token)) return `mã kết nối bị đổi trên đường đi (dài ${token.length} ký tự)`;
  if (!mac) return rawMac ? 'địa chỉ MAC của khách sai dạng' : 'AP không gửi địa chỉ MAC của khách';
  const data = Buffer.from(token, 'base64url');
  const body = data.subarray(0, 8);
  if (!timingSafeEqual(data.subarray(8), sign(body, networkKey, mac))) return 'mã kết nối không khớp với điện thoại này';
  const quota = body.readUInt32BE(4) * 1_000_000;
  if (body.readUInt32BE(0) * 1000 <= now) return 'khách đã hết thời gian';
  return quota && usedBytes >= quota ? 'khách đã dùng hết dung lượng' : '';
}

/** AP chuẩn WiFiDog tự gọi tới, nên xem các lượt gọi là biết đang vướng ở bước nào. */
function checkCalls(networkKey: string) {
  const s = heard(networkKey);
  if (!s) return { ok: false, message: 'Chưa có AP nào gọi tới. Hãy cho một điện thoại vào WiFi rồi kiểm tra lại' };
  const who = s.device ? ` Thiết bị: ${s.device}.` : '';
  const trace = s.recent?.length ? ` Các lượt gọi gần nhất: ${s.recent.slice(-6).map((r) => `${r.what} (${ago(r.at)})`).join('; ')}.` : '';
  if (s.refused && s.refused > (s.auth ?? 0)) return { ok: false, message: `AP có hỏi xác nhận khách (${ago(s.refused)}) nhưng bị từ chối: ${s.reason}.${who}${trace}` };
  if (s.auth) return { ok: true, message: `${working(s.auth)}. AP hỏi xác nhận khách: ${ago(s.auth)}.${who}` };
  if (s.login) return { ok: false, message: `Khách đã thấy trang chào (${ago(s.login)}) nhưng AP chưa hỏi xác nhận, nên chưa mở mạng.${who}${s.ping ? ` AP có liên lạc với máy chủ ${ago(s.ping)}.` : ' AP cũng chưa từng tự liên lạc được với máy chủ.'}${trace} Xem bước cuối trong Hướng dẫn` };
  return { ok: true, message: `AP đã liên lạc được với máy chủ (${ago(s.ping!)}).${who} Chưa có khách nào mở trang chào` };
}

export const ruijieCloud: ControllerAdapter = {
  id: 'ruijie-cloud',
  displayName: 'Ruijie Cloud',
  tested: 'partial',
  limits: { time: true, speed: false, quota: true },
  portalPath: 'wifidog',
  configFields: ruijieApiFields,
  monitored: hasRuijieApi,
  devices: (cfg, signal) => ruijieDevices(cfg, signal),
  parseRedirect: (q) => {
    const port = Number(q.gw_port);
    // Chỉ nhận địa chỉ IP, để không ai mượn cổng khách chuyển người dùng sang trang lạ.
    const gateway = isIPv4(q.gw_address ?? '') && Number.isInteger(port) && port > 0 && port < 65536 ? `http://${q.gw_address}:${port}/wifidog/auth` : null;
    return {
      clientMac: normalizeMac(q.mac), apMac: normalizeMac(q.apmac) ?? normalizeMac(q.ap_mac) ?? normalizeMac(q.gw_id),
      ssid: q.ssid ?? '', clientIp: q.ip ?? '', loginUrl: gateway, originalUrl: httpUrl(q.url),
    };
  },
  async authorize(_cfg, ctx, grant, _signal, networkKey) {
    if (!ctx.loginUrl || !ctx.clientMac) return { ok: false, errorCode: 'NOT_FROM_DEVICE' };
    return { ok: true, mode: 'browser_get', url: `${ctx.loginUrl}?token=${issueToken(networkKey, ctx.clientMac, grant.durationMin, grant.quotaMb)}` };
  },
  async verify(cfg, signal, networkKey) {
    const calls = checkCalls(networkKey);
    if (!hasRuijieApi(cfg)) return calls;
    const list = await ruijieDevices(cfg, signal);
    return { ok: calls.ok, message: `Ruijie Cloud có ${list.length} AP, ${list.filter((d) => d.online).length} đang hoạt động. ${calls.message}` };
  },
  walledGarden: () => [],
  setupSteps: (portalUrl) => [
    'Ở đây, tạo địa điểm và khai báo AP bằng địa chỉ MAC ghi trên tem của AP. Có App ID thì bấm Lấy AP từ thiết bị.',
    'Trên Ruijie Cloud, xem firmware của AP. RG-AP720-L cần bản 11.1(9)B1P30: bản B1P14 không nhận cấu hình trang chào ngoài, Config Status báo Synchronize Failed. Nâng ở Maintenance, Upgrade; AP mất sóng vài phút.',
    'Trên cloud.ruijienetworks.com, mở dự án có AP, vào Device Config, Wireless, SSID. Tạo SSID cho khách, để mở, không đặt mật khẩu.',
    'Vào Auth & Accounts, Authentication, Captive Portal, bấm Add Captive Portal. Đặt tên bất kỳ, Policy Mode chọn External, chọn đúng SSID vừa tạo. Nếu có mục Authentication Device thì chọn Ruijie Enterprise AP.',
    `Ô Portal Server URL nhập ${portalUrl}. Ô Portal IP nhập một địa chỉ IP ở trên.`,
    'Nếu đang dùng giao diện cũ của Ruijie Cloud (ngừng từ 01/01/2027): vào Configuration, Wireless, Basic, sửa SSID, chọn xác thực External Portal rồi điền hai ô trên ngay trong đó.',
    'Tắt Seamless Online nếu muốn khách xem trang chào mỗi lần kết nối lại.',
    'Vào Auth & Accounts, Authentication, Allowlist, thêm tên miền ở trên vào danh sách được vào trước khi xác thực.',
    'Vào Device Config, General, CLI Config Task, thêm bộ lệnh gồm hai dòng: config t, rồi ip dns snooping enable. Thiếu lệnh này thì AP có thể không nhận ra tên miền đã cho phép.',
    'Giới hạn tốc độ đặt trong Ruijie Cloud, ở mục SSID. Thời gian phiên và dung lượng thì phần mềm này điều khiển.',
    'Chờ Config Status của AP báo Synchronized.',
    'Cho điện thoại vào WiFi, bấm kết nối, rồi bấm Kiểm tra ở danh sách Wifi Network. Nếu báo AP chưa hỏi xác nhận: AP gọi máy chủ qua HTTP cổng 80, nên máy chủ phải trả lời được ở cổng đó mà không chuyển sang HTTPS.',
  ],
};

/** Router chạy phần mềm WiFiDog gốc hoặc bản tương thích. Cùng cách gọi với Ruijie, chỉ khác chỗ khai báo. */
export const wifidog: ControllerAdapter = {
  ...ruijieCloud,
  id: 'wifidog',
  displayName: 'WiFiDog',
  configFields: [],
  monitored: undefined,
  devices: undefined,
  tested: 'simulated',
  setupSteps: (portalUrl) => {
    const u = new URL(portalUrl);
    return [
      'Ở đây, tạo địa điểm và khai báo router bằng địa chỉ MAC của nó.',
      'Trên router, đặt GatewayID bằng đúng địa chỉ MAC đó, viết liền không dấu, để phần mềm biết khách đang ở địa điểm nào.',
      `Trong wifidog.conf, phần AuthServer: Hostname ${u.hostname}, SSLAvailable ${u.protocol === 'https:' ? 'yes' : 'no'}, Path ${u.pathname}/`,
      'Giữ nguyên các đoạn đường dẫn mặc định: login/, auth/, ping/, portal/, gw_message.php.',
      'Thêm các tên miền ở trên vào FirewallRuleSet global để khách mở được trang chào.',
      'Khởi động lại WiFiDog, cho điện thoại vào WiFi rồi bấm Kiểm tra ở danh sách Wifi Network.',
    ];
  },
};
