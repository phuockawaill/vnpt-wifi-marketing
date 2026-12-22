import { asSystem, Row } from './db.js';

/**
 * Bộ nhớ đệm cấu hình cho cổng khách. Khi CSDL lỗi thì dùng tiếp bản cũ, để khách vẫn vào được mạng
 * (NFR-AVL-03). Tiến trình đã sửa cấu hình thấy thay đổi ngay, các tiến trình khác trong vòng 60 giây.
 */
class StaleCache {
  private readonly items = new Map<string, { at: number; value: Row | null }>();
  private epoch = 0;
  constructor(private readonly freshMs: number, private readonly missMs: number, private readonly max: number) {}

  /** Đánh dấu mọi mục là cũ nhưng vẫn giữ lại, phòng khi CSDL lỗi ngay sau đó. */
  clear() {
    this.epoch++;
    for (const v of this.items.values()) v.at = 0;
  }
  async get(key: string, load: () => Promise<Row | undefined>): Promise<Row | null> {
    const hit = this.items.get(key);
    if (hit && Date.now() - hit.at < (hit.value ? this.freshMs : this.missMs)) return hit.value;
    const epoch = this.epoch;
    try {
      const value = (await load()) ?? null;
      this.items.delete(key);
      // Cấu hình vừa đổi trong lúc đang đọc thì lần sau phải đọc lại.
      this.items.set(key, { at: epoch === this.epoch ? Date.now() : 0, value });
      if (this.items.size > this.max) this.items.delete(this.items.keys().next().value!);
      return value;
    } catch (e) {
      if (!hit) throw e;
      console.error('Cổng khách dùng cấu hình đã lưu tạm vì CSDL lỗi:', (e as Error).message);
      hit.at = Date.now() - (hit.value ? this.freshMs : this.missMs) + 5000; // thử lại CSDL sau 5 giây
      return hit.value;
    }
  }
}
export const portalCache = new StaleCache(60_000, 5000, 20_000);

/** Làm mới bộ nhớ đệm sau khi giao dịch đã ghi xong. */
export async function thenRefreshPortal<T>(work: Promise<T>): Promise<T> {
  const out = await work;
  portalCache.clear();
  return out;
}

export const findNetwork = (key: string) => portalCache.get(`n:${key}`, () => asSystem((tx) => tx.one(
  `SELECT n.*, t.name AS tenant_name FROM networks n JOIN tenants t ON t.id = n.tenant_id
    WHERE n.network_key = $1 AND n.deleted_at IS NULL AND t.deleted_at IS NULL`, [key])));

export const findAp = (networkId: string, mac: string) => portalCache.get(`a:${networkId}:${mac}`, () => asSystem((tx) => tx.one(
  `SELECT a.id AS ap_id, l.id AS location_id, l.name, l.landing_url, l.session_overrides
     FROM ap_macs m JOIN access_points a ON a.id = m.ap_id JOIN locations l ON l.id = a.location_id
    WHERE m.mac = $2::macaddr AND l.network_id = $1 AND a.deleted_at IS NULL AND l.deleted_at IS NULL`, [networkId, mac])));
