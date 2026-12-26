import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { start } from './helpers.mjs';

const RADIUS = 21912;
const PHONE = 'A2:8F:4F:10:27:5C';
const AP = '02:AB:00:00:00:01';
const env = { DEVICE_ALLOW_PRIVATE: '1', RADIUS_PORT: String(RADIUS) };
let s, t;
const wait = async (fn) => { for (let i = 0; i < 150; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } assert.fail('chờ quá lâu'); };
const network = async (vendor, config = {}) => { const r = await t.api('POST', '/api/v1/networks', { name: `Mạng ${vendor}`, vendor, config, session_defaults: {} }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body; };
const withAp = async (n, mac) => (await t.api('POST', '/api/v1/access-points', { name: `AP ${mac}`, mac_lan: mac, new_location: { ward: 'Phường Tân An', name: `Nơi ${mac}`, network_id: n.id } })).body;
const radius = (secret, attrs, type, port) => spawnSync('radclient', ['-x', '-r', '1', '-t', '2', `127.0.0.1:${port}`, type, secret], { input: Object.entries(attrs).map(([k, v]) => `${k} = "${v}"`).join('\n'), encoding: 'utf8' }).stdout;
const connect = async (n, query) => {
  const open = (await s.call('POST', '/portal/v1/sessions', { body: { network_key: n.network_key, query } })).body;
  return s.call('POST', `/portal/v1/sessions/${open.session_token}/auth`, { body: { method: 'click' } });
};

before(async () => { s = await start({ port: 18121, env }); t = await s.tenant('sansang'); });
after(() => s?.stop());

test('mọi hãng đều chạy thử được trọn đường, không ghi vào báo cáo', async () => {
  const { data } = (await t.api('GET', '/api/v1/adapters')).body;
  const configs = { mikrotik: { via: 'radius' }, ruckus: { kind: 'unleashed' }, simulator: { behavior: 'ok' } };
  let i = 0x10;
  for (const a of data.filter((x) => !['unifi', 'omada'].includes(x.id))) {
    const n = await network(a.id, configs[a.id]);
    await withAp(n, `02:AB:00:00:01:${(i++).toString(16)}`.toUpperCase());
    const { steps } = (await t.api('POST', `/api/v1/networks/${n.id}/dry-run`)).body;
    assert.deepEqual(steps.filter((x) => x.level === 'bad'), [], a.id);
    assert.equal(steps.at(-1).level, 'ok', `${a.id}: ${JSON.stringify(steps)}`);
  }
  assert.equal((await s.db.query('SELECT count(*)::int AS n FROM events')).rows[0].n, 0);
  const bare = await network('wifidog');
  assert.ok((await t.api('POST', `/api/v1/networks/${bare.id}/dry-run`)).body.steps.some((x) => x.level === 'bad' && /Chưa khai báo AP/.test(x.text)));
});

test('trang sẵn sàng nêu đúng điều còn thiếu, đơn vị khác không thấy', async () => {
  const r = (await t.api('GET', '/api/v1/readiness')).body;
  assert.equal(r.server.find((x) => x.name === 'RADIUS').level, 'ok');
  assert.equal(r.server.find((x) => x.name === 'SMS, Zalo').level, 'warn');
  assert.equal(r.server.find((x) => /HTTP cho AP/.test(x.name)).level, 'ok');
  assert.ok(r.networks.length > 10 && r.networks.every((n) => n.steps.length > 3));
  const other = await s.tenant('sansang2');
  assert.deepEqual((await other.api('GET', '/api/v1/readiness')).body.networks.map((n) => n.name), ['Mạng thử']);
  assert.equal((await other.api('POST', `/api/v1/networks/${r.networks[0].id}/dry-run`)).status, 404);
});

test('Grandstream: đưa khách về đúng AP kèm tài khoản RADIUS, ghi lại dung lượng thiết bị báo', async () => {
  const n = await network('grandstream');
  const { secret } = (await t.api('GET', `/api/v1/networks/${n.id}/setup-guide`)).body.radius;
  const q = { login_url: 'http://192.168.1.2:8080/gwn_login', ap_mac: AP, client_mac: PHONE, orig_url: 'http://example.com/', ssid: 'K' };
  const u = new URL((await connect(n, q)).body.url);
  assert.equal(u.origin + u.pathname, 'http://192.168.1.2:8080/gwn_login');
  assert.match(u.searchParams.get('redirect'), /wifi=connected$/);
  assert.equal((await connect(n, { ...q, login_url: 'http://evil.vn/gwn_login' })).status, 503);
  const who = { 'User-Name': u.searchParams.get('username'), 'Calling-Station-Id': PHONE };
  assert.match(radius(secret, { ...who, 'User-Password': u.searchParams.get('password') }, 'auth', RADIUS), /Access-Accept/);
  const acct = (x) => radius(secret, { ...who, 'Acct-Session-Id': 'abc', ...x }, 'acct', RADIUS + 1);
  assert.match(acct({ 'Acct-Status-Type': 'Start' }), /Accounting-Response/);
  acct({ 'Acct-Status-Type': 'Interim-Update', 'Acct-Session-Time': 60, 'Acct-Input-Octets': 1000, 'Acct-Output-Octets': 5000 });
  acct({ 'Acct-Status-Type': 'Stop', 'Acct-Session-Time': 120, 'Acct-Input-Octets': 2000, 'Acct-Output-Octets': 9000, 'Acct-Output-Gigawords': 1 });
  assert.doesNotMatch(spawnSync('radclient', ['-x', '-r', '1', '-t', '1', `127.0.0.1:${RADIUS + 1}`, 'acct', 'khoa-sai'], { input: `User-Name = "${who['User-Name']}"\nAcct-Status-Type = Stop\nAcct-Session-Id = "gia"`, encoding: 'utf8' }).stdout, /Accounting-Response/);
  const rows = await wait(async () => { const r = (await s.db.query('SELECT * FROM device_sessions WHERE network_id = $1', [n.id])).rows; return r.some((x) => x.ended) && r; });
  assert.equal(rows.length, 1, 'gói sai khóa không được ghi');
  assert.deepEqual([Number(rows[0].bytes_down), Number(rows[0].bytes_up)], [2 ** 32 + 9000, 2000]);
  assert.ok(!JSON.stringify(rows).includes(PHONE));
  const steps = (await t.api('GET', '/api/v1/readiness')).body.networks.find((x) => x.id === n.id).steps;
  assert.match(steps.find((x) => x.name === 'Thiết bị thật').text, /1 phiên, 4,3 GB/);
});

test('WiFiDog: AP báo sống thì biết đang hoạt động, im lặng thì báo mất; nhớ qua lần khởi động lại', async () => {
  const n = await network('ruijie-cloud');
  const ap = await withAp(n, AP);
  const get = async () => (await s.db.query('SELECT * FROM access_points WHERE id = $1', [ap.id])).rows[0];
  // AP gửi tên thay cho MAC: nhận ra được vì mạng chỉ có một AP.
  await s.call('GET', `/wifidog/${n.network_key}/ping?gw_id=default`);
  await wait(async () => (await get()).reported_online);
  const u = new URL((await connect(n, { gw_id: 'default', gw_address: '192.168.1.5', gw_port: '2060', mac: PHONE, apmac: AP })).body.url);
  const auth = (x) => s.call('GET', `/wifidog/${n.network_key}/auth/?mac=${PHONE}&token=${u.searchParams.get('token')}&${x}`);
  assert.match(String((await auth('stage=login')).body), /Auth: 1/);
  await auth('stage=counters&incoming=700&outgoing=300');
  await wait(async () => (await s.db.query('SELECT 1 FROM device_sessions WHERE network_id = $1 AND bytes_down = 700 AND bytes_up = 300', [n.id])).rowCount);

  await s.stop();
  s = await start({ port: 18121, env, reset: false });
  const token = (await s.login('sansang-admin')).token;
  assert.match((await s.as(token)('POST', `/api/v1/networks/${n.id}/verify`)).body.message, /Đang hoạt động/);

  Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL, MASTER_KEY: Buffer.alloc(32, 7).toString('base64'), PUBLIC_URL: s.base });
  const { markSilent } = await import('../dist/device-log.js');
  await s.db.query(`UPDATE access_points SET pinged_at = now() - interval '20 minutes', last_seen_at = now() - interval '20 minutes' WHERE id = $1`, [ap.id]);
  await markSilent(60);
  assert.equal((await get()).reported_online, true, 'máy chủ vừa chạy thì chưa kết luận');
  await markSilent(3600);
  assert.equal((await get()).reported_online, false);
  assert.ok((await get()).down_since);
  await s.call('GET', `/wifidog/${n.network_key}/ping?gw_id=${AP}`);
  await wait(async () => (await get()).reported_online);
  assert.equal((await get()).down_since, null);
  await (await import('../dist/db.js')).pool.end();
});

test('API Ruijie Cloud: đăng nhập lại khi mã hết hạn, chọn đúng dự án, bỏ thiết bị không phải AP', async () => {
  const { ruijieCloud, wifidog } = await import('../dist/adapters/ruijie-cloud.js');
  const { ruijieDevices } = await import('../dist/adapters/ruijie-api.js');
  assert.deepEqual([ruijieCloud.monitored({}), ruijieCloud.monitored({ app_id: 'a', app_secret: 'b' }), wifidog.devices], [false, true, undefined]);
  const signal = AbortSignal.timeout(5000);
  let logins = 0, valid = '';
  const call = async (url, o) => {
    const u = new URL(url);
    assert.equal(u.host, 'cloud-as.ruijienetworks.com');
    const body = (() => {
      if (u.pathname.endsWith('/access_token')) return o.json.secret === 'dung' ? { code: 0, accessToken: (valid = `t${++logins}`) } : { code: 1, msg: 'invalid secret' };
      if (u.searchParams.get('access_token') !== valid) return { code: 4, msg: 'token expired' };
      if (u.pathname.endsWith('/group/single/tree')) return { code: 0, groups: { type: 'ROOT', subGroups: [{ type: 'BUILDING', name: 'Quán A', groupId: 11 }, { type: 'LOCATION', subGroups: [{ type: 'BUILDING', name: 'Quán B', groupId: 12 }] }] } };
      assert.equal(u.searchParams.get('group_id'), '12');
      return { code: 0, deviceList: [{ serialNumber: 'S1', aliasName: 'Sảnh', mac: '02ab.0000.0009', productType: 'EAP', productClass: 'AP720-L', localIp: '10.0.0.2', onlineStatus: 'ON' }, { serialNumber: 'S2', mac: '02ab.0000.000a', productType: 'EAP', onlineStatus: 'OFF' }, { serialNumber: 'S3', mac: '02ab.0000.000b', productType: 'SWITCH' }] };
    })();
    return { status: 200, headers: {}, body };
  };
  const cfg = { app_id: 'a', app_secret: 'dung', project: 'quán b' };
  assert.deepEqual((await ruijieDevices(cfg, signal, call)).map((d) => [d.mac, d.name, d.online]), [['02:AB:00:00:00:09', 'Sảnh', true], ['02:AB:00:00:00:0A', 'S2', false]]);
  valid = 'het-han';
  assert.equal((await ruijieDevices(cfg, signal, call)).length, 2);
  assert.equal(logins, 2);
  await assert.rejects(ruijieDevices({ ...cfg, project: '' }, signal, call), /Quán A, Quán B/);
  await assert.rejects(ruijieDevices({ ...cfg, app_secret: 'sai' }, signal, call), /invalid secret/);
  await assert.rejects(ruijieDevices({}, signal, call), /App ID/);
});
