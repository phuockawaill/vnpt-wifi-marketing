// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { asSystem, Row, Tx } from './db.js';

export interface PortalEvent {
  id: string;
  ts: string;
  tenant_id: string;
  network_id: string;
  location_id: string | null;
  ap_id: string | null;
  campaign_id: string | null;
  creative_id: string | null;
  type: 'portal_open' | 'impression' | 'click' | 'auth_success' | 'auth_error' | 'otp_sent' | 'survey_submit' | 'video_complete' | 'link_click';
  auth_method: string;
  device_hash: string;
  os: string;
  device_type: string;
  browser: string;
  latency_ms: number | null;
  props: Row;
}

const COLUMNS = `id uuid, ts timestamptz, tenant_id uuid, network_id uuid, location_id uuid, ap_id uuid, campaign_id uuid, creative_id uuid, type text, auth_method text,
  device_hash text, os text, device_type text, browser text, latency_ms integer, props jsonb`;
const NAMES = 'id, ts, tenant_id, network_id, location_id, ap_id, campaign_id, creative_id, type, auth_method, device_hash, os, device_type, browser, latency_ms, props';

async function write(tx: Tx, batch: PortalEvent[]) {
  // Sự kiện gửi lại trùng id bị bỏ qua, nên số lượt không bao giờ bị đếm hai lần.
  const fresh = await tx.rows(
    `INSERT INTO events (${NAMES}) SELECT ${NAMES} FROM jsonb_to_recordset($1::jsonb) AS e(${COLUMNS})
     ON CONFLICT (id) DO NOTHING RETURNING tenant_id, ap_id, location_id, type, device_hash, ts`, [JSON.stringify(batch)]);
  const ok = JSON.stringify(fresh.filter((e) => e.type === 'auth_success'));
  // Sắp thứ tự trước khi ghi để hai tiến trình không khóa chéo nhau.
  await tx.count(
    `INSERT INTO devices AS d (tenant_id, device_hash, first_seen_at, last_seen_at, visits)
     SELECT tenant_id, device_hash, min(ts), max(ts), count(*) FROM jsonb_to_recordset($1::jsonb) AS e(tenant_id uuid, device_hash text, ts timestamptz)
      GROUP BY 1, 2 ORDER BY 1, 2
     ON CONFLICT (tenant_id, device_hash) DO UPDATE SET visits = d.visits + excluded.visits,
       first_seen_at = least(d.first_seen_at, excluded.first_seen_at), last_seen_at = greatest(d.last_seen_at, excluded.last_seen_at)`, [ok]);
  await tx.count(
    `UPDATE guests g SET last_seen_at = s.ts, last_location_id = coalesce(s.location_id, g.last_location_id)
       FROM (SELECT DISTINCT ON (gd.guest_id) gd.guest_id, e.ts, e.location_id
               FROM jsonb_to_recordset($1::jsonb) AS e(tenant_id uuid, device_hash text, location_id uuid, ts timestamptz)
               JOIN guest_devices gd ON gd.tenant_id = e.tenant_id AND gd.device_hash = e.device_hash ORDER BY gd.guest_id, e.ts DESC) s
      WHERE g.id = s.guest_id AND g.last_seen_at < s.ts`, [ok]);
  await tx.count(
    `UPDATE access_points a SET last_seen_at = s.ts
       FROM (SELECT ap_id, max(ts) AS ts FROM jsonb_to_recordset($1::jsonb) AS e(ap_id uuid, ts timestamptz) WHERE ap_id IS NOT NULL GROUP BY 1) s
      WHERE a.id = s.ap_id AND (a.last_seen_at IS NULL OR a.last_seen_at < s.ts)`, [JSON.stringify(fresh)]);
}

/** Hàng đợi sự kiện trong bộ nhớ: khách không phải chờ ghi CSDL, và CSDL lỗi thì giữ lại ghi sau. */
class EventQueue {
  private queue: PortalEvent[] = [];
  private busy: Promise<void> | null = null;
  private readonly timer = setInterval(() => void this.flush(), 1000).unref();
  private static readonly MAX = 200_000;

  push(e: PortalEvent) {
    this.queue.push(e);
    if (this.queue.length > EventQueue.MAX) {
      this.queue.splice(0, 1000);
      console.error('Hàng đợi sự kiện đầy, đã bỏ 1.000 sự kiện cũ nhất');
    }
  }
  /** Còn sự kiện chưa ghi được vào CSDL. */
  get pending() { return this.queue.length > 0; }
  flush(): Promise<void> {
    return (this.busy ??= this.drain().finally(() => (this.busy = null)));
  }
  private async drain() {
    while (this.queue.length) {
      const batch = this.queue.slice(0, 500);
      try {
        await asSystem((tx) => write(tx, batch));
      } catch (e: any) {
        // Lỗi dữ liệu (nhóm 22, 23 của PostgreSQL): ghi từng cái và bỏ cái hỏng. Lỗi khác: giữ lại, thử lại sau.
        if (!/^2[23]/.test(e?.code ?? '')) return void console.error('Chưa ghi được sự kiện, sẽ thử lại:', e.message);
        for (const one of batch) {
          await asSystem((tx) => write(tx, [one])).catch((x) => console.error(`Bỏ sự kiện hỏng ${one.id}:`, x.message));
        }
      }
      const done = new Set(batch);
      this.queue = this.queue.filter((e) => !done.has(e));
    }
  }
  async stop() {
    clearInterval(this.timer);
    await this.flush();
  }
}
export const events = new EventQueue();
