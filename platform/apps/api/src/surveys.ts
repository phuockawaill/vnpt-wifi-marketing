// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Get, HttpCode, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { creatorOf } from './assets.js';
import { CreativeDocument, find } from './creative-doc.js';
import { Row, Tx } from './db.js';
import { GENDERS } from './guests.js';
import { Actor, audit, inTenant, Me, Need, notFound, uuidParam, valid } from './http.js';
import { ownerOf } from './locations.js';
import { xlsx, XLSX_TYPE } from './xlsx.js';

/** Trang chỉ hiện các phiếu gần nhất; số tổng hợp và file Excel tính trên mọi phiếu. */
const SHOWN = 200, MAX = 50_000;
const exportBody = z.object({ reason: z.string().trim().min(5, 'Hãy ghi rõ lý do xuất').max(500) });
/** Tên, năm sinh, giới tính có cột riêng nên không lặp lại trong các câu hỏi khác. */
const PROFILE = ['display_name', 'birth_year', 'email', 'birthday'];
const AGES: [string, number, number][] = [['Dưới 18', 0, 17], ['18 đến 24', 18, 24], ['25 đến 34', 25, 34], ['35 đến 44', 35, 44], ['45 đến 54', 45, 54], ['Từ 55', 55, 200]];
interface Column { key: string; label: string; type: string; options: string[] }

/** Người đã gửi phiếu của một trang. Phiếu chỉ hỏi tên hoặc email không có dòng nào trong survey_answers nên phải nhìn cả sự kiện. Khách đã rút đồng ý thì không tính. */
const SENT = `SELECT creative_id, guest_id, max(at) AS at FROM (
    SELECT creative_id, guest_id, answered_at AS at FROM survey_answers
    UNION ALL SELECT e.creative_id, x.guest_id, e.ts FROM events e JOIN guest_devices x ON x.tenant_id = e.tenant_id AND x.device_hash = e.device_hash WHERE e.type = 'survey_submit' AND e.creative_id IS NOT NULL
  ) s WHERE EXISTS (SELECT 1 FROM consents c WHERE c.guest_id = s.guest_id AND c.withdrawn_at IS NULL)
    AND ($1::uuid IS NULL OR EXISTS (SELECT 1 FROM guest_devices x JOIN events e ON e.tenant_id = x.tenant_id AND e.device_hash = x.device_hash JOIN locations l ON l.id = e.location_id WHERE x.guest_id = s.guest_id AND l.owner_user_id = $1))
  GROUP BY 1, 2`;

async function results(tx: Tx, me: Actor, id: string) {
  const c = await tx.one(
    `SELECT c.id, c.name, v.document FROM creatives c JOIN creative_versions v ON v.id = coalesce(c.approved_version_id, c.current_version_id) WHERE c.id = $1 AND ($2::uuid IS NULL OR c.created_by = $2)`, [id, me.role === 'brand' ? creatorOf(me) : null]);
  if (!c) throw notFound('khảo sát');
  const rows = await tx.rows(
    `SELECT g.id, s.at, g.display_name, g.birth_year, g.gender, l.name AS location_name,
            (SELECT coalesce(jsonb_object_agg(a.question_key, jsonb_build_object('question', a.question, 'value', a.value)), '{}') FROM survey_answers a WHERE a.guest_id = g.id AND a.creative_id = $2) AS answers
       FROM (${SENT}) s JOIN guests g ON g.id = s.guest_id LEFT JOIN locations l ON l.id = g.last_location_id
      WHERE s.creative_id = $2 ORDER BY s.at DESC LIMIT ${MAX}`, [ownerOf(me), id]);
  const asked = find(c.document as CreativeDocument, 'survey')?.questions ?? [];
  const columns: Column[] = asked.filter((q) => !PROFILE.includes(q.field)).map(({ key, label, type, options }) => ({ key, label, type, options }));
  // Câu hỏi đã bỏ khỏi trang nhưng còn câu trả lời thì vẫn hiện.
  const profile = new Set([...asked.filter((q) => PROFILE.includes(q.field)).map((q) => q.key), 'gender']);
  for (const r of rows) for (const [key, a] of Object.entries(r.answers as Record<string, Row>)) {
    if (!profile.has(key) && !columns.some((x) => x.key === key)) columns.push({ key, label: a.question, type: Array.isArray(a.value) ? 'multi' : typeof a.value === 'number' ? 'number' : 'text', options: [] });
  }
  const year = new Date().getFullYear();
  const list = rows.map((r) => ({
    id: r.id as string, at: r.at as Date, display_name: r.display_name as string, birth_year: r.birth_year as number | null, age: r.birth_year ? year - r.birth_year : null, gender: r.gender as string, location_name: r.location_name as string | null,
    answers: Object.fromEntries(columns.filter((q) => r.answers[q.key]).map((q) => [q.key, r.answers[q.key].value as string | number | string[]])),
  }));
  return { id: c.id as string, name: c.name as string, columns, list };
}
type Results = Awaited<ReturnType<typeof results>>;

function summary({ columns, list }: Results) {
  const count = (items: string[], order: readonly string[]) => [...new Set([...order, ...items])].map((name) => ({ name, count: items.filter((x) => x === name).length }));
  const ages = list.flatMap((r) => (r.age === null ? [] : [r.age])), genders = list.flatMap((r) => (r.gender ? [GENDERS[r.gender] ?? r.gender] : []));
  const out: { label: string; answered: number; average?: number; rows: { name: string; count: number }[] }[] = [];
  if (ages.length) out.push({ label: 'Độ tuổi', answered: ages.length, average: ages.reduce((a, b) => a + b, 0) / ages.length, rows: AGES.map(([name, from, to]) => ({ name, count: ages.filter((a) => a >= from && a <= to).length })) });
  if (genders.length) out.push({ label: 'Giới tính', answered: genders.length, rows: count(genders, Object.values(GENDERS)) });
  for (const q of columns) {
    const given = list.flatMap((r) => (r.answers[q.key] === undefined ? [] : [r.answers[q.key]!]));
    if (q.type === 'number') { const n = given.map(Number); if (n.length) out.push({ label: q.label, answered: n.length, average: n.reduce((a, b) => a + b, 0) / n.length, rows: [] }); }
    else if (q.type !== 'text') out.push({ label: q.label, answered: given.length, rows: count(given.flat().map(String), q.options) });
  }
  return out;
}

@Controller('api/v1/surveys')
export class SurveyController {
  /** Các trang có khối khảo sát, trang vừa có phiếu mới đứng đầu. */
  @Need('guest:read') @Get()
  list(@Me() me: Actor) {
    return inTenant(me, async (tx) => ({ data: await tx.rows(
      `SELECT c.id, c.name, count(s.guest_id)::int AS responses, max(s.at) AS last_at FROM creatives c
         JOIN creative_versions v ON v.id = coalesce(c.approved_version_id, c.current_version_id) LEFT JOIN (${SENT}) s ON s.creative_id = c.id
        WHERE ($2::uuid IS NULL OR c.created_by = $2) GROUP BY c.id, c.name, v.document
       HAVING count(s.guest_id) > 0 OR v.document->'blocks' @> '[{"type":"survey"}]' ORDER BY max(s.at) DESC NULLS LAST, c.id DESC LIMIT 200`, [ownerOf(me), me.role === 'brand' ? creatorOf(me) : null]) }));
  }
  @Need('guest:read') @Get(':id')
  get(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    return inTenant(me, async (tx) => {
      const r = await results(tx, me, id);
      return { id, name: r.name, columns: r.columns, total: r.list.length, last_at: r.list[0]?.at ?? null, summary: summary(r), rows: r.list.slice(0, SHOWN) };
    });
  }
  /** Khách đồng ý cho dùng câu trả lời để thống kê, nên file không kèm số điện thoại và email. */
  @Need('guest:export') @Post(':id/export') @HttpCode(200)
  async export(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(exportBody)) b: z.infer<typeof exportBody>, @Res() res: Response) {
    const { r, zone } = await inTenant(me, async (tx, tenantId) => {
      const r = await results(tx, me, id);
      await audit(tx, me, 'export', 'survey', id, null, { reason: b.reason, count: r.list.length });
      return { r, zone: (await tx.one('SELECT timezone FROM tenants WHERE id = $1', [tenantId]))!.timezone as string };
    });
    const time = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short', timeStyle: 'short' });
    res.type(XLSX_TYPE).setHeader('Content-Disposition', 'attachment; filename="khao-sat.xlsx"');
    res.send(xlsx('Khảo sát', [18, 28, 12, 8, 12, 24, ...r.columns.map(() => 28)], [['Thời gian', 'Tên', 'Năm sinh', 'Tuổi', 'Giới tính', 'Địa điểm gần nhất', ...r.columns.map((q) => q.label)],
      ...r.list.map((x) => [time.format(x.at), x.display_name, String(x.birth_year ?? ''), String(x.age ?? ''), GENDERS[x.gender] ?? '', x.location_name ?? '', ...r.columns.map((q) => [x.answers[q.key] ?? ''].flat().join(', '))])]));
  }
}
