import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import { after, before, test } from 'node:test';
import { start } from './helpers.mjs';

const ANDROID = 'Mozilla/5.0 (Linux; Android 15; SM-A556E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1';
const P = '/api/v1';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (check, what, ms = 12_000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(100)) { const v = await check(); if (v) return v; } assert.fail(`Chờ quá lâu: ${what}`); };
const day = (n = 0) => new Date(Date.now() + 7 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);

/** Máy chủ thư tối giản: nhận mọi thư, giữ lại người nhận và nội dung. */
const mails = [];
const smtp = net.createServer((c) => {
  let to = '', data = null, buffer = '';
  c.write('220 test\r\n');
  c.on('error', () => {});
  c.on('data', (d) => {
    buffer += d;
    for (let i; (i = buffer.indexOf('\r\n')) >= 0;) {
      const line = buffer.slice(0, i);
      buffer = buffer.slice(i + 2);
      if (data !== null) { if (line === '.') { mails.push({ to, data }); data = null; c.write('250 ok\r\n'); } else data += `${line}\n`; continue; }
      if (/^RCPT TO:<(.*)>/i.test(line)) to = /<(.*)>/.exec(line)[1];
      if (/^DATA/i.test(line)) { data = ''; c.write('354 go\r\n'); } else if (/^QUIT/i.test(line)) c.end('221 bye\r\n'); else c.write('250 ok\r\n');
    }
  });
});
const calls = [];
let answer = 200;
const receiver = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d)).on('end', () => { calls.push({ body, signature: req.headers['x-signature'], json: JSON.parse(body) }); res.writeHead(answer).end(); });
});
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));

let s, t, other, loc, brand, owner, env;
before(async () => {
  env = { SMTP_URL: `smtp://127.0.0.1:${await listen(smtp)}`, WEBHOOK_ALLOW_PRIVATE: '1' };
  await listen(receiver);
  s = await start({ port: 5606, env });
  t = await s.tenant('kn');
  other = await s.tenant('khac');
  const o = await s.user(t.id, 'kn-chu', 'location_owner');
  await s.user(t.id, 'kn-nhan', 'brand');
  owner = s.as((await s.login('kn-chu')).token);
  brand = s.as((await s.login('kn-nhan')).token);
  loc = (await t.api('POST', `${P}/locations`, { name: 'Chợ', network_id: t.network.id, category: 'market', owner_user_id: o.id })).body;
  await t.api('POST', `${P}/access-points`, { location_id: loc.id, name: 'A', mac_lan: '02:AA:00:00:00:01' });
  await t.api('PUT', `${P}/settings`, { policy: 'Chính sách.' });
});
after(async () => { await s?.stop(); smtp.close(); receiver.close(); });

const visit = async (n, ua, answers) => {
  const o = (await s.call('POST', '/portal/v1/sessions', { body: { network_key: t.network.network_key, query: { client_mac: `02:20:00:00:00:0${n}`, ap_mac: '02:aa:00:00:00:01' } }, headers: { 'User-Agent': ua } })).body;
  await s.call('POST', `/portal/v1/sessions/${o.session_token}/events`, { body: { type: 'impression', load_ms: 1 } });
  if (answers) {
    const r = await s.call('POST', `/portal/v1/sessions/${o.session_token}/auth`, { body: { method: 'survey', answers, consent: { policy_version: 1, marketing: n !== 3 } } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
  return o;
};
const rule = (field, value, cmp = '=', to) => ({ field, cmp, value, to });
const all = (...rules) => ({ op: 'and', rules });
let survey, campaign, hook;

test('webhook: tin có chữ ký, gửi lại khi lỗi, không có thông tin cá nhân, xem được lịch sử', async () => {
  const bad = await t.api('POST', `${P}/webhooks`, { url: 'ftp://x', events: ['voucher.used'] });
  assert.equal(bad.status, 422);
  hook = (await t.api('POST', `${P}/webhooks`, { url: `http://127.0.0.1:${receiver.address().port}/nhan`, events: ['guest.consented', 'voucher.used', 'campaign.capped'] })).body;
  assert.ok(hook.secret.length > 30);
  assert.equal(JSON.stringify((await t.api('GET', `${P}/webhooks`)).body).includes(hook.secret), false);

  survey = (await t.api('POST', `${P}/creatives`, { name: 'Khảo sát', document: { blocks: [{ type: 'survey', purpose: 'Thử', ask_gender: true, questions: [{ key: 'ten', label: 'Tên', type: 'text', field: 'display_name' }, { key: 'nam', label: 'Năm sinh', type: 'number', field: 'birth_year' }] }] } })).body;
  assert.equal((await t.api('POST', `${P}/creatives/${survey.id}/approve`)).status, 200);
  campaign = (await t.api('POST', `${P}/campaigns`, { name: 'Khảo sát', starts_on: day(-1), ends_on: day(5), creatives: [{ creative_id: survey.id }] })).body;
  assert.equal((await t.api('POST', `${P}/campaigns/${campaign.id}/start`)).status, 200);
  const year = new Date().getFullYear();
  await visit(1, ANDROID, { ten: 'Khách Một', nam: year - 30, gender: 'female' });
  await visit(2, IPHONE, { ten: 'Khách Hai', nam: year - 20, gender: 'male' });
  await visit(3, ANDROID, { ten: 'Khách Ba' });

  await until(() => calls.length >= 3, 'webhook khách mới');
  for (const c of calls) {
    assert.equal(c.signature, `sha256=${createHmac('sha256', hook.secret).update(c.body).digest('hex')}`);
    assert.equal(c.json.event, 'guest.consented');
    assert.ok(!c.body.includes('Khách'));
    assert.equal(c.json.data.location_id, loc.id);
  }
  assert.equal(new Set(calls.map((c) => c.json.id)).size, 3);

  // Máy nhận trả lỗi: giữ lại, hẹn thử lại, rồi gửi đúng tin cũ.
  answer = 500;
  calls.length = 0;
  assert.equal((await t.api('POST', `${P}/webhooks/${hook.id}/test`)).status, 202);
  await until(async () => (await t.api('GET', `${P}/webhooks/${hook.id}/deliveries`)).body.data[0].result === 'HTTP 500', 'ghi lỗi');
  const first = (await t.api('GET', `${P}/webhooks/${hook.id}/deliveries`)).body.data[0];
  assert.deepEqual([first.event, first.attempts, first.delivered_at], ['ping', 1, null]);
  assert.ok(Date.parse(first.next_try_at) > Date.now());
  answer = 204;
  await s.db.query('UPDATE webhook_deliveries SET next_try_at = now() WHERE id = $1', [first.id]);
  await until(() => calls.length === 2, 'gửi lại');
  assert.deepEqual(calls.map((c) => c.json.id), [first.id, first.id]);
  await until(async () => (await t.api('GET', `${P}/webhooks`)).body.data[0].last_ok, 'gửi được');
  assert.equal((await t.api('GET', `${P}/webhooks`)).body.data[0].waiting, 0);
  // Đơn vị khác không thấy; vai trò khác không có quyền.
  assert.deepEqual((await other.api('GET', `${P}/webhooks`)).body.data, []);
  assert.equal((await other.api('POST', `${P}/webhooks/${hook.id}/test`)).status, 409);
  assert.equal((await owner('GET', `${P}/webhooks`)).status, 403);
});

test('webhook voucher được dùng: chỉ báo lần đầu của mỗi thiết bị', async () => {
  const pause = await t.api('POST', `${P}/campaigns/${campaign.id}/pause`);
  assert.equal(pause.status, 200);
  const page = (await t.api('POST', `${P}/creatives`, { name: 'Voucher', document: { blocks: [{ type: 'voucher' }] } })).body;
  await t.api('POST', `${P}/creatives/${page.id}/approve`);
  const c = (await t.api('POST', `${P}/campaigns`, { name: 'V', starts_on: day(-1), ends_on: day(5), creatives: [{ creative_id: page.id }] })).body;
  await t.api('POST', `${P}/campaigns/${c.id}/start`);
  const b = await t.api('POST', `${P}/voucher-batches`, { name: 'Lô', quantity: 1, devices_per_code: 1, duration_min: 60, expire_from: 'first_use', length: 8, alphabet: 'mixed' });
  assert.equal(b.status, 201, JSON.stringify(b.body));
  const v = (await t.api('GET', `${P}/vouchers?batch_id=${b.body.id}`)).body.data[0];
  calls.length = 0;
  for (let i = 0; i < 2; i++) {
    const o = await visit(4, ANDROID);
    assert.equal((await s.call('POST', `/portal/v1/sessions/${o.session_token}/auth`, { body: { method: 'voucher', code: v.code } })).status, 200);
  }
  await until(() => calls.length, 'webhook voucher');
  await wait(5500);
  assert.deepEqual(calls.map((x) => [x.json.event, x.json.data.voucher_id, x.json.data.device_number]), [['voucher.used', v.id, 1]]);
  await t.api('POST', `${P}/campaigns/${c.id}/pause`);
  await t.api('POST', `${P}/campaigns/${campaign.id}/start`);
});

test('webhook không gọi được vào mạng nội bộ khi chạy thật', async () => {
  const { stdout } = await new Promise((resolve, reject) => import('node:child_process').then(({ execFile }) => execFile(process.execPath, ['--input-type=module', '-e', `
    const { isPublicAddress: f } = await import(${JSON.stringify(new URL('../dist/safe-net.js', import.meta.url).href)});
    console.log(JSON.stringify(['127.0.0.1','10.1.2.3','169.254.169.254','172.20.0.1','192.168.1.1','100.100.0.1','::1','fd00::1','fe80::1','::ffff:10.0.0.1','2002:a00:1::','64:ff9b::a00:1','8.8.8.8','2606:4700::1111'].map(f)));
    process.exit();`], { env: { PATH: process.env.PATH, DATABASE_URL: process.env.TEST_DATABASE_URL, MASTER_KEY: Buffer.alloc(32, 7).toString('base64'), PUBLIC_URL: 'http://x.test' } }, (e, stdout) => (e ? reject(e) : resolve({ stdout })))));
  assert.deepEqual(JSON.parse(stdout), [...Array(12).fill(false), true, true]);
});

test('nhóm khách: đếm đúng, lọc danh sách, dùng để nhắm chiến dịch, không xóa khi đang dùng', async () => {
  await until(async () => (await s.db.query(`SELECT count(*)::int AS n FROM events WHERE tenant_id = $1 AND type = 'auth_success' AND auth_method = 'survey'`, [t.id])).rows[0].n === 3, 'ghi sự kiện');
  const count = async (...r) => { const x = await t.api('POST', `${P}/segments/preview`, { rules: all(...r) }); assert.equal(x.status, 200, JSON.stringify(x.body)); return x.body.guests; };
  assert.deepEqual((await t.api('POST', `${P}/segments/preview`, { rules: all(rule('returning', true)) })).body, { guests: 3, marketing: 2 });
  assert.equal(await count(rule('gender', 'female')), 1);
  assert.equal(await count(rule('gender', 'female', '!=')), 1, 'chưa biết giới tính thì không khớp');
  assert.equal(await count(rule('age', 25, 'between', 35)), 1);
  assert.equal(await count(rule('age', 25, '<')), 1);
  assert.equal(await count(rule('os', 'Android')), 2);
  assert.equal(await count(rule('os', 'Android', '!=')), 1);
  assert.equal(await count(rule('browser', 'Safari'), rule('device_type', 'phone')), 1);
  assert.equal(await count(rule('visits_total', 0, '>'), rule('visits_30d', 1)), 3);
  assert.equal(await count(rule('locations', loc.id)), 3);
  assert.equal(await count(rule('seen', campaign.id)), 3);
  assert.equal(await count(rule('clicked', campaign.id, '!=')), 0);
  assert.equal(await count(rule('has_phone', true)), 0);
  assert.equal(await count(rule('used_voucher', false)), 3);
  assert.equal(await count({ op: 'or', rules: [rule('gender', 'female'), rule('gender', 'male')] }, rule('os', 'iOS')), 1);
  for (const r of [rule('hour', 5), rule('segment', loc.id), rule('seen', "x' OR 1=1")]) assert.equal((await t.api('POST', `${P}/segments/preview`, { rules: all(r) })).status, 422);
  assert.equal((await t.api('POST', `${P}/segments/preview`, { rules: { op: 'not', rules: [rule('hour', 5)] } })).status, 422);
  assert.equal(await count(rule('os', "x' OR '1'='1")), 0);

  const seg = await t.api('POST', `${P}/segments`, { name: 'Nữ', rules: all(rule('gender', 'female')) });
  assert.equal(seg.status, 201, JSON.stringify(seg.body));
  assert.equal((await t.api('POST', `${P}/segments`, { name: 'nữ', rules: all(rule('gender', 'female')) })).status, 409);
  const names = async (api) => (await api('GET', `${P}/guests?segment_id=${seg.body.id}`)).body.data?.map((g) => g.display_name);
  assert.deepEqual(await names(t.api), ['Khách Một']);
  assert.deepEqual(await names(owner), ['Khách Một']);
  assert.equal((await other.api('GET', `${P}/guests?segment_id=${seg.body.id}`)).status, 404);
  assert.equal((await owner('POST', `${P}/segments`, { name: 'x', rules: all(rule('gender', 'male')) })).status, 403);
  const file = await t.api('POST', `${P}/guests/export`, { reason: 'kiểm thử nhóm', segment_id: seg.body.id });
  assert.ok(file.body.includes('Khách Một') && !file.body.includes('Khách Hai'));

  // Chỉ nhóm "Nữ" thấy chiến dịch; đổi thành "không thuộc nhóm" thì ngược lại; sửa nhóm có hiệu lực ngay.
  const page = (await t.api('POST', `${P}/creatives`, { name: 'Riêng', document: { blocks: [{ type: 'text', text: 'Riêng' }, { type: 'connect' }] } })).body;
  assert.ok(page.id, JSON.stringify(page));
  await t.api('POST', `${P}/creatives/${page.id}/approve`);
  const body = { name: 'Riêng', starts_on: day(-1), ends_on: day(5), priority: 9, creatives: [{ creative_id: page.id }], audience: all(rule('segment', seg.body.id)) };
  assert.equal((await other.api('POST', `${P}/campaigns`, body)).status, 422);
  const c = (await t.api('POST', `${P}/campaigns`, body)).body;
  await t.api('POST', `${P}/campaigns/${c.id}/start`);
  const sees = async (n) => (await visit(n, ANDROID)).creative?.blocks[0].text === 'Riêng';
  assert.deepEqual([await sees(1), await sees(2), await sees(9)], [true, false, false]);
  await t.api('PATCH', `${P}/campaigns/${c.id}`, { ...body, audience: all(rule('segment', seg.body.id, '!=')) });
  assert.deepEqual([await sees(1), await sees(2)], [false, true]);
  await t.api('PATCH', `${P}/segments/${seg.body.id}`, { name: 'Nam', rules: all(rule('gender', 'male')) });
  assert.deepEqual([await sees(1), await sees(2)], [true, false]);
  const kept = await t.api('DELETE', `${P}/segments/${seg.body.id}`);
  assert.equal(kept.status, 409);
  assert.match(kept.body.title, /Riêng/);
  assert.equal((await t.api('GET', `${P}/segments`)).body.data[0].campaigns, 1);
  await t.api('POST', `${P}/campaigns/${c.id}/pause`);
  await t.api('DELETE', `${P}/campaigns/${c.id}`);
  assert.equal((await t.api('DELETE', `${P}/segments/${seg.body.id}`)).status, 204);
});

test('khóa API: đúng quyền, đúng tenant, không vào được chỗ khác, thu hồi có hiệu lực ngay', async () => {
  const k = (await t.api('POST', `${P}/api-keys`, { name: 'Phần mềm bán hàng', scopes: ['voucher:write', 'voucher:read', 'guest:read'] })).body;
  assert.match(k.key, /^wm_/);
  const use = (method, p, body, headers = {}) => s.call(method, P + p, { body, headers: { 'X-API-Key': k.key, ...headers } });
  assert.equal((await use('GET', '/guests')).body.data.length, 3);
  assert.equal((await use('GET', '/guests', undefined, { 'X-Tenant-Id': other.id })).body.data.length, 3);
  assert.equal((await use('POST', '/voucher-batches', { name: 'Từ API', quantity: 1, devices_per_code: 1, duration_min: 60, expire_from: 'first_use', length: 8, alphabet: 'mixed' })).status, 201);
  const guest = (await use('GET', '/guests')).body.data[0].id;
  for (const [m, p, b] of [['GET', '/reports/overview?from=2026-01-01&to=2026-01-02'], ['GET', `/guests/${guest}`], ['DELETE', `/guests/${guest}`], ['GET', '/me'], ['POST', '/me/password', {}], ['GET', '/api-keys'], ['POST', '/api-keys', { name: 'x', scopes: ['guest:read'] }], ['GET', '/users'], ['GET', '/networks'], ['POST', '/segments/preview', {}]]) {
    assert.equal((await use(m, p, b)).status, 403, `${m} ${p}`);
  }
  assert.equal((await t.api('POST', `${P}/api-keys`, { name: 'x', scopes: ['guest:export'] })).status, 422);
  assert.equal((await owner('GET', `${P}/api-keys`)).status, 403);
  const shown = (await t.api('GET', `${P}/api-keys`)).body.data[0];
  assert.deepEqual([shown.hint, !!shown.last_used_at], [k.key.slice(-4), true]);
  const saved = JSON.stringify((await s.db.query('SELECT * FROM api_keys')).rows) + JSON.stringify((await s.db.query('SELECT * FROM audit_logs')).rows);
  assert.ok(!saved.includes(k.key) && !saved.includes(hook.secret));
  assert.ok((await t.api('GET', `${P}/audit-logs?resource=voucher_batch`)).body.data.some((a) => a.actor_name === 'Khóa API: Phần mềm bán hàng'));
  assert.equal((await t.api('POST', `${P}/api-keys/${k.id}/revoke`)).status, 204);
  assert.equal((await use('GET', '/guests')).status, 401);
});

test('báo cáo qua email: đúng phạm vi người nhận, mỗi kỳ một lần, vừa bật thì không gửi kỳ cũ', async () => {
  const text = (m) => m.data.replace(/=\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  const utf8 = (m) => Buffer.from(text(m), 'latin1').toString();
  const preview = (await t.api('GET', `${P}/me/report-email?period=month`)).body;
  assert.match(preview.subject, /^Báo cáo tháng/);
  assert.ok(preview.mail_ready && preview.can_subscribe && preview.html.includes('Lượt kết nối WiFi'));
  assert.ok(!(await brand('GET', `${P}/me/report-email`)).body.html.includes('Lượt kết nối WiFi'));
  assert.equal((await t.api('POST', `${P}/me/report-email/test`, { period: 'week' })).status, 204);
  assert.equal(mails.at(-1).to, 'kn-admin@test.local');
  assert.match(utf8(mails.at(-1)), /Báo cáo tuần[\s\S]*filename="?bao-cao-/);

  // Dời sự kiện về giữa tuần trước để kỳ vừa rồi có số liệu.
  await s.db.query(`UPDATE events SET ts = date_trunc('week', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh' - interval '3 days' WHERE tenant_id = $1`, [t.id]);
  assert.equal((await owner('PUT', `${P}/me/report-email`, { report_every: 'week' })).status, 200);
  assert.equal((await s.as(s.root)('PUT', `${P}/me/report-email`, { report_every: 'week' })).status, 403);
  const admin = (await t.api('GET', `${P}/users?q=kn-nhan`)).body.data[0];
  const b = await t.api('PATCH', `${P}/users/${admin.id}`, { ...admin, report_every: 'both' });
  assert.deepEqual([b.status, b.body.report_every], [200, 'both']);
  // Sửa người dùng mà không gửi trường này thì giữ nguyên.
  const { report_every: _, ...rest } = admin;
  assert.equal((await t.api('PATCH', `${P}/users/${admin.id}`, rest)).body.report_every, 'both');

  // Việc định kỳ chạy lúc khởi động.
  const restart = async () => { await s.stop(); mails.length = 0; s = await start({ port: 5606, reset: false, env }); await wait(1500); };
  await restart();
  assert.equal(mails.length, 0, 'kỳ kết thúc trước ngày bật thì không gửi');
  await s.db.query(`UPDATE users SET report_since = '2020-01-01'`);
  await restart();
  const now = new Date(Date.now() + 7 * 3600_000);
  const early = now.getUTCHours() < 7;
  const expected = (early && now.getUTCDay() === 1 ? 0 : 2) + (early && now.getUTCDate() === 1 ? 0 : 1);
  assert.equal(mails.length, expected);
  const toOwner = mails.find((m) => m.to === 'kn-chu@test.local');
  if (toOwner) assert.match(utf8(toOwner), /Lượt kết nối WiFi \| [1-9]/);
  await restart();
  assert.equal(mails.length, 0, 'không gửi lại');
});
