// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { GuestProfile, Group, matches, withSegments } from './audience.js';
import type { CreativeDocument } from './creative-doc.js';
import { asSystem } from './db.js';
import { events } from './events.js';
import { assign, autoShares, tallies } from './experiment.js';
import type { Pixels } from './pixels.js';
import type { SessionParams } from './session-params.js';
import { portalCache } from './portal-cache.js';

/** Một nội dung trong chiến dịch. Phần để trống thì theo chiến dịch. */
export interface Content {
  id: string; version_id: string; weight: number; document: CreativeDocument;
  starts_on: string | null; ends_on: string | null; weekdays: number[]; day_parts: DayPart[]; targets: Target[];
}
interface DayPart { from: string; to: string }
interface Target { type: 'location' | 'network' | 'category' | 'ward' | 'ap'; target: string }
export interface Campaign extends Pixels {
  id: string;
  starts_on: string;
  ends_on: string;
  weekdays: number[];
  day_parts: DayPart[];
  priority: number;
  kpi_total: number;
  kpi_daily: number;
  freq_cap_daily: number;
  audience: Group | null;
  landing_url: string;
  session_limits?: Partial<SessionParams>;
  split: 'rotate' | 'test' | 'auto';
  creatives: Content[];
  targets: (Target & { kpi_daily: number })[];
  plans?: Plan[];
}
/** Cách chạy riêng của chiến dịch ở một Wifi Network. Ngày trong tuần và khung giờ đã đặt thì thay cho phần của chiến dịch ở network đó. */
export interface Plan {
  network_id: string; ssids: string[]; ssid_names: string[]; starts_at: string | null; ends_at: string | null; weekdays: number[]; day_parts: DayPart[];
  goal_type: 'time' | 'visits' | 'phones' | 'surveys'; goal_value: number; on_goal: 'stop' | 'report'; done: number;
}
/** Các Plan của chiến dịch c (thuộc tenant t), kèm số đã đạt tính từ lúc bắt đầu. */
export const PLANS = `(SELECT coalesce(jsonb_agg(jsonb_build_object('network_id', p.network_id, 'ssids', p.ssids,
    'ssid_names', (SELECT coalesce(jsonb_agg(s->>'name'), '[]') FROM networks n, jsonb_array_elements(n.ssids) s WHERE n.id = p.network_id AND (s->>'id')::uuid = ANY(p.ssids)),
    'starts_at', to_char(p.starts_at, 'YYYY-MM-DD"T"HH24:MI'), 'ends_at', to_char(p.ends_at, 'YYYY-MM-DD"T"HH24:MI'), 'weekdays', p.weekdays, 'day_parts', p.day_parts,
    'goal_type', p.goal_type, 'goal_value', p.goal_value, 'on_goal', p.on_goal, 'done', CASE WHEN p.goal_type = 'time' THEN 0 ELSE
      (SELECT CASE WHEN p.goal_type = 'phones' THEN count(DISTINCT e.device_hash) ELSE count(*) END FROM events e
        WHERE e.campaign_id = p.campaign_id AND e.network_id = p.network_id AND e.ts >= coalesce(p.starts_at AT TIME ZONE t.timezone, p.since)
          AND e.type = CASE WHEN p.goal_type = 'surveys' THEN 'survey_submit' ELSE 'auth_success' END AND (p.goal_type <> 'phones' OR e.auth_method = 'otp')) END)), '[]')
  FROM network_campaigns p WHERE p.campaign_id = c.id)`;
export interface Place {
  network_id: string; location_id: string | null; category: string; ward: string;
  /** AP khách đang nối vào. `ap_ids` là mọi AP của địa điểm, dùng khi chỉ hỏi chiến dịch có chạy ở địa điểm đó không. */
  ap_id?: string | null; ap_ids?: string[];
  /** Mã sóng khách đang dùng, null khi không nhận ra. Không có trường này thì không xét tới sóng. */
  ssid?: string | null;
}
export interface Clock { day: string; weekday: number; minute: number }
export interface Counts { total: number; day: number; here: number }

const formats = new Map<string, Intl.DateTimeFormat>();
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** Ngày, thứ (1 = thứ Hai) và phút trong ngày theo múi giờ của tenant. */
export function clockAt(timezone: string, at = new Date()): Clock {
  let f = formats.get(timezone);
  if (!f) formats.set(timezone, (f = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' })));
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, weekday: WEEKDAYS.indexOf(p.weekday!) + 1, minute: Number(p.hour) * 60 + Number(p.minute) };
}

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const parts = (c: Pick<Campaign, 'day_parts'>) => (c.day_parts.length ? c.day_parts.map((d) => [minutes(d.from), minutes(d.to)] as const) : [[0, 1440] as const]);
type Schedule = Pick<Content, 'starts_on' | 'ends_on' | 'weekdays' | 'day_parts'>;
export const isOnAir = (c: Schedule, now: Clock) => (!c.starts_on || now.day >= c.starts_on) && (!c.ends_on || now.day <= c.ends_on) && c.weekdays.includes(now.weekday)
  && parts(c).some(([from, to]) => now.minute >= from && now.minute < to);

const planAt = (c: { plans?: Plan[] }, p: Place) => c.plans?.find((x) => x.network_id === p.network_id);
export const reached = (p: Plan) => p.goal_type !== 'time' && p.done >= p.goal_value;
/** Đã đủ mục tiêu và được đặt là dừng. */
export const isOver = (p: Plan) => p.on_goal === 'stop' && reached(p);
const inWindow = (p: Plan | undefined, now: Clock) => {
  const at = `${now.day}T${hhmm(now.minute)}`;
  return !p || ((!p.starts_at || at >= p.starts_at) && (!p.ends_at || at < p.ends_at));
};
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const scheduleAt = (c: Campaign, p: Place): Schedule => {
  const own = planAt(c, p);
  return { starts_on: c.starts_on, ends_on: c.ends_on, weekdays: own && own.weekdays.length < 7 ? own.weekdays : c.weekdays, day_parts: own?.day_parts.length ? own.day_parts : c.day_parts };
};
/** Lịch của chiến dịch ở một nơi, đã tính phần đặt riêng cho Wifi Network. */
export const isOnAirAt = (c: Campaign, p: Place, now: Clock) => isOnAir(scheduleAt(c, p), now) && inWindow(planAt(c, p), now);

export function appliesTo(c: { targets: Target[] }, p: Place) {
  return !c.targets.length || c.targets.some((t) => (t.type === 'ap' && p.ap_ids?.includes(t.target)) || t.target === (
    t.type === 'ap' ? p.ap_id : t.type === 'location' ? p.location_id : t.type === 'network' ? p.network_id : t.type === 'category' ? p.category : p.ward));
}
/** Thứ hạng khi nhiều chiến dịch cùng chạy được ở một nơi: chiến dịch chọn thẳng AP này đứng trên, rồi tới số ưu tiên. */
export const rankAt = (c: Campaign, p: Place) => c.priority + (p.ap_id && c.targets.some((t) => t.type === 'ap' && t.target === p.ap_id) ? 100 : 0);
/** Các nội dung của chiến dịch được hiện ở nơi này, lúc này. */
export const contentsFor = (c: Campaign, p: Place, now: Clock) => c.creatives.filter((x) => appliesTo(x, p) && isOnAir(x, now));
const dailyHere = (c: Campaign, p: Place) => c.targets.find((t) => t.type === 'location' && t.target === p.location_id)?.kpi_daily ?? 0;

/** Phần KPI ngày còn lại so với phần thời gian còn lại: chạy chậm thì được ưu tiên hơn, chạy nhanh thì nhường. */
export function pacing(c: Campaign, day: number, now: Clock) {
  if (!c.kpi_daily) return 1;
  const all = parts(c).reduce((n, [a, b]) => n + b - a, 0);
  const left = parts(c).reduce((n, [a, b]) => n + Math.max(0, b - Math.max(a, now.minute)), 0);
  return Math.min(3, Math.max(0.1, (1 - day / c.kpi_daily) / Math.max(left / all, 1 / all)));
}

export function weighted<T>(items: T[], weight: (x: T) => number, random: () => number): T {
  let at = random() * items.reduce((n, x) => n + weight(x), 0);
  for (const x of items) if ((at -= weight(x)) < 0) return x;
  return items.at(-1)!;
}

export type Blocker = 'creative' | 'content' | 'place' | 'not_started' | 'ended' | 'weekday' | 'hour' | 'kpi_total' | 'kpi_daily' | 'kpi_here' | 'net_time' | 'net_goal' | 'ssid';
/** Những gì đang ngăn chiến dịch hiện ở một nơi, chưa xét tới từng khách. Cổng khách và nút "Vì sao chưa hiện?" cùng dùng hàm này. */
export function blockers(c: Campaign, place: Place, now: Clock, n: Counts): Blocker[] {
  const out: Blocker[] = [];
  const here = dailyHere(c, place);
  const own = planAt(c, place);
  const plan = scheduleAt(c, place);
  if (!c.creatives.length) out.push('creative');
  if (!appliesTo(c, place)) out.push('place');
  if (now.day < c.starts_on) out.push('not_started');
  else if (now.day > c.ends_on) out.push('ended');
  else if (!plan.weekdays.includes(now.weekday)) out.push(own && own.weekdays.length < 7 ? 'net_time' : 'weekday');
  else if (!isOnAir(plan, now)) out.push(own?.day_parts.length ? 'net_time' : 'hour');
  else if (!inWindow(own, now)) out.push('net_time');
  if (own && isOver(own)) out.push('net_goal');
  if (own?.ssids?.length && place.ssid !== undefined && !own.ssids.includes(place.ssid ?? '')) out.push('ssid');
  if (c.creatives.length && !contentsFor(c, place, now).length) out.push('content');
  if (c.kpi_total && n.total >= c.kpi_total) out.push('kpi_total');
  if (c.kpi_daily && n.day >= c.kpi_daily) out.push('kpi_daily');
  if (here && n.here >= here) out.push('kpi_here');
  return out;
}

/** Thuật toán 5.2 của SRS. Trả về null khi không chiến dịch nào phù hợp. */
export function choose(list: Campaign[], place: Place, guest: GuestProfile, now: Clock,
  counts: (c: Campaign) => Counts, seenToday: (c: Campaign) => number, device = '', random = Math.random) {
  const fit = list.filter((c) => !blockers(c, place, now, counts(c)).length
    && (!c.freq_cap_daily || seenToday(c) < c.freq_cap_daily) && matches(c.audience, guest));
  if (!fit.length) return null;
  const top = Math.max(...fit.map((c) => rankAt(c, place)));
  const campaign = weighted(fit.filter((c) => rankAt(c, place) === top), (c) => pacing(c, counts(c).day, now), random);
  const contents = contentsFor(campaign, place, now);
  const creative = campaign.split === 'rotate' ? weighted(contents, (x) => x.weight, random) : assign(campaign.id, device, contents, (x) => x.weight);
  return { campaign, creative };
}

const HOLD_MS = 60_000;
interface Click { tenant: string; campaign: string; location: string | null; day: string; at: number }
interface Base { day: string; total: Map<string, number>; today: Map<string, number>; here: Map<string, number> }

/**
 * Bộ đếm lượt bấm: số trong bảng sự kiện cộng phần phát sinh từ lần đọc gần nhất. Khách đang xem mà chưa bấm
 * được giữ chỗ 60 giây, nên nhiều khách cùng mở một lúc không làm vượt KPI.
 */
class Counters {
  private readonly base = new Map<string, Base>();
  private clicks: Click[] = [];
  private readonly holds = new Map<string, Map<string, { until: number; location: string | null }>>();
  private readonly shown = new Map<string, { day: string; n: number }>();

  async refresh(tenantId: string, day: string, timezone: string) {
    await events.flush();
    if (events.pending) throw new Error('còn sự kiện chưa ghi được');
    const start = Date.now();
    const rows = await asSystem((tx) => tx.rows(
      `SELECT e.campaign_id, e.location_id, count(*) AS total,
              count(*) FILTER (WHERE e.ts >= ($2::date)::timestamp AT TIME ZONE $3) AS today
         FROM events e JOIN campaigns c ON c.id = e.campaign_id
        WHERE c.tenant_id = $1 AND c.status = 'active' AND c.deleted_at IS NULL AND e.type = 'click' AND e.ts < $4 GROUP BY 1, 2`,
      [tenantId, day, timezone, new Date(start)]));
    const b: Base = { day, total: new Map(), today: new Map(), here: new Map() };
    const add = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n);
    for (const r of rows) {
      add(b.total, r.campaign_id, r.total);
      add(b.today, r.campaign_id, r.today);
      add(b.here, `${r.campaign_id}:${r.location_id}`, r.today);
    }
    this.base.set(tenantId, b);
    // Bỏ phần đã nằm trong số vừa đọc.
    this.clicks = this.clicks.filter((c) => c.at >= start || c.tenant !== tenantId);
  }

  of(tenantId: string, id: string, location: string | null, day: string): Counts {
    const b = this.base.get(tenantId);
    const sameDay = b?.day === day;
    const out = { total: b?.total.get(id) ?? 0, day: sameDay ? b.today.get(id) ?? 0 : 0, here: sameDay ? b.here.get(`${id}:${location}`) ?? 0 : 0 };
    for (const c of this.clicks) if (c.campaign === id) {
      out.total++;
      if (c.day === day) { out.day++; if (c.location === location) out.here++; }
    }
    const now = Date.now();
    const holds = this.holds.get(id);
    if (holds) for (const [sid, h] of holds) {
      if (h.until < now) { holds.delete(sid); continue; }
      out.total++; out.day++;
      if (h.location === location) out.here++;
    }
    return out;
  }
  hold(id: string, sid: string, location: string | null) {
    let m = this.holds.get(id);
    if (!m) this.holds.set(id, (m = new Map()));
    m.set(sid, { until: Date.now() + HOLD_MS, location });
  }
  click(tenant: string, id: string, sid: string, location: string | null, day: string) {
    this.holds.get(id)?.delete(sid);
    this.clicks.push({ tenant, campaign: id, location, day, at: Date.now() });
  }
  seen(id: string, device: string, day: string, saved: number) {
    const s = this.shown.get(`${id}:${device}`);
    return Math.max(saved, s?.day === day ? s.n : 0);
  }
  show(id: string, device: string, day: string, saved: number) {
    const key = `${id}:${device}`;
    const n = this.seen(id, device, day, saved) + 1;
    this.shown.delete(key);
    this.shown.set(key, { day, n });
    if (this.shown.size > 200_000) this.shown.delete(this.shown.keys().next().value!);
  }
}
export const counters = new Counters();

/** Chiến dịch đang bật của một tenant, đọc lại mỗi 60 giây hoặc ngay khi có người sửa. */
export async function activeCampaigns(tenantId: string, timezone: string): Promise<Campaign[]> {
  const hit = await portalCache.get(`c:${tenantId}`, async () => {
    await events.flush(); // để số đã đạt của mục tiêu tính cả những khách vừa vào
    const list = await asSystem((tx) => tx.rows<any>(
      `SELECT c.id, c.starts_on, c.ends_on, c.weekdays, c.day_parts, c.priority, c.kpi_total, c.kpi_daily, c.freq_cap_daily, c.audience, c.landing_url, c.session_limits, c.split, c.pixel_partner, c.pixel_impression, c.pixel_click,
              (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'version_id', v.id, 'weight', cc.weight, 'document', v.document,
                        'starts_on', cc.starts_on, 'ends_on', cc.ends_on, 'weekdays', cc.weekdays, 'day_parts', cc.day_parts, 'targets', cc.targets)), '[]')
                 FROM campaign_creatives cc JOIN creatives r ON r.id = cc.creative_id JOIN creative_versions v ON v.id = r.approved_version_id
                WHERE cc.campaign_id = c.id) AS creatives,
              (SELECT coalesce(jsonb_agg(jsonb_build_object('type', type, 'target', target, 'kpi_daily', kpi_daily)), '[]') FROM campaign_targets g WHERE g.campaign_id = c.id) AS targets, ${PLANS} AS plans
         FROM campaigns c JOIN tenants t ON t.id = c.tenant_id WHERE c.tenant_id = $1 AND c.status = 'active' AND c.deleted_at IS NULL
          AND c.ends_on >= (now() AT TIME ZONE $2)::date`, [tenantId, timezone]));
    const segments = new Map((await asSystem((tx) => tx.rows('SELECT id, rules FROM segments WHERE tenant_id = $1', [tenantId]))).map((s) => [s.id, s.rules as Group]));
    for (const c of list) c.audience &&= withSegments(c.audience, segments);
    await counters.refresh(tenantId, clockAt(timezone).day, timezone);
    const auto = list.filter((c) => c.split === 'auto' && c.creatives.length > 1);
    if (auto.length) {
      const rows = await asSystem((tx) => tallies(tx, auto.map((c) => c.id)));
      for (const c of auto) {
        const own = c.creatives.map((x: { id: string }) => rows.find((r) => r.campaign_id === c.id && r.creative_id === x.id) ?? { devices: 0, clicked: 0 });
        const shares = autoShares(own);
        c.creatives.forEach((x: { weight: number }, i: number) => { x.weight = shares[i]!; });
      }
    }
    return { list };
  });
  return hit?.list ?? [];
}

/** Cộng ngay khách vừa kết nối vào mục tiêu của network, không đợi lần đọc lại sau 60 giây. Chỉ là số tạm: lần đọc sau lấy lại số thật. */
export async function countGoal(tenantId: string, timezone: string, campaignId: string, networkId: string, method: string) {
  const own = (await activeCampaigns(tenantId, timezone)).find((c) => c.id === campaignId)?.plans?.find((p) => p.network_id === networkId);
  if (own && (own.goal_type === 'visits' || (own.goal_type === 'phones' && method === 'otp') || (own.goal_type === 'surveys' && method === 'survey'))) own.done++;
}
