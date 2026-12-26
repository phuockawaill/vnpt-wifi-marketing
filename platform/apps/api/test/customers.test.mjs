import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helpers.mjs';

const PASSWORD = 'nguoidung-123456';
let s, t, brand, creative;
const day = (n) => new Date(Date.now() + 7 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const campaign = (name, x = {}) => ({ name, starts_on: day(0), ends_on: day(5), creatives: [{ creative_id: creative.id }], ...x });
const order = (x = {}) => ({ valid_until: day(30), items: [{ name: 'Trọn gói', pricing: 'fixed', unit_price: 1_000_000, quantity: 1, ...x.item }], ...x, item: undefined });
const post = async (path, b, status = 201) => { const r = await t.api('POST', `/api/v1${path}`, b); assert.equal(r.status, status, JSON.stringify(r.body)); return r.body; };
const get = async (path, api = t.api) => (await api('GET', `/api/v1${path}`)).body;
const field = (r) => [r.status, r.body.errors?.[0]?.field];

before(async () => {
  s = await start({ port: 18101 });
  t = await s.tenant('khachqc');
  brand = await s.user(t.id, 'kq-nhanhang', 'brand');
  await s.user(t.id, 'kq-chu', 'location_owner');
  creative = await post('/creatives', { name: 'Trang', document: { blocks: [{ type: 'text', text: 'Xin chào' }, { type: 'connect' }] } });
  await t.api('POST', `/api/v1/creatives/${creative.id}/approve`);
});
after(() => s?.stop());

test('chiến dịch gán khách hàng: hiện tên, lọc, tìm; tài khoản của khách hàng xem được', async () => {
  const a = await post('/ad-customers', { name: 'Cà phê Ban Mê', phone: '0900000001', brand_user_id: brand.id });
  assert.equal((await t.api('POST', '/api/v1/ad-customers', { name: 'cà phê ban mê' })).status, 409);
  const b = await post('/ad-customers', { name: 'Siêu thị B' });
  const c = await post('/campaigns', campaign('Khai trương', { customer_id: a.id }));
  await post('/campaigns', campaign('Khuyến mãi', { customer_id: b.id }));
  await post('/campaigns', campaign('Nội bộ'));
  const names = async (q) => (await get(`/campaigns?${q}`)).data.map((x) => x.name);
  assert.deepEqual(await names(`customer_id=${a.id}`), ['Khai trương']);
  assert.deepEqual(await names('q=ban mê'), ['Khai trương']);
  assert.equal((await get(`/campaigns/${c.id}`)).customer_name, 'Cà phê Ban Mê');
  const asBrand = s.as((await s.login('kq-nhanhang')).token), asOwner = s.as((await s.login('kq-chu')).token);
  assert.deepEqual((await get('/campaigns', asBrand)).data.map((x) => x.name), ['Khai trương']);
  assert.equal((await asBrand('GET', '/api/v1/ad-customers')).status, 403);
  assert.equal((await asOwner('GET', '/api/v1/ad-customers')).status, 403);
  // Lưu mà không gửi khách hàng thì giữ nguyên; gửi null thì bỏ.
  await t.api('PATCH', `/api/v1/campaigns/${c.id}`, campaign('Khai trương'));
  assert.equal((await get(`/campaigns/${c.id}`)).customer_id, a.id);
  await t.api('PATCH', `/api/v1/campaigns/${c.id}`, campaign('Khai trương', { customer_id: null }));
  assert.equal((await get(`/campaigns/${c.id}`)).customer_id, null);
  assert.deepEqual(field(await t.api('POST', '/api/v1/campaigns', campaign('X', { customer_id: brand.id }))), [422, 'customer_id']);
  const copy = await post(`/campaigns/${(await get('/campaigns?q=Khuyến mãi')).data[0].id}/clone`);
  assert.equal(copy.customer_id, b.id);
});

test('tạo đơn từ chiến dịch: chiến dịch đứng tên khách hàng của đơn, không lẫn khách hàng', async () => {
  const [a] = (await get('/ad-customers?q=Ban Mê')).data, [b] = (await get('/ad-customers?q=Siêu thị')).data;
  const c = await post('/campaigns', campaign('Chưa gán'));
  assert.deepEqual(field(await t.api('POST', '/api/v1/ad-orders', order())), [422, 'customer_id']);
  const o = await post('/ad-orders', order({ customer_id: a.id, item: { campaign_id: c.id } }));
  assert.equal(o.customer_name, 'Cà phê Ban Mê');
  let now = await get(`/campaigns/${c.id}`);
  assert.deepEqual([now.customer_id, now.ad_order.code], [a.id, o.code]);
  // Đổi khách hàng ở chiến dịch khi còn gắn đơn thì báo lỗi; đổi ở đơn thì chiến dịch đổi theo.
  assert.deepEqual(field(await t.api('PATCH', `/api/v1/campaigns/${c.id}`, campaign('Chưa gán', { customer_id: b.id }))), [422, 'customer_id']);
  const edited = await t.api('PUT', `/api/v1/ad-orders/${o.id}`, order({ customer_id: b.id, item: { campaign_id: c.id } }));
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  now = await get(`/campaigns/${c.id}`);
  assert.equal(now.customer_id, b.id);
  // Chiến dịch của khách hàng khác không gắn được vào đơn này.
  const other = await post('/campaigns', campaign('Của A', { customer_id: a.id }));
  assert.equal((await t.api('PUT', `/api/v1/ad-orders/${o.id}/campaigns`, { links: [{ item_id: edited.body.items[0].id, campaign_id: other.id }] })).status, 422);
  // Hủy đơn rồi thì đổi được khách hàng, nhưng mở lại đơn thì phải khớp.
  await post(`/ad-orders/${o.id}/status`, { status: 'cancelled' }, 200);
  assert.equal((await t.api('PATCH', `/api/v1/campaigns/${c.id}`, campaign('Chưa gán', { customer_id: a.id }))).status, 200);
  assert.equal((await t.api('POST', `/api/v1/ad-orders/${o.id}/status`, { status: 'draft' })).status, 422);
});

test('trang khách hàng: tổng tiền, công nợ; người không có quyền đơn thì không thấy tiền', async () => {
  const o = await post('/ad-orders', order({ customer_name: 'Công ty Mới' }));
  await post('/ad-orders', order({ customer_name: 'công ty mới' }));
  const found = (await get('/ad-customers?q=Công ty Mới')).data;
  assert.equal(found.length, 1, 'trùng tên thì dùng lại khách hàng cũ');
  await post(`/ad-orders/${o.id}/status`, { status: 'accepted' }, 200);
  await post(`/ad-orders/${o.id}/payments`, { amount: 400_000, paid_on: day(0) });
  const k = await get(`/ad-customers/${found[0].id}`);
  assert.deepEqual(k.money, { orders: 2, total: 1_000_000, paid: 400_000, due: 600_000 });
  assert.equal(k.orders.length, 2);
  assert.equal((await t.api('DELETE', `/api/v1/ad-customers/${k.id}`)).status, 409);
  // Đổi tên hồ sơ không làm đổi đơn đã chốt.
  await t.api('PUT', `/api/v1/ad-customers/${k.id}`, { ...k, name: 'Công ty Mới (đổi tên)' });
  assert.equal((await get(`/ad-orders/${o.id}`)).customer_name, 'Công ty Mới');
  const free = await post('/ad-customers', { name: 'Thêm nhầm' });
  assert.equal((await t.api('DELETE', `/api/v1/ad-customers/${free.id}`)).status, 204);
  const key = await post('/access-groups', { name: 'Chỉ quảng cáo', area: 'unit', levels: { ads: 'edit' } });
  await post('/users', { username: 'kq-ads', email: 'kq-ads@test.local', full_name: 'Nhân viên quảng cáo', role: 'staff', password: PASSWORD, groups: [key.id] });
  const ads = s.as((await s.login('kq-ads')).token);
  const seen = await get(`/ad-customers/${k.id}`, ads);
  assert.deepEqual([seen.name, seen.orders, seen.money.total], ['Công ty Mới (đổi tên)', [], 0]);
  assert.ok((await get('/campaigns', ads)).data.every((c) => c.ad_order === null));
  const other = await s.tenant('khackq');
  assert.deepEqual((await other.api('GET', '/api/v1/ad-customers')).body.data, []);
  assert.equal((await other.api('POST', '/api/v1/ad-orders', order({ customer_id: k.id }))).status, 422);
});
