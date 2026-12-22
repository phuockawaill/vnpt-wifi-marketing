import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helpers.mjs';

let s, a, b;
before(async () => {
  s = await start({ port: 5601 });
  a = await s.tenant('alpha', 60);
  b = await s.tenant('beta');
});
after(() => s?.stop());

test('không đăng nhập thì mọi API quản trị đều bị từ chối', async () => {
  for (const p of ['me', 'tenants', 'users', 'networks', 'locations', 'access-points', 'license', 'audit-logs', 'reports/overview', 'access-points/export']) {
    assert.equal((await s.call('GET', `/api/v1/${p}`)).status, 401, p);
  }
  assert.equal((await s.call('GET', '/api/v1/me', { token: 'eyJhbGciOiJub25lIn0.eyJzaWQiOiJ4In0.' })).status, 401);
});

test('phân quyền kiểm tra ở API theo vai trò', async () => {
  await s.user(a.id, 'brand1', 'brand');
  const brand = s.as((await s.login('brand1')).token);
  assert.equal((await brand('GET', '/api/v1/networks')).status, 403);
  assert.equal((await brand('GET', '/api/v1/access-points')).status, 403);
  assert.equal((await a.api('GET', '/api/v1/tenants')).status, 403);
  assert.equal((await a.api('PUT', `/api/v1/tenants/${a.id}/license`, { max_aps: 9999, starts_on: '2020-01-01', expires_on: '2099-01-01' })).status, 403);
  const r = await a.api('POST', '/api/v1/users', { username: 'sieu', email: 'sieu@test.local', full_name: 'x', role: 'super_admin', password: 'matkhau-12345' });
  assert.equal(r.status, 403);
});

test('dữ liệu các tenant tách biệt, header X-Tenant-Id chỉ có tác dụng với Super Admin', async () => {
  assert.equal((await b.api('PATCH', `/api/v1/networks/${a.network.id}`, { name: 'x', config: { behavior: 'ok' }, session_defaults: {} })).status, 404);
  const other = await b.api('GET', '/api/v1/networks', undefined, { tenant: a.id });
  assert.deepEqual(other.body.data.map((n) => n.id), [b.network.id]);
  assert.equal((await b.api('POST', '/api/v1/locations', { name: 'Lấn', network_id: a.network.id })).status, 422);
  // Ngay ở CSDL: không đặt tenant thì không đọc được dòng nào.
  await s.db.query(`SELECT set_config('app.bypass', 'off', false)`);
  assert.equal((await s.db.query('SELECT count(*)::int AS n FROM networks')).rows[0].n, 0);
  await s.db.query(`SELECT set_config('app.bypass', 'on', false)`);
});

test('sai mật khẩu 5 lần thì khóa 15 phút, kể cả khi thử song song', async () => {
  await s.user(a.id, 'khoa1', 'location_owner');
  await Promise.all(Array.from({ length: 5 }, () => s.login('khoa1', 'sai-mat-khau-1')));
  assert.equal((await s.login('khoa1')).status, 401);
  await s.db.query(`UPDATE users SET locked_until = now() - interval '1 second' WHERE username = 'khoa1'`);
  assert.equal((await s.login('khoa1')).status, 200);
});

test('khóa tài khoản làm mất hiệu lực ngay cả access token lẫn refresh token', async () => {
  const u = await s.user(a.id, 'khoa2', 'location_owner');
  const l = await s.login('khoa2');
  assert.equal((await s.call('GET', '/api/v1/me', { token: l.token })).status, 200);
  const r = await a.api('PATCH', `/api/v1/users/${u.id}`, { email: u.email, full_name: u.full_name, role: u.role, status: 'locked' });
  assert.equal(r.status, 200);
  assert.equal((await s.call('GET', '/api/v1/me', { token: l.token })).status, 401);
  assert.equal((await s.call('POST', '/api/v1/auth/refresh', { headers: { Cookie: l.cookie } })).status, 401);
  assert.equal((await s.login('khoa2')).status, 401);
});

test('refresh token xoay vòng; dùng lại mã cũ sau thời gian cho phép thì thu hồi cả phiên', async () => {
  await s.user(a.id, 'xoay', 'location_owner');
  const l = await s.login('xoay');
  const refresh = (cookie) => s.call('POST', '/api/v1/auth/refresh', { headers: { Cookie: cookie } });
  const r1 = await refresh(l.cookie);
  const next = r1.headers.getSetCookie()[0].split(';')[0];
  assert.notEqual(next, l.cookie);
  assert.equal((await refresh(l.cookie)).status, 200, 'hai thẻ làm mới cùng lúc');
  await s.db.query(`UPDATE user_sessions SET rotated_at = now() - interval '1 minute'`);
  assert.equal((await refresh(l.cookie)).status, 401);
  assert.equal((await refresh(next)).status, 401);
});

test('đặt lại mật khẩu: liên kết dùng một lần, các phiên cũ bị đăng xuất', async () => {
  await s.user(a.id, 'quen', 'location_owner');
  const old = await s.login('quen');
  assert.equal((await s.call('POST', '/api/v1/auth/password/forgot', { body: { email: 'khong-co@test.local' } })).status, 202);
  assert.equal((await s.call('POST', '/api/v1/auth/password/forgot', { body: { email: 'quen@test.local' } })).status, 202);
  let token;
  for (let i = 0; i < 20 && !token; i++) {
    token = s.log().match(/reset#([\w-]{43})/)?.[1];
    await new Promise((r) => setTimeout(r, 50));
  }
  const reset = (password) => s.call('POST', '/api/v1/auth/password/reset', { body: { token, password } });
  assert.equal((await reset('ngan1')).status, 422);
  assert.equal((await reset('mat-khau-moi-1')).status, 204);
  assert.equal((await reset('mat-khau-moi-2')).status, 400);
  assert.equal((await s.call('GET', '/api/v1/me', { token: old.token })).status, 401);
  assert.equal((await s.login('quen', 'mat-khau-moi-1')).status, 200);
});

test('mật khẩu thiết bị được mã hóa và không bao giờ trả về', async () => {
  const list = JSON.stringify((await a.api('GET', '/api/v1/networks')).body);
  assert.ok(!list.includes('bi-mat-xyz'));
  assert.match(list, /"saved_secrets":\["password"\]/);
  const dump = await s.db.query(`SELECT n::text AS t FROM networks n UNION ALL SELECT l::text FROM audit_logs l`);
  assert.ok(!dump.rows.some((r) => r.t.includes('bi-mat-xyz') || r.t.includes(Buffer.from('bi-mat-xyz').toString('hex'))));
  // Sửa mà để trống mật khẩu thì giữ mật khẩu cũ.
  const r = await a.api('PATCH', `/api/v1/networks/${a.network.id}`, { name: 'Mạng thử', config: { behavior: 'ok', password: '' }, session_defaults: {} });
  assert.deepEqual(r.body.saved_secrets, ['password']);
});

test('nhập 500 AP có 3 dòng sai MAC và 1 dòng trùng: báo đúng 4 dòng, nhập 496 dòng', async () => {
  const c = await s.tenant('gamma', 500);
  await c.api('POST', '/api/v1/locations', { name: 'Chợ Trung Tâm', network_id: c.network.id });
  const mac = (i) => `02:AA:00:00:${(i >> 8).toString(16).padStart(2, '0')}:${(i & 255).toString(16).padStart(2, '0')}`;
  const rows = Array.from({ length: 500 }, (_, i) => ['chợ trung tâm', `AP ${i}`, mac(i), 'RG-RAP2200', '=1+1']);
  for (const i of [10, 20, 30]) rows[i][2] = '02:AA:ZZ';
  rows[40][2] = mac(39).toLowerCase().replaceAll(':', '-');
  const csv = ['Địa điểm;Tên AP;MAC LAN;Model;Ghi chú', ...rows.map((r) => r.join(';'))].join('\r\n');
  const send = (mode, content, name = 'ap.csv') => {
    const f = new FormData();
    f.append('file', new Blob([content]), name);
    return c.api('POST', `/api/v1/access-points/import?mode=${mode}`, undefined, { raw: f });
  };
  const count = async () => (await s.db.query('SELECT count(*)::int AS n FROM access_points WHERE tenant_id = $1 AND deleted_at IS NULL', [c.id])).rows[0].n;

  const check = await send('check', csv);
  assert.deepEqual(check.body.errors.map((e) => e.line), [12, 22, 32, 42]);
  assert.match(check.body.errors[3].message, /trùng với dòng 41/);
  assert.equal((await send('strict', csv)).body.imported, 0);
  assert.equal(await count(), 0);
  assert.equal((await send('skip', csv)).body.imported, 496);
  assert.equal(await count(), 496);

  // File xuất ra nhập lại được: mọi MAC đã tồn tại nên báo lỗi đủ 496 dòng.
  const xlsx = await c.api('GET', '/api/v1/access-points/export');
  const again = await send('check', xlsx.body, 'ap.xlsx');
  assert.equal(again.body.total, 496);
  assert.equal(again.body.errors.length, 496);
  assert.equal((await send('check', 'a,b\n1,2')).status, 422);
  assert.equal((await send('check', Buffer.from('PK rác'), 'x.xlsx')).status, 422);
});

test('license 60 AP: các yêu cầu song song không vượt được hạn mức', async () => {
  const l = (await a.api('POST', '/api/v1/locations', { name: 'Điểm hạn mức', network_id: a.network.id })).body;
  const add = (i) => a.api('POST', '/api/v1/access-points', { location_id: l.id, name: `H${i}`, mac_lan: `02BB000000${i.toString(16).padStart(2, '0')}` });
  const rs = await Promise.all(Array.from({ length: 65 }, (_, i) => add(i)));
  assert.equal(rs.filter((r) => r.status === 201).length, 60);
  assert.ok(rs.filter((r) => r.status !== 201).every((r) => r.status === 409 && r.body.code === 'LICENSE_AP_LIMIT'));
  const { license } = (await a.api('GET', '/api/v1/license')).body;
  assert.deepEqual([license.used_aps, license.max_aps, license.state], [60, 60, 'active']);
});

test('MAC là duy nhất trên toàn hệ thống và được trả lại khi xóa AP', async () => {
  const l = (await b.api('POST', '/api/v1/locations', { name: 'Điểm B', network_id: b.network.id })).body;
  const ap = { location_id: l.id, name: 'B1', mac_lan: '02-cc-00-00-00-01' };
  const one = await b.api('POST', '/api/v1/access-points', ap);
  assert.equal(one.body.mac_lan, '02:CC:00:00:00:01');
  assert.equal((await b.api('POST', '/api/v1/access-points', { ...ap, name: 'B2' })).status, 409);
  assert.equal((await b.api('DELETE', `/api/v1/locations/${l.id}`)).status, 409);
  assert.equal((await b.api('DELETE', `/api/v1/access-points/${one.body.id}`)).status, 204);
  assert.equal((await b.api('POST', '/api/v1/access-points', { ...ap, name: 'B2' })).status, 201);
});

test('chủ địa điểm chỉ xem được địa điểm và AP của mình', async () => {
  const owner = await s.user(b.id, 'chuquan', 'location_owner');
  const mine = (await b.api('POST', '/api/v1/locations', { name: 'Quán của tôi', network_id: b.network.id, owner_user_id: owner.id })).body;
  const api = s.as((await s.login('chuquan')).token);
  assert.deepEqual((await api('GET', '/api/v1/locations')).body.data.map((l) => l.id), [mine.id]);
  assert.equal((await api('GET', '/api/v1/access-points')).body.data.length, 0);
  assert.equal((await api('POST', '/api/v1/locations', { name: 'Thêm', network_id: b.network.id })).status, 403);
});

test('nhật ký ghi đủ thao tác, không sửa hay xóa được', async () => {
  const logs = (await b.api('GET', '/api/v1/audit-logs?limit=200')).body.data;
  assert.ok(logs.some((l) => l.action === 'delete' && l.resource === 'access_point' && l.actor_name === 'beta-admin'));
  assert.ok(logs.every((l) => l.tenant_id === b.id));
  await assert.rejects(s.db.query('DELETE FROM audit_logs'), /chỉ được ghi thêm/);
  await assert.rejects(s.db.query(`UPDATE audit_logs SET action = 'x'`), /chỉ được ghi thêm/);
});

test('phân trang con trỏ đi hết danh sách, không trùng không sót', async () => {
  const seen = [];
  let cursor = '';
  do {
    const r = await a.api('GET', `/api/v1/access-points?limit=7${cursor && `&cursor=${cursor}`}`);
    seen.push(...r.body.data.map((x) => x.id));
    cursor = r.body.next_cursor;
  } while (cursor);
  assert.equal(seen.length, 60);
  assert.equal(new Set(seen).size, 60);
});
