// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { runCareRules } from './care-rules.js';
import { sendCareMessages } from './care.js';
import { completeCampaigns } from './campaigns.js';
import { asSystem } from './db.js';
import { eraseInactive } from './guests.js';
import { markSilent } from './device-log.js';
import { checkDevices } from './health.js';
import { recheckDomains } from './domains.js';
import { watchIncidents } from './incidents.js';
import { sendMail } from './mail.js';
import { sendReports } from './report-mail.js';
import { deliverWebhooks } from './webhooks.js';
import { GRACE_DAYS } from './tenants.js';

const NOTICE_DAYS = [30, 7, 1];

/** Nhắc license sắp hết hạn. Dòng license_notices được ghi trước khi gửi nên mỗi mốc chỉ nhắc một lần. */
export async function remindLicenses() {
  const due = await asSystem(async (tx) => {
    const rows = await tx.rows(
      `SELECT l.id, l.expires_on, t.name, l.expires_on - (now() AT TIME ZONE t.timezone)::date AS days_left,
              array_remove(array_agg(DISTINCT u.email) || nullif(t.contact_email, ''), NULL) AS emails
         FROM licenses l JOIN tenants t ON t.id = l.tenant_id
         LEFT JOIN users u ON u.tenant_id = t.id AND u.role = 'tenant_admin' AND u.status = 'active'
        WHERE t.status = 'active' AND t.deleted_at IS NULL
          AND l.expires_on - (now() AT TIME ZONE t.timezone)::date BETWEEN 0 AND $1
        GROUP BY l.id, t.id`, [Math.max(...NOTICE_DAYS)]);
    const out = [];
    for (const r of rows) {
      // Chỉ nhắc mốc gần nhất đã tới: máy chủ tắt vài ngày thì không gửi dồn các mốc cũ.
      const days = Math.min(...NOTICE_DAYS.filter((d) => r.days_left <= d));
      if (await tx.count('INSERT INTO license_notices (license_id, expires_on, days) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [r.id, r.expires_on, days])) out.push(r);
    }
    return out;
  });
  for (const r of due) {
    for (const to of new Set<string>(r.emails)) {
      await sendMail(to, `License WiFi Marketing của ${r.name} sắp hết hạn`,
        `License của ${r.name} hết hạn ngày ${r.expires_on.split('-').reverse().join('/')} (còn ${r.days_left} ngày).\n` +
        `Sau ngày này có ${GRACE_DAYS} ngày ân hạn, rồi cổng khách chỉ còn trang kết nối mặc định. Khách vẫn vào được Internet.`,
      ).catch((e) => console.error(`Không gửi được thư nhắc license tới ${to}:`, e.message));
    }
  }
}

const cleanUp = () => asSystem(async (tx) => {
  await tx.count(`DELETE FROM user_sessions WHERE expires_at < now() - interval '1 day' OR revoked_at < now() - interval '30 days'`);
  await tx.count(`DELETE FROM password_resets WHERE expires_at < now() - interval '1 day'`);
  await tx.count(`DELETE FROM otp_requests WHERE created_at < now() - interval '2 days'`);
  await tx.count(`DELETE FROM device_sessions WHERE updated_at < now() - interval '90 days'`);
  await tx.count(`DELETE FROM webhook_deliveries WHERE created_at < now() - interval '30 days'`);
});

const watchDevices = () => checkDevices().catch((e) => console.error('Chưa kiểm tra được thiết bị:', e.message))
  .then(() => markSilent())
  .then(watchIncidents).catch((e) => console.error('Chưa cập nhật được sự cố:', e.message));

export function startJobs() {
  const run = () => Promise.all([remindLicenses(), cleanUp(), eraseInactive(), sendReports(), recheckDomains()]).catch((e) => console.error('Việc định kỳ lỗi:', e.message));
  void run();
  void watchDevices();
  const timer = setInterval(run, 3600_000);
  const minute = setInterval(() => completeCampaigns().catch((e) => console.error('Chưa cập nhật được chiến dịch đạt KPI:', e.message)), 60_000);
  const hooks = setInterval(() => deliverWebhooks().catch((e) => console.error('Chưa gửi được webhook:', e.message)), 5000);
  const care = setInterval(() => sendCareMessages().catch((e) => console.error('Chưa gửi được tin chăm sóc khách:', e.message)), 5000);
  const rules = setInterval(() => runCareRules().catch((e) => console.error('Chưa chạy được tin tự động:', e.message)), 20_000);
  const devices = setInterval(() => watchDevices(), 300_000);
  return () => { clearInterval(devices); clearInterval(rules); clearInterval(care); clearInterval(hooks); clearInterval(timer); clearInterval(minute); };
}
