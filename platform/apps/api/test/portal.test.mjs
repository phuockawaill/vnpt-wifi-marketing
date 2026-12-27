import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { start } from './helpers.mjs';

const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
let s, t, loc;
before(async () => {
  s = await start({ port: 5602 });
  t = await s.tenant('portal');
  loc = (await t.api('POST', '/api/v1/locations', { name: 'UBND phường', network_id: t.network.id, landing_url: 'https://daklak.gov.vn/', session_overrides: { duration_min: 30 } })).body;
  await t.api('POST', '/api/v1/access-points', { location_id: loc.id, name: 'Sảnh', mac_lan: '02:DD:00:00:00:01' });
});
after(() => s?.stop());

const open = (key, query, headers = {}) => s.call('POST', '/portal/v1/sessions', { body: { network_key: key, query }, headers: { 'User-Agent': PHONE, ...headers } });
const connect = (token) => s.call('POST', `/portal/v1/sessions/${token}/auth`, { body: { method: 'click' } });
const mac = (i) => `02:00:00:00:00:${i.toString(16).padStart(2, '0')}`;
const overview = async (extra = '') => (await t.api('GET', `/api/v1/reports/overview?from=${today}&to=${today}${extra}`)).body;

test('khách kết nối trọn luồng; bấm nhiều lần chỉ tính một lượt; số liệu khớp', async () => {
  const q = { client_mac: mac(1), ap_mac: '02-dd-00-00-00-01', url: 'http://example.com/' };
  const o = await open(t.network.network_key, q);
  assert.equal(o.body.location_name, 'UBND phường');
  assert.equal(o.body.duration_min, 30, 'địa điểm ghi đè thời gian phiên');
  await s.call('POST', `/portal/v1/sessions/${o.body.session_token}/events`, { body: { type: 'impression', load_ms: 420.4 } });
  const r = await connect(o.body.session_token);
  assert.deepEqual(r.body, { mode: 'done', redirect_url: 'https://daklak.gov.vn/' });
  await connect(o.body.session_token);
  const o2 = await open(t.network.network_key, { ...q, client_mac: mac(2) });
  await connect(o2.body.session_token);
  await wait(1300);
  const { current, locations, os, series } = await overview();
  assert.deepEqual([current.opens, current.impressions, current.connections, current.devices, current.new_devices, current.load_ms], [2, 1, 2, 2, 2, 420]);
  assert.deepEqual(locations, [{ name: 'UBND phường', connections: 2, errors: 0 }]);
  assert.deepEqual(os, [{ name: 'iOS', connections: 2 }]);
  assert.equal(series.length, 24);
  assert.equal(series.reduce((n, x) => n + x.connections, 0), 2);
  assert.ok((await t.api('GET', '/api/v1/access-points')).body.data[0].last_seen_at);
});

test('MAC của khách không lưu dạng rõ', async () => {
  const rows = (await s.db.query('SELECT e::text AS t FROM events e UNION ALL SELECT d::text FROM devices d')).rows;
  assert.ok(rows.length > 3);
  assert.ok(!rows.some((r) => /02:?00:?00:?00:?00:?0[12]/i.test(r.t)));
});

test('AP chưa khai báo vẫn kết nối được bằng cấu hình mặc định', async () => {
  const o = await open(t.network.network_key, { client_mac: mac(3), ap_mac: '02:EE:00:00:00:99', url: 'javascript:alert(1)' });
  assert.equal(o.body.location_name, 'Đơn vị portal');
  assert.equal(o.body.duration_min, 60);
  assert.deepEqual((await connect(o.body.session_token)).body, { mode: 'done', redirect_url: null });
});

test('mã phiên bị sửa hoặc bịa thì bị từ chối', async () => {
  const { session_token: tok } = (await open(t.network.network_key, { client_mac: mac(4) })).body;
  const bad = (tok[40] === 'A' ? 'B' : 'A');
  assert.equal((await connect(tok.slice(0, 40) + bad + tok.slice(41))).status, 410);
  assert.equal((await connect('abc')).status, 410);
  assert.equal((await open('khong-co', {})).status, 404);
});

test('thiết bị lỗi hoặc không trả lời: báo khách thử lại, ghi auth_error, không treo', async () => {
  const set = (behavior) => t.api('PATCH', `/api/v1/networks/${t.network.id}`, { name: 'Mạng thử', config: { behavior }, session_defaults: {} });
  await set('fail');
  const o = await open(t.network.network_key, { client_mac: mac(5) });
  const r = await connect(o.body.session_token);
  assert.deepEqual([r.status, r.body.code], [503, 'CONTROLLER_UNAVAILABLE']);
  await set('timeout');
  const began = Date.now();
  assert.equal((await connect(o.body.session_token)).status, 503);
  assert.ok(Date.now() - began < 7000, 'chờ 3 giây, thử lại 1 lần');
  await set('ok');
  assert.equal((await connect(o.body.session_token)).status, 200, 'sửa cấu hình có hiệu lực ngay');
  await wait(1300);
  assert.equal((await overview()).current.errors, 2);
});

test('Ruijie Cloud: trọn luồng WiFiDog, mã gắn với MAC và mạng, hết hạn hay hết dung lượng thì bị ngắt', async () => {
  const n = (await t.api('POST', '/api/v1/networks', { name: 'Ruijie', vendor: 'ruijie-cloud', config: {}, session_defaults: { duration_min: 60, quota_mb: 10 } })).body;
  const l = (await t.api('POST', '/api/v1/locations', { name: 'Quán', network_id: n.id })).body;
  await t.api('POST', '/api/v1/access-points', { location_id: l.id, name: 'AP720', mac_lan: '70:85:C4:D2:3E:6F' });
  assert.match(n.portal_url, /\/wifidog\//);
  const base = `/wifidog/${n.network_key}`;
  const verify = async () => (await t.api('POST', `/api/v1/networks/${n.id}/verify`)).body;
  assert.equal((await verify()).ok, false);
  assert.equal((await s.call('GET', `${base}/ping/?gw_id=G1&sys_uptime=9`)).body.toString(), 'Pong');
  assert.match((await verify()).message, /đã liên lạc được/);

  // Tham số lấy theo nhật ký truy cập của một thiết bị Ruijie thật.
  const from = 'gw_id=G1RP6TP081524&gw_sn=G1RP6TP081524&gw_address=1.2.3.4&gw_port=2060&ip=192.168.200.29&mac=a2:8f:4f:10:27:5c&apmac=7085.c4d2.3e6f&ssid=Ruijie&url=http%3A%2F%2Fexample.com%2F&vlanid=1';
  const login = await s.call('GET', `${base}//login/?${from}`);
  assert.equal(login.status, 302);
  assert.equal(login.headers.get('location'), `/p/${n.network_key}?${from}`);
  assert.match((await verify()).message, /chưa hỏi xác nhận/);

  const query = Object.fromEntries(new URLSearchParams(from));
  const o = await open(n.network_key, query);
  assert.equal(o.body.location_name, 'Quán', 'nhận ra AP dù MAC viết kiểu có dấu chấm');
  const r = (await connect(o.body.session_token)).body;
  assert.equal(r.mode, 'browser_get');
  assert.match(r.url, /^http:\/\/1\.2\.3\.4:2060\/wifidog\/auth\?token=[\w-]{32}$/);
  const token = r.url.split('token=')[1];

  const ask = async (more, key = n.network_key) => (await s.call('GET', `/wifidog/${key}/auth/?${new URLSearchParams({ stage: 'login', gw_id: 'G1', ip: '192.168.200.29', mac: 'a2:8f:4f:10:27:5c', token, incoming: 0, outgoing: 0, ...more })}`)).body.toString().trim();
  assert.equal(await ask({}), 'Auth: 1');
  assert.equal((await verify()).ok, true);
  assert.equal(await ask({ stage: 'counters', incoming: 4_000_000, outgoing: 5_000_000 }), 'Auth: 1');
  assert.equal(await ask({ stage: 'counters', incoming: 6_000_000, outgoing: 5_000_000 }), 'Auth: 0', 'quá 10 MB');
  assert.equal(await ask({ mac: 'a2:8f:4f:10:27:5d' }), 'Auth: 0', 'máy khác dùng lại mã');
  assert.equal(await ask({}, t.network.network_key), 'Auth: 0', 'mạng khác');
  assert.equal(await ask({ token: (token[0] === 'z' ? 'y' : 'z') + token.slice(1) }), 'Auth: 0', 'tự sửa hạn dùng');
  assert.equal(await ask({ token: '' }), 'Auth: 0');

  // Địa chỉ thiết bị không phải IP, hoặc mở thẳng trang chào: không chuyển khách đi đâu cả.
  for (const q of [{ ...query, gw_address: 'evil.example' }, {}]) {
    assert.equal((await connect((await open(n.network_key, q)).body.session_token)).status, 503);
  }
  assert.match((await s.call('GET', `${base}/portal/?gw_id=G1`)).headers.get('location'), /wifi=connected$/);
  const guide = (await t.api('GET', `/api/v1/networks/${n.id}/setup-guide`)).body;
  assert.ok(guide.steps.some((x) => x.includes(n.portal_url)));
});

test('mã WiFiDog hết hạn đúng thời gian phiên', async () => {
  process.env.DATABASE_URL ??= process.env.TEST_DATABASE_URL;
  process.env.MASTER_KEY ??= Buffer.alloc(32, 7).toString('base64');
  process.env.PUBLIC_URL ??= 'http://127.0.0.1';
  const { issueToken, tokenAllows } = await import('../dist/adapters/ruijie-cloud.js');
  const at = 1_800_000_000_000, m = '02:00:00:00:00:01';
  const k = issueToken('mang', m, 30, 0, at);
  assert.equal(tokenAllows('mang', m, k, 9e12, at + 29 * 60_000), true);
  assert.equal(tokenAllows('mang', m, k, 0, at + 30 * 60_000), false);
});

test('một thiết bị bị giới hạn 30 yêu cầu mỗi phút, thiết bị khác cùng IP thì không', async () => {
  let last;
  for (let i = 0; i < 31; i++) last = await open(t.network.network_key, { client_mac: mac(6) });
  assert.equal(last.status, 429);
  assert.ok(last.headers.get('retry-after'));
  assert.equal((await open(t.network.network_key, { client_mac: mac(7) })).status, 200);
});

test('trang chào chỉ cần một lượt tải, mã chạy trong trang khớp chính sách bảo mật', async () => {
  const page = await s.call('GET', `/p/${t.network.network_key}`), html = page.body.toString(), csp = page.headers.get('content-security-policy');
  assert.doesNotMatch(html, /<(script|link)[^>]+\/static\//);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 2);
  for (const x of scripts) assert.ok(csp.includes(`'sha256-${createHash('sha256').update(x).digest('base64')}'`));
  assert.doesNotMatch(csp, /script-src[^;]*unsafe/);
});

test('CSDL ngừng: khách vẫn vào mạng từ bộ nhớ đệm, sự kiện được giữ lại và ghi sau', async () => {
  // Mô phỏng mất CSDL bằng cách cấm ứng dụng đăng nhập và ngắt các kết nối đang mở.
  const admin = process.env.TEST_SUPERUSER_URL;
  if (!admin) return assert.fail('Đặt TEST_SUPERUSER_URL để chạy bài này');
  const psql = (sql) => assert.equal(spawnSync('psql', [admin, '-qc', sql]).status, 0);
  await t.api('PATCH', `/api/v1/networks/${t.network.id}`, { name: 'Mạng thử', config: { behavior: 'ok' }, session_defaults: {} });
  await open(t.network.network_key, { client_mac: mac(8), ap_mac: '02:DD:00:00:00:01' }); // nạp lại bộ nhớ đệm
  await wait(1300);
  const before = (await overview()).current.connections;
  const pid = (await s.db.query('SELECT pg_backend_pid() AS p')).rows[0].p;
  psql('ALTER ROLE wifi NOLOGIN');
  try {
    psql(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'wifi' AND pid <> ${pid}`);
    await wait(200);
    assert.notEqual((await fetch(`${s.base}/healthz`)).status, 200);
    const o = await open(t.network.network_key, { client_mac: mac(9), ap_mac: '02:DD:00:00:00:01' });
    assert.equal(o.body.location_name, 'UBND phường');
    assert.equal((await connect(o.body.session_token)).status, 200);
    await wait(1500);
  } finally {
    psql('ALTER ROLE wifi LOGIN');
  }
  await wait(2500);
  assert.equal((await overview()).current.connections, before + 1);
});
