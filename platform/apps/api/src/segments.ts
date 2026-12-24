// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { audienceRules, Group, Leaf, leavesOf } from './audience.js';
import { uuid7 } from './crypto.js';
import { Tx } from './db.js';
import { MARKETING_OK } from './guests.js';
import { Actor, audit, inTenant, like, ListQuery, listQuery, Me, Need, notFound, page, Problem, uuidParam, valid } from './http.js';
import { thenRefreshPortal } from './portal-cache.js';

/** Giờ và thứ là chuyện của lúc mở cổng, không phải của khách; nhóm lồng nhóm thì dễ thành vòng lặp. */
const NOT_HERE = new Set(['hour', 'weekday', 'segment']);
const IDS = new Set(['seen', 'clicked', 'locations']);
const rules = audienceRules.superRefine((g, ctx) => {
  for (const r of leavesOf(g)) {
    if (NOT_HERE.has(r.field)) ctx.addIssue({ code: 'custom', message: 'Nhóm khách không dùng được tiêu chí giờ, thứ hoặc nhóm khác' });
    if (IDS.has(r.field) && !z.uuid().safeParse(r.value).success) ctx.addIssue({ code: 'custom', message: 'Chiến dịch hoặc địa điểm đã chọn không hợp lệ' });
  }
});
const body = z.object({ name: z.string().trim().min(1, 'Hãy nhập tên').max(100), rules });
type SegmentBody = z.infer<typeof body>;
const previewBody = z.object({ rules });

const MINE = 'FROM guest_devices x JOIN events e ON e.tenant_id = x.tenant_id AND e.device_hash = x.device_hash WHERE x.guest_id = g.id';
const seen = (condition: string) => `EXISTS (SELECT 1 ${MINE} AND e.ts > now() - interval '180 days' AND ${condition})`;
const VISITS = '(SELECT coalesce(sum(d.visits), 0) FROM guest_devices x JOIN devices d ON d.tenant_id = x.tenant_id AND d.device_hash = x.device_hash WHERE x.guest_id = g.id)';

/** Cùng ý nghĩa với hàm test() trong audience.ts, nhưng tính cho mọi khách đã lưu (bảng guests AS g), gộp các thiết bị của khách. */
function leafSql(r: Leaf, arg: (v: unknown) => string): string {
  const flag = (sql: string) => ((r.cmp === '=') === r.value ? sql : `NOT ${sql}`);
  const member = (sql: string) => (r.cmp === '=' ? sql : `NOT ${sql}`);
  const number = (sql: string) => (r.cmp === 'between' ? `${sql} BETWEEN ${arg(r.value)}::numeric AND ${arg(r.to)}::numeric` : `${sql} ${r.cmp} ${arg(r.value)}::numeric`);
  switch (r.field) {
    case 'os': case 'device_type': case 'browser': return member(seen(`e.${r.field} = ${arg(r.value)}`));
    case 'seen': return member(seen(`e.type = 'impression' AND e.campaign_id = ${arg(r.value)}::uuid`));
    case 'clicked': return member(seen(`e.type = 'click' AND e.campaign_id = ${arg(r.value)}::uuid`));
    case 'locations': return member(seen(`e.type = 'auth_success' AND e.location_id = ${arg(r.value)}::uuid`));
    case 'gender': return `(g.gender <> '' AND g.gender ${r.cmp} ${arg(r.value)})`;
    case 'age': return `(g.birth_year IS NOT NULL AND ${number('extract(year FROM now())::int - g.birth_year')})`;
    case 'visits_total': return number(VISITS);
    case 'visits_30d': return number(`(SELECT count(*) ${MINE} AND e.type = 'auth_success' AND e.ts > now() - interval '30 days')`);
    case 'returning': return flag(`(${VISITS} > 0)`);
    case 'has_phone': return flag('(g.phone_hash IS NOT NULL)');
    case 'has_email': return flag('(g.email_enc IS NOT NULL)');
    case 'social': return member(`EXISTS (SELECT 1 FROM guest_identities i WHERE i.guest_id = g.id AND i.provider = ${arg(r.value)})`);
    case 'used_voucher': return flag('EXISTS (SELECT 1 FROM guest_devices x JOIN voucher_devices v ON v.tenant_id = x.tenant_id AND v.device_hash = x.device_hash WHERE x.guest_id = g.id)');
    default: return 'false';
  }
}
function groupSql(rule: Group | Leaf, params: unknown[]): string {
  if ('op' in rule) return `(${rule.rules.map((r) => groupSql(r, params)).join(rule.op === 'and' ? ' AND ' : ' OR ')})`;
  return leafSql(rule, (v) => `$${params.push(v)}`);
}
/** Điều kiện SQL của một nhóm đã lưu; tham số được nối thêm vào `params`. */
export async function segmentSql(tx: Tx, id: string | null | undefined, params: unknown[]): Promise<string> {
  if (!id) return 'true';
  const s = await tx.one('SELECT rules FROM segments WHERE id = $1', [id]);
  if (!s) throw notFound('nhóm khách');
  return groupSql(s.rules, params);
}

@Controller('api/v1/segments')
export class SegmentController {
  @Need('guest:read', 'campaign:write') @Get()
  list(@Me() me: Actor, @Query(valid(listQuery)) q: ListQuery) {
    return inTenant(me, async (tx) => page(await tx.rows(
      `SELECT s.id, s.name, s.rules, s.updated_at,
              (SELECT count(*) FROM campaigns c WHERE c.deleted_at IS NULL AND strpos(c.audience::text, s.id::text) > 0) AS campaigns
         FROM segments s WHERE s.name ILIKE $1 AND ($2::uuid IS NULL OR s.id < $2) ORDER BY s.id DESC LIMIT $3`,
      [like(q.q), q.cursor ?? null, q.limit + 1]), q.limit));
  }

  @Need('guest:write') @Post('preview') @HttpCode(200)
  preview(@Me() me: Actor, @Body(valid(previewBody)) b: z.infer<typeof previewBody>) {
    return inTenant(me, async (tx) => {
      const params: unknown[] = [];
      const where = groupSql(b.rules, params);
      return tx.one(
        `SELECT count(*) AS guests,
                count(*) FILTER (WHERE ${MARKETING_OK}) AS marketing
           FROM guests g WHERE ${where}`, params);
    });
  }

  @Need('guest:write') @Post()
  create(@Me() me: Actor, @Body(valid(body)) b: SegmentBody) {
    return inTenant(me, async (tx, tenantId) => {
      const s = await tx.one('INSERT INTO segments (id, tenant_id, name, rules, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$5) RETURNING *', [uuid7(), tenantId, b.name, JSON.stringify(b.rules), me.userId]);
      await audit(tx, me, 'create', 'segment', s!.id, null, s);
      return s;
    });
  }

  @Need('guest:write') @Patch(':id')
  update(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(body)) b: SegmentBody) {
    return thenRefreshPortal(inTenant(me, async (tx) => {
      const before = await tx.one('SELECT * FROM segments WHERE id = $1 FOR UPDATE', [id]);
      if (!before) throw notFound('nhóm khách');
      const s = await tx.one('UPDATE segments SET name = $2, rules = $3, updated_at = now(), updated_by = $4 WHERE id = $1 RETURNING *', [id, b.name, JSON.stringify(b.rules), me.userId]);
      await audit(tx, me, 'update', 'segment', id, before, s);
      return s;
    }));
  }

  @Need('guest:write') @Delete(':id') @HttpCode(204)
  async remove(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    await inTenant(me, async (tx) => {
      const s = await tx.one('SELECT * FROM segments WHERE id = $1 FOR UPDATE', [id]);
      if (!s) throw notFound('nhóm khách');
      const waiting = await tx.one(`SELECT name FROM care_messages WHERE segment_id = $1 AND status IN ('draft', 'scheduled') LIMIT 1`, [id]);
      if (waiting) throw new Problem(409, 'IN_USE', `Nhóm này đang dùng ở tin chưa gửi: ${waiting.name}. Hãy đổi nhóm hoặc xóa tin trước.`);
      const used = await tx.rows('SELECT name FROM campaigns WHERE deleted_at IS NULL AND strpos(audience::text, $1) > 0 ORDER BY id DESC LIMIT 3', [id]);
      if (used.length) throw new Problem(409, 'IN_USE', `Nhóm này đang dùng ở chiến dịch: ${used.map((c) => c.name).join(', ')}. Hãy bỏ khỏi chiến dịch trước.`);
      await tx.count('DELETE FROM segments WHERE id = $1', [id]);
      await audit(tx, me, 'delete', 'segment', id, s);
    });
  }
}
