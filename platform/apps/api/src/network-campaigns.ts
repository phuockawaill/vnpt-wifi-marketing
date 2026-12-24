import { z } from 'zod';
import { appliesTo, isOver, Plan, PLANS, reached } from './ads.js';
import { dayParts, STATE, weekdays } from './campaigns.js';
import { Row, Tx } from './db.js';
import { Actor, audit, Problem } from './http.js';

const at = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Hãy chọn đủ ngày và giờ')
  .refine((v) => new Date(`${v}Z`).toJSON()?.startsWith(v), 'Ngày giờ không hợp lệ').nullable().default(null);
const plan = z.object({
  campaign_id: z.uuid(), attached: z.boolean().default(false), off: z.boolean().default(false),
  starts_at: at, ends_at: at, weekdays, day_parts: dayParts,
  goal_type: z.enum(['time', 'visits', 'phones', 'surveys']).default('time'),
  goal_value: z.number().int().min(0).max(1_000_000_000).default(0),
  on_goal: z.enum(['stop', 'report']).default('stop'),
}).refine((p) => !p.starts_at || !p.ends_at || p.ends_at > p.starts_at, 'Lúc kết thúc phải sau lúc bắt đầu')
  .refine((p) => p.goal_type === 'time' || p.goal_value > 0, 'Hãy nhập số cần đạt của mục tiêu');
export const plansBody = z.array(plan).max(200);
export type Plans = z.infer<typeof plansBody>;

const COLUMNS = ['campaign_id', 'attached', 'off', 'starts_at', 'ends_at', 'weekdays', 'day_parts', 'goal_type', 'goal_value', 'on_goal'];

/** Ghi toàn bộ phần chiến dịch của một network. Dòng đã có thì giữ mốc bắt đầu đếm mục tiêu. */
export async function savePlans(tx: Tx, me: Actor, tenantId: string, networkId: string, list: Plans) {
  if (!me.permissions.includes('campaign:write')) throw new Problem(403, 'FORBIDDEN', 'Tài khoản này không được sửa chiến dịch');
  const bad = (message: string) => new Problem(422, 'VALIDATION', message, [{ field: 'campaigns', message }]);
  const ids = list.map((p) => p.campaign_id);
  if (new Set(ids).size !== ids.length) throw bad('Có chiến dịch bị thêm hai lần');
  const found = new Map((await tx.rows('SELECT id, name, starts_on, ends_on FROM campaigns WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL', [ids])).map((c) => [c.id, c]));
  for (const p of list) {
    const c = found.get(p.campaign_id);
    if (!c) throw bad('Có chiến dịch không còn tồn tại');
    if (!p.off && ((p.starts_at && p.starts_at.slice(0, 10) > c.ends_on) || (p.ends_at && p.ends_at.slice(0, 10) < c.starts_on))) {
      const day = (d: string) => d.split('-').reverse().join('/');
      throw bad(`Giờ hẹn nằm ngoài thời gian của chiến dịch "${c.name}" (${day(c.starts_on)} đến ${day(c.ends_on)})`);
    }
  }
  const read = () => tx.rows(`SELECT ${COLUMNS.join(', ')} FROM network_campaigns WHERE network_id = $1 ORDER BY campaign_id`, [networkId]);
  const before = await read();
  await tx.count('DELETE FROM network_campaigns WHERE network_id = $1 AND campaign_id <> ALL($2::uuid[])', [networkId, ids]);
  await tx.count(
    `INSERT INTO network_campaigns (tenant_id, network_id, ${COLUMNS.join(', ')}) SELECT $1, $2, ${COLUMNS.join(', ')}
       FROM jsonb_to_recordset($3::jsonb) AS x(campaign_id uuid, attached boolean, off boolean, starts_at timestamp, ends_at timestamp, weekdays int[], day_parts jsonb, goal_type text, goal_value int, on_goal text)
     ON CONFLICT (network_id, campaign_id) DO UPDATE SET ${COLUMNS.slice(1).map((c) => `${c} = excluded.${c}`).join(', ')}`,
    [tenantId, networkId, JSON.stringify(list)]);
  const after = await read();
  if (JSON.stringify(before) !== JSON.stringify(after)) await audit(tx, me, 'update', 'network_campaigns', networkId, { campaigns: before }, { campaigns: after });
}

interface Spot { network_id: string; location_id: string | null; category: string; ward: string }
const spotsOf = async (tx: Tx) => {
  const list = await tx.rows<any>('SELECT network_id, id AS location_id, category, ward FROM locations WHERE deleted_at IS NULL') as Spot[];
  // Network chưa có địa điểm thì vẫn có khách, chỉ là chưa biết ở đâu.
  return (network: string): Spot[] => [...list.filter((l) => l.network_id === network), { network_id: network, location_id: null, category: '', ward: '' }];
};
const LIST = `SELECT c.id, c.name, ${STATE} AS state, to_char(now() AT TIME ZONE t.timezone, 'YYYY-MM-DD"T"HH24:MI') AS local_now, c.starts_on, c.ends_on, c.priority, ${PLANS} AS plans,
    (SELECT coalesce(jsonb_agg(jsonb_build_object('type', type, 'target', target)), '[]') FROM campaign_targets g WHERE g.campaign_id = c.id) AS targets
  FROM campaigns c JOIN tenants t ON t.id = c.tenant_id WHERE c.deleted_at IS NULL`;

/** Mọi chiến dịch dùng được cho một network. `by_target`: đang chạy ở đây theo phần nơi áp dụng của chính chiến dịch. */
export async function plansOf(tx: Tx, networkId: string | null) {
  const spots = (await spotsOf(tx))(networkId ?? '');
  const rows = await tx.rows<any>(`${LIST} ORDER BY c.id DESC LIMIT 500`);
  return rows.map(({ plans, targets, local_now: _, ...c }) => ({ ...c, by_target: spots.some((s) => appliesTo({ targets }, s)), plan: (plans as Plan[]).find((p) => p.network_id === networkId) ?? null }))
    .filter((c) => c.plan || c.state !== 'expired');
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
  if (!await tx.one(`SELECT 1 FROM network_campaigns WHERE goal_type <> 'time' AND NOT off LIMIT 1`)) return [];
  const rows = await tx.rows<any>(`SELECT * FROM (${LIST}) x WHERE state = 'running'`);
  const names = new Map((await tx.rows('SELECT id, name FROM networks WHERE deleted_at IS NULL')).map((n) => [n.id, n.name as string]));
  return rows.flatMap((c) => (c.plans as Plan[]).filter((p) => !p.off && reached(p) && names.has(p.network_id)).map((p) => ({ name: c.name as string, network: names.get(p.network_id)! })));
}
