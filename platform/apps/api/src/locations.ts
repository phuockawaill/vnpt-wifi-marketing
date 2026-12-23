import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { uuid7 } from './crypto.js';
import { Row, Tx } from './db.js';
import { Actor, audit, inTenant, like, listQuery, Me, Need, notFound, page, Problem, uuidParam, valid } from './http.js';
import { thenRefreshPortal } from './portal-cache.js';
import { landingUrl, sessionOverrides } from './session-params.js';

export const CATEGORIES = {
  government: 'Cơ quan nhà nước', hospital: 'Bệnh viện, y tế', school: 'Trường học', market: 'Chợ, siêu thị',
  hotel: 'Khách sạn', cafe: 'Quán ăn, cà phê', transport: 'Bến xe, sân bay', public: 'Khu công cộng', other: 'Khác',
} as const;

const optional = (max: number) => z.string().trim().max(max).default('');
const body = z.object({
  name: z.string().trim().min(1, 'Hãy nhập tên').max(200),
  network_id: z.uuid('Hãy chọn Wifi Network'),
  category: z.enum(Object.keys(CATEGORIES) as [keyof typeof CATEGORIES]).default('other'),
  province: optional(100), ward: optional(100), address: optional(300),
  lat: z.number().min(-90).max(90).nullable().default(null),
  lng: z.number().min(-180).max(180).nullable().default(null),
  owner_user_id: z.uuid().nullable().default(null),
  landing_url: landingUrl,
  session_overrides: sessionOverrides.default({}),
}).refine((l) => (l.lat === null) === (l.lng === null), { path: ['lat'], message: 'Hãy nhập đủ vĩ độ và kinh độ' });
type LocationBody = z.infer<typeof body>;
const query = listQuery.extend({ network_id: z.uuid().optional() });

/** Location Owner chỉ thấy địa điểm của mình. Dùng với tham số là ownerOf(me). */
export const ownerOf = (me: Pick<Actor, 'role' | 'userId'>) => (me.role === 'location_owner' ? me.userId : null);

const COLUMNS = ['name', 'network_id', 'category', 'province', 'ward', 'address', 'lat', 'lng', 'owner_user_id', 'landing_url', 'session_overrides'] as const;
const values = (b: LocationBody) => COLUMNS.map((c) => b[c]);

@Controller('api/v1')
export class LocationController {
  private async load(tx: Tx, id: string): Promise<Row> {
    const l = await tx.one('SELECT * FROM locations WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
    if (!l) throw notFound('địa điểm');
    return l;
  }
  private async checkLinks(tx: Tx, b: LocationBody) {
    // Khóa dòng network để không gắn được vào network đang bị xóa cùng lúc.
    if (!await tx.one('SELECT 1 FROM networks WHERE id = $1 AND deleted_at IS NULL FOR SHARE', [b.network_id])) {
      throw new Problem(422, 'VALIDATION', 'Dữ liệu chưa hợp lệ', [{ field: 'network_id', message: 'Không tìm thấy Wifi Network' }]);
    }
    if (b.owner_user_id && !await tx.one(`SELECT 1 FROM users WHERE id = $1 AND role = 'location_owner'`, [b.owner_user_id])) {
      throw new Problem(422, 'VALIDATION', 'Dữ liệu chưa hợp lệ', [{ field: 'owner_user_id', message: 'Chủ địa điểm phải là tài khoản vai trò Chủ địa điểm' }]);
    }
  }

  @Need('location:read') @Get('location-categories')
  categories() {
    return { data: Object.entries(CATEGORIES).map(([id, name]) => ({ id, name })) };
  }

  @Need('location:read') @Get('locations')
  list(@Me() me: Actor, @Query(valid(query)) q: z.infer<typeof query>) {
    return inTenant(me, async (tx) => page(await tx.rows(
      `SELECT l.*, n.name AS network_name, u.full_name AS owner_name,
              (SELECT count(*) FROM access_points a WHERE a.location_id = l.id AND a.deleted_at IS NULL) AS ap_count
         FROM locations l JOIN networks n ON n.id = l.network_id LEFT JOIN users u ON u.id = l.owner_user_id
        WHERE l.deleted_at IS NULL AND (l.name ILIKE $1 OR l.address ILIKE $1 OR l.ward ILIKE $1)
          AND ($2::uuid IS NULL OR l.id < $2) AND ($3::uuid IS NULL OR l.network_id = $3) AND ($4::uuid IS NULL OR l.owner_user_id = $4)
        ORDER BY l.id DESC LIMIT $5`, [like(q.q), q.cursor ?? null, q.network_id ?? null, ownerOf(me), q.limit + 1]), q.limit));
  }

  @Need('location:write') @Post('locations')
  create(@Me() me: Actor, @Body(valid(body)) b: LocationBody) {
    return inTenant(me, async (tx, tenantId) => {
      await this.checkLinks(tx, b);
      const l = await tx.one(
        `INSERT INTO locations (${COLUMNS.join(', ')}, id, tenant_id, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14) RETURNING *`, [...values(b), uuid7(), tenantId, me.userId]);
      await audit(tx, me, 'create', 'location', l!.id, null, l);
      return l;
    });
  }

  @Need('location:write') @Patch('locations/:id')
  update(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(body)) b: LocationBody) {
    return thenRefreshPortal(inTenant(me, async (tx) => {
      const before = await this.load(tx, id);
      await this.checkLinks(tx, b);
      const l = await tx.one(
        `UPDATE locations SET ${COLUMNS.map((c, i) => `${c}=$${i + 1}`).join(', ')}, updated_at=now(), updated_by=$12 WHERE id=$13 RETURNING *`,
        [...values(b), me.userId, id]);
      await audit(tx, me, 'update', 'location', id, before, l);
      return l;
    }));
  }

  @Need('location:write') @Delete('locations/:id') @HttpCode(204)
  async remove(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    await thenRefreshPortal(inTenant(me, async (tx) => {
      const l = await this.load(tx, id);
      if (await tx.one('SELECT 1 FROM access_points WHERE location_id = $1 AND deleted_at IS NULL LIMIT 1', [id])) {
        throw new Problem(409, 'LOCATION_IN_USE', 'Địa điểm còn AP. Hãy chuyển hoặc xóa các AP trước.');
      }
      await tx.count('UPDATE locations SET deleted_at = now(), updated_by = $2 WHERE id = $1', [id, me.userId]);
      await audit(tx, me, 'delete', 'location', id, l);
    }));
  }
}
