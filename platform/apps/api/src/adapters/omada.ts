// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { httpUrl, normalizeMac } from '../util.js';
import { callDevice, fingerprintField } from './device-http.js';
import type { AdapterConfig, ControllerAdapter } from './types.js';

/**
 * TP-Link Omada, External Portal Server:
 *  https://support.omadanetworks.com/us/document/13080 (5.0.15 đến 6.2.0), https://support.omadanetworks.com/za/document/132060/ (từ 6.2.10).
 * Tài liệu bản cũ chỗ ghi thời gian là micro giây, chỗ ghi mili giây; mã mẫu và tài liệu bản mới đều dùng mili giây nên theo mili giây.
 */
interface Login { token: string; cookie: string; at: number }
const logins = new Map<string, Login>();
const root = (cfg: AdapterConfig) => `${cfg.url!.replace(/\/+$/, '')}/${encodeURIComponent(cfg.controller_id!)}/api/v2/hotspot`;

async function login(cfg: AdapterConfig, signal: AbortSignal): Promise<Login> {
  const r = await callDevice(`${root(cfg)}/login`, { method: 'POST', json: { name: cfg.operator, password: cfg.password }, fingerprint: cfg.fingerprint, signal });
  if (r.status === 404 || !r.body) throw new Error('không thấy Omada Controller ở địa chỉ này, hãy kiểm tra địa chỉ và mã controller');
  if (r.body.errorCode !== 0) throw new Error(`Omada từ chối đăng nhập: ${r.body.msg ?? `mã ${r.body.errorCode}`}. Cần tài khoản Hotspot Operator, không phải tài khoản quản trị`);
  const l = { token: r.body.result.token as string, cookie: (r.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]).join('; '), at: Date.now() };
  logins.set(`${root(cfg)}|${cfg.operator}|${cfg.password}`, l);
  return l;
}

export const omada: ControllerAdapter = {
  id: 'omada',
  displayName: 'TP-Link Omada',
  tested: 'simulated',
  limits: { time: true, speed: true, quota: true },
  timeoutMs: 6000,
  monitored: () => true,
  configFields: [
    { key: 'url', label: 'Địa chỉ controller', type: 'url', required: true, help: 'Phần mềm Omada mặc định ở cổng 8043, ví dụ https://omada.congty.vn:8043. Máy chủ này phải gọi tới được.' },
    fingerprintField,
    { key: 'controller_id', label: 'Mã controller', type: 'text', required: true, help: 'Đoạn mã nằm ngay sau tên máy chủ trên thanh địa chỉ khi bạn mở controller.' },
    { key: 'version', label: 'Phiên bản controller', type: 'select', required: true, options: [{ value: 'new', label: '6.2.10 trở lên' }, { value: 'old', label: '5.0.15 đến 6.2.0' }], help: 'Bản cũ chỉ nhận thời gian phiên. Tốc độ và dung lượng đặt trong controller.' },
    { key: 'operator', label: 'Tài khoản Hotspot Operator', type: 'text', required: true, help: 'Tạo trong Hotspot Manager, mục Operators.' },
    { key: 'password', label: 'Mật khẩu Hotspot Operator', type: 'text', secret: true, required: true },
  ],
  parseRedirect: (q) => ({
    clientMac: normalizeMac(q.clientMac), apMac: normalizeMac(q.apMac) ?? normalizeMac(q.gatewayMac), ssid: q.ssidName ?? '', clientIp: q.clientIp ?? '', loginUrl: null, originalUrl: httpUrl(q.redirectUrl),
    vendor: Object.fromEntries(['clientMac', 'clientIp', 'apMac', 'gatewayMac', 'vid', 'ssidName', 'radioId', 'site'].filter((k) => q[k]).map((k) => [k, q[k]!.slice(0, 100)])),
  }),
  async authorize(cfg, ctx, grant, signal) {
    const v = ctx.vendor;
    if (!ctx.clientMac || !v || !(v.apMac || v.gatewayMac)) return { ok: false, errorCode: 'NOT_FROM_DEVICE' };
    const where = v.apMac ? { apMac: v.apMac, ssidName: v.ssidName ?? '', radioId: Number(v.radioId ?? 0) } : { gatewayMac: v.gatewayMac, vid: Number(v.vid ?? 0) };
    const extra = cfg.version === 'new'
      ? { clientIp: v.clientIp ?? '', originUrl: ctx.originalUrl ?? '', ...(grant.quotaMb && { totalTrafficLimitBytes: grant.quotaMb * 1_000_000 }), ...(grant.downKbps && { downloadRateLimitKbps: grant.downKbps }), ...(grant.upKbps && { uploadRateLimitKbps: grant.upKbps }) } : {};
    const body = { clientMac: v.clientMac, ...where, ...(v.site && { site: v.site }), time: grant.durationMin * 60_000, authType: '4', ...extra };
    const send = async (l: Login) => (await callDevice(`${root(cfg)}/extPortal/auth`, { method: 'POST', json: body, headers: { 'Csrf-Token': l.token, Cookie: l.cookie }, fingerprint: cfg.fingerprint, signal })).body;
    const old = logins.get(`${root(cfg)}|${cfg.operator}|${cfg.password}`);
    let r = await send(old && Date.now() - old.at < 1_800_000 ? old : await login(cfg, signal));
    // Phiên giữ sẵn có thể đã bị controller hủy: đăng nhập lại một lần.
    if (r?.errorCode !== 0 && old) r = await send(await login(cfg, signal));
    if (r?.errorCode === 0) return { ok: true, mode: 'done' };
    console.error('Omada không mở mạng:', r?.errorCode, r?.msg);
    return { ok: false, errorCode: `OMADA_${r?.errorCode ?? 'NO_REPLY'}` };
  },
  async verify(cfg, signal) {
    await login(cfg, signal);
    return { ok: true, message: 'Đã đăng nhập được Omada Controller' };
  },
  walledGarden: () => [],
  setupSteps: (portalUrl) => [
    'Ở đây, tạo địa điểm và khai báo AP (hoặc gateway) bằng địa chỉ MAC.',
    'Trong Omada Controller, tạo SSID cho khách, để mở.',
    `Vào Settings, Authentication, Portal, thêm portal cho SSID đó. Authentication Type chọn External Portal Server, nhập ${portalUrl}.`,
    'Trong Access Control, bật Pre-Authentication Access và thêm các tên miền ở trên.',
    'Trong Hotspot Manager, mục Operators, tạo một tài khoản và nhập vào cấu hình ở đây.',
    'Cho điện thoại vào WiFi rồi bấm kết nối.',
  ],
};
