// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { accessOf } from './access.js';
import { config } from './config.js';
import { uuid7 } from './crypto.js';
import { asSystem, Row, Tx } from './db.js';
import { Actor, audit, inTenant, like, listQuery, Me, Need, notFound, page, Problem, uuidParam, valid } from './http.js';
import { ownerOf } from './locations.js';
import { sendMail } from './mail.js';
import { settingsOf } from './settings.js';
import { FAILURES_TO_WARN } from './state.js';

/** Lúc AP bắt đầu có lỗi, null là đang ổn. Thiết bị điều khiển báo thì chờ 10 phút; không ai báo thì tính khi quá 24 giờ không có khách. */
const FAULT_AT = `CASE WHEN NOT a.reported_online AND a.down_since < now() - interval '10 minutes' AND (a.last_seen_at IS NULL OR a.last_seen_at < a.reported_at) THEN a.down_since
  WHEN a.reported_at > now() - interval '30 minutes' THEN NULL
  WHEN a.last_seen_at < now() - interval '24 hours' THEN a.last_seen_at + interval '24 hours' END`;
const FAULTS = `
  SELECT 'place' AS kind, l.tenant_id, l.id AS location_id, NULL::uuid AS network_id, l.name, f.at AS started_at
    FROM access_points a JOIN locations l ON l.id = a.location_id AND l.deleted_at IS NULL CROSS JOIN LATERAL (SELECT ${FAULT_AT} AS at) f
   WHERE a.deleted_at IS NULL AND f.at IS NOT NULL
  UNION ALL
  SELECT 'network', n.tenant_id, NULL, n.id, n.name, coalesce(n.failing_since, now()) FROM networks n WHERE n.deleted_at IS NULL AND n.check_failures >= ${FAILURES_TO_WARN}`;
const TITLES: Record<string, string> = { place: 'AP mất tín hiệu', network: 'Mất kết nối thiết bị điều khiển' };

const say = (tx: Tx, tenantId: string, id: string, text: string, me?: Actor) => tx.count(
  'INSERT INTO incident_notes (id, tenant_id, incident_id, actor_id, actor_name, text) VALUES ($1,$2,$3,$4,$5,$6)', [uuid7(), tenantId, id, me?.userId ?? null, me?.name ?? '', text]);

/** Đóng sự cố đã hết lỗi, rồi mở sự cố cho lỗi mới. Lỗi có từ trước lúc người dùng đóng sự cố thì coi là đã biết, không mở lại. */
export async function watchIncidents() {
  const opened = await asSystem(async (tx) => {
    // Hai lượt chạy chồng nhau thì lượt sau nghỉ.
    if (!(await tx.one('SELECT pg_try_advisory_xact_lock(190019) AS ok'))!.ok) return [];
    const fixed = await tx.rows(
      `WITH f AS (${FAULTS}) UPDATE incidents i SET status = 'done', resolved_at = now(), updated_at = now()
        WHERE i.status <> 'done' AND i.kind <> 'manual' AND NOT EXISTS (SELECT 1 FROM f WHERE f.kind = i.kind AND coalesce(f.location_id, f.network_id) = coalesce(i.location_id, i.network_id))
        RETURNING i.id, i.tenant_id`);
    for (const i of fixed) await say(tx, i.tenant_id, i.id, 'Đã hết lỗi, tự đóng.');
    const list = await tx.rows(
      `WITH f AS (${FAULTS})
       SELECT f.kind, f.tenant_id, f.location_id, f.network_id, f.name, min(f.started_at) AS started_at, t.name AS tenant_name, t.settings
         FROM f JOIN tenants t ON t.id = f.tenant_id AND t.status = 'active' AND t.deleted_at IS NULL
        WHERE NOT EXISTS (SELECT 1 FROM incidents i WHERE i.kind = f.kind AND coalesce(i.location_id, i.network_id) = coalesce(f.location_id, f.network_id) AND (i.status <> 'done' OR i.resolved_at >= f.started_at))
        GROUP BY 1, 2, 3, 4, 5, t.id`);
    for (const f of list) {
      const id = uuid7();
      await tx.count('INSERT INTO incidents (id, tenant_id, kind, title, location_id, network_id, started_at) VALUES ($1,$2,$3,$4,$5,$6,$7)', [id, f.tenant_id, f.kind, TITLES[f.kind], f.location_id, f.network_id, f.started_at]);
      await say(tx, f.tenant_id, id, 'Hệ thống phát hiện lỗi.');
    }
    return list;
  });
  // Mỗi đơn vị một thư, gồm mọi sự cố vừa mở.
  for (const tenant of new Set(opened.map((o) => o.tenant_id))) {
    const mine = opened.filter((o) => o.tenant_id === tenant);
    const to = settingsOf(mine[0]!.settings).incident_email;
    if (!to) continue;
    await sendMail(to, `${mine.length} sự cố WiFi mới ở ${mine[0]!.tenant_name}`,
      `${mine.map((o) => `- ${o.name}: ${TITLES[o.kind]}`).join('\n')}\n\nXem và giao người xử lý: ${config.PUBLIC_URL}/admin/incidents`,
    ).catch((e) => console.error('Không gửi được thư báo sự cố:', e.message));
  }
}

const query = listQuery.extend({ status: z.enum(['open', 'doing', 'done']).optional(), mine: z.literal('1').optional() });
const text = z.string().trim().max(2000);
const createBody = z.object({ title: text.min(1, 'Hãy ghi sự cố là gì').max(200, 'Tối đa 200 ký tự'), location_id: z.uuid().nullable().default(null), note: text.default('') });
const updateBody = z.object({ status: z.enum(['open', 'doing', 'done']).optional(), assignee_id: z.uuid().nullable().optional(), note: text.default('') })
  .refine((b) => b.status || b.assignee_id !== undefined || b.note, { path: ['note'], message: 'Hãy ghi nội dung' });
const STATUS: Record<string, string> = { open: 'Chuyển về chưa xử lý', doing: 'Bắt đầu xử lý', done: 'Đã xử lý xong' };

const SELECT = `SELECT i.*, coalesce(l.name, n.name, '') AS place, l.ward, l.address, coalesce(l.lat, p.lat) AS lat, coalesce(l.lng, p.lng) AS lng, n.check_message
  FROM incidents i LEFT JOIN locations l ON l.id = i.location_id LEFT JOIN networks n ON n.id = i.network_id
  LEFT JOIN LATERAL (SELECT lat, lng FROM access_points WHERE location_id = l.id AND deleted_at IS NULL AND lat IS NOT NULL ORDER BY name LIMIT 1) p ON true`;
/** Chủ địa điểm chỉ thấy sự cố ở nơi của mình. */
const MINE = `($1::uuid IS NULL OR i.location_id IN (SELECT id FROM locations WHERE owner_user_id = $1))`;

/** Người giao việc được: người của đơn vị sửa được địa điểm, và chính người đang thao tác. */
async function people(tx: Tx, me: Actor): Promise<{ id: string; name: string; email?: string }[]> {
  const list = await tx.rows(`SELECT id, full_name, email, role, groups FROM users WHERE tenant_id = $1 AND status = 'active' AND role IN ('tenant_admin', 'staff') ORDER BY full_name`, [me.tenantId]);
  const out: { id: string; name: string; email?: string }[] = [];
  for (const u of list) if (u.role !== 'staff' || (await accessOf(tx, u.groups)).unit.includes('location:write')) out.push({ id: u.id, name: u.full_name, email: u.email });
  return out.some((p) => p.id === me.userId) ? out : [{ id: me.userId, name: me.name }, ...out];
}

@Controller('api/v1/incidents')
export class IncidentController {
  @Need('location:read') @Get()
  list(@Me() me: Actor, @Query(valid(query)) q: z.infer<typeof query>) {
    return inTenant(me, async (tx) => page(await tx.rows(
      `${SELECT} WHERE ${MINE} AND ($2::uuid IS NULL OR i.id < $2) AND ($3::text IS NULL OR i.status = $3) AND (NOT $4 OR i.assignee_id = $5)
          AND (i.title ILIKE $6 OR l.name ILIKE $6 OR n.name ILIKE $6 OR l.ward ILIKE $6 OR i.assignee_name ILIKE $6)
        ORDER BY i.id DESC LIMIT $7`, [ownerOf(me), q.cursor ?? null, q.status ?? null, !!q.mine, me.userId, like(q.q), q.limit + 1]), q.limit));
  }

  @Need('location:read') @Get('summary')
  summary(@Me() me: Actor) {
    return inTenant(me, (tx) => tx.one(
      `SELECT count(*) FILTER (WHERE status = 'open') AS open, count(*) FILTER (WHERE status = 'doing') AS doing, count(*) FILTER (WHERE status <> 'done' AND assignee_id = $2) AS mine,
              count(*) FILTER (WHERE resolved_at > now() - interval '30 days') AS done,
              (percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM resolved_at - started_at)) FILTER (WHERE resolved_at > now() - interval '30 days'))::int AS seconds
         FROM incidents i WHERE ${MINE}`, [ownerOf(me), me.userId]));
  }

  @Need('location:write') @Get('people')
  people(@Me() me: Actor) {
    return inTenant(me, async (tx) => ({ data: (await people(tx, me)).map(({ id, name }) => ({ id, name })) }));
  }

  @Need('location:read') @Get(':id')
  get(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    return inTenant(me, (tx) => this.see(tx, me, id));
  }
  private async see(tx: Tx, me: Actor, id: string): Promise<Row> {
    const i = await tx.one(`${SELECT} WHERE ${MINE} AND i.id = $2`, [ownerOf(me), id]);
    if (!i) throw notFound('sự cố');
    return { ...i,
      notes: await tx.rows('SELECT id, at, actor_name, text FROM incident_notes WHERE incident_id = $1 ORDER BY id', [id]),
      aps: i.location_id ? await tx.rows(`SELECT a.id, a.name, a.model, a.note, a.last_seen_at, (${FAULT_AT}) IS NOT NULL AS down FROM access_points a WHERE a.location_id = $1 AND a.deleted_at IS NULL ORDER BY down DESC, a.name`, [i.location_id]) : [] };
  }

  /** Chủ địa điểm cũng báo được, cho nơi của mình. */
  @Need('location:read') @Post()
  create(@Me() me: Actor, @Body(valid(createBody)) b: z.infer<typeof createBody>) {
    const owner = ownerOf(me);
    if (!owner && !me.permissions.includes('location:write')) throw new Problem(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện việc này');
    return inTenant(me, async (tx, tenantId) => {
      const bad = (message: string) => new Problem(422, 'VALIDATION', message, [{ field: 'location_id', message }]);
      if (owner && !b.location_id) throw bad('Hãy chọn địa điểm');
      if (b.location_id && !await tx.one('SELECT 1 FROM locations WHERE id = $1 AND deleted_at IS NULL AND ($2::uuid IS NULL OR owner_user_id = $2)', [b.location_id, owner])) throw bad('Không tìm thấy địa điểm');
      const id = uuid7();
      await tx.count(`INSERT INTO incidents (id, tenant_id, kind, title, location_id, created_by) VALUES ($1,$2,'manual',$3,$4,$5)`, [id, tenantId, b.title, b.location_id, me.userId]);
      await say(tx, tenantId, id, b.note ? `Báo sự cố: ${b.note}` : 'Báo sự cố.', me);
      await audit(tx, me, 'create', 'incident', id, null, { name: b.title, location_id: b.location_id });
      return this.see(tx, me, id);
    });
  }

  @Need('location:write') @Post(':id') @HttpCode(200)
  async update(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(updateBody)) b: z.infer<typeof updateBody>) {
    const { incident, mail } = await inTenant(me, async (tx, tenantId) => {
      const old = await tx.one('SELECT * FROM incidents WHERE id = $1 FOR UPDATE', [id]);
      if (!old) throw notFound('sự cố');
      const steps: string[] = [];
      let who = old.assignee_id ? { id: old.assignee_id as string, name: old.assignee_name as string, email: undefined as string | undefined } : null;
      const given = b.assignee_id !== undefined && b.assignee_id !== old.assignee_id;
      if (given) {
        const p = b.assignee_id ? (await people(tx, me)).find((x) => x.id === b.assignee_id) : null;
        if (p === undefined) throw new Problem(422, 'VALIDATION', 'Không giao được cho người này', [{ field: 'assignee_id', message: 'Không giao được cho người này' }]);
        who = p && { id: p.id, name: p.name, email: p.email };
        steps.push(!who ? 'Bỏ người xử lý' : who.id === me.userId ? 'Nhận xử lý' : `Giao cho ${who.name}`);
      }
      const status = b.status ?? (given && who && old.status === 'open' ? 'doing' : old.status);
      if (status !== old.status && !(given && status === 'doing')) steps.push(STATUS[status]!);
      if (old.status === 'done' && status !== 'done' && old.kind !== 'manual'
        && await tx.one(`SELECT 1 FROM incidents WHERE id <> $1 AND kind = $2 AND status <> 'done' AND coalesce(location_id, network_id) = $3`, [id, old.kind, old.location_id ?? old.network_id])) {
        throw new Problem(409, 'BAD_STATE', 'Nơi này đã có một sự cố khác đang mở');
      }
      await tx.count(`UPDATE incidents SET status = $2, assignee_id = $3, assignee_name = $4, updated_at = now(), resolved_at = CASE WHEN $2 = 'done' THEN coalesce(resolved_at, now()) END WHERE id = $1`, [id, status, who?.id ?? null, who?.name ?? '']);
      if (steps.length || b.note) await say(tx, tenantId, id, [steps.join(', '), b.note].filter(Boolean).join('. '), me);
      if (steps.length) await audit(tx, me, 'update', 'incident', id, { name: old.title, status: old.status, assignee: old.assignee_name }, { name: old.title, status, assignee: who?.name ?? '' });
      const incident = await this.see(tx, me, id);
      return { incident, mail: given && who?.email && who.id !== me.userId ? who.email : null };
    });
    if (mail) {
      void sendMail(mail, `Bạn được giao xử lý: ${incident.title}`,
        `${[incident.place, incident.address, incident.ward].filter(Boolean).join(', ')}\n${b.note}\n\n${config.PUBLIC_URL}/admin/incidents?open=${id}`).catch((e) => console.error('Không gửi được thư giao việc:', e.message));
    }
    return incident;
  }
}
