import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helpers.mjs';

const PASSWORD = 'nguoidung-123456';
let s, a, b, system;
before(async () => {
  s = await start({ port: 5614 });
  a = await s.tenant('mot');
  b = await s.tenant('hai');
  system = s.as(s.root);
});
after(() => s?.stop());

const status = async (p) => (await p).status;
const body = (username, x) => ({ username, email: `${username}@test.local`, full_name: username, role: 'staff', password: PASSWORD, ...x });
const add = async (api, username, x) => { const r = await api('POST', '/api/v1/users', body(username, x)); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body; };
const signIn = async (username) => (await s.login(username)).token;
const me = async (token, unit) => (await s.as(token, unit)('GET', '/api/v1/me')).body;

test('nhân viên của đơn vị chỉ làm được việc trong nhóm quyền, nhiều nhóm thì gộp', async () => {
  const u = await add(a.api, 'mot-vanhanh', { groups: ['unit-operate'] });
  const api = s.as(await signIn('mot-vanhanh'));
  assert.equal(await status(api('GET', '/api/v1/networks')), 200);
  assert.equal(await status(api('GET', '/api/v1/partners?role=location_owner')), 200);
  for (const p of ['campaigns', 'guests', 'ad-orders', 'users', 'settings', 'access-groups', 'audit-logs', 'tenants']) assert.equal(await status(api('GET', `/api/v1/${p}`)), 403, p);
  assert.equal(await status(api('POST', '/api/v1/locations', { name: 'Quán 1', network_id: a.network.id })), 201);
  const edit = { ...u, status: 'active' };
  assert.equal(await status(a.api('PATCH', `/api/v1/users/${u.id}`, { ...edit, groups: ['unit-operate', 'unit-business'] })), 200);
  assert.equal(await status(api('GET', '/api/v1/campaigns')), 200, 'có hiệu lực ngay, không cần đăng nhập lại');
  assert.equal(await status(api('GET', '/api/v1/networks')), 200);
  assert.equal(await status(a.api('PATCH', `/api/v1/users/${u.id}`, { ...edit, groups: [] })), 422);
  const plain = (await a.api('PATCH', `/api/v1/users/${u.id}`, { ...edit, role: 'location_owner' })).body;
  assert.deepEqual(plain.groups, [], 'đổi sang vai trò khác thì bỏ hết nhóm');
});

test('nhóm tự tạo: sửa có hiệu lực ngay, không lẫn sang đơn vị khác, đang dùng thì không xóa được', async () => {
  const g = (await a.api('POST', '/api/v1/access-groups', { name: 'Trực quầy', area: 'unit', levels: { voucher: 'edit', report: 'edit', la: 'view' } })).body;
  assert.deepEqual(g.levels, { voucher: 'edit' }, 'bỏ mức và mục không có thật');
  assert.equal(await status(a.api('POST', '/api/v1/access-groups', { name: 'trực quầy', area: 'unit', levels: { voucher: 'view' } })), 409);
  assert.equal(await status(a.api('POST', '/api/v1/access-groups', { name: 'Lấn quyền', area: 'system', levels: { tenant: 'edit' } })), 403);
  assert.equal(await status(a.api('POST', '/api/v1/access-groups', { name: 'Rỗng', area: 'unit', levels: {} })), 422);
  await add(a.api, 'mot-quay', { groups: [g.id] });
  const api = s.as(await signIn('mot-quay'));
  assert.equal(await status(api('GET', '/api/v1/voucher-batches')), 200);
  assert.equal(await status(api('GET', '/api/v1/guests')), 403);
  assert.equal(await status(a.api('PUT', `/api/v1/access-groups/${g.id}`, { name: 'Trực quầy', area: 'unit', levels: { guest: 'view' } })), 200);
  assert.equal(await status(api('GET', '/api/v1/voucher-batches')), 403);
  assert.equal(await status(api('GET', '/api/v1/guests')), 200);
  assert.equal(await status(b.api('PUT', `/api/v1/access-groups/${g.id}`, { name: 'x', area: 'unit', levels: { guest: 'view' } })), 404);
  assert.equal(await status(b.api('POST', '/api/v1/users', body('hai-muon', { groups: [g.id] }))), 422);
  assert.ok(!(await b.api('GET', '/api/v1/access-groups')).body.data.some((x) => x.id === g.id));
  assert.equal((await a.api('DELETE', `/api/v1/access-groups/${g.id}`)).body.code, 'IN_USE');
});

test('nhân viên hệ thống chuyển giữa khu hệ thống và đúng các đơn vị được giao', async () => {
  assert.equal(await status(system('POST', '/api/v1/users', body('thieu', { groups: ['unit-operate'] }))), 422, 'phải chọn đơn vị');
  const u = await add(system, 'vanhanh', { groups: ['system-operate', 'unit-operate'], unit_ids: [a.id] });
  assert.deepEqual([u.tenant_id, u.unit_ids], [null, [a.id]]);
  const token = await signIn('vanhanh');
  const home = await me(token);
  assert.deepEqual([home.role, home.platform, home.can_system, home.groups], ['staff', true, true, ['Vận hành', 'Vận hành hệ thống']]);
  const top = s.as(token), inA = s.as(token, a.id);
  assert.equal(await status(top('GET', '/api/v1/tenants')), 200);
  assert.equal(await status(top('POST', '/api/v1/tenants', { name: 'x', code: 'moi' })), 403);
  assert.equal(await status(top('GET', '/api/v1/networks')), 403);
  for (const p of ['users', 'access-groups']) assert.equal(await status(top('GET', `/api/v1/${p}`)), 403, p);
  assert.deepEqual((await top('GET', '/api/v1/me/units')).body.data.map((x) => x.id), [a.id]);
  assert.equal(await status(inA('POST', '/api/v1/me/enter')), 204);
  assert.ok((await a.api('GET', '/api/v1/audit-logs')).body.data.some((x) => x.action === 'enter' && x.actor_name === 'vanhanh'));
  assert.equal(await status(inA('GET', '/api/v1/networks')), 200);
  assert.equal(await status(inA('GET', '/api/v1/tenants')), 403);
  assert.equal(await status(inA('GET', '/api/v1/guests')), 403);
  assert.equal((await s.as(token, b.id)('GET', '/api/v1/networks')).body.code, 'BAD_TENANT');

  // Mở rộng ra mọi đơn vị, rồi rút lại.
  const edit = { ...u, status: 'active' };
  assert.equal(await status(system('PATCH', `/api/v1/users/${u.id}`, { ...edit, all_units: true, unit_ids: [] })), 200);
  assert.equal(await status(s.as(token, b.id)('GET', '/api/v1/networks')), 200);
  assert.equal(await status(system('PATCH', `/api/v1/users/${u.id}`, { ...edit, groups: ['system-operate'] })), 200);
  assert.equal((await inA('GET', '/api/v1/networks')).body.code, 'BAD_TENANT');
  assert.deepEqual((await top('GET', '/api/v1/me/units')).body.data, []);
});

test('nhân viên nhiều đơn vị không có quyền ở khu hệ thống, và không vào được đơn vị tạm ngưng', async () => {
  await add(system, 'khaithac', { groups: ['unit-business'], unit_ids: [a.id, b.id] });
  const token = await signIn('khaithac');
  const home = await me(token);
  assert.deepEqual([home.can_system, home.permissions], [false, []]);
  assert.ok(home.unit_permissions.includes('campaign:write') && !home.unit_permissions.includes('network:write'));
  for (const p of ['tenants', 'system/overview', 'audit-logs', 'users']) assert.equal(await status(s.as(token)('GET', `/api/v1/${p}`)), 403, p);
  assert.equal((await me(token, b.id)).tenant_name, 'Đơn vị hai');
  assert.equal(await status(s.as(token, b.id)('GET', '/api/v1/campaigns')), 200);
  assert.equal(await status(s.as(token, b.id)('GET', '/api/v1/segments')), 200, 'biểu mẫu chiến dịch cần tên nhóm khách');
  const t = (await system('GET', '/api/v1/tenants')).body.data.find((x) => x.id === b.id);
  await system('PATCH', `/api/v1/tenants/${b.id}`, { ...t, status: 'suspended' });
  assert.equal(await status(s.as(token, b.id)('GET', '/api/v1/campaigns')), 400);
  assert.deepEqual((await s.as(token)('GET', '/api/v1/me/units')).body.data.map((x) => x.id), [a.id]);
  await system('PATCH', `/api/v1/tenants/${b.id}`, { ...t, status: 'active' });
});

test('không ai tự nâng quyền được', async () => {
  // Quản trị đơn vị không gán được nhóm hệ thống, không tạo được Super Admin.
  assert.equal(await status(a.api('POST', '/api/v1/users', body('leo-1', { groups: ['system-business'] }))), 422);
  const u = await add(a.api, 'leo-2', { groups: ['unit-view'], all_units: true, unit_ids: [b.id] });
  assert.deepEqual([u.tenant_id, u.all_units, u.unit_ids], [a.id, false, []], 'tài khoản đơn vị không được giao thêm đơn vị khác');
  assert.equal(await status(a.api('PATCH', `/api/v1/users/${u.id}`, { ...u, role: 'super_admin' })), 422);
  // Super Admin đang ở trong đơn vị cũng chỉ là quản trị đơn vị.
  assert.equal(await status(s.as(s.root, a.id)('POST', '/api/v1/users', body('leo-3', { groups: ['system-business'] }))), 422);
  // Khóa API không được rộng hơn quyền của người tạo.
  const g = (await a.api('POST', '/api/v1/access-groups', { name: 'Kỹ thuật API', area: 'unit', levels: { integration: 'edit' } })).body;
  await add(a.api, 'leo-4', { groups: [g.id] });
  const api = s.as(await signIn('leo-4'));
  assert.equal(await status(api('POST', '/api/v1/api-keys', { name: 'k', scopes: ['guest:read'] })), 403);
  assert.equal(await status(api('GET', '/api/v1/me/report-email')), 403);
  const mine = (await a.api('GET', '/api/v1/users')).body.data.find((x) => x.username === 'mot-admin');
  assert.equal(await status(a.api('PATCH', `/api/v1/users/${mine.id}`, { ...mine, role: 'staff', groups: ['unit-view'] })), 409);
});
