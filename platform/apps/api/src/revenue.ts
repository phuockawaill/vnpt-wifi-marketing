// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { clockAt } from './ads.js';
import { Row, Tx } from './db.js';
import { Actor, audit, inTenant, Me, Need, valid } from './http.js';
import { Item, moneyOf, progress, split } from './money.js';
import { xlsx, XLSX_TYPE } from './xlsx.js';

/** Đối soát các đơn đã chốt trong một khoảng ngày. Doanh thu tính trên số đã chạy, chưa gồm thuế. */
export async function reconcile(tx: Tx, tenantId: string, from: string, to: string) {
  const { timezone } = (await tx.one('SELECT timezone FROM tenants WHERE id = $1', [tenantId]))!;
  const today = clockAt(timezone).day;
  const last = to < today ? to : today;
  const before = new Date(Date.parse(from) - 86_400_000).toISOString().slice(0, 10);
  const orders = await tx.rows(
    `SELECT o.*, (SELECT coalesce(sum(amount), 0)::bigint FROM ad_payments p WHERE p.order_id = o.id) AS paid,
            (SELECT coalesce(sum(amount), 0)::bigint FROM ad_payments p WHERE p.order_id = o.id AND p.paid_on BETWEEN $1 AND $2) AS paid_in_period,
            (SELECT json_agg(i ORDER BY i.position) FROM ad_order_items i WHERE i.order_id = o.id) AS items
       FROM ad_orders o WHERE o.status = 'accepted' ORDER BY o.code DESC`, [from, to]);
  const ids = orders.flatMap((o) => o.items.map((i: Row) => i.campaign_id)).filter(Boolean);
  const campaigns = new Map((await tx.rows('SELECT id, name, status, starts_on, ends_on FROM campaigns WHERE id = ANY($1)', [ids])).map((c) => [c.id, c]));
  const counts = await tx.rows(
    `SELECT campaign_id, location_id, count(*) FILTER (WHERE type = 'impression') AS views, count(*) FILTER (WHERE type = 'click') AS clicks,
            count(*) FILTER (WHERE type = 'impression' AND ts >= $2::date::timestamp AT TIME ZONE $1) AS views_in,
            count(*) FILTER (WHERE type = 'click' AND ts >= $2::date::timestamp AT TIME ZONE $1) AS clicks_in
       FROM events WHERE campaign_id = ANY($4) AND type IN ('impression', 'click') AND ts < ($3::date + 1)::timestamp AT TIME ZONE $1
      GROUP BY 1, 2`, [timezone, from, to, ids]);
  const places = new Map<string | null, { views: number; clicks: number; value: number }>();
  const place = (id: string | null) => places.get(id) ?? places.set(id, { views: 0, clicks: 0, value: 0 }).get(id)!;
  const list = orders.map((o) => {
    const money = moneyOf(o, o.items);
    let done = 0;
    let value = 0;
    o.items.forEach((i: Row & Item, n: number) => {
      const c = campaigns.get(i.campaign_id);
      const rows = counts.filter((x) => x.campaign_id === i.campaign_id);
      const sum = (key: string) => rows.reduce((a, r) => a + r[key], 0);
      const upTo = Math.round(money.nets[n]! * progress(i, c, sum('views'), sum('clicks'), last));
      const earlier = Math.round(money.nets[n]! * progress(i, c, sum('views') - sum('views_in'), sum('clicks') - sum('clicks_in'), before));
      const inPeriod = Math.max(0, upTo - earlier);
      done += upTo;
      value += inPeriod;
      // Chia về nơi khách đã xem hoặc bấm trong kỳ. Trọn gói mà không ai xem thì chưa thuộc nơi nào.
      const key = i.pricing === 'cpc' ? 'clicks_in' : 'views_in';
      const parts = split(inPeriod, rows.map((r) => r[key]));
      rows.forEach((r, k) => { const p = place(r.location_id); p.views += r.views_in; p.clicks += r.clicks_in; p.value += parts[k]!; });
      if (inPeriod && !sum(key)) place(null).value += inPeriod;
    });
    return { id: o.id, code: o.code, customer_name: o.customer_name, net: money.net, total: money.total, done, value, paid: o.paid, paid_in_period: o.paid_in_period, due: money.total - o.paid,
      unlinked: o.items.some((i: Row) => !i.campaign_id) };
  });
  const info = new Map((await tx.rows(
    `SELECT l.id, l.name, l.share_pct::float8 AS share_pct, l.owner_user_id, u.full_name AS owner_name FROM locations l LEFT JOIN users u ON u.id = l.owner_user_id
      WHERE l.id = ANY($1)`, [[...places.keys()].filter(Boolean)])).map((l) => [l.id, l]));
  const locations = [...places].filter(([, p]) => p.views || p.clicks || p.value).map(([id, p]) => {
    const l = id ? info.get(id) : undefined;
    return { id, name: l?.name ?? 'Chưa rõ địa điểm', owner_user_id: l?.owner_user_id ?? null, owner_name: l?.owner_name ?? null, ...p, share_pct: l?.share_pct ?? 0, payout: Math.round((p.value * (l?.share_pct ?? 0)) / 100) };
  }).sort((a, b) => b.value - a.value || b.views - a.views);
  const total = (rows: Row[], key: string) => rows.reduce((a, r) => a + r[key], 0);
  return { orders: list, locations, totals: { value: total(list, 'value'), payout: total(locations, 'payout'), paid: total(list, 'paid_in_period'), due: total(list, 'due') } };
}

const date = z.iso.date('Ngày không hợp lệ');
const query = z.object({ from: date, to: date }).refine((q) => q.to >= q.from, { path: ['to'], message: 'Ngày kết thúc phải sau ngày bắt đầu' });
type Q = z.infer<typeof query>;

@Controller('api/v1/revenue')
export class RevenueController {
  /** Chủ địa điểm chỉ thấy phần của địa điểm mình, không thấy khách hàng hay đơn nào. */
  private read(tx: Tx, me: Actor, tenantId: string, q: Q) {
    return reconcile(tx, tenantId, q.from, q.to).then((r) => {
      if (me.role !== 'location_owner') return r;
      const locations = r.locations.filter((l) => l.owner_user_id === me.userId);
      return { orders: [], locations, totals: { value: locations.reduce((a, l) => a + l.value, 0), payout: locations.reduce((a, l) => a + l.payout, 0) } };
    });
  }
  @Need('revenue:read') @Get()
  get(@Me() me: Actor, @Query(valid(query)) q: Q) {
    return inTenant(me, (tx, id) => this.read(tx, me, id, q));
  }

  @Need('revenue:read') @Get('export')
  async export(@Me() me: Actor, @Query(valid(query)) q: Q, @Res() res: Response) {
    const r = await inTenant(me, async (tx, id) => {
      await audit(tx, me, 'export', 'revenue', null, null, q);
      return this.read(tx, me, id, q);
    });
    const s = String;
    res.type(XLSX_TYPE).setHeader('Content-Disposition', 'attachment; filename="doi-soat.xlsx"');
    res.send(xlsx('Đối soát', [34, 26, 16, 16, 20, 16, 20], [
      [`Đối soát từ ${q.from} đến ${q.to}`], ['Doanh thu tính trên số đã chạy trong kỳ, chưa gồm thuế. Đơn vị: đồng.'], [],
      ['Địa điểm', 'Chủ địa điểm', 'Lượt xem', 'Lượt bấm', 'Doanh thu', 'Tỉ lệ chia (%)', 'Phần chủ địa điểm'],
      ...r.locations.map((l) => [l.name, l.owner_name ?? '', s(l.views), s(l.clicks), s(l.value), s(l.share_pct), s(l.payout)]),
      ['Tổng', '', '', '', s(r.totals.value), '', s(r.totals.payout)],
      ...(r.orders.length ? [[], ['Khách hàng', 'Số đơn', 'Giá trị gồm thuế', 'Doanh thu kỳ này', 'Đã thực hiện tới nay', 'Đã thu', 'Còn phải thu'],
        ...r.orders.map((o) => [o.customer_name, o.code, s(o.total), s(o.value), s(o.done), s(o.paid), s(o.due)])] : []),
    ]));
  }
}
