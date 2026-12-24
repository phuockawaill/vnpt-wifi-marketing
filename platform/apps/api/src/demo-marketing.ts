// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import sharp from 'sharp';
import { creativeDocument } from './creative-doc.js';
import { hashPii, seal, uuid7 } from './crypto.js';
import { asSystem } from './db.js';
import { hashPassword } from './passwords.js';

const POLICY = `Đây là nội dung mẫu, cần được bộ phận pháp chế của đơn vị thay trước khi dùng thật.

Chúng tôi thu thập thông tin quý khách tự nhập (tên, số điện thoại, email, câu trả lời khảo sát), loại thiết bị, thời gian và địa điểm kết nối.

Mục đích: cung cấp WiFi, thống kê số lượt, và gửi ưu đãi khi quý khách đồng ý.

Quý khách có thể xem, rút lại đồng ý hoặc xóa dữ liệu của mình ngay tại trang này.`;

const ART = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 800"><rect width="1600" height="800" fill="#ffe2b8"/><circle cx="1290" cy="190" r="110" fill="#ffb84d"/>
<rect x="200" y="330" width="1200" height="400" fill="#fff7ea"/><rect x="0" y="730" width="1600" height="70" fill="#c98a4b"/>
${Array.from({ length: 10 }, (_, i) => `<path d="M${200 + i * 120} 250h120v110a60 60 0 0 1-120 0z" fill="${i % 2 ? '#fff' : '#d4501a'}"/>`).join('')}
<rect x="690" y="470" width="220" height="260" fill="#8a4a22"/><rect x="290" y="490" width="310" height="160" fill="#a9d3e8"/><rect x="1000" y="490" width="310" height="160" fill="#a9d3e8"/></svg>`;

const text = (t: string, o = {}) => ({ type: 'text', text: t, ...o });

/** Bổ sung trang quảng cáo, chiến dịch, voucher và khách giả cho đơn vị do seedDemo tạo. Chỉ chạy khi đơn vị đó chưa có trang quảng cáo nào. */
export const seedMarketingDemo = (password: string) => asSystem(async (tx) => {
  const t = await tx.one(`SELECT t.id FROM tenants t JOIN networks n ON n.tenant_id = t.id AND n.network_key = 'demo' WHERE t.code = 'mau' AND t.name = 'Đơn vị mẫu (dữ liệu giả)' FOR UPDATE OF t`);
  if (!t || await tx.one('SELECT 1 FROM creatives WHERE tenant_id = $1 LIMIT 1', [t.id])) return false;
  const tenant = t.id as string;
  const place = async (category: string) => (await tx.one('SELECT id FROM locations WHERE tenant_id = $1 AND category = $2 AND deleted_at IS NULL ORDER BY id LIMIT 1', [tenant, category]))?.id as string | undefined;

  const brand = uuid7();
  await tx.count(`INSERT INTO users (id, tenant_id, email, username, password_hash, full_name, role) VALUES ($1,$2,'demo-nhanhang@example.com','demo-nhanhang',$3,'Nhà quảng cáo mẫu','brand') ON CONFLICT DO NOTHING`, [brand, tenant, await hashPassword(password)]);
  const brandId = (await tx.one(`SELECT id FROM users WHERE tenant_id = $1 AND username = 'demo-nhanhang'`, [tenant]))?.id ?? null;
  await tx.count(`UPDATE tenants SET settings = settings || '{"otp_sms":"simulator","otp_zalo":"simulator","social_google":"simulator","social_facebook":"simulator","social_zalo":"simulator","privacy_contact":"lien-he@example.com"}' WHERE id = $1`, [tenant]);
  await tx.count('INSERT INTO privacy_policies (tenant_id, version, body) VALUES ($1, 1, $2) ON CONFLICT DO NOTHING', [tenant, POLICY]);

  const image = uuid7();
  const files = await Promise.all([480, 960, 1600].map(async (w) => ({ w, data: await sharp(Buffer.from(ART)).resize(w).webp({ quality: 80 }).toBuffer() })));
  await tx.count(`INSERT INTO assets (id, tenant_id, name, kind, bytes, width, height) VALUES ($1,$2,'Cửa hàng mẫu.webp','image',$3,1600,800)`, [image, tenant, files.reduce((n, f) => n + f.data.length, 0)]);
  for (const f of files) await tx.count(`INSERT INTO asset_files (tenant_id, asset_id, variant, mime, data) VALUES ($1,$2,$3,'image/webp',$4)`, [tenant, image, String(f.w), f.data]);

  const creative = async (name: string, document: object, status = 'approved', owner: string | null = null) => {
    const id = uuid7(), version = uuid7();
    await tx.count('INSERT INTO creatives (id, tenant_id, name, status, current_version_id, approved_version_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [id, tenant, name, status, version, status === 'approved' ? version : null, owner]);
    await tx.count('INSERT INTO creative_versions (id, tenant_id, creative_id, version_no, document, created_by) VALUES ($1,$2,$3,1,$4,$5)', [version, tenant, id, creativeDocument.parse(document), owner]);
    return id;
  };
  const survey = await creative('Khảo sát hài lòng', { accent: '#a3201c', blocks: [
    text('Kính chào quý công dân', { size: 'l', bold: true }),
    { type: 'survey', title: 'Mời đánh giá chất lượng phục vụ', purpose: 'Cải thiện chất lượng phục vụ', ask_gender: true, questions: [
      { key: 'hai_long', label: 'Mức độ hài lòng của ông/bà?', type: 'single', options: ['Rất hài lòng', 'Hài lòng', 'Chưa hài lòng'], required: true }, { key: 'gop_y', label: 'Góp ý thêm', type: 'text' }] },
    { type: 'connect', label: 'Bỏ qua, kết nối ngay' }] });
  const shop = await creative('Ưu đãi cửa hàng', { background: '#fff8ec', accent: '#b4400b', blocks: [
    { type: 'image', asset_id: image, alt: 'Mặt tiền cửa hàng' }, text('Giảm 20% hôm nay', { size: 'xl', bold: true }), text('Đưa màn hình này cho nhân viên khi thanh toán.'),
    { type: 'countdown', until: new Date(Date.now() + 25 * 86_400_000).toISOString(), text: 'Kết thúc sau' }, { type: 'connect' }] }, 'approved', brandId);
  const otp = await creative('Đăng nhập số điện thoại', { accent: '#0b6b63', blocks: [
    text('WiFi miễn phí cho người bệnh và người nhà', { size: 'l', bold: true }), { type: 'otp', purpose: 'Xác thực khách và gửi lịch khám sức khỏe khi khách đồng ý' }, { type: 'connect', label: 'Kết nối không cần số điện thoại' }] });
  const voucher = await creative('Nhập voucher', { background: '#f4f7f3', accent: '#1f5f4a', blocks: [
    text('WiFi tốc độ cao', { size: 'l', bold: true }), text('Nhập mã trên phiếu nhận tại quầy vé.'), { type: 'voucher', label: 'Kết nối bằng voucher' }, { type: 'connect', label: 'Dùng tốc độ thường' }] });
  await creative('Ưu đãi Tết (chờ duyệt)', { background: '#fff4f0', accent: '#b3261e', blocks: [{ type: 'image', asset_id: image, alt: 'Mặt tiền cửa hàng' }, text('Ưu đãi Tết sắp mở', { size: 'xl', bold: true }), { type: 'connect' }] }, 'pending', brandId);

  const campaign = async (name: string, page: string, category: string | null, o: { status?: string; from?: number; to?: number; daily?: number; total?: number; brand?: string | null; parts?: object[] } = {}) => {
    const id = uuid7();
    await tx.count(
      `INSERT INTO campaigns (id, tenant_id, name, brand_user_id, status, starts_on, ends_on, kpi_daily, kpi_total, day_parts)
       SELECT $1,$2,$3,$4,$5, d + $6::int, d + $7::int, $8,$9,$10 FROM (SELECT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS d) x`,
      [id, tenant, name, o.brand ?? null, o.status ?? 'active', o.from ?? -20, o.to ?? 340, o.daily ?? 0, o.total ?? 0, JSON.stringify(o.parts ?? [])]);
    await tx.count('INSERT INTO campaign_creatives (tenant_id, campaign_id, creative_id, weight) VALUES ($1,$2,$3,1)', [tenant, id, page]);
    if (category) await tx.count(`INSERT INTO campaign_targets (tenant_id, campaign_id, type, target) VALUES ($1,$2,'category',$3)`, [tenant, id, category]);
    return id;
  };
  const running = [
    [await campaign('Khảo sát hài lòng dịch vụ công', survey, 'government'), survey, 'government'],
    [await campaign('Ưu đãi khu chợ trung tâm', shop, 'market', { daily: 500, total: 20_000, brand: brandId }), shop, 'market'],
    [await campaign('Xác thực khách bệnh viện', otp, 'hospital', { daily: 1000 }), otp, 'hospital'],
    [await campaign('Voucher bến xe', voucher, 'transport'), voucher, 'transport'],
  ] as const;
  await campaign('Ưu đãi buổi tối quảng trường', shop, 'public', { from: 5, to: 35, daily: 200, brand: brandId, parts: [{ from: '18:00', to: '21:00' }] });

  // Gắn lượt xem giả của 20 ngày qua vào chiến dịch và thêm lượt bấm tương ứng để báo cáo có số.
  for (const [id, page, category] of running) {
    const at = await place(category);
    if (!at) continue;
    const from = `(date_trunc('day', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') - interval '20 days') AT TIME ZONE 'Asia/Ho_Chi_Minh'`;
    await tx.count(`UPDATE events SET campaign_id = $3, creative_id = $4 WHERE tenant_id = $1 AND location_id = $2 AND type IN ('portal_open', 'impression', 'auth_success') AND ts >= ${from}`, [tenant, at, id, page]);
    const method = { government: 'survey', hospital: 'otp', transport: 'voucher', market: null }[category];
    if (method) await tx.count(`UPDATE events SET auth_method = $2 WHERE campaign_id = $1 AND type = 'auth_success' AND random() < 0.4`, [id, method]);
    await tx.count(
      `INSERT INTO events (id, ts, tenant_id, network_id, location_id, ap_id, type, auth_method, device_hash, os, device_type, browser, campaign_id, creative_id)
       SELECT gen_random_uuid(), ts, tenant_id, network_id, location_id, ap_id, 'click', auth_method, device_hash, os, device_type, browser, campaign_id, creative_id
         FROM events WHERE campaign_id = $1 AND type = 'auth_success' AND random() < 0.7`, [id]);
  }

  const lots: [string, number, number, string | null][] = [['Vé xe tháng này', 40, 1440, (await place('transport')) ?? null], ['Hội nghị khách hàng', 20, 480, null]];
  for (const [name, quantity, minutes, location] of lots) {
    const id = uuid7();
    await tx.count(`INSERT INTO voucher_batches (id, tenant_id, name, ssid, quantity, location_id, devices_per_code, duration_min, expire_from, down_kbps, up_kbps) VALUES ($1,$2,$3,'WiFi-Mau',$4,$5,1,$6,'first_use',50000,20000)`,
      [id, tenant, name, quantity, location, minutes]);
    for (let i = 1; i <= quantity; i++) {
      const used = i % 4 === 0;
      await tx.count(`INSERT INTO vouchers (id, tenant_id, batch_id, code, first_used_at, expires_at) VALUES ($1,$2,$3,$4, CASE WHEN $5 THEN now() - make_interval(hours => $6) END, CASE WHEN $5 THEN now() - make_interval(hours => $6) + make_interval(mins => $7) END)`,
        [uuid7(), tenant, id, `MAU${location ? 'A' : 'B'}${String(i).padStart(4, '0')}`, used, i * 2, minutes]);
    }
  }

  // Số điện thoại giả đầu 0900000; bản mẫu dùng kênh giả lập nên không có tin nào được gửi đi.
  const devices = await tx.rows(
    `SELECT DISTINCT ON (e.device_hash) e.device_hash, e.location_id, e.creative_id, d.first_seen_at, d.last_seen_at
       FROM events e JOIN devices d ON d.tenant_id = e.tenant_id AND d.device_hash = e.device_hash
      WHERE e.tenant_id = $1 AND e.type = 'click' AND e.auth_method IN ('survey', 'otp') AND e.creative_id = ANY($2) ORDER BY e.device_hash LIMIT 48`, [tenant, [survey, otp]]);
  for (const [i, d] of devices.entries()) {
    const id = uuid7(), phone = `0900000${String(i + 1).padStart(3, '0')}`, bySurvey = d.creative_id === survey;
    await tx.count(
      `INSERT INTO guests (id, tenant_id, display_name, phone_enc, phone_hash, phone_mask, gender, birth_year, source, first_seen_at, last_seen_at, last_location_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING`,
      [id, tenant, `Khách mẫu ${i + 1}`, bySurvey ? null : seal('pii', phone, id), bySurvey ? null : hashPii(tenant, phone), bySurvey ? '' : `${phone.slice(0, 4)}***${phone.slice(-3)}`,
        ['female', 'male', 'female', 'male', ''][i % 5], 1955 + ((i * 17) % 52), bySurvey ? 'survey' : 'otp', d.first_seen_at, d.last_seen_at, d.location_id]);
    await tx.count('INSERT INTO guest_devices (tenant_id, device_hash, guest_id, verified_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [tenant, d.device_hash, id, d.last_seen_at]);
    await tx.count('INSERT INTO consents (id, tenant_id, guest_id, policy_version, purposes, channel, location_id, granted_at) VALUES ($1,$2,$3,1,$4,$5,$6,$7)',
      [uuid7(), tenant, id, i % 3 ? ['wifi', 'stats', 'marketing'] : ['wifi', 'stats'], bySurvey ? 'survey' : 'otp', d.location_id, d.last_seen_at]);
    if (bySurvey) await tx.count(`INSERT INTO survey_answers (tenant_id, guest_id, creative_id, question_key, question, value, answered_at) VALUES ($1,$2,$3,'hai_long','Mức độ hài lòng của ông/bà?',$4,$5)`,
      [tenant, id, survey, JSON.stringify(['Rất hài lòng', 'Hài lòng', 'Hài lòng', 'Chưa hài lòng'][i % 4]), d.last_seen_at]);
  }
  return true;
});
