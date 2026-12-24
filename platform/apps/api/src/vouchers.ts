// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import type { Grant } from './adapters/index.js';
import { uuid7 } from './crypto.js';
import { asTenant, Tx } from './db.js';
import { Actor, audit, inTenant, like, listQuery, Me, Need, notFound, page, Problem, uuidParam, valid } from './http.js';
import { ownerOf } from './locations.js';
import { emit } from './webhooks.js';

// Bỏ các ký tự dễ nhầm: 0/O, 1/I/L.
const ALPHABETS = { number: '23456789', letter: 'ABCDEFGHJKMNPQRSTUVWXYZ', mixed: 'ABCDEFGHJKMNPQRSTUVWXYZ23456789' };
const limit = (max: number) => z.number().int().min(0).max(max).default(0);
const body = z.object({
  name: z.string().trim().min(1, 'Hãy nhập tên lô').max(200),
  ssid: z.string().trim().max(32).default(''),
  quantity: z.number().int().min(1, 'Từ 1 đến 10.000 mã').max(10_000, 'Từ 1 đến 10.000 mã'),
  location_id: z.uuid().nullable().default(null),
  devices_per_code: limit(1000),
  duration_min: z.number().int().min(5, 'Ít nhất 5 phút').max(525_600),
  expire_from: z.enum(['created', 'first_use']).default('first_use'),
  down_kbps: limit(10_000_000), up_kbps: limit(10_000_000), quota_mb: limit(10_000_000),
  prefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{0,6}$/, 'Tiền tố tối đa 6 chữ hoặc số').default(''),
  length: z.number().int().min(6).max(16).default(8),
  alphabet: z.enum(['number', 'letter', 'mixed']).default('mixed'),
}).refine((b) => ALPHABETS[b.alphabet].length ** (b.length - b.prefix.length) >= b.quantity * 1000, { path: ['length'], message: 'Mã quá ngắn so với số lượng nên dễ bị đoán. Hãy tăng độ dài hoặc bỏ tiền tố.' });
const voucherQuery = listQuery.extend({ batch_id: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(10_000).default(50) });

const STATE = `CASE WHEN v.revoked_at IS NOT NULL THEN 'revoked' WHEN v.expires_at < now() THEN 'expired' WHEN v.first_used_at IS NOT NULL THEN 'active' ELSE 'unused' END`;
const code = (b: z.infer<typeof body>) => {
  const a = ALPHABETS[b.alphabet];
  return b.prefix + Array.from({ length: b.length - b.prefix.length }, () => a[randomInt(a.length)]).join('');
};

@Controller('api/v1')
export class VoucherController {
  @Need('voucher:read') @Get('voucher-batches')
  batches(@Me() me: Actor, @Query(valid(listQuery)) q: z.infer<typeof listQuery>) {
    return inTenant(me, async (tx) => page(await tx.rows(
      `SELECT b.*, l.name AS location_name, s.* FROM voucher_batches b LEFT JOIN locations l ON l.id = b.location_id
         CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE ${STATE} = 'unused') AS unused, count(*) FILTER (WHERE ${STATE} = 'active') AS active,
            count(*) FILTER (WHERE ${STATE} = 'expired') AS expired, count(*) FILTER (WHERE ${STATE} = 'revoked') AS revoked FROM vouchers v WHERE v.batch_id = b.id) s
        WHERE b.name ILIKE $1 AND ($2::uuid IS NULL OR b.id < $2) AND ($3::uuid IS NULL OR l.owner_user_id = $3) ORDER BY b.id DESC LIMIT $4`,
      [like(q.q), q.cursor ?? null, ownerOf(me), q.limit + 1]), q.limit));
  }

  @Need('voucher:write') @Post('voucher-batches')
  create(@Me() me: Actor, @Body(valid(body)) b: z.infer<typeof body>) {
    return inTenant(me, async (tx, tenantId) => {
      const bad = (message: string) => new Problem(422, 'VALIDATION', message, [{ field: 'location_id', message }]);
      if (!b.location_id && ownerOf(me)) throw bad('Hãy chọn địa điểm của bạn');
      if (b.location_id && !await tx.one('SELECT 1 FROM locations WHERE id = $1 AND deleted_at IS NULL AND ($2::uuid IS NULL OR owner_user_id = $2)', [b.location_id, ownerOf(me)])) throw bad('Không tìm thấy địa điểm');
      const batch = (await tx.one(
        `INSERT INTO voucher_batches (id, tenant_id, name, ssid, quantity, location_id, devices_per_code, duration_min, expire_from, down_kbps, up_kbps, quota_mb, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [uuid7(), tenantId, b.name, b.ssid, b.quantity, b.location_id, b.devices_per_code, b.duration_min, b.expire_from, b.down_kbps, b.up_kbps, b.quota_mb, me.userId]))!;
      for (let left = b.quantity, turn = 0; left > 0; turn++) {
        if (turn > 20) throw new Problem(422, 'VALIDATION', 'Không sinh đủ mã khác nhau, hãy tăng độ dài mã');
        const codes = new Set<string>();
        while (codes.size < left) codes.add(code(b));
        // Mã trùng với lô khác bị bỏ qua và sinh bù ở vòng sau.
        left -= await tx.count(
          `INSERT INTO vouchers (id, tenant_id, batch_id, code, expires_at)
           SELECT x.id, $1, $2, x.code, CASE WHEN $3 = 'created' THEN now() + make_interval(mins => $4) END FROM jsonb_to_recordset($5::jsonb) AS x(id uuid, code text)
           ON CONFLICT (tenant_id, code) DO NOTHING`,
          [tenantId, batch.id, b.expire_from, b.duration_min, JSON.stringify([...codes].map((c) => ({ id: uuid7(), code: c })))]);
      }
      await audit(tx, me, 'create', 'voucher_batch', batch.id, null, batch);
      return batch;
    });
  }

  @Need('voucher:read') @Get('vouchers')
  list(@Me() me: Actor, @Query(valid(voucherQuery)) q: z.infer<typeof voucherQuery>) {
    return inTenant(me, async (tx) => page(await tx.rows(
      `SELECT v.*, ${STATE} AS state, b.name AS batch_name, b.devices_per_code, (SELECT count(*) FROM voucher_devices d WHERE d.voucher_id = v.id) AS devices
         FROM vouchers v JOIN voucher_batches b ON b.id = v.batch_id LEFT JOIN locations l ON l.id = b.location_id
        WHERE v.code ILIKE $1 AND ($2::uuid IS NULL OR v.id < $2) AND ($3::uuid IS NULL OR v.batch_id = $3) AND ($4::uuid IS NULL OR l.owner_user_id = $4) ORDER BY v.id DESC LIMIT $5`,
      [like(q.q), q.cursor ?? null, q.batch_id ?? null, ownerOf(me), q.limit + 1]), q.limit));
  }

  @Need('voucher:write') @Post('vouchers/:id/revoke') @HttpCode(200)
  revoke(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    return inTenant(me, async (tx) => {
      const v = await tx.one(
        `UPDATE vouchers v SET revoked_at = now() FROM voucher_batches b LEFT JOIN locations l ON l.id = b.location_id
          WHERE v.id = $1 AND b.id = v.batch_id AND v.revoked_at IS NULL AND ($2::uuid IS NULL OR l.owner_user_id = $2) RETURNING v.id, v.code`, [id, ownerOf(me)]);
      if (!v) throw notFound('voucher');
      await audit(tx, me, 'revoke', 'voucher', id, null, v);
      return v;
    });
  }
}

async function use(tx: Tx, tenantId: string, raw: string, device: string, locationId: string | null, session: Grant): Promise<Grant> {
  const v = await tx.one(
    `SELECT v.*, v.expires_at < now() AS expired, b.location_id, b.devices_per_code, b.duration_min, b.down_kbps, b.up_kbps, b.quota_mb
       FROM vouchers v JOIN voucher_batches b ON b.id = v.batch_id WHERE v.tenant_id = $1 AND v.code = $2 FOR UPDATE OF v`, [tenantId, raw.toUpperCase().replace(/[\s-]/g, '')]);
  if (!v || v.revoked_at || (v.location_id && v.location_id !== locationId)) throw new Problem(400, 'VOUCHER_INVALID', 'Mã voucher không đúng hoặc không dùng được tại đây');
  if (v.expired) throw new Problem(410, 'VOUCHER_EXPIRED', 'Voucher đã hết hạn');
  if (!await tx.one('SELECT 1 FROM voucher_devices WHERE voucher_id = $1 AND device_hash = $2', [v.id, device])) {
    const { n } = (await tx.one('SELECT count(*) AS n FROM voucher_devices WHERE voucher_id = $1', [v.id]))!;
    if (v.devices_per_code && n >= v.devices_per_code) throw new Problem(409, 'VOUCHER_DEVICE_LIMIT', 'Voucher đã dùng đủ số thiết bị');
    await tx.count('INSERT INTO voucher_devices (tenant_id, voucher_id, device_hash) VALUES ($1,$2,$3)', [tenantId, v.id, device]);
    await emit(tx, tenantId, 'voucher.used', { voucher_id: v.id, code: v.code, batch_id: v.batch_id, location_id: locationId, device_number: n + 1 });
  }
  const { left } = (await tx.one(
    `UPDATE vouchers SET first_used_at = coalesce(first_used_at, now()), expires_at = coalesce(expires_at, now() + make_interval(mins => $2)) WHERE id = $1
     RETURNING ceil(extract(epoch FROM expires_at - now()) / 60)::int AS left`, [v.id, v.duration_min]))!;
  return { durationMin: Math.max(1, left), downKbps: v.down_kbps || session.downKbps, upKbps: v.up_kbps || session.upKbps, quotaMb: v.quota_mb || session.quotaMb };
}
/** Dùng voucher cho một thiết bị, trả về quyền truy cập của voucher (FR-GA-06). */
export const redeem = (tenantId: string, raw: string, device: string, locationId: string | null, session: Grant) =>
  asTenant(tenantId, (tx) => use(tx, tenantId, raw, device, locationId, session));
