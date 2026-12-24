// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { httpUrl, normalizeMac } from '../util.js';
import { connectedUrl } from './back.js';
import { callDevice } from './device-http.js';
import { checkLogin } from './heard.js';
import type { AdapterConfig, ControllerAdapter } from './types.js';

/** Cisco Meraki, trang chào kiểu click-through: https://developer.cisco.com/meraki/captive-portal-api/click-through-api/ */
const MAX_S = 2_592_000;
const isMeraki = (raw: string | null) => !!raw && new URL(raw).protocol === 'https:' && /(^|\.)(network-auth\.com|meraki\.com)$/.test(new URL(raw).hostname);

async function api(cfg: AdapterConfig, path: string, signal: AbortSignal) {
  const r = await callDevice(`https://api.meraki.com/api/v1${path}`, { headers: { Authorization: `Bearer ${cfg.api_key}` }, signal });
  if (r.status === 401 || r.status === 403) throw new Error('khóa API Meraki sai hoặc không đủ quyền');
  if (r.status === 404) throw new Error('Meraki không thấy mã mạng này');
  if (r.status !== 200) throw new Error(`Meraki trả lời mã ${r.status}`);
  return r.body;
}

export const meraki: ControllerAdapter = {
  id: 'meraki', noSsid: true,
  displayName: 'Cisco Meraki',
  tested: 'simulated',
  limits: { time: true, speed: false, quota: false },
  monitored: (cfg) => !!cfg.api_key && !!cfg.network_id,
  configFields: [
    { key: 'network_id', label: 'Mã mạng Meraki', type: 'text', help: 'Không bắt buộc. Có mã mạng và khóa API thì lấy được danh sách AP. Dạng N_… hoặc L_…' },
    { key: 'api_key', label: 'Khóa API Meraki', type: 'text', secret: true, help: 'Không bắt buộc. Mở mạng cho khách không cần khóa này.' },
  ],
  parseRedirect: (q) => {
    const grant = httpUrl(q.base_grant_url);
    return { clientMac: normalizeMac(q.client_mac), apMac: normalizeMac(q.node_mac), ssid: '', clientIp: q.client_ip ?? '', loginUrl: isMeraki(grant) ? grant : null, originalUrl: httpUrl(q.user_continue_url) };
  },
  async authorize(_cfg, ctx, grant, _signal, networkKey) {
    if (!ctx.loginUrl) return { ok: false, errorCode: 'NOT_FROM_DEVICE' };
    const u = new URL(ctx.loginUrl);
    u.searchParams.set('continue_url', connectedUrl(networkKey, ctx));
    u.searchParams.set('duration', String(Math.min(MAX_S, grant.durationMin * 60)));
    return { ok: true, mode: 'browser_get', url: u.href };
  },
  async verify(cfg, signal, networkKey) {
    if (!this.monitored!(cfg)) return checkLogin(networkKey);
    const list = await this.devices!(cfg, signal);
    return { ok: true, message: `Đã nối Meraki, mạng này có ${list.length} AP` };
  },
  async devices(cfg, signal) {
    if (!this.monitored!(cfg)) throw new Error('hãy nhập mã mạng và khóa API Meraki trước');
    return ((await api(cfg, `/networks/${encodeURIComponent(cfg.network_id!)}/devices`, signal)) as any[]).filter((d) => /^(MR|CW)/.test(d.model ?? ''))
      .map((d) => ({ mac: normalizeMac(d.mac) ?? '', name: d.name || d.serial || '', model: d.model ?? '', ip: d.lanIp ?? '', online: null }));
  },
  walledGarden: () => ['*.network-auth.com'],
  setupSteps: (portalUrl) => [
    'Ở đây, tạo địa điểm và khai báo AP bằng địa chỉ MAC, hoặc nhập khóa API rồi bấm Lấy AP từ thiết bị.',
    'Trong Meraki Dashboard, vào Wireless, Access control, chọn SSID cho khách: Security chọn Open, Splash page chọn Click-through.',
    'Cũng ở trang đó, bật Walled garden và thêm các tên miền ở trên.',
    `Vào Wireless, Splash page, chọn SSID, Custom splash URL nhập ${portalUrl}`,
    'Phần Splash frequency nên đặt dài hơn hoặc bằng thời gian mỗi phiên ở đây. Tốc độ đặt trong Meraki, mục Firewall and traffic shaping.',
    'Cho điện thoại vào WiFi rồi bấm kết nối.',
  ],
};
