// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { createHash } from 'node:crypto';
import { keepChanged, remember, takeChanged } from './adapters/heard.js';
import { asSystem } from './db.js';
import { normalizeMac } from './util.js';

/** Những gì thiết bị tự báo về, gom trong bộ nhớ rồi ghi một lượt, để AP không phải chờ CSDL. */
interface Usage { network_id: string; tenant_id: string; session: string; started_at: string; updated_at: string; ended: boolean; bytes_down: number; bytes_up: number }
type Net = { id: string; tenant_id: string };
const MAX = 50_000;
let usage = new Map<string, Usage>();
let pings = new Map<string, { network_id: string; mac: string | null; at: string }>();

/** `id` là mã phiên riêng của thiết bị; chỉ lưu dạng băm. Số đo là số cộng dồn từ đầu phiên. */
export function noteUsage(n: Net, id: string, u: { seconds: number; down: number; up: number; ended: boolean }) {
  const session = createHash('sha256').update(id).digest('base64url').slice(0, 22);
  const key = `${n.id}|${session}`;
  const old = usage.get(key);
  if (!old && usage.size >= MAX) return;
  const now = Date.now();
  usage.set(key, {
    network_id: n.id, tenant_id: n.tenant_id, session, updated_at: new Date(now).toISOString(),
    started_at: old?.started_at ?? new Date(now - Math.min(Math.max(u.seconds, 0), 31_536_000) * 1000).toISOString(),
    ended: u.ended || !!old?.ended, bytes_down: Math.max(u.down, old?.bytes_down ?? 0), bytes_up: Math.max(u.up, old?.bytes_up ?? 0),
  });
}
/** AP báo còn sống. Thiết bị có thể gửi tên thay cho MAC; khi đó chỉ nhận ra được nếu mạng có đúng một AP. */
export function noteAlive(n: Net, gwId: unknown) {
  const mac = normalizeMac(gwId);
  if (pings.size < MAX) pings.set(`${n.id}|${mac}`, { network_id: n.id, mac, at: new Date().toISOString() });
}

let busy: Promise<void> | null = null;
export const flushDeviceLog = () => (busy ??= flush().finally(() => { busy = null; }));
async function flush() {
  const calls = takeChanged();
  const [u, p] = [usage, pings];
  if (!calls.length && !u.size && !p.size) return;
  usage = new Map();
  pings = new Map();
  try {
    await asSystem(async (tx) => {
      if (calls.length) {
        await tx.count(
          `INSERT INTO network_calls (network_id, tenant_id, calls) SELECT n.id, n.tenant_id, c.calls FROM jsonb_to_recordset($1::jsonb) AS c(key text, calls jsonb) JOIN networks n ON n.network_key = c.key
           ON CONFLICT (network_id) DO UPDATE SET calls = excluded.calls`, [JSON.stringify(calls.map(([key, calls]) => ({ key, calls })))]);
      }
      if (u.size) {
        await tx.count(
          `INSERT INTO device_sessions AS s (network_id, tenant_id, session, started_at, updated_at, ended, bytes_down, bytes_up)
           SELECT x.network_id, x.tenant_id, x.session, x.started_at, x.updated_at, x.ended, x.bytes_down, x.bytes_up
             FROM jsonb_to_recordset($1::jsonb) AS x(network_id uuid, tenant_id uuid, session text, started_at timestamptz, updated_at timestamptz, ended boolean, bytes_down bigint, bytes_up bigint)
             JOIN networks n ON n.id = x.network_id
           ON CONFLICT (network_id, session) DO UPDATE SET started_at = least(s.started_at, excluded.started_at), updated_at = excluded.updated_at, ended = s.ended OR excluded.ended,
             bytes_down = greatest(s.bytes_down, excluded.bytes_down), bytes_up = greatest(s.bytes_up, excluded.bytes_up)`, [JSON.stringify([...u.values()])]);
      }
      if (p.size) {
        await tx.count(
          `WITH p AS (SELECT * FROM jsonb_to_recordset($1::jsonb) AS p(network_id uuid, mac macaddr, at timestamptz)),
                aps AS (SELECT a.id, l.network_id, count(*) OVER (PARTITION BY l.network_id) AS n FROM access_points a JOIN locations l ON l.id = a.location_id
                         WHERE a.deleted_at IS NULL AND l.deleted_at IS NULL AND l.network_id IN (SELECT network_id FROM p)),
                hit AS (SELECT aps.id, max(p.at) AS at FROM aps JOIN p ON p.network_id = aps.network_id
                          AND CASE WHEN p.mac IS NULL THEN aps.n = 1 ELSE EXISTS (SELECT 1 FROM ap_macs m WHERE m.ap_id = aps.id AND m.mac = p.mac) END GROUP BY 1)
           UPDATE access_points a SET pinged_at = hit.at, reported_online = true, reported_at = hit.at, down_since = NULL FROM hit WHERE a.id = hit.id`, [JSON.stringify([...p.values()])]);
      }
    });
  } catch (e) {
    keepChanged(calls);
    // Số mới tới trong lúc ghi thì giữ số mới.
    usage = new Map([...u, ...usage]);
    pings = new Map([...p, ...pings]);
    console.error('Chưa ghi được số liệu thiết bị báo về, sẽ thử lại:', (e as Error).message);
  }
}

/** AP từng báo đều đặn mà im quá 10 phút thì coi là mất tín hiệu. Mạng đã nối API của hãng thì theo API. Máy chủ vừa chạy thì chờ AP báo lại đã. */
export async function markSilent(uptime = process.uptime()) {
  if (uptime < 900) return;
  await asSystem((tx) => tx.count(
    `UPDATE access_points a SET reported_online = false, reported_at = now(), down_since = coalesce(a.down_since, a.pinged_at) FROM locations l JOIN networks n ON n.id = l.network_id
      WHERE l.id = a.location_id AND a.deleted_at IS NULL AND a.pinged_at < now() - interval '10 minutes' AND (a.last_seen_at IS NULL OR a.last_seen_at < now() - interval '10 minutes')
        AND n.vendor IN ('ruijie-cloud', 'wifidog') AND NOT n.config ? 'app_id'`));
}

export async function startDeviceLog() {
  for (const r of await asSystem((tx) => tx.rows('SELECT n.network_key, c.calls FROM network_calls c JOIN networks n ON n.id = c.network_id WHERE n.deleted_at IS NULL LIMIT 5000'))) remember(r.network_key, r.calls);
  const timer = setInterval(() => void flushDeviceLog(), 10_000);
  return () => { clearInterval(timer); return flushDeviceLog(); };
}
