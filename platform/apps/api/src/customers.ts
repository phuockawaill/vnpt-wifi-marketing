// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { STATE } from './campaign-parts.js';
import { uuid7 } from './crypto.js';
import { Row, Tx } from './db.js';
import { Actor, audit, inTenant, like, ListQuery, listQuery, Me, Need, notFound, page, Problem, uuidParam, valid } from './http.js';
import { ORDERS, viewOrder } from './orders.js';

const text = (max: number) => z.string().trim().max(max).default('');
const body = z.object({
  name: z.string().trim().min(1, 'Hãy nhập tên khách hàng').max(200),
  tax_code: text(20), contact_name: text(200), phone: text(30),
  email: z.union([z.literal(''), z.email('Email chưa đúng')]).default(''),
  address: text(500), note: text(1000), brand_user_id: z.uuid().nullable().default(null),
});
type CustomerBody = z.infer<typeof body>;
const FIELDS = ['name', 'tax_code', 'contact_name', 'phone', 'email', 'address', 'note', 'brand_user_id'] as const;
const values = (b: CustomerBody) => FIELDS.map((f) => b[f]);

const SELECT = `SELECT k.*, u.full_name AS brand_name, (SELECT count(*) FROM campaigns c WHERE c.customer_id = k.id AND c.deleted_at IS NULL) AS campaigns
  FROM ad_customers k LEFT JOIN users u ON u.id = k.brand_user_id`;
/** Tiền chỉ tính đơn đã chốt. */
const sum = (orders: Row[]) => {
  const sold = orders.filter((o) => o.status === 'accepted');
  const add = (key: string) => sold.reduce((a, o) => a + o[key], 0);
  return { orders: orders.filter((o) => o.status !== 'cancelled').length, total: add('total'), paid: add('paid'), due: add('due') };
};
const ordersOf = async (tx: Tx, me: Actor, ids: string[]): Promise<Row[]> => (me.permissions.includes('order:read')
  ? (await tx.rows(`${ORDERS} AND o.customer_id = ANY($2) ORDER BY o.id DESC`, [null, ids])).map(viewOrder) : []);

/** Khách hàng đặt quảng cáo. Người không có quyền xem đơn thì không thấy số tiền. */
@Controller('api/v1/ad-customers')
export class CustomerController {
  private async check(tx: Tx, b: CustomerBody) {
    if (b.brand_user_id && !await tx.one(`SELECT 1 FROM users WHERE id = $1 AND role = 'brand'`, [b.brand_user_id])) {
      throw new Problem(422, 'VALIDATION', 'Dữ liệu chưa hợp lệ', [{ field: 'brand_user_id', message: 'Hãy chọn tài khoản vai trò Nhà quảng cáo' }]);
    }
  }
  private async load(tx: Tx, id: string) {
    const c = await tx.one('SELECT * FROM ad_customers WHERE id = $1 FOR UPDATE', [id]);
    if (!c) throw notFound('khách hàng');
    return c;
  }

  @Need('customer:read') @Get()
  list(@Me() me: Actor, @Query(valid(listQuery)) q: ListQuery) {
    return inTenant(me, async (tx) => {
      const r = page(await tx.rows(`${SELECT} WHERE ($1::uuid IS NULL OR k.id < $1) AND (k.name ILIKE $2 OR k.contact_name ILIKE $2 OR k.phone ILIKE $2 OR k.tax_code ILIKE $2)
        ORDER BY k.id DESC LIMIT $3`, [q.cursor ?? null, like(q.q), q.limit + 1]), q.limit);
      const orders = await ordersOf(tx, me, r.data.map((c) => c.id));
      return { ...r, data: r.data.map((c) => ({ ...c, money: sum(orders.filter((o) => o.customer_id === c.id)) })) };
    });
  }
  @Need('customer:read') @Get(':id')
  get(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    return inTenant(me, async (tx) => {
      const c = await tx.one(`${SELECT} WHERE k.id = $1`, [id]);
      if (!c) throw notFound('khách hàng');
      const orders = await ordersOf(tx, me, [id]);
      const campaigns = me.permissions.includes('campaign:read') ? await tx.rows(
        `SELECT c.id, c.name, c.starts_on, c.ends_on, ${STATE} AS state,
                (SELECT count(*) FROM events e WHERE e.campaign_id = c.id AND e.type = 'impression') AS impressions,
                (SELECT count(*) FROM events e WHERE e.campaign_id = c.id AND e.type = 'click') AS clicks
           FROM campaigns c JOIN tenants t ON t.id = c.tenant_id WHERE c.customer_id = $1 AND c.deleted_at IS NULL ORDER BY c.id DESC`, [id]) : [];
      return { ...c, money: sum(orders), orders, campaign_list: campaigns };
    });
  }
  @Need('customer:write') @Post()
  create(@Me() me: Actor, @Body(valid(body)) b: CustomerBody) {
    return inTenant(me, async (tx, tenantId) => {
      await this.check(tx, b);
      const c = await tx.one(`INSERT INTO ad_customers (${FIELDS.join(', ')}, id, tenant_id, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11) RETURNING *`,
        [...values(b), uuid7(), tenantId, me.userId]);
      await audit(tx, me, 'create', 'ad_customer', c!.id, null, c);
      return c;
    });
  }
  @Need('customer:write') @Put(':id')
  update(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(body)) b: CustomerBody) {
    return inTenant(me, async (tx) => {
      const before = await this.load(tx, id);
      await this.check(tx, b);
      const c = await tx.one(`UPDATE ad_customers SET ${FIELDS.map((f, i) => `${f}=$${i + 1}`).join(', ')}, updated_at=now(), updated_by=$9 WHERE id=$10 RETURNING *`, [...values(b), me.userId, id]);
      await audit(tx, me, 'update', 'ad_customer', id, before, c);
      return c;
    });
  }
  @Need('customer:write') @Delete(':id') @HttpCode(204)
  async remove(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    await inTenant(me, async (tx) => {
      const c = await this.load(tx, id);
      if (await tx.one('SELECT 1 FROM ad_orders WHERE customer_id = $1 UNION ALL SELECT 1 FROM campaigns WHERE customer_id = $1 AND deleted_at IS NULL LIMIT 1', [id])) {
        throw new Problem(409, 'IN_USE', 'Khách hàng đã có đơn hoặc chiến dịch nên không xóa được');
      }
      await tx.count('UPDATE campaigns SET customer_id = NULL WHERE customer_id = $1', [id]);
      await tx.count('DELETE FROM ad_customers WHERE id = $1', [id]);
      await audit(tx, me, 'delete', 'ad_customer', id, c);
    });
  }
}
