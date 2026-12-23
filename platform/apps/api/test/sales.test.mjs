import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { moneyOf, split } from '../dist/money.js';
import { start } from './helpers.mjs';

let s, t, brand, owner, campaign, places;
const day = (n) => new Date(Date.now() + 7 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const DOC = { blocks: [{ type: 'text', text: 'Xin chào' }, { type: 'connect' }] };
const order = (o = {}) => ({ customer_name: 'Công ty A', valid_until: day(30), discount_pct: 10, vat_pct: 8, brand_user_id: brand.id,
  items: [{ name: 'Lượt xem', pricing: 'cpm', unit_price: 50_000, quantity: 1000, campaign_id: campaign.id }], ...o });

before(async () => {
  s = await start({ port: 18097 });
  t = await s.tenant('banhang');
  brand = await s.user(t.id, 'bh-nhanhang', 'brand');
  owner = await s.user(t.id, 'bh-chu', 'location_owner');
  const place = async (name, extra) => (await t.api('POST', '/api/v1/locations', { name, network_id: t.network.id, ...extra })).body;
  places = [await place('Quán', { owner_user_id: owner.id, share_pct: 30, lat: 12.68, lng: 108.04 }), await place('Chợ', { share_pct: 10 })];
  const cr = (await t.api('POST', '/api/v1/creatives', { name: 'Trang', document: DOC })).body;
  await t.api('POST', `/api/v1/creatives/${cr.id}/approve`);
  const make = async (name) => (await t.api('POST', '/api/v1/campaigns', { name, starts_on: day(-9), ends_on: day(0), creatives: [{ creative_id: cr.id }], brand_user_id: brand.id })).body;
  campaign = await make('Chiến dịch A');
  campaign.other = await make('Chiến dịch B');
  assert.ok(campaign.id && campaign.other.id);
  // 600 lượt xem ở quán và 200 ở chợ hôm nay, 400 lượt ở quán cách đây 5 ngày: bán 1.000 nên 200 lượt cuối không tính tiền.
  const seen = (n, location, ago) => s.db.query(
    `INSERT INTO events (id, ts, tenant_id, network_id, location_id, type, device_hash, campaign_id) SELECT gen_random_uuid(), now() - $2::int * interval '1 day', $3, $4, $5, 'impression', g::text, $6 FROM generate_series(1, $1::int) g`,
    [n, ago, t.id, t.network.id, location, campaign.id]);
  await seen(400, places[0].id, 5); await seen(600, places[0].id, 0); await seen(200, places[1].id, 0);
});
after(() => s?.stop());

test('chia tiền không lệch đồng nào', () => {
  assert.deepEqual(split(100, [1, 1, 1]), [33, 34, 33]);
  assert.deepEqual(split(5, [0, 0]), [0, 0]);
  const m = moneyOf({ discount_pct: 7.5, vat_pct: 8 }, [{ pricing: 'cpm', unit_price: 33_333, quantity: 1500 }, { pricing: 'fixed', unit_price: 1_000_001, quantity: 1 }]);
  assert.equal(m.nets.reduce((a, b) => a + b), m.net);
  assert.equal(m.total, m.net + m.vat);
});

test('báo giá: tính tiền, số đơn, khóa giá sau khi chốt, thu tiền', async () => {
  const o = (await t.api('POST', '/api/v1/ad-orders', order())).body;
  assert.match(o.code, /^BG-\d{4}-0001$/);
  assert.deepEqual([o.subtotal, o.discount, o.net, o.vat, o.total], [50_000, 5_000, 45_000, 3_600, 48_600]);
  const b = s.as((await s.login('bh-nhanhang')).token);
  assert.equal((await b('GET', `/api/v1/ad-orders/${o.id}`)).status, 404, 'bản nháp chưa cho khách hàng thấy');
  assert.equal((await t.api('POST', `/api/v1/ad-orders/${o.id}/payments`, { amount: 1000, paid_on: day(0) })).status, 409);
  assert.equal((await t.api('POST', '/api/v1/ad-orders', order())).status, 422, 'một chiến dịch không gắn hai đơn');
  await t.api('POST', `/api/v1/ad-orders/${o.id}/status`, { status: 'sent' });
  assert.equal((await b('GET', '/api/v1/ad-orders')).body.data.length, 1);
  assert.equal((await b('POST', `/api/v1/ad-orders/${o.id}/status`, { status: 'accepted' })).status, 403);
  assert.equal((await t.api('POST', `/api/v1/ad-orders/${o.id}/status`, { status: 'accepted' })).body.due, 48_600);
  assert.equal((await t.api('PUT', `/api/v1/ad-orders/${o.id}`, order())).status, 409);
  assert.equal((await t.api('POST', `/api/v1/ad-orders/${o.id}/payments`, { amount: 48_601, paid_on: day(0) })).status, 422);
  const paid = (await t.api('POST', `/api/v1/ad-orders/${o.id}/payments`, { amount: 40_000, paid_on: day(0) })).body;
  assert.deepEqual([paid.paid, paid.due, paid.payments.length], [40_000, 8_600, 1]);
  assert.equal(paid.items[0].progress, 1);
  const two = (await t.api('POST', '/api/v1/ad-orders', order({ customer_name: 'Công ty B', brand_user_id: null, items: [{ name: 'Trọn gói', pricing: 'fixed', unit_price: 1_000_000, quantity: 1 }] }))).body;
  assert.match(two.code, /0002$/);
  assert.equal((await b('GET', `/api/v1/ad-orders/${two.id}`)).status, 404, 'không thấy đơn của khách hàng khác');
});

test('đối soát: không tính quá số đã bán, chia theo nơi khách xem, chủ địa điểm chỉ thấy phần mình', async () => {
  const get = async (api, from, to) => (await api('GET', `/api/v1/revenue?from=${from}&to=${to}`)).body;
  const now = await get(t.api, day(0), day(0));
  // 400 lượt đã tính trước kỳ, còn 600 trong 1.000 lượt đã bán: 60% của 45.000 = 27.000, chia 600:200.
  assert.equal(now.totals.value, 27_000);
  assert.deepEqual(now.locations.map((l) => [l.name, l.value, l.payout]), [['Quán', 20_250, 6_075], ['Chợ', 6_750, 675]]);
  assert.equal((await get(t.api, day(-9), day(0))).totals.value, 45_000);
  assert.equal((await get(t.api, day(-9), day(-1))).totals.value + now.totals.value, 45_000, 'các kỳ cộng lại đúng bằng giá trị đơn');
  const mine = await get(s.as((await s.login('bh-chu')).token), day(0), day(0));
  assert.deepEqual([mine.orders, mine.locations.length, mine.totals], [[], 1, { value: 20_250, payout: 6_075 }]);
  const b = s.as((await s.login('bh-nhanhang')).token);
  assert.equal((await b('GET', `/api/v1/revenue?from=${day(0)}&to=${day(0)}`)).status, 403);
  const file = await t.api('GET', `/api/v1/revenue/export?from=${day(0)}&to=${day(0)}`);
  assert.equal(file.body.subarray(0, 2).toString(), 'PK');
});

test('trọn gói tính theo ngày đã chạy; gắn chiến dịch sau khi chốt', async () => {
  const o = (await t.api('GET', '/api/v1/ad-orders?q=Công ty B')).body.data[0];
  await t.api('POST', `/api/v1/ad-orders/${o.id}/status`, { status: 'accepted' });
  const link = (campaign_id) => t.api('PUT', `/api/v1/ad-orders/${o.id}/campaigns`, { links: [{ item_id: o.items[0].id, campaign_id }] });
  assert.equal((await link(campaign.id)).status, 422);
  assert.equal((await link(campaign.other.id)).status, 200);
  await t.api('POST', `/api/v1/campaigns/${campaign.other.id}/start`);
  const r = (await t.api('GET', `/api/v1/revenue?from=${day(-1)}&to=${day(0)}`)).body;
  assert.equal(r.orders.find((x) => x.id === o.id).value, 180_000, '2 trong 10 ngày, đã trừ giảm giá 10%');
  assert.equal(r.locations.find((l) => !l.id).value, 180_000);
});

test('gói quảng cáo và tình trạng địa điểm; đơn vị khác không thấy', async () => {
  const p = (await t.api('POST', '/api/v1/ad-packages', { name: 'Khởi đầu', pricing: 'cpc', unit_price: 1500, quantity: 500 })).body;
  assert.equal((await t.api('PUT', `/api/v1/ad-packages/${p.id}`, { ...p, unit_price: 2000 })).body.unit_price, 2000);
  await t.api('POST', '/api/v1/access-points', { location_id: places[0].id, name: 'AP 1', mac_lan: 'AA:BB:CC:00:00:01' });
  const state = async () => Object.fromEntries((await t.api('GET', '/api/v1/locations/status')).body.data.map((l) => [l.name, l.state]));
  assert.deepEqual(await state(), { Quán: 'new', Chợ: 'new' });
  await s.db.query(`UPDATE access_points SET last_seen_at = now()`);
  assert.equal((await state()).Quán, 'ok');
  await s.db.query(`UPDATE access_points SET reported_online = false, reported_at = now()`);
  assert.equal((await state()).Quán, 'down');
  const other = await s.tenant('khacbh');
  assert.deepEqual((await other.api('GET', '/api/v1/ad-packages')).body.data, []);
  assert.deepEqual((await other.api('GET', '/api/v1/ad-orders')).body.data, []);
  assert.equal((await other.api('POST', '/api/v1/ad-orders', order())).status, 422);
});
