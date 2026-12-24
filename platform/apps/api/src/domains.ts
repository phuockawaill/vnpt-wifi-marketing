// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Get, HttpCode, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { callDevice } from './adapters/device-http.js';
import { config } from './config.js';
import { domainKey } from './crypto.js';
import { asSystem, Row } from './db.js';
import { Actor, audit, inTenant, Me, Need, Problem, Public, RateLimit, valid } from './http.js';
import { portalCache, thenRefreshPortal } from './portal-cache.js';
import { settingsOf } from './settings.js';

const HOME = new URL(config.PUBLIC_URL).hostname;
const domain = z.string().trim().toLowerCase().max(200).regex(/^$|^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/, 'Tên miền chỉ gồm chữ thường, số, dấu gạch ngang và dấu chấm, ví dụ wifi.congty.vn')
  .refine((d) => d !== HOME, 'Đây là tên miền chung của phần mềm, hãy nhập tên miền của bạn');
const body = z.object({ domain });
/** Chỉ đúng phần mềm này mới trả lời được mã của một tên miền, nên biết chắc tên miền đã trỏ về đây. */
const proof = (host: string) => createHmac('sha256', domainKey).update(host).digest('hex');
const PATH = '/.well-known/wifi-marketing';

/** Địa chỉ gốc của cổng khách: tên miền riêng nếu đã kiểm tra, không thì địa chỉ chung. */
export const baseOf = (n: Row) => (n.domain ? `https://${n.domain}` : config.PUBLIC_URL);

async function probe(name: string): Promise<string> {
  try {
    const r = await callDevice(`https://${name}${PATH}`, { signal: AbortSignal.timeout(20_000) });
    return r.status === 200 && r.body?.proof === proof(name) ? '' : 'Tên miền có mở được nhưng chưa trỏ về phần mềm này';
  } catch (e) {
    return `Chưa mở được https://${name}: ${(e as Error).message}`;
  }
}

/** Kiểm tra lại mỗi giờ. Hỏng thì báo ở mục Cần chú ý, không tự đổi địa chỉ vì thiết bị WiFi vẫn đang trỏ tới tên miền này. */
export async function recheckDomains() {
  for (const t of await asSystem((tx) => tx.rows('SELECT id, domain FROM tenants WHERE domain_ok_at IS NOT NULL AND deleted_at IS NULL'))) {
    const error = await probe(t.domain);
    await asSystem((tx) => tx.count('UPDATE tenants SET domain_error = $3 WHERE id = $1 AND domain = $2', [t.id, t.domain, error]));
  }
}

@Controller('api/v1/settings/domain')
export class DomainController {
  @Need('settings:read') @Get()
  get(@Me() me: Actor) {
    return inTenant(me, async (tx, id) => {
      const t = (await tx.one('SELECT domain, domain_ok_at, domain_error FROM tenants WHERE id = $1', [id]))!;
      return { ...t, home: HOME, render: !!process.env.RENDER };
    });
  }
  @Need('settings:write') @Put()
  put(@Me() me: Actor, @Body(valid(body)) b: z.infer<typeof body>) {
    return thenRefreshPortal(inTenant(me, async (tx, id) => {
      const before = (await tx.one('SELECT domain, domain_ok_at FROM tenants WHERE id = $1 FOR UPDATE', [id]))!;
      if ((before.domain ?? '') !== b.domain) {
        await tx.count(`UPDATE tenants SET domain = nullif($2, ''), domain_ok_at = NULL, domain_error = '', updated_at = now(), updated_by = $3 WHERE id = $1`, [id, b.domain, me.userId]);
        await audit(tx, me, 'update', 'domain', id, { domain: before.domain }, { domain: b.domain });
      }
      return { ok: true };
    }));
  }
  @Need('settings:write') @Post('check') @HttpCode(200)
  async check(@Me() me: Actor) {
    const name = await inTenant(me, async (tx, id) => (await tx.one('SELECT domain FROM tenants WHERE id = $1', [id]))!.domain as string | null);
    if (!name) throw new Problem(409, 'BAD_STATE', 'Hãy lưu tên miền trước');
    const error = await probe(name);
    if (!error && await asSystem((tx) => tx.one('SELECT 1 FROM tenants WHERE domain = $1 AND domain_ok_at IS NOT NULL AND id <> $2', [name, me.tenantId]))) throw new Problem(409, 'DOMAIN_TAKEN', 'Tên miền này đang được một đơn vị khác dùng');
    await thenRefreshPortal(inTenant(me, (tx, id) => tx.count(
      `UPDATE tenants SET domain_error = $3, domain_ok_at = CASE WHEN $3 = '' THEN coalesce(domain_ok_at, now()) ELSE domain_ok_at END WHERE id = $1 AND domain = $2`, [id, name, error])));
    return { ok: !error, message: error || 'Tên miền đã dùng được' };
  }
}

const byDomain = (host: string) => portalCache.get(`d:${host}`, () => asSystem((tx) => tx.one('SELECT id, name, settings, domain_ok_at FROM tenants WHERE domain = $1 AND deleted_at IS NULL ORDER BY domain_ok_at NULLS LAST LIMIT 1', [host])));

@Public()
@Controller()
export class DomainPublicController {
  private readonly perIp = new RateLimit(300, 60_000);
  @Get('.well-known/wifi-marketing')
  proof(@Req() req: Request) { return { proof: proof(req.hostname) }; }

  /** Caddy hỏi trước khi xin chứng chỉ: chỉ xin cho tên miền mà một đơn vị đã khai báo. */
  @Get('tls-allowed')
  async tls(@Query('domain') name: string, @Res() res: Response) {
    res.status(typeof name === 'string' && await byDomain(name.toLowerCase()) ? 200 : 404).end();
  }
  /** Trang đăng nhập mở từ tên miền riêng thì mang tên và logo của đơn vị. */
  @Get('portal/v1/brand')
  async brand(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.perIp.take(req.ip ?? '', res);
    const t = req.hostname === HOME ? null : await byDomain(req.hostname);
    if (!t?.domain_ok_at) return { name: '', logo: null };
    const s = settingsOf(t.settings);
    return { name: s.brand_name || t.name, logo: s.brand_logo };
  }
}
