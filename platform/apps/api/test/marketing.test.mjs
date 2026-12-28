import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { start } from './helpers.mjs';

const ANDROID = 'Mozilla/5.0 (Linux; Android 15; SM-A556E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const day = (n = 0) => new Date(Date.now() + 7 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const P = '/api/v1';
let s, t, other, loc, loc2, brand, owner;
before(async () => {
  s = await start({ port: 5603 });
  t = await s.tenant('qc');
  other = await s.tenant('khac');
  const u = await s.user(t.id, 'nhan-hang', 'brand');
  const o = await s.user(t.id, 'chu-quan', 'location_owner');
  brand = Object.assign(s.as((await s.login('nhan-hang')).token), { id: u.id });
  owner = Object.assign(s.as((await s.login('chu-quan')).token), { id: o.id });
  loc = (await t.api('POST', `${P}/locations`, { name: 'Chợ', network_id: t.network.id, category: 'market', owner_user_id: o.id })).body;
  loc2 = (await t.api('POST', `${P}/locations`, { name: 'Bệnh viện', network_id: t.network.id, category: 'hospital' })).body;
  await t.api('POST', `${P}/access-points`, { location_id: loc.id, name: 'A', mac_lan: '02:AA:00:00:00:01' });
  await t.api('POST', `${P}/access-points`, { location_id: loc2.id, name: 'B', mac_lan: '02:AA:00:00:00:02' });
  await t.api('PUT', `${P}/settings`, { otp_sms: 'simulator', policy: 'Chính sách bản đầu.' });
});
after(() => s?.stop());

let serial = 0;
const mac = () => `02:10:00:00:${(++serial >> 8).toString(16).padStart(2, '0')}:${(serial & 255).toString(16).padStart(2, '0')}`;
const open = async (m = mac(), ap = 1) => {
  const r = await s.call('POST', '/portal/v1/sessions', { body: { network_key: t.network.network_key, query: { client_mac: m, ap_mac: `02:aa:00:00:00:0${ap}` } }, headers: { 'User-Agent': ANDROID } });
  return { ...r.body, mac: m };
};
const auth = (o, body = { method: 'click' }) => s.call('POST', `/portal/v1/sessions/${o.session_token}/auth`, { body });
const otp = (o, phone) => s.call('POST', `/portal/v1/sessions/${o.session_token}/otp`, { body: { phone } });
const view = (o) => s.call('POST', `/portal/v1/sessions/${o.session_token}/events`, { body: { type: 'impression', load_ms: 500 } });
const click = { type: 'connect' };
const creative = async (blocks, name = 'Trang') => {
  const c = await t.api('POST', `${P}/creatives`, { name, document: { blocks } });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const a = await t.api('POST', `${P}/creatives/${c.body.id}/approve`);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  return a.body;
};
const campaign = async (creativeId, o = {}) => {
  const c = await t.api('POST', `${P}/campaigns`, { name: 'Chiến dịch', starts_on: day(-1), ends_on: day(5), creatives: [{ creative_id: creativeId }], ...o });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const r = await t.api('POST', `${P}/campaigns/${c.body.id}/start`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return c.body;
};
const stop = (c) => t.api('POST', `${P}/campaigns/${c.id}/pause`);
const CONSENT = { policy_version: 1, marketing: true };

test('ảnh tải lên được chuyển WebP 3 kích thước; file giả bị từ chối; video đọc theo đoạn', async () => {
  const send = (buf, name, api = t.api) => { const raw = new FormData(); raw.append('file', new Blob([buf]), name); return api('POST', `${P}/assets`, undefined, { raw }); };
  const png = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: '#1757ac' } }).png().toBuffer();
  const a = await send(png, 'ảnh bìa.png');
  assert.equal(a.status, 201);
  assert.equal(a.body.name, 'ảnh bìa.png');
  for (const w of [480, 960, 1600]) {
    const f = await s.call('GET', `/media/${a.body.id}/${w}`);
    assert.equal(f.headers.get('content-type'), 'image/webp');
    assert.equal((await sharp(f.body).metadata()).width, w);
  }
  assert.equal((await send(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'), 'a.png')).status, 422);
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(3_000_000, 5)]);
  const v = (await send(mp4, 'v.mp4')).body;
  const part = await s.call('GET', `/media/${v.id}/video`, { headers: { Range: 'bytes=4-11' } });
  assert.deepEqual([part.status, part.body.toString(), part.headers.get('content-range')], [206, 'ftypmp42', `bytes 4-11/${mp4.length}`]);
  assert.ok((await s.call('GET', `/media/${v.id}/video`)).body.equals(mp4));
  // Người khác tenant và nhà quảng cáo không dùng được file không phải của mình.
  const doc = { name: 'x', document: { blocks: [{ type: 'image', asset_id: a.body.id }, click] } };
  assert.equal((await other.api('POST', `${P}/creatives`, doc)).status, 422);
  assert.equal((await brand('POST', `${P}/creatives`, doc)).status, 422);
  const c = (await t.api('POST', `${P}/creatives`, doc)).body;
  assert.equal((await t.api('DELETE', `${P}/assets/${a.body.id}`)).body.code, 'ASSET_IN_USE');
  assert.ok(c.id);
});

test('duyệt trang: nhà quảng cáo gửi, quản trị duyệt; sửa bản đã duyệt không ảnh hưởng bản đang chạy', async () => {
  const c = (await brand('POST', `${P}/creatives`, { name: 'Của nhãn hàng', document: { blocks: [{ type: 'text', text: 'Bản một' }, click] } })).body;
  assert.equal((await brand('POST', `${P}/creatives/${c.id}/approve`)).status, 403);
  assert.equal((await t.api('POST', `${P}/creatives/${c.id}/approve`)).body.code, 'BAD_STATE', 'chưa gửi thì chưa duyệt được');
  await brand('POST', `${P}/creatives/${c.id}/submit`);
  assert.equal((await t.api('POST', `${P}/creatives/${c.id}/reject`, { reason: 'Sai logo' })).body.reject_reason, 'Sai logo');
  await brand('POST', `${P}/creatives/${c.id}/submit`);
  await t.api('POST', `${P}/creatives/${c.id}/approve`);
  const k = await campaign(c.id, { brand_user_id: brand.id });
  assert.equal((await open()).creative.blocks[0].text, 'Bản một');
  await brand('PUT', `${P}/creatives/${c.id}`, { name: 'Của nhãn hàng', document: { blocks: [{ type: 'text', text: 'Bản hai' }, click] } });
  assert.equal((await open()).creative.blocks[0].text, 'Bản một');
  await brand('POST', `${P}/creatives/${c.id}/submit`);
  await t.api('POST', `${P}/creatives/${c.id}/approve`);
  assert.equal((await open()).creative.blocks[0].text, 'Bản hai', 'duyệt xong có hiệu lực ngay');
  const full = (await t.api('GET', `${P}/creatives/${c.id}`)).body;
  assert.equal(full.versions.length, 2);
  const back = (await t.api('POST', `${P}/creatives/${c.id}/versions/${full.versions[1].id}/restore`)).body;
  assert.equal(back.status, 'draft');
  assert.equal((await t.api('GET', `${P}/creatives/${c.id}`)).body.document.blocks[0].text, 'Bản một');
  assert.equal((await brand('GET', `${P}/campaigns`)).body.data.length, 1);
  assert.equal((await owner('GET', `${P}/creatives/${c.id}`)).status, 404);
  assert.equal((await other.api('GET', `${P}/creatives/${c.id}`)).status, 404);
  await stop(k);
});

test('trang không có cách kết nối hoặc địa chỉ nguy hiểm bị từ chối', async () => {
  const send = (blocks) => t.api('POST', `${P}/creatives`, { name: 'x', document: { blocks } });
  assert.equal((await send([{ type: 'text', text: 'a' }])).status, 422);
  assert.equal((await send([{ type: 'link', label: 'a', url: 'javascript:alert(1)' }, click])).status, 422);
  assert.equal((await send([click, click])).status, 422);
  const draft = (await send([click])).body;
  const c = (await t.api('POST', `${P}/campaigns`, { name: 'x', starts_on: day(), ends_on: day(), creatives: [{ creative_id: draft.id }] })).body;
  assert.equal((await t.api('POST', `${P}/campaigns/${c.id}/start`)).body.code, 'CREATIVE_NOT_APPROVED');
});

test('chiến dịch: nơi áp dụng, tần suất, tạm dừng có hiệu lực ngay, trang mặc định khi không có quảng cáo', async () => {
  const c = await creative([click]);
  const k = await campaign(c.id, { targets: [{ type: 'category', target: 'market' }], freq_cap_daily: 2, landing_url: 'https://vnpt.vn/' });
  const a = await open();
  assert.ok(a.creative);
  assert.equal((await auth(a)).body.redirect_url, 'https://vnpt.vn/');
  assert.equal((await open(mac(), 2)).creative, null, 'bệnh viện không thuộc nơi áp dụng');
  assert.ok((await open(a.mac)).creative);
  assert.equal((await open(a.mac)).creative, null, 'đã xem 2 lần trong ngày');
  await stop(k);
  const none = await open();
  assert.equal(none.creative, null);
  assert.equal((await auth(none)).status, 200);
});

test('KPI ngày 100: nhiều khách cùng lúc không vượt, khách đang xem vẫn vào được', async () => {
  const k = await campaign((await creative([click])).id, { kpi_daily: 100, name: 'KPI 100' });
  const all = await Promise.all(Array.from({ length: 300 }, () => open()));
  const shown = all.filter((o) => o.creative);
  assert.equal(shown.length, 100);
  const done = await Promise.all(shown.map((o) => auth(o)));
  assert.ok(done.every((r) => r.status === 200));
  await auth(shown[0]);
  assert.equal((await open()).creative, null);
  await wait(1300);
  const row = (await t.api('GET', `${P}/campaigns?q=KPI`)).body.data[0];
  assert.equal(row.clicks_today, 100, 'bấm lại không tính thêm');
  await t.api('PATCH', `${P}/campaigns/${k.id}`, { name: 'KPI 100', starts_on: day(), ends_on: day(1), kpi_daily: 101, creatives: row.creatives.map(({ creative_id, weight }) => ({ creative_id, weight })) });
  assert.ok((await open()).creative, 'nâng KPI thì chạy tiếp ngay');
  await stop(k);
});

test('khảo sát: bắt buộc đồng ý, kiểm tra câu trả lời, khách đã trả lời không bị hỏi lại', async () => {
  const c = await creative([{ type: 'survey', purpose: 'Cải thiện dịch vụ', ask_gender: true, questions: [
    { key: 'ten', label: 'Tên', type: 'text', field: 'display_name', required: true }, { key: 'nam', label: 'Năm sinh', type: 'number', field: 'birth_year' },
    { key: 'mail', label: 'Email', type: 'text', field: 'email' }, { key: 'hl', label: 'Hài lòng?', type: 'single', options: ['Có', 'Không'], required: true }] }]);
  const k = await campaign(c.id);
  const o = await open();
  assert.deepEqual(o.auth_methods, ['survey']);
  assert.equal((await auth(o)).body.code, 'METHOD_NOT_ALLOWED', 'không né được khảo sát');
  const answers = { ten: 'Lan', nam: 1995, mail: 'lan@vidu.vn', hl: 'Có', gender: 'female' };
  assert.equal((await auth(o, { method: 'survey', answers })).body.code, 'CONSENT_REQUIRED');
  assert.equal((await auth(o, { method: 'survey', answers: { ten: 'Lan', hl: 'Có lẽ' }, consent: CONSENT })).body.code, 'SURVEY_INVALID');
  assert.equal((await auth(o, { method: 'survey', answers, consent: CONSENT })).status, 200);
  const again = await open(o.mac);
  assert.equal(again.returning, true);
  assert.equal((await auth(again)).status, 200);
  const g = (await t.api('GET', `${P}/guests?q=Lan`)).body.data[0];
  assert.deepEqual([g.display_name, g.email_mask, g.birth_year, g.gender], ['Lan', 'l***@vidu.vn', 1995, 'female']);
  const full = (await t.api('GET', `${P}/guests/${g.id}`)).body;
  assert.equal(full.email, 'lan@vidu.vn');
  assert.deepEqual(full.consents[0].purposes, ['wifi', 'stats', 'marketing']);
  assert.ok(!JSON.stringify((await s.db.query('SELECT * FROM survey_answers')).rows).includes('lan@vidu.vn'), 'email không lưu dạng rõ');
  await stop(k);
});

test('OTP: giới hạn gửi, sai 5 lần thì khóa mã, gộp thiết bị theo SĐT, SĐT được mã hóa', async () => {
  const k = await campaign((await creative([{ type: 'otp', purpose: 'Xác thực' }])).id);
  const o = await open();
  assert.equal((await otp(o, '123')).body.code, 'PHONE_INVALID');
  const sent = await otp(o, '0912 345 678');
  assert.equal(sent.status, 202);
  assert.equal((await otp(o, '+84912345678')).body.code, 'OTP_TOO_SOON');
  const bad = sent.body.preview === '000000' ? '111111' : '000000';
  const code = (x, c, phone = '0912345678') => auth(x, { method: 'otp', phone, code: c, consent: CONSENT });
  for (let i = 0; i < 5; i++) assert.equal((await code(o, bad)).body.code, 'OTP_INVALID');
  assert.equal((await code(o, sent.body.preview)).body.code, 'OTP_EXPIRED', 'mã đúng cũng không dùng được sau 5 lần sai');
  const later = () => s.db.query(`UPDATE otp_requests SET created_at = created_at - interval '61 seconds'`);
  const connect = async (x) => { await later(); return code(x, (await otp(x, '0912345678')).body.preview); };
  assert.equal((await connect(o)).status, 200);
  const o2 = await open();
  assert.equal((await connect(o2)).status, 200);
  const list = (await t.api('GET', `${P}/guests?q=0912345678`)).body.data;
  assert.equal(list.length, 1, 'hai máy cùng số là một khách');
  assert.equal(list[0].phone_mask, '0912***678');
  assert.equal((await s.db.query('SELECT 1 FROM guest_devices WHERE guest_id = $1', [list[0].id])).rowCount, 2);
  assert.ok(!(await s.db.query('SELECT g::text AS x FROM guests g')).rows.some((r) => r.x.includes('912345678')));
  await later(); await otp(o, '0912345678'); await later(); await otp(o, '0912345678'); await later();
  const sixth = await otp(o, '0912345678');
  assert.deepEqual([sixth.status, sixth.body.code], [429, 'OTP_RATE_LIMITED']);
  await stop(k);
});

test('OTP đúng nhưng thiết bị lỗi: thử lại không phải nhập mã mới', async () => {
  const k = await campaign((await creative([{ type: 'otp', purpose: 'Xác thực' }])).id);
  const o = await open();
  const { preview } = (await otp(o, '0987654321')).body;
  const set = (behavior) => t.api('PATCH', `${P}/networks/${t.network.id}`, { name: 'Mạng thử', config: { behavior }, session_defaults: {} });
  await set('fail');
  const r = await auth(o, { method: 'otp', phone: '0987654321', code: preview, consent: CONSENT });
  assert.equal(r.status, 503);
  await set('ok');
  assert.equal((await auth({ session_token: r.body.session_token })).status, 200);
  await stop(k);
});

test('voucher: giới hạn thiết bị, đúng địa điểm, hết hạn, thu hồi', async () => {
  const k = await campaign((await creative([{ type: 'voucher' }])).id);
  const batch = (o) => t.api('POST', `${P}/voucher-batches`, { name: 'Lô', quantity: 3, devices_per_code: 1, duration_min: 480, ...o });
  const b = (await batch({ location_id: loc.id, prefix: 'KS' })).body;
  const list = (await t.api('GET', `${P}/vouchers?batch_id=${b.id}`)).body.data;
  assert.equal(list.length, 3);
  assert.ok(list.every((v) => /^KS[A-HJKMNP-Z2-9]{6}$/.test(v.code)));
  const use = async (code, o) => auth(o ?? await open(), { method: 'voucher', code });
  const first = await open();
  assert.equal((await use(list[0].code.toLowerCase(), first)).status, 200);
  assert.equal((await use(list[0].code, await open(first.mac))).status, 200, 'cùng thiết bị dùng lại được');
  assert.equal((await use(list[0].code)).body.code, 'VOUCHER_DEVICE_LIMIT');
  assert.equal((await use(list[1].code, await open(mac(), 2))).body.code, 'VOUCHER_INVALID', 'sai địa điểm');
  await t.api('POST', `${P}/vouchers/${list[1].id}/revoke`);
  assert.equal((await use(list[1].code)).body.code, 'VOUCHER_INVALID');
  await s.db.query(`UPDATE vouchers SET expires_at = now() - interval '1 minute' WHERE id = $1`, [list[0].id]);
  assert.equal((await use(list[0].code, first)).body.code, 'VOUCHER_EXPIRED');
  const row = (await t.api('GET', `${P}/voucher-batches`)).body.data[0];
  assert.deepEqual([row.unused, row.expired, row.revoked], [1, 1, 1]);
  assert.equal((await batch({ quantity: 10_000, length: 6, alphabet: 'number' })).status, 422, 'mã quá dễ đoán');
  assert.equal((await batch({ quantity: 10_000 })).status, 201);
  assert.equal((await owner('POST', `${P}/voucher-batches`, { name: 'x', quantity: 1, duration_min: 60, location_id: loc2.id })).status, 422);
  assert.equal((await owner('GET', `${P}/voucher-batches`)).body.data.length, 1);
  await stop(k);
});

test('quyền xem khách: chủ địa điểm chỉ thấy khách của mình, dạng che; xuất phải có lý do và được ghi nhật ký', async () => {
  const mine = (await owner('GET', `${P}/guests`)).body.data;
  assert.ok(mine.length >= 2);
  assert.ok(!('phone_enc' in mine[0]));
  assert.equal((await owner('GET', `${P}/guests/${mine[0].id}`)).status, 403);
  assert.equal((await brand('GET', `${P}/guests`)).status, 403);
  assert.equal((await other.api('GET', `${P}/guests`)).body.data.length, 0);
  assert.equal((await owner('GET', `${P}/guests?location_id=${loc2.id}`)).body.data.length, 0);
  assert.equal((await t.api('POST', `${P}/guests/export`, { reason: '' })).status, 422);
  const x = await t.api('POST', `${P}/guests/export`, { reason: 'Gửi ưu đãi Tết' });
  assert.equal(x.body.subarray(0, 2).toString(), 'PK');
  const log = (await t.api('GET', `${P}/audit-logs?resource=guest`)).body.data;
  assert.deepEqual([log[0].action, log[0].after.reason], ['export', 'Gửi ưu đãi Tết']);
  assert.ok(log.some((l) => l.action === 'view_personal'));
});

test('khách tự xem, rút đồng ý và xóa dữ liệu; số liệu tổng không đổi', async () => {
  await wait(1300);
  const key = t.network.network_key;
  const total = async () => (await t.api('GET', `${P}/reports/overview?from=${day()}&to=${day()}`)).body.current.connections;
  const before = await total();
  await s.db.query('DELETE FROM otp_requests');
  const code = (await s.call('POST', `/portal/v1/privacy/${key}/otp`, { body: { phone: '0912345678', channel: 'sms' } })).body.preview;
  const r = (await s.call('POST', `/portal/v1/privacy/${key}/verify`, { body: { phone: '0912345678', code } })).body;
  assert.equal(r.guest.phone, '0912345678');
  const act = (action, token = r.token) => s.call('POST', '/portal/v1/privacy/act', { body: { token, action } });
  assert.equal((await act('delete', 'bịa')).status, 410);
  await act('withdraw');
  assert.equal((await s.db.query('SELECT 1 FROM consents WHERE guest_id = $1 AND withdrawn_at IS NULL', [r.guest.id])).rowCount, 0);
  const hashes = (await s.db.query('SELECT device_hash FROM guest_devices WHERE guest_id = $1', [r.guest.id])).rows.map((x) => x.device_hash);
  await act('delete');
  assert.equal((await s.db.query('SELECT 1 FROM guests WHERE id = $1', [r.guest.id])).rowCount, 0);
  assert.equal((await s.db.query('SELECT 1 FROM events WHERE device_hash = ANY($1)', [hashes])).rowCount, 0, 'lượt cũ không còn nối được với thiết bị');
  assert.equal(await total(), before);
  assert.equal((await s.call('GET', `/p/${key}/privacy`)).body.toString().includes('Chính sách bản đầu.'), true);
});

test('khách chỉ trả lời khảo sát: tự xem, xóa trên đúng trình duyệt đã gửi; thêm số điện thoại thì điều đã khai được giữ', async () => {
  const key = t.network.network_key, ap_mac = '02:aa:00:00:00:01';
  const visit = async (cookie, m = mac()) => {
    const r = await s.call('POST', '/portal/v1/sessions', { body: { network_key: key, query: { client_mac: m, ap_mac } }, headers: { 'User-Agent': ANDROID, ...(cookie && { cookie }) } });
    return { ...r.body, mac: m, cookie: cookie ?? r.headers.getSetCookie()[0].split(';')[0] };
  };
  const send = (o, body) => s.call('POST', `/portal/v1/sessions/${o.session_token}/auth`, { body: { ...body, consent: CONSENT }, headers: { cookie: o.cookie } });
  const mine = async (cookie) => (await s.call('POST', `/portal/v1/privacy/${key}/device`, { body: {}, headers: cookie ? { cookie } : {} })).body;
  const page = async (cookie) => (await s.call('GET', `/p/${key}/privacy`, { headers: cookie ? { cookie } : {} })).body.toString();
  const ask = await creative([{ type: 'survey', purpose: 'Thử', ask_gender: true, questions: [{ key: 'ten', label: 'Tên', type: 'text', field: 'display_name' }, { key: 'nam', label: 'Năm sinh', type: 'number', field: 'birth_year' }, { key: 'mail', label: 'Email', type: 'text', field: 'email' }] }]);
  const k = await campaign(ask.id);
  const a = await visit(), b = await visit();
  assert.equal((await send(a, { method: 'survey', answers: { ten: 'Hoa', nam: 1990, mail: 'hoa@vidu.vn', gender: 'female' } })).status, 200);
  assert.equal((await send(b, { method: 'survey', answers: { ten: 'Bình', nam: 1980 } })).status, 200);
  const g = await mine(a.cookie);
  assert.deepEqual([g.guest.display_name, g.guest.birth_year, g.guest.email], ['Hoa', 1990, 'hoa@vidu.vn']);
  assert.equal((await mine(null)).guest, null);
  assert.equal((await mine((await visit(null, a.mac)).cookie)).guest, null, 'biết địa chỉ MAC của người khác thì không xem được');
  assert.match(await page(a.cookie), /id="own"/);
  assert.doesNotMatch(await page(null), /id="own"/);
  await stop(k);
  // Cùng máy đó xác nhận một số đã có hồ sơ: hai hồ sơ gộp làm một, và từ đó phải dùng số điện thoại mới xem được.
  const k2 = await campaign((await creative([{ type: 'otp', purpose: 'Xác thực' }])).id);
  const verify = async (o) => send(o, { method: 'otp', phone: '0911222333', code: (await otp(o, '0911222333')).body.preview });
  assert.equal((await verify(await visit())).status, 200);
  await s.db.query(`UPDATE otp_requests SET created_at = created_at - interval '61 seconds'`);
  assert.equal((await verify(await visit(a.cookie, a.mac))).status, 200);
  const list = (await t.api('GET', `${P}/guests?q=0911222333`)).body.data;
  const full = (await t.api('GET', `${P}/guests/${list[0].id}`)).body;
  assert.deepEqual([list.length, full.display_name, full.birth_year, full.gender, full.email, full.phone], [1, 'Hoa', 1990, 'female', 'hoa@vidu.vn', '0911222333']);
  assert.equal((await mine(a.cookie)).guest, null);
  await stop(k2);
  const own = await mine(b.cookie);
  assert.equal((await s.call('POST', '/portal/v1/privacy/act', { body: { token: own.token, action: 'delete' } })).status, 200);
  assert.equal((await mine(b.cookie)).guest, null);
  assert.equal((await t.api('GET', `${P}/guests?q=Bình`)).body.data.length, 0);
});

test('hồ sơ quá hạn lưu bị xóa khi máy chủ chạy việc định kỳ; chính sách cũ được giữ', async () => {
  await t.api('PUT', `${P}/settings`, { otp_sms: 'simulator', retention_months: 1, policy: 'Chính sách bản hai.' });
  assert.equal((await t.api('GET', `${P}/settings`)).body.policy_version, 2);
  assert.equal((await s.db.query('SELECT count(*)::int AS n FROM privacy_policies WHERE tenant_id = $1', [t.id])).rows[0].n, 2);
  await s.db.query(`UPDATE guests SET last_seen_at = now() - interval '40 days' WHERE display_name = 'Lan'`);
  const s2 = await start({ port: 5604, reset: false });
  await wait(800);
  await s2.stop();
  assert.equal((await s.db.query(`SELECT 1 FROM guests WHERE display_name = 'Lan'`)).rowCount, 0);
});

test('báo cáo quảng cáo khớp bảng sự kiện; nhà quảng cáo chỉ thấy chiến dịch của mình', async () => {
  const k = await campaign((await creative([click])).id, { brand_user_id: brand.id, name: 'Đo số' });
  for (let i = 0; i < 4; i++) { const o = await open(); await view(o); if (i < 3) await auth(o); }
  await wait(1300);
  const q = `${P}/reports/overview?from=${day()}&to=${day()}`;
  const r = (await t.api('GET', `${q}&campaign_id=${k.id}`)).body;
  assert.deepEqual([r.current.ad_views, r.current.clicks, r.current.opens], [4, 3, 4]);
  assert.deepEqual([r.campaigns.length, r.campaigns[0].views, r.campaigns[0].clicks], [1, 4, 3]);
  const all = (await t.api('GET', q)).body.current;
  const raw = (await s.db.query(`SELECT count(*) FILTER (WHERE type = 'click')::int AS c, count(*) FILTER (WHERE type = 'impression' AND campaign_id IS NOT NULL)::int AS i FROM events WHERE tenant_id = $1`, [t.id])).rows[0];
  assert.deepEqual([all.clicks, all.ad_views], [raw.c, raw.i]);
  const b = (await brand('GET', q)).body;
  assert.ok(b.campaigns.length >= 1 && b.campaigns.every((c) => ['Đo số', 'Chiến dịch'].includes(c.name)));
  assert.ok(b.current.clicks < all.clicks);
  assert.equal((await t.api('GET', `${P}/reports/export?from=${day()}&to=${day()}`)).body.subarray(0, 2).toString(), 'PK');
  await stop(k);
});

test('liên kết chia sẻ: chỉ số liệu tổng hợp, đúng bản đã chia sẻ, hết hạn và thu hồi được', async () => {
  const c = await creative([{ type: 'text', text: 'Bản chia sẻ' }, click], 'Để chia sẻ');
  const k = await campaign(c.id, { name: 'Chia sẻ số liệu', brand_user_id: brand.id });
  const o = await open(); await view(o); await auth(o); await wait(1300);
  const share = async (kind, id, api = t.api) => { const r = await api('POST', `${P}/shares`, { kind, id }); return r.status === 201 ? r.body.url.split('/').pop() : r.status; };
  const read = (token) => s.call('GET', `/portal/v1/shared/${token}`);
  const a = await share('campaign', k.id, brand);
  const r = (await read(a)).body;
  assert.deepEqual([r.name, r.views, r.clicks, r.devices, r.days.length], ['Chia sẻ số liệu', 1, 1, 1, 1]);
  assert.deepEqual(Object.keys(r).sort(), ['clicks', 'days', 'devices', 'ends_on', 'expires_at', 'kind', 'kpi_total', 'name', 'starts_on', 'tenant_name', 'views']);
  assert.equal(await share('campaign', k.id, owner), 403);
  assert.equal(await share('campaign', k.id, other.api), 404);
  assert.equal(await share('creative', c.id, brand), 404);
  const d = await share('creative', c.id);
  await t.api('PUT', `${P}/creatives/${c.id}`, { name: 'Để chia sẻ', document: { blocks: [{ type: 'text', text: 'Đang sửa dở' }, click] } });
  assert.equal((await read(d)).body.document.blocks[0].text, 'Bản chia sẻ');
  assert.ok(!JSON.stringify((await s.db.query('SELECT * FROM share_links')).rows).includes(a), 'chỉ lưu bản băm của mã');
  assert.equal((await t.api('POST', `${P}/shares/revoke`, { kind: 'campaign', id: k.id })).body.count, 1);
  assert.equal((await read(a)).status, 404);
  await s.db.query(`UPDATE share_links SET expires_at = now() - interval '1 second'`);
  assert.equal((await read(d)).status, 404);
  assert.equal((await read('bịa')).status, 404);
  await stop(k);
});

test('chiến dịch theo địa điểm: đúng nơi áp dụng, đổi ưu tiên có hiệu lực ngay', async () => {
  const c1 = await creative([{ type: 'text', text: 'Một' }, click]), c2 = await creative([{ type: 'text', text: 'Hai' }, click]);
  const a = await campaign(c1.id, { name: 'Một', priority: 9, targets: [{ type: 'category', target: 'market' }] });
  const b = await campaign(c2.id, { name: 'Hai', priority: 3 });
  const at = async (l, api = t.api) => (await api('GET', `${P}/campaigns?status=running&location_id=${l.id}`)).body.data.map((c) => c.name).sort();
  assert.deepEqual(await at(loc), ['Hai', 'Một']);
  assert.deepEqual(await at(loc2), ['Hai']);
  assert.deepEqual(await at(loc2, owner), [], 'không xem được địa điểm của người khác');
  assert.equal((await open()).creative.blocks[0].text, 'Một');
  assert.equal((await t.api('PATCH', `${P}/campaigns/${b.id}/priority`, { priority: 10 })).status, 200);
  assert.equal((await open()).creative.blocks[0].text, 'Hai');
  assert.equal((await t.api('PATCH', `${P}/campaigns/${b.id}/priority`, { priority: 11 })).status, 422);
  assert.equal((await t.api('PATCH', `${P}/campaigns/${b.id}/priority`, {})).status, 422);
  assert.equal((await brand('PATCH', `${P}/campaigns/${b.id}/priority`, { priority: 1 })).status, 403);
  await stop(a); await stop(b);
});

test('vì sao chưa hiện: bản nháp, đang hiện, bị chiến dịch khác lấn; đúng quyền xem', async () => {
  const cr = await creative([{ type: 'text', text: 'Vì sao' }, click]);
  const why = async (c, api = t.api) => { const r = await api('GET', `${P}/campaigns/${c.id}/why`); return { status: r.status, state: r.body.state, text: (r.body.reasons ?? []).map((x) => x.text).join(' | '), body: r.body }; };
  const draft = (await t.api('POST', `${P}/campaigns`, { name: 'Nháp thử', starts_on: day(-1), ends_on: day(5), creatives: [{ creative_id: cr.id }], targets: [{ type: 'category', target: 'market' }] })).body;
  assert.match((await why(draft)).text, /bản nháp/);
  await t.api('POST', `${P}/campaigns/${draft.id}/start`);
  const on = await why(draft);
  assert.equal(on.state, 'on', on.text);
  assert.equal(on.body.last_shown_at, null);
  assert.equal((await open()).creative.blocks[0].text, 'Vì sao', 'cổng khách đúng là đang hiện');
  const big = await campaign(cr.id, { name: 'Ưu tiên cao', priority: 9 });
  const lost = await why(draft);
  assert.equal(lost.state, 'off'); assert.match(lost.text, /"Ưu tiên cao" \(ưu tiên 9\)/);
  assert.equal((await why(draft, owner)).status, 200);
  assert.equal((await why(draft, brand)).status, 404);
  assert.equal((await why(draft, other.api)).status, 404);
  await stop(big);
  assert.equal((await why(draft)).state, 'on');
  await stop(draft);
  assert.match((await why(draft)).text, /tạm dừng/);
});

test('chiến dịch nhiều nội dung: mỗi điểm WiFi một kiểu, đúng giờ; nhân bản giữ lịch riêng', async () => {
  const text = (x) => ({ type: 'text', text: x });
  const a = await creative([text('Nút bấm'), click]), b = await creative([text('Khảo sát'), { type: 'survey', purpose: 'Thử', questions: [{ key: 'q', label: 'Tốt?', type: 'text' }] }]), n = await creative([text('Giờ khác'), click]);
  const hour = new Date(Date.now() + 7 * 3600_000).getUTCHours();
  const later = hour < 12 ? { from: '13:00', to: '24:00' } : { from: '00:00', to: '11:00' };
  const contents = [{ creative_id: b.id, targets: [{ type: 'location', target: loc.id }] }, { creative_id: a.id, targets: [{ type: 'location', target: loc2.id }] }, { creative_id: n.id, day_parts: [later], weight: 100 }];
  const c = await campaign(a.id, { name: 'Nhiều nội dung', creatives: contents });
  const first = async (ap) => (await open(mac(), ap)).creative.blocks[0].text;
  assert.deepEqual([await first(1), await first(2)], ['Khảo sát', 'Nút bấm']);
  const got = (await t.api('GET', `${P}/campaigns?q=${encodeURIComponent('Nhiều nội dung')}`)).body.data[0].creatives;
  assert.deepEqual(got.map((x) => [x.creative_id, x.targets.length, x.day_parts.length]), [[b.id, 1, 0], [a.id, 1, 0], [n.id, 0, 1]], 'giữ đúng thứ tự');
  const copy = (await t.api('POST', `${P}/campaigns/${c.id}/clone`)).body;
  const same = (await t.api('GET', `${P}/campaigns?q=${encodeURIComponent('Nhiều nội dung (bản sao)')}`)).body.data.find((x) => x.id === copy.id).creatives;
  assert.deepEqual(same, got);
  const save = (o) => t.api('PATCH', `${P}/campaigns/${c.id}`, { name: 'Nhiều nội dung', starts_on: day(-1), ends_on: day(5), creatives: contents, ...o });
  assert.equal((await save({ split: 'test' })).status, 422, 'A/B không đi cùng lịch riêng');
  assert.equal((await save({ creatives: [{ creative_id: a.id, targets: [{ type: 'location', target: a.id }] }] })).status, 422, 'nơi không tồn tại');
  assert.equal((await save({ creatives: [{ creative_id: a.id, starts_on: day(3), ends_on: day(1) }] })).status, 422);
  assert.equal((await save({ creatives: [{ creative_id: a.id, targets: [{ type: 'location', target: loc2.id }] }] })).status, 200);
  assert.equal(await first(2), 'Nút bấm');
  assert.notEqual((await open()).creative?.blocks[0].text, 'Khảo sát', 'đổi có hiệu lực ngay');
  assert.match((await t.api('GET', `${P}/campaigns/${c.id}/why`)).body.reasons.map((x) => x.text).join(), /không có nội dung nào được đặt cho/);
  await stop(c);
});

test('miễn phí cho thuê bao Vinaphone: chỉ gửi mã cho đầu số Vinaphone', async () => {
  const cr = await creative([{ type: 'otp', carrier: 'vinaphone', purpose: 'Xác nhận thuê bao' }], 'Vinaphone');
  const kinds = (await t.api('GET', `${P}/creatives?q=Vinaphone`)).body.data[0].kinds;
  assert.deepEqual(kinds, ['vinaphone']);
  const c = await campaign(cr.id, { name: 'Vinaphone', priority: 10 });
  const o = await open();
  assert.deepEqual(o.auth_methods, ['otp']);
  const refused = await otp(o, '0981112223');
  assert.deepEqual([refused.status, refused.body.code], [422, 'CARRIER_NOT_ALLOWED']);
  assert.equal((await auth(o)).status, 409, 'không có đường bấm để vào thẳng');
  assert.equal((await auth(o, { method: 'otp', phone: '0981112223', code: '000000', consent: { ...CONSENT, policy_version: o.policy_version } })).body.code, 'CARRIER_NOT_ALLOWED');
  const sent = await otp(o, '0941112223');
  assert.equal(sent.status, 202, JSON.stringify(sent.body));
  const done = await auth(o, { method: 'otp', phone: '0941112223', code: sent.body.preview, consent: { ...CONSENT, policy_version: o.policy_version } });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  await stop(c);
});

test('mục cần chú ý theo quyền; báo cáo lọc theo trang quảng cáo', async () => {
  const list = async (api) => (await api('GET', `${P}/attention`)).body.data.map((x) => x.text);
  const c = (await brand('POST', `${P}/creatives`, { name: 'Chờ', document: { blocks: [click] } })).body;
  await brand('POST', `${P}/creatives/${c.id}/submit`);
  assert.ok((await list(t.api)).includes('1 trang quảng cáo chờ duyệt'));
  assert.ok(!(await list(brand)).some((x) => x.includes('chờ duyệt')));
  await t.api('POST', `${P}/creatives/${c.id}/reject`, { reason: 'Sửa lại' });
  assert.ok((await list(brand)).some((x) => x.includes('bị từ chối')));
  assert.ok(!(await list(t.api)).some((x) => x.includes('chờ duyệt')));
  assert.deepEqual(await list(other.api), []);
  const q = `${P}/reports/overview?from=${day()}&to=${day()}`;
  const all = (await t.api('GET', q)).body;
  const row = all.campaigns[0];
  const id = (await s.db.query('SELECT creative_id FROM campaign_creatives WHERE campaign_id = $1', [row.id])).rows[0].creative_id;
  const one = (await t.api('GET', `${q}&creative_id=${id}`)).body;
  assert.ok(one.current.ad_views > 0 && one.current.ad_views < all.current.ad_views);
  assert.ok(one.campaigns.every((k) => k.creative_name === row.creative_name));
});

test('chiến dịch chọn Wifi Network: hẹn giờ, mục tiêu lượt truy cập và khảo sát ở từng mạng, đúng quyền', async () => {
  const cr = await creative([{ type: 'text', text: 'Theo mạng' }, click]);
  const second = (await t.api('POST', `${P}/networks`, { name: 'Mạng hai', vendor: 'simulator', config: { behavior: 'ok' }, session_defaults: {} })).body;
  const plan = { network_id: t.network.id };
  const targets = [{ type: 'network', target: t.network.id }];
  const save = async (c, creativeId, networks, o = {}, api = t.api) => api('PATCH', `${P}/campaigns/${c.id}`, { name: c.name, starts_on: day(-1), ends_on: day(5), creatives: [{ creative_id: creativeId }], targets, networks, ...o });
  const c = await campaign(cr.id, { name: 'Theo mạng', targets: [{ type: 'network', target: second.id }] });
  const put = (o) => save(c, cr.id, o ? [{ ...plan, ...o }] : []);
  const shown = async () => (await open()).creative?.blocks[0].text;
  const here = async () => (await t.api('GET', `${P}/networks/${t.network.id}/campaigns`)).body.data.map((x) => x.name);
  const running = async () => (await t.api('GET', `${P}/networks`)).body.data.find((n) => n.id === t.network.id).campaigns_running;
  assert.equal(await shown(), undefined, 'chỉ chạy ở mạng đã chọn');
  assert.deepEqual(await here(), []);
  assert.equal((await put()).status, 200);
  assert.equal(await shown(), 'Theo mạng');
  assert.deepEqual([await running(), await here()], [['Theo mạng'], ['Theo mạng']]);
  await put({ starts_at: `${day(1)}T08:00` });
  assert.equal(await shown(), undefined); assert.deepEqual(await running(), []);
  assert.match((await t.api('GET', `${P}/campaigns/${c.id}/why`)).body.reasons.map((r) => r.text).join(), /Ngoài giờ hẹn/);
  for (const o of [{ starts_at: `${day(9)}T08:00` }, { starts_at: `${day(1)}T08:00`, ends_at: `${day(1)}T07:00` }, { goal_type: 'visits' }, { starts_at: '2026-02-31T08:00' }, { network_id: second.id }]) assert.equal((await put(o)).status, 422, JSON.stringify(o));
  // Mục tiêu 2 lượt: khách thứ hai vẫn vào được, khách sau không thấy nữa. Đổi sang chỉ báo thì hiện lại, số đã đếm được giữ.
  await put({ goal_type: 'visits', goal_value: 2 });
  assert.equal((await auth(await open())).status, 200);
  assert.equal(await shown(), 'Theo mạng');
  const last = await open();
  assert.equal((await auth(last)).status, 200); await auth(last);
  assert.equal(await shown(), undefined, 'dừng ngay, không đợi 60 giây');
  await wait(1300);
  const got = (await t.api('GET', `${P}/campaigns/${c.id}`)).body;
  assert.deepEqual([got.plans.length, got.plans[0].done], [1, 2], 'bấm lại trong cùng một phiên không tính thêm');
  assert.match((await t.api('GET', `${P}/attention`)).body.data.map((x) => x.text).join(), /"Theo mạng" đã đạt mục tiêu ở Mạng thử/);
  await put({ goal_type: 'visits', goal_value: 2, on_goal: 'report' });
  assert.equal(await shown(), 'Theo mạng');
  const copy = (await t.api('POST', `${P}/campaigns/${c.id}/clone`)).body;
  assert.equal((await t.api('GET', `${P}/campaigns/${copy.id}`)).body.plans[0].goal_value, 2);
  await stop(c);
  // Khảo sát
  const page = await creative([{ type: 'survey', purpose: 'Thử', questions: [{ key: 'q', label: 'Hài lòng?', type: 'single', options: ['Có', 'Không'], required: true }] }]);
  const sv = await campaign(page.id, { name: 'Phiếu', targets, networks: [{ ...plan, goal_type: 'surveys', goal_value: 1 }] });
  const g = await open();
  assert.equal((await auth(g, { method: 'survey', answers: { q: 'Có' }, consent: { ...CONSENT, policy_version: g.policy_version } })).status, 200);
  assert.equal((await open()).creative, null);
  await stop(sv);
  // Quyền
  assert.equal((await save(c, cr.id, [], {}, brand)).status, 403);
  assert.equal((await brand('GET', `${P}/campaigns/${c.id}`)).status, 404);
  assert.equal((await other.api('GET', `${P}/campaigns/${c.id}`)).status, 404);
  assert.equal((await other.api('GET', `${P}/networks/${t.network.id}/campaigns`)).status, 404);
  assert.equal((await owner('GET', `${P}/networks/${t.network.id}/campaigns`)).status >= 403, true);
  assert.equal((await put({ network_id: other.network.id })).status, 422);
});

test('nhiều sóng (SSID) trong một mạng, chiến dịch chọn sóng, chọn thẳng AP và giới hạn phiên riêng', async () => {
  const ids = [1, 2, 3].map(() => crypto.randomUUID());
  const net = (ssids) => t.api('PATCH', `${P}/networks/${t.network.id}`, { name: 'Mạng thử', config: { behavior: 'ok' }, session_defaults: {}, ssids });
  const ssids = [{ id: ids[0], name: 'Sóng Khách' }, { id: ids[1], name: 'Sóng VIP', kind: 'vip', vlan: 20, limits: { duration_min: 240 } }, { id: ids[2], name: 'Nội bộ', kind: 'staff', limits: { duration_min: 600 } }];
  assert.equal((await net([ssids[0], { ...ssids[1], name: 'Sóng Khách' }])).status, 422, 'trùng tên');
  assert.equal((await net([{ ...ssids[1], vlan: 5000 }])).status, 422);
  assert.equal((await net(ssids)).status, 200);
  assert.equal((await net()).body.ssids.length, 3, 'không gửi thì giữ nguyên');
  const at = async (ssid, ap = 1) => {
    const r = await s.call('POST', '/portal/v1/sessions', { body: { network_key: t.network.network_key, query: { client_mac: mac(), ap_mac: `02:aa:00:00:00:0${ap}`, ssid } }, headers: { 'User-Agent': ANDROID } });
    return [r.body.creative?.blocks[0].text ?? null, r.body.duration_min];
  };
  const page = async (text) => (await creative([{ type: 'text', text }, click])).id;
  const all = await campaign(await page('Chung'), { name: 'Chung', priority: 9 });
  assert.deepEqual([await at('Sóng Khách'), await at('Sóng VIP'), await at('Nội bộ'), await at('Lạ')], [['Chung', 60], ['Chung', 240], [null, 600], ['Chung', 60]]);
  const targets = [{ type: 'network', target: t.network.id }];
  const vip = await campaign(await page('VIP'), { name: 'Cho VIP', priority: 10, targets, networks: [{ network_id: t.network.id, ssids: [ids[1]] }], session_limits: { duration_min: 90 } });
  assert.deepEqual([await at('Sóng Khách'), await at('Sóng VIP')], [['Chung', 60], ['VIP', 90]]);
  assert.equal((await t.api('POST', `${P}/campaigns`, { name: 'x', starts_on: day(), ends_on: day(5), creatives: [{ creative_id: await page('x') }], targets, networks: [{ network_id: t.network.id, ssids: [crypto.randomUUID()] }] })).status, 422);
  const gone = await net([ssids[0]]);
  assert.deepEqual([gone.status, gone.body.code], [409, 'SSID_IN_USE']);
  const copy = (await t.api('POST', `${P}/campaigns/${vip.id}/clone`)).body;
  const got = (await t.api('GET', `${P}/campaigns/${copy.id}`)).body;
  assert.deepEqual([got.session_limits, got.plans[0].ssids, got.plans[0].ssid_names], [{ duration_min: 90 }, [ids[1]], ['Sóng VIP']]);
  await stop(vip);
  // Chọn thẳng AP
  const aps = (await t.api('GET', `${P}/access-points?network_id=${t.network.id}`)).body.data;
  const b = aps.find((a) => a.name === 'B');
  const one = await campaign(await page('Riêng AP B'), { name: 'Riêng AP', priority: 1, targets: [{ type: 'ap', target: b.id }], networks: [{ network_id: t.network.id, starts_at: `${day(-1)}T00:00` }] });
  assert.deepEqual([(await at('', 1))[0], (await at('', 2))[0]], ['Chung', 'Riêng AP B']);
  const row = (await t.api('GET', `${P}/campaigns/${one.id}`)).body.targets[0];
  assert.deepEqual([row.name, row.network_id], ['B', t.network.id]);
  assert.match((await t.api('GET', `${P}/campaigns/${all.id}/why`)).body.reasons.map((r) => r.text).join(), /"Riêng AP".*tại AP B/);
  assert.equal((await t.api('GET', `${P}/campaigns/${one.id}/why`)).body.state, 'on');
  assert.deepEqual((await t.api('GET', `${P}/networks/${t.network.id}/campaigns`)).body.data.map((x) => x.name).sort(), ['Chung', 'Riêng AP']);
  const own = (await other.api('POST', `${P}/creatives`, { name: 'x', document: { blocks: [click] } })).body;
  const theirs = await other.api('POST', `${P}/campaigns`, { name: 'x', starts_on: day(), ends_on: day(5), creatives: [{ creative_id: own.id }], targets: [{ type: 'ap', target: b.id }] });
  assert.deepEqual([theirs.status, theirs.body.title], [422, 'Có nơi áp dụng không còn tồn tại'], JSON.stringify(theirs.body));
  await stop(one); await stop(all);
});
test('mã tự viết: chạy trong khung cách ly, ảnh phải thuộc thư viện của đơn vị, vẫn cần một cách kết nối', async () => {
  const code = { type: 'code', html: '<h1>Chào</h1><button data-wifi="connect">Vào mạng</button><script>alert(1)</script>', css: 'h1{color:red}', js: 'WiFi.place' };
  const post = (blocks) => t.api('POST', `${P}/creatives`, { name: 'Mã', document: { blocks } });
  assert.equal((await post([code])).status, 422, 'thiếu khối kết nối dự phòng');
  assert.equal((await post([code, code, click])).status, 422);
  assert.equal((await post([{ ...code, html: '  ' }, click])).status, 422);
  assert.equal((await post([{ ...code, js: 'x'.repeat(40_001) }, click])).status, 422);
  assert.equal((await post([{ ...code, html: '<img src="/media/01a2b713-4f60-72a3-b911-3ab37af29ec0/960">' }, click])).status, 422, 'ảnh không có trong thư viện');
  const k = await campaign((await creative([code, click])).id, { priority: 10 });
  const o = await open();
  assert.deepEqual(o.creative.blocks[0].html, code.html);
  assert.equal((await auth(o)).status, 200);
  await stop(k);
  const frame = await s.call('GET', '/static/code.html'), csp = frame.headers.get('content-security-policy');
  assert.match(csp, /^sandbox allow-scripts; default-src 'none'/);
  assert.ok(!/allow-same-origin|connect-src|\*/.test(csp));
  assert.match(csp, /form-action 'none'.*frame-ancestors 'self'/);
  assert.equal((await s.call('GET', '/static/render.js')).headers.get('cache-control'), 'no-cache', 'bản mới phải tới trình duyệt ngay');
});
test('kết quả khảo sát: đủ phiếu, số tổng hợp, xuất Excel không kèm số điện thoại, đúng quyền, bỏ khách đã rút đồng ý', async () => {
  const page = await creative([{ type: 'survey', purpose: 'Thống kê', ask_gender: true, questions: [
    { key: 'ten', label: 'Tên của bạn', type: 'text', required: true, field: 'display_name' }, { key: 'nam', label: 'Năm sinh', type: 'number', field: 'birth_year' },
    { key: 'hl', label: 'Hài lòng?', type: 'single', options: ['Có', 'Không'] }] }, click], 'Khảo sát tổng hợp');
  const c = await campaign(page.id, { priority: 10 });
  const year = new Date().getFullYear(), send = async (answers) => {
    const o = await open(undefined, 1);
    const r = await auth(o, { method: 'survey', answers, consent: { policy_version: o.policy_version, marketing: false } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  };
  await send({ ten: 'An Khảo Sát', nam: year - 20, hl: 'Có', gender: 'female' });
  await send({ ten: 'Chỉ Có Tên' });
  await send({ ten: 'Bình', nam: year - 40, hl: 'Không', gender: 'male' });
  await stop(c);
  await wait(1500); // sự kiện được ghi theo đợt
  const r = (await t.api('GET', `${P}/surveys/${page.id}`)).body;
  assert.equal(r.total, 3, 'phiếu chỉ có tên cũng được tính');
  assert.deepEqual(r.rows.map((x) => x.display_name), ['Bình', 'Chỉ Có Tên', 'An Khảo Sát']);
  assert.deepEqual(r.columns.map((q) => q.key), ['hl']);
  const of = (label) => r.summary.find((s) => s.label === label);
  assert.equal(of('Độ tuổi').average, 30);
  assert.deepEqual(of('Độ tuổi').rows.filter((x) => x.count).map((x) => x.name), ['18 đến 24', '35 đến 44']);
  assert.deepEqual(of('Hài lòng?').rows, [{ name: 'Có', count: 1 }, { name: 'Không', count: 1 }]);
  assert.equal((await t.api('GET', `${P}/surveys`)).body.data.find((x) => x.id === page.id).responses, 3);
  assert.equal((await t.api('POST', `${P}/surveys/${page.id}/export`, { reason: '' })).status, 422);
  const x = await t.api('POST', `${P}/surveys/${page.id}/export`, { reason: 'Kiểm thử xuất phiếu' });
  assert.equal(x.status, 200);
  assert.equal(x.body.subarray(0, 2).toString(), 'PK');
  assert.equal((await s.db.query(`SELECT detail FROM audit_logs WHERE action = 'export' AND resource = 'survey'`).catch(() => s.db.query(`SELECT * FROM audit_logs WHERE action = 'export' AND resource = 'survey'`))).rows.length, 1);
  assert.equal((await other.api('GET', `${P}/surveys/${page.id}`)).status, 404, 'đơn vị khác không xem được');
  assert.equal((await owner('GET', `${P}/surveys/${page.id}`)).body.total, 3, 'chủ địa điểm thấy phiếu ở nơi của mình');
  await s.db.query(`UPDATE consents SET withdrawn_at = now() WHERE guest_id = (SELECT id FROM guests WHERE display_name = 'Bình' ORDER BY id DESC LIMIT 1)`);
  assert.equal((await t.api('GET', `${P}/surveys/${page.id}`)).body.total, 2);
});
