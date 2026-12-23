import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helpers.mjs';

const P = '/api/v1';
const day = (n = 0) => new Date(Date.now() + 7 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
let s, t, other, brand, A, B, C;
before(async () => {
  s = await start({ port: 5608 });
  t = await s.tenant('ab');
  other = await s.tenant('ab-khac');
  const u = await s.user(t.id, 'ab-hang', 'brand');
  await s.user(t.id, 'ab-chu', 'location_owner');
  brand = Object.assign(s.as((await s.login('ab-hang')).token), { id: u.id });
  A = await creative('A'); B = await creative('B'); C = await creative('C');
});
after(() => s?.stop());

const creative = async (name) => {
  const c = await t.api('POST', `${P}/creatives`, { name, document: { blocks: [{ type: 'text', text: name }, { type: 'connect' }] } });
  assert.equal((await t.api('POST', `${P}/creatives/${c.body.id}/approve`)).status, 200);
  return c.body.id;
};
const body = (ids, o = {}) => ({ name: 'Thử', starts_on: day(-1), ends_on: day(5), creatives: ids.map((creative_id) => ({ creative_id })), ...o });
const run = async (ids, o) => {
  const c = await t.api('POST', `${P}/campaigns`, body(ids, o));
  assert.equal(c.status, 201, JSON.stringify(c.body));
  assert.equal((await t.api('POST', `${P}/campaigns/${c.body.id}/start`)).status, 200);
  return c.body.id;
};
const end = (id) => t.api('POST', `${P}/campaigns/${id}/pause`);
const mac = (i) => `02:20:00:00:${(i >> 8).toString(16).padStart(2, '0')}:${(i & 255).toString(16).padStart(2, '0')}`;
const seen = async (i) => (await s.call('POST', '/portal/v1/sessions', { body: { network_key: t.network.network_key, query: { client_mac: mac(i) } } })).body.creative.blocks[0].text;
/** Ghi sẵn sự kiện: devices thiết bị xem, clicked thiết bị bấm, mỗi thiết bị xem hai lần. */
const history = async (campaign, id, devices, clicked, at = 'now()') => {
  for (const [type, n, times] of [['impression', devices, 2], ['click', clicked, 1]]) {
    await s.db.query(`INSERT INTO events (id, tenant_id, network_id, type, ts, campaign_id, creative_id, device_hash)
      SELECT gen_random_uuid(), $1, $2, $3, ${at}, $4, $5::uuid, $5::uuid::text || i FROM generate_series(1, $6) i, generate_series(1, $7)`, [t.id, t.network.id, type, campaign, id, n, times]);
  }
};
const results = async (id, api = t.api) => (await api('GET', `${P}/campaigns/${id}/experiment`));

test('thử nghiệm: mỗi thiết bị giữ một trang, chia gần đúng trọng số; luân phiên thì không cần', async () => {
  assert.equal((await t.api('POST', `${P}/campaigns`, body([A], { split: 'test' }))).status, 422);
  const id = await run([A, B], { split: 'test', creatives: [{ creative_id: A, weight: 3 }, { creative_id: B, weight: 1 }] });
  const first = [];
  for (let i = 0; i < 120; i++) first.push(await seen(i));
  const a = first.filter((x) => x === 'A').length;
  assert.ok(a > 70 && a < 108, `A được ${a}/120`);
  for (let i = 0; i < 12; i++) assert.equal(await seen(i), first[i]);
  await end(id);
});

test('kết quả tính theo thiết bị, từ lúc bắt đầu; đủ số liệu và đủ chênh mới kết luận', async () => {
  const id = await run([A, B], { split: 'test' });
  await history(id, A, 500, 400, "now() - interval '1 day'");
  await history(id, A, 90, 60);
  await history(id, B, 200, 60);
  let r = (await results(id)).body;
  assert.equal(r.status, 'collecting');
  assert.deepEqual(r.variants.map((v) => [v.name, v.devices, v.clicked, v.share]), [['A', 90, 60, 0.5], ['B', 200, 60, 0.5]].sort((x, y) => (x[0] === 'A') === (A < B) ? -1 : 1));
  assert.equal((await results(id, brand)).status, 404);
  assert.equal((await results(id, other.api)).status, 404);
  assert.equal((await results(id, s.as((await s.login('ab-chu')).token))).status, 404);
  // Lưu lại mà không đổi trang thì giữ số liệu; đổi danh sách trang thì tính lại.
  await t.api('PATCH', `${P}/campaigns/${id}`, body([B, A], { split: 'auto', name: 'Tên mới' }));
  assert.equal((await results(id)).body.variants.find((v) => v.name === 'A').devices, 90);
  await s.db.query(`UPDATE campaigns SET split_since = split_since - interval '2 days' WHERE id = $1`, [id]);
  r = (await results(id)).body;
  assert.equal(r.status, 'winner');
  assert.equal(r.winner, A);
  assert.ok(r.variants.find((v) => v.name === 'A').share > 0.94);
  await t.api('PATCH', `${P}/campaigns/${id}`, body([A, B, C], { split: 'auto' }));
  assert.ok((await results(id)).body.variants.every((v) => v.devices === 0));
  await end(id);
});

test('tự dồn khách ở cổng, chọn trang thắng, duyệt nội dung mới thì tính lại', async () => {
  const id = await run([A, B], { split: 'auto' });
  await history(id, A, 300, 90);
  await history(id, B, 300, 210);
  await t.api('PATCH', `${P}/campaigns/${id}/priority`, { priority: 6 }); // làm mới bộ nhớ đệm của cổng
  let b = 0;
  for (let i = 200; i < 260; i++) if (await seen(i) === 'B') b++;
  assert.ok(b >= 50, `B được ${b}/60`);
  assert.equal((await t.api('PUT', `${P}/creatives/${A}`, { name: 'A', document: { blocks: [{ type: 'text', text: 'A2' }, { type: 'connect' }] } })).status, 200);
  assert.equal((await t.api('POST', `${P}/creatives/${A}/approve`)).status, 200);
  assert.ok((await results(id)).body.variants.every((v) => v.devices === 0));
  assert.equal((await t.api('POST', `${P}/campaigns/${id}/winner`, { creative_id: C })).status, 404);
  assert.equal((await brand('POST', `${P}/campaigns/${id}/winner`, { creative_id: B })).status, 403);
  assert.equal((await t.api('POST', `${P}/campaigns/${id}/winner`, { creative_id: B })).status, 200);
  for (let i = 300; i < 310; i++) assert.equal(await seen(i), 'B');
  assert.equal((await results(id)).status, 409);
  await end(id);
});
