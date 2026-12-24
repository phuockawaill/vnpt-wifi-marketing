// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { newToken, sha256, uuid7 } from './crypto.js';
import { Actor, audit, inTenant, KEY_SCOPES, Me, Need, notFound, Problem, uuidParam, valid } from './http.js';

const MAX = 20;
const body = z.object({
  name: z.string().trim().min(1, 'Hãy nhập tên').max(100),
  scopes: z.array(z.enum(KEY_SCOPES)).min(1, 'Hãy chọn ít nhất một quyền').transform((s) => [...new Set(s)]),
});

@Controller('api/v1/api-keys')
export class ApiKeyController {
  @Need('integration:write') @Get()
  list(@Me() me: Actor) {
    return inTenant(me, async (tx) => ({
      data: await tx.rows('SELECT id, name, hint, scopes, last_used_at, created_at FROM api_keys WHERE revoked_at IS NULL ORDER BY id DESC'), next_cursor: null,
    }));
  }

  /** Khóa chỉ có trong câu trả lời này; hệ thống giữ bản băm nên không xem lại được. */
  @Need('integration:write') @Post()
  create(@Me() me: Actor, @Body(valid(body)) b: z.infer<typeof body>) {
    if (b.scopes.some((s) => !me.permissions.includes(s))) throw new Problem(403, 'FORBIDDEN', 'Khóa chỉ được cấp những quyền mà bạn đang có');
    return inTenant(me, async (tx, tenantId) => {
      if ((await tx.one('SELECT count(*) AS n FROM api_keys WHERE revoked_at IS NULL'))!.n >= MAX) throw new Problem(409, 'LIMIT', `Mỗi đơn vị có tối đa ${MAX} khóa. Hãy thu hồi khóa không dùng nữa.`);
      const key = `wm_${newToken()}`;
      const k = (await tx.one(
        'INSERT INTO api_keys (id, tenant_id, name, key_hash, hint, scopes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, name, hint, scopes, created_at',
        [uuid7(), tenantId, b.name, sha256(key), key.slice(-4), b.scopes, me.userId]))!;
      await audit(tx, me, 'create', 'api_key', k.id, null, k);
      return { ...k, key };
    });
  }

  @Need('integration:write') @Post(':id/revoke') @HttpCode(204)
  async revoke(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    await inTenant(me, async (tx) => {
      const k = await tx.one('UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING name, hint', [id]);
      if (!k) throw notFound('khóa API');
      await audit(tx, me, 'revoke', 'api_key', id, k);
    });
  }
}
