import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { start } from './helpers.mjs';

let s, t;
before(async () => { s = await start({ port: 18098 }); t = await s.tenant('thuonghieu'); });
after(() => s?.stop());

test('mẫu theo ngành đều dựng được trang', async () => {
  const { data, industries } = (await t.api('GET', '/api/v1/creatives/templates')).body;
  assert.ok(data.length >= 18);
  for (const i of industries) assert.ok(data.some((x) => x.industry === i.id), i.id);
  for (const x of data) assert.equal((await t.api('POST', '/api/v1/creatives', { name: x.name, document: x.document })).status, 201, x.id);
});

test('logo, màu của đơn vị hiện ở trang chào và không mất khi sửa cấu hình khác', async () => {
  const png = await sharp({ create: { width: 300, height: 100, channels: 4, background: '#a32' } }).png().toBuffer();
  const form = new FormData();
  form.append('file', new Blob([png], { type: 'image/png' }), 'logo.png');
  const token = (await s.login('thuonghieu-admin')).token;
  const asset = await (await fetch(`${s.base}/api/v1/assets`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form })).json();
  const brand = { brand_name: 'Quán Mẫu', brand_logo: asset.id, brand_accent: '#8a4b1f' };
  assert.equal((await t.api('PUT', '/api/v1/settings/brand', brand)).status, 200);
  const before = (await t.api('GET', '/api/v1/settings')).body;
  assert.equal((await t.api('PUT', '/api/v1/settings', { ...before, privacy_contact: 'a@b.vn' })).status, 200);
  assert.equal((await t.api('GET', '/api/v1/settings')).body.brand_logo, asset.id);
  assert.equal((await t.api('GET', '/api/v1/me')).body.brand_name, 'Quán Mẫu');
  const html = (await s.call('GET', `/p/${t.network.network_key}`)).body.toString();
  assert.match(html, new RegExp(`/media/${asset.id}/480`));
  assert.match(html, /--accent:#8a4b1f/);
  assert.equal((await t.api('DELETE', `/api/v1/assets/${asset.id}`)).status, 409);
  const other = await s.tenant('khac');
  assert.equal((await other.api('PUT', '/api/v1/settings/brand', brand)).status, 422, 'không dùng được ảnh của đơn vị khác');
});

test('tên miền riêng chỉ dùng sau khi kiểm tra đạt', async () => {
  const put = (domain, api = t.api) => api('PUT', '/api/v1/settings/domain', { domain });
  assert.equal((await put('https://sai')).status, 422);
  assert.equal((await put('wifi.khong-co-that.invalid')).status, 200);
  assert.equal((await t.api('POST', '/api/v1/settings/domain/check')).body.ok, false);
  await put('wifi.mau.vn');
  const guide = async () => (await t.api('GET', `/api/v1/networks/${t.network.id}/setup-guide`)).body;
  assert.ok((await guide()).portal_url.startsWith(s.base));
  assert.equal((await s.call('GET', '/tls-allowed?domain=wifi.mau.vn')).status, 200);
  assert.equal((await s.call('GET', '/tls-allowed?domain=la.vn')).status, 404);
  await s.db.query(`UPDATE tenants SET domain_ok_at = now() WHERE id = $1`, [t.id]);
  assert.ok((await guide()).portal_url.startsWith('https://wifi.mau.vn/p/'));
  assert.equal((await guide()).walled_garden[0], 'wifi.mau.vn');
  // Đơn vị khác khai cùng tên miền cũng không chiếm được.
  const other = await s.tenant('khac2');
  assert.equal((await put('wifi.mau.vn', other.api)).status, 200);
  await assert.rejects(s.db.query(`UPDATE tenants SET domain_ok_at = now() WHERE id = $1`, [other.id]), /tenants_domain/);
  await s.db.query(`UPDATE tenants SET domain_error = 'hỏng' WHERE id = $1`, [t.id]);
  assert.ok((await t.api('GET', '/api/v1/attention')).body.data.some((x) => x.kind === 'domain'));
});
