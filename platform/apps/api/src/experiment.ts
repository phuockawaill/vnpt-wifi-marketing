// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { createHash } from 'node:crypto';
import type { Row, Tx } from './db.js';

/** Mỗi trang cần chừng này thiết bị thì mới kết luận hoặc dồn khách. */
export const MIN_DEVICES = 100;
const SURE = 0.95;
/** Phần khách luôn chia đều ở chế độ tự dồn, để trang đang kém vẫn có số liệu mới. */
const EXPLORE = 0.1;
const STEPS = 2000;

export interface Tally { devices: number; clicked: number }

/**
 * Xác suất mỗi trang là trang có tỉ lệ bấm cao nhất, theo phân phối Beta(bấm + 1, không bấm + 1).
 * Tính bằng tích phân số nên cùng số liệu luôn ra cùng kết quả.
 */
export function chances(list: Tally[]): number[] {
  const beta = list.map((x) => ({ a: x.clicked + 1, b: x.devices - x.clicked + 1 }));
  const spans = beta.map(({ a, b }) => ({ mean: a / (a + b), sd: Math.sqrt((a * b) / ((a + b) ** 2 * (a + b + 1))) }));
  const from = Math.max(0, Math.min(...spans.map((s) => s.mean - 8 * s.sd))), to = Math.min(1, Math.max(...spans.map((s) => s.mean + 8 * s.sd)));
  const xs = Array.from({ length: STEPS }, (_, i) => from + ((i + 0.5) / STEPS) * (to - from));
  const densities = beta.map(({ a, b }) => {
    const logs = xs.map((x) => (a - 1) * Math.log(x) + (b - 1) * Math.log(1 - x));
    const max = Math.max(...logs);
    const p = logs.map((l) => Math.exp(l - max));
    const sum = p.reduce((n, x) => n + x, 0);
    return p.map((x) => x / sum);
  });
  const below = densities.map((p) => { let n = 0; return p.map((x) => (n += x) - x / 2); });
  const raw = densities.map((p, i) => p.reduce((n, x, k) => n + below.reduce((m, c, j) => (j === i ? m : m * c[k]!), x), 0));
  const all = raw.reduce((n, x) => n + x, 0);
  return raw.map((x) => x / all);
}

/** Tỉ lệ khách cho từng trang ở chế độ tự dồn. Chưa đủ số liệu thì chia đều. */
export function autoShares(list: Tally[]): number[] {
  if (list.some((x) => x.devices < MIN_DEVICES)) return list.map(() => 1 / list.length);
  return chances(list).map((p) => EXPLORE / list.length + (1 - EXPLORE) * p);
}

/** Cùng thiết bị luôn ra cùng trang; khi tỉ lệ thay đổi hay thêm bớt trang thì chỉ số khách cần thiết phải chuyển. */
export function assign<T extends { id: string }>(campaignId: string, device: string, items: T[], share: (x: T) => number): T {
  let best = items[0]!, top = -Infinity;
  for (const x of items) {
    const u = (createHash('sha256').update(`${campaignId}:${x.id}:${device}`).digest().readUIntBE(0, 6) + 0.5) / 2 ** 48;
    const score = Math.log(u) / Math.max(share(x), 1e-9);
    if (score > top) { top = score; best = x; }
  }
  return best;
}

/** Số thiết bị đã xem và đã bấm của từng trang, tính từ mốc bắt đầu thử nghiệm. */
export const tallies = (tx: Tx, campaignIds: string[]): Promise<Row[]> => tx.rows(
  `SELECT cc.campaign_id, cc.creative_id, cc.weight, r.name, count(DISTINCT e.device_hash) AS devices, count(DISTINCT e.device_hash) FILTER (WHERE e.type = 'click') AS clicked
     FROM campaign_creatives cc JOIN campaigns c ON c.id = cc.campaign_id JOIN creatives r ON r.id = cc.creative_id
     LEFT JOIN events e ON e.campaign_id = c.id AND e.creative_id = cc.creative_id AND e.type IN ('impression', 'click') AND e.ts >= c.split_since
    WHERE cc.campaign_id = ANY($1) GROUP BY cc.campaign_id, cc.creative_id, cc.weight, r.name ORDER BY cc.creative_id`, [campaignIds]);

export function summarise(split: string, rows: Row[]) {
  const list = rows.map((r) => ({ devices: r.devices as number, clicked: r.clicked as number }));
  const best = chances(list);
  const total = rows.reduce((n, r) => n + r.weight, 0);
  const shares = split === 'auto' ? autoShares(list) : rows.map((r) => r.weight / total);
  const lead = best.indexOf(Math.max(...best));
  const enough = list.every((x) => x.devices >= MIN_DEVICES);
  return {
    min_devices: MIN_DEVICES,
    status: !enough ? 'collecting' : best[lead]! >= SURE ? 'winner' : 'close',
    winner: enough && best[lead]! >= SURE ? rows[lead]!.creative_id as string : null,
    variants: rows.map((r, i) => ({ creative_id: r.creative_id, name: r.name, ...list[i]!, rate: r.devices ? r.clicked / r.devices : 0, chance: best[i]!, share: shares[i]! })),
  };
}
