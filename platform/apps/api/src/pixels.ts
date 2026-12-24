// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { z } from 'zod';
import { uuid7 } from './crypto.js';
import type { Tx } from './db.js';

const MACROS = ['campaign_id', 'location_id', 'ts'];
const sample = (u: string) => u.replace(/\{\w+\}/g, 'x');

/** Chỉ nhận https: cổng khách chạy https nên trình duyệt chặn địa chỉ http, và thiết bị WiFi có thể chuyển hướng nó. */
export const pixelUrl = z.union([z.literal(''), z.string().trim().max(2000).superRefine((u, ctx) => {
  const url = URL.parse(sample(u));
  const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
  if (!url || url.protocol !== 'https:' || url.username || url.password) return fail('Địa chỉ phải bắt đầu bằng https://');
  if (/^https:\/\/[^/?#]*[{}]/i.test(u)) return fail('Không đặt biến trong tên miền');
  const odd = [...u.matchAll(/\{(\w*)\}/g)].find((m) => !MACROS.includes(m[1]!));
  if (odd) fail(`Không có biến ${odd[0]}. Các biến dùng được: ${MACROS.map((m) => `{${m}}`).join(', ')}`);
})]).default('');

export interface Pixels { pixel_partner: string; pixel_impression: string; pixel_click: string }
export const hasPixel = (c: Pixels) => !!(c.pixel_impression || c.pixel_click);
const hostsOf = (c: Pixels) => [...new Set([c.pixel_impression, c.pixel_click].filter(Boolean).map((u) => new URL(sample(u)).host))];

/** Địa chỉ gửi cho trình duyệt của khách đã đồng ý. {ts} để lại cho trình duyệt điền đúng lúc gọi. */
export function pixelUrls(c: Pixels & { id: string }, locationId: string | null) {
  const fill = (u: string) => u.replaceAll('{campaign_id}', c.id).replaceAll('{location_id}', locationId ?? '');
  return { impression: fill(c.pixel_impression), click: fill(c.pixel_click) };
}

/** Khách chỉ đồng ý cho đúng đối tác đã nêu tên: chiến dịch gửi sang tên miền khác thì phải hỏi lại. */
export const pixelAllowed = async (tx: Tx, device: string, c: Pixels) => !!await tx.one(
  'SELECT 1 FROM pixel_consents WHERE device_hash = $1 AND withdrawn_at IS NULL AND partner = $2 AND hosts @> $3', [device, c.pixel_partner, hostsOf(c)]);

export async function allowPixel(tx: Tx, tenantId: string, device: string, locationId: string | null, policyVersion: number, c: Pixels) {
  if (await pixelAllowed(tx, device, c)) return;
  await tx.count('INSERT INTO pixel_consents (id, tenant_id, device_hash, partner, hosts, policy_version, location_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [uuid7(), tenantId, device, c.pixel_partner, hostsOf(c), policyVersion, locationId]);
}
export const refusePixel = (tx: Tx, device: string, c: Pixels) =>
  tx.count('UPDATE pixel_consents SET withdrawn_at = now() WHERE device_hash = $1 AND partner = $2 AND withdrawn_at IS NULL', [device, c.pixel_partner]);
