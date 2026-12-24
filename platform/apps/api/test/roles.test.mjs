import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helpers.mjs';

let s, a, b, unit;
before(async () => {
  s = await start({ port: 5610 });
  a = await s.tenant('mot');
  b = await s.tenant('hai');
  unit = s.as(s.root, a.id);
});
after(() => s?.stop());

const status = async (p) => (await p).status;

test('khu quản trị hệ thống không đụng được vào việc của đơn vị', async () => {
  const system = s.as(s.root);
  const me = (await system('GET', '/api/v1/me')).body;
  assert.equal(me.role, 'super_admin');
  assert.equal(me.platform, true);
  assert.ok(!me.permissions.includes('guest:read') && me.permissions.includes('tenant:write'));
  for (const p of ['guests', 'campaigns', 'creatives', 'networks', 'locations', 'voucher-batches', 'settings', 'reports/overview?from=2026-01-01&to=2026-01-02']) {
    assert.equal(await status(system('GET', `/api/v1/${p}`)), 403, p);
  }
  assert.equal(await status(system('GET', '/api/v1/tenants')), 200);
  assert.equal(await status(system('GET', '/api/v1/system/overview')), 200);
});

test('chọn đơn vị thì chỉ còn quyền của quản trị đơn vị đó', async () => {
  const me = (await unit('GET', '/api/v1/me')).body;
  assert.deepEqual([me.role, me.platform, me.tenant_id, me.tenant_name], ['tenant_admin', true, a.id, 'Đơn vị mot']);
  const own = (await a.api('GET', '/api/v1/me')).body;
  assert.deepEqual(me.permissions, own.permissions);
  assert.equal(own.platform, false);
  assert.equal(await status(unit('GET', '/api/v1/networks')), 200);
  assert.equal(await status(unit('GET', '/api/v1/tenants')), 403);
  assert.equal(await status(unit('GET', '/api/v1/system/overview')), 403);
  assert.equal(await status(unit('PUT', `/api/v1/tenants/${a.id}/license`, { max_aps: 9, starts_on: '2026-01-01', expires_on: '2027-01-01' })), 403);
  const sup = { username: 'sieu2', email: 'sieu2@test.local', full_name: 'x', role: 'super_admin', password: 'matkhau-12345' };
  assert.equal(await status(unit('POST', '/api/v1/users', sup)), 403);
  assert.equal(await status(s.as(s.root)('POST', '/api/v1/users', sup)), 201);
});

test('người của đơn vị không chuyển vai trò hay đơn vị được', async () => {
  const token = (await s.login('mot-admin')).token;
  const other = s.as(token, b.id);
  assert.equal((await other('GET', '/api/v1/me')).body.tenant_id, a.id);
  assert.equal(await status(other('POST', '/api/v1/me/enter')), 409);
  assert.deepEqual((await other('GET', '/api/v1/me/units')).body.data, []);
  assert.equal(await status(other('GET', '/api/v1/system/overview')), 403);
});

test('đơn vị không tồn tại, và nhật ký của từng khu', async () => {
  const gone = await s.as(s.root, '01900000-0000-7000-8000-000000000000')('GET', '/api/v1/me');
  assert.deepEqual([gone.status, gone.body.code], [400, 'BAD_TENANT']);
  assert.equal(await status(s.as(s.root)('POST', '/api/v1/me/enter')), 409);
  assert.equal(await status(unit('POST', '/api/v1/me/enter')), 204);
  assert.ok((await a.api('GET', '/api/v1/audit-logs')).body.data.some((x) => x.action === 'enter'), 'đơn vị thấy ai đã vào');
  assert.ok(!(await b.api('GET', '/api/v1/audit-logs')).body.data.some((x) => x.action === 'enter'));
  const log = (await s.as(s.root)('GET', '/api/v1/audit-logs?limit=200')).body.data;
  assert.ok(log.some((x) => x.resource === 'license') && log.some((x) => x.action === 'login' && !x.tenant_id));
  assert.ok(!log.some((x) => x.resource === 'network'), 'việc bên trong đơn vị không hiện ở nhật ký hệ thống');
});

test('các bước bắt đầu của đơn vị mới', async () => {
  const setup = (await a.api('GET', '/api/v1/setup')).body;
  assert.deepEqual(setup, { network: true, location: false, ap: false, creative: false, campaign: false, guest: false });
  assert.equal(await status(s.as(s.root)('GET', '/api/v1/setup')), 403);
});

test('bảng điều khiển: số của kỳ này và kỳ trước, đúng đơn vị, đúng quyền', async () => {
  const loc = (await a.api('POST', '/api/v1/locations', { name: 'Chợ', network_id: a.network.id, category: 'market' })).body;
  await a.api('POST', '/api/v1/access-points', { location_id: loc.id, name: 'Cổng', mac_lan: '02:DA:00:00:00:01' });
  const add = (tenant, network, ago, type, device, location = null) => s.db.query(
    `INSERT INTO events (id, ts, tenant_id, network_id, location_id, type, auth_method, device_hash) VALUES (gen_random_uuid(), now() - $1::interval, $2, $3, $4, $5, 'click', $6)`, [ago, tenant, network, location, type, device]);
  for (const [ago, type, device] of [['0', 'auth_success', 'x'], ['0', 'auth_success', 'x'], ['0', 'auth_success', 'y'], ['0', 'auth_error', 'z'], ['1 day', 'auth_success', 'x'], ['8 days', 'auth_success', 'x']]) await add(a.id, a.network.id, ago, type, device, loc.id);
  await add(b.id, b.network.id, '0', 'auth_success', 'k');
  const at = async (days, api = a.api) => (await api('GET', `/api/v1/dashboard?days=${days}`)).body;
  const day = await at(1);
  assert.deepEqual([day.now.connections, day.now.devices, day.now.errors, day.before.connections], [3, 2, 1, 1]);
  assert.equal(day.series.length, 24);
  const add2 = (key) => day.series.reduce((n, x) => n + x[key], 0);
  assert.deepEqual([add2('connections'), add2('before')], [3, 1]);
  assert.deepEqual([day.locations[0].name, day.locations[0].connections, day.locations[0].aps], ['Chợ', 3, 1]);
  assert.deepEqual([day.aps, day.money, day.recent.length], [{ total: 1, active: 0, unused: 1 }, null, 5]);
  const week = await at(7);
  assert.deepEqual([week.series.length, week.now.connections, week.before.connections], [7, 4, 1]);
  assert.equal((await at(1, b.api)).now.connections, 1);
  assert.equal(await status(a.api('GET', '/api/v1/dashboard?days=5')), 422);
  for (const role of ['location_owner', 'brand']) {
    await s.user(a.id, `xem-${role.slice(0, 5)}`, role);
    assert.equal(await status(s.as((await s.login(`xem-${role.slice(0, 5)}`)).token)('GET', '/api/v1/dashboard')), 403, role);
  }
  const all = (await s.as(s.root)('GET', '/api/v1/system/overview')).body;
  assert.equal(all.now.connections, 4);
  const mine = all.tenants.find((t) => t.id === a.id);
  assert.deepEqual([mine.connections, mine.errors, mine.used_aps, mine.aps_on, mine.networks_down], [3, 1, 1, 0, 0]);
  assert.deepEqual(all.vendors.map((v) => [v.name, v.networks, v.aps]), [['Thiết bị giả lập', 2, 1]]);
});
