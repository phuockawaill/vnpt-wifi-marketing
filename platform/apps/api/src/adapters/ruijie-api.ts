// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { normalizeMac } from '../util.js';
import { callDevice } from './device-http.js';
import type { AdapterConfig, ConfigField, Device } from './types.js';

/**
 * API quản lý của Ruijie Cloud, chỉ dùng để đọc danh sách và trạng thái AP. App ID do Ruijie cấp theo yêu cầu:
 *  https://community.ruijie.com/forum.php?mod=viewthread&tid=7529
 */
const REGIONS: Record<string, string> = { as: 'cloud-as', eu: 'cloud-eu', us: 'cloud-us' };
/** Giá trị cố định trong tài liệu API của Ruijie, giống nhau cho mọi khách hàng, không phải khóa riêng. */
const DOC_TOKEN = 'd63dss0a81e4415a889ac5b78fsc904a';
const PER_PAGE = 100;

export const ruijieApiFields: ConfigField[] = [
  { key: 'app_id', label: 'App ID của Ruijie Cloud', type: 'text', help: 'Không bắt buộc. Có App ID thì lấy được danh sách AP và biết AP nào mất kết nối. Xin Ruijie cấp qua service_rj@ruijienetworks.com.' },
  { key: 'app_secret', label: 'App Secret', type: 'text', secret: true },
  { key: 'project', label: 'Tên dự án trên Ruijie Cloud', type: 'text', help: 'Để trống nếu tài khoản chỉ có một dự án.' },
  { key: 'region', label: 'Máy chủ Ruijie Cloud', type: 'select', options: [{ value: 'as', label: 'Châu Á' }, { value: 'eu', label: 'Châu Âu' }, { value: 'us', label: 'Châu Mỹ' }] },
];
export const hasRuijieApi = (cfg: AdapterConfig) => !!cfg.app_id && !!cfg.app_secret;

type Call = typeof callDevice;
const tokens = new Map<string, { token: string; at: number }>();
const base = (cfg: AdapterConfig) => `https://${REGIONS[cfg.region ?? ''] ?? REGIONS.as}.ruijienetworks.com/service/api`;
async function send(cfg: AdapterConfig, path: string, signal: AbortSignal, call: Call, json?: unknown) {
  const r = await call(base(cfg) + path, { method: json ? 'POST' : 'GET', json, signal });
  if (r.status !== 200 || !r.body) throw new Error(`Ruijie Cloud trả lời mã ${r.status}`);
  return r.body;
}
async function login(cfg: AdapterConfig, signal: AbortSignal, call: Call) {
  const b = await send(cfg, `/oauth20/client/access_token?token=${DOC_TOKEN}`, signal, call, { appid: cfg.app_id, secret: cfg.app_secret });
  if (b.code !== 0 || !b.accessToken) throw new Error(`Ruijie Cloud từ chối App ID: ${b.msg ?? `mã ${b.code}`}`);
  tokens.set(`${base(cfg)}|${cfg.app_id}|${cfg.app_secret}`, { token: b.accessToken, at: Date.now() });
  return b.accessToken as string;
}
async function get(cfg: AdapterConfig, path: string, q: Record<string, string>, signal: AbortSignal, call: Call) {
  const ask = (access_token: string) => send(cfg, `${path}?${new URLSearchParams({ ...q, access_token })}`, signal, call);
  const old = tokens.get(`${base(cfg)}|${cfg.app_id}|${cfg.app_secret}`);
  let b = await ask(old && Date.now() - old.at < 1_200_000 ? old.token : await login(cfg, signal, call));
  if (b.code !== 0 && old) b = await ask(await login(cfg, signal, call));
  if (b.code !== 0) throw new Error(`Ruijie Cloud báo lỗi: ${b.msg ?? `mã ${b.code}`}`);
  return b;
}

interface Group { type?: string; name?: string; groupId?: string | number; subGroups?: Group[] }
const projects = (g: Group | null | undefined): Group[] => (g ? [...(g.type === 'BUILDING' ? [g] : []), ...(g.subGroups ?? []).flatMap(projects)] : []);

/** `call` chỉ thay khi kiểm thử, vì địa chỉ Ruijie Cloud là cố định. */
export async function ruijieDevices(cfg: AdapterConfig, signal: AbortSignal, call: Call = callDevice): Promise<Device[]> {
  if (!hasRuijieApi(cfg)) throw new Error('hãy nhập App ID và App Secret của Ruijie Cloud trước');
  const all = projects((await get(cfg, '/group/single/tree', { depth: 'BUILDING' }, signal, call)).groups);
  const want = (cfg.project ?? '').trim().toLowerCase();
  const found = want ? all.filter((p) => p.name?.toLowerCase() === want || String(p.groupId) === want) : all;
  if (found.length !== 1) throw new Error(`${want ? `không thấy dự án "${cfg.project}"` : 'hãy nhập tên dự án'}. Các dự án đang có: ${all.map((p) => p.name).slice(0, 20).join(', ') || 'không có'}`);
  const out: Device[] = [];
  for (let page = 1; page <= 20; page++) {
    const list = ((await get(cfg, '/maint/devices', { group_id: String(found[0]!.groupId), page: String(page), per_page: String(PER_PAGE) }, signal, call)).deviceList ?? []) as any[];
    out.push(...list.filter((d) => !/switch|gateway|router/i.test(`${d.productType ?? ''} ${d.commonType ?? ''}`)).map((d) => ({
      mac: normalizeMac(d.mac) ?? '', name: d.aliasName || d.serialNumber || '', model: d.productClass ?? '', ip: d.localIp ?? '',
      online: d.onlineStatus ? String(d.onlineStatus).toUpperCase() === 'ONLINE' || String(d.onlineStatus).toUpperCase() === 'ON' : null,
    })));
    if (list.length < PER_PAGE) break;
  }
  return out;
}
