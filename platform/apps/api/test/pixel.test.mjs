import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helpers.mjs';

const P = '/api/v1';
const day = (n = 0) => new Date(Date.now() + 7 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const VIEW = 'https://do.example/v?c={campaign_id}&l={location_id}&t={ts}', CLICK = 'https://do.example/k?c={campaign_id}';
let s, t, page, loc, id;
const body = (o = {}) => ({ name: 'Có pixel', starts_on: day(-1), ends_on: day(5), creatives: [{ creative_id: page }], pixel_partner: 'Đo Lường', pixel_impression: VIEW, pixel_click: CLICK, ...o });
const make = (o) => t.api('POST', `${P}/campaigns`, body(o));
const open = async (mac) => (await s.call('POST', '/portal/v1/sessions', { body: { network_key: t.network.network_key, query: { client_mac: mac, ap_mac: '02:30:00:00:00:01' } } })).body;
const say = (o, agree, policy_version = 1) => s.call('POST', `/portal/v1/sessions/${o.session_token}/pixel`, { body: { agree, policy_version } });
const csp = async () => (await s.call('GET', `/p/${t.network.network_key}`)).headers.get('content-security-policy');
const M1 = '02:31:00:00:00:01', M2 = '02:31:00:00:00:02';

before(async () => {
  s = await start({ port: 5609 });
  t = await s.tenant('px');
  const c = await t.api('POST', `${P}/creatives`, { name: 'A', document: { blocks: [{ type: 'connect' }] } });
  await t.api('POST', `${P}/creatives/${c.body.id}/approve`);
  page = c.body.id;
  loc = (await t.api('POST', `${P}/locations`, { name: 'Quán', network_id: t.network.id, category: 'market' })).body.id;
  await t.api('POST', `${P}/access-points`, { location_id: loc, name: 'A', mac_lan: '02:30:00:00:00:01' });
});
after(() => s?.stop());

test('khai báo pixel: cần chính sách, tên đối tác, https và đúng biến', async () => {
  assert.match((await make()).body.errors[0].message, /chính sách/);
  await t.api('PUT', `${P}/settings`, { otp_sms: 'simulator', policy: 'Chính sách.' });
  for (const o of [{ pixel_partner: '' }, { pixel_click: 'http://do.example/k' }, { pixel_click: 'javascript:alert(1)' }, { pixel_click: 'https://a:b@do.example/' }, { pixel_click: 'https://{campaign_id}.example/' }, { pixel_click: 'https://do.example/?m={mac}' }]) {
    assert.equal((await make(o)).status, 422, JSON.stringify(o));
  }
  assert.doesNotMatch(await csp(), /connect-src/);
  const c = await make();
  assert.equal(c.status, 201, JSON.stringify(c.body));
  id = c.body.id;
  await t.api('POST', `${P}/campaigns/${id}/start`);
  assert.match(await csp(), /connect-src 'self' https:/);
});

test('khách chưa cho phép thì không nhận được địa chỉ; cho phép, nhớ lại, rút lại', async () => {
  const o = await open(M1);
  assert.deepEqual(o.pixel, { partner: 'Đo Lường', urls: null });
  assert.equal((await say(o, true, 9)).body.code, 'CONSENT_REQUIRED');
  const urls = { impression: `https://do.example/v?c=${id}&l=${loc}&t={ts}`, click: `https://do.example/k?c=${id}` };
  assert.deepEqual((await say(o, true)).body.urls, urls);
  await say(o, true);
  const saved = (await s.db.query('SELECT * FROM pixel_consents WHERE tenant_id = $1', [t.id])).rows;
  assert.equal(saved.length, 1);
  assert.deepEqual([saved[0].partner, saved[0].hosts, saved[0].policy_version, saved[0].location_id], ['Đo Lường', ['do.example'], 1, loc]);
  assert.deepEqual((await open(M1)).pixel.urls, urls);
  assert.equal((await open(M2)).pixel.urls, null, 'máy khác không được tính là đã cho phép');
  // Gửi thêm sang tên miền mới thì phải hỏi lại.
  await t.api('PATCH', `${P}/campaigns/${id}`, body({ pixel_click: 'https://khac.example/k' }));
  assert.equal((await open(M1)).pixel.urls, null);
  await t.api('PATCH', `${P}/campaigns/${id}`, body());
  assert.equal((await say(await open(M1), false)).body.urls, null);
  assert.equal((await open(M1)).pixel.urls, null);
});

test('khách xem, rút và xóa ở trang quyền riêng tư', async () => {
  const phone = '0901234567', key = t.network.network_key;
  const guest = async () => {
    const code = (await s.call('POST', `/portal/v1/privacy/${key}/otp`, { body: { phone, channel: 'sms' } })).body.preview;
    return (await s.call('POST', `/portal/v1/privacy/${key}/verify`, { body: { phone, code } })).body;
  };
  // Hồ sơ gắn với máy M1, tạo thẳng trong CSDL cho gọn.
  await say(await open(M1), true);
  const { device_hash } = (await s.db.query('SELECT device_hash FROM pixel_consents WHERE tenant_id = $1 LIMIT 1', [t.id])).rows[0];
  const otp = await t.api('POST', `${P}/creatives`, { name: 'OTP', document: { blocks: [{ type: 'otp', channel: 'sms', purpose: 'Thử' }] } });
  await t.api('POST', `${P}/creatives/${otp.body.id}/approve`);
  await t.api('PATCH', `${P}/campaigns/${id}`, body({ creatives: [{ creative_id: otp.body.id }] }));
  const o = await open(M1);
  const { preview } = (await s.call('POST', `/portal/v1/sessions/${o.session_token}/otp`, { body: { phone } })).body;
  assert.equal((await s.call('POST', `/portal/v1/sessions/${o.session_token}/auth`, { body: { method: 'otp', phone, code: preview, consent: { policy_version: 1 } } })).status, 200);
  await s.db.query('UPDATE otp_requests SET created_at = created_at - interval \'10 minutes\'');
  const g = await guest();
  assert.equal(g.guest.partners.filter((p) => !p.withdrawn_at).length, 1);
  await s.call('POST', '/portal/v1/privacy/act', { body: { token: g.token, action: 'withdraw' } });
  assert.equal((await open(M1)).pixel.urls, null);
  await s.call('POST', '/portal/v1/privacy/act', { body: { token: g.token, action: 'delete' } });
  assert.equal((await s.db.query('SELECT 1 FROM pixel_consents WHERE device_hash = $1', [device_hash])).rowCount, 0);
});
