// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { asSystem, Row } from './db.js';
import { GRACE_DAYS } from './tenants.js';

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
  private readonly loading = new Map<string, Promise<Row | null>>();
  get(key: string, load: () => Promise<Row | undefined>): Promise<Row | null> {
    const hit = this.items.get(key);
    if (hit && Date.now() - hit.at < (hit.value ? this.freshMs : this.missMs)) return Promise.resolve(hit.value);
    // Nhiều khách tới cùng lúc bộ nhớ đệm hết hạn thì chỉ đọc CSDL một lần.
    const slot = `${this.epoch}:${key}`;
    let p = this.loading.get(slot);
    if (!p) this.loading.set(slot, (p = this.load(key, load).finally(() => this.loading.delete(slot))));
    return p;
  }
  private async load(key: string, load: () => Promise<Row | undefined>): Promise<Row | null> {
    const hit = this.items.get(key);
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
  `SELECT n.*, t.name AS tenant_name, t.timezone, t.settings AS tenant_settings, CASE WHEN t.domain_ok_at IS NOT NULL THEN t.domain END AS domain,
          coalesce((SELECT l.expires_on + ${GRACE_DAYS} >= (now() AT TIME ZONE t.timezone)::date FROM licenses l WHERE l.tenant_id = t.id), false) AS licensed,
          (SELECT max(version) FROM privacy_policies p WHERE p.tenant_id = t.id) AS policy_version
     FROM networks n JOIN tenants t ON t.id = n.tenant_id
    WHERE n.network_key = $1 AND n.deleted_at IS NULL AND t.deleted_at IS NULL`, [key])));

export const findAp = (networkId: string, mac: string) => portalCache.get(`a:${networkId}:${mac}`, () => asSystem((tx) => tx.one(
  `SELECT a.id AS ap_id, l.id AS location_id, l.name, l.category, l.ward, l.landing_url, l.session_overrides
     FROM ap_macs m JOIN access_points a ON a.id = m.ap_id JOIN locations l ON l.id = a.location_id
    WHERE m.mac = $2::macaddr AND l.network_id = $1 AND a.deleted_at IS NULL AND l.deleted_at IS NULL`, [networkId, mac])));
