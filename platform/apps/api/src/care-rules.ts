// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { clockAt } from './ads.js';
import { birthdaysOn } from './birthday.js';
import { audienceSql, KINDS, Kind, newCode } from './care.js';
import { uuid7 } from './crypto.js';
import { asSystem, Row, Tx } from './db.js';
import { Actor, audit, inTenant, Me, Need, notFound, Problem, uuidParam, valid } from './http.js';
import { channelOf } from './messaging.js';
import { settingsOf } from './settings.js';

const FROM_MIN = 9 * 60;
const TO_MIN = 21 * 60;
/** Một khách không nhận hai tin sinh nhật trong chừng này ngày, dù đổi số ngày gửi trước. */
const BIRTHDAY_GAP = 300;

const body = z.object({
  name: z.string().trim().min(1, 'Hãy nhập tên').max(200),
  kind: z.enum(['birthday', 'winback']),
  days: z.number('Hãy nhập số ngày').int('Hãy nhập số nguyên').min(0).max(365),
  channel: z.enum(['sms', 'zalo']),
  body: z.string().trim().min(1, 'Hãy nhập nội dung').max(500, 'Nội dung tối đa 500 ký tự'),
  active: z.boolean().default(false),
}).refine((r) => r.kind !== 'birthday' || r.days <= 30, { path: ['days'], message: 'Gửi trước tối đa 30 ngày' })
  .refine((r) => r.kind !== 'winback' || r.days >= 7, { path: ['days'], message: 'Ít nhất 7 ngày' });
type RuleBody = z.infer<typeof body>;

/** Khách tới dịp hôm nay và chưa nhận tin của dịp này. */
async function dueSql(tx: Tx, r: Pick<Row, 'id' | 'kind' | 'days'>, today: string, params: unknown[]) {
  const base = `${await audienceSql(tx, null, params)}`;
  const id = `$${params.push(r.id ?? null)}::uuid`;
  const got = (since: string) => `NOT EXISTS (SELECT 1 FROM care_recipients x JOIN care_messages m ON m.id = x.message_id WHERE x.guest_id = g.id AND m.rule_id = ${id} AND m.created_at > ${since})`;
  return r.kind === 'birthday'
    ? `${base} AND g.birthday = ANY($${params.push(birthdaysOn(today, r.days))}::text[]) AND ${got(`now() - interval '${BIRTHDAY_GAP} days'`)}`
    : `${base} AND g.last_seen_at < now() - make_interval(days => $${params.push(r.days)}::int) AND ${got('g.last_seen_at')}`;
}

@Controller('api/v1/care-rules')
export class CareRuleController {
  private async checkChannel(tx: Tx, tenantId: string, b: RuleBody) {
    const s = settingsOf((await tx.one('SELECT settings FROM tenants WHERE id = $1', [tenantId]))!.settings);
    if (b.active && !channelOf(s[`otp_${b.channel}`])) throw new Problem(409, 'CHANNEL_OFF', `Kênh ${KINDS[b.channel as Kind]} chưa bật ở mục Cấu hình`);
  }
  @Need('care:write') @Get()
  list(@Me() me: Actor) {
    return inTenant(me, async (tx) => ({
      data: await tx.rows(
        `SELECT r.*, c.* FROM care_rules r CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE x.status = 'sent') AS sent, count(*) FILTER (WHERE x.simulated) AS simulated, max(x.sent_at) AS last_sent_at,
             count(*) FILTER (WHERE x.status = 'sent' AND g.last_seen_at > x.sent_at) AS came_back
             FROM care_messages m JOIN care_recipients x ON x.message_id = m.id JOIN guests g ON g.id = x.guest_id WHERE m.rule_id = r.id) c ORDER BY r.id DESC`),
      // Để người soạn biết đã có bao nhiêu khách cho ngày sinh.
      birthdays: (await tx.one(`SELECT count(*) AS n FROM guests g WHERE g.birthday IS NOT NULL AND ${await audienceSql(tx, null, [])}`))!.n,
    }));
  }
  /** Bật lúc này thì bao nhiêu khách nhận tin ở lượt đầu. */
  @Need('care:write') @Post('preview') @HttpCode(200)
  preview(@Me() me: Actor, @Body(valid(z.object({ id: z.uuid().nullish(), kind: z.enum(['birthday', 'winback']), days: z.number().int().min(0).max(365) }))) b: Row) {
    return inTenant(me, async (tx, tenantId) => {
      const { timezone } = (await tx.one('SELECT timezone FROM tenants WHERE id = $1', [tenantId]))!;
      const params: unknown[] = [];
      const where = await dueSql(tx, { id: b.id, kind: b.kind, days: b.days }, clockAt(timezone).day, params);
      return tx.one(`SELECT count(*) AS guests FROM guests g WHERE ${where}`, params);
    });
  }
  @Need('care:write') @Post()
  create(@Me() me: Actor, @Body(valid(body)) b: RuleBody) {
    return inTenant(me, async (tx, tenantId) => {
      await this.checkChannel(tx, tenantId, b);
      const r = await tx.one('INSERT INTO care_rules (id, tenant_id, name, kind, days, channel, body, active, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING *',
        [uuid7(), tenantId, b.name, b.kind, b.days, b.channel, b.body, b.active, me.userId]);
      await audit(tx, me, 'create', 'care_rule', r!.id, null, r);
      return r;
    });
  }
  @Need('care:write') @Put(':id')
  update(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(body)) b: RuleBody) {
    return inTenant(me, async (tx, tenantId) => {
      const before = await tx.one('SELECT * FROM care_rules WHERE id = $1 FOR UPDATE', [id]);
      if (!before) throw notFound('tin tự động');
      if (before.kind !== b.kind) throw new Problem(422, 'VALIDATION', 'Không đổi được dịp gửi. Hãy tạo tin tự động khác.');
      await this.checkChannel(tx, tenantId, b);
      const r = await tx.one('UPDATE care_rules SET name=$2, days=$3, channel=$4, body=$5, active=$6, updated_at=now(), updated_by=$7 WHERE id=$1 RETURNING *', [id, b.name, b.days, b.channel, b.body, b.active, me.userId]);
      await audit(tx, me, 'update', 'care_rule', id, before, r);
      return r;
    });
  }
  /** Tin đã gửi vẫn được giữ để đối chiếu; tin đang chờ thì dừng. */
  @Need('care:write') @Delete(':id') @HttpCode(204)
  async remove(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    await inTenant(me, async (tx) => {
      const r = await tx.one('SELECT * FROM care_rules WHERE id = $1 FOR UPDATE', [id]);
      if (!r) throw notFound('tin tự động');
      await tx.count(`UPDATE care_recipients SET status = 'skipped', result = 'Đã hủy trước khi gửi' WHERE status = 'waiting' AND message_id IN (SELECT id FROM care_messages WHERE rule_id = $1)`, [id]);
      await tx.count('DELETE FROM care_rules WHERE id = $1', [id]);
      await audit(tx, me, 'delete', 'care_rule', id, r);
    });
  }
}

/** Mỗi quy tắc chạy một lần mỗi ngày, sau 9 giờ sáng của đơn vị. Máy chủ tắt cả ngày thì ngày đó bỏ qua. */
export async function runCareRules() {
  const rules = await asSystem((tx) => tx.rows(
    `SELECT r.id, r.channel, r.last_run_on, t.timezone, t.settings FROM care_rules r JOIN tenants t ON t.id = r.tenant_id WHERE r.active AND t.status = 'active' AND t.deleted_at IS NULL`));
  for (const x of rules) {
    const now = clockAt(x.timezone);
    if (now.minute < FROM_MIN || now.minute >= TO_MIN || x.last_run_on === now.day || !channelOf(settingsOf(x.settings)[`otp_${x.channel as Kind}`])) continue;
    await asSystem((tx) => runRule(tx, x.id, now.day)).catch((e) => console.error(`Tin tự động ${x.id} chưa chạy được:`, e.message));
  }
}
async function runRule(tx: Tx, id: string, today: string) {
  const r = await tx.one('SELECT * FROM care_rules WHERE id = $1 AND active AND last_run_on IS DISTINCT FROM $2::date FOR UPDATE', [id, today]);
  if (!r) return;
  await tx.count('UPDATE care_rules SET last_run_on = $2 WHERE id = $1', [id, today]);
  const params: unknown[] = [];
  const where = await dueSql(tx, r as Row & { id: string; kind: string; days: number }, today, params);
  const ids = (await tx.rows(`SELECT g.id FROM guests g WHERE g.tenant_id = $${params.push(r.tenant_id)} AND ${where}`, params)).map((g) => g.id);
  if (!ids.length) return;
  const message = uuid7();
  await tx.count(`INSERT INTO care_messages (id, tenant_id, name, channel, segment_name, body, status, send_at, rule_id) VALUES ($1,$2,$3,$4,$5,$6,'sending',now(),$7)`,
    [message, r.tenant_id, `${r.name}, ${today.split('-').reverse().join('/')}`, r.channel, r.kind === 'birthday' ? 'Khách sắp tới sinh nhật' : `Khách ${r.days} ngày chưa quay lại`, r.body, r.id]);
  for (let i = 0; i < ids.length; i += 5000) {
    const part = ids.slice(i, i + 5000);
    await tx.count(`INSERT INTO care_recipients (tenant_id, message_id, guest_id, stop_code) SELECT $1, $2, * FROM unnest($3::uuid[], $4::text[])`, [r.tenant_id, message, part, part.map(newCode)]);
  }
}
