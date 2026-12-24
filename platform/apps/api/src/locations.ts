// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { config } from './config.js';
import { uuid7 } from './crypto.js';
import { Row, Tx } from './db.js';
import { Actor, audit, inTenant, like, listQuery, Me, Need, notFound, page, Problem, uuidParam, valid } from './http.js';
import { FAILURES_TO_WARN } from './state.js';
import { thenRefreshPortal } from './portal-cache.js';
import { landingUrl, sessionOverrides } from './session-params.js';

export const CATEGORIES = {
  government: 'Cơ quan nhà nước', hospital: 'Bệnh viện, y tế', school: 'Trường học', market: 'Chợ, siêu thị',
  hotel: 'Khách sạn', cafe: 'Quán ăn, cà phê', transport: 'Bến xe, sân bay', public: 'Khu công cộng', other: 'Khác',
} as const;

const optional = (max: number) => z.string().trim().max(max).default('');
/** Vĩ độ, kinh độ: để trống cả hai, hoặc nhập đủ cả hai. */
export const position = {
  lat: z.number().min(-90, 'Từ -90 đến 90').max(90, 'Từ -90 đến 90').nullable().default(null),
  lng: z.number().min(-180, 'Từ -180 đến 180').max(180, 'Từ -180 đến 180').nullable().default(null),
};
const body = z.object({
  name: z.string().trim().min(1, 'Hãy nhập tên').max(200),
  network_id: z.uuid('Hãy chọn Wifi Network'),
  category: z.enum(Object.keys(CATEGORIES) as [keyof typeof CATEGORIES]).default('other'),
  province: optional(100), ward: optional(100), address: optional(300),
  ...position,
  owner_user_id: z.uuid().nullable().default(null),
  landing_url: landingUrl,
  session_overrides: sessionOverrides.default({}),
  share_pct: z.number().min(0, 'Từ 0 đến 100').max(100, 'Từ 0 đến 100').default(0),
}).refine((l) => (l.lat === null) === (l.lng === null), { path: ['lat'], message: 'Hãy nhập đủ vĩ độ và kinh độ' });
type LocationBody = z.infer<typeof body>;
const query = listQuery.extend({ network_id: z.uuid().optional(), ward: z.string().trim().max(100).optional() });

/** Điểm phát tạo nhanh khi thêm AP: chỉ cần khu vực và mạng, phần còn lại sửa sau ở mục Địa điểm. */
export const newPlace = z.object({
  ward: z.string().trim().min(1, 'Hãy nhập tên khu vực').max(100), province: optional(100), name: optional(200), network_id: z.uuid('Hãy chọn Wifi Network'),
});
export async function placeIn(tx: Tx, me: Actor, tenantId: string, p: z.infer<typeof newPlace>, at: { lat: number | null; lng: number | null }): Promise<string> {
  if (!await tx.one('SELECT 1 FROM networks WHERE id = $1 AND deleted_at IS NULL FOR SHARE', [p.network_id])) {
    throw new Problem(422, 'VALIDATION', 'Dữ liệu chưa hợp lệ', [{ field: 'new_location.network_id', message: 'Không tìm thấy Wifi Network' }]);
  }
  // Gõ lại tên khu vực đã có, khác chữ hoa thường, thì vẫn vào đúng khu vực đó.
  const known = await tx.one(`SELECT ward, province FROM locations WHERE deleted_at IS NULL AND lower(ward) = lower($1) AND ($2 = '' OR lower(province) = lower($2)) ORDER BY id LIMIT 1`, [p.ward, p.province]);
  const l = (await tx.one(
    `INSERT INTO locations (id, tenant_id, network_id, name, ward, province, created_by, updated_by, lat, lng) VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9) RETURNING *`,
    [uuid7(), tenantId, p.network_id, p.name || p.ward, known?.ward ?? p.ward, known?.province ?? p.province, me.userId, at.lat, at.lng]))!;
  await audit(tx, me, 'create', 'location', l.id, null, l);
  return l.id;
}

/** Location Owner chỉ thấy địa điểm của mình. Dùng với tham số là ownerOf(me). */
export const ownerOf = (me: Pick<Actor, 'role' | 'userId'>) => (me.role === 'location_owner' ? me.userId : null);

/** AP được hãng báo trong 30 phút qua thì theo hãng, không thì xét có khách trong 24 giờ. */
const stateOf = (l: Row) => (!l.aps || (!l.last_seen_at && !l.aps_on) ? 'new' : l.network_down || !l.aps_on ? 'down' : l.aps_on < l.aps ? 'part' : 'ok');

const COLUMNS = ['name', 'network_id', 'category', 'province', 'ward', 'address', 'lat', 'lng', 'owner_user_id', 'landing_url', 'session_overrides', 'share_pct'] as const;
const values = (b: LocationBody) => COLUMNS.map((c) => b[c]);

/** AP đang hoạt động: theo thiết bị điều khiển vừa báo, không có thì theo khách gần nhất. */
export const AP_ON = `CASE WHEN reported_at > now() - interval '30 minutes' THEN reported_online ELSE last_seen_at > now() - interval '24 hours' END`;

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

  /** Các khu vực đang có, kèm số điểm phát và AP. Khu vực rỗng là những điểm phát chưa xếp. */
  @Need('location:read') @Get('locations/areas')
  areas(@Me() me: Actor) {
    return inTenant(me, async (tx) => ({
      data: await tx.rows(
        `SELECT l.ward, max(l.province) AS province, count(*) AS locations,
                coalesce(sum((SELECT count(*) FROM access_points a WHERE a.location_id = l.id AND a.deleted_at IS NULL)), 0)::int AS aps
           FROM locations l WHERE l.deleted_at IS NULL AND ($1::uuid IS NULL OR l.owner_user_id = $1) GROUP BY l.ward ORDER BY l.ward = '', lower(l.ward)`, [ownerOf(me)]),
    }));
  }

  @Need('location:read') @Get('locations')
  list(@Me() me: Actor, @Query(valid(query)) q: z.infer<typeof query>) {
    return inTenant(me, async (tx) => page(await tx.rows(
      `SELECT l.*, l.share_pct::float8 AS share_pct, n.name AS network_name, u.full_name AS owner_name,
              (SELECT count(*) FROM access_points a WHERE a.location_id = l.id AND a.deleted_at IS NULL) AS ap_count
         FROM locations l JOIN networks n ON n.id = l.network_id LEFT JOIN users u ON u.id = l.owner_user_id
        WHERE l.deleted_at IS NULL AND (l.name ILIKE $1 OR l.address ILIKE $1 OR l.ward ILIKE $1)
          AND ($2::uuid IS NULL OR l.id < $2) AND ($3::uuid IS NULL OR l.network_id = $3) AND ($4::uuid IS NULL OR l.owner_user_id = $4)
          AND ($6::text IS NULL OR l.ward = $6)
        ORDER BY l.id DESC LIMIT $5`, [like(q.q), q.cursor ?? null, q.network_id ?? null, ownerOf(me), q.limit + 1, q.ward ?? null]), q.limit));
  }

  /** Mọi địa điểm kèm tình trạng, cho bản đồ và trang của chủ địa điểm. */
  @Need('location:read') @Get('locations/status')
  status(@Me() me: Actor) {
    return inTenant(me, async (tx) => ({
      tiles: { url: config.MAP_TILES, credit: config.MAP_CREDIT, credit_url: config.MAP_CREDIT_URL, google: config.GOOGLE_MAPS_KEY },
      data: (await tx.rows(
        `SELECT l.id, l.name, l.address, l.ward, l.province, l.lat, l.lng, n.check_failures >= $2 AS network_down, a.*, e.connections,
                (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'lat', p.lat, 'lng', p.lng) ORDER BY p.name), '[]') FROM access_points p WHERE p.location_id = l.id AND p.deleted_at IS NULL AND p.lat IS NOT NULL) AS points
           FROM locations l JOIN networks n ON n.id = l.network_id
           CROSS JOIN LATERAL (SELECT count(*) AS aps, max(last_seen_at) AS last_seen_at,
             count(*) FILTER (WHERE ${AP_ON}) AS aps_on
             FROM access_points WHERE location_id = l.id AND deleted_at IS NULL) a
           CROSS JOIN LATERAL (SELECT count(*) AS connections FROM events WHERE location_id = l.id AND type = 'auth_success' AND ts > now() - interval '7 days') e
          WHERE l.deleted_at IS NULL AND ($1::uuid IS NULL OR l.owner_user_id = $1) ORDER BY l.name`, [ownerOf(me), FAILURES_TO_WARN])).map(({ network_down, ...l }) => ({ ...l, state: stateOf({ ...l, network_down }) })),
    }));
  }

  @Need('location:write') @Post('locations')
  create(@Me() me: Actor, @Body(valid(body)) b: LocationBody) {
    return inTenant(me, async (tx, tenantId) => {
      await this.checkLinks(tx, b);
      const l = await tx.one(
        `INSERT INTO locations (${COLUMNS.join(', ')}, id, tenant_id, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$15) RETURNING *`, [...values(b), uuid7(), tenantId, me.userId]);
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
        `UPDATE locations SET ${COLUMNS.map((c, i) => `${c}=$${i + 1}`).join(', ')}, updated_at=now(), updated_by=$13 WHERE id=$14 RETURNING *`,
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
