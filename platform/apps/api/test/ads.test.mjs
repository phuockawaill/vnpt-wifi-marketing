import assert from 'node:assert/strict';
import { test } from 'node:test';

// Chỉ kiểm thử phần tính toán, không nối CSDL; các biến này để nạp được module.
Object.assign(process.env, { DATABASE_URL: 'postgresql://x@127.0.0.1:1/x', MASTER_KEY: Buffer.alloc(32, 1).toString('base64'), PUBLIC_URL: 'http://localhost' });
const { appliesTo, choose, clockAt, isOnAir, pacing, weighted } = await import('../dist/ads.js');
const { audienceRules, matches } = await import('../dist/audience.js');

const now = { day: '2026-12-22', weekday: 2, minute: 19 * 60 };
const place = { network_id: 'n1', location_id: 'l1', category: 'market', ward: 'Tân An' };
const guest = { os: 'iOS', device_type: 'phone', browser: 'Safari', visits_total: 3, visits_30d: 2, seen: ['a'], clicked: [], locations: ['l9'], gender: '', age: null, has_phone: true, used_voucher: false, hour: 19, weekday: 2 };
const content = (o = {}) => ({ id: 'r', weight: 1, starts_on: null, ends_on: null, weekdays: [1, 2, 3, 4, 5, 6, 7], day_parts: [], targets: [], ...o });
const make = (o = {}) => ({ id: 'c', starts_on: '2026-12-01', ends_on: '2026-12-31', weekdays: [1, 2, 3, 4, 5, 6, 7], day_parts: [], priority: 5, kpi_total: 0, kpi_daily: 0, freq_cap_daily: 0, audience: null, landing_url: '', split: 'rotate', pixel_partner: '', pixel_impression: '', pixel_click: '', targets: [], creatives: [content()], ...o });
const zero = () => ({ total: 0, day: 0, here: 0 });
const pick = (list, o = {}) => choose(list, o.place ?? place, o.guest ?? guest, o.now ?? now, o.counts ?? zero, o.seen ?? (() => 0), 'd', o.random ?? (() => 0))?.campaign.id ?? null;

test('khung giờ, ngày trong tuần và ngày bắt đầu, kết thúc', () => {
  const evening = make({ day_parts: [{ from: '18:00', to: '21:00' }] });
  const at = (h, m) => isOnAir(evening, { ...now, minute: h * 60 + m });
  assert.deepEqual([at(17, 59), at(18, 0), at(20, 59), at(21, 0), at(21, 1)], [false, true, true, false, false]);
  assert.equal(pick([make({ weekdays: [1, 3] })]), null);
  assert.equal(pick([make({ ends_on: '2026-12-22' })]), 'c', 'ngày kết thúc vẫn chạy');
  assert.equal(pick([make({ starts_on: '2026-12-23' })]), null);
  assert.equal(pick([make({ ends_on: '2026-12-21' })]), null);
  assert.equal(isOnAir(make({ day_parts: [{ from: '00:00', to: '24:00' }] }), { ...now, minute: 1439 }), true);
});
test('đồng hồ theo múi giờ của tenant', () => {
  assert.deepEqual(clockAt('Asia/Ho_Chi_Minh', new Date('2026-12-21T17:05:00Z')), { day: '2026-12-22', weekday: 2, minute: 5 });
  assert.equal(clockAt('Asia/Ho_Chi_Minh', new Date('2026-12-20T16:59:00Z')).weekday, 7);
});
test('nơi áp dụng: địa điểm, network, loại, xã phường, hoặc mọi nơi', () => {
  for (const [type, target] of [['location', 'l1'], ['network', 'n1'], ['category', 'market'], ['ward', 'Tân An']]) {
    assert.equal(appliesTo(make({ targets: [{ type, target }] }), place), true);
    assert.equal(appliesTo(make({ targets: [{ type, target: 'khác' }] }), place), false);
  }
  assert.equal(appliesTo(make(), place), true);
  assert.equal(appliesTo(make({ targets: [{ type: 'location', target: 'l1' }] }), { ...place, location_id: null }), false);
});
test('dừng khi đạt KPI tổng, ngày, địa điểm hoặc giới hạn tần suất', () => {
  const at = (o, counts) => pick([make(o)], { counts: () => ({ ...zero(), ...counts }) });
  assert.deepEqual([at({ kpi_total: 5 }, { total: 4 }), at({ kpi_total: 5 }, { total: 5 })], ['c', null]);
  assert.deepEqual([at({ kpi_daily: 5 }, { day: 4 }), at({ kpi_daily: 5 }, { day: 5 })], ['c', null]);
  const here = { targets: [{ type: 'location', target: 'l1', kpi_daily: 3 }] };
  assert.deepEqual([at(here, { here: 2 }), at(here, { here: 3 })], ['c', null]);
  assert.equal(pick([make({ freq_cap_daily: 2 })], { seen: () => 1 }), 'c');
  assert.equal(pick([make({ freq_cap_daily: 2 })], { seen: () => 2 }), null);
});
test('ưu tiên cao thắng; cùng ưu tiên thì chia theo tiến độ và trọng số', () => {
  assert.equal(pick([make({ id: 'thấp', priority: 3 }), make({ id: 'cao', priority: 8 })]), 'cao');
  assert.equal(pick([make({ id: 'cao', priority: 8, kpi_total: 1 }), make({ id: 'thấp', priority: 3 })], { counts: () => ({ total: 1, day: 0, here: 0 }) }), 'thấp');
  assert.equal(pick([make({ creatives: [] })]), null, 'chưa có trang được duyệt');
  const slow = make({ kpi_daily: 100 });
  assert.ok(pacing(slow, 10, now) > pacing(slow, 90, now), 'chạy chậm được ưu tiên hơn');
  assert.equal(pacing(make(), 50, now), 1);
  assert.ok(pacing(make({ kpi_daily: 100, day_parts: [{ from: '18:00', to: '19:00' }] }), 0, { ...now, minute: 1140 }) <= 3);
  const items = [{ n: 'a', w: 3 }, { n: 'b', w: 1 }];
  let a = 0;
  for (let i = 0; i < 100; i++) if (weighted(items, (x) => x.w, () => i / 100).n === 'a') a++;
  assert.equal(a, 75);
  assert.equal(weighted(items, (x) => x.w, () => 1).n, 'b');
});
test('nhắm đối tượng: AND, OR lồng nhau và từng phép so sánh', () => {
  const ok = (r, g = guest) => matches(audienceRules.parse(r), g);
  const one = (field, value, cmp = '=', to) => ok({ op: 'and', rules: [{ field, cmp, value, to }] });
  assert.deepEqual([one('os', 'iOS'), one('os', 'iOS', '!='), one('visits_total', 2, '>'), one('visits_total', 2, '<'), one('hour', 18, 'between', 20), one('visits_30d', 3, '!=')], [true, false, true, false, true, true]);
  assert.deepEqual([one('returning', true), one('returning', false), one('seen', 'a'), one('clicked', 'a'), one('clicked', 'a', '!='), one('locations', 'l9'), one('has_phone', true)], [true, false, true, false, true, true, true]);
  assert.deepEqual([one('age', 18, '>'), one('gender', 'male', '!=')], [false, false], 'chưa biết thì không khớp');
  assert.equal(ok({ op: 'and', rules: [{ field: 'os', value: 'iOS' }, { op: 'or', rules: [{ field: 'visits_total', cmp: '>', value: 9 }, { field: 'has_phone', value: true }] }] }), true);
  assert.equal(matches(null, guest), true);
  const bad = (r) => audienceRules.safeParse(r).success;
  assert.deepEqual([bad({ op: 'and', rules: [] }), bad({ op: 'and', rules: [{ field: 'os', cmp: '>', value: 'iOS' }] }), bad({ op: 'and', rules: [{ field: 'age', value: 'x' }] }), bad({ op: 'and', rules: [{ field: 'age', cmp: 'between', value: 1 }] }), bad({ op: 'and', rules: [{ field: 'password_hash', value: 'x' }] })], [false, false, false, false, false]);
});
test('A/B: xác suất tốt nhất, tỉ lệ tự dồn và cách giữ khách', async () => {
  const { assign, autoShares, chances } = await import('../dist/experiment.js');
  const near = (x, y, e = 0.01) => assert.ok(Math.abs(x - y) < e, `${x} khác ${y}`);
  near(chances([{ devices: 0, clicked: 0 }, { devices: 0, clicked: 0 }])[0], 0.5);
  // Beta(2,1) so với Beta(1,2): đáp số đúng là 5/6.
  near(chances([{ devices: 1, clicked: 1 }, { devices: 1, clicked: 0 }])[0], 5 / 6);
  near(chances([{ devices: 1_000_000, clicked: 500_000 }, { devices: 1_000_000, clicked: 503_000 }])[1], 1);
  near(chances([{ devices: 200, clicked: 200 }, { devices: 200, clicked: 0 }])[0], 1);
  assert.deepEqual(autoShares([{ devices: 99, clicked: 90 }, { devices: 5000, clicked: 1 }]), [0.5, 0.5]);
  near(autoShares([{ devices: 500, clicked: 400 }, { devices: 500, clicked: 100 }])[1], 0.05);
  const items = [{ id: 'a', w: 1 }, { id: 'b', w: 1 }], later = [{ id: 'a', w: 1 }, { id: 'b', w: 3 }];
  let b = 0, back = 0;
  for (let i = 0; i < 4000; i++) {
    const x = assign('c', `d${i}`, items, (v) => v.w).id, y = assign('c', `d${i}`, later, (v) => v.w).id;
    if (y === 'b') b++;
    if (x === 'b' && y === 'a') back++;
  }
  near(b / 4000, 0.75, 0.03);
  assert.equal(back, 0, 'tăng tỉ lệ cho b thì không khách nào của b bị chuyển sang a');
});
test('vì sao chưa hiện: cùng kết luận với cổng khách, nêu đúng lý do', async () => {
  const { explain, nextOnAir } = await import('../dist/why.js');
  const spot = { ...place, name: 'Chợ' }, far = { ...place, location_id: 'l2', category: 'cafe', name: 'Quán' };
  const why = (c, o = {}) => explain({ campaign: c, status: 'active', licensed: true, pendingCreatives: [], now, spots: [spot, far], withoutAp: [], rivals: [], counts: zero, showRivals: true, canEdit: true, ...o });
  const texts = (r) => r.reasons.map((x) => x.text).join(' | ');
  assert.deepEqual(why(make()), { state: 'on', reasons: [] });
  const cases = [
    [make({ creatives: [] }), /Chưa có trang/], [make({ starts_on: '2026-12-23' }), /Chưa tới ngày bắt đầu 23\/12\/2026/], [make({ ends_on: '2026-12-21' }), /Đã qua ngày/],
    [make({ weekdays: [1] }), /Thứ Ba không nằm/], [make({ day_parts: [{ from: '06:00', to: '09:00' }] }), /ngoài khung giờ/], [make({ targets: [{ type: 'ward', target: 'Khác' }] }), /Không có nơi nào/],
    [make({ kpi_total: 5 }), /KPI tổng 5/, { total: 5, day: 0, here: 0 }], [make({ kpi_daily: 5 }), /KPI hôm nay 5/, { total: 5, day: 5, here: 0 }],
    [make({ targets: [{ type: 'location', target: 'l1', kpi_daily: 2 }] }), /KPI hôm nay của địa điểm: Chợ/, { total: 2, day: 2, here: 2 }],
  ];
  for (const [c, text, n] of cases) {
    const counts = () => n ?? zero();
    const r = why(c, { counts });
    assert.equal(r.state, 'off'); assert.match(texts(r), text); assert.equal(r.reasons.length, 1, texts(r));
    for (const p of [spot, far]) assert.equal(pick([c], { place: p, counts }), null, 'cổng khách cũng không chọn');
  }
  for (const [o, text] of [[{ status: 'draft' }, /bản nháp/], [{ status: 'paused' }, /tạm dừng/], [{ licensed: false }, /License/]]) { const r = why(make(), o); assert.equal(r.state, 'off'); assert.match(texts(r), text); }
  assert.match(why(make(), { status: 'paused', canEdit: false }).reasons[0].help, /người quản trị đơn vị/);
  const big = make({ id: 'to', priority: 9 }), rivals = [{ campaign: big, name: 'Tết' }];
  assert.match(texts(why(make(), { rivals })), /"Tết" \(ưu tiên 9\) được ưu tiên hơn/);
  assert.equal(why(make(), { rivals }).state, 'off');
  assert.ok(!texts(why(make(), { rivals, showRivals: false })).includes('Tết'), 'nhà quảng cáo không thấy tên chiến dịch của người khác');
  const some = why(make(), { rivals: [{ campaign: { ...big, targets: [{ type: 'category', target: 'market' }] }, name: 'Tết' }] });
  assert.equal(some.state, 'partly'); assert.match(texts(some), /tại Chợ$/);
  assert.equal(why(make(), { rivals: [{ campaign: { ...big, freq_cap_daily: 1 }, name: 'Tết' }] }).state, 'partly', 'chiến dịch thắng có giới hạn lượt thì vẫn còn khách');
  assert.equal(why(make(), { rivals: [{ campaign: { ...big, weekdays: [1] }, name: 'Tết' }] }).state, 'on', 'chiến dịch ưu tiên cao nhưng hôm nay không chạy');
  assert.equal(why(make(), { rivals: [{ campaign: make({ id: 'khác' }), name: 'B' }] }).reasons[0].level, 'note');
  assert.deepEqual([nextOnAir(make({ day_parts: [{ from: '20:00', to: '21:00' }, { from: '06:00', to: '07:00' }] }), now), nextOnAir(make({ weekdays: [1] }), now), nextOnAir(make({ weekdays: [1], ends_on: '2026-12-25' }), now)],
    ['20:00 hôm nay', '00:00 Thứ Hai, 28/12/2026', null]);
});
test('nhiều nội dung trong một chiến dịch: mỗi nội dung có giờ, ngày và nơi riêng', async () => {
  const { explain, nextOnAir } = await import('../dist/why.js');
  const slot = (from, to) => [{ from, to }];
  const c = make({ creatives: [
    content({ id: 'sáng', day_parts: slot('06:00', '12:00') }), content({ id: 'tối ở chợ', day_parts: slot('18:00', '22:00'), targets: [{ type: 'location', target: 'l1' }] }),
    content({ id: 'cuối tuần', weekdays: [6, 7] }), content({ id: 'tuần sau', starts_on: '2026-12-28', ends_on: '2026-12-29' })] });
  const at = (o = {}, random = () => 0) => choose([c], o.place ?? place, guest, { ...now, ...o.now }, zero, () => 0, 'd', random)?.creative.id ?? null;
  const cafe = { ...place, location_id: 'l2', category: 'cafe' };
  assert.deepEqual([at(), at({ place: cafe }), at({ now: { minute: 7 * 60 } }), at({ place: cafe, now: { minute: 7 * 60 } }), at({ now: { minute: 13 * 60 } })], ['tối ở chợ', null, 'sáng', 'sáng', null]);
  assert.equal(at({ now: { day: '2026-12-26', weekday: 6, minute: 13 * 60 } }), 'cuối tuần');
  assert.deepEqual([at({ now: { day: '2026-12-28', weekday: 1, minute: 13 * 60 } }), at({ now: { day: '2026-12-30', weekday: 3, minute: 13 * 60 } })], ['tuần sau', null], 'ngày kết thúc riêng');
  assert.deepEqual([() => 0, () => 0.99].map((r) => at({ now: { day: '2026-12-26', weekday: 6 } }, r)), ['tối ở chợ', 'cuối tuần'], 'trùng giờ và nơi thì luân phiên');
  const low = make({ id: 'thấp', priority: 1 });
  assert.equal(pick([c, low], { place: cafe }), 'thấp', 'không có nội dung cho nơi này thì nhường chiến dịch khác');
  const spots = [{ ...place, name: 'Chợ' }, { ...cafe, name: 'Quán' }];
  const why = (when, list = spots) => explain({ campaign: c, status: 'active', licensed: true, pendingCreatives: [], now: { ...now, ...when }, spots: list, withoutAp: [], rivals: [], counts: zero, showRivals: true, canEdit: true });
  const some = why({});
  assert.equal(some.state, 'partly'); assert.match(some.reasons[0].text, /cho Quán$/); assert.match(some.reasons[0].help, /06:00 Thứ Tư, 23\/12\/2026/);
  assert.equal(why({ minute: 13 * 60 }).state, 'off');
  assert.equal(nextOnAir(c, { ...now, minute: 13 * 60 }, spots), '18:00 hôm nay');
});
test('nhận ra đầu số Vinaphone', async () => {
  const { isCarrier } = await import('../dist/carriers.js');
  assert.deepEqual(['0912345678', '+84888123456', '0852000000', '0981234567', '0901234567', '091', ''].map((p) => isCarrier('vinaphone', p)), [true, true, true, false, false, true, false]);
});

test('Wifi Network có giờ hẹn, mục tiêu và nơi chạy riêng', async () => {
  const { explain } = await import('../dist/why.js');
  const plan = (o = {}) => ({ network_id: 'n1', starts_at: null, ends_at: null, weekdays: [1, 2, 3, 4, 5, 6, 7], day_parts: [], goal_type: 'time', goal_value: 0, on_goal: 'stop', done: 0, ...o });
  const elsewhere = [{ type: 'ward', target: 'Khác' }], morning = [{ from: '06:00', to: '09:00' }], evening = [{ from: '18:00', to: '21:00' }];
  const at = (p, c = {}, o = {}) => pick([make({ ...c, plans: [plan(p)] })], o);
  const far = { place: { ...place, network_id: 'n2' } };
  assert.equal(at({}, { targets: elsewhere }), null, 'đặt giờ không mở rộng nơi áp dụng');
  // 19:00 ngày 22/12, thứ Ba.
  assert.deepEqual([at({ starts_at: '2026-12-22T19:01' }), at({ starts_at: '2026-12-22T19:00' }), at({ ends_at: '2026-12-22T19:00' }), at({ ends_at: '2026-12-22T19:01' })], [null, 'c', null, 'c']);
  assert.deepEqual([at({ day_parts: evening }, { day_parts: morning }), at({ day_parts: morning }, { day_parts: evening }), at({ day_parts: evening }, { day_parts: morning }, far)], ['c', null, null], 'giờ riêng thay cho giờ của chiến dịch');
  assert.deepEqual([at({ weekdays: [2] }, { weekdays: [1] }), at({ weekdays: [1] })], ['c', null]);
  assert.equal(at({ day_parts: evening }, { ends_on: '2026-12-21' }), null, 'vẫn theo ngày của chiến dịch');
  const goal = { goal_type: 'visits', goal_value: 5 };
  assert.deepEqual([at({ ...goal, done: 4 }), at({ ...goal, done: 5 }), at({ ...goal, done: 9, on_goal: 'report' })], ['c', null, 'c']);
  const spots = [{ ...place, name: 'Chợ' }, { ...place, network_id: 'n2', location_id: 'l2', name: 'Quán' }];
  const why = (p, c = {}) => explain({ campaign: make({ ...c, plans: [plan(p)] }), status: 'active', licensed: true, pendingCreatives: [], now, spots, withoutAp: [], rivals: [], counts: zero, showRivals: true, canEdit: true });
  const one = (r) => [r.state, ...r.reasons.map((x) => x.text)];
  assert.deepEqual(one(why({ ...goal, done: 5 })), ['partly', 'Đã đạt mục tiêu đặt ở Wifi Network của Chợ']);
  assert.deepEqual(one(why({ starts_at: '2026-12-23T08:00' })), ['partly', 'Ngoài giờ hẹn đặt ở Wifi Network của Chợ']);
  assert.match(why({ starts_at: '2026-12-23T08:00' }).reasons[0].help, /08:00 Thứ Tư, 23\/12\/2026/);
  assert.deepEqual(one(why({ day_parts: evening }, { day_parts: morning })), ['partly', 'Đang ngoài khung giờ 06:00 đến 09:00']);
});

test('chọn sóng (SSID) và chọn thẳng AP', async () => {
  const { explain } = await import('../dist/why.js');
  const plan = { network_id: 'n1', ssids: ['s1'], ssid_names: ['Sóng Khách'], starts_at: null, ends_at: null, weekdays: [1, 2, 3, 4, 5, 6, 7], day_parts: [], goal_type: 'time', goal_value: 0, on_goal: 'stop', done: 0 };
  const at = (list, o) => pick(list, { place: { ...place, ...o } });
  const guest = make({ plans: [plan] });
  assert.deepEqual([at([guest], { ssid: 's1' }), at([guest], { ssid: 's2' }), at([guest], { ssid: null }), at([guest], { ssid: 's2', network_id: 'n2' })], ['c', null, null, 'c'], 'chỉ xét sóng ở đúng mạng đã đặt');
  const all = make({ id: 'all', priority: 10 }), vip = make({ id: 'vip', priority: 1, targets: [{ type: 'ap', target: 'a1' }] });
  assert.deepEqual([at([all, vip], { ap_id: 'a1' }), at([all, vip], { ap_id: 'a2' }), at([vip], { ap_id: null })], ['vip', 'all', null], 'AP chọn thẳng đứng trên số ưu tiên, và không lan sang AP khác');
  const spots = [{ ...place, name: 'Chợ' }, { ...place, ap_id: 'a1', name: 'AP Khu VIP' }];
  const r = explain({ campaign: all, status: 'active', licensed: true, pendingCreatives: [], now, spots, withoutAp: [], rivals: [{ campaign: vip, name: 'Ưu đãi' }], counts: zero, showRivals: true, canEdit: true });
  assert.equal(r.state, 'partly'); assert.match(r.reasons[0].text, /"Ưu đãi".*tại AP Khu VIP/); assert.match(r.reasons[0].help, /chọn thẳng AP này/);
});
