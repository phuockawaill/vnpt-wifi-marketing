// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import type { Row, Tx } from './db.js';

/** Hệ thống: việc chung của nền tảng. Đơn vị: việc bên trong một đơn vị thuê. */
export type Area = 'system' | 'unit';
export type Level = 'view' | 'edit';
export type Levels = Record<string, Level>;

/**
 * Các mục cấp quyền được. Mỗi mức kéo theo cả những quyền xem mà màn hình của mức đó cần.
 * Không có mục quản lý tài khoản: chỉ Super Admin và quản trị đơn vị làm được, nên không ai tự nâng quyền cho mình.
 */
interface Module { id: string; name: string; view?: string[]; edit?: string[] }
const UNIT: Module[] = [
  { id: 'report', name: 'Tổng quan, báo cáo', view: ['report:read'] },
  { id: 'ads', name: 'Chiến dịch, trang quảng cáo', view: ['campaign:read', 'creative:read'], edit: ['customer:read', 'customer:write', 'campaign:write', 'creative:write', 'location:read', 'network:read'] },
  { id: 'approve', name: 'Duyệt trang quảng cáo', edit: ['creative:approve', 'creative:read'] },
  { id: 'voucher', name: 'Voucher', view: ['voucher:read'], edit: ['voucher:write', 'location:read'] },
  { id: 'order', name: 'Đơn và gói quảng cáo', view: ['order:read', 'customer:read'], edit: ['order:write', 'customer:write', 'campaign:read', 'location:read'] },
  { id: 'revenue', name: 'Đối soát', view: ['revenue:read'] },
  { id: 'guest', name: 'Khách, nhóm khách', view: ['guest:read', 'location:read'], edit: ['guest:write', 'campaign:read'] },
  { id: 'export', name: 'Xuất danh sách khách', edit: ['guest:export', 'guest:read', 'location:read'] },
  { id: 'care', name: 'Gửi tin, tin tự động', edit: ['care:write', 'guest:read', 'location:read'] },
  { id: 'place', name: 'Bản đồ, địa điểm, AP', view: ['location:read'], edit: ['location:write', 'network:read', 'license:read'] },
  { id: 'network', name: 'Wifi Network', view: ['network:read'], edit: ['network:write', 'location:read'] },
  { id: 'settings', name: 'Cấu hình', edit: ['settings:read', 'settings:write', 'creative:read'] },
  { id: 'integration', name: 'Kết nối phần mềm', edit: ['integration:write'] },
  { id: 'audit', name: 'Nhật ký', view: ['audit:read'] },
];
const SYSTEM: Module[] = [
  { id: 'overview', name: 'Tổng quan hệ thống', view: ['system:read'] },
  { id: 'tenant', name: 'Đơn vị', view: ['tenant:read'], edit: ['tenant:write'] },
  { id: 'license', name: 'Cấp license', edit: ['license:write', 'tenant:read'] },
  { id: 'log', name: 'Nhật ký hệ thống', view: ['audit:read'] },
];
export const MODULES: Record<Area, Module[]> = { unit: UNIT, system: SYSTEM };

export interface Group { id: string; name: string; area: Area; levels: Levels }
const all = (area: Area): Levels => Object.fromEntries(MODULES[area].filter((m) => m.view).map((m) => [m.id, 'view']));
/** Nhóm có sẵn, dùng được ngay. Muốn khác thì sao chép thành nhóm riêng. */
export const BUILTIN: Group[] = [
  { id: 'unit-work', name: 'Vận hành khai thác', area: 'unit', levels: { report: 'view', ads: 'edit', voucher: 'edit', order: 'edit', revenue: 'view', guest: 'edit', care: 'edit', place: 'edit', network: 'edit' } },
  { id: 'unit-operate', name: 'Vận hành', area: 'unit', levels: { report: 'view', place: 'edit', network: 'edit' } },
  { id: 'unit-business', name: 'Khai thác', area: 'unit', levels: { report: 'view', ads: 'edit', voucher: 'edit', order: 'edit', revenue: 'view', guest: 'view', place: 'view' } },
  { id: 'unit-care', name: 'Chăm sóc khách', area: 'unit', levels: { report: 'view', guest: 'edit', care: 'edit', voucher: 'edit' } },
  { id: 'unit-approve', name: 'Duyệt nội dung', area: 'unit', levels: { ads: 'view', approve: 'edit' } },
  { id: 'unit-finance', name: 'Kế toán', area: 'unit', levels: { report: 'view', order: 'view', revenue: 'view' } },
  { id: 'unit-view', name: 'Chỉ xem', area: 'unit', levels: all('unit') },
  { id: 'system-operate', name: 'Theo dõi hệ thống', area: 'system', levels: all('system') },
  { id: 'system-business', name: 'Quản lý đơn vị, license', area: 'system', levels: { overview: 'view', tenant: 'edit', license: 'edit' } },
];

const permissionsIn = (g: Pick<Group, 'area' | 'levels'>) => MODULES[g.area].flatMap((m) => {
  const level = g.levels[m.id];
  return level ? [...(m.view ?? []), ...(level === 'edit' ? m.edit ?? [] : [])] : [];
});

export interface Access { names: string[]; system: string[]; unit: string[] }
/** Quyền gộp của các nhóm. Đọc lại ở mỗi yêu cầu nên sửa nhóm có hiệu lực ngay. */
export async function accessOf(tx: Tx, ids: string[]): Promise<Access> {
  const own = ids.filter((id) => !BUILTIN.some((g) => g.id === id));
  const groups = [...BUILTIN.filter((g) => ids.includes(g.id)),
    ...(own.length ? await tx.rows<Row & Group>('SELECT id, name, area, levels FROM access_groups WHERE id = ANY($1::uuid[])', [own]) : [])];
  const of = (area: Area) => [...new Set(groups.filter((g) => g.area === area).flatMap(permissionsIn))];
  return { names: groups.map((g) => g.name), system: of('system'), unit: of('unit') };
}
