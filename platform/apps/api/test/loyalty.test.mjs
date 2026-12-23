import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { birthdaysOn, parseBirthday, showBirthday } from '../dist/birthday.js';
import { start } from './helpers.mjs';

const P = '/api/v1';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (check, what, ms = 40_000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(200)) { const v = await check(); if (v) return v; } assert.fail(`Chờ quá lâu: ${what}`); };
const zoneAt = (hour) => { let o = hour - new Date().getUTCHours(); if (o > 12) o -= 24; if (o < -12) o += 24; return `Etc/GMT${o > 0 ? '-' : '+'}${Math.abs(o)}`; };
const day = (n = 0) => new Date(Date.now() + 7 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
let s, t;
before(async () => {
  s = await start({ port: 18096 });
  t = await s.tenant('khachquen');
  await t.api('PUT', `${P}/settings`, { policy: 'Chính sách.', otp_sms: 'simulator' });
  const page = (await t.api('POST', `${P}/creatives`, { name: 'OTP', document: { blocks: [{ type: 'otp', purpose: 'Thử', ask_birthday: true }] } })).body;
  assert.equal((await t.api('POST', `${P}/creatives/${page.id}/approve`)).status, 200);
  const c = (await t.api('POST', `${P}/campaigns`, { name: 'C', starts_on: day(-1), ends_on: day(5), creatives: [{ creative_id: page.id }] })).body;
  await t.api('POST', `${P}/campaigns/${c.id}/start`);
});
after(() => s?.stop());

const connect = async (n, phone, birthday, marketing = true) => {
  await s.db.query('DELETE FROM otp_requests');
  const o = (await s.call('POST', '/portal/v1/sessions', { body: { network_key: t.network.network_key, query: { client_mac: `02:40:00:00:00:${String(n).padStart(2, '0')}` } } })).body;
  const code = (await s.call('POST', `/portal/v1/sessions/${o.session_token}/otp`, { body: { phone } })).body.preview;
  return s.call('POST', `/portal/v1/sessions/${o.session_token}/auth`, { body: { method: 'otp', phone, code, birthday, consent: { policy_version: 1, marketing } } });
};

test('ngày sinh: chỉ ngày và tháng, năm không nhuận vẫn chúc người sinh 29/02', () => {
  assert.deepEqual(['5/3', '29/02', '31/02', '0/1', '12/13', 'x', 5].map(parseBirthday), ['03-05', '02-29', null, null, null, null, null]);
  assert.equal(showBirthday('03-05'), '05/03');
  assert.deepEqual(birthdaysOn('2027-02-28', 0), ['02-28', '02-29']);
  assert.deepEqual(birthdaysOn('2028-02-28', 0), ['02-28']);
  assert.deepEqual(birthdaysOn('2026-12-31', 1), ['01-01']);
});

test('tin tự động: đúng dịp, đúng người, không gửi trùng', async () => {
  const zone = zoneAt(12);
  await s.db.query('UPDATE tenants SET timezone = $2 WHERE id = $1', [t.id, zone]);
  const today = new Intl.DateTimeFormat('en-GB', { timeZone: zone, day: '2-digit', month: '2-digit' }).format(new Date());
  assert.equal((await connect(1, '0911000001', '31/02')).body.code, 'BIRTHDAY_INVALID');
  assert.equal((await connect(1, '0911000001', today)).status, 200);
  assert.equal((await connect(2, '0911000002', today, false)).status, 200); // không đồng ý nhận ưu đãi
  assert.equal((await connect(3, '0911000003', '')).status, 200);
  await wait(2500); // sự kiện kết nối ghi trễ và sẽ cập nhật lần cuối gặp khách
  await s.db.query(`UPDATE guests SET last_seen_at = now() - interval '40 days' WHERE phone_mask = '0911***003'`);
  const rule = (o) => ({ name: 'Sinh nhật', kind: 'birthday', days: 0, channel: 'sms', body: 'Chúc mừng {ten}', active: true, ...o });
  assert.equal((await t.api('POST', `${P}/care-rules`, rule({ channel: 'zalo' }))).body.code, 'CHANNEL_OFF');
  assert.equal((await t.api('POST', `${P}/care-rules`, rule({ kind: 'winback', days: 3 }))).status, 422);
  assert.equal((await t.api('POST', `${P}/care-rules/preview`, { kind: 'birthday', days: 0 })).body.guests, 1);
  assert.equal((await t.api('POST', `${P}/care-rules/preview`, { kind: 'winback', days: 30 })).body.guests, 1);
  const a = (await t.api('POST', `${P}/care-rules`, rule())).body;
  const b = (await t.api('POST', `${P}/care-rules`, rule({ name: 'Quay lại', kind: 'winback', days: 30 }))).body;
  const off = (await t.api('POST', `${P}/care-rules`, rule({ name: 'Tắt', kind: 'winback', days: 30, active: false }))).body;
  const all = async () => Object.fromEntries((await t.api('GET', `${P}/care-rules`)).body.data.map((r) => [r.id, r]));
  const one = await until(async () => { const r = await all(); return r[a.id].sent === 1 && r[b.id].sent === 1 && r; }, 'gửi hai tin');
  assert.equal(one[off.id].sent, 0);
  assert.equal((await t.api('GET', `${P}/care-messages`)).body.data.length, 0, 'tin tự động không lẫn vào danh sách tin soạn tay');
  assert.equal((await t.api('GET', `${P}/care-messages?rule_id=${a.id}`)).body.data.length, 1);

  // Hôm sau chạy lại: không ai nhận thêm. Khách ghé rồi lại vắng thì được mời lần nữa.
  const again = () => s.db.query('UPDATE care_rules SET last_run_on = NULL');
  await again();
  await until(async () => (await s.db.query('SELECT 1 FROM care_rules WHERE active AND last_run_on IS NULL')).rowCount === 0, 'chạy lại');
  assert.deepEqual([(await all())[a.id].sent, (await all())[b.id].sent], [1, 1]);
  await s.db.query(`UPDATE care_messages SET created_at = now() - interval '90 days'`);
  await again();
  await until(async () => (await all())[b.id].sent === 2, 'mời lại');
  assert.equal((await all())[a.id].sent, 1, 'sinh nhật chỉ một lần mỗi năm');
  assert.equal((await t.api('DELETE', `${P}/care-rules/${a.id}`)).status, 204);
  assert.equal((await s.db.query('SELECT count(*)::int AS n FROM care_recipients')).rows[0].n, 3, 'tin đã gửi vẫn còn');
  const g = (await t.api('GET', `${P}/guests`)).body.data.find((x) => x.phone_mask === '0911***001');
  assert.equal((await t.api('GET', `${P}/guests/${g.id}`)).body.birthday, today);
});

test('báo cáo khách quay lại', async () => {
  const u = await s.tenant('baocaokq');
  await s.user(u.id, 'kq-nhanhang', 'brand');
  // Thiết bị a: mới 45 ngày trước, quay lại 40 ngày trước và hôm nay. b: mới 45 ngày trước, không quay lại. c: mới hôm nay, hai lần trong ngày.
  for (const [d, ago] of [['a', 45], ['a', 40], ['a', 0], ['b', 45], ['c', 0], ['c', 0]]) {
    await s.db.query(`INSERT INTO events (id, ts, tenant_id, network_id, type, device_hash) VALUES (gen_random_uuid(), now() - $1::int * interval '1 day', $2, $3, 'auth_success', $4)`, [ago, u.id, u.network.id, d]);
  }
  await s.db.query(`INSERT INTO devices (tenant_id, device_hash, first_seen_at, last_seen_at, visits) SELECT tenant_id, device_hash, min(ts), max(ts), count(*) FROM events WHERE tenant_id = $1 GROUP BY 1, 2`, [u.id]);
  const r = (await u.api('GET', `${P}/reports/loyalty?from=${day(-6)}&to=${day(0)}`)).body;
  assert.deepEqual([r.people.total, r.people.fresh, r.people.once], [2, 1, 2]);
  assert.equal(r.series.length, 7);
  assert.deepEqual(r.series.at(-1), { day: day(0), fresh: 1, again: 1 });
  assert.deepEqual(r.cohort, { size: 2, back: 1 });
  assert.equal(r.peaks[0].n, 3);
  const b = s.as((await s.login('kq-nhanhang')).token);
  assert.equal((await b('GET', `${P}/reports/loyalty?from=${day(-6)}&to=${day(0)}`)).status, 403);
});
