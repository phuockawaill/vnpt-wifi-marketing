// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Controller, Get } from '@nestjs/common';
import { Actor, inTenant, Me, Need } from './http.js';
import { goalsReached } from './network-campaigns.js';
import { FAILURES_TO_WARN } from './state.js';
import { ownerOf } from './locations.js';

interface Item { kind: 'creative' | 'campaign' | 'incident' | 'license' | 'network' | 'domain'; text: string; to: string }

/** Những việc cần người dùng để ý, tính ngay lúc mở trang nên luôn đúng hiện trạng và tự hết khi đã xử lý. */
@Controller('api/v1')
export class AttentionController {
  /** Các bước để một đơn vị mới chạy được quảng cáo đầu tiên. */
  @Need('network:write') @Get('setup')
  setup(@Me() me: Actor) {
    return inTenant(me, (tx) => tx.one(
      `SELECT EXISTS (SELECT 1 FROM networks WHERE deleted_at IS NULL) AS network,
              EXISTS (SELECT 1 FROM locations WHERE deleted_at IS NULL) AS location,
              EXISTS (SELECT 1 FROM access_points WHERE deleted_at IS NULL) AS ap,
              EXISTS (SELECT 1 FROM creatives WHERE approved_version_id IS NOT NULL AND status <> 'archived') AS creative,
              EXISTS (SELECT 1 FROM campaigns WHERE deleted_at IS NULL AND status IN ('active', 'completed')) AS campaign,
              EXISTS (SELECT 1 FROM events WHERE type = 'auth_success') AS guest`));
  }

  @Need('self') @Get('attention')
  list(@Me() me: Actor): Promise<{ data: Item[] }> {
    const can = (p: string) => me.permissions.includes(p);
    return inTenant(me, async (tx, tenantId) => {
      const out: Item[] = [];
      const push = (kind: Item['kind'], to: string, n: number, text: string) => { if (n) out.push({ kind, to, text }); };
      if (can('license:read')) {
        const l = await tx.one(`SELECT l.expires_on - (now() AT TIME ZONE t.timezone)::date AS days FROM licenses l JOIN tenants t ON t.id = l.tenant_id WHERE l.tenant_id = $1`, [tenantId]);
        if (l && l.days <= 30) out.push({ kind: 'license', to: '/', text: l.days < 0 ? 'License đã hết hạn' : l.days === 0 ? 'License hết hạn hôm nay' : `License còn ${l.days} ngày` });
      }
      if (can('creative:approve')) {
        const { n } = (await tx.one(`SELECT count(*) AS n FROM creatives WHERE status = 'pending'`))!;
        push('creative', '/creatives?status=pending', n, `${n} trang quảng cáo chờ duyệt`);
      } else {
        const { n } = (await tx.one(`SELECT count(*) AS n FROM creatives WHERE status = 'rejected' AND created_by = $1`, [me.userId]))!;
        push('creative', '/creatives?status=rejected', n, `${n} trang quảng cáo của bạn bị từ chối, cần sửa`);
      }
      if (can('campaign:write')) {
        const c = (await tx.one(
          `SELECT count(*) FILTER (WHERE c.status = 'completed' AND c.updated_at > now() - interval '7 days') AS done,
                  count(*) FILTER (WHERE c.status = 'active' AND c.ends_on - (now() AT TIME ZONE t.timezone)::date BETWEEN 0 AND 3) AS ending
             FROM campaigns c JOIN tenants t ON t.id = c.tenant_id WHERE c.deleted_at IS NULL`))!;
        push('campaign', '/campaigns?status=completed', c.done, `${c.done} chiến dịch đạt chỉ tiêu trong 7 ngày qua`);
        push('campaign', '/campaigns?status=running', c.ending, `${c.ending} chiến dịch kết thúc trong 3 ngày tới`);
        const goals = await goalsReached(tx);
        push('campaign', '/campaigns?status=running', goals.length, goals.length === 1 ? `"${goals[0]!.name}" đã đạt mục tiêu ở ${goals[0]!.network}` : `${goals.length} mục tiêu chiến dịch ở Wifi Network đã đạt`);
      }
      if (can('settings:write')) {
        const t = await tx.one(`SELECT domain FROM tenants WHERE id = $1 AND domain_ok_at IS NOT NULL AND domain_error <> ''`, [tenantId]);
        if (t) push('domain', '/settings', 1, `Tên miền ${t.domain} không mở được`);
      }
      if (can('network:write')) {
        const { n } = (await tx.one(`SELECT count(*) AS n FROM networks n WHERE deleted_at IS NULL AND check_failures >= $1
            AND NOT ($2 AND EXISTS (SELECT 1 FROM incidents i WHERE i.network_id = n.id AND i.kind = 'network'))`, [FAILURES_TO_WARN, can('location:read')]))!;
        push('network', '/networks', n, `${n} Wifi Network mất kết nối tới thiết bị điều khiển`);
      }
      if (can('location:read')) {
        const { n } = (await tx.one(`SELECT count(*) AS n FROM incidents WHERE status <> 'done' AND ($1::uuid IS NULL OR location_id IN (SELECT id FROM locations WHERE owner_user_id = $1))`, [ownerOf(me)]))!;
        push('incident', '/incidents', n, `${n} sự cố điểm phát chưa xử lý xong`);
      }
      return { data: out };
    });
  }
}
