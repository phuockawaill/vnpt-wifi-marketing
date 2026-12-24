// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { adapters } from './adapters/index.js';
import { asSystem, Row } from './db.js';
import { fullConfig } from './networks.js';

const TIMEOUT_MS = 15_000;
const AT_ONCE = 5;

export async function checkNetwork(n: Row) {
  const a = adapters.get(n.vendor)!;
  const cfg = fullConfig(n);
  let ok = false;
  let message = '';
  let devices: { mac: string; online: boolean }[] = [];
  try {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    if (a.devices) {
      devices = (await a.devices(cfg, signal)).filter((d): d is typeof d & { online: boolean } => !!d.mac && d.online !== null);
      ok = true;
    } else ({ ok, message } = await a.verify(cfg, signal, n.network_key));
  } catch (e) {
    message = (e as Error).message;
  }
  await asSystem(async (tx) => {
    await tx.count('UPDATE networks SET checked_at = now(), check_message = $2, check_failures = CASE WHEN $3 THEN 0 ELSE check_failures + 1 END, failing_since = CASE WHEN $3 THEN NULL WHEN check_failures = 0 THEN now() ELSE coalesce(failing_since, now()) END WHERE id = $1', [n.id, ok ? '' : message.slice(0, 500), ok]);
    if (devices.length) {
      await tx.count(
        `UPDATE access_points a SET reported_online = d.online, reported_at = now(), down_since = CASE WHEN d.online THEN NULL ELSE coalesce(a.down_since, now()) END
           FROM jsonb_to_recordset($2::jsonb) AS d(mac macaddr, online boolean), ap_macs m, locations l
          WHERE m.mac = d.mac AND a.id = m.ap_id AND l.id = a.location_id AND l.network_id = $1 AND a.deleted_at IS NULL`, [n.id, JSON.stringify(devices)]);
    }
  });
}

/** Hỏi lần lượt mọi thiết bị điều khiển có API. */
export async function checkDevices() {
  const list = (await asSystem((tx) => tx.rows(
    `SELECT n.* FROM networks n JOIN tenants t ON t.id = n.tenant_id WHERE n.deleted_at IS NULL AND t.deleted_at IS NULL AND t.status = 'active' ORDER BY n.id`)))
    .filter((n) => adapters.get(n.vendor)?.monitored?.(fullConfig(n)));
  const worker = async () => { for (let n = list.shift(); n; n = list.shift()) await checkNetwork(n).catch((e) => console.error('Chưa kiểm tra được thiết bị:', e.message)); };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
}
