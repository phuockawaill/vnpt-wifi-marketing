// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { activeCampaigns, Blocker, blockers, Campaign, Clock, clockAt, contentsFor, counters, Counts, isOnAir, isOnAirAt, Place, rankAt } from './ads.js';
import { asSystem, Row, Tx } from './db.js';
import { Actor } from './http.js';
import { ownerOf } from './locations.js';
import { GRACE_DAYS } from './tenants.js';

/** stop: không khách nào thấy. part: một số nơi hoặc một số khách không thấy. note: đang chạy đúng, nhưng dễ tưởng là lỗi khi tự thử. */
export interface Reason { level: 'stop' | 'part' | 'note'; text: string; help: string; fix?: 'start' | 'edit' | 'creatives' | 'locations' | 'priority' }
export interface Spot extends Place { name: string }
export interface Rival { campaign: Campaign; name: string }

const DAYS = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ nhật'];
const vnDay = (d: string) => d.split('-').reverse().join('/');
const names = (list: string[]) => `${list.slice(0, 5).join(', ')}${list.length > 5 ? ` và ${list.length - 5} nơi khác` : ''}`;
const count = (n: number) => n.toLocaleString('vi-VN');

/** Lúc gần nhất sắp tới mà lịch cho phép hiện (ở một trong các nơi cho trước), hoặc null nếu không còn lúc nào trước ngày kết thúc. */
export function nextOnAir(c: Campaign, now: Clock, spots: Place[] = []): string | null {
  const start = now.day < c.starts_on ? c.starts_on : now.day;
  for (let i = 0; i < 8; i++) {
    const date = new Date(Date.parse(`${start}T00:00:00Z`) + i * 86_400_000);
    const day = date.toISOString().slice(0, 10);
    const weekday = date.getUTCDay() || 7;
    const slots = [...new Set(['00:00', ...[c, ...c.creatives, ...(c.plans ?? [])].flatMap((x) => x.day_parts.map((p) => p.from)), ...(c.plans ?? []).flatMap((p) => (p.starts_at ? [p.starts_at.slice(11)] : []))])].sort();
    for (const from of slots) {
      const minute = Number(from.slice(0, 2)) * 60 + Number(from.slice(3));
      if (day === now.day && minute <= now.minute) continue;
      const at = { day, weekday, minute };
      if (spots.length ? spots.some((s) => isOnAirAt(c, s, at) && contentsFor(c, s, at).length) : isOnAir(c, at)) return day === now.day ? `${from} hôm nay` : `${from} ${DAYS[weekday - 1]}, ${vnDay(day)}`;
    }
  }
  return null;
}

/**
 * Giải thích vì sao khách chưa thấy một chiến dịch. Dùng lại blockers() của cổng khách, nên câu trả lời không lệch với những gì khách gặp.
 * `spots` là các nơi khách có thể đi vào; `withoutAp` là địa điểm thuộc phạm vi chiến dịch mà chưa khai báo AP.
 */
export function explain(o: {
  campaign: Campaign; status: string; licensed: boolean; pendingCreatives: string[]; now: Clock; spots: Spot[]; withoutAp: string[];
  rivals: Rival[]; counts: (c: Campaign, place: Place) => Counts; showRivals: boolean; canEdit: boolean;
}): { state: 'off' | 'partly' | 'on'; reasons: Reason[] } {
  const { campaign: c, now } = o;
  const reasons: Reason[] = [];
  const add = (level: Reason['level'], text: string, help: string, fix?: Reason['fix']) => reasons.push({ level, text, help, fix });

  /** Người chỉ được xem thì không có nút để làm theo hướng dẫn. */
  const todo = (text: string) => (o.canEdit ? text : 'Hãy liên hệ người quản trị đơn vị nếu muốn thay đổi.');

  if (!o.licensed) add('stop', 'License của đơn vị đã hết hạn hoặc chưa có', 'Cổng khách chỉ còn trang kết nối mặc định. Hãy liên hệ người quản trị hệ thống để gia hạn.');
  if (o.status === 'draft') add('stop', 'Chiến dịch còn là bản nháp', todo('Bấm Chạy để bắt đầu.'), 'start');
  if (o.status === 'paused') add('stop', 'Chiến dịch đang tạm dừng', todo('Bấm Chạy để tiếp tục.'), 'start');

  const all = o.spots.map((spot) => ({ spot, blocked: blockers(c, spot, now, o.counts(c, spot)) }));
  // Các lý do không phụ thuộc nơi đều giống nhau ở mọi nơi, nên lấy từ một nơi bất kỳ.
  const anywhere: Place = { network_id: '', location_id: null, category: '', ward: '' };
  const common = new Set<Blocker>(blockers(c, anywhere, now, o.counts(c, anywhere)).filter((b) => b !== 'place' && b !== 'content'));
  const inScope = all.filter((x) => !x.blocked.includes('place'));
  const next = nextOnAir(c, now, inScope.map((x) => x.spot));
  const nextText = next ? `Lần hiện tới: ${next}.` : 'Lịch này không còn lúc nào hiện được trước ngày kết thúc.';
  if (common.has('creative')) add('stop', 'Chưa có trang quảng cáo nào được duyệt', o.pendingCreatives.length ? `Đang chờ: ${names(o.pendingCreatives)}.` : todo('Hãy chọn một trang quảng cáo đã duyệt.'), 'creatives');
  else if (o.pendingCreatives.length) add('part', `Trang chưa duyệt nên không được hiện: ${names(o.pendingCreatives)}`, 'Khách chỉ thấy các trang đã duyệt.', 'creatives');
  if (common.has('not_started')) add('stop', `Chưa tới ngày bắt đầu ${vnDay(c.starts_on)}`, nextText, 'edit');
  if (common.has('ended')) add('stop', `Đã qua ngày kết thúc ${vnDay(c.ends_on)}`, todo('Sửa ngày kết thúc nếu muốn chạy tiếp.'), 'edit');
  // Wifi Network có giờ riêng thì không theo giờ của chiến dịch, nên giờ của chiến dịch chỉ chặn các nơi còn lại.
  const offHours = (b: Blocker) => (inScope.some((x) => !x.blocked.includes(b)) ? 'part' : 'stop');
  if (common.has('weekday')) add(offHours('weekday'), `${DAYS[now.weekday - 1]} không nằm trong các ngày chạy`, nextText, 'edit');
  if (common.has('hour')) add(offHours('hour'), `Đang ngoài khung giờ ${c.day_parts.map((p) => `${p.from} đến ${p.to}`).join(', ')}`, nextText, 'edit');
  if (common.has('kpi_total')) add('stop', `Đã đủ KPI tổng ${count(c.kpi_total)} lượt bấm`, todo('Tăng KPI tổng nếu muốn chạy tiếp.'), 'edit');
  else if (o.status === 'completed') add('stop', 'Chiến dịch đã hoàn thành', todo('Bấm Chạy để chạy tiếp.'), 'start');
  if (common.has('kpi_daily')) add('stop', `Đã đủ KPI hôm nay ${count(c.kpi_daily)} lượt bấm`, 'Chiến dịch tự chạy lại vào ngày mai.', 'edit');

  if (!inScope.length) add('stop', o.withoutAp.length ? `Nơi áp dụng chưa có AP: ${names(o.withoutAp)}` : 'Không có nơi nào khớp với phần "Hiện ở đâu"',
    o.withoutAp.length ? 'Chưa khai báo AP thì hệ thống không biết khách đang ở địa điểm đó.' : todo('Kiểm tra lại các địa điểm, loại địa điểm và xã phường đã chọn.'), o.withoutAp.length ? 'locations' : 'edit');
  else if (o.withoutAp.length) add('part', `Địa điểm chưa có AP nên không nhận ra khách ở đó: ${names(o.withoutAp)}`, todo('Khai báo MAC của AP trong mục Địa điểm.'), 'locations');

  // Lịch của cả chiến dịch đang chặn thì đã nói ở trên, không nhắc lại từng nội dung.
  const offAir = (['not_started', 'ended', 'weekday', 'hour', 'net_time'] as const);
  const empty = inScope.filter((x) => x.blocked.includes('content') && !offAir.some((b) => x.blocked.includes(b)));
  for (const [b, text] of [['net_time', 'Ngoài giờ hẹn đặt ở Wifi Network của'], ['net_goal', 'Đã đạt mục tiêu đặt ở Wifi Network của']] as const) {
    const list = inScope.filter((x) => x.blocked.includes(b));
    if (!list.length) continue;
    const soon = b === 'net_time' && nextOnAir(c, now, list.map((x) => x.spot));
    add(list.length === inScope.length ? 'stop' : 'part', `${text} ${names(list.map((x) => x.spot.name))}`,
      soon ? `Lần hiện tới: ${soon}.` : todo(b === 'net_goal' ? 'Sửa chiến dịch để tăng mục tiêu hoặc cho chạy tiếp ở mạng đó.' : 'Sửa chiến dịch nếu muốn đổi giờ hẹn ở mạng đó.'), 'edit');
  }
  if (empty.length) {
    const soon = nextOnAir(c, now, empty.map((x) => x.spot));
    add(empty.length === inScope.length ? 'stop' : 'part', `Lúc này không có nội dung nào được đặt${empty.length === inScope.length ? '' : ` cho ${names(empty.map((x) => x.spot.name))}`}`,
      soon ? `Lần hiện tới: ${soon}. Muốn hiện cả lúc này thì thêm một nội dung không đặt giờ và nơi riêng.` : 'Giờ và nơi riêng của các nội dung không khớp với những nơi này.', 'edit');
  }

  const full = inScope.filter((x) => x.blocked.includes('kpi_here'));
  if (full.length) add(full.length === inScope.length ? 'stop' : 'part', `Đã đủ KPI hôm nay của địa điểm: ${names(full.map((x) => x.spot.name))}`, 'Các nơi này tự chạy lại vào ngày mai.', 'edit');

  // Chỉ mức ưu tiên cao nhất được hiện. Chiến dịch thắng có giới hạn đối tượng hay tần suất thì vẫn còn khách cho chiến dịch này.
  const open = inScope.filter((x) => !['kpi_here', 'net_time', 'net_goal'].some((b) => x.blocked.includes(b as Blocker)) && !empty.includes(x));
  const beaten = open.map((x) => ({ spot: x.spot, by: o.rivals.filter((r) => r.campaign.id !== c.id && rankAt(r.campaign, x.spot) > rankAt(c, x.spot) && !blockers(r.campaign, x.spot, now, o.counts(r.campaign, x.spot)).length) }));
  const takesAll = (r: Rival) => !r.campaign.audience && !r.campaign.freq_cap_daily;
  const lost = beaten.filter((x) => x.by.some(takesAll));
  const shared = beaten.filter((x) => x.by.length && !x.by.some(takesAll));
  const who = (list: typeof beaten) => {
    if (!o.showRivals) return 'Chiến dịch khác';
    const seen = new Map(list.flatMap((x) => x.by).map((r) => [r.campaign.id, `"${r.name}" (ưu tiên ${r.campaign.priority})`]));
    return names([...seen.values()]).replace('nơi khác', 'chiến dịch khác');
  };
  // Chiến dịch chọn thẳng AP thì đứng trên bất kể số ưu tiên, nên tăng ưu tiên không giải quyết được.
  const raise = (list: typeof beaten) => (list.every((x) => x.by.every((r) => r.campaign.priority <= c.priority))
    ? todo('Chiến dịch đó chọn thẳng AP này nên luôn hiện trước ở đây. Muốn hiện thì cho chiến dịch này chọn thẳng AP này.')
    : todo(`Chiến dịch này có ưu tiên ${c.priority}. Tăng lên bằng hoặc cao hơn nếu muốn hiện.`));
  const at = (list: typeof beaten) => (list.length === inScope.length ? '' : ` tại ${names(list.map((x) => x.spot.name))}`);
  if (lost.length) add(lost.length === open.length ? 'stop' : 'part', `${who(lost)} được ưu tiên hơn${at(lost)}`, raise(lost), 'priority');
  if (shared.length) add('part', `${who(shared)} được ưu tiên hơn với một phần khách${at(shared)}`, raise(shared), 'priority');

  for (const p of c.plans ?? []) if (p.ssid_names?.length) add('part', `Chỉ hiện khi khách vào sóng ${p.ssid_names.join(', ')}`, 'Vào mạng đó bằng sóng khác thì không thấy chiến dịch này.', 'edit');
  if (c.audience) add('part', 'Chỉ hiện với khách khớp phần "Đối tượng"', 'Điện thoại bạn dùng để thử có thể không khớp. Tuổi, giới tính, số điện thoại chỉ biết được sau khi khách đã khai.', 'edit');
  if (c.freq_cap_daily) add('note', `Mỗi thiết bị thấy tối đa ${c.freq_cap_daily} lần mỗi ngày`, 'Điện thoại bạn dùng để thử có thể đã đủ lượt hôm nay. Hãy thử bằng máy khác.', 'edit');
  const mine = beaten.filter((x) => !x.by.some(takesAll));
  if (!reasons.some((r) => r.level === 'stop') && mine.some((x) => o.rivals.some((r) => r.campaign.id !== c.id && rankAt(r.campaign, x.spot) === rankAt(c, x.spot) && !blockers(r.campaign, x.spot, now, o.counts(r.campaign, x.spot)).length)))
    add('note', 'Đang chia lượt với chiến dịch cùng mức ưu tiên', 'Mỗi lần mở cổng khách chỉ hiện một chiến dịch, nên có lúc bạn thấy chiến dịch khác.', 'priority');

  const state = reasons.some((r) => r.level === 'stop') ? 'off' : reasons.some((r) => r.level === 'part') ? 'partly' : 'on';
  const order = { stop: 0, part: 1, note: 2 };
  return { state, reasons: reasons.sort((a, b) => order[a.level] - order[b.level]) };
}

/** `c` là dòng chiến dịch đã qua kiểm tra quyền xem. */
export async function whyNotShown(tx: Tx, me: Actor, tenantId: string, c: Row) {
  const t = (await asSystem((s) => s.one(
    `SELECT t.timezone, coalesce((SELECT l.expires_on + ${GRACE_DAYS} >= (now() AT TIME ZONE t.timezone)::date FROM licenses l WHERE l.tenant_id = t.id), false) AS licensed FROM tenants t WHERE t.id = $1`, [tenantId])))!;
  const now = clockAt(t.timezone);
  const list = await activeCampaigns(tenantId, t.timezone);
  const titles = new Map((await tx.rows('SELECT id, name FROM campaigns WHERE id = ANY($1)', [list.map((x) => x.id)])).map((r) => [r.id, r.name as string]));
  const places = await tx.rows<any>(
    `SELECT l.id AS location_id, l.network_id, l.category, l.ward, l.name,
            EXISTS (SELECT 1 FROM access_points a JOIN ap_macs m ON m.ap_id = a.id WHERE a.location_id = l.id AND a.deleted_at IS NULL) AS has_ap
       FROM locations l WHERE l.deleted_at IS NULL AND ($1::uuid IS NULL OR l.owner_user_id = $1) ORDER BY l.name`, [ownerOf(me)]);
  // AP được chiến dịch nào đó chọn thẳng thì xét riêng, vì chiến dịch đó đứng trên các chiến dịch khác ở AP ấy.
  const picked = [...new Set([...list, c as unknown as Campaign].flatMap((x) => x.targets.filter((g) => g.type === 'ap').map((g) => g.target)))];
  const aps = picked.length ? await tx.rows<any>(
    `SELECT a.id AS ap_id, l.id AS location_id, l.network_id, l.category, l.ward, 'AP ' || a.name AS name FROM access_points a JOIN locations l ON l.id = a.location_id
      WHERE a.id = ANY($2::uuid[]) AND a.deleted_at IS NULL AND l.deleted_at IS NULL AND ($1::uuid IS NULL OR l.owner_user_id = $1) ORDER BY a.name`, [ownerOf(me), picked]) : [];
  const networks = ownerOf(me) ? [] : await tx.rows<any>('SELECT id, name FROM networks WHERE deleted_at IS NULL ORDER BY name');
  const running = list.find((x) => x.id === c.id);
  const usable = c.creatives.filter((x: Row) => x.approved);
  const campaign = running ?? { ...c, creatives: usable.map((x: Row) => ({ ...x, id: x.creative_id })) } as unknown as Campaign;
  const known: Spot[] = places.filter((p) => p.has_ap);
  // Khách vào qua AP chưa khai báo thì chỉ biết Wifi Network. Chỉ xét nơi này khi network chưa có địa điểm nào nhận ra được khách.
  const blind: Spot[] = networks.filter((n) => !known.some((p) => p.network_id === n.id)).map((n) => ({ network_id: n.id, location_id: null, category: '', ward: '', name: n.name }));
  const zero = { total: 0, day: 0, here: 0 };
  const result = explain({
    campaign, status: c.status, licensed: t.licensed, now, showRivals: me.role !== 'brand', canEdit: me.permissions.includes('campaign:write'),
    pendingCreatives: c.creatives.filter((x: Row) => !x.approved).map((x: Row) => x.name),
    spots: [...known, ...aps, ...blind],
    withoutAp: places.filter((p) => !p.has_ap && c.targets.length && !blockers(campaign, p, now, zero).includes('place')).map((p) => p.name),
    rivals: list.map((x) => ({ campaign: x, name: titles.get(x.id) ?? '' })),
    counts: (x, p) => (x.id === c.id && !running ? { total: c.clicks, day: c.clicks_today, here: 0 } : counters.of(tenantId, x.id, p.location_id, now.day)),
  });
  const last = await tx.one(`SELECT max(ts) AS at FROM events WHERE campaign_id = $1 AND type = 'impression'`, [c.id]);
  return { ...result, impressions: c.impressions, last_shown_at: last?.at ?? null, checked_at: new Date() };
}
