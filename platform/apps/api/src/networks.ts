import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { resolve4 } from 'node:dns/promises';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { AdapterConfig, adapters, ControllerAdapter } from './adapters/index.js';
import { config } from './config.js';
import { open, seal, uuid7 } from './crypto.js';
import { Row, Tx } from './db.js';
import { Actor, audit, inTenant, like, listQuery, ListQuery, Me, Need, notFound, page, Problem, uuidParam, valid } from './http.js';
import { thenRefreshPortal } from './portal-cache.js';
import { landingUrl, sessionParams } from './session-params.js';
import { httpUrl } from './util.js';

const base = {
  name: z.string().trim().min(1, 'Hãy nhập tên').max(200),
  config: z.record(z.string(), z.string().max(2000)).default({}),
  session_defaults: sessionParams,
  landing_url: landingUrl,
  note: z.string().trim().max(2000).default(''),
};
const createBody = z.object({ ...base, vendor: z.string() });
const updateBody = z.object(base);

export function readSecrets(n: Row): AdapterConfig {
  return n.secrets_enc ? JSON.parse(open('secrets', n.secrets_enc, n.id)) : {};
}
export const fullConfig = (n: Row): AdapterConfig => ({ ...n.config, ...readSecrets(n) });

/** Tách tham số theo khai báo của adapter thành phần thường và phần bí mật. Bí mật để trống = giữ giá trị cũ. */
function splitConfig(a: ControllerAdapter, input: AdapterConfig, oldSecrets: AdapterConfig) {
  const plain: AdapterConfig = {};
  const secrets: AdapterConfig = {};
  const errors: { field: string; message: string }[] = [];
  for (const f of a.configFields) {
    const v = (input[f.key] ?? '').trim() || (f.secret ? oldSecrets[f.key] ?? '' : '');
    const field = `config.${f.key}`;
    if (!v) {
      if (f.required) errors.push({ field, message: `Hãy nhập ${f.label}` });
      continue;
    }
    if (f.type === 'url' && !httpUrl(v)) errors.push({ field, message: 'Địa chỉ phải bắt đầu bằng http:// hoặc https://' });
    if (f.type === 'number' && !/^\d+$/.test(v)) errors.push({ field, message: 'Phải là số' });
    if (f.options && !f.options.some((o) => o.value === v)) errors.push({ field, message: 'Giá trị không hợp lệ' });
    (f.secret ? secrets : plain)[f.key] = v;
  }
  if (errors.length) throw new Problem(422, 'VALIDATION', 'Dữ liệu chưa hợp lệ', errors);
  return { plain, secrets };
}

function adapterOf(vendor: string) {
  const a = adapters.get(vendor);
  if (!a) throw new Problem(422, 'VALIDATION', 'Dữ liệu chưa hợp lệ', [{ field: 'vendor', message: 'Hãng này chưa được hỗ trợ' }]);
  return a;
}
const portalUrl = (n: Row) => `${config.PUBLIC_URL}/${adapters.get(n.vendor)?.portalPath ?? 'p'}/${n.network_key}`;
function show(n: Row) {
  const { secrets_enc, ...rest } = n;
  return { ...rest, saved_secrets: Object.keys(readSecrets(n)), portal_url: portalUrl(n) };
}

@Controller('api/v1')
export class NetworkController {
  private async load(tx: Tx, id: string, lock = '') {
    const n = await tx.one(`SELECT * FROM networks WHERE id = $1 AND deleted_at IS NULL ${lock}`, [id]);
    if (!n) throw notFound('Wifi Network');
    return n;
  }

  @Need('network:read') @Get('adapters')
  adapters() {
    return { data: [...adapters.values()].map((a) => ({ id: a.id, name: a.displayName, fields: a.configFields })) };
  }

  @Need('network:read') @Get('networks')
  list(@Me() me: Actor, @Query(valid(listQuery)) q: ListQuery) {
    return inTenant(me, async (tx) => {
      const p = page(await tx.rows(
        `SELECT n.*, (SELECT count(*) FROM locations l WHERE l.network_id = n.id AND l.deleted_at IS NULL) AS location_count
           FROM networks n WHERE n.deleted_at IS NULL AND n.name ILIKE $1 AND ($2::uuid IS NULL OR n.id < $2)
          ORDER BY n.id DESC LIMIT $3`, [like(q.q), q.cursor ?? null, q.limit + 1]), q.limit);
      return { ...p, data: p.data.map(show) };
    });
  }

  @Need('network:write') @Post('networks')
  create(@Me() me: Actor, @Body(valid(createBody)) b: z.infer<typeof createBody>) {
    const { plain, secrets } = splitConfig(adapterOf(b.vendor), b.config, {});
    return thenRefreshPortal(inTenant(me, async (tx, tenantId) => {
      const id = uuid7();
      const n = await tx.one(
        `INSERT INTO networks (id, tenant_id, name, network_key, vendor, config, secrets_enc, session_defaults, landing_url, note, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11) RETURNING *`,
        [id, tenantId, b.name, randomBytes(9).toString('base64url'), b.vendor, plain, seal('secrets', JSON.stringify(secrets), id),
          b.session_defaults, b.landing_url, b.note, me.userId]);
      await audit(tx, me, 'create', 'network', id, null, n);
      return show(n!);
    }));
  }

  @Need('network:write') @Patch('networks/:id')
  update(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(updateBody)) b: z.infer<typeof updateBody>) {
    return thenRefreshPortal(inTenant(me, async (tx) => {
      const before = await this.load(tx, id, 'FOR UPDATE');
      const old = readSecrets(before);
      const { plain, secrets } = splitConfig(adapterOf(before.vendor), b.config, old);
      const n = await tx.one(
        `UPDATE networks SET name=$2, config=$3, secrets_enc=$4, session_defaults=$5, landing_url=$6, note=$7, updated_at=now(), updated_by=$8
          WHERE id=$1 RETURNING *`,
        [id, b.name, plain, seal('secrets', JSON.stringify(secrets), id), b.session_defaults, b.landing_url, b.note, me.userId]);
      const changed = Object.keys(secrets).filter((k) => secrets[k] !== old[k]);
      await audit(tx, me, 'update', 'network', id, before, { ...n, secrets_changed: changed });
      return show(n!);
    }));
  }

  @Need('network:write') @Delete('networks/:id') @HttpCode(204)
  async remove(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    await thenRefreshPortal(inTenant(me, async (tx) => {
      const n = await this.load(tx, id, 'FOR UPDATE');
      if (await tx.one('SELECT 1 FROM locations WHERE network_id = $1 AND deleted_at IS NULL LIMIT 1', [id])) {
        throw new Problem(409, 'NETWORK_IN_USE', 'Wifi Network còn địa điểm. Hãy chuyển hoặc xóa các địa điểm trước.');
      }
      await tx.count('UPDATE networks SET deleted_at = now(), updated_by = $2 WHERE id = $1', [id, me.userId]);
      await audit(tx, me, 'delete', 'network', id, n);
    }));
  }

  @Need('network:write') @Post('networks/:id/verify') @HttpCode(200)
  async verify(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    const n = await inTenant(me, (tx) => this.load(tx, id));
    try {
      return await adapterOf(n.vendor).verify(fullConfig(n), AbortSignal.timeout(10_000), n.network_key);
    } catch (e) {
      return { ok: false, message: `Không kết nối được tới thiết bị: ${(e as Error).message}` };
    }
  }

  @Need('network:read') @Get('networks/:id/setup-guide')
  async guide(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    const n = await inTenant(me, (tx) => this.load(tx, id));
    const a = adapterOf(n.vendor);
    const host = new URL(config.PUBLIC_URL).hostname;
    return {
      portal_url: portalUrl(n), portal_ips: a.portalPath ? await resolve4(host).catch(() => []) : [], steps: a.setupSteps(portalUrl(n)),
      walled_garden: [host, ...a.walledGarden()],
    };
  }
}
