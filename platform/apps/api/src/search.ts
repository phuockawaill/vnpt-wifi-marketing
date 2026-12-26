// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { Actor, inTenant, like, Me, Need, Problem, valid } from './http.js';

const query = z.object({ q: z.string().trim().min(2, 'Hãy gõ ít nhất 2 ký tự').max(100) });
/** Nơi tìm: quyền cần có, và câu lệnh trả về id, name, detail. */
const PLACES: [string, string, string][] = [
  ['campaign', 'campaign:read', `SELECT id, name, to_char(starts_on, 'DD/MM/YYYY') || ' đến ' || to_char(ends_on, 'DD/MM/YYYY') AS detail FROM campaigns WHERE deleted_at IS NULL AND name ILIKE $1`],
  ['creative', 'creative:read', `SELECT id, name, '' AS detail FROM creatives WHERE status <> 'archived' AND name ILIKE $1`],
  ['location', 'location:read', `SELECT id, name, concat_ws(', ', nullif(address, ''), nullif(ward, '')) AS detail FROM locations WHERE deleted_at IS NULL AND (name ILIKE $1 OR address ILIKE $1 OR ward ILIKE $1)`],
  ['ap', 'location:read', `SELECT a.id, a.name, l.name AS detail FROM access_points a JOIN locations l ON l.id = a.location_id
     WHERE a.deleted_at IS NULL AND (a.name ILIKE $1 OR EXISTS (SELECT 1 FROM ap_macs m WHERE m.ap_id = a.id AND m.mac::text ILIKE replace($1, '-', ':')))`],
  ['network', 'network:read', `SELECT id, name, note AS detail FROM networks WHERE deleted_at IS NULL AND name ILIKE $1`],
  ['customer', 'customer:read', `SELECT id, name, concat_ws(', ', nullif(contact_name, ''), nullif(phone, '')) AS detail FROM ad_customers WHERE name ILIKE $1 OR tax_code ILIKE $1 OR phone ILIKE $1`],
  ['order', 'order:read', `SELECT id, code AS name, customer_name AS detail FROM ad_orders WHERE code ILIKE $1 OR customer_name ILIKE $1`],
  ['voucher', 'voucher:read', `SELECT id, name, '' AS detail FROM voucher_batches WHERE name ILIKE $1`],
];

/** Tìm nhanh trong đơn vị. Không tìm trong hồ sơ khách, vì đó là thông tin cá nhân và mỗi lần xem phải có lý do. */
@Controller('api/v1/search')
export class SearchController {
  @Need('self') @Get()
  find(@Me() me: Actor, @Query(valid(query)) { q }: z.infer<typeof query>) {
    if (me.role === 'location_owner' || me.role === 'brand') throw new Problem(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện việc này');
    return inTenant(me, async (tx) => {
      const data = [];
      for (const [type, need, sql] of PLACES) {
        if (me.permissions.includes(need)) data.push(...(await tx.rows(`SELECT * FROM (${sql}) x ORDER BY position(lower($2) IN lower(name)) = 0, name LIMIT 5`, [like(q), q])).map((r) => ({ type, ...r })));
      }
      return { data };
    });
  }
}
