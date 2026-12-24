// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import type { Row } from './db.js';

export const PRICING = { cpm: 'Theo 1.000 lượt xem', cpc: 'Theo lượt bấm', fixed: 'Trọn gói' } as const;
export type Pricing = keyof typeof PRICING;
export interface Item { pricing: Pricing; unit_price: number; quantity: number }

export const grossOf = (i: Item) => Math.round((i.unit_price * i.quantity) / (i.pricing === 'cpm' ? 1000 : 1));

/** Chia một số tiền theo tỉ trọng, tổng các phần luôn đúng bằng số tiền ban đầu. */
export function split(total: number, weights: number[]): number[] {
  const all = weights.reduce((a, b) => a + b, 0);
  let sum = 0;
  let given = 0;
  return weights.map((w) => {
    sum += w;
    const upTo = all ? Math.round((total * sum) / all) : 0;
    const part = upTo - given;
    given = upTo;
    return part;
  });
}

/** Tiền của một đơn. `nets` là phần của từng dòng sau giảm giá, chưa thuế. */
export function moneyOf(o: Row, items: Item[]) {
  const gross = items.map(grossOf);
  const subtotal = gross.reduce((a, b) => a + b, 0);
  const discount = Math.round((subtotal * Number(o.discount_pct)) / 100);
  const net = subtotal - discount;
  const vat = Math.round((net * Number(o.vat_pct)) / 100);
  return { subtotal, discount, net, vat, total: net + vat, nets: split(net, gross) };
}

const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;
/** Phần đã chạy của một dòng, từ 0 đến 1, tính tới hết ngày `day`. Vượt số đã bán thì không tính thêm tiền. */
export function progress(i: Item, c: Row | undefined, views: number, clicks: number, day: string) {
  if (!c) return 0;
  if (i.pricing === 'cpm') return Math.min(1, views / i.quantity);
  if (i.pricing === 'cpc') return Math.min(1, clicks / i.quantity);
  if (c.status === 'draft') return 0;
  return Math.min(1, Math.max(0, (days(c.starts_on, day) + 1) / (days(c.starts_on, c.ends_on) + 1)));
}
