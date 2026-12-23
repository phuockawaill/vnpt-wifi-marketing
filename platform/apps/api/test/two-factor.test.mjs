import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, test } from 'node:test';
import { start } from './helpers.mjs';

let s, a;
before(async () => { s = await start({ port: 4105, env: { TRUST_PROXY: '1' } }); a = await s.tenant('hailop'); });
after(() => s.stop());

/** Viết lại độc lập với mã nguồn, như một ứng dụng xác thực. */
function app(secret, shift = 0) {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + shift));
  const h = createHmac('sha1', key).update(counter).digest();
  const o = h[19] & 15;
  return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0');
}
const PASS = 'nguoidung-123456';
let ip = 0; // mỗi lần một địa chỉ, để giới hạn theo IP không che mất giới hạn theo tài khoản
const signIn = (login, code) => s.call('POST', '/api/v1/auth/login', { body: { login, password: PASS, code }, headers: { 'X-Forwarded-For': `10.0.0.${++ip}` } });
const fresh = (name) => s.db.query('UPDATE users SET totp_step = 0, failed_logins = 0, locked_until = NULL WHERE username = $1', [name]);
async function enrolled(name) {
  const u = await s.user(a.id, name, 'location_owner');
  const { token } = await s.login(name);
  const me = (m, p, body) => s.call(m, `/api/v1/me${p}`, { token, body });
  const { secret, uri } = (await me('POST', '/two-factor/setup', { password: PASS })).body;
  assert.match(uri, /^otpauth:\/\/totp\/WiFi%20Marketing/);
  const on = await me('POST', '/two-factor/enable', { code: app(secret) });
  assert.equal(on.status, 200);
  return { u, me, secret, codes: on.body.recovery_codes };
}

test('bật hai lớp: cần đúng mật khẩu và một mã đúng, khóa được mã hóa, thiết bị khác bị đăng xuất', async () => {
  await s.user(a.id, 'bat', 'location_owner');
  const other = await s.login('bat');
  const { token } = await s.login('bat');
  const me = (m, p, body) => s.call(m, `/api/v1/me${p}`, { token, body });
  assert.equal((await me('POST', '/two-factor/setup', { password: 'sai-mat-khau' })).status, 422);
  const { secret } = (await me('POST', '/two-factor/setup', { password: PASS })).body;
  assert.equal((await s.login('bat')).status, 200, 'chưa xác nhận mã thì chưa có hiệu lực');
  assert.equal((await me('POST', '/two-factor/enable', { code: app(secret, 9) })).status, 422);
  const on = await me('POST', '/two-factor/enable', { code: app(secret) });
  assert.equal(on.body.recovery_codes.length, 10);
  assert.equal((await s.call('GET', '/api/v1/me', { token: other.token })).status, 401);
  const info = (await me('GET', '')).body;
  assert.deepEqual([info.totp_on, info.recovery_left], [true, 10]);
  assert.equal((await me('POST', '/two-factor/setup', { password: PASS })).status, 409);
  const row = JSON.stringify((await s.db.query(`SELECT totp_enc::text, recovery_hashes FROM users WHERE username = 'bat'`)).rows);
  assert.ok(!row.includes(secret) && !row.includes(on.body.recovery_codes[0]));
});

test('đăng nhập: thiếu mã thì được hỏi, sai mật khẩu thì không lộ là có hai lớp, mã chỉ dùng một lần', async () => {
  const { secret } = await enrolled('vao');
  const ask = await signIn('vao');
  assert.deepEqual([ask.status, ask.body.code], [401, 'CODE_REQUIRED']);
  assert.equal(ask.headers.getSetCookie().length, 0);
  assert.equal((await s.login('vao', 'sai-mat-khau')).body.code, 'BAD_CREDENTIALS');
  assert.equal((await signIn('vao', app(secret))).body.code, 'CODE_INVALID', 'mã vừa dùng để bật');
  await fresh('vao');
  const code = app(secret);
  const both = await Promise.all([signIn('vao', code), signIn('vao', code)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 401]);
});

test('sai mã 5 lần thì khóa, gửi lại mật khẩu không xóa bộ đếm', async () => {
  const { secret } = await enrolled('domma');
  for (let i = 0; i < 5; i++) {
    await signIn('domma', app(secret, 50 + i));
    await signIn('domma');
  }
  await s.db.query(`UPDATE users SET totp_step = 0 WHERE username = 'domma'`);
  assert.equal((await signIn('domma', app(secret))).body.code, 'BAD_CREDENTIALS');
});

test('mã dự phòng dùng được một lần, không phân biệt hoa thường và dấu gạch', async () => {
  const { codes, me } = await enrolled('duphong');
  assert.equal((await signIn('duphong', codes[0].toLowerCase().replaceAll('-', ' '))).status, 200);
  assert.equal((await signIn('duphong', codes[0])).status, 401);
  assert.equal((await me('GET', '')).body.recovery_left, 9);
});

test('tắt hai lớp: tự tắt cần mật khẩu và mã; quản trị tắt giúp được trong đơn vị mình', async () => {
  const x = await enrolled('tat1');
  assert.equal((await x.me('POST', '/two-factor/disable', { password: PASS, code: '000000' })).status, 422);
  assert.equal((await x.me('POST', '/two-factor/disable', { password: PASS, code: x.codes[1] })).status, 204);
  assert.equal((await s.login('tat1')).status, 200);

  const y = await enrolled('tat2');
  const b = await s.tenant('hailop2');
  assert.equal((await b.api('POST', `/api/v1/users/${y.u.id}/two-factor/disable`)).status, 404);
  assert.equal((await x.me('GET', '')).status, 200);
  assert.equal((await a.api('POST', `/api/v1/users/${y.u.id}/two-factor/disable`)).status, 204);
  assert.equal((await y.me('GET', '')).status, 401);
  assert.equal((await s.login('tat2')).status, 200);
});

test('khóa và mã dự phòng không lọt vào nhật ký hay API người dùng', async () => {
  const { u } = await enrolled('nhatky');
  const r = await a.api('PATCH', `/api/v1/users/${u.id}`, { email: u.email, full_name: 'Tên mới', role: u.role, status: 'active' });
  assert.equal(r.body.totp_on, true);
  const logs = JSON.stringify((await s.db.query('SELECT before, after FROM audit_logs WHERE resource_id = $1', [u.id])).rows);
  assert.ok(!/totp_enc|recovery_hashes|totp_step/.test(logs + JSON.stringify(r.body)));
});
