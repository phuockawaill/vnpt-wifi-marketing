// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { clockAt } from './ads.js';
import { uuid7 } from './crypto.js';
import { claimCampaigns, customerFor } from './customer-links.js';
import { Row, Tx } from './db.js';
import { Actor, audit, inTenant, like, listQuery, Me, Need, notFound, page, Problem, uuidParam, valid } from './http.js';
import { Item, moneyOf, PRICING, Pricing, progress } from './money.js';

const pricing = z.enum(Object.keys(PRICING) as [Pricing, ...Pricing[]], 'Hãy chọn cách tính tiền');
const price = z.number('Hãy nhập đơn giá').int('Đơn giá là số nguyên').min(0).max(10_000_000_000);
const quantity = z.number('Hãy nhập số lượng').int('Số lượng là số nguyên').min(1, 'Số lượng ít nhất là 1').max(1_000_000_000);
const name = z.string().trim().min(1, 'Hãy nhập tên').max(200);
const pct = z.number().min(0).max(100).default(0);

const packageBody = z.object({ name, pricing, unit_price: price, quantity, note: z.string().trim().max(1000).default(''), active: z.boolean().default(true) });
type PackageBody = z.infer<typeof packageBody>;
const orderBody = z.object({
  /** Chọn khách hàng theo mã. Chỉ gửi tên thì dùng khách hàng trùng tên, chưa có thì thêm mới. */
  customer_id: z.uuid().nullable().default(null),
  customer_name: z.string().trim().max(200).default(''),
  customer_info: z.string().trim().max(500).default(''),
  brand_user_id: z.uuid().nullable().default(null),
  items: z.array(z.object({ name, pricing, unit_price: price, quantity, campaign_id: z.uuid().nullable().default(null) })).min(1, 'Hãy thêm ít nhất một dòng').max(30),
  discount_pct: pct, vat_pct: pct,
  valid_until: z.iso.date('Hãy chọn ngày'),
  note: z.string().trim().max(2000).default(''),
}).refine((o) => moneyOf(o, o.items).total <= 1e13, { path: ['items'], message: 'Tổng tiền quá lớn' });
type OrderBody = z.infer<typeof orderBody>;
const linkBody = z.object({ links: z.array(z.object({ item_id: z.uuid(), campaign_id: z.uuid().nullable() })).max(30) });
const statusBody = z.object({ status: z.enum(['draft', 'sent', 'accepted', 'cancelled']) });
const paymentBody = z.object({ amount: z.number('Hãy nhập số tiền').int('Số tiền là số nguyên').min(1).max(1e13), paid_on: z.iso.date('Hãy chọn ngày'), note: z.string().trim().max(300).default('') });
const orderQuery = listQuery.extend({ status: z.enum(['draft', 'sent', 'accepted', 'cancelled']).optional() });

const NEXT: Record<string, string[]> = { draft: ['sent', 'accepted', 'cancelled'], sent: ['draft', 'accepted', 'cancelled'], accepted: ['cancelled'], cancelled: ['draft'] };
const invalid = (field: string, message: string) => new Problem(422, 'VALIDATION', 'Dữ liệu chưa hợp lệ', [{ field, message }]);
/** Nhà quảng cáo chỉ thấy đơn của mình, và chỉ từ lúc báo giá đã gửi. */
const brandOf = (me: Actor) => (me.role === 'brand' ? me.userId : null);
export const ORDERS = `SELECT o.*, o.discount_pct::float8 AS discount_pct, o.vat_pct::float8 AS vat_pct, u.full_name AS brand_name,
    (SELECT coalesce(sum(amount), 0)::bigint FROM ad_payments p WHERE p.order_id = o.id) AS paid,
    (SELECT json_agg(json_build_object('id', i.id, 'name', i.name, 'pricing', i.pricing, 'unit_price', i.unit_price, 'quantity', i.quantity, 'campaign_id', i.campaign_id, 'campaign_name', c.name) ORDER BY i.position)
       FROM ad_order_items i LEFT JOIN campaigns c ON c.id = i.campaign_id WHERE i.order_id = o.id) AS items
  FROM ad_orders o LEFT JOIN users u ON u.id = o.brand_user_id
 WHERE ($1::uuid IS NULL OR (o.brand_user_id = $1 AND o.status <> 'draft'))`;
export const viewOrder = (o: Row) => {
  const { nets, ...money } = moneyOf(o, o.items);
  return { ...o, ...money, due: o.status === 'accepted' ? money.total - o.paid : 0, items: o.items.map((i: Item, n: number) => ({ ...i, net: nets[n] })) };
};

@Controller('api/v1')
export class OrderController {
  @Need('order:write') @Get('ad-packages')
  packages(@Me() me: Actor) {
    return inTenant(me, async (tx) => ({ data: await tx.rows('SELECT * FROM ad_packages ORDER BY active DESC, id DESC') }));
  }
  @Need('order:write') @Post('ad-packages')
  addPackage(@Me() me: Actor, @Body(valid(packageBody)) b: PackageBody) {
    return inTenant(me, async (tx, tenantId) => {
      const p = await tx.one(`INSERT INTO ad_packages (name, pricing, unit_price, quantity, note, active, id, tenant_id, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING *`,
        [b.name, b.pricing, b.unit_price, b.quantity, b.note, b.active, uuid7(), tenantId, me.userId]);
      await audit(tx, me, 'create', 'ad_package', p!.id, null, p);
      return p;
    });
  }
  @Need('order:write') @Put('ad-packages/:id')
  savePackage(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(packageBody)) b: PackageBody) {
    return inTenant(me, async (tx) => {
      const before = await tx.one('SELECT * FROM ad_packages WHERE id = $1 FOR UPDATE', [id]);
      if (!before) throw notFound('gói quảng cáo');
      const p = await tx.one('UPDATE ad_packages SET name=$1, pricing=$2, unit_price=$3, quantity=$4, note=$5, active=$6, updated_at=now(), updated_by=$7 WHERE id=$8 RETURNING *',
        [b.name, b.pricing, b.unit_price, b.quantity, b.note, b.active, me.userId, id]);
      await audit(tx, me, 'update', 'ad_package', id, before, p);
      return p;
    });
  }
  /** Đơn đã lập giữ bản sao của gói, nên xóa gói không ảnh hưởng tới đơn cũ. */
  @Need('order:write') @Delete('ad-packages/:id') @HttpCode(204)
  async removePackage(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    await inTenant(me, async (tx) => {
      const p = await tx.one('DELETE FROM ad_packages WHERE id = $1 RETURNING *', [id]);
      if (!p) throw notFound('gói quảng cáo');
      await audit(tx, me, 'delete', 'ad_package', id, p);
    });
  }

  // ---- Báo giá và đơn hàng
  private async load(tx: Tx, id: string) {
    const o = await tx.one('SELECT * FROM ad_orders WHERE id = $1 FOR UPDATE', [id]);
    if (!o) throw notFound('đơn quảng cáo');
    return o;
  }
  private async read(tx: Tx, me: Actor, tenantId: string, id: string) {
    const row = await tx.one(`${ORDERS} AND o.id = $2`, [brandOf(me), id]);
    if (!row) throw notFound('đơn quảng cáo');
    const o = viewOrder(row);
    const { timezone, name, contact_phone, contact_email } = (await tx.one('SELECT timezone, name, contact_phone, contact_email FROM tenants WHERE id = $1', [tenantId]))!;
    const ids = o.items.map((i: Row) => i.campaign_id).filter(Boolean);
    const stats = new Map((await tx.rows(
      `SELECT c.id, c.status, c.starts_on, c.ends_on, count(e.id) FILTER (WHERE e.type = 'impression') AS views, count(e.id) FILTER (WHERE e.type = 'click') AS clicks
         FROM campaigns c LEFT JOIN events e ON e.campaign_id = c.id WHERE c.id = ANY($1) GROUP BY c.id`, [ids])).map((c) => [c.id, c]));
    const today = clockAt(timezone).day;
    return {
      ...o, seller: { name, phone: contact_phone, email: contact_email },
      items: o.items.map((i: Row & Item) => { const c = stats.get(i.campaign_id); return { ...i, views: c?.views ?? 0, clicks: c?.clicks ?? 0, progress: progress(i, c, c?.views ?? 0, c?.clicks ?? 0, today) }; }),
      payments: await tx.rows('SELECT id, amount, paid_on, note FROM ad_payments WHERE order_id = $1 ORDER BY paid_on DESC, id DESC', [id]),
    };
  }
  /** Một chiến dịch chỉ tính tiền cho một dòng, nếu không cùng một lượt xem bị tính hai lần. */
  private async checkCampaigns(tx: Tx, orderId: string, ids: (string | null)[]) {
    const used = ids.filter((x): x is string => !!x);
    if (new Set(used).size !== used.length) throw invalid('items', 'Mỗi chiến dịch chỉ gắn được với một dòng');
    if (!used.length) return;
    const found = await tx.rows('SELECT id FROM campaigns WHERE id = ANY($1) AND deleted_at IS NULL FOR UPDATE', [used]);
    if (found.length !== used.length) throw invalid('items', 'Không tìm thấy chiến dịch đã chọn');
    const other = await tx.one(
      `SELECT o.code, c.name FROM ad_order_items i JOIN ad_orders o ON o.id = i.order_id JOIN campaigns c ON c.id = i.campaign_id
        WHERE i.campaign_id = ANY($1) AND o.id <> $2 AND o.status <> 'cancelled' LIMIT 1`, [used, orderId]);
    if (other) throw invalid('items', `Chiến dịch "${other.name}" đã gắn với đơn ${other.code}`);
  }
  private async write(tx: Tx, me: Actor, tenantId: string, id: string, b: OrderBody, customer: Row, was: string | null = null) {
    if (b.brand_user_id && !await tx.one(`SELECT 1 FROM users WHERE id = $1 AND role = 'brand'`, [b.brand_user_id])) throw invalid('brand_user_id', 'Hãy chọn tài khoản vai trò Nhà quảng cáo');
    await this.checkCampaigns(tx, id, b.items.map((i) => i.campaign_id));
    await claimCampaigns(tx, me, b.items.map((i) => i.campaign_id), customer, was);
    await tx.count('DELETE FROM ad_order_items WHERE order_id = $1', [id]);
    for (const [n, i] of b.items.entries()) {
      await tx.count('INSERT INTO ad_order_items (id, tenant_id, order_id, position, name, pricing, unit_price, quantity, campaign_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [uuid7(), tenantId, id, n, i.name, i.pricing, i.unit_price, i.quantity, i.campaign_id]);
    }
  }

  @Need('order:read') @Get('ad-orders')
  list(@Me() me: Actor, @Query(valid(orderQuery)) q: z.infer<typeof orderQuery>) {
    return inTenant(me, async (tx) => {
      const r = page(await tx.rows(`${ORDERS} AND ($2::uuid IS NULL OR o.id < $2) AND ($3::text IS NULL OR o.status = $3) AND (o.code ILIKE $4 OR o.customer_name ILIKE $4)
        ORDER BY o.id DESC LIMIT $5`, [brandOf(me), q.cursor ?? null, q.status ?? null, like(q.q), q.limit + 1]), q.limit);
      return { ...r, data: r.data.map(viewOrder) };
    });
  }
  @Need('order:read') @Get('ad-orders/:id')
  get(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    return inTenant(me, (tx, tenantId) => this.read(tx, me, tenantId, id));
  }
  @Need('order:write') @Post('ad-orders')
  create(@Me() me: Actor, @Body(valid(orderBody)) b: OrderBody) {
    return inTenant(me, async (tx, tenantId) => {
      const customer = await customerFor(tx, me, tenantId, b.customer_id, b.customer_name);
      const { timezone } = (await tx.one('SELECT timezone FROM tenants WHERE id = $1 FOR UPDATE', [tenantId]))!; // khóa để hai đơn không trùng số
      const prefix = `BG-${clockAt(timezone).day.slice(0, 4)}-`;
      const { n } = (await tx.one(`SELECT coalesce(max(substr(code, 9)::int), 0) + 1 AS n FROM ad_orders WHERE code LIKE $1`, [`${prefix}%`]))!;
      const id = uuid7();
      const o = await tx.one(
        `INSERT INTO ad_orders (id, tenant_id, code, customer_name, customer_info, brand_user_id, discount_pct, vat_pct, valid_until, note, created_by, updated_by, customer_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$12) RETURNING *`,
        [id, tenantId, prefix + String(n).padStart(4, '0'), customer.name, b.customer_info, b.brand_user_id, b.discount_pct, b.vat_pct, b.valid_until, b.note, me.userId, customer.id]);
      await this.write(tx, me, tenantId, id, b, customer);
      await audit(tx, me, 'create', 'ad_order', id, null, { ...o, items: b.items });
      return this.read(tx, me, tenantId, id);
    });
  }
  @Need('order:write') @Put('ad-orders/:id')
  update(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(orderBody)) b: OrderBody) {
    return inTenant(me, async (tx, tenantId) => {
      const before = await this.load(tx, id);
      if (!['draft', 'sent'].includes(before.status)) throw new Problem(409, 'ORDER_LOCKED', 'Đơn đã chốt hoặc đã hủy thì không sửa giá được');
      const customer = await customerFor(tx, me, tenantId, b.customer_id, b.customer_name);
      const o = await tx.one('UPDATE ad_orders SET customer_name=$1, customer_info=$2, brand_user_id=$3, discount_pct=$4, vat_pct=$5, valid_until=$6, note=$7, updated_at=now(), updated_by=$8, customer_id=$10 WHERE id=$9 RETURNING *',
        [customer.name, b.customer_info, b.brand_user_id, b.discount_pct, b.vat_pct, b.valid_until, b.note, me.userId, id, customer.id]);
      await this.write(tx, me, tenantId, id, b, customer, before.customer_id);
      await audit(tx, me, 'update', 'ad_order', id, before, { ...o, items: b.items });
      return this.read(tx, me, tenantId, id);
    });
  }
  /** Gắn chiến dịch được cả sau khi chốt, vì thường chốt xong mới dựng chiến dịch. */
  @Need('order:write') @Put('ad-orders/:id/campaigns')
  link(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(linkBody)) b: z.infer<typeof linkBody>) {
    return inTenant(me, async (tx, tenantId) => {
      const o = await this.load(tx, id);
      const want = new Map(b.links.map((l) => [l.item_id, l.campaign_id]));
      const items = await tx.rows('SELECT id, name, campaign_id FROM ad_order_items WHERE order_id = $1', [id]);
      const next: Row[] = items.map((i) => ({ ...i, campaign_id: want.has(i.id) ? want.get(i.id)! : i.campaign_id }));
      await this.checkCampaigns(tx, id, next.map((i) => i.campaign_id));
      await claimCampaigns(tx, me, next.map((i) => i.campaign_id), await customerFor(tx, me, tenantId, o.customer_id, o.customer_name));
      for (const i of next) await tx.count('UPDATE ad_order_items SET campaign_id = $2 WHERE id = $1', [i.id, i.campaign_id]);
      await audit(tx, me, 'update', 'ad_order', id, { code: o.code, items }, { code: o.code, items: next });
      return this.read(tx, me, tenantId, id);
    });
  }
  @Need('order:write') @Post('ad-orders/:id/status') @HttpCode(200)
  status(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(statusBody)) b: z.infer<typeof statusBody>) {
    return inTenant(me, async (tx, tenantId) => {
      const o = await this.load(tx, id);
      if (!NEXT[o.status]!.includes(b.status)) throw new Problem(409, 'BAD_STATUS', 'Không chuyển được sang trạng thái này');
      if (o.status === 'cancelled') {
        const ids = (await tx.rows('SELECT campaign_id FROM ad_order_items WHERE order_id = $1', [id])).map((i) => i.campaign_id);
        await this.checkCampaigns(tx, id, ids);
        await claimCampaigns(tx, me, ids, await customerFor(tx, me, tenantId, o.customer_id, o.customer_name));
      }
      const next = await tx.one(`UPDATE ad_orders SET status = $2, accepted_at = CASE WHEN $2 = 'accepted' THEN now() ELSE accepted_at END, updated_at = now(), updated_by = $3 WHERE id = $1 RETURNING *`, [id, b.status, me.userId]);
      await audit(tx, me, 'status', 'ad_order', id, { code: o.code, status: o.status }, { code: o.code, status: next!.status });
      return this.read(tx, me, tenantId, id);
    });
  }
  @Need('order:write') @Post('ad-orders/:id/payments')
  pay(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(paymentBody)) b: z.infer<typeof paymentBody>) {
    return inTenant(me, async (tx, tenantId) => {
      const o = await this.load(tx, id);
      if (o.status !== 'accepted') throw new Problem(409, 'ORDER_NOT_ACCEPTED', 'Chỉ ghi thu tiền cho đơn đã chốt');
      const { due } = await this.read(tx, me, tenantId, id);
      if (b.amount > due) throw invalid('amount', `Đơn chỉ còn phải thu ${due.toLocaleString('vi-VN')} đồng`);
      const p = await tx.one('INSERT INTO ad_payments (id, tenant_id, order_id, amount, paid_on, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [uuid7(), tenantId, id, b.amount, b.paid_on, b.note, me.userId]);
      await audit(tx, me, 'create', 'ad_payment', p!.id, null, { code: o.code, ...p });
      return this.read(tx, me, tenantId, id);
    });
  }
  @Need('order:write') @Delete('ad-orders/:id/payments/:payment') @HttpCode(204)
  async unpay(@Me() me: Actor, @Param('id', uuidParam) id: string, @Param('payment', uuidParam) payment: string) {
    await inTenant(me, async (tx) => {
      const o = await this.load(tx, id);
      const p = await tx.one('DELETE FROM ad_payments WHERE id = $1 AND order_id = $2 RETURNING *', [payment, id]);
      if (!p) throw notFound('khoản thu');
      await audit(tx, me, 'delete', 'ad_payment', payment, { code: o.code, ...p });
    });
  }
}
