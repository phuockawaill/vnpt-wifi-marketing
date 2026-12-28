// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import type { GuestProfile } from './audience.js';
import { parseBirthday, showBirthday } from './birthday.js';
import type { Block } from './creative-doc.js';
import { hashDevice, hashPii, newToken, open, seal, uuid7 } from './crypto.js';
import { asSystem, Row, Tx } from './db.js';
import { Actor, audit, inTenant, like, listQuery, Me, Need, notFound, page, Problem, uuidParam, valid } from './http.js';
import { ownerOf } from './locations.js';
import { normalizePhone } from './otp.js';
import { segmentSql } from './segments.js';
import { SOCIAL, Social, SOCIAL_NAMES } from './social-providers.js';
import { emit } from './webhooks.js';
import { xlsx, XLSX_TYPE } from './xlsx.js';

export const GENDERS: Record<string, string> = { male: 'Nam', female: 'Nữ', other: 'Khác' };
const maskPhone = (p: string) => `0${p.slice(3, 6)}***${p.slice(-3)}`;
const maskEmail = (e: string) => e.replace(/^(.).*(@.*)$/, '$1***$2');
/** Điều kiện SQL trên `guests g`: khách còn đồng ý nhận ưu đãi và chưa từ chối nhận tin. */
export const MARKETING_OK = `(g.marketing_off_at IS NULL AND EXISTS (SELECT 1 FROM consents c WHERE c.guest_id = g.id AND c.withdrawn_at IS NULL AND 'marketing' = ANY(c.purposes)))`;
type Survey = Extract<Block, { type: 'survey' }>;

// ---- Nhận diện khách lúc mở cổng
export interface Known extends Omit<GuestProfile, 'os' | 'device_type' | 'browser' | 'hour' | 'weekday'> {
  verified_at: Date | null;
  /** Các trang có khảo sát mà khách đã trả lời trong 30 ngày qua. */
  answered: string[];
  shown_today: Record<string, number>;
  /** Ba số đầu của số điện thoại đã xác thực. */
  phone_prefix: string;
}
export const NOBODY: Known = {
  visits_total: 0, visits_30d: 0, seen: [], clicked: [], locations: [], gender: '', age: null, has_phone: false, has_email: false, social: [], used_voucher: false,
  verified_at: null, answered: [], shown_today: {}, phone_prefix: '',
};
export const recognise = (tenantId: string, device: string, timezone: string): Promise<Known> => asSystem(async (tx) => (await tx.one<any>(
  `WITH e AS MATERIALIZED (SELECT type, ts, campaign_id, location_id FROM events WHERE tenant_id = $1 AND device_hash = $2 AND ts > now() - interval '180 days'),
        g AS (SELECT g.*, d.verified_at FROM guest_devices d JOIN guests g ON g.id = d.guest_id WHERE d.tenant_id = $1 AND d.device_hash = $2)
   SELECT coalesce((SELECT visits FROM devices WHERE tenant_id = $1 AND device_hash = $2), 0) AS visits_total,
          (SELECT count(*) FROM e WHERE type = 'auth_success' AND ts > now() - interval '30 days') AS visits_30d,
          coalesce((SELECT array_agg(DISTINCT campaign_id::text) FROM e WHERE type = 'impression' AND campaign_id IS NOT NULL), '{}') AS seen,
          coalesce((SELECT array_agg(DISTINCT campaign_id::text) FROM e WHERE type = 'click'), '{}') AS clicked,
          coalesce((SELECT array_agg(DISTINCT location_id::text) FROM e WHERE type = 'auth_success' AND location_id IS NOT NULL), '{}') AS locations,
          coalesce((SELECT gender FROM g), '') AS gender,
          (SELECT extract(year FROM now())::int - birth_year FROM g) AS age,
          coalesce((SELECT phone_hash IS NOT NULL FROM g), false) AS has_phone,
          coalesce((SELECT left(phone_mask, 3) FROM g WHERE phone_hash IS NOT NULL), '') AS phone_prefix,
          coalesce((SELECT email_enc IS NOT NULL FROM g), false) AS has_email,
          coalesce((SELECT array_agg(DISTINCT provider) FROM guest_identities WHERE guest_id = (SELECT id FROM g)), '{}') AS social,
          EXISTS (SELECT 1 FROM voucher_devices WHERE tenant_id = $1 AND device_hash = $2) AS used_voucher,
          (SELECT verified_at FROM g) AS verified_at,
          coalesce((SELECT array_agg(DISTINCT creative_id::text) FROM survey_answers WHERE guest_id = (SELECT id FROM g) AND answered_at > now() - interval '30 days'), '{}') AS answered,
          coalesce((SELECT jsonb_object_agg(campaign_id, n) FROM (SELECT campaign_id, count(*) AS n FROM e WHERE type = 'impression' AND campaign_id IS NOT NULL
            AND ts >= date_trunc('day', now() AT TIME ZONE $3) AT TIME ZONE $3 GROUP BY 1) x), '{}') AS shown_today`, [tenantId, device, timezone]))!);

// ---- Ghi hồ sơ khi khách xác thực
export interface Visit { tenantId: string; device: string; locationId: string | null; channel: string; /** Mã băm cookie của trình duyệt, để khách tự xem lại dữ liệu trên chính máy này. */ browser: string | null }
export interface Consent { policy_version: number; purposes: string[] }

export const GID = 'gid';
/** Mã băm của trình duyệt khách, đọc từ cookie của cổng. Không có hoặc sai dạng thì trả về null. */
export function browserOf(cookies: Record<string, unknown> | undefined): string | null {
  const gid = String(cookies?.[GID] ?? '');
  return /^[\w-]{43}$/.test(gid) ? hashDevice(`browser:${gid}`) : null;
}
/** Hồ sơ mới nhất khách đã khai trên trình duyệt này. Hồ sơ gắn số điện thoại hay tài khoản thì phải xác nhận bằng chính số hoặc tài khoản đó. */
export const OWN_GUEST = `SELECT g.id FROM guest_devices d JOIN guests g ON g.id = d.guest_id
  WHERE d.tenant_id = $1 AND d.browser_hash = $2 AND g.phone_hash IS NULL AND NOT EXISTS (SELECT 1 FROM guest_identities i WHERE i.guest_id = g.id) ORDER BY d.verified_at DESC LIMIT 1`;

/** Thứ khách đã chứng minh là của mình: số điện thoại qua OTP, hoặc một tài khoản mạng xã hội. */
export type Proof = { phone: string } | { provider: Social; subject: string; name: string; email: string } | null;
export const subjectHash = (tenantId: string, provider: Social, subject: string) => hashPii(tenantId, `${provider}:${subject}`);

/** Nhập hồ sơ chưa xác thực của thiết bị vào hồ sơ đã xác thực của cùng người đó. */
async function mergeInto(tx: Tx, from: string, to: string) {
  await tx.count('UPDATE consents SET guest_id = $2 WHERE guest_id = $1', [from, to]);
  await tx.count(`UPDATE survey_answers a SET guest_id = $2 WHERE guest_id = $1 AND NOT EXISTS (SELECT 1 FROM survey_answers b WHERE b.guest_id = $2 AND b.creative_id = a.creative_id AND b.question_key = a.question_key)`, [from, to]);
  await tx.count('UPDATE guest_devices SET guest_id = $2 WHERE guest_id = $1', [from, to]);
  // Điều khách đã khai ở hồ sơ cũ mà hồ sơ mới chưa có thì mang sang. Email mã hóa gắn với từng hồ sơ nên phải mã hóa lại.
  await tx.count(`UPDATE guests t SET birthday = coalesce(t.birthday, f.birthday), birth_year = coalesce(t.birth_year, f.birth_year), gender = coalesce(nullif(t.gender, ''), f.gender),
    display_name = coalesce(nullif(t.display_name, ''), f.display_name) FROM guests f WHERE t.id = $2 AND f.id = $1`, [from, to]);
  const old = (await tx.one('SELECT email_enc, email_mask FROM guests WHERE id = $1', [from]))!;
  if (old.email_enc) await tx.count('UPDATE guests SET email_enc = $2, email_mask = $3 WHERE id = $1 AND email_enc IS NULL', [to, seal('pii', open('pii', old.email_enc, from), to), old.email_mask]);
  await tx.count('DELETE FROM guests WHERE id = $1', [from]);
}

/** Gắn thiết bị vào hồ sơ khách. Đã xác thực thì gộp mọi thiết bị của số điện thoại hoặc tài khoản đó vào một hồ sơ. */
export async function saveGuest(tx: Tx, v: Visit, consent: Consent, proof: Proof): Promise<string> {
  const phone = proof && 'phone' in proof ? proof.phone : null;
  const social = proof && 'provider' in proof ? proof : null;
  const hash = phone ? hashPii(v.tenantId, phone) : social && subjectHash(v.tenantId, social.provider, social.subject);
  const current = await tx.one(
    `SELECT g.id, g.phone_hash, coalesce((SELECT array_agg(provider) FROM guest_identities i WHERE i.guest_id = g.id), '{}') AS logins
       FROM guest_devices d JOIN guests g ON g.id = d.guest_id WHERE d.tenant_id = $1 AND d.device_hash = $2 FOR UPDATE OF g`, [v.tenantId, v.device]);
  let id: string | undefined = current?.id;
  if (hash) {
    await tx.one('SELECT pg_advisory_xact_lock(hashtextextended($1, 2))', [hash]);
    const same = social ? await tx.one('SELECT guest_id AS id FROM guest_identities WHERE tenant_id = $1 AND provider = $2 AND subject_hash = $3', [v.tenantId, social.provider, hash])
      : await tx.one('SELECT id FROM guests WHERE tenant_id = $1 AND phone_hash = $2', [v.tenantId, hash]);
    if (same) {
      if (current && current.id !== same.id && !current.phone_hash && !current.logins.length) await mergeInto(tx, current.id, same.id);
      id = same.id;
    } else if (current && (social ? current.logins.includes(social.provider) : current.phone_hash)) id = undefined; // máy đổi chủ hoặc dùng số, tài khoản khác: hồ sơ mới
  }
  if (!id) {
    id = uuid7();
    await tx.count('INSERT INTO guests (id, tenant_id, source, last_location_id) VALUES ($1,$2,$3,$4)', [id, v.tenantId, v.channel, v.locationId]);
  }
  if (phone) await tx.count('UPDATE guests SET phone_enc = $2, phone_hash = $3, phone_mask = $4 WHERE id = $1', [id, seal('pii', phone, id), hash, maskPhone(phone)]);
  if (social) {
    await tx.count('INSERT INTO guest_identities (tenant_id, provider, subject_hash, guest_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [v.tenantId, social.provider, hash, id]);
    // Không ghi đè tên hay email mà khách đã tự khai.
    await tx.count(`UPDATE guests SET display_name = CASE WHEN display_name = '' THEN $2 ELSE display_name END WHERE id = $1`, [id, social.name]);
    const e = social.email.toLowerCase();
    if (e) await tx.count('UPDATE guests SET email_enc = $2, email_mask = $3 WHERE id = $1 AND email_enc IS NULL', [id, seal('pii', e, id), maskEmail(e)]);
  }
  if (consent.purposes.includes('marketing')) await tx.count('UPDATE guests SET marketing_off_at = NULL WHERE id = $1', [id]);
  await tx.count(`INSERT INTO guest_devices (tenant_id, device_hash, guest_id, browser_hash) VALUES ($1,$2,$3,$4)
    ON CONFLICT (tenant_id, device_hash) DO UPDATE SET guest_id = $3, verified_at = now(), browser_hash = $4`, [v.tenantId, v.device, id, v.browser]);
  await tx.count('UPDATE guests SET last_seen_at = now() WHERE id = $1', [id]);
  await tx.count('INSERT INTO consents (id, tenant_id, guest_id, policy_version, purposes, channel, location_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [uuid7(), v.tenantId, id, consent.policy_version, consent.purposes, v.channel, v.locationId]);
  await emit(tx, v.tenantId, 'guest.consented', { guest_id: id, source: v.channel, location_id: v.locationId, purposes: consent.purposes, policy_version: consent.policy_version });
  return id;
}

export const answersBody = z.record(z.string().max(40), z.union([z.string().trim().max(500), z.number(), z.array(z.string().max(100)).max(20)]))
  .refine((a) => Object.keys(a).length <= 20);
/** Kiểm tra câu trả lời theo đúng câu hỏi của trang mà khách đang xem. */
export function checkAnswers(s: Survey, given: z.infer<typeof answersBody>) {
  const out: { key: string; label: string; field: string; value: string | number | string[] }[] = [];
  const bad = (label: string, why: string) => new Problem(422, 'SURVEY_INVALID', `${label}: ${why}`);
  for (const q of s.questions) {
    const v = given[q.key];
    if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) {
      if (q.required) throw bad(q.label, 'hãy trả lời câu này');
      continue;
    }
    if (q.type === 'single' && !(typeof v === 'string' && q.options.includes(v))) throw bad(q.label, 'lựa chọn không hợp lệ');
    if (q.type === 'multi' && !(Array.isArray(v) && v.every((x) => q.options.includes(x)))) throw bad(q.label, 'lựa chọn không hợp lệ');
    if (q.type === 'text' && typeof v !== 'string') throw bad(q.label, 'hãy nhập chữ');
    const value = q.type === 'number' || q.field === 'birth_year' ? Number(v) : v;
    if (typeof value === 'number' && !Number.isFinite(value)) throw bad(q.label, 'hãy nhập số');
    if (q.field === 'birth_year' && !(Number.isInteger(value) && Number(value) >= 1900 && Number(value) <= new Date().getFullYear())) throw bad(q.label, 'năm sinh chưa đúng');
    if (q.field === 'birthday' && !parseBirthday(value)) throw bad(q.label, 'ngày sinh chưa đúng');
    if (q.field === 'email' && !z.email().safeParse(value).success) throw bad(q.label, 'email chưa đúng');
    out.push({ key: q.key, label: q.label, field: q.field, value });
  }
  if (s.ask_gender && typeof given.gender === 'string' && given.gender in GENDERS) out.push({ key: 'gender', label: 'Giới tính', field: 'gender', value: given.gender });
  return out;
}
export const saveBirthday = (tx: Tx, guestId: string, raw: unknown) => tx.count('UPDATE guests SET birthday = $2 WHERE id = $1', [guestId, parseBirthday(raw)]);
export async function saveAnswers(tx: Tx, tenantId: string, guestId: string, creativeId: string, answers: ReturnType<typeof checkAnswers>) {
  for (const a of answers) {
    if (a.field === 'email') {
      const e = String(a.value).toLowerCase();
      await tx.count('UPDATE guests SET email_enc = $2, email_mask = $3 WHERE id = $1', [guestId, seal('pii', e, guestId), maskEmail(e)]);
      continue; // email chỉ nằm trong hồ sơ, dạng mã hóa
    }
    if (a.field === 'birthday') {
      await saveBirthday(tx, guestId, a.value);
      continue; // cũng chỉ nằm trong hồ sơ
    }
    if (a.field) await tx.count(`UPDATE guests SET ${{ display_name: 'display_name', birth_year: 'birth_year', gender: 'gender' }[a.field]!} = $2 WHERE id = $1`, [guestId, a.value]);
    if (a.field === 'display_name') continue;
    await tx.count(
      `INSERT INTO survey_answers (tenant_id, guest_id, creative_id, question_key, question, value) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (guest_id, creative_id, question_key) DO UPDATE SET question = $5, value = $6, answered_at = now()`,
      [tenantId, guestId, creativeId, a.key, a.label, JSON.stringify(a.value)]);
  }
}

/** Xóa dữ liệu cá nhân. Lượt kết nối cũ đổi sang mã ngẫu nhiên, nên số liệu tổng còn đúng mà không truy ra được khách. */
export async function eraseGuest(tx: Tx, tenantId: string, guestId: string) {
  for (const { device_hash } of await tx.rows('SELECT device_hash FROM guest_devices WHERE guest_id = $1', [guestId])) {
    const blank = `xoa-${newToken()}`;
    await tx.count('DELETE FROM pixel_consents WHERE tenant_id = $1 AND device_hash = $2', [tenantId, device_hash]);
    for (const table of ['events', 'devices', 'voucher_devices']) await tx.count(`UPDATE ${table} SET device_hash = $3 WHERE tenant_id = $1 AND device_hash = $2`, [tenantId, device_hash, blank]);
  }
  await tx.count('DELETE FROM otp_requests WHERE tenant_id = $1 AND phone_hash = (SELECT phone_hash FROM guests WHERE id = $2)', [tenantId, guestId]);
  await tx.count('DELETE FROM guests WHERE id = $1', [guestId]);
}
export async function eraseInactive() {
  const old = await asSystem((tx) => tx.rows(
    `SELECT g.id, g.tenant_id FROM guests g JOIN tenants t ON t.id = g.tenant_id
      WHERE g.last_seen_at < now() - make_interval(months => coalesce((t.settings->>'retention_months')::int, 24)) LIMIT 1000`));
  await asSystem((tx) => tx.count(
    `DELETE FROM pixel_consents p USING tenants t WHERE t.id = p.tenant_id
        AND coalesce(p.withdrawn_at, p.granted_at) < now() - make_interval(months => coalesce((t.settings->>'retention_months')::int, 24))`));
  for (const g of old) await asSystem((tx) => eraseGuest(tx, g.tenant_id, g.id));
  if (old.length) console.log(`Đã xóa ${old.length} hồ sơ khách quá hạn lưu`);
}
/** Đủ dữ liệu của một khách, dùng cho trang chi tiết và cho chính khách tra cứu. */
export async function fullGuest(tx: Tx, id: string) {
  const g = (await tx.one('SELECT * FROM guests WHERE id = $1', [id]))!;
  return {
    id, display_name: g.display_name, gender: g.gender, birth_year: g.birth_year, birthday: showBirthday(g.birthday), source: g.source, first_seen_at: g.first_seen_at, last_seen_at: g.last_seen_at,
    phone: g.phone_enc ? open('pii', g.phone_enc, id).replace('+84', '0') : '', email: g.email_enc ? open('pii', g.email_enc, id) : '',
    logins: (await tx.rows('SELECT DISTINCT provider FROM guest_identities WHERE guest_id = $1 ORDER BY 1', [id])).map((i) => SOCIAL_NAMES[i.provider as Social]), marketing_off_at: g.marketing_off_at,
    messages: await tx.rows(`SELECT m.name, m.channel, r.sent_at FROM care_recipients r JOIN care_messages m ON m.id = r.message_id WHERE r.guest_id = $1 AND r.status = 'sent' ORDER BY r.sent_at DESC LIMIT 50`, [id]),
    answers: await tx.rows('SELECT question, value, answered_at FROM survey_answers WHERE guest_id = $1 ORDER BY answered_at DESC', [id]),
    partners: await tx.rows('SELECT p.partner, p.granted_at, p.withdrawn_at FROM pixel_consents p JOIN guest_devices d ON d.tenant_id = p.tenant_id AND d.device_hash = p.device_hash WHERE d.guest_id = $1 ORDER BY p.granted_at DESC LIMIT 50', [id]),
    consents: await tx.rows('SELECT policy_version, purposes, channel, granted_at, withdrawn_at FROM consents WHERE guest_id = $1 ORDER BY granted_at DESC LIMIT 50', [id]),
  };
}

const query = listQuery.extend({
  source: z.enum(['survey', 'otp', ...SOCIAL]).optional(), gender: z.enum(['male', 'female', 'other']).optional(), location_id: z.uuid().optional(), segment_id: z.uuid().optional(),
});
const exportBody = z.object({ reason: z.string().trim().min(5, 'Hãy ghi rõ lý do xuất').max(500), segment_id: z.uuid().nullish() });
const EXPORT_MAX = 50_000;

@Controller('api/v1/guests')
export class GuestController {
  @Need('guest:read') @Get()
  list(@Me() me: Actor, @Query(valid(query)) q: z.infer<typeof query>) {
    return inTenant(me, async (tx, tenantId) => {
      const phone = normalizePhone(q.q);
      const p: unknown[] = [q.cursor ?? null, like(q.q), phone && hashPii(tenantId, phone), q.source ?? null, q.gender ?? null, q.location_id ?? null, ownerOf(me), q.limit + 1];
      const segment = await segmentSql(tx, q.segment_id, p);
      return page(await tx.rows(
        `SELECT g.id, g.display_name, g.phone_mask, g.email_mask, g.gender, g.birth_year, g.source, g.first_seen_at, g.last_seen_at, l.name AS last_location,
                (SELECT coalesce(sum(d.visits), 0)::int FROM guest_devices x JOIN devices d ON d.tenant_id = x.tenant_id AND d.device_hash = x.device_hash WHERE x.guest_id = g.id) AS visits,
                EXISTS (SELECT 1 FROM consents c WHERE c.guest_id = g.id AND c.withdrawn_at IS NULL) AS consented
           FROM guests g LEFT JOIN locations l ON l.id = g.last_location_id
          WHERE ($1::uuid IS NULL OR g.id < $1) AND (g.display_name ILIKE $2 OR g.phone_mask ILIKE $2 OR g.phone_hash = $3)
            AND ($4::text IS NULL OR g.source = $4) AND ($5::text IS NULL OR g.gender = $5)
            AND (($6::uuid IS NULL AND $7::uuid IS NULL) OR EXISTS (
              SELECT 1 FROM guest_devices x JOIN events e ON e.tenant_id = x.tenant_id AND e.device_hash = x.device_hash JOIN locations el ON el.id = e.location_id
               WHERE x.guest_id = g.id AND ($6::uuid IS NULL OR el.id = $6) AND ($7::uuid IS NULL OR el.owner_user_id = $7)))
            AND ${segment}
          ORDER BY g.id DESC LIMIT $8`,
        p), q.limit);
    });
  }

  /** Xem đủ SĐT, email của một khách được ghi nhật ký. */
  @Need('guest:write') @Get(':id')
  get(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    return inTenant(me, async (tx) => {
      if (!await tx.one('SELECT 1 FROM guests WHERE id = $1', [id])) throw notFound('khách');
      await audit(tx, me, 'view_personal', 'guest', id);
      return {
        ...await fullGuest(tx, id),
        timeline: await tx.rows(
          `SELECT e.ts, e.type, e.auth_method, l.name AS location_name, c.name AS campaign_name FROM guest_devices x
             JOIN events e ON e.tenant_id = x.tenant_id AND e.device_hash = x.device_hash LEFT JOIN locations l ON l.id = e.location_id LEFT JOIN campaigns c ON c.id = e.campaign_id
            WHERE x.guest_id = $1 AND e.type IN ('impression', 'click', 'auth_success', 'auth_error', 'survey_submit') ORDER BY e.ts DESC LIMIT 100`, [id]),
      };
    });
  }

  @Need('guest:write') @Delete(':id') @HttpCode(204)
  async remove(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    await inTenant(me, async (tx, tenantId) => {
      if (!await tx.one('SELECT 1 FROM guests WHERE id = $1 FOR UPDATE', [id])) throw notFound('khách');
      await eraseGuest(tx, tenantId, id);
      await audit(tx, me, 'delete', 'guest', id);
    });
  }

  @Need('guest:export') @Post('export') @HttpCode(200)
  async export(@Me() me: Actor, @Body(valid(exportBody)) b: z.infer<typeof exportBody>, @Res() res: Response) {
    const rows = await inTenant(me, async (tx) => {
      // Chỉ xuất khách còn đồng ý nhận thông tin quảng cáo.
      const p: unknown[] = [EXPORT_MAX];
      const segment = await segmentSql(tx, b.segment_id, p);
      const list = await tx.rows(
        `SELECT g.* FROM guests g WHERE ${segment} AND ${MARKETING_OK} ORDER BY g.id DESC LIMIT $1`, p);
      await audit(tx, me, 'export', 'guest', null, null, { reason: b.reason, segment_id: b.segment_id ?? undefined, count: list.length });
      return list;
    });
    res.type(XLSX_TYPE).setHeader('Content-Disposition', 'attachment; filename="khach.xlsx"');
    res.send(xlsx('Khách', [28, 16, 30, 12, 12, 20], [['Tên', 'Điện thoại', 'Email', 'Giới tính', 'Năm sinh', 'Lần cuối'],
      ...rows.map((g) => [g.display_name, g.phone_enc ? open('pii', g.phone_enc, g.id).replace('+84', '0') : '', g.email_enc ? open('pii', g.email_enc, g.id) : '',
        GENDERS[g.gender] ?? '', String(g.birth_year ?? ''), g.last_seen_at.toISOString().slice(0, 10)])]));
  }
}
