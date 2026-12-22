import { hashDevice, seal, uuid7 } from './crypto.js';
import { asSystem } from './db.js';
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
  const events = [];
  for (const [name, category, ward, busy] of places) {
    const location = uuid7();
    await tx.count(`INSERT INTO locations (id, tenant_id, network_id, name, category, province, ward, owner_user_id) VALUES ($1,$2,$3,$4,$5,'Đắk Lắk',$6,$7)`,
      [location, tenant, network, name, category, ward, n === 0 ? owner : null]);
    const aps: string[] = [];
    for (let i = 1; i <= 2; i++) {
      const ap = uuid7();
      aps.push(ap);
      await tx.count(`INSERT INTO access_points (id, tenant_id, location_id, name, model) VALUES ($1,$2,$3,$4,'AP mẫu')`, [ap, tenant, location, `AP ${i} ${name}`]);
      await tx.count(`INSERT INTO ap_macs (tenant_id, ap_id, kind, mac) VALUES ($1,$2,'lan',$3::macaddr)`, [tenant, ap, `02:00:5e:00:00:${(++n).toString(16).padStart(2, '0')}`]);
    }
    for (let h = 0; h < 30 * 24; h++) {
      const at = Date.now() - h * HOUR;
      const hour = new Date(at + 7 * HOUR).getUTCHours();
      const rate = hour < 6 || hour > 22 ? 0.05 : hour >= 17 && hour <= 20 ? 1 : 0.55;
      for (let k = Math.floor(busy * rate * Math.random()); k > 0; k--) {
        const base = {
          tenant_id: tenant, network_id: network, location_id: location, ap_id: aps[k % 2], device_hash: hashDevice(`demo-${location}-${Math.floor(Math.random() ** 2 * 900)}`),
          os: ['Android', 'Android', 'Android', 'iOS', 'iOS', 'Windows'][Math.floor(Math.random() * 6)], device_type: 'phone', browser: '', ts: new Date(at - Math.random() * HOUR).toISOString(),
        };
        events.push({ ...base, id: uuid7(), type: 'portal_open' }, { ...base, id: uuid7(), type: 'impression', latency_ms: 500 + Math.floor(Math.random() * 1100) });
        if (Math.random() < 0.86) events.push({ ...base, id: uuid7(), type: Math.random() < 0.985 ? 'auth_success' : 'auth_error', auth_method: 'click' });
      }
    }
  }
  await tx.count(
    `INSERT INTO events (id, ts, tenant_id, network_id, location_id, ap_id, type, auth_method, device_hash, os, device_type, browser, latency_ms)
     SELECT id, ts, tenant_id, network_id, location_id, ap_id, type, coalesce(auth_method, ''), device_hash, os, device_type, browser, latency_ms
       FROM jsonb_to_recordset($1::jsonb) AS e(id uuid, ts timestamptz, tenant_id uuid, network_id uuid, location_id uuid, ap_id uuid, type text, auth_method text, device_hash text, os text, device_type text, browser text, latency_ms int)`,
    [JSON.stringify(events)]);
  await tx.count(`INSERT INTO devices SELECT tenant_id, device_hash, min(ts), max(ts), count(*) FROM events WHERE type = 'auth_success' GROUP BY 1, 2`);
  await tx.count(`UPDATE access_points a SET last_seen_at = (SELECT max(ts) FROM events e WHERE e.ap_id = a.id)`);
  return true;
});
