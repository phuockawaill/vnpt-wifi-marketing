// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { Area, BUILTIN, Levels, MODULES } from './access.js';
import { uuid7 } from './crypto.js';
import { asSystem, Tx } from './db.js';
import { Actor, audit, Me, Need, notFound, Problem, uuidParam, valid } from './http.js';

const body = z.object({
  name: z.string().trim().min(1, 'Hãy nhập tên').max(100),
  area: z.enum(['system', 'unit']),
  levels: z.record(z.string(), z.enum(['view', 'edit'])),
});
type Body_ = z.infer<typeof body>;

/** Chỉ giữ mục và mức có thật của khu đó. */
function check(me: Actor, b: Body_): Body_ {
  if (b.area === 'system' && me.tenantId) throw new Problem(403, 'FORBIDDEN', 'Nhóm quyền hệ thống chỉ tạo được ở khu Quản trị hệ thống');
  const levels: Levels = {};
  for (const m of MODULES[b.area]) { const level = b.levels[m.id]; if (level && m[level]) levels[m.id] = level; }
  if (!Object.keys(levels).length) throw new Problem(422, 'VALIDATION', 'Dữ liệu chưa hợp lệ', [{ field: 'levels', message: 'Hãy chọn ít nhất một quyền' }]);
  return { ...b, levels };
}

@Controller('api/v1/access-groups')
export class AccessGroupController {
  private async load(tx: Tx, me: Actor, id: string) {
    const g = await tx.one('SELECT * FROM access_groups WHERE id = $1 AND tenant_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE', [id, me.tenantId]);
    if (!g) throw notFound('nhóm quyền');
    return g;
  }

  @Need('user:read') @Get()
  list(@Me() me: Actor) {
    const areas: Area[] = me.tenantId ? ['unit'] : ['system', 'unit'];
    return asSystem(async (tx) => {
      const own = await tx.rows('SELECT id, name, area, levels FROM access_groups WHERE tenant_id IS NOT DISTINCT FROM $1::uuid ORDER BY lower(name)', [me.tenantId]);
      const used = await tx.rows('SELECT g AS id, count(*) AS n FROM users u, unnest(u.groups) g WHERE u.tenant_id IS NOT DISTINCT FROM $1::uuid GROUP BY 1', [me.tenantId]);
      const groups = areas.flatMap((area) => [...BUILTIN.map((g) => ({ ...g, builtin: true })), ...own.map((g) => ({ ...g, builtin: false }) as any)].filter((g) => g.area === area));
      return {
        data: groups.map((g) => ({ ...g, members: used.find((x) => x.id === g.id)?.n ?? 0 })),
        modules: Object.fromEntries(areas.map((a) => [a, MODULES[a].map((m) => ({ id: m.id, name: m.name, levels: (['view', 'edit'] as const).filter((l) => m[l]) }))])),
      };
    });
  }

  @Need('user:write') @Post()
  create(@Me() me: Actor, @Body(valid(body)) raw: Body_) {
    const b = check(me, raw);
    return asSystem(async (tx) => {
      const g = await tx.one('INSERT INTO access_groups (id, tenant_id, name, area, levels, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$6) RETURNING *',
        [uuid7(), me.tenantId, b.name, b.area, b.levels, me.userId]);
      await audit(tx, me, 'create', 'access_group', g!.id, null, g);
      return g;
    });
  }

  @Need('user:write') @Put(':id')
  update(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(body)) raw: Body_) {
    return asSystem(async (tx) => {
      const before = await this.load(tx, me, id);
      // Khu của nhóm cố định: đổi khu thì người đang dùng nhóm mất quyền mà không ai để ý.
      const b = check(me, { ...raw, area: before.area });
      const g = await tx.one('UPDATE access_groups SET name=$2, levels=$3, updated_at=now(), updated_by=$4 WHERE id=$1 RETURNING *', [id, b.name, b.levels, me.userId]);
      await audit(tx, me, 'update', 'access_group', id, before, g);
      return g;
    });
  }

  @Need('user:write') @Delete(':id') @HttpCode(204)
  async remove(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    await asSystem(async (tx) => {
      const g = await this.load(tx, me, id);
      const { n } = (await tx.one('SELECT count(*) AS n FROM users WHERE $1 = ANY(groups)', [id]))!;
      if (n) throw new Problem(409, 'IN_USE', `Còn ${n} tài khoản dùng nhóm này. Hãy chuyển họ sang nhóm khác trước.`);
      await tx.count('DELETE FROM access_groups WHERE id = $1', [id]);
      await audit(tx, me, 'delete', 'access_group', id, g);
    });
  }
}
