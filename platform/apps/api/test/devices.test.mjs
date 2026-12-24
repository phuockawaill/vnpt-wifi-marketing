import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { start } from './helpers.mjs';

// Thiết bị giả lập viết theo tài liệu công khai của từng hãng, không phải máy thật.
const RADIUS = 21812;
const PHONE = 'A2:8F:4F:10:27:5C';
let s, t, port, tls;
const seen = [];
let broken = false;
const users = new Map();
const json = (res, status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
async function device(req, res) {
  let raw = '';
  for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : null;
  const u = new URL(req.url, 'http://x');
  const p = decodeURIComponent(u.pathname);
  seen.push({ method: req.method, path: p, query: u.searchParams, body, headers: req.headers });
  if (broken) return json(res, 500, {});
  // UniFi
  const uni = '/proxy/network/integration/v1';
  if (p.startsWith(uni)) {
    if (req.headers['x-api-key'] !== 'khoa-unifi') return json(res, 401, {});
    if (p === `${uni}/info`) return json(res, 200, { applicationVersion: '9.4.17' });
    if (p === `${uni}/sites`) return json(res, 200, { data: [{ id: 's1', internalReference: 'default', name: 'Default' }, { id: 's2', internalReference: 'x1', name: 'Chi nhánh' }] });
    if (p === `${uni}/sites/s1/clients`) return json(res, 200, { data: u.searchParams.get('filter') === `macAddress.eq('${PHONE.toLowerCase()}')` ? [{ id: 'c1' }] : [] });
    if (p === `${uni}/sites/s1/clients/c1/actions`) return json(res, 200, {});
    if (p === `${uni}/sites/s1/devices`) return json(res, 200, { data: [{ macAddress: '02:00:00:00:0a:01', name: 'Sảnh', model: 'U6', ipAddress: '10.0.0.2', state: 'ONLINE' }, { macAddress: '02:00:00:00:0a:02', name: 'Kho', model: 'U6', state: 'OFFLINE' }] });
  }
  // Omada
  if (p === '/cid/api/v2/hotspot/login') return body.password === 'mk' ? json(res, 200, { errorCode: 0, result: { token: 'tok' } }, { 'Set-Cookie': 'TPOMADA_SESSIONID=abc; Path=/' }) : json(res, 200, { errorCode: -30109, msg: 'Invalid username or password.' });
  if (p === '/cid/api/v2/hotspot/extPortal/auth') return json(res, 200, { errorCode: req.headers['csrf-token'] === 'tok' && req.headers.cookie === 'TPOMADA_SESSIONID=abc' ? 0 : -1 });
  // MikroTik
  if (p.startsWith('/rest/')) {
    if (req.headers.authorization !== `Basic ${Buffer.from('wm:mk').toString('base64')}`) return json(res, 401, { error: 401 });
    if (p === '/rest/system/resource') return json(res, 200, { 'board-name': 'hEX', version: '7.20' });
    if (p === '/rest/ip/hotspot') return json(res, 200, [{ '.id': '*1', disabled: 'false' }]);
    if (p === '/rest/ip/hotspot/user' && req.method === 'GET') return json(res, 200, [...users.values()].filter((x) => x.name === u.searchParams.get('name')));
    if (p === '/rest/ip/hotspot/user') { users.set(body.name, { ...body, '.id': '*A' }); return json(res, 201, body); }
    if (req.method === 'DELETE') { users.clear(); res.writeHead(204); return res.end(); }
  }
  json(res, 404, {});
}
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
const plain = http.createServer(device);
let secure;

const defaults = { duration_min: 45, down_kbps: 4000, up_kbps: 1000, quota_mb: 500, returning_days: 0 };
const network = async (vendor, config = {}) => {
  const r = await t.api('POST', '/api/v1/networks', { name: vendor, vendor, config, session_defaults: defaults });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
};
const connect = async (n, query) => {
  const open = await s.call('POST', '/portal/v1/sessions', { body: { network_key: n.network_key, query } });
  assert.ok(open.status < 300, JSON.stringify(open.body));
  return s.call('POST', `/portal/v1/sessions/${open.body.session_token}/auth`, { body: { method: 'click' } });
};
const verify = async (n) => (await t.api('POST', `/api/v1/networks/${n.id}/verify`)).body;
const guide = async (n) => (await t.api('GET', `/api/v1/networks/${n.id}/setup-guide`)).body;
/** Đóng vai thiết bị hỏi RADIUS bằng chương trình radclient của FreeRADIUS. */
function radius(secret, attrs, { type = 'auth', p = RADIUS } = {}) {
  const r = spawnSync('radclient', ['-x', '-r', '1', '-t', '2', `127.0.0.1:${p}`, type, secret], { input: Object.entries(attrs).map(([k, v]) => `${k} = "${v}"`).join('\n'), encoding: 'utf8' });
  return r.stdout + r.stderr;
}

before(async () => {
  port = await listen(plain);
  const dir = mkdtempSync(path.join(tmpdir(), 'cert-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${dir}/k`, '-out', `${dir}/c`, '-days', '2', '-subj', '/CN=unifi'], { stdio: 'ignore' });
  secure = https.createServer({ key: readFileSync(`${dir}/k`), cert: readFileSync(`${dir}/c`) }, device);
  tls = await listen(secure);
  s = await start({ port: 18097, env: { DEVICE_ALLOW_PRIVATE: '1', RADIUS_PORT: String(RADIUS) } });
  t = await s.tenant('thietbi');
});
after(async () => { await s?.stop(); plain.close(); secure?.close(); });

test('danh sách hãng ghi rõ mức độ đã thử', async () => {
  const { data } = (await t.api('GET', '/api/v1/adapters')).body;
  assert.ok(data.length >= 12);
  assert.ok(data.every((a) => ['device', 'partial', 'simulated'].includes(a.tested) && a.limits));
  assert.deepEqual(data.filter((a) => a.tested !== 'simulated').map((a) => a.id), ['ruijie-cloud']);
});

test('UniFi: chứng chỉ tự ký phải khớp dấu vân tay, mở mạng, lấy AP, theo dõi', async () => {
  const cfg = { via: 'direct', url: `https://127.0.0.1:${tls}`, api_key: 'khoa-unifi' };
  const n = await network('unifi', cfg);
  seen.length = 0;
  const no = await verify(n);
  assert.equal(no.ok, false);
  const finger = /([0-9A-F]{2}:){31}[0-9A-F]{2}/.exec(no.message)?.[0];
  assert.ok(finger, no.message);
  assert.equal(seen.length, 0, 'khóa API không được gửi khi chưa tin chứng chỉ');
  const patch = (config) => t.api('PATCH', `/api/v1/networks/${n.id}`, { name: 'unifi', config, session_defaults: defaults });
  assert.equal((await patch({ ...cfg, api_key: '', fingerprint: finger })).status, 200);
  assert.match((await verify(n)).message, /9\.4\.17, 2 thiết bị, 1 đang/);
  // Đổi địa chỉ thì không dùng lại khóa đã lưu.
  const moved = await patch({ ...cfg, api_key: '', url: 'https://127.0.0.2' });
  assert.equal(moved.status, 422);
  assert.match(JSON.stringify(moved.body), /nhập lại/);

  const r = await connect(n, { id: PHONE.toLowerCase(), ap: '02:00:00:00:0a:01', ssid: 'Khach', url: 'http://example.com/', t: '1' });
  assert.equal(r.body.mode, 'done', JSON.stringify(r.body));
  assert.deepEqual(seen.at(-1).body, { action: 'AUTHORIZE_GUEST_ACCESS', timeLimitMinutes: 45, rxRateLimitKbps: 4000, txRateLimitKbps: 1000, dataUsageLimitMBytes: 500 });
  assert.equal((await connect(n, { id: '02:00:00:00:00:99', ap: '' })).status, 503);

  const l = (await t.api('POST', '/api/v1/locations', { name: 'Trụ sở', network_id: n.id, category: 'other' })).body;
  const { data } = (await t.api('GET', `/api/v1/networks/${n.id}/devices`)).body;
  assert.deepEqual(data.map((d) => [d.name, d.online, d.declared]), [['Sảnh', true, false], ['Kho', false, false]]);
  assert.deepEqual((await t.api('POST', '/api/v1/access-points/from-devices', { location_id: l.id, devices: data })).body, { imported: 2, skipped: 0 });
  assert.deepEqual((await t.api('POST', '/api/v1/access-points/from-devices', { location_id: l.id, devices: data })).body, { imported: 0, skipped: 2 });
  assert.ok((await t.api('GET', `/api/v1/networks/${n.id}/devices`)).body.data.every((d) => d.declared));

  Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL, MASTER_KEY: Buffer.alloc(32, 7).toString('base64'), PUBLIC_URL: s.base, DEVICE_ALLOW_PRIVATE: '1' });
  const { checkNetwork } = await import('../dist/health.js');
  const row = async () => (await s.db.query('SELECT * FROM networks WHERE id = $1', [n.id])).rows[0];
  await checkNetwork(await row());
  const aps = (await t.api('GET', `/api/v1/access-points?location_id=${l.id}`)).body.data;
  assert.deepEqual(aps.map((a) => a.reported_online).sort(), [false, true]);
  broken = true;
  const warned = async () => (await t.api('GET', '/api/v1/attention')).body.data.some((x) => x.kind === 'network');
  for (let i = 0; i < 2; i++) await checkNetwork(await row());
  assert.equal(await warned(), false);
  await checkNetwork(await row());
  assert.equal(await warned(), true);
  broken = false;
  await checkNetwork(await row());
  assert.equal(await warned(), false);
  await (await import('../dist/db.js')).pool.end();
});

test('Omada: đăng nhập operator rồi cấp quyền', async () => {
  const n = await network('omada', { url: `http://127.0.0.1:${port}`, controller_id: 'cid', version: 'new', operator: 'op', password: 'mk' });
  assert.equal((await verify(n)).ok, true);
  const r = await connect(n, { clientMac: 'A2-8F-4F-10-27-5C', apMac: '02-00-00-00-0B-01', ssidName: 'Khach', radioId: '1', site: 'S', redirectUrl: 'http://example.com/', clientIp: '10.0.0.9' });
  assert.equal(r.body.mode, 'done', JSON.stringify(r.body));
  assert.deepEqual(seen.at(-1).body, { clientMac: 'A2-8F-4F-10-27-5C', apMac: '02-00-00-00-0B-01', ssidName: 'Khach', radioId: 1, site: 'S', time: 2_700_000, authType: '4', clientIp: '10.0.0.9', originUrl: 'http://example.com/', totalTrafficLimitBytes: 500_000_000, downloadRateLimitKbps: 4000, uploadRateLimitKbps: 1000 });
  const bad = await network('omada', { url: `http://127.0.0.1:${port}`, controller_id: 'cid', version: 'old', operator: 'op', password: 'sai' });
  assert.match((await verify(bad)).message, /Invalid username/);
});

test('Meraki: chỉ chuyển khách về đúng máy chủ của Meraki', async () => {
  const n = await network('meraki');
  const q = { client_mac: PHONE, node_mac: '02:00:00:00:0c:01', base_grant_url: 'https://n1.network-auth.com/splash/grant', user_continue_url: 'http://example.com/' };
  const u = new URL((await connect(n, q)).body.url);
  assert.equal(u.host, 'n1.network-auth.com');
  assert.equal(u.searchParams.get('duration'), '2700');
  assert.match(u.searchParams.get('continue_url'), /wifi=connected$/);
  for (const base_grant_url of ['https://n1.network-auth.com.evil.vn/x', 'http://n1.network-auth.com/x', 'https://evil.vn/?network-auth.com']) assert.equal((await connect(n, { ...q, base_grant_url })).status, 503);
});

test('MikroTik: tạo tài khoản qua API, file login.html, và qua RADIUS', async () => {
  const from = { mac: PHONE, ip: '10.5.50.9', login: 'http://10.5.50.1/login', dst: 'http://example.com/', ap: '02:00:00:00:0D:01' };
  const a = await network('mikrotik', { via: 'api', url: `http://127.0.0.1:${port}`, user: 'wm', password: 'mk', ap_mac: '02:00:00:00:0D:01' });
  assert.match((await verify(a)).message, /hEX, RouterOS 7\.20/);
  for (let i = 0; i < 2; i++) {
    const u = new URL((await connect(a, from)).body.url);
    const made = users.get(u.searchParams.get('username'));
    assert.equal(u.origin + u.pathname, 'http://10.5.50.1/login');
    assert.equal(made.password, u.searchParams.get('password'));
    assert.deepEqual([made['limit-uptime'], made['limit-bytes-total'], made['mac-address']], ['45m', '500000000', PHONE]);
  }
  assert.equal(users.size, 1);
  assert.equal((await connect(a, { ...from, login: 'http://evil.vn/login' })).status, 503);
  const g = await guide(a);
  assert.equal(g.radius, null);
  assert.match(g.files[0].content, /value="02:00:00:00:0D:01"/);
  assert.match(g.files[0].content, /\$\(link-login-only\)/);

  const r = await network('mikrotik', { via: 'radius' });
  const { secret } = (await guide(r)).radius;
  const u = new URL((await connect(r, from)).body.url);
  assert.match((await verify(r)).message, /chưa hỏi RADIUS/);
  const who = { 'User-Name': u.searchParams.get('username'), 'Calling-Station-Id': PHONE, 'NAS-Identifier': 'hEX', 'Message-Authenticator': '0x00' };
  const ok = radius(secret, { ...who, 'User-Password': u.searchParams.get('password') });
  assert.match(ok, /Received Access-Accept/);
  assert.match(ok, /Session-Timeout = 2(700|69\d)/);
  assert.match(ok, /WISPr-Bandwidth-Max-Down = 4000000/);
  assert.match(ok, /WISPr-Bandwidth-Max-Up = 1000000/);
  assert.match(ok, /Mikrotik-Total-Limit = 500000000/);
  assert.match((await verify(r)).message, /Đang hoạt động/);
  assert.match(radius(secret, { ...who, 'CHAP-Password': u.searchParams.get('password') }), /Received Access-Accept/);
  assert.match(radius(secret, { ...who, 'User-Password': 'sai' }), /Received Access-Reject/);
  assert.match(radius(secret, { ...who, 'Calling-Station-Id': '02:00:00:00:00:77', 'User-Password': u.searchParams.get('password') }), /Received Access-Reject/);
  assert.match(radius('khoa-sai', { ...who, 'User-Password': u.searchParams.get('password') }), /No reply/);
  assert.match((await verify(r)).message, /khóa chung/);
  assert.match(radius(secret, { 'User-Name': who['User-Name'], 'Acct-Status-Type': 'Start', 'Acct-Session-Id': '1' }, { type: 'acct', p: RADIUS + 1 }), /Received Accounting-Response/);
});

test('Các hãng dùng RADIUS: đúng biểu mẫu đăng nhập, không gửi khách tới địa chỉ lạ', async () => {
  const challenge = '00112233445566778899aabbccddeeff';
  // Mỗi hãng một máy khách, vì mỗi máy bị giới hạn số lần thử.
  const cases = (mac) => [
    ['aruba', {}, { cmd: 'login', mac, essid: 'K', ip: '10.0.0.5', apmac: '02:00:00:00:0e:01', switchip: 'securelogin.arubanetworks.com', url: 'http://example.com/' }, 'switchip', 'https://securelogin.arubanetworks.com/cgi-bin/login', ['user', 'password']],
    ['cisco', {}, { switch_url: 'https://192.0.2.1/login.html', ap_mac: '02:00:00:00:0e:02', client_mac: mac, ssid: 'K' }, 'switch_url', 'https://192.0.2.1/login.html', ['username', 'password']],
    ['ruckus', { kind: 'unleashed' }, { sip: '10.0.0.3', uip: '10.0.0.5', client_mac: mac, mac: '02:00:00:00:0e:03', ssid: 'K' }, 'sip', 'http://10.0.0.3:9997/login', ['username', 'password']],
    ['ruckus', { kind: 'smartzone' }, { sip: '10.0.0.3', client_mac: mac }, 'sip', 'http://10.0.0.3:9997/SubscriberPortal/hotspotlogin', ['username', 'password']],
    ['cambium', {}, { ga_ssid: 'K', ga_ap_mac: '02:00:00:00:0e:04', ga_srvr: '10.0.0.4', ga_cmac: mac, ga_Qv: 'eUROBR86' }, 'ga_srvr', `http://10.0.0.4:880/cgi-bin/hotspot_login.cgi?ga_ssid=K&ga_ap_mac=02%3A00%3A00%3A00%3A0e%3A04&ga_srvr=10.0.0.4&ga_cmac=${encodeURIComponent(mac)}&ga_Qv=eUROBR86`, ['ga_user', 'ga_pass']],
    ['fortinet', {}, { login: '', post: 'https://10.0.0.1:1003/fgtauth', magic: '02050f889bc21644', usermac: mac, apmac: '02:00:00:00:0e:05', userip: '10.0.0.5' }, 'post', 'https://10.0.0.1:1003/fgtauth', ['username', 'password']],
    ['coova', { uam_secret: 'bimat' }, { res: 'notyet', uamip: '10.1.0.1', uamport: '3990', challenge, mac, called: '02-00-00-00-0E-06', userurl: 'http://example.com/' }, 'uamip', null, null],
  ];
  for (let i = 0; i < cases('').length; i++) {
    const mac = `a2:00:00:00:00:0${i}`;
    const [vendor, config, query, hostKey, url, names] = cases(mac)[i];
    const n = await network(vendor, config);
    const { secret } = (await guide(n)).radius;
    const r = (await connect(n, query)).body;
    let username, password;
    if (url) {
      assert.equal(r.post_url, url, vendor);
      [username, password] = names.map((k) => r.fields[k]);
    } else {
      const u = new URL(r.url);
      assert.equal(u.origin + u.pathname, 'http://10.1.0.1:3990/logon');
      username = u.searchParams.get('username');
      const key = createHash('md5').update(Buffer.from(challenge, 'hex')).update('bimat').digest();
      password = Buffer.from(Buffer.from(u.searchParams.get('password'), 'hex').map((b, i) => b ^ key[i % 16])).toString();
    }
    assert.match(radius(secret, { 'User-Name': username, 'User-Password': password, 'Calling-Station-Id': mac.toUpperCase().replaceAll(':', '-') }), /Received Access-Accept/, vendor);
    const evil = { ...query, [hostKey]: query[hostKey].replace(/securelogin\.arubanetworks\.com|[\d.]+\d(?=[:/]|$)/, 'evil.vn') };
    assert.notDeepEqual(evil, query);
    assert.equal((await connect(n, evil)).status, 503, vendor);
  }
});

test('AP xếp theo khu vực, điểm phát; thêm AP tạo luôn được nơi đặt', async () => {
  const t = await s.tenant('khuvuc', 6);
  const add = (name, mac_lan, x) => t.api('POST', '/api/v1/access-points', { name, mac_lan, ...x });
  const spot = (ward, name) => ({ new_location: { ward, name, network_id: t.network.id } });
  const first = await add('B1', '02:EE:00:00:00:01', spot('Phường Tân An', 'Bến xe'));
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.deepEqual([first.body.ward, first.body.location_name], ['Phường Tân An', 'Bến xe']);
  assert.equal((await add('A1', '02:EE:00:00:00:02', spot('Phường Ea Kao', ''))).body.location_name, 'Phường Ea Kao', 'không đặt tên thì lấy tên khu vực');
  assert.equal((await add('C1', '02:EE:00:00:00:03', spot('phường tân an', 'Chợ'))).body.ward, 'Phường Tân An', 'gõ khác chữ hoa vẫn là một khu vực');
  assert.equal((await add('B0', '02:EE:00:00:00:04', { location_id: first.body.location_id })).status, 201);

  const names = async (q) => (await t.api('GET', `/api/v1/access-points${q}`)).body;
  assert.deepEqual((await names('')).data.map((a) => a.name), ['A1', 'B0', 'B1', 'C1']);
  const seen = [];
  for (let cursor = ''; ;) { const p = await names(`?limit=1${cursor && `&cursor=${cursor}`}`); seen.push(...p.data.map((a) => a.name)); if (!p.next_cursor) break; cursor = p.next_cursor; }
  assert.deepEqual(seen, ['A1', 'B0', 'B1', 'C1'], 'tải từng trang không sót, không lặp');
  assert.equal((await names(`?ward=${encodeURIComponent('Phường Tân An')}`)).data.length, 3);
  assert.deepEqual((await t.api('GET', '/api/v1/locations/areas')).body.data.map((a) => [a.ward, a.locations, a.aps]), [['Phường Ea Kao', 1, 1], ['Phường Tân An', 2, 3]]);

  // Hỏng ở bước sau thì điểm phát mới cũng không được giữ lại.
  assert.equal((await add('X', '02:EE:00:00:00:01', spot('Phường Mới', 'Nơi mới'))).status, 409);
  assert.equal((await add('X', '02:EE:00:00:00:09', {})).status, 422);
  assert.equal((await add('X', '02:EE:00:00:00:09', { location_id: first.body.location_id, ...spot('Phường Mới', 'x') })).status, 422);
  assert.equal((await t.api('GET', '/api/v1/locations')).body.data.length, 3);
});

test('AP có tọa độ riêng và hiện trên bản đồ', async () => {
  const t = await s.tenant('toado', 5);
  const ap = { name: 'A1', mac_lan: '02:EF:00:00:00:01', lat: 12.6799, lng: 108.0424, new_location: { ward: 'Phường Buôn Ma Thuột', name: 'Chợ', network_id: t.network.id } };
  const a = await t.api('POST', '/api/v1/access-points', ap);
  assert.deepEqual([a.status, a.body.lat, a.body.lng], [201, 12.6799, 108.0424]);
  const status = async () => (await t.api('GET', '/api/v1/locations/status')).body.data[0];
  assert.deepEqual([(await status()).lat, (await status()).points], [12.6799, [{ id: a.body.id, name: 'A1', lat: 12.6799, lng: 108.0424 }]], 'điểm phát mới lấy luôn vị trí của AP');
  const patch = (x) => t.api('PATCH', `/api/v1/access-points/${a.body.id}`, { name: 'A1', mac_lan: ap.mac_lan, location_id: a.body.location_id, ...x });
  assert.equal((await patch({ lat: 12.7 })).status, 422, 'thiếu kinh độ');
  assert.equal((await patch({ lat: 99, lng: 108 })).status, 422);
  assert.equal((await patch({})).body.lat, null);
  assert.deepEqual((await status()).points, []);
});

test('hướng dẫn theo hãng có trước khi lưu, địa chỉ cổng khách không đổi sau khi tạo', async () => {
  const ask = (body, api = t.api) => api('POST', '/api/v1/networks/guide', body);
  const a = (await ask({ vendor: 'ruijie-cloud' })).body;
  assert.ok(a.steps.length && a.portal_url && a.draft);
  const b = (await ask({ vendor: 'mikrotik', config: { via: 'radius' }, draft: a.draft })).body;
  assert.equal(b.portal_url.split('/').at(-1), a.portal_url.split('/').at(-1));
  assert.ok(b.radius.on && b.radius.secret);
  const make = (draft, api = t.api) => api('POST', '/api/v1/networks', { name: 'Nháp', vendor: 'mikrotik', config: { via: 'radius' }, session_defaults: defaults, draft });
  const other = await s.tenant('thietbi2');
  assert.equal((await make(a.draft, other.api)).body.code, 'BAD_DRAFT', 'không dùng được ở đơn vị khác');
  assert.equal((await make('tu-dat')).status, 422);
  const n = (await make(a.draft)).body;
  assert.equal(n.portal_url, b.portal_url);
  assert.equal((await guide(n)).radius.secret, b.radius.secret);
  assert.equal((await make(a.draft)).status, 409);
});
