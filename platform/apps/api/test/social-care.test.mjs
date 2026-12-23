import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helpers.mjs';

const P = '/api/v1';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (check, what, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(150)) { const v = await check(); if (v) return v; } assert.fail(`Chờ quá lâu: ${what}`); };
const day = (n = 0) => new Date(Date.now() + 7 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
/** Múi giờ mà lúc này đang là `hour` giờ, để kiểm tra khung giờ gửi vào bất cứ lúc nào trong ngày. */
const zoneAt = (hour) => { let o = hour - new Date().getUTCHours(); if (o > 12) o -= 24; if (o < -12) o += 24; return `Etc/GMT${o > 0 ? '-' : '+'}${Math.abs(o)}`; };
let s, t, other, page;
before(async () => {
  s = await start({ port: 5607 });
  t = await s.tenant('xh');
  other = await s.tenant('khac');
  await s.db.query(`UPDATE networks SET session_defaults = session_defaults || '{"returning_days":30}' WHERE id = $1`, [t.network.id]);
  const doc = { name: 'Mạng xã hội', document: { blocks: [{ type: 'social', providers: ['zalo', 'google'], purpose: 'Thử' }, { type: 'connect' }, { type: 'otp', purpose: 'Thử' }] } };
  page = (await t.api('POST', `${P}/creatives`, doc)).body;
  assert.deepEqual(page.id && (await t.api('GET', `${P}/creatives/${page.id}`)).body.document.blocks[0].providers, ['google', 'zalo']);
  await t.api('PUT', `${P}/settings`, { policy: 'Chính sách.', otp_sms: 'simulator' });
  assert.equal((await t.api('POST', `${P}/creatives/${page.id}/approve`)).body.code, 'CHANNEL_OFF');
  await t.api('PUT', `${P}/settings`, { policy: 'Chính sách.', otp_sms: 'simulator', social_google: 'simulator', social_zalo: 'simulator' });
  assert.equal((await t.api('POST', `${P}/creatives/${page.id}/approve`)).status, 200);
  const c = (await t.api('POST', `${P}/campaigns`, { name: 'C', starts_on: day(-1), ends_on: day(5), creatives: [{ creative_id: page.id }] })).body;
  assert.equal((await t.api('POST', `${P}/campaigns/${c.id}/start`)).status, 200);
});
after(() => s?.stop());

const open = async (n) => (await s.call('POST', '/portal/v1/sessions', { body: { network_key: t.network.network_key, query: { client_mac: `02:30:00:00:00:${String(n).padStart(2, '0')}` } } })).body;
const begin = (o, provider = 'google', consent = { policy_version: 1, marketing: true }) => s.call('POST', `/portal/v1/sessions/${o.session_token}/social`, { body: { provider, consent } });
const cookieOf = (r) => r.headers.getSetCookie().find((c) => c.startsWith('oauth='))?.split(';')[0];
/** Đóng vai trình duyệt: bắt đầu, mở trang giả lập, đồng ý, nhận kết quả ở phần # của địa chỉ. */
const signIn = async (r, name, email = '') => {
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const cookie = cookieOf(r), url = new URL(r.body.url, s.base), provider = url.pathname.split('/')[2];
  const form = await s.call('GET', url.pathname + url.search, { headers: { cookie } });
  assert.match(form.body.toString(), /không phải trang của/);
  const back = await s.call('GET', `/oauth/${provider}/callback?${new URLSearchParams({ state: url.searchParams.get('state'), name, email })}`, { headers: { cookie } });
  assert.equal(back.status, 303);
  return /^(\/p\/[^#]+)#social=(.+)$/.exec(back.headers.get('location'));
};
const auth = (o, body) => s.call('POST', `/portal/v1/sessions/${o.session_token}/auth`, { body });
const login = async (n, name, email, provider, marketing = true) => {
  const o = await open(n);
  const [, , ticket] = await signIn(await begin(o, provider, { policy_version: 1, marketing }), name, email);
  const r = await auth(o, { method: 'social', ticket });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { o, ticket };
};
const viaPhone = async (n, phone, marketing = true) => {
  await s.db.query('DELETE FROM otp_requests');
  const o = await open(n);
  const code = (await s.call('POST', `/portal/v1/sessions/${o.session_token}/otp`, { body: { phone } })).body.preview;
  const r = await auth(o, { method: 'otp', phone, code, consent: { policy_version: 1, marketing } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
};
const guests = async () => (await s.db.query('SELECT id, display_name, phone_mask, email_mask, source, marketing_off_at FROM guests WHERE tenant_id = $1 ORDER BY id', [t.id])).rows;

test('đăng nhập mạng xã hội cần có cách kết nối dự phòng', async () => {
  const r = await t.api('POST', `${P}/creatives`, { name: 'x', document: { blocks: [{ type: 'social', providers: ['google'], purpose: 'Thử' }] } });
  assert.equal(r.status, 422);
  assert.match(r.body.errors[0].message, /cần thêm nút kết nối hoặc OTP/);
});

test('đăng nhập mạng xã hội: phải đồng ý trước, đúng trình duyệt, đúng phiên, lưu tối thiểu', async () => {
  const o = await open(1);
  assert.deepEqual([o.auth_methods.includes('social'), o.creative.blocks[0].providers], [true, ['google', 'zalo']]);
  assert.equal((await s.call('POST', `/portal/v1/sessions/${o.session_token}/social`, { body: { provider: 'google' } })).body.code, 'CONSENT_REQUIRED');
  assert.equal((await begin(o, 'google', { policy_version: 9 })).body.code, 'CONSENT_REQUIRED');
  assert.equal((await begin(o, 'facebook')).status, 409, 'trang không có Facebook');
  const r = await begin(o);
  const state = new URL(r.body.url, s.base).searchParams.get('state');
  // Không có cookie, sai state hoặc sai nhà cung cấp: không được chuyển đi đâu.
  for (const [url, cookie] of [[`/oauth/google/callback?state=${state}&name=A`, ''], ['/oauth/google/callback?state=sai&name=A', cookieOf(r)], [`/oauth/zalo/callback?state=${state}&name=A`, cookieOf(r)]]) {
    const x = await s.call('GET', url, { headers: { cookie } });
    assert.deepEqual([x.status, x.headers.get('location')], [410, null]);
  }
  const cancelled = await s.call('GET', `/oauth/google/callback?error=access_denied&state=${state}`, { headers: { cookie: cookieOf(r) } });
  assert.equal(cancelled.headers.get('location'), `/p/${t.network.network_key}#social=failed`);

  const [, path, ticket] = await signIn(await begin(o), 'Nguyễn <b>An</b>', 'An@Example.com');
  assert.equal(path, `/p/${t.network.network_key}`);
  assert.equal((await auth(await open(2), { method: 'social', ticket })).body.code, 'SOCIAL_EXPIRED', 'kết quả của phiên khác không dùng được');
  assert.equal((await auth(o, { method: 'social', ticket: 'bịa' })).status, 410);
  assert.equal((await auth(o, { method: 'social', ticket })).status, 200);
  const [g] = await guests();
  assert.deepEqual([g.display_name, g.email_mask, g.source], ['Nguyễn <b>An</b>', 'a***@example.com', 'google']);
  const id = (await s.db.query('SELECT * FROM guest_identities')).rows;
  assert.equal(id.length, 1);
  assert.ok(!JSON.stringify(id).toLowerCase().includes('example.com'));
  await until(async () => (await t.api('GET', `${P}/reports/overview?from=${day()}&to=${day()}`)).body.methods.some((m) => m.name === 'Google'), 'báo cáo theo nguồn đăng nhập');
  assert.equal((await t.api('GET', `${P}/guests?source=google`)).body.data.length, 1);
  assert.equal((await open(1)).returning, true);
});

test('gộp hồ sơ: cùng tài khoản trên máy khác về một khách; máy đổi người thì tách hồ sơ', async () => {
  await login(3, 'An', 'an@example.com', 'google');
  assert.equal((await guests()).length, 1, 'máy thứ hai cùng tài khoản');
  await login(3, 'An Zalo', '', 'zalo');
  assert.equal((await guests()).length, 1, 'thêm Zalo vào cùng hồ sơ');
  await viaPhone(3, '0911000001');
  let list = await guests();
  assert.deepEqual([list.length, list[0].phone_mask], [1, '0911***001'], 'thêm số điện thoại vào cùng hồ sơ');
  await login(3, 'Bình', 'binh@example.com', 'google');
  list = await guests();
  assert.deepEqual(list.map((g) => g.display_name), ['Nguyễn <b>An</b>', 'Bình'], 'máy đổi người dùng');
  // Người có hồ sơ riêng đăng nhập trên máy của người khác: không trộn hai hồ sơ đã xác thực.
  await login(3, 'An', 'an@example.com', 'google');
  assert.equal((await guests()).length, 2);
  const count = async (field, value, cmp = '=') => (await t.api('POST', `${P}/segments/preview`, { rules: { op: 'and', rules: [{ field, cmp, value }] } })).body.guests;
  assert.deepEqual([await count('social', 'google'), await count('social', 'zalo'), await count('social', 'zalo', '!='), await count('has_email', true)], [2, 1, 1, 2]);
});

test('khách chỉ có tài khoản mạng xã hội tự xem và xóa được dữ liệu', async () => {
  const key = t.network.network_key;
  assert.match((await s.call('GET', `/p/${key}/privacy`)).body.toString(), /data-provider="google"/);
  const go = async (name, email) => (await signIn(await s.call('POST', `/portal/v1/privacy/${key}/social`, { body: { provider: 'google' } }), name, email));
  const { ticket: used } = await login(4, 'Chi', 'chi@example.com', 'google');
  assert.equal((await s.call('POST', `/portal/v1/privacy/${key}/ticket`, { body: { ticket: used } })).status, 410, 'kết quả đăng nhập WiFi không mở được dữ liệu');
  const [, path, ticket] = await go('Chi', 'chi@example.com');
  assert.equal(path, `/p/${key}/privacy`);
  const r = (await s.call('POST', `/portal/v1/privacy/${key}/ticket`, { body: { ticket } })).body;
  assert.deepEqual([r.guest.email, r.guest.logins], ['chi@example.com', ['Google']]);
  assert.equal((await s.call('POST', `/portal/v1/privacy/${other.network.network_key}/ticket`, { body: { ticket } })).status, 410);
  await s.call('POST', '/portal/v1/privacy/act', { body: { token: r.token, action: 'delete' } });
  assert.ok(!(await guests()).some((g) => g.display_name === 'Chi'));
  assert.equal((await s.call('POST', `/portal/v1/privacy/${key}/ticket`, { body: { ticket: (await go('Chi', 'chi@example.com'))[2] } })).body.guest, null);
});

const create = async (o = {}) => { const r = await t.api('POST', `${P}/care-messages`, { name: 'Tin', channel: 'sms', body: 'Chào {ten}!', ...o }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body; };
const get = async (id) => (await t.api('GET', `${P}/care-messages`)).body.data.find((m) => m.id === id);
const zone = (h) => s.db.query('UPDATE tenants SET timezone = $2 WHERE id = $1', [t.id, zoneAt(h)]);

test('gửi tin: chỉ khách đồng ý và có số, đúng khung giờ, tối đa 3 tin trong 24 giờ, từ chối là ngừng', async () => {
  await viaPhone(10, '0911000010');
  await viaPhone(11, '0911000011', false);
  assert.equal((await t.api('POST', `${P}/care-messages/audience`, {})).body.guests, 2, 'An và số ...010; số ...011 không đồng ý, Bình không có số');
  const off = await create({ channel: 'zalo' });
  assert.equal((await t.api('POST', `${P}/care-messages/${off.id}/send`)).body.code, 'CHANNEL_OFF');
  assert.equal((await t.api('DELETE', `${P}/care-messages/${off.id}`)).status, 204);

  await zone(2);
  const m = await create();
  assert.equal((await t.api('POST', `${P}/care-messages/${m.id}/send`)).status, 200);
  assert.equal((await t.api('POST', `${P}/care-messages/${m.id}/send`)).status, 409, 'bấm gửi hai lần');
  assert.equal((await t.api('PATCH', `${P}/care-messages/${m.id}`, { name: 'x', channel: 'sms', body: 'đổi' })).status, 409);
  await wait(6000);
  assert.deepEqual([(await get(m.id)).status, (await get(m.id)).counts.total], ['scheduled', 0], '2 giờ sáng thì chưa gửi');
  await zone(12);
  const done = await until(async () => { const x = await get(m.id); return x.status === 'done' && x; }, 'gửi xong');
  assert.deepEqual([done.counts.sent, done.counts.simulated, done.counts.total], [2, 2, 2]);
  assert.equal((await t.api('DELETE', `${P}/care-messages/${m.id}`)).status, 409);

  // Khách từ chối: chỉ mở liên kết thì chưa tính.
  const { stop_code, guest_id } = (await s.db.query(`SELECT r.* FROM care_recipients r JOIN guests g ON g.id = r.guest_id WHERE g.phone_mask = '0911***010'`)).rows[0];
  assert.match((await s.call('GET', `/tc/${stop_code}`)).body.toString(), /<button>Từ chối nhận tin/);
  assert.equal((await guests()).find((g) => g.id === guest_id).marketing_off_at, null);
  assert.match((await s.call('POST', `/tc/${stop_code}`)).body.toString(), /Đã nhận yêu cầu lúc/);
  assert.equal((await s.call('POST', '/tc/khongco')).status, 404);
  assert.equal((await t.api('POST', `${P}/care-messages/audience`, {})).body.guests, 1);
  assert.equal((await t.api('GET', `${P}/care-messages/${m.id}/recipients`)).body.data.filter((r) => r.stopped).length, 1);
  assert.ok((await t.api('GET', `${P}/audit-logs?resource=guest`)).body.data.some((a) => a.action === 'stop_messages'));
  // Đăng nhập lại mà không đánh dấu thì vẫn từ chối; đánh dấu lại thì nhận tiếp.
  await viaPhone(10, '0911000010', false);
  assert.equal((await t.api('POST', `${P}/care-messages/audience`, {})).body.guests, 1);
  await viaPhone(10, '0911000010', true);
  assert.equal((await t.api('POST', `${P}/care-messages/audience`, {})).body.guests, 2);

  await s.db.query(`UPDATE care_recipients SET sent_at = now() - interval '25 hours' WHERE guest_id <> $1`, [guest_id]);
  const more = [];
  for (let i = 0; i < 3; i++) { const x = await create({ name: `Tin ${i}` }); await t.api('POST', `${P}/care-messages/${x.id}/send`); more.push(x.id); }
  await until(async () => (await Promise.all(more.map(get))).every((x) => x.status === 'done'), 'gửi xong 3 tin');
  const last = await get(more[2]);
  assert.deepEqual([last.counts.sent, last.counts.skipped], [1, 1]);
  assert.match((await t.api('GET', `${P}/care-messages/${more[2]}/recipients?status=skipped`)).body.data[0].result, /3 tin trong 24 giờ/);
});

test('hẹn giờ, hủy, nhóm khách đang dùng, tách đơn vị và quyền', async () => {
  const seg = (await t.api('POST', `${P}/segments`, { name: 'Có Zalo', rules: { op: 'and', rules: [{ field: 'social', cmp: '=', value: 'zalo' }] } })).body;
  assert.equal((await t.api('POST', `${P}/care-messages/audience`, { segment_id: seg.id })).body.guests, 1);
  const m = await create({ segment_id: seg.id });
  assert.equal(m.segment_name, 'Có Zalo');
  assert.equal((await t.api('DELETE', `${P}/segments/${seg.id}`)).status, 409);
  assert.equal((await t.api('POST', `${P}/care-messages/${m.id}/send`, { send_at: new Date(Date.now() + 3600_000).toISOString() })).body.status, 'scheduled');
  assert.equal((await t.api('POST', `${P}/care-messages/${m.id}/cancel`)).body.status, 'cancelled');
  assert.equal((await t.api('POST', `${P}/care-messages/${m.id}/cancel`)).status, 409);
  assert.deepEqual((await other.api('GET', `${P}/care-messages`)).body.data, []);
  assert.equal((await other.api('POST', `${P}/care-messages/${m.id}/cancel`)).status, 404);
  assert.equal((await other.api('POST', `${P}/care-messages`, { name: 'x', channel: 'sms', body: 'x', segment_id: seg.id })).status, 422);
  await s.user(t.id, 'xh-chu', 'location_owner');
  assert.equal((await s.as((await s.login('xh-chu')).token)('GET', `${P}/care-messages`)).status, 403);
});

test('nội dung tin: nhãn quảng cáo ở đầu, liên kết từ chối ở cuối', async () => {
  const { example } = (await t.api('POST', `${P}/care-messages/audience`, {})).body;
  assert.match(example, /^\[QC\] .*Từ chối nhận tin: http:\/\/127\.0\.0\.1:5607\/tc\/[\w-]{12}$/);
});
