// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { httpUrl, normalizeMac } from '../util.js';
import { callDevice, fingerprintField } from './device-http.js';
import type { AdapterConfig, ControllerAdapter } from './types.js';

/**
 * UniFi OS, API chính thức của UniFi Network:
 *  https://help.ui.com/hc/en-us/articles/31228198640023 (cấp quyền cho khách) và https://developer.ui.com (đường qua đám mây).
 * Qua đám mây thì không phải mở cổng vào console, nên dùng được cả khi máy chủ ở xa.
 */
const base = (cfg: AdapterConfig) => (cfg.via === 'cloud'
  ? `https://api.ui.com/v1/connector/consoles/${encodeURIComponent(cfg.console_id ?? '')}/proxy/network/integration`
  : `${(cfg.url ?? '').replace(/\/+$/, '')}/proxy/network/integration`);

async function call(cfg: AdapterConfig, path: string, signal: AbortSignal, json?: unknown) {
  const r = await callDevice(base(cfg) + path, { method: json ? 'POST' : 'GET', json, signal, headers: { 'X-API-KEY': cfg.api_key ?? '' }, fingerprint: cfg.via === 'cloud' ? '' : cfg.fingerprint });
  if (r.status === 401 || r.status === 403) throw new Error('khóa API sai hoặc không đủ quyền');
  if (r.status === 404) throw new Error('không thấy API của UniFi Network ở địa chỉ này. Cần console chạy UniFi OS và UniFi Network bản mới');
  if (r.status === 429) throw new Error('UniFi đang giới hạn số lần gọi, hãy thử lại sau một phút');
  if (r.status < 200 || r.status > 299) throw new Error(`UniFi trả lời mã ${r.status}${r.body?.message ? `: ${r.body.message}` : ''}`);
  return r.body;
}

const sites = new Map<string, { id: string; at: number }>();
async function siteOf(cfg: AdapterConfig, signal: AbortSignal): Promise<string> {
  const key = `${base(cfg)}|${cfg.site ?? ''}`;
  const hit = sites.get(key);
  if (hit && Date.now() - hit.at < 600_000) return hit.id;
  const list: { id: string; internalReference: string; name: string }[] = (await call(cfg, '/v1/sites?limit=200', signal)).data;
  const want = (cfg.site ?? '').trim().toLowerCase();
  const site = want ? list.find((s) => [s.id, s.internalReference, s.name].some((x) => x?.toLowerCase() === want)) : list.length === 1 ? list[0] : list.find((s) => s.internalReference === 'default');
  if (!site) throw new Error(`không có site "${cfg.site || 'default'}". Các site đang có: ${list.map((s) => s.name).join(', ')}`);
  sites.set(key, { id: site.id, at: Date.now() });
  return site.id;
}
const between = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(n)));

export const unifi: ControllerAdapter = {
  id: 'unifi',
  displayName: 'UniFi',
  tested: 'simulated',
  limits: { time: true, speed: true, quota: true },
  timeoutMs: 8000,
  monitored: () => true,
  configFields: [
    { key: 'via', label: 'Cách nối', type: 'select', required: true, options: [{ value: 'cloud', label: 'Qua đám mây UniFi, không cần mở cổng' }, { value: 'direct', label: 'Gọi thẳng tới console' }] },
    { key: 'console_id', label: 'Mã console', type: 'text', required: true, when: { key: 'via', in: ['cloud'] }, help: 'Mở console ở unifi.ui.com, chép đoạn nằm giữa /consoles/ và /network trên thanh địa chỉ. Console cần bản 5.0.3 trở lên.' },
    { key: 'url', label: 'Địa chỉ console', type: 'url', required: true, when: { key: 'via', in: ['direct'] }, help: 'Ví dụ https://unifi.congty.vn. Máy chủ này phải gọi tới được.' },
    { ...fingerprintField, when: { key: 'via', in: ['direct'] } },
    { key: 'api_key', label: 'Khóa API', type: 'text', secret: true, required: true, help: 'Qua đám mây: tạo ở unifi.ui.com, mục API Keys. Gọi thẳng: tạo ở UniFi Network, Settings, Control Plane, Integrations.' },
    { key: 'site', label: 'Site', type: 'text', help: 'Để trống nếu chỉ có một site.' },
  ],
  parseRedirect: (q) => ({ clientMac: normalizeMac(q.id), apMac: normalizeMac(q.ap), ssid: q.ssid ?? '', clientIp: '', loginUrl: null, originalUrl: httpUrl(q.url) }),
  async authorize(cfg, ctx, grant, signal) {
    if (!ctx.clientMac) return { ok: false, errorCode: 'NOT_FROM_DEVICE' };
    const site = await siteOf(cfg, signal);
    const filter = encodeURIComponent(`macAddress.eq('${ctx.clientMac.toLowerCase()}')`);
    const client = (await call(cfg, `/v1/sites/${site}/clients?filter=${filter}`, signal)).data[0];
    if (!client) return { ok: false, errorCode: 'CLIENT_NOT_FOUND' };
    await call(cfg, `/v1/sites/${site}/clients/${client.id}/actions`, signal, {
      action: 'AUTHORIZE_GUEST_ACCESS', timeLimitMinutes: between(grant.durationMin, 1, 1_000_000),
      // Theo tài liệu: rx là tải xuống, tx là tải lên.
      ...(grant.downKbps && { rxRateLimitKbps: between(grant.downKbps, 2, 100_000) }), ...(grant.upKbps && { txRateLimitKbps: between(grant.upKbps, 2, 100_000) }),
      ...(grant.quotaMb && { dataUsageLimitMBytes: between(grant.quotaMb, 1, 1_048_576) }),
    });
    return { ok: true, mode: 'done' };
  },
  async verify(cfg, signal) {
    const { applicationVersion } = await call(cfg, '/v1/info', signal);
    const list = await this.devices!(cfg, signal);
    return { ok: true, message: `Đã nối UniFi Network ${applicationVersion}, ${list.length} thiết bị, ${list.filter((d) => d.online).length} đang hoạt động` };
  },
  async devices(cfg, signal) {
    const site = await siteOf(cfg, signal);
    const out = [];
    for (let offset = 0; offset < 2000; offset += 200) {
      const page = (await call(cfg, `/v1/sites/${site}/devices?limit=200&offset=${offset}`, signal)).data as any[];
      out.push(...page.map((d) => ({ mac: normalizeMac(d.macAddress) ?? '', name: d.name ?? '', model: d.model ?? '', ip: d.ipAddress ?? '', online: d.state === 'ONLINE' })));
      if (page.length < 200) break;
    }
    return out;
  },
  walledGarden: () => [],
  setupSteps: (portalUrl) => [
    'Ở đây, bấm Kiểm tra để chắc khóa API đúng, rồi bấm Lấy AP từ thiết bị để thêm AP vào địa điểm. Phần mềm cần biết AP để nhận ra khách đang ở đâu.',
    'Trong UniFi Network, tạo mạng WiFi cho khách, để mở, bật Hotspot Portal cho mạng đó.',
    `Trong phần Hotspot, chọn External Portal Server và nhập ${portalUrl}. Nếu ô này chỉ nhận tên máy chủ thì nhập ${new URL(portalUrl).hostname}: phần mềm sẽ dựa vào AP để chọn đúng trang.`,
    'Thêm các tên miền ở trên vào danh sách được vào trước khi xác thực (Pre-Authorization Allowances).',
    'Bật chuyển hướng bằng HTTPS và tên miền nếu bản UniFi của bạn có mục này.',
    'Cho điện thoại vào WiFi rồi bấm kết nối. Thời gian, tốc độ và dung lượng do phần mềm này đặt cho từng khách.',
  ],
};
