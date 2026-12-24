// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { clockAt } from './ads.js';
import { config } from './config.js';
import { open, uuid7 } from './crypto.js';
import { asSystem, asTenant, Row, Tx } from './db.js';
import { MARKETING_OK } from './guests.js';
import { Actor, audit, clientOf, inTenant, like, listQuery, Me, Need, notFound, page, Problem, Public, RateLimit, uuidParam, valid } from './http.js';
import { channelOf } from './messaging.js';
import { segmentSql } from './segments.js';
import { settingsOf } from './settings.js';
import { escapeHtml } from './util.js';

// Nghị định 91/2020/NĐ-CP, Điều 13, 15, 16: nhãn [QC] ở đầu, cách từ chối ở cuối, chỉ gửi từ 7 đến 22 giờ, tối đa 3 tin mỗi số trong 24 giờ.
const LABEL = '[QC] ';
const FROM_MIN = 7 * 60;
const TO_MIN = 22 * 60;
const PER_DAY = 3;
export const KINDS = { sms: 'SMS', zalo: 'Zalo' } as const;
export type Kind = keyof typeof KINDS;

const NAME = '{ten}';
export const render = (body: string, name: string, code: string) => `${LABEL}${body.replaceAll(NAME, name || 'quý khách')} Từ chối nhận tin: ${config.PUBLIC_URL}/tc/${code}`;
export const newCode = () => randomBytes(9).toString('base64url');

const body = z.object({
  name: z.string().trim().min(1, 'Hãy nhập tên').max(200),
  channel: z.enum(['sms', 'zalo']),
  segment_id: z.uuid().nullable().default(null),
  body: z.string().trim().min(1, 'Hãy nhập nội dung').max(500, 'Nội dung tối đa 500 ký tự'),
});
type CareBody = z.infer<typeof body>;
const sendBody = z.object({ send_at: z.iso.datetime({ offset: true, message: 'Thời điểm gửi chưa đúng' }).nullable().default(null) });
const audienceBody = z.object({ segment_id: z.uuid().nullable().default(null) });
/** Tin do quy tắc tự động tạo nằm riêng, xem theo từng quy tắc. */
const messageQuery = listQuery.extend({ rule_id: z.uuid().optional() });
const recipientQuery = z.object({ status: z.enum(['waiting', 'sent', 'failed', 'skipped']).optional() });

const COUNTS = `(SELECT jsonb_build_object('total', count(*), 'waiting', count(*) FILTER (WHERE r.status IN ('waiting', 'sending')), 'sent', count(*) FILTER (WHERE r.status = 'sent'),
    'failed', count(*) FILTER (WHERE r.status = 'failed'), 'skipped', count(*) FILTER (WHERE r.status = 'skipped'), 'simulated', count(*) FILTER (WHERE r.simulated))
  FROM care_recipients r WHERE r.message_id = m.id) AS counts`;

/** Khách nhận được tin: có số điện thoại, còn đồng ý nhận ưu đãi, thuộc nhóm đã chọn. */
export async function audienceSql(tx: Tx, segmentId: string | null, params: unknown[]) {
  return `g.phone_enc IS NOT NULL AND ${MARKETING_OK} AND ${await segmentSql(tx, segmentId, params)}`;
}

@Controller('api/v1/care-messages')
export class CareController {
  private async load(tx: Tx, id: string): Promise<Row> {
    const m = await tx.one('SELECT * FROM care_messages WHERE id = $1 FOR UPDATE', [id]);
    if (!m) throw notFound('tin');
    return m;
  }
  private async segmentName(tx: Tx, id: string | null) {
    if (!id) return '';
    const s = await tx.one('SELECT name FROM segments WHERE id = $1 FOR SHARE', [id]);
    if (!s) throw new Problem(422, 'VALIDATION', 'Nhóm khách đã chọn không còn', [{ field: 'segment_id', message: 'Hãy chọn nhóm khác' }]);
    return s.name;
  }

  @Need('care:write') @Get()
  list(@Me() me: Actor, @Query(valid(messageQuery)) q: z.infer<typeof messageQuery>) {
    return inTenant(me, async (tx) => page(await tx.rows(
      `SELECT m.*, ${COUNTS} FROM care_messages m WHERE m.name ILIKE $1 AND ($2::uuid IS NULL OR m.id < $2) AND (CASE WHEN $4::uuid IS NULL THEN m.rule_id IS NULL ELSE m.rule_id = $4 END) ORDER BY m.id DESC LIMIT $3`, [like(q.q), q.cursor ?? null, q.limit + 1, q.rule_id ?? null]), q.limit));
  }

  @Need('care:write') @Post('audience') @HttpCode(200)
  audience(@Me() me: Actor, @Body(valid(audienceBody)) b: z.infer<typeof audienceBody>) {
    return inTenant(me, async (tx, tenantId) => {
      const params: unknown[] = [];
      const where = await audienceSql(tx, b.segment_id, params);
      const s = settingsOf((await tx.one('SELECT settings FROM tenants WHERE id = $1', [tenantId]))!.settings);
      return { ...await tx.one(`SELECT count(*) AS guests FROM guests g WHERE ${where}`, params), channels: { sms: s.otp_sms, zalo: s.otp_zalo }, example: render('', '', newCode()) };
    });
  }

  @Need('care:write') @Post()
  create(@Me() me: Actor, @Body(valid(body)) b: CareBody) {
    return inTenant(me, async (tx, tenantId) => {
      const m = await tx.one(
        'INSERT INTO care_messages (id, tenant_id, name, channel, segment_id, segment_name, body, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING *',
        [uuid7(), tenantId, b.name, b.channel, b.segment_id, await this.segmentName(tx, b.segment_id), b.body, me.userId]);
      await audit(tx, me, 'create', 'care_message', m!.id, null, m);
      return m;
    });
  }

  @Need('care:write') @Patch(':id')
  update(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(body)) b: CareBody) {
    return inTenant(me, async (tx) => {
      const before = await this.load(tx, id);
      if (before.status !== 'draft') throw new Problem(409, 'BAD_STATE', 'Chỉ sửa được tin nháp');
      const m = await tx.one('UPDATE care_messages SET name=$2, channel=$3, segment_id=$4, segment_name=$5, body=$6, updated_at=now(), updated_by=$7 WHERE id=$1 RETURNING *',
        [id, b.name, b.channel, b.segment_id, await this.segmentName(tx, b.segment_id), b.body, me.userId]);
      await audit(tx, me, 'update', 'care_message', id, before, m);
      return m;
    });
  }

  @Need('care:write') @Delete(':id') @HttpCode(204)
  async remove(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    await inTenant(me, async (tx) => {
      const m = await this.load(tx, id);
      // Tin đã gửi phải giữ lại để đối chiếu khi có khiếu nại.
      if (m.status !== 'draft') throw new Problem(409, 'BAD_STATE', 'Chỉ xóa được tin nháp');
      await tx.count('DELETE FROM care_messages WHERE id = $1', [id]);
      await audit(tx, me, 'delete', 'care_message', id, m);
    });
  }

  /** Gửi ngay hoặc hẹn giờ. Danh sách người nhận được chốt lúc bắt đầu gửi. */
  @Need('care:write') @Post(':id/send') @HttpCode(200)
  send(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(sendBody)) b: z.infer<typeof sendBody>) {
    return inTenant(me, async (tx, tenantId) => {
      const before = await this.load(tx, id);
      if (before.status !== 'draft') throw new Problem(409, 'BAD_STATE', 'Tin này đã gửi hoặc đã hẹn giờ');
      const s = settingsOf((await tx.one('SELECT settings FROM tenants WHERE id = $1', [tenantId]))!.settings);
      if (!channelOf(s[`otp_${before.channel as Kind}`])) throw new Problem(409, 'CHANNEL_OFF', `Kênh ${KINDS[before.channel as Kind]} chưa bật ở mục Cấu hình`);
      if (b.send_at && Date.parse(b.send_at) > Date.now() + 90 * 86_400_000) throw new Problem(422, 'VALIDATION', 'Chỉ hẹn được trong 90 ngày tới', [{ field: 'send_at', message: 'Chỉ hẹn được trong 90 ngày tới' }]);
      await this.segmentName(tx, before.segment_id);
      const m = await tx.one(`UPDATE care_messages SET status = 'scheduled', send_at = greatest(now(), $2::timestamptz), updated_at = now(), updated_by = $3 WHERE id = $1 RETURNING *`, [id, b.send_at, me.userId]);
      await audit(tx, me, 'send', 'care_message', id, before, m);
      return m;
    });
  }

  @Need('care:write') @Post(':id/cancel') @HttpCode(200)
  cancel(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    return inTenant(me, async (tx) => {
      const before = await this.load(tx, id);
      if (!['scheduled', 'sending'].includes(before.status)) throw new Problem(409, 'BAD_STATE', 'Tin này không còn đang chờ gửi');
      const m = await tx.one(`UPDATE care_messages SET status = 'cancelled', finished_at = now(), updated_at = now(), updated_by = $2 WHERE id = $1 RETURNING *`, [id, me.userId]);
      await tx.count(`UPDATE care_recipients SET status = 'skipped', result = 'Đã hủy trước khi gửi' WHERE message_id = $1 AND status = 'waiting'`, [id]);
      await audit(tx, me, 'cancel', 'care_message', id, before, m);
      return m;
    });
  }

  @Need('care:write') @Get(':id/recipients')
  recipients(@Me() me: Actor, @Param('id', uuidParam) id: string, @Query(valid(recipientQuery)) q: z.infer<typeof recipientQuery>) {
    return inTenant(me, async (tx) => ({
      data: await tx.rows(
        `SELECT g.id, g.display_name, g.phone_mask, r.status, r.result, r.simulated, r.sent_at, g.marketing_off_at IS NOT NULL AND g.marketing_off_at >= r.sent_at AS stopped
           FROM care_recipients r JOIN guests g ON g.id = r.guest_id WHERE r.message_id = $1 AND ($2::text IS NULL OR r.status = $2) ORDER BY g.id DESC LIMIT 200`, [id, q.status ?? null]), next_cursor: null,
    }));
  }
}

// ---- Gửi
/** Chốt người nhận. Người đã nhận đủ số tin trong 24 giờ vẫn được ghi lại, kèm lý do không gửi. */
async function begin(m: Row) {
  await asSystem(async (tx) => {
    if (!await tx.count(`UPDATE care_messages SET status = 'sending' WHERE id = $1 AND status = 'scheduled'`, [m.id])) return;
    const params: unknown[] = [];
    const where = await audienceSql(tx, m.segment_id, params);
    const ids = (await tx.rows(`SELECT g.id FROM guests g WHERE g.tenant_id = $${params.push(m.tenant_id)} AND ${where}`, params)).map((g) => g.id);
    for (let i = 0; i < ids.length; i += 5000) {
      const part = ids.slice(i, i + 5000);
      await tx.count(`INSERT INTO care_recipients (tenant_id, message_id, guest_id, stop_code) SELECT $1, $2, * FROM unnest($3::uuid[], $4::text[])`, [m.tenant_id, m.id, part, part.map(newCode)]);
    }
  });
}
async function sendOne(m: Row, guestId: string) {
  const kind = m.channel as Kind;
  const claimed = await asSystem(async (tx) => {
    const r = await tx.one(
      `SELECT r.stop_code, g.display_name, g.phone_enc, ${MARKETING_OK} AS agreed,
              (SELECT count(*) FROM care_recipients x WHERE x.guest_id = g.id AND x.sent_at > now() - interval '24 hours') AS today
         FROM care_recipients r JOIN guests g ON g.id = r.guest_id JOIN care_messages m ON m.id = r.message_id
        WHERE r.message_id = $1 AND r.guest_id = $2 AND r.status = 'waiting' AND m.status = 'sending' FOR UPDATE OF r`, [m.id, guestId]);
    if (!r) return null;
    // Kiểm tra lại ngay trước khi gửi: khách có thể vừa từ chối.
    const skip = !r.agreed || !r.phone_enc ? 'Khách không còn đồng ý nhận tin' : r.today >= PER_DAY ? `Đã nhận ${PER_DAY} tin trong 24 giờ` : '';
    await tx.count('UPDATE care_recipients SET status = $3, result = $4 WHERE message_id = $1 AND guest_id = $2', [m.id, guestId, skip ? 'skipped' : 'sending', skip]);
    return skip ? null : r;
  });
  if (!claimed) return;
  let status = 'sent', result = '', simulated = false;
  try {
    const channel = channelOf(settingsOf(m.settings)[`otp_${kind}`]);
    if (!channel) throw new Error('Kênh gửi đang tắt');
    simulated = !!(await channel.sendText(kind, open('pii', claimed.phone_enc, guestId), render(m.body, claimed.display_name, claimed.stop_code))).simulated;
  } catch (e) {
    status = 'failed';
    result = (e as Error).message.slice(0, 200);
  }
  await asSystem((tx) => tx.count(`UPDATE care_recipients SET status = $3, result = $4, simulated = $5, sent_at = CASE WHEN $3 = 'sent' THEN now() END WHERE message_id = $1 AND guest_id = $2`, [m.id, guestId, status, result, simulated]));
}

let sending = false;
export async function sendCareMessages() {
  if (sending) return;
  sending = true;
  try {
    // Máy chủ dừng đúng lúc đang gửi: không biết tin đã đi chưa, nên không gửi lại để khách không nhận trùng.
    await asSystem((tx) => tx.count(`UPDATE care_recipients SET status = 'failed', result = 'Máy chủ dừng khi đang gửi, không rõ đã tới chưa' WHERE status = 'sending'`));
    const due = await asSystem((tx) => tx.rows(
      `SELECT m.*, t.timezone, t.settings FROM care_messages m JOIN tenants t ON t.id = m.tenant_id
        WHERE m.status IN ('scheduled', 'sending') AND m.send_at <= now() AND t.status = 'active' AND t.deleted_at IS NULL ORDER BY m.send_at`));
    // Lỗi ở tin này không được chặn tin của đơn vị khác.
    for (const m of due) await dispatch(m).catch((e) => console.error(`Chưa gửi được tin ${m.id}:`, e.message));
  } finally {
    sending = false;
  }
}
async function dispatch(m: Row) {
  const { minute } = clockAt(m.timezone);
  if (minute < FROM_MIN || minute >= TO_MIN) return; // chờ tới 7 giờ sáng
  if (m.status === 'scheduled') await begin(m);
  const next = () => asSystem((tx) => tx.rows(`SELECT guest_id FROM care_recipients WHERE message_id = $1 AND status = 'waiting' LIMIT 5`, [m.id]));
  // Mỗi lượt tối đa 50 giây, để tin của đơn vị khác không phải chờ quá lâu; phần còn lại gửi ở lượt sau.
  const until = Date.now() + 50_000;
  let part = await next();
  for (; part.length && Date.now() < until; part = await next()) await Promise.all(part.map((r) => sendOne(m, r.guest_id)));
  if (!part.length) await asSystem((tx) => tx.count(`UPDATE care_messages SET status = 'done', finished_at = now() WHERE id = $1 AND status = 'sending'`, [m.id]));
}

// ---- Khách từ chối nhận tin
@Public()
@Controller('tc/:code')
export class StopController {
  private readonly perIp = new RateLimit(60, 60_000);
  private readonly find = (code: string) => asSystem((tx) => tx.one(
    `SELECT r.guest_id, r.tenant_id, t.name AS tenant_name, t.timezone, g.marketing_off_at FROM care_recipients r JOIN guests g ON g.id = r.guest_id JOIN tenants t ON t.id = r.tenant_id WHERE r.stop_code = $1`, [code]));

  /** Mở liên kết chưa phải là từ chối: ứng dụng tin nhắn hay mở trước liên kết để dựng bản xem nhanh. */
  @Get()
  async ask(@Param('code') code: string, @Req() req: Request, @Res() res: Response) {
    this.perIp.take(req.ip ?? '', res);
    const r = await this.find(code);
    if (!r) return void res.status(404).type('html').send(stopPage('Liên kết không còn dùng được', '<p>Dữ liệu của bạn có thể đã được xóa.</p>'));
    if (r.marketing_off_at) return void res.type('html').send(done(r, r.marketing_off_at));
    res.type('html').send(stopPage('Từ chối nhận tin', `<p>Bạn sẽ không nhận tin quảng cáo từ ${escapeHtml(r.tenant_name)} nữa, qua cả SMS và Zalo.</p><form method="post"><button>Từ chối nhận tin</button></form>`));
  }
  @Post() @HttpCode(200)
  async stop(@Param('code') code: string, @Req() req: Request, @Res() res: Response) {
    this.perIp.take(req.ip ?? '', res);
    const r = await this.find(code);
    if (!r) return void res.status(404).type('html').send(stopPage('Liên kết không còn dùng được', ''));
    const at = await asTenant(r.tenant_id, async (tx) => {
      const g = await tx.one('UPDATE guests SET marketing_off_at = now() WHERE id = $1 AND marketing_off_at IS NULL RETURNING marketing_off_at', [r.guest_id]);
      if (g) await audit(tx, { tenantId: r.tenant_id, name: 'Khách', ...clientOf(req) }, 'stop_messages', 'guest', r.guest_id);
      return g?.marketing_off_at ?? r.marketing_off_at ?? new Date();
    });
    res.type('html').send(done(r, at));
  }
}
const done = (r: Row, at: Date) => stopPage('Đã từ chối nhận tin',
  `<p>Đã nhận yêu cầu lúc ${new Intl.DateTimeFormat('vi-VN', { timeZone: r.timezone, dateStyle: 'short', timeStyle: 'short' }).format(at)} và ngừng gửi từ lúc đó. ${escapeHtml(r.tenant_name)} sẽ không gửi tin quảng cáo cho bạn nữa.</p>`);
const stopPage = (title: string, body: string) => `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title}</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="/static/portal.css">
<script src="/static/noel.js?v=2"></script>
</head>
<body class="page">
<main class="document"><h1>${title}</h1><section>${body}</section></main>
</body>
</html>`;
