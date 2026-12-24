// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { randomInt, timingSafeEqual } from 'node:crypto';
import { hashPii, uuid7 } from './crypto.js';
import { asTenant } from './db.js';
import { Problem } from './http.js';
import { channelOf } from './messaging.js';
import type { TenantSettings } from './settings.js';

const PER_PHONE_DAY = 5;
const PER_AP_HOUR = 20;
const RESEND_S = 60;
const MAX_ATTEMPTS = 5;

/** Số di động Việt Nam về dạng +84…; sai thì trả về null. */
export function normalizePhone(raw: string): string | null {
  const m = /^(?:0|\+?84)([35789]\d{8})$/.exec(raw.replace(/[\s.()-]/g, ''));
  return m ? `+84${m[1]}` : null;
}
const needPhone = (raw: string) => {
  const p = normalizePhone(raw);
  if (!p) throw new Problem(422, 'PHONE_INVALID', 'Số điện thoại chưa đúng');
  return p;
};
export type Purpose = 'connect' | 'privacy';

/** Gửi mã 6 số. Giới hạn theo FR-GA-03: gửi lại sau 60 giây, 5 lần mỗi số mỗi ngày, 20 lần mỗi AP mỗi giờ. */
export async function sendOtp(tenantId: string, timezone: string, settings: TenantSettings, purpose: Purpose, kind: 'sms' | 'zalo', rawPhone: string, apKey: string) {
  const phone = needPhone(rawPhone);
  const channel = channelOf(settings[`otp_${kind}`]);
  if (!channel) throw new Problem(409, 'CHANNEL_OFF', 'Kênh gửi mã đang tắt');
  const hash = hashPii(tenantId, phone);
  const code = String(randomInt(1_000_000)).padStart(6, '0');
  const id = uuid7();
  await asTenant(tenantId, async (tx) => {
    // Khóa theo số và theo AP để nhiều yêu cầu cùng lúc không lách được giới hạn.
    await tx.one('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [`ap:${apKey}`]);
    await tx.one('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [`phone:${hash}`]);
    const n = (await tx.one(
      `SELECT count(*) FILTER (WHERE phone_hash = $1 AND created_at >= date_trunc('day', now() AT TIME ZONE $3) AT TIME ZONE $3) AS today,
              count(*) FILTER (WHERE phone_hash = $1 AND created_at > now() - make_interval(secs => $4)) AS recent,
              count(*) FILTER (WHERE ap_key = $2 AND created_at > now() - interval '1 hour') AS ap
         FROM otp_requests WHERE (phone_hash = $1 OR ap_key = $2) AND created_at > now() - interval '25 hours'`, [hash, apKey, timezone, RESEND_S]))!;
    if (n.today >= PER_PHONE_DAY) throw new Problem(429, 'OTP_RATE_LIMITED', 'Số này đã nhận đủ 5 mã hôm nay. Hãy thử lại vào ngày mai hoặc chọn cách kết nối khác.');
    if (n.recent) throw new Problem(429, 'OTP_TOO_SOON', 'Mã vừa được gửi. Hãy chờ 60 giây rồi gửi lại.');
    if (n.ap >= PER_AP_HOUR) throw new Problem(429, 'OTP_RATE_LIMITED', 'Có quá nhiều yêu cầu tại đây. Hãy thử lại sau hoặc chọn cách kết nối khác.');
    await tx.count(
      `INSERT INTO otp_requests (id, tenant_id, purpose, phone_hash, code_hash, ap_key, expires_at) VALUES ($1,$2,$3,$4,$5,$6, now() + interval '5 minutes')`,
      [id, tenantId, purpose, hash, hashPii(tenantId, `${id}:${code}`), apKey]);
  });
  try {
    return { ...await channel.sendCode(kind, phone, code), resend_s: RESEND_S };
  } catch (e) {
    console.error(`Kênh ${channel.id} không gửi được mã:`, (e as Error).message);
    throw new Problem(503, 'OTP_NOT_SENT', 'Chưa gửi được mã. Hãy thử lại hoặc chọn cách kết nối khác.');
  }
}

/** Kiểm tra mã gần nhất của số này. Trả về số đã chuẩn hóa. */
export async function verifyOtp(tenantId: string, purpose: Purpose, rawPhone: string, code: string): Promise<string> {
  const phone = needPhone(rawPhone);
  const hash = hashPii(tenantId, phone);
  // Trả lỗi ra ngoài giao dịch, để số lần nhập sai được ghi lại.
  const error = await asTenant(tenantId, async (tx) => {
    const o = await tx.one('SELECT *, expires_at < now() AS expired FROM otp_requests WHERE phone_hash = $1 AND purpose = $2 ORDER BY id DESC LIMIT 1 FOR UPDATE', [hash, purpose]);
    if (!o || o.used_at || o.expired) return new Problem(410, 'OTP_EXPIRED', 'Mã đã hết hạn. Hãy lấy mã mới.');
    if (o.attempts >= MAX_ATTEMPTS) return new Problem(410, 'OTP_EXPIRED', 'Bạn đã nhập sai 5 lần. Hãy lấy mã mới.');
    if (!timingSafeEqual(Buffer.from(o.code_hash), Buffer.from(hashPii(tenantId, `${o.id}:${code}`)))) {
      await tx.count('UPDATE otp_requests SET attempts = attempts + 1 WHERE id = $1', [o.id]);
      return new Problem(400, 'OTP_INVALID', 'Mã chưa đúng, hãy kiểm tra lại');
    }
    await tx.count('UPDATE otp_requests SET used_at = now() WHERE id = $1', [o.id]);
    return null;
  });
  if (error) throw error;
  return phone;
}
