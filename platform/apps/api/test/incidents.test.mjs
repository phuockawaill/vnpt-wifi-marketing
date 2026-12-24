import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helpers.mjs';

const P = '/api/v1';
const day = (n) => new Date(Date.now() + 7 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
let s, t, other, owner, staff, loc, loc2, watch, pool;
before(async () => {
  s = await start({ port: 5630 });
  t = await s.tenant('mot');
  other = await s.tenant('hai');
  const o = await s.user(t.id, 'chu-quan', 'location_owner');
  owner = s.as((await s.login('chu-quan')).token);
  const group = (await t.api('POST', `${P}/access-groups`, { name: 'Kỹ thuật', area: 'unit', levels: { place: 'edit' } })).body;
  const u = (await t.api('POST', `${P}/users`, { username: 'ky-thuat', email: 'kt@test.local', full_name: 'Kỹ thuật', role: 'staff', groups: [group.id], password: 'nguoidung-123456' }));
  assert.equal(u.status, 201, JSON.stringify([group, u.body]));
  staff = Object.assign(s.as((await s.login('ky-thuat')).token), { id: u.body.id });
  loc = (await t.api('POST', `${P}/locations`, { name: 'Chợ', network_id: t.network.id, category: 'market', owner_user_id: o.id, ward: 'Tân Lập' })).body;
  loc2 = (await t.api('POST', `${P}/locations`, { name: 'Bệnh viện', network_id: t.network.id, category: 'hospital' })).body;
  await t.api('POST', `${P}/access-points`, { location_id: loc.id, name: 'Cổng chợ', mac_lan: '02:AA:00:00:00:01' });
  await t.api('POST', `${P}/access-points`, { location_id: loc2.id, name: 'Sảnh', mac_lan: '02:AA:00:00:00:02' });
  Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL, MASTER_KEY: Buffer.alloc(32, 7).toString('base64'), PUBLIC_URL: s.base });
  watch = (await import('../dist/incidents.js')).watchIncidents;
  pool = (await import('../dist/db.js')).pool;
});
after(async () => { await pool?.end(); await s?.stop(); });
const ap = (name, set) => s.db.query(`UPDATE access_points SET ${set} WHERE name = $1`, [name]);
const list = async (api, status = 'open') => (await api('GET', `${P}/incidents?status=${status}`)).body.data;
const todo = async (api) => (await api('GET', `${P}/attention`)).body.data.filter((x) => x.kind === 'incident').map((x) => x.text);

test('tự mở khi AP mất tín hiệu, mỗi nơi một sự cố, tự đóng khi hết lỗi', async () => {
  await watch();
  assert.deepEqual(await list(t.api), []);
  await ap('Cổng chợ', `reported_at = now(), reported_online = false, down_since = now() - interval '5 minutes'`);
  await watch();
  assert.deepEqual(await list(t.api), [], 'rớt ngắn thì chưa báo');
  await ap('Cổng chợ', `down_since = now() - interval '20 minutes'`);
  await ap('Sảnh', `last_seen_at = now() - interval '2 days'`);
  await Promise.all([watch(), watch()]);
  await watch();
  assert.deepEqual((await list(t.api)).map((i) => [i.place, i.title]).sort(), [['Bệnh viện', 'AP mất tín hiệu'], ['Chợ', 'AP mất tín hiệu']]);
  assert.deepEqual(await todo(t.api), ['2 sự cố điểm phát chưa xử lý xong']);
  assert.deepEqual(await todo(owner), ['1 sự cố điểm phát chưa xử lý xong']);
  assert.deepEqual(await todo(other.api), []);
  await ap('Cổng chợ', `reported_online = true, down_since = NULL`);
  await ap('Sảnh', `last_seen_at = now()`);
  await watch();
  assert.deepEqual(await list(t.api), []);
  const [i] = await list(owner, 'done');
  const full = (await owner('GET', `${P}/incidents/${i.id}`)).body;
  assert.deepEqual(full.notes.map((n) => n.text), ['Hệ thống phát hiện lỗi.', 'Đã hết lỗi, tự đóng.']);
  assert.deepEqual(full.aps.map((a) => a.down), [false]);
});

test('giao việc, ghi chú, đóng; đã đóng thì lỗi cũ không mở lại, lỗi mới thì có', async () => {
  // Lùi giờ đóng, vì trong bài kiểm thử mọi việc chỉ cách nhau vài giây.
  const earlier = () => s.db.query(`UPDATE incidents SET resolved_at = now() - interval '1 hour' WHERE status = 'done'`);
  await earlier();
  await ap('Cổng chợ', `reported_at = now(), reported_online = false, down_since = now() - interval '20 minutes'`);
  await watch();
  const [i] = await list(t.api);
  const at = `${P}/incidents/${i.id}`;
  assert.deepEqual((await t.api('GET', `${P}/incidents/people`)).body.data.map((p) => p.name).sort(), ['Kỹ thuật', 'mot-admin'].sort());
  const given = (await t.api('POST', at, { assignee_id: staff.id, note: 'Mang theo nguồn' })).body;
  assert.deepEqual([given.status, given.assignee_name, given.notes.at(-1).text], ['doing', 'Kỹ thuật', 'Giao cho Kỹ thuật. Mang theo nguồn']);
  assert.equal((await staff('GET', `${P}/incidents?mine=1`)).body.data.length, 1);
  assert.equal((await staff('GET', `${P}/incidents/summary`)).body.mine, 1);
  assert.equal((await staff('POST', at, { status: 'done', note: 'Đã thay nguồn' })).body.status, 'done');
  assert.ok((await staff('GET', `${P}/incidents/summary`)).body.seconds > 1000);
  await watch();
  assert.deepEqual(await list(t.api), [], 'lỗi đã biết không mở lại');
  await ap('Cổng chợ', `reported_online = true, down_since = NULL`);
  await watch();
  await ap('Cổng chợ', `reported_online = false, down_since = now() - interval '11 minutes'`);
  await earlier();
  await watch();
  assert.equal((await list(t.api)).length, 1);
  assert.equal((await t.api('POST', at, { status: 'open' })).status, 409);
  assert.equal((await t.api('POST', at, {})).status, 422);
});

test('mất kết nối thiết bị điều khiển thành một sự cố, không báo hai lần', async () => {
  await s.db.query(`UPDATE networks SET check_failures = 3, failing_since = now() - interval '15 minutes' WHERE id = $1`, [t.network.id]);
  await watch();
  assert.ok((await list(t.api)).some((i) => i.kind === 'network' && i.place === 'Mạng thử'));
  assert.ok(!(await t.api('GET', `${P}/attention`)).body.data.some((x) => x.kind === 'network'));
  await s.db.query('UPDATE networks SET check_failures = 0, failing_since = NULL WHERE id = $1', [t.network.id]);
  await watch();
  assert.ok(!(await list(t.api)).some((i) => i.kind === 'network'));
});

test('chủ địa điểm báo được nơi của mình, không sửa được; đơn vị khác không thấy', async () => {
  const r = await owner('POST', `${P}/incidents`, { title: 'Khách không vào được', location_id: loc.id });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal((await owner('POST', `${P}/incidents`, { title: 'x', location_id: loc2.id })).status, 422);
  assert.equal((await owner('POST', `${P}/incidents`, { title: 'x' })).status, 422);
  assert.equal((await owner('POST', `${P}/incidents/${r.body.id}`, { status: 'done' })).status, 403);
  assert.equal((await other.api('GET', `${P}/incidents/${r.body.id}`)).status, 404);
  assert.equal((await other.api('POST', `${P}/incidents/${r.body.id}`, { note: 'x' })).status, 404);
  assert.equal((await other.api('POST', `${P}/incidents`, { title: 'x', location_id: loc.id })).status, 422);
  const far = (await t.api('POST', `${P}/incidents`, { title: 'Ở bệnh viện', location_id: loc2.id })).body;
  assert.equal((await owner('GET', `${P}/incidents/${far.id}`)).status, 404);
  const outsider = (await other.api('GET', `${P}/incidents/people`)).body.data[0].id;
  assert.equal((await t.api('POST', `${P}/incidents/${far.id}`, { assignee_id: outsider })).status, 422);
  await watch();
  assert.ok((await list(t.api)).some((i) => i.id === r.body.id), 'sự cố tự báo không tự đóng');
});

test('nhiều chiến dịch cùng lúc: chạy, dừng, đổi ngày; chiến dịch lỗi được nêu lý do', async () => {
  const c = (await t.api('POST', `${P}/creatives`, { name: 'Trang', document: { blocks: [{ type: 'connect' }] } })).body;
  await t.api('POST', `${P}/creatives/${c.id}/approve`);
  const make = async (name, creatives) => (await t.api('POST', `${P}/campaigns`, { name, starts_on: day(-1), ends_on: day(2), creatives })).body.id;
  const ids = [await make('Một', [{ creative_id: c.id }]), await make('Hai', [{ creative_id: c.id }])];
  const theirs = (await other.api('POST', `${P}/creatives`, { name: 'X', document: { blocks: [{ type: 'connect' }] } })).body;
  const alien = (await other.api('POST', `${P}/campaigns`, { name: 'Của đơn vị hai', starts_on: day(-1), ends_on: day(2), creatives: [{ creative_id: theirs.id }] })).body.id;
  assert.ok(alien);
  const bulk = (body, api = t.api) => api('POST', `${P}/campaigns/bulk`, body);
  const started = (await bulk({ ids: [...ids, alien], action: 'start' })).body;
  assert.deepEqual([started.done, started.failed.map((f) => f.name)], [2, ['Chiến dịch đã xóa']]);
  assert.equal((await bulk({ ids, action: 'extend' })).status, 422);
  assert.equal((await bulk({ ids, action: 'extend', ends_on: day(-1) })).body.failed.length, 2);
  assert.equal((await bulk({ ids, action: 'extend', ends_on: day(30) })).body.done, 2);
  assert.equal((await t.api('GET', `${P}/campaigns/${ids[0]}`)).body.ends_on.slice(0, 10), day(30));
  assert.equal((await bulk({ ids, action: 'pause' })).body.done, 2);
  assert.equal((await bulk({ ids, action: 'pause' }, owner)).status, 403);
});

test('tìm nhanh theo quyền, không lộ đơn vị khác', async () => {
  const find = async (q, api = t.api) => (await api('GET', `${P}/search?q=${encodeURIComponent(q)}`));
  assert.deepEqual((await find('chợ')).body.data.map((r) => [r.type, r.name]), [['location', 'Chợ'], ['ap', 'Cổng chợ']]);
  assert.deepEqual((await find('02-aa-00-00-00-02')).body.data.map((r) => r.name), ['Sảnh']);
  assert.deepEqual((await find('Một')).body.data.map((r) => r.type), ['campaign']);
  assert.deepEqual((await find('Một', staff)).body.data, []);
  assert.deepEqual((await find('chợ', other.api)).body.data, []);
  assert.equal((await find('chợ', owner)).status, 403);
  assert.equal((await find('c')).status, 422);
  assert.deepEqual((await find('%%')).body.data, []);
});
