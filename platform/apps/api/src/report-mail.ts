// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Get, HttpCode, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { clockAt } from './ads.js';
import { config } from './config.js';
import { accessOf } from './access.js';
import { asSystem, asTenant, Row, Tx } from './db.js';
import { Actor, audit, Me, Need, Problem, RateLimit, valid } from './http.js';
import { mailReady, sendMail } from './mail.js';
import { addDays, overview, reportSheet } from './reports.js';
import { escapeHtml } from './util.js';

export const reportEvery = z.enum(['', 'week', 'month', 'both']);
type Period = 'week' | 'month';
const PERIODS: Period[] = ['week', 'month'];
/** Giờ địa phương bắt đầu gửi, để thư tới đầu buổi làm việc. */
const SEND_AT = 7 * 60;

/** Kỳ đã trọn gần nhất: tuần từ thứ Hai đến Chủ nhật, hoặc tháng trước. */
export function lastPeriod(period: Period, timezone: string, at = new Date()) {
  const now = clockAt(timezone, at);
  const start = period === 'week' ? addDays(now.day, 1 - now.weekday) : `${now.day.slice(0, 8)}01`;
  const to = addDays(start, -1);
  return { from: period === 'week' ? addDays(start, -7) : `${to.slice(0, 8)}01`, to, ready: now.day > start || now.minute >= SEND_AT };
}

/** Bật, đổi hoặc tắt báo cáo của một tài khoản. Kỳ kết thúc trước hôm nay không được gửi bù. */
export async function setReportEvery(tx: Tx, userId: string, every: z.infer<typeof reportEvery>): Promise<string> {
  await tx.count(
    `UPDATE users u SET report_every = $2, report_since = (now() AT TIME ZONE t.timezone)::date
       FROM tenants t WHERE t.id = u.tenant_id AND u.id = $1 AND u.report_every <> $2`, [userId, every]);
  return every;
}

const day = (d: string) => d.split('-').reverse().join('/');
const num = (n: number) => n.toLocaleString('vi-VN');
const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%` : '');
/** So với kỳ trước; kỳ trước bằng 0 thì không có phần trăm có nghĩa. */
const change = (a: number, b: number) => (!b ? '' : a === b ? 'không đổi' : `${a > b ? 'tăng' : 'giảm'} ${pct(Math.abs(a - b), b)}`);

interface Reader { id: string; role: Actor['role']; tenant_id: string; tenant_name: string }
/** Mỗi người chỉ nhận phần số liệu mà họ xem được khi đăng nhập. */
async function compose(u: Reader, period: Period, from: string, to: string) {
  const r = await asTenant(u.tenant_id, (tx) => overview(tx, { userId: u.id, role: u.role }, u.tenant_id, { from, to }));
  const { current: a, previous: b } = r;
  const brand = u.role === 'brand';
  const facts: [string, string, string][] = [
    ...(brand ? [] : [['Lượt kết nối WiFi', num(a.connections), change(a.connections, b.connections)], ['Thiết bị', num(a.devices), change(a.devices, b.devices)],
      ['Thiết bị mới', num(a.new_devices), change(a.new_devices, b.new_devices)], ['Kết nối thành công', pct(a.connections, a.connections + a.errors), '']] as [string, string, string][]),
    ['Lượt xem quảng cáo', num(a.ad_views), change(a.ad_views, b.ad_views)], ['Lượt bấm quảng cáo', num(a.clicks), change(a.clicks, b.clicks)], ['Tỉ lệ bấm', pct(a.clicks, a.ad_views), ''],
  ];
  const campaigns = r.campaigns.slice(0, 10).map((c) => [c.name, num(c.views), num(c.clicks), pct(c.clicks, c.views)]);
  const places = brand ? [] : r.locations.map((l) => [l.name, num(l.connections)]);
  const title = `Báo cáo ${period === 'week' ? 'tuần' : 'tháng'} ${day(from)} đến ${day(to)}`;
  const link = `${config.PUBLIC_URL}/admin/`;

  const cell = 'padding:8px 12px 8px 0;border-bottom:1px solid #dde3ea;text-align:left;vertical-align:top';
  const table = (head: string[], rows: string[][]) => `<table style="border-collapse:collapse;width:100%;margin:0 0 24px"><tr>${head.map((h) => `<th style="${cell};color:#51606f;font-weight:500">${escapeHtml(h)}</th>`).join('')}</tr>${
    rows.map((x) => `<tr>${x.map((v) => `<td style="${cell}">${escapeHtml(v)}</td>`).join('')}</tr>`).join('')}</table>`;
  const html = `<!doctype html><html lang="vi"><body style="margin:0;padding:24px;background:#fff;color:#17212b;font:15px/1.5 Arial,sans-serif"><div style="max-width:600px;margin:0 auto">
<h1 style="font-size:20px;margin:0 0 4px">${escapeHtml(title)}</h1><p style="margin:0 0 20px;color:#51606f">${escapeHtml(u.tenant_name)}</p>
${table(['Chỉ số', 'Kỳ này', 'So với kỳ trước'], facts)}
${campaigns.length ? table(['Chiến dịch', 'Xem', 'Bấm', 'Tỉ lệ'], campaigns) : ''}${places.length ? table(['Địa điểm', 'Lượt kết nối'], places) : ''}
<p><a href="${escapeHtml(link)}" style="color:#1757ac">Xem chi tiết</a></p><p style="color:#51606f;font-size:13px">Muốn đổi hoặc ngừng nhận thư này, mở trang Tổng quan và chọn Nhận qua email.</p></div></body></html>`;
  const lines = (rows: string[][]) => rows.map((x) => x.filter(Boolean).join(' | ')).join('\n');
  const text = [title, u.tenant_name, lines(facts), campaigns.length && `Chiến dịch (xem, bấm, tỉ lệ)\n${lines(campaigns)}`, places.length && `Địa điểm (lượt kết nối)\n${lines(places)}`, `Xem chi tiết: ${link}`].filter(Boolean).join('\n\n');
  return { subject: `${title}: ${u.tenant_name}`, html, text, attachments: [{ filename: `bao-cao-${from}-${to}.xlsx`, content: reportSheet(r) }] };
}

/** Gửi báo cáo tới hạn. Máy chủ tắt đúng giờ gửi thì lần chạy sau gửi bù kỳ gần nhất. */
export async function sendReports() {
  if (!mailReady) return;
  const users = await asSystem((tx) => tx.rows(
    `SELECT u.id, u.email, u.role, u.tenant_id, u.report_every, u.report_since, u.groups, t.name AS tenant_name, t.timezone FROM users u JOIN tenants t ON t.id = u.tenant_id
      WHERE u.report_every <> '' AND u.status = 'active' AND t.status = 'active' AND t.deleted_at IS NULL ORDER BY u.id`));
  for (const u of users) for (const period of PERIODS) {
    if (u.report_every !== 'both' && u.report_every !== period) continue;
    const { from, to, ready } = lastPeriod(period, u.timezone);
    if (!ready || to < u.report_since) continue;
    // Nhân viên bị rút quyền xem báo cáo thì không nhận thư nữa.
    if (u.role === 'staff' && !(await asSystem((tx) => accessOf(tx, u.groups))).unit.includes('report:read')) continue;
    const key = [u.id, period, from];
    // Ghi trước khi gửi nên không ai nhận hai lần; gửi lỗi thì xóa dòng này để giờ sau thử lại.
    if (!await asSystem((tx) => tx.count('INSERT INTO report_sends (user_id, period, starts_on, tenant_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [...key, u.tenant_id]))) continue;
    try {
      const m = await compose(u as unknown as Reader, period, from, to);
      await sendMail(u.email, m.subject, m.text, m);
    } catch (e) {
      console.error(`Không gửi được báo cáo cho tài khoản ${u.id}:`, (e as Error).message);
      await asSystem((tx) => tx.count('DELETE FROM report_sends WHERE user_id = $1 AND period = $2 AND starts_on = $3', key));
    }
  }
}

const body = z.object({ report_every: reportEvery });
const previewQuery = z.object({ period: z.enum(['week', 'month']).default('week') });
const testBody = previewQuery;

/** Mỗi người tự chọn nhận báo cáo; quản trị đơn vị đặt cho người khác ở mục Người dùng. */
@Controller('api/v1/me/report-email')
export class ReportMailController {
  private readonly tests = new RateLimit(5, 3600_000);
  private async reader(me: Actor): Promise<Reader & { email: string; timezone: string; report_every: string }> {
    const u = await asSystem((tx) => tx.one(
      `SELECT u.id, CASE WHEN u.tenant_id IS NULL THEN 'tenant_admin' ELSE u.role END AS role, u.email, u.report_every, t.id AS tenant_id, t.name AS tenant_name, t.timezone
         FROM users u JOIN tenants t ON t.id = coalesce(u.tenant_id, $2::uuid) WHERE u.id = $1`, [me.userId, me.tenantId]));
    if (!u) throw new Problem(400, 'TENANT_REQUIRED', 'Hãy chọn tenant trước');
    return u as any;
  }

  @Need('report:read') @Get()
  async get(@Me() me: Actor, @Query(valid(previewQuery)) q: z.infer<typeof previewQuery>) {
    const u = await this.reader(me);
    const { from, to } = lastPeriod(q.period, u.timezone);
    const m = await compose(u, q.period, from, to);
    return { report_every: u.report_every, email: u.email, mail_ready: mailReady, can_subscribe: !me.platform, subject: m.subject, html: m.html };
  }

  @Need('report:read') @Put()
  set(@Me() me: Actor, @Body(valid(body)) b: z.infer<typeof body>) {
    // Super Admin không thuộc đơn vị nào nên không có số liệu của riêng mình để gửi.
    if (me.platform) throw new Problem(403, 'FORBIDDEN', 'Báo cáo định kỳ chỉ gửi cho tài khoản của đơn vị');
    return asSystem(async (tx) => {
      const before = (await tx.one('SELECT report_every FROM users WHERE id = $1 FOR UPDATE', [me.userId])) as Row;
      await setReportEvery(tx, me.userId, b.report_every);
      if (before.report_every !== b.report_every) await audit(tx, me, 'update', 'user', me.userId, before, b);
      return b;
    });
  }

  @Need('report:read') @Post('test') @HttpCode(204)
  async test(@Me() me: Actor, @Body(valid(testBody)) b: z.infer<typeof testBody>) {
    if (!mailReady) throw new Problem(409, 'MAIL_OFF', 'Máy chủ chưa cấu hình gửi email');
    const u = await this.reader(me);
    this.tests.take(u.id);
    const { from, to } = lastPeriod(b.period, u.timezone);
    const m = await compose(u, b.period, from, to);
    await sendMail(u.email, m.subject, m.text, m).catch((e) => {
      console.error('Không gửi được thư thử:', e.message);
      throw new Problem(502, 'MAIL_FAILED', 'Máy chủ thư không nhận thư. Hãy kiểm tra cấu hình SMTP_URL.');
    });
  }
}
