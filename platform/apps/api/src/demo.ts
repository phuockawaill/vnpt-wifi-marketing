// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { hashDevice, seal, uuid7 } from './crypto.js';
import { asSystem, Row, Tx } from './db.js';
import { hashPassword } from './passwords.js';

const HOUR = 3600_000;

/** Nạp dữ liệu giả để xem thử giao diện. Trả về false và không làm gì nếu hệ thống đã có đơn vị. */
export const seedDemo = (password: string) => asSystem(async (tx) => {
  if (await tx.one('SELECT 1 FROM tenants LIMIT 1')) return false;
  const hash = await hashPassword(password);
  const tenant = uuid7(), network = uuid7(), owner = uuid7();
  await tx.count(`INSERT INTO tenants (id, name, code) VALUES ($1, 'Đơn vị mẫu (dữ liệu giả)', 'mau')`, [tenant]);
  await tx.count(`INSERT INTO licenses (id, tenant_id, max_aps, starts_on, expires_on) VALUES ($1, $2, 60, current_date - 30, current_date + 335)`, [uuid7(), tenant]);
  for (const [id, username, name, role] of [[uuid7(), 'demo', 'Quản trị mẫu', 'tenant_admin'], [owner, 'demo-chu', 'Chủ địa điểm mẫu', 'location_owner']]) {
    await tx.count(`INSERT INTO users (id, tenant_id, email, username, password_hash, full_name, role) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [id, tenant, `${username}@example.com`, username, hash, name, role]);
  }
  await tx.count(
    `INSERT INTO networks (id, tenant_id, name, network_key, vendor, config, secrets_enc, session_defaults) VALUES ($1,$2,'Mạng công cộng','demo','simulator','{"behavior":"ok"}',$3,$4)`,
    [network, tenant, seal('secrets', '{}', network), { duration_min: 60, down_kbps: 20000, up_kbps: 10000, quota_mb: 0, returning_days: 0 }]);

  const places: [string, string, string, number][] = [
    ['Trung tâm phục vụ hành chính công', 'government', 'Phường Buôn Ma Thuột', 5], ['Chợ trung tâm', 'market', 'Phường Buôn Ma Thuột', 8],
    ['Bệnh viện đa khoa', 'hospital', 'Phường Tân An', 11], ['Quảng trường', 'public', 'Phường Buôn Ma Thuột', 6], ['Bến xe phía Bắc', 'transport', 'Phường Tân An', 4],
  ];
  let n = 0;
  const events: Row[] = [];
  for (const [name, category, ward, busy] of places) {
    const location = uuid7();
    await tx.count(`INSERT INTO locations (id, tenant_id, network_id, name, category, province, ward, owner_user_id) VALUES ($1,$2,$3,$4,$5,'Đắk Lắk',$6,$7)`,
      [location, tenant, network, name, category, ward, n === 0 ? owner : null]);
    const aps = [];
    for (let i = 1; i <= 2; i++) aps.push(await addAp(tx, tenant, location, `AP ${i} ${name}`, ++n));
    events.push(...visits({ tenant_id: tenant, network_id: network, location_id: location }, aps, busy, 30));
  }
  await saveVisits(tx, events);
  return true;
});

async function addAp(tx: Tx, tenant: string, location: string, name: string, n: number, lat: number | null = null, lng: number | null = null) {
  const ap = uuid7();
  await tx.count(`INSERT INTO access_points (id, tenant_id, location_id, name, model, lat, lng) VALUES ($1,$2,$3,$4,'AP mẫu',$5,$6)`, [ap, tenant, location, name, lat, lng]);
  await tx.count(`INSERT INTO ap_macs (tenant_id, ap_id, kind, mac) VALUES ($1,$2,'lan',$3::macaddr)`, [tenant, ap, `02:00:5e:00:${(n >> 8).toString(16).padStart(2, '0')}:${(n & 255).toString(16).padStart(2, '0')}`]);
  return ap;
}

/** Lượt khách giả của một địa điểm, đông vào buổi tối. */
function visits(at: { tenant_id: string; network_id: string; location_id: string }, aps: string[], busy: number, days: number) {
  const events: Row[] = [];
  for (let h = 0; h < days * 24; h++) {
    const time = Date.now() - h * HOUR;
    const hour = new Date(time + 7 * HOUR).getUTCHours();
    const rate = hour < 6 || hour > 22 ? 0.05 : hour >= 17 && hour <= 20 ? 1 : 0.55;
    for (let k = Math.floor(busy * rate * Math.random()); k > 0; k--) {
      const base = {
        ...at, ap_id: aps[k % aps.length], device_hash: hashDevice(`demo-${at.location_id}-${Math.floor(Math.random() ** 2 * 900)}`),
        os: ['Android', 'Android', 'Android', 'iOS', 'iOS', 'Windows'][Math.floor(Math.random() * 6)], device_type: 'phone', browser: '', ts: new Date(time - Math.random() * HOUR).toISOString(),
      };
      events.push({ ...base, id: uuid7(), type: 'portal_open' }, { ...base, id: uuid7(), type: 'impression', latency_ms: 500 + Math.floor(Math.random() * 1100) });
      if (Math.random() < 0.86) events.push({ ...base, id: uuid7(), type: Math.random() < 0.985 ? 'auth_success' : 'auth_error', auth_method: 'click' });
    }
  }
  return events;
}

async function saveVisits(tx: Tx, events: Row[]) {
  await tx.count(
    `INSERT INTO events (id, ts, tenant_id, network_id, location_id, ap_id, type, auth_method, device_hash, os, device_type, browser, latency_ms)
     SELECT id, ts, tenant_id, network_id, location_id, ap_id, type, coalesce(auth_method, ''), device_hash, os, device_type, browser, latency_ms
       FROM jsonb_to_recordset($1::jsonb) AS e(id uuid, ts timestamptz, tenant_id uuid, network_id uuid, location_id uuid, ap_id uuid, type text, auth_method text, device_hash text, os text, device_type text, browser text, latency_ms int)`,
    [JSON.stringify(events)]);
  const locations = [...new Set(events.map((e) => e.location_id))];
  await tx.count(`INSERT INTO devices SELECT tenant_id, device_hash, min(ts), max(ts), count(*) FROM events WHERE type = 'auth_success' AND location_id = ANY($1) GROUP BY 1, 2`, [locations]);
  await tx.count(`UPDATE access_points a SET last_seen_at = (SELECT max(ts) FROM events e WHERE e.ap_id = a.id) WHERE location_id = ANY($1)`, [locations]);
}

/** Vị trí thật cho các địa điểm giả có sẵn: tên giả, vĩ độ, kinh độ, địa chỉ. */
const POSITIONS: [string, number, number, string][] = [
  ['Trung tâm phục vụ hành chính công', 12.6856248, 108.0525095, '9 Nguyễn Tất Thành'], ['Chợ trung tâm', 12.6799229, 108.0424514, 'Chợ Buôn Ma Thuột'],
  ['Bệnh viện đa khoa', 12.6650808, 108.0555066, 'Bệnh viện Đa khoa vùng Tây Nguyên'], ['Quảng trường', 12.6857163, 108.0511596, 'Quảng trường 10 tháng 3'],
  ['Bến xe phía Bắc', 12.7010786, 108.073618, ''],
];
/** Chợ, quảng trường, điểm du lịch có thật trong tỉnh Đắk Lắk (gồm cả Phú Yên cũ); lượt khách là giả. */
const SIGHTS: [string, string, string, number, number, number][] = [
  ['Bảo tàng Thế giới Cà phê', 'public', 'Phường Buôn Ma Thuột', 12.6909534, 108.0446832, 7], ['Chợ Buôn Hồ', 'market', 'Phường Buôn Hồ', 12.9171066, 108.2634443, 5],
  ['Du lịch cầu treo Buôn Đôn', 'public', 'Xã Buôn Đôn', 12.8863633, 107.7832649, 5], ['Thác Dray Nur', 'public', 'Xã Ea Na', 12.5416329, 107.8912843, 4],
  ['Hồ Lắk, Buôn Lê', 'public', 'Xã Liên Sơn Lắk', 12.4106602, 108.1686981, 4], ['Gành Đá Đĩa', 'public', 'Xã Tuy An Đông', 13.3539579, 109.2937518, 8],
  ['Quảng trường Nghinh Phong', 'public', 'Phường Bình Kiến', 13.1162089, 109.3071006, 7], ['Chợ Tuy Hòa', 'market', 'Phường Tuy Hòa', 13.0874701, 109.3084129, 6],
];
/** Hai AP của một điểm phát đặt lệch vài chục mét về hai phía. */
const beside = (lat: number, lng: number, i: number): [number, number] => [Number((lat + (i === 1 ? 0.0002 : -0.00015)).toFixed(6)), Number((lng + (i === 1 ? -0.00015 : 0.0002)).toFixed(6))];

/** Gắn tọa độ cho dữ liệu giả và thêm các điểm du lịch. Chỉ chạy một lần, không đụng tới địa điểm người dùng tự tạo hay đã tự đặt tọa độ. */
export const seedPositionsDemo = () => asSystem(async (tx) => {
  const t = await tx.one(`SELECT t.id, n.id AS network FROM tenants t JOIN networks n ON n.tenant_id = t.id AND n.network_key = 'demo' AND n.deleted_at IS NULL WHERE t.code = 'mau' AND t.name = 'Đơn vị mẫu (dữ liệu giả)' FOR UPDATE OF t`);
  // Địa điểm đã xóa vẫn còn dòng, nên người dùng xóa điểm mẫu thì không bị thêm lại.
  if (!t || await tx.one('SELECT 1 FROM locations WHERE tenant_id = $1 AND name = ANY($2) LIMIT 1', [t.id, SIGHTS.map(([name]) => name)])) return false;
  for (const [name, lat, lng, address] of POSITIONS) {
    const l = await tx.one(`UPDATE locations SET lat = $3, lng = $4, address = CASE WHEN address = '' THEN $5 ELSE address END WHERE tenant_id = $1 AND name = $2 AND lat IS NULL AND deleted_at IS NULL RETURNING id`, [t.id, name, lat, lng, address]);
    if (!l) continue;
    for (const i of [1, 2]) await tx.count(`UPDATE access_points SET lat = $3, lng = $4 WHERE location_id = $1 AND name = $2 AND lat IS NULL`, [l.id, `AP ${i} ${name}`, ...beside(lat, lng, i)]);
  }
  // Bệnh viện Đa khoa vùng Tây Nguyên ở phường Tự An cũ, nay thuộc phường Buôn Ma Thuột.
  await tx.count(`UPDATE locations SET ward = 'Phường Buôn Ma Thuột' WHERE tenant_id = $1 AND name = 'Bệnh viện đa khoa' AND ward = 'Phường Tân An' AND lat = 12.6650808`, [t.id]);
  const events: Row[] = [];
  let n = 0x100;
  for (const [name, category, ward, lat, lng, busy] of SIGHTS) {
    const location = uuid7();
    await tx.count(`INSERT INTO locations (id, tenant_id, network_id, name, category, province, ward, lat, lng) VALUES ($1,$2,$3,$4,$5,'Đắk Lắk',$6,$7,$8)`, [location, t.id, t.network, name, category, ward, lat, lng]);
    const aps = [];
    for (const i of [1, 2]) aps.push(await addAp(tx, t.id, location, `AP ${i} ${name}`, ++n, ...beside(lat, lng, i)));
    events.push(...visits({ tenant_id: t.id, network_id: t.network, location_id: location }, aps, busy, 30));
  }
  await saveVisits(tx, events);
  return true;
});
