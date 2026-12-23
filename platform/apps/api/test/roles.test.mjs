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
