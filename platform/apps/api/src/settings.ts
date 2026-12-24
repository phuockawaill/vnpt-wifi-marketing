// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Get, Put } from '@nestjs/common';
import { z } from 'zod';
import { Row } from './db.js';
import { Actor, audit, inTenant, Me, Need, Problem, valid } from './http.js';
import { CHANNELS } from './messaging.js';
import { thenRefreshPortal } from './portal-cache.js';
import { SOCIAL_CHANNELS } from './social-providers.js';

const provider = z.enum(['off', ...CHANNELS.map((c) => c.id)]).default('off');
const social = z.enum(['off', ...SOCIAL_CHANNELS.map((c) => c.id)]).default('off');
/** Cấu hình riêng của từng tenant, nằm trong tenants.settings. */
export const tenantSettings = z.object({
  otp_sms: provider,
  otp_zalo: provider,
  social_google: social,
  social_facebook: social,
  social_zalo: social,
  /** Số tháng giữ hồ sơ khách không quay lại (FR-CRM-07). */
  retention_months: z.number().int().min(1).max(120).default(24),
  privacy_contact: z.string().trim().max(200).default(''),
  /** Nơi nhận thư khi có sự cố điểm phát mới. Để trống là không gửi. */
  incident_email: z.union([z.literal(''), z.email('Email không hợp lệ')]).default(''),
});
const brandBody = z.object({
  brand_name: z.string().trim().max(100).default(''),
  brand_logo: z.uuid().nullable().default(null),
  brand_accent: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Màu phải có dạng #RRGGBB').default('#1757ac'),
});
const allSettings = tenantSettings.extend(brandBody.shape);
export type TenantSettings = z.infer<typeof allSettings>;
const body = tenantSettings.extend({ policy: z.string().trim().max(20_000).default('') });

@Controller('api/v1/settings')
export class SettingsController {
  @Need('settings:read', 'care:write') @Get()
  get(@Me() me: Actor) {
    return inTenant(me, async (tx, id) => {
      const t = (await tx.one('SELECT settings FROM tenants WHERE id = $1', [id]))!;
      const p = await tx.one('SELECT version, body, created_at FROM privacy_policies WHERE tenant_id = $1 ORDER BY version DESC LIMIT 1', [id]);
      return { ...allSettings.parse(t.settings), policy: p?.body ?? '', policy_version: p?.version ?? null, policy_at: p?.created_at ?? null, channels: CHANNELS.map(({ id, name }) => ({ id, name })), social_channels: SOCIAL_CHANNELS.map(({ id, name }) => ({ id, name })) };
    });
  }

  @Need('settings:write') @Put('brand')
  brand(@Me() me: Actor, @Body(valid(brandBody)) b: z.infer<typeof brandBody>) {
    return thenRefreshPortal(inTenant(me, async (tx, id) => {
      if (b.brand_logo && !await tx.one(`SELECT 1 FROM assets WHERE id = $1 AND kind = 'image' AND deleted_at IS NULL`, [b.brand_logo])) {
        throw new Problem(422, 'VALIDATION', 'Dữ liệu chưa hợp lệ', [{ field: 'brand_logo', message: 'Ảnh này không còn, hãy chọn ảnh khác' }]);
      }
      const before = (await tx.one('SELECT settings FROM tenants WHERE id = $1 FOR UPDATE', [id]))!;
      await tx.count('UPDATE tenants SET settings = settings || $2::jsonb, updated_at = now(), updated_by = $3 WHERE id = $1', [id, JSON.stringify(b), me.userId]);
      await audit(tx, me, 'update', 'brand', id, brandBody.parse(before.settings), b);
      return { ok: true };
    }));
  }

  @Need('settings:write') @Put()
  put(@Me() me: Actor, @Body(valid(body)) { policy, ...settings }: z.infer<typeof body>) {
    return thenRefreshPortal(inTenant(me, async (tx, id) => {
      const before = (await tx.one('SELECT settings FROM tenants WHERE id = $1 FOR UPDATE', [id]))!;
      await tx.count('UPDATE tenants SET settings = $2, updated_at = now(), updated_by = $3 WHERE id = $1', [id, { ...before.settings, ...settings }, me.userId]);
      // Bản cũ giữ nguyên để biết khách đã đồng ý với nội dung nào.
      const last = await tx.one('SELECT version, body FROM privacy_policies WHERE tenant_id = $1 ORDER BY version DESC LIMIT 1', [id]);
      const changed = !!policy && policy !== last?.body;
      const version = (last?.version ?? 0) + (changed ? 1 : 0);
      if (changed) await tx.count('INSERT INTO privacy_policies (tenant_id, version, body, created_by) VALUES ($1,$2,$3,$4)', [id, version, policy, me.userId]);
      await audit(tx, me, 'update', 'settings', id, { ...before.settings, policy_version: last?.version }, { ...settings, policy_version: version || undefined });
      return { ok: true };
    }));
  }
}
export const settingsOf = (raw: Row): TenantSettings => allSettings.parse(raw ?? {});
