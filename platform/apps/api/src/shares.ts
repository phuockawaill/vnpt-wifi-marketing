// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { creatorOf } from './assets.js';
import { config } from './config.js';
import { newToken, sha256, uuid7 } from './crypto.js';
import { asSystem, Row, Tx } from './db.js';
import { Actor, audit, inTenant, Me, Need, notFound, Problem, Public, RateLimit, valid } from './http.js';

const DAYS = { creative: 7, campaign: 30 } as const;
const body = z.object({ kind: z.enum(['creative', 'campaign']), id: z.uuid() });
type ShareBody = z.infer<typeof body>;

/** Người tạo liên kết phải tự xem được thứ mình chia sẻ. */
async function target(tx: Tx, me: Actor, b: ShareBody): Promise<{ name: string; version: string | null }> {
  if (b.kind === 'creative') {
    const c = await tx.one('SELECT name, current_version_id FROM creatives WHERE id = $1 AND ($2::uuid IS NULL OR created_by = $2)', [b.id, creatorOf(me)]);
    if (!c) throw notFound('trang quảng cáo');
    return { name: c.name, version: c.current_version_id };
  }
  // Số liệu chiến dịch gồm mọi địa điểm, nên chủ địa điểm không được chia sẻ.
  if (me.role === 'location_owner') throw new Problem(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện việc này');
  const c = await tx.one('SELECT name FROM campaigns WHERE id = $1 AND deleted_at IS NULL AND ($2::uuid IS NULL OR brand_user_id = $2)', [b.id, me.role === 'brand' ? me.userId : null]);
  if (!c) throw notFound('chiến dịch');
  return { name: c.name, version: null };
}

@Controller('api/v1/shares')
export class ShareController {
  @Need('creative:read') @Post()
  create(@Me() me: Actor, @Body(valid(body)) b: ShareBody) {
    return inTenant(me, async (tx, tenantId) => {
      const t = await target(tx, me, b);
      const token = newToken();
      const s = (await tx.one(
        `INSERT INTO share_links (id, tenant_id, kind, target_id, version_id, token_hash, expires_at, created_by)
         VALUES ($1,$2,$3,$4,$5,$6, now() + make_interval(days => $7), $8) RETURNING id, expires_at`,
        [uuid7(), tenantId, b.kind, b.id, t.version, sha256(token), DAYS[b.kind], me.userId]))!;
      await audit(tx, me, 'share', b.kind, b.id, null, { name: t.name, expires_at: s.expires_at });
      return { url: `${config.PUBLIC_URL}/s/${token}`, expires_at: s.expires_at };
    });
  }
  @Need('creative:read') @Post('revoke') @HttpCode(200)
  revoke(@Me() me: Actor, @Body(valid(body)) b: ShareBody) {
    return inTenant(me, async (tx) => {
      const t = await target(tx, me, b);
      const count = await tx.count('UPDATE share_links SET revoked_at = now() WHERE kind = $1 AND target_id = $2 AND revoked_at IS NULL AND expires_at > now()', [b.kind, b.id]);
      if (count) await audit(tx, me, 'unshare', b.kind, b.id, null, { name: t.name, count });
      return { count };
    });
  }
}

@Public()
@Controller()
export class SharedController {
  private readonly perIp = new RateLimit(120, 60_000);

  @Get('s/:token')
  page(@Res() res: Response) {
    res.setHeader('X-Robots-Tag', 'noindex');
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(`<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>WiFi Marketing</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="/static/portal.css">
<script src="/static/noel.js?v=2"></script>
</head>
<body>
<main id="creative"></main>
<script src="/static/render.js"></script>
<script src="/static/share.js"></script>
</body>
</html>`);
  }

  @Get('portal/v1/shared/:token')
  async read(@Param('token') token: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.perIp.take(req.ip ?? '', res);
    return asSystem(async (tx) => {
      const s = await tx.one(
        `SELECT s.*, t.timezone, t.name AS tenant_name FROM share_links s JOIN tenants t ON t.id = s.tenant_id
          WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND t.status = 'active' AND t.deleted_at IS NULL`, [sha256(token)]);
      if (!s) throw new Problem(404, 'SHARE_EXPIRED', 'Liên kết đã hết hạn hoặc bị thu hồi');
      const head = { kind: s.kind, tenant_name: s.tenant_name, expires_at: s.expires_at };
      return { ...head, ...(s.kind === 'creative' ? await sharedCreative(tx, s) : await sharedCampaign(tx, s)) };
    });
  }
}

const sharedCreative = async (tx: Tx, s: Row) => (await tx.one(
  'SELECT c.name, v.document FROM creative_versions v JOIN creatives c ON c.id = v.creative_id WHERE v.id = $1 AND v.tenant_id = $2', [s.version_id, s.tenant_id]))!;

/** Chỉ số liệu tổng hợp: không tên khách, không mã thiết bị, không địa điểm. */
async function sharedCampaign(tx: Tx, s: Row) {
  const c = await tx.one('SELECT name, starts_on, ends_on, kpi_total FROM campaigns WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [s.target_id, s.tenant_id]);
  if (!c) throw new Problem(404, 'SHARE_EXPIRED', 'Chiến dịch này không còn');
  const p = [s.target_id, s.tenant_id];
  return {
    ...c,
    ...await tx.one(
      `SELECT count(*) FILTER (WHERE type = 'impression') AS views, count(*) FILTER (WHERE type = 'click') AS clicks, count(DISTINCT device_hash) FILTER (WHERE type = 'impression') AS devices
         FROM events WHERE campaign_id = $1 AND tenant_id = $2`, p),
    days: await tx.rows(
      `SELECT to_char(ts AT TIME ZONE $3, 'YYYY-MM-DD') AS day, count(*) FILTER (WHERE type = 'impression') AS views, count(*) FILTER (WHERE type = 'click') AS clicks
         FROM events WHERE campaign_id = $1 AND tenant_id = $2 AND type IN ('impression', 'click') GROUP BY 1 ORDER BY 1 DESC LIMIT 60`, [...p, s.timezone]),
  };
}
