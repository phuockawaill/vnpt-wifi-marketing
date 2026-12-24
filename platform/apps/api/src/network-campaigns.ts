// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { z } from 'zod';
import { appliesTo, isOver, Place, Plan, PLANS, reached } from './ads.js';
import { dayParts, STATE, weekdays } from './campaign-parts.js';
import { Row, Tx } from './db.js';
import { Problem } from './http.js';

const at = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Hãy chọn đủ ngày và giờ')
  .refine((v) => new Date(`${v}Z`).toJSON()?.startsWith(v), 'Ngày giờ không hợp lệ').nullable().default(null);
const plan = z.object({
  network_id: z.uuid(), ssids: z.array(z.uuid()).max(16).default([]),
  starts_at: at, ends_at: at, weekdays, day_parts: dayParts,
  goal_type: z.enum(['time', 'visits', 'phones', 'surveys']).default('time'),
  goal_value: z.number().int().min(0).max(1_000_000_000).default(0),
  on_goal: z.enum(['stop', 'report']).default('stop'),
}).refine((p) => !p.starts_at || !p.ends_at || p.ends_at > p.starts_at, 'Lúc kết thúc phải sau lúc bắt đầu')
  .refine((p) => p.goal_type === 'time' || p.goal_value > 0, 'Hãy nhập số cần đạt của mục tiêu');
export const plansBody = z.array(plan).max(200);
export type Plans = z.infer<typeof plansBody>;

export const PLAN_COLUMNS = ['network_id', 'ssids', 'starts_at', 'ends_at', 'weekdays', 'day_parts', 'goal_type', 'goal_value', 'on_goal'];

/** Ghi giờ chạy và mục tiêu của chiến dịch ở từng network đã chọn. Dòng đã có thì giữ mốc bắt đầu đếm mục tiêu. */
export async function savePlans(tx: Tx, tenantId: string, c: { id: string; starts_on: string; ends_on: string; networks: string[] }, list: Plans) {
  const bad = (message: string) => new Problem(422, 'VALIDATION', message, [{ field: 'networks', message }]);
  const ids = list.map((p) => p.network_id);
  if (new Set(ids).size !== ids.length) throw bad('Có mạng WiFi bị thêm hai lần');
  const day = (d: string) => d.split('-').reverse().join('/');
  for (const p of list) {
    if (!c.networks.includes(p.network_id)) throw bad('Chỉ đặt giờ và mục tiêu được ở mạng WiFi đã chọn');
    if ((p.starts_at && p.starts_at.slice(0, 10) > c.ends_on) || (p.ends_at && p.ends_at.slice(0, 10) < c.starts_on)) throw bad(`Giờ hẹn ở mạng WiFi nằm ngoài thời gian của chiến dịch (${day(c.starts_on)} đến ${day(c.ends_on)})`);
  }
  const known = new Map((await tx.rows('SELECT id, ssids FROM networks WHERE id = ANY($1::uuid[])', [ids])).map((n) => [n.id, (n.ssids as { id: string }[]).map((x) => x.id)]));
  if (list.some((p) => p.ssids.some((x) => !known.get(p.network_id)?.includes(x)))) throw bad('Có sóng WiFi đã chọn không còn. Hãy mở lại chiến dịch.');
  await tx.count('DELETE FROM network_campaigns WHERE campaign_id = $1 AND network_id <> ALL($2::uuid[])', [c.id, ids]);
  await tx.count(
    `INSERT INTO network_campaigns (tenant_id, campaign_id, ${PLAN_COLUMNS.join(', ')}) SELECT $1, $2, ${PLAN_COLUMNS.join(', ')}
       FROM jsonb_to_recordset($3::jsonb) AS x(network_id uuid, ssids uuid[], starts_at timestamp, ends_at timestamp, weekdays int[], day_parts jsonb, goal_type text, goal_value int, on_goal text)
     ON CONFLICT (network_id, campaign_id) DO UPDATE SET ${PLAN_COLUMNS.slice(1).map((k) => `${k} = excluded.${k}`).join(', ')}`,
    [tenantId, c.id, JSON.stringify(list)]);
}

/** Địa điểm ở dạng dùng cho appliesTo. */
export const PLACES = `SELECT l.id AS location_id, l.network_id, l.category, l.ward, ARRAY(SELECT a.id FROM access_points a WHERE a.location_id = l.id AND a.deleted_at IS NULL) AS ap_ids FROM locations l`;
const spotsOf = async (tx: Tx) => {
  const list = await tx.rows<any>(`${PLACES} WHERE l.deleted_at IS NULL`) as Place[];
  // Network chưa có địa điểm thì vẫn có khách, chỉ là chưa biết ở đâu.
  return (network: string): Place[] => [...list.filter((l) => l.network_id === network), { network_id: network, location_id: null, category: '', ward: '' }];
};
const LIST = `SELECT c.id, c.name, ${STATE} AS state, to_char(now() AT TIME ZONE t.timezone, 'YYYY-MM-DD"T"HH24:MI') AS local_now, c.starts_on, c.ends_on, c.priority, ${PLANS} AS plans,
    (SELECT coalesce(jsonb_agg(jsonb_build_object('type', type, 'target', target)), '[]') FROM campaign_targets g WHERE g.campaign_id = c.id) AS targets
  FROM campaigns c JOIN tenants t ON t.id = c.tenant_id WHERE c.deleted_at IS NULL`;

/** Các chiến dịch đang chạy hoặc đã lên lịch ở một network, để xem từ phía network. */
export async function plansOf(tx: Tx, networkId: string) {
  const spots = (await spotsOf(tx))(networkId);
  const rows = await tx.rows<any>(`SELECT * FROM (${LIST}) x WHERE state IN ('running', 'scheduled') ORDER BY state, priority DESC, name`);
  return rows.filter((c) => spots.some((s) => appliesTo(c, s)))
    .map(({ plans, targets: _, local_now: _l, ...c }) => ({ ...c, plan: (plans as Plan[]).find((p) => p.network_id === networkId) ?? null }));
}

/** Tên các chiến dịch đang chạy ở từng network. */
export async function runningAt(tx: Tx, networks: string[]): Promise<Map<string, string[]>> {
  const spots = await spotsOf(tx);
  const list = (await tx.rows<any>(`SELECT * FROM (${LIST}) x WHERE state = 'running' ORDER BY priority DESC, name`)) as (Row & { targets: []; plans: Plan[] })[];
  return new Map(networks.map((id) => {
    const here = spots(id);
    return [id, list.filter((c) => {
      const p = c.plans.find((x) => x.network_id === id);
      const open = !p || (!isOver(p) && (!p.starts_at || p.starts_at <= c.local_now) && (!p.ends_at || p.ends_at > c.local_now));
      return open && here.some((s) => appliesTo(c, s));
    }).map((c) => c.name)];
  }));
}

/** Mục tiêu đã đạt của những chiến dịch còn trong thời gian chạy. */
export async function goalsReached(tx: Tx): Promise<{ name: string; network: string }[]> {
  if (!await tx.one(`SELECT 1 FROM network_campaigns WHERE goal_type <> 'time' LIMIT 1`)) return [];
  const rows = await tx.rows<any>(`SELECT * FROM (${LIST}) x WHERE state = 'running'`);
  const names = new Map((await tx.rows('SELECT id, name FROM networks WHERE deleted_at IS NULL')).map((n) => [n.id, n.name as string]));
  return rows.flatMap((c) => (c.plans as Plan[]).filter((p) => reached(p) && names.has(p.network_id)).map((p) => ({ name: c.name as string, network: names.get(p.network_id)! })));
}
