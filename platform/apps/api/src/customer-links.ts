// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { uuid7 } from './crypto.js';
import { Row, Tx } from './db.js';
import { Actor, audit, Problem } from './http.js';

const invalid = (field: string, message: string) => new Problem(422, 'VALIDATION', message, [{ field, message }]);

/** Khách hàng của một đơn: theo mã, hoặc theo tên. Tên chưa có thì thêm khách hàng mới. */
export async function customerFor(tx: Tx, me: Actor, tenantId: string, id: string | null, name: string): Promise<Row> {
  const c = id ? await tx.one('SELECT * FROM ad_customers WHERE id = $1 FOR SHARE', [id]) : await tx.one('SELECT * FROM ad_customers WHERE lower(name) = lower($1) FOR SHARE', [name]);
  if (c) return c;
  if (id) throw invalid('customer_id', 'Khách hàng đã chọn không còn');
  if (!name) throw invalid('customer_id', 'Hãy chọn khách hàng');
  const made = (await tx.one('INSERT INTO ad_customers (id, tenant_id, name, created_by, updated_by) VALUES ($1,$2,$3,$4,$4) RETURNING *', [uuid7(), tenantId, name, me.userId]))!;
  await audit(tx, me, 'create', 'ad_customer', made.id, null, made);
  return made;
}

/**
 * Chiến dịch gắn với đơn thì đứng tên khách hàng của đơn. Chiến dịch đang của khách hàng khác thì không gắn được.
 * was: khách hàng trước khi sửa đơn, để các chiến dịch của đơn đổi theo.
 */
export async function claimCampaigns(tx: Tx, me: Actor, ids: (string | null)[], customer: Row, was: string | null = null) {
  const used = ids.filter((x): x is string => !!x);
  if (!used.length) return;
  const other = await tx.one(
    `SELECT c.name, k.name AS customer FROM campaigns c JOIN ad_customers k ON k.id = c.customer_id
      WHERE c.id = ANY($1) AND c.customer_id <> $2 AND c.customer_id IS DISTINCT FROM $3 LIMIT 1`, [used, customer.id, was]);
  if (other) throw invalid('items', `Chiến dịch "${other.name}" là của khách hàng ${other.customer}`);
  await tx.count(`UPDATE campaigns SET customer_id = $2, brand_user_id = coalesce(brand_user_id, $3), updated_at = now(), updated_by = $4 WHERE id = ANY($1) AND customer_id IS DISTINCT FROM $2`,
    [used, customer.id, customer.brand_user_id, me.userId]);
}

/** Khách hàng chọn ở chiến dịch phải còn, và khớp với đơn mà chiến dịch đang gắn. */
export async function checkCustomer(tx: Tx, campaignId: string, customerId: string | null): Promise<Row | undefined> {
  const customer = customerId ? await tx.one('SELECT * FROM ad_customers WHERE id = $1 FOR SHARE', [customerId]) : undefined;
  if (customerId && !customer) throw invalid('customer_id', 'Khách hàng đã chọn không còn');
  const order = await tx.one(`SELECT o.code, o.customer_name FROM ad_order_items i JOIN ad_orders o ON o.id = i.order_id
    WHERE i.campaign_id = $1 AND o.status <> 'cancelled' AND o.customer_id IS DISTINCT FROM $2 LIMIT 1`, [campaignId, customerId]);
  if (order) throw invalid('customer_id', `Chiến dịch đang gắn với đơn ${order.code} của ${order.customer_name}. Muốn đổi khách hàng thì bỏ gắn ở đơn trước.`);
  return customer;
}
