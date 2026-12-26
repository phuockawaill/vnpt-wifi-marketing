// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { appliesTo, PLANS } from './ads.js';
import { dayParts, STATE, weekdays } from './campaign-parts.js';
import { PLACES, PLAN_COLUMNS, plansBody, savePlans } from './network-campaigns.js';
import { audienceRules, leavesOf } from './audience.js';
import { uuid7 } from './crypto.js';
import { checkCustomer } from './customer-links.js';
import { asSystem, Row, Tx } from './db.js';
import { summarise, tallies } from './experiment.js';
import { Actor, audit, inTenant, like, listQuery, Me, Need, notFound, page, Problem, uuidParam, valid } from './http.js';
import { CATEGORIES, ownerOf } from './locations.js';
import { thenRefreshPortal } from './portal-cache.js';
import { hasPixel, pixelUrl } from './pixels.js';
import { landingUrl, sessionLimits } from './session-params.js';
import { emit } from './webhooks.js';
import { whyNotShown } from './why.js';

const count = z.number().int().min(0).max(1_000_000_000).default(0);
const priority = z.number().int().min(1).max(10);
const place = z.object({ type: z.enum(['location', 'network', 'category', 'ward', 'ap']), target: z.string().trim().min(1).max(100) });
/** Nội dung trong chiến dịch. Ngày, giờ, nơi để trống thì theo chiến dịch. */
const content = z.object({
  creative_id: z.uuid(), weight: z.number().int().min(1).max(100).default(1),
  starts_on: z.iso.date().nullable().default(null), ends_on: z.iso.date().nullable().default(null),
  weekdays, day_parts: dayParts, targets: z.array(place).max(100).default([]),
}).refine((c) => !c.starts_on || !c.ends_on || c.ends_on >= c.starts_on, 'Ngày kết thúc của nội dung phải sau ngày bắt đầu');
const ownPlan = (c: z.infer<typeof content>) => !!(c.starts_on || c.ends_on || c.day_parts.length || c.targets.length || c.weekdays.length < 7);
const body = z.object({
  name: z.string().trim().min(1, 'Hãy nhập tên').max(200),
  /** Khách hàng đặt quảng cáo. Không gửi trường này thì giữ khách hàng đang có. */
  customer_id: z.uuid().nullable().optional(),
  brand_user_id: z.uuid().nullable().default(null),
  starts_on: z.iso.date('Hãy chọn ngày bắt đầu'), ends_on: z.iso.date('Hãy chọn ngày kết thúc'),
  weekdays, day_parts: dayParts,
  priority: priority.default(5),
  kpi_total: count, kpi_daily: count, freq_cap_daily: count,
  audience: audienceRules.nullable().default(null),
  landing_url: landingUrl,
  session_limits: sessionLimits.default({}),
  pixel_partner: z.string().trim().max(100).default(''), pixel_impression: pixelUrl, pixel_click: pixelUrl,
  split: z.enum(['rotate', 'test', 'auto']).default('rotate'),
  creatives: z.array(content).min(1, 'Hãy thêm ít nhất một nội dung').max(20),
  targets: z.array(place.extend({ kpi_daily: count })).max(500).default([]),
  /** Giờ chạy và mục tiêu riêng ở các Wifi Network có trong targets. */
  networks: plansBody.default([]),
}).refine((c) => c.ends_on >= c.starts_on, { path: ['ends_on'], message: 'Ngày kết thúc phải sau ngày bắt đầu' })
  .refine((c) => c.split === 'rotate' || c.creatives.length > 1, { path: ['creatives'], message: 'Thử nghiệm A/B cần ít nhất hai trang quảng cáo' })
  .refine((c) => c.split === 'rotate' || !c.creatives.some(ownPlan), { path: ['creatives'], message: 'Thử nghiệm A/B cần các nội dung chạy cùng giờ và cùng nơi. Hãy bỏ giờ và nơi riêng, hoặc chọn Luân phiên.' })
  .refine((c) => !hasPixel(c) || c.pixel_partner, { path: ['pixel_partner'], message: 'Hãy nhập tên đối tác để khách biết dữ liệu gửi cho ai' });
type CampaignBody = z.infer<typeof body>;
const bulkBody = z.object({ ids: z.array(z.uuid()).min(1, 'Hãy chọn chiến dịch').max(200), action: z.enum(['start', 'pause', 'extend']), ends_on: z.iso.date('Hãy chọn ngày kết thúc').optional() })
  .refine((b) => b.action !== 'extend' || b.ends_on, { path: ['ends_on'], message: 'Hãy chọn ngày kết thúc' });
const priorityBody = z.object({ priority });
const winnerBody = z.object({ creative_id: z.uuid() });
const query = listQuery.extend({ location_id: z.uuid().optional(), customer_id: z.uuid().optional(), status: z.enum(['draft', 'scheduled', 'running', 'paused', 'completed', 'expired']).optional() });

const CONTENT = 'creative_id, weight, position, starts_on, ends_on, weekdays, day_parts, targets';
const COLUMNS = ['name', 'brand_user_id', 'starts_on', 'ends_on', 'weekdays', 'day_parts', 'priority', 'kpi_total', 'kpi_daily', 'freq_cap_daily', 'audience', 'landing_url', 'split', 'pixel_partner', 'pixel_impression', 'pixel_click', 'session_limits', 'customer_id'] as const;
const values = (b: CampaignBody) => COLUMNS.map((c) => (c === 'day_parts' || c === 'audience' ? b[c] && JSON.stringify(b[c]) : b[c]));

const SELECT = `SELECT c.*, ${STATE} AS state, u.full_name AS brand_name, k.name AS customer_name,
    (SELECT json_build_object('id', o.id, 'code', o.code, 'status', o.status) FROM ad_order_items i JOIN ad_orders o ON o.id = i.order_id
      WHERE i.campaign_id = c.id AND o.status <> 'cancelled' LIMIT 1) AS ad_order,
    (SELECT count(*) FROM events e WHERE e.campaign_id = c.id AND e.type = 'click') AS clicks,
    (SELECT count(*) FROM events e WHERE e.campaign_id = c.id AND e.type = 'click' AND e.ts >= date_trunc('day', now() AT TIME ZONE t.timezone) AT TIME ZONE t.timezone) AS clicks_today,
    (SELECT count(*) FROM events e WHERE e.campaign_id = c.id AND e.type = 'impression') AS impressions,
    (SELECT coalesce(jsonb_agg(jsonb_build_object('creative_id', r.id, 'name', r.name, 'weight', cc.weight, 'approved', r.approved_version_id IS NOT NULL,
        'starts_on', cc.starts_on, 'ends_on', cc.ends_on, 'weekdays', cc.weekdays, 'day_parts', cc.day_parts, 'targets', cc.targets) ORDER BY cc.position, r.id), '[]')
       FROM campaign_creatives cc JOIN creatives r ON r.id = cc.creative_id WHERE cc.campaign_id = c.id) AS creatives,
    (SELECT coalesce(jsonb_agg(jsonb_build_object('type', g.type, 'target', g.target, 'kpi_daily', g.kpi_daily, 'name', coalesce(l.name, n.name, a.name), 'network_id', (SELECT x.network_id FROM locations x WHERE x.id = a.location_id AND a.deleted_at IS NULL)) ORDER BY g.type, g.target), '[]')
       FROM campaign_targets g LEFT JOIN locations l ON g.type = 'location' AND l.id::text = g.target LEFT JOIN networks n ON g.type = 'network' AND n.id::text = g.target
              LEFT JOIN access_points a ON g.type = 'ap' AND a.id::text = g.target
      WHERE g.campaign_id = c.id) AS targets, ${PLANS} AS plans
  FROM campaigns c JOIN tenants t ON t.id = c.tenant_id LEFT JOIN users u ON u.id = c.brand_user_id LEFT JOIN ad_customers k ON k.id = c.customer_id`;
/** Chủ địa điểm không biết ai đặt quảng cáo; đơn chỉ hiện với người xem được đơn đó. */
const seenBy = (me: Actor) => ({ customer_id, customer_name, ad_order, ...c }: Row): Row => ({
  ...c, ...(me.role === 'location_owner' ? {} : { customer_id, customer_name }),
  ad_order: me.permissions.includes('order:read') && !(me.role === 'brand' && ad_order?.status === 'draft') ? ad_order : null,
});

@Controller('api/v1/campaigns')
export class CampaignController {
  private async load(tx: Tx, id: string): Promise<Row> {
    const c = await tx.one('SELECT * FROM campaigns WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
    if (!c) throw notFound('chiến dịch');
    return c;
  }
  private async saveLinks(tx: Tx, tenantId: string, id: string, b: CampaignBody) {
    const bad = (field: string, message: string) => new Problem(422, 'VALIDATION', message, [{ field, message }]);
    if (b.brand_user_id && !await tx.one(`SELECT 1 FROM users WHERE id = $1 AND role = 'brand'`, [b.brand_user_id])) throw bad('brand_user_id', 'Hãy chọn tài khoản vai trò Nhà quảng cáo');
    if (hasPixel(b) && !await tx.one('SELECT 1 FROM privacy_policies WHERE tenant_id = $1 LIMIT 1', [tenantId])) throw bad('pixel_partner', 'Pixel gửi dữ liệu của khách cho đối tác. Hãy nhập chính sách dữ liệu ở mục Cấu hình trước.');
    const ids = [...new Set(b.creatives.map((c) => c.creative_id))];
    const found = (await tx.one('SELECT count(*) AS n FROM creatives WHERE id = ANY($1)', [ids]))!.n;
    if (ids.length !== b.creatives.length || found !== ids.length) throw bad('creatives', 'Danh sách trang quảng cáo bị trùng hoặc không còn');
    for (const [field, g] of [...b.targets.map((g) => ['targets', g] as const), ...b.creatives.flatMap((c) => c.targets.map((g) => ['creatives', g] as const))]) {
      const ok = g.type === 'category' ? g.target in CATEGORIES : g.type === 'ward' ? true
        : z.uuid().safeParse(g.target).success && await tx.one(`SELECT 1 FROM ${{ location: 'locations', network: 'networks', ap: 'access_points' }[g.type as 'ap']} WHERE id = $1 AND deleted_at IS NULL`, [g.target]);
      if (!ok) throw bad(field, 'Có nơi áp dụng không còn tồn tại');
    }
    for (const r of leavesOf(b.audience)) if (r.field === 'segment' && !(z.uuid().safeParse(r.value).success && await tx.one('SELECT 1 FROM segments WHERE id = $1 FOR SHARE', [r.value]))) throw bad('audience', 'Nhóm khách đã chọn không còn');
    await tx.count('DELETE FROM campaign_creatives WHERE campaign_id = $1', [id]);
    await tx.count('DELETE FROM campaign_targets WHERE campaign_id = $1', [id]);
    await tx.count(`INSERT INTO campaign_creatives (tenant_id, campaign_id, ${CONTENT}) SELECT $1, $2, ${CONTENT}
      FROM jsonb_to_recordset($3::jsonb) AS x(creative_id uuid, weight int, position int, starts_on date, ends_on date, weekdays int[], day_parts jsonb, targets jsonb)`, [tenantId, id, JSON.stringify(b.creatives.map((c, position) => ({ ...c, position })))]);
    await tx.count(`INSERT INTO campaign_targets (tenant_id, campaign_id, type, target, kpi_daily) SELECT $1, $2, type, target, kpi_daily FROM jsonb_to_recordset($3::jsonb) AS x(type text, target text, kpi_daily int)
      ON CONFLICT (campaign_id, type, target) DO NOTHING`, [tenantId, id, JSON.stringify(b.targets)]);
    // Chọn thẳng AP thì giờ và mục tiêu đặt ở network của AP đó.
    const viaAp = await tx.rows('SELECT DISTINCT l.network_id FROM access_points a JOIN locations l ON l.id = a.location_id WHERE a.id = ANY($1::uuid[])', [b.targets.filter((g) => g.type === 'ap').map((g) => g.target)]);
    await savePlans(tx, tenantId, { id, starts_on: b.starts_on, ends_on: b.ends_on, networks: [...b.targets.filter((g) => g.type === 'network').map((g) => g.target), ...viaAp.map((x) => x.network_id)] }, b.networks);
  }
  private async checkRunnable(tx: Tx, id: string) {
    const c = (await tx.one(
      `SELECT c.ends_on < (now() AT TIME ZONE t.timezone)::date AS over,
              (SELECT count(*) FROM campaign_creatives cc JOIN creatives r ON r.id = cc.creative_id WHERE cc.campaign_id = c.id AND (r.approved_version_id IS NULL OR r.status = 'archived')) AS unapproved
         FROM campaigns c JOIN tenants t ON t.id = c.tenant_id WHERE c.id = $1`, [id]))!;
    if (c.unapproved) throw new Problem(409, 'CREATIVE_NOT_APPROVED', 'Có trang quảng cáo chưa được duyệt hoặc đã lưu trữ');
    if (c.over) throw new Problem(422, 'CAMPAIGN_INVALID_SCHEDULE', 'Chiến dịch đã qua ngày kết thúc, hãy sửa lịch trước');
  }

  @Need('campaign:read') @Get()
  list(@Me() me: Actor, @Query(valid(query)) q: z.infer<typeof query>) {
    return inTenant(me, async (tx) => {
      const rows = await tx.rows(
        `SELECT * FROM (${SELECT} WHERE c.deleted_at IS NULL AND (c.name ILIKE $1 OR ($6 AND k.name ILIKE $1)) AND ($7::uuid IS NULL OR c.customer_id = $7) AND ($2::uuid IS NULL OR c.id < $2) AND ($3::uuid IS NULL OR c.brand_user_id = $3)) x
          WHERE ($4::text IS NULL OR state = $4) ORDER BY id DESC LIMIT $5`,
        [like(q.q), q.cursor ?? null, me.role === 'brand' ? me.userId : null, q.status ?? null, q.limit + 1, me.role !== 'location_owner', me.role === 'location_owner' ? null : q.customer_id ?? null]);
      const p = page(rows.map(seenBy(me)), q.limit);
      if (me.role !== 'location_owner' && !q.location_id) return p;
      // Chủ địa điểm chỉ thấy chiến dịch áp dụng cho địa điểm của mình; lọc theo địa điểm cũng dùng đúng quy tắc của cổng khách.
      const places = await tx.rows<any>(
        `${PLACES} WHERE ($1::uuid IS NULL OR l.owner_user_id = $1) AND ($2::uuid IS NULL OR l.id = $2) AND l.deleted_at IS NULL`, [ownerOf(me), q.location_id ?? null]);
      return { ...p, data: p.data.filter((c) => places.some((l) => appliesTo(c as any, l))) };
    });
  }

  @Need('campaign:write') @Post()
  create(@Me() me: Actor, @Body(valid(body)) b: CampaignBody) {
    return inTenant(me, async (tx, tenantId) => {
      const id = uuid7();
      const customer = await checkCustomer(tx, id, b.customer_id ?? null);
      b.brand_user_id ??= customer?.brand_user_id ?? null;
      const n = COLUMNS.length;
      const c = await tx.one(`INSERT INTO campaigns (${COLUMNS.join(', ')}, id, tenant_id, created_by, updated_by) VALUES (${COLUMNS.map((_, i) => `$${i + 1}`).join(',')},$${n + 1},$${n + 2},$${n + 3},$${n + 3}) RETURNING *`,
        [...values(b), id, tenantId, me.userId]);
      await this.saveLinks(tx, tenantId, c!.id, b);
      await audit(tx, me, 'create', 'campaign', c!.id, null, { ...c, creatives: b.creatives, targets: b.targets, networks: b.networks });
      return c;
    });
  }

  @Need('campaign:write') @Patch(':id')
  update(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(body)) b: CampaignBody) {
    return thenRefreshPortal(inTenant(me, async (tx, tenantId) => {
      const before = await this.load(tx, id);
      if (b.customer_id === undefined) b.customer_id = before.customer_id;
      else await checkCustomer(tx, id, b.customer_id);
      const old = (await tx.rows('SELECT creative_id FROM campaign_creatives WHERE campaign_id = $1', [id])).map((x) => x.creative_id);
      const same = before.split !== 'rotate' && old.length === b.creatives.length && b.creatives.every((x) => old.includes(x.creative_id));
      const since = b.split === 'rotate' ? null : same ? before.split_since : before.status === 'active' ? new Date() : null;
      const c = await tx.one(`UPDATE campaigns SET ${COLUMNS.map((k, i) => `${k}=$${i + 1}`).join(', ')}, updated_at=now(), updated_by=$${COLUMNS.length + 1}, split_since=$${COLUMNS.length + 2} WHERE id=$${COLUMNS.length + 3} RETURNING *`, [...values(b), me.userId, since, id]);
      await this.saveLinks(tx, tenantId, id, b);
      if (c!.status === 'active') await this.checkRunnable(tx, id);
      await audit(tx, me, 'update', 'campaign', id, before, { ...c, creatives: b.creatives, targets: b.targets, networks: b.networks });
      return c;
    }));
  }

  private move(me: Actor, id: string, action: string, from: string[], to: string) {
    return thenRefreshPortal(inTenant(me, async (tx) => {
      const before = await this.load(tx, id);
      if (!from.includes(before.status)) throw new Problem(409, 'BAD_STATE', 'Chiến dịch không ở trạng thái cho phép thao tác này');
      if (to === 'active') await this.checkRunnable(tx, id);
      const c = await tx.one(`UPDATE campaigns SET status=$2, updated_at=now(), updated_by=$3,
        split_since = CASE WHEN $2 = 'active' AND split <> 'rotate' THEN coalesce(split_since, now()) ELSE split_since END WHERE id=$1 RETURNING *`, [id, to, me.userId]);
      await audit(tx, me, action, 'campaign', id, before, c);
      return c;
    }));
  }
  /** Làm một việc với nhiều chiến dịch. Chiến dịch nào không làm được thì báo lý do, các chiến dịch khác vẫn làm. */
  @Need('campaign:write') @Post('bulk') @HttpCode(200)
  async bulk(@Me() me: Actor, @Body(valid(bulkBody)) b: z.infer<typeof bulkBody>) {
    let done = 0;
    const failed: { name: string; reason: string }[] = [];
    for (const id of new Set(b.ids)) {
      try {
        if (b.action === 'extend') await this.extend(me, id, b.ends_on!);
        else await (b.action === 'start' ? this.start(me, id) : this.pause(me, id));
        done++;
      } catch (e) {
        if (!(e instanceof Problem)) throw e;
        const c = await inTenant(me, (tx) => tx.one('SELECT name FROM campaigns WHERE id = $1', [id]));
        failed.push({ name: c?.name ?? 'Chiến dịch đã xóa', reason: e.message });
      }
    }
    return { done, failed };
  }
  private extend(me: Actor, id: string, endsOn: string) {
    return thenRefreshPortal(inTenant(me, async (tx) => {
      const before = await this.load(tx, id);
      const { today } = (await tx.one(`SELECT to_char(now() AT TIME ZONE timezone, 'YYYY-MM-DD') AS today FROM tenants WHERE id = $1`, [before.tenant_id]))!;
      if (endsOn < before.starts_on || endsOn < today) throw new Problem(422, 'CAMPAIGN_INVALID_SCHEDULE', 'Ngày kết thúc đã qua hoặc trước ngày bắt đầu');
      const c = await tx.one('UPDATE campaigns SET ends_on = $2, updated_at = now(), updated_by = $3 WHERE id = $1 RETURNING *', [id, endsOn, me.userId]);
      await audit(tx, me, 'update', 'campaign', id, before, c);
      return c;
    }));
  }
  @Need('campaign:write') @Post(':id/start') @HttpCode(200)
  start(@Me() me: Actor, @Param('id', uuidParam) id: string) { return this.move(me, id, 'start', ['draft', 'paused', 'completed'], 'active'); }
  @Need('campaign:write') @Post(':id/pause') @HttpCode(200)
  pause(@Me() me: Actor, @Param('id', uuidParam) id: string) { return this.move(me, id, 'pause', ['active'], 'paused'); }

  /** Chiến dịch mà người này được xem. */
  private async see(tx: Tx, me: Actor, id: string) {
    const c = await tx.one(`${SELECT} WHERE c.id = $1 AND c.deleted_at IS NULL AND ($2::uuid IS NULL OR c.brand_user_id = $2)`, [id, me.role === 'brand' ? me.userId : null]);
    if (!c) throw notFound('chiến dịch');
    if (me.role === 'location_owner') {
      const places = await tx.rows<any>(`${PLACES} WHERE l.owner_user_id = $1 AND l.deleted_at IS NULL`, [me.userId]);
      if (!places.some((l) => appliesTo(c as any, l))) throw notFound('chiến dịch');
    }
    return c;
  }
  @Need('campaign:read') @Get(':id')
  get(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    return inTenant(me, async (tx) => seenBy(me)(await this.see(tx, me, id)));
  }

  /** Vì sao khách chưa thấy chiến dịch này, theo đúng quy tắc của cổng khách. */
  @Need('campaign:read') @Get(':id/why')
  why(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    return inTenant(me, async (tx, tenantId) => whyNotShown(tx, me, tenantId, await this.see(tx, me, id)));
  }

  /** So sánh các trang trong thử nghiệm A/B, tính theo thiết bị. */
  @Need('campaign:read') @Get(':id/experiment')
  experiment(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    return inTenant(me, async (tx) => {
      const c = me.role === 'location_owner' ? undefined : await tx.one(
        'SELECT split, split_since FROM campaigns WHERE id = $1 AND deleted_at IS NULL AND ($2::uuid IS NULL OR brand_user_id = $2)', [id, me.role === 'brand' ? me.userId : null]);
      if (!c) throw notFound('chiến dịch');
      if (c.split === 'rotate') throw new Problem(409, 'BAD_STATE', 'Chiến dịch này không chạy thử nghiệm A/B');
      return { split: c.split, since: c.split_since, ...summarise(c.split, await tallies(tx, [id])) };
    });
  }

  /** Kết thúc thử nghiệm: chỉ giữ trang được chọn, chiến dịch vẫn chạy tiếp. */
  @Need('campaign:write') @Post(':id/winner') @HttpCode(200)
  winner(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(winnerBody)) b: z.infer<typeof winnerBody>) {
    return thenRefreshPortal(inTenant(me, async (tx) => {
      const before = await this.load(tx, id);
      if (before.split === 'rotate') throw new Problem(409, 'BAD_STATE', 'Chiến dịch này không chạy thử nghiệm A/B');
      const rows = await tallies(tx, [id]);
      if (!rows.some((r) => r.creative_id === b.creative_id)) throw notFound('trang quảng cáo');
      await tx.count('DELETE FROM campaign_creatives WHERE campaign_id = $1 AND creative_id <> $2', [id, b.creative_id]);
      const c = await tx.one(`UPDATE campaigns SET split = 'rotate', split_since = NULL, updated_at = now(), updated_by = $2 WHERE id = $1 RETURNING *`, [id, me.userId]);
      await audit(tx, me, 'pick_winner', 'campaign', id, before, { ...c, creative_id: b.creative_id, results: summarise(before.split, rows).variants });
      return c;
    }));
  }

  /** Đổi riêng mức ưu tiên, dùng ở danh sách chiến dịch của một địa điểm (FR-LOC-06). */
  @Need('campaign:write') @Patch(':id/priority')
  priority(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(priorityBody)) b: z.infer<typeof priorityBody>) {
    return thenRefreshPortal(inTenant(me, async (tx) => {
      const before = await this.load(tx, id);
      const c = await tx.one('UPDATE campaigns SET priority = $2, updated_at = now(), updated_by = $3 WHERE id = $1 RETURNING *', [id, b.priority, me.userId]);
      await audit(tx, me, 'update', 'campaign', id, before, c);
      return c;
    }));
  }

  @Need('campaign:write') @Post(':id/clone')
  clone(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    return inTenant(me, async (tx, tenantId) => {
      const src = await this.load(tx, id);
      const c = await tx.one(
        `INSERT INTO campaigns (${COLUMNS.join(', ')}, id, tenant_id, created_by, updated_by)
         SELECT left(name || ' (bản sao)', 200), ${COLUMNS.slice(1).join(', ')}, $2, tenant_id, $3, $3 FROM campaigns WHERE id = $1 RETURNING *`, [id, uuid7(), me.userId]);
      await tx.count(`INSERT INTO campaign_creatives (tenant_id, campaign_id, ${CONTENT}) SELECT tenant_id, $2, ${CONTENT} FROM campaign_creatives WHERE campaign_id = $1`, [id, c!.id]);
      await tx.count('INSERT INTO campaign_targets SELECT tenant_id, $2, type, target, kpi_daily FROM campaign_targets WHERE campaign_id = $1', [id, c!.id]);
      await tx.count(`INSERT INTO network_campaigns (tenant_id, campaign_id, ${PLAN_COLUMNS.join(', ')}) SELECT tenant_id, $2, ${PLAN_COLUMNS.join(', ')} FROM network_campaigns WHERE campaign_id = $1`, [id, c!.id]);
      await audit(tx, me, 'create', 'campaign', c!.id, null, { ...c, cloned_from: src.name });
      return c;
    });
  }

  @Need('campaign:write') @Delete(':id') @HttpCode(204)
  async remove(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    await thenRefreshPortal(inTenant(me, async (tx) => {
      const c = await this.load(tx, id);
      if (c.status === 'active') throw new Problem(409, 'BAD_STATE', 'Hãy tạm dừng chiến dịch trước khi xóa');
      await tx.count('UPDATE campaigns SET deleted_at = now(), updated_by = $2 WHERE id = $1', [id, me.userId]);
      await audit(tx, me, 'delete', 'campaign', id, c);
    }));
  }
}

/** Chiến dịch đạt KPI tổng thì chuyển sang Hoàn thành. Cổng khách đã tự ngừng hiển thị từ trước nhờ bộ đếm. */
export const completeCampaigns = () => asSystem(async (tx) => {
  const done = await tx.rows(
    `UPDATE campaigns c SET status = 'completed', updated_at = now() WHERE status = 'active' AND kpi_total > 0 AND deleted_at IS NULL
        AND (SELECT count(*) FROM events e WHERE e.campaign_id = c.id AND e.type = 'click') >= kpi_total RETURNING id, tenant_id, name, kpi_total`);
  for (const c of done) {
    await emit(tx, c.tenant_id, 'campaign.capped', { campaign_id: c.id, name: c.name, kpi_total: c.kpi_total });
    await audit(tx, { tenantId: c.tenant_id, name: 'Hệ thống', ip: '', userAgent: '' }, 'complete', 'campaign', c.id, null, { name: c.name, kpi_total: c.kpi_total });
  }
});
