// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { resolve4 } from 'node:dns/promises';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { baseOf } from './domains.js';
import { AdapterConfig, adapters, ControllerAdapter } from './adapters/index.js';
import { config } from './config.js';
import { FAILURES_TO_WARN } from './state.js';
import { open, seal, uuid7 } from './crypto.js';
import { asSystem, Row, Tx } from './db.js';
import { Actor, audit, inTenant, like, listQuery, ListQuery, Me, Need, notFound, page, Problem, uuidParam, valid } from './http.js';
import { plansOf, runningAt } from './network-campaigns.js';
import { ownerOf } from './locations.js';
import { thenRefreshPortal } from './portal-cache.js';
import { radiusSecret } from './radius.js';
import { landingUrl, sessionLimits, sessionParams } from './session-params.js';
import { httpUrl, normalizeMac } from './util.js';

const base = {
  name: z.string().trim().min(1, 'Hãy nhập tên').max(200),
  config: z.record(z.string(), z.string().max(2000)).default({}),
  session_defaults: sessionParams,
  landing_url: landingUrl,
  note: z.string().trim().max(2000).default(''),
  /** Các sóng mà AP của mạng này cùng phát. Không gửi thì giữ nguyên. */
  ssids: z.array(z.object({
    id: z.uuid(), name: z.string().trim().min(1, 'Hãy nhập tên sóng').max(32, 'Tên sóng tối đa 32 ký tự'), kind: z.enum(['guest', 'vip', 'staff']).default('guest'),
    vlan: z.number().int().min(1, 'VLAN từ 1 đến 4094').max(4094, 'VLAN từ 1 đến 4094').nullable().default(null), limits: sessionLimits.default({}),
  })).max(16, 'Tối đa 16 sóng').refine((l) => new Set(l.map((x) => x.name)).size === l.length && new Set(l.map((x) => x.id)).size === l.length, 'Tên sóng bị trùng').optional(),
};
const createBody = z.object({ ...base, vendor: z.string(), draft: z.string().max(500).optional() });
const guideBody = z.object({ vendor: z.string(), config: z.record(z.string(), z.string().max(2000)).default({}), draft: z.string().max(500).optional() });
const updateBody = z.object(base);

export type Ssid = NonNullable<z.infer<typeof updateBody>['ssids']>[number];

export function readSecrets(n: Row): AdapterConfig {
  return n.secrets_enc ? JSON.parse(open('secrets', n.secrets_enc, n.id)) : {};
}
export const fullConfig = (n: Row): AdapterConfig => ({ ...n.config, ...readSecrets(n) });

/** Tách tham số theo khai báo của adapter thành phần thường và phần bí mật. Bí mật để trống = giữ giá trị cũ. */
function splitConfig(a: ControllerAdapter, input: AdapterConfig, oldSecrets: AdapterConfig, moved = false) {
  const plain: AdapterConfig = {};
  const secrets: AdapterConfig = {};
  const errors: { field: string; message: string }[] = [];
  for (const f of a.configFields) {
    if (f.when && !f.when.in.includes(input[f.when.key] ?? '')) continue;
    const v = (input[f.key] ?? '').trim() || (f.secret ? oldSecrets[f.key] ?? '' : '');
    const field = `config.${f.key}`;
    if (!v) {
      if (f.required) errors.push({ field, message: moved && f.secret ? `Địa chỉ thiết bị đã đổi, hãy nhập lại ${f.label}` : `Hãy nhập ${f.label}` });
      continue;
    }
    if (f.type === 'url' && !httpUrl(v)) errors.push({ field, message: 'Địa chỉ phải bắt đầu bằng http:// hoặc https://' });
    if (f.type === 'number' && !/^\d+$/.test(v)) errors.push({ field, message: 'Phải là số' });
    if (f.options && !f.options.some((o) => o.value === v)) errors.push({ field, message: 'Giá trị không hợp lệ' });
    if (f.key === 'ap_mac' && !normalizeMac(v)) errors.push({ field, message: 'MAC không hợp lệ, ví dụ đúng: AA:BB:CC:DD:EE:FF' });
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
const portalUrl = (n: Row) => `${baseOf(n)}/${adapters.get(n.vendor)?.portalPath ?? 'p'}/${n.network_key}`;
function show(n: Row) {
  const { secrets_enc, ...rest } = n;
  const a = adapters.get(n.vendor);
  return { ...rest, tested: a?.tested, can_list: !!a?.devices, down: n.check_failures >= FAILURES_TO_WARN, saved_secrets: Object.keys(readSecrets(n)), portal_url: portalUrl(n) };
}

/**
 * Mã mạng tạo trước khi lưu, để hướng dẫn trong biểu mẫu có sẵn địa chỉ cổng khách thật. Mã được niêm phong theo đơn vị:
 * khóa RADIUS suy ra từ mã mạng, nên không bao giờ nhận mã do trình duyệt tự đặt.
 */
const newKey = () => randomBytes(9).toString('base64url');
const sealDraft = (tenantId: string, key: string) => seal('secrets', key, `draft:${tenantId}`).toString('base64url');
function openDraft(tenantId: string, draft?: string) {
  if (!draft) return newKey();
  try { return open('secrets', Buffer.from(draft, 'base64url'), `draft:${tenantId}`); } catch { throw new Problem(422, 'BAD_DRAFT', 'Hướng dẫn đã cũ. Hãy đóng biểu mẫu rồi mở lại.'); }
}

async function guideFor(n: Row, cfg: AdapterConfig) {
  const a = adapterOf(n.vendor);
  const host = new URL(baseOf(n)).hostname;
  const radius = !!a.radius?.(cfg);
  return {
    portal_url: portalUrl(n), portal_ips: a.portalPath || radius ? await resolve4(host).catch(() => []) : [], steps: a.setupSteps(portalUrl(n), cfg),
    tested: a.tested, limits: a.limits, files: a.files?.(portalUrl(n), cfg) ?? [],
    radius: radius ? { on: config.RADIUS_PORT > 0, host, auth_port: config.RADIUS_PORT, acct_port: config.RADIUS_PORT + 1, secret: config.RADIUS_PORT ? radiusSecret(n.network_key) : '' } : null,
    walled_garden: [host, ...a.walledGarden()],
  };
}

/** Tên miền riêng của đơn vị, khi đã kiểm tra xong. */
const DOMAIN = '(SELECT t.domain FROM tenants t WHERE t.id = n.tenant_id AND t.domain_ok_at IS NOT NULL) AS domain';

@Controller('api/v1')
export class NetworkController {
  private async load(tx: Tx, id: string, lock = '') {
    const n = await tx.one(`SELECT *, ${DOMAIN} FROM networks n WHERE id = $1 AND deleted_at IS NULL ${lock}`, [id]);
    if (!n) throw notFound('Wifi Network');
    return n;
  }

  @Need('network:read') @Get('adapters')
  adapters() {
    return { data: [...adapters.values()].map((a) => ({
      id: a.id, name: a.displayName, fields: a.configFields, tested: a.tested, limits: a.limits,
      // Hãng có hai cách nối thì chỉ báo cần RADIUS khi không còn cách nào khác.
      radius: !!a.radius?.({ via: 'api' }), can_list: !!a.devices, no_ssid: !!a.noSsid, radius_on: config.RADIUS_PORT > 0,
    })) };
  }

  @Need('network:read') @Get('networks')
  list(@Me() me: Actor, @Query(valid(listQuery)) q: ListQuery) {
    return inTenant(me, async (tx) => {
      const p = page(await tx.rows(
        `SELECT n.*, ${DOMAIN}, (SELECT count(*) FROM locations l WHERE l.network_id = n.id AND l.deleted_at IS NULL) AS location_count
           FROM networks n WHERE n.deleted_at IS NULL AND n.name ILIKE $1 AND ($2::uuid IS NULL OR n.id < $2)
          ORDER BY n.id DESC LIMIT $3`, [like(q.q), q.cursor ?? null, q.limit + 1]), q.limit);
      const ads = me.permissions.includes('campaign:read') && !ownerOf(me) ? await runningAt(tx, p.data.map((n) => n.id)) : null;
      return { ...p, data: p.data.map((n) => ({ ...show(n), campaigns_running: ads?.get(n.id) })) };
    });
  }

  @Need('network:write') @Post('networks')
  create(@Me() me: Actor, @Body(valid(createBody)) b: z.infer<typeof createBody>) {
    const { plain, secrets } = splitConfig(adapterOf(b.vendor), b.config, {});
    return thenRefreshPortal(inTenant(me, async (tx, tenantId) => {
      const id = uuid7();
      const n = await tx.one(
        `INSERT INTO networks (id, tenant_id, name, network_key, vendor, config, secrets_enc, session_defaults, landing_url, note, created_by, updated_by, ssids)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$12) RETURNING *, ${DOMAIN.replaceAll('n.tenant_id', 'networks.tenant_id')}`,
        [id, tenantId, b.name, openDraft(tenantId, b.draft), b.vendor, plain, seal('secrets', JSON.stringify(secrets), id),
          b.session_defaults, b.landing_url, b.note, me.userId, JSON.stringify(b.ssids ?? [])]);
      await audit(tx, me, 'create', 'network', id, null, n);
      return show(n!);
    }));
  }

  @Need('network:write') @Patch('networks/:id')
  update(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(updateBody)) b: z.infer<typeof updateBody>) {
    return thenRefreshPortal(inTenant(me, async (tx) => {
      const before = await this.load(tx, id, 'FOR UPDATE');
      const old = readSecrets(before);
      // Đổi địa chỉ thiết bị thì phải nhập lại mật khẩu, để mật khẩu đã lưu không bị gửi tới một máy khác.
      const moved = (b.config.url ?? '').trim() !== (before.config.url ?? '') && Object.keys(old).length > 0 && !!before.config.url;
      const gone = b.ssids ? (before.ssids as Ssid[]).filter((x) => !b.ssids!.some((y) => y.id === x.id)) : [];
      // Bỏ sóng mà chiến dịch đang chọn thì chiến dịch sẽ âm thầm chạy sai nơi, nên phải sửa chiến dịch trước.
      const using = gone.length ? await tx.one(`SELECT string_agg(c.name, ', ') AS names FROM network_campaigns p JOIN campaigns c ON c.id = p.campaign_id WHERE p.network_id = $1 AND p.ssids && $2::uuid[] AND c.deleted_at IS NULL`, [id, gone.map((x) => x.id)]) : null;
      if (using?.names) throw new Problem(409, 'SSID_IN_USE', `Sóng vừa bỏ đang được chọn ở chiến dịch: ${using.names}. Hãy bỏ chọn ở chiến dịch trước.`);
      const { plain, secrets } = splitConfig(adapterOf(before.vendor), b.config, moved ? {} : old, moved);
      const n = await tx.one(
        `UPDATE networks SET name=$2, config=$3, secrets_enc=$4, session_defaults=$5, landing_url=$6, note=$7, check_failures=0, check_message='', checked_at=NULL, updated_at=now(), updated_by=$8, ssids=coalesce($9::jsonb, ssids)
          WHERE id=$1 RETURNING *, ${DOMAIN.replaceAll('n.tenant_id', 'networks.tenant_id')}`,
        [id, b.name, plain, seal('secrets', JSON.stringify(secrets), id), b.session_defaults, b.landing_url, b.note, me.userId, b.ssids ? JSON.stringify(b.ssids) : null]);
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
      const r = await adapterOf(n.vendor).verify(fullConfig(n), AbortSignal.timeout(10_000), n.network_key);
      if (r.ok && n.check_failures) await inTenant(me, (tx) => tx.count(`UPDATE networks SET check_failures = 0, check_message = '', checked_at = now() WHERE id = $1`, [id]));
      return r;
    } catch (e) {
      return { ok: false, message: `Không kết nối được tới thiết bị: ${(e as Error).message}` };
    }
  }

  /** Danh sách AP mà thiết bị điều khiển đang quản lý, kèm AP nào đã khai báo rồi. */
  @Need('network:write') @Get('networks/:id/devices')
  async devices(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    const n = await inTenant(me, (tx) => this.load(tx, id));
    const a = adapterOf(n.vendor);
    if (!a.devices) throw new Problem(409, 'NOT_SUPPORTED', 'Hãng này không có API để lấy danh sách AP. Hãy thêm từng AP hoặc nhập từ file.');
    let list;
    try {
      list = (await a.devices(fullConfig(n), AbortSignal.timeout(20_000))).filter((d) => d.mac);
    } catch (e) {
      throw new Problem(502, 'DEVICE_ERROR', `Không lấy được danh sách AP: ${(e as Error).message}`);
    }
    // MAC là duy nhất trên toàn hệ thống nên phải tra cả các đơn vị khác; chỉ báo là đã dùng, không nói của ai.
    const used = new Set((await asSystem((tx) => tx.rows('SELECT upper(mac::text) AS mac FROM ap_macs WHERE mac = ANY($1::macaddr[])', [list.map((d) => d.mac)]))).map((m) => m.mac));
    return { data: list.map((d) => ({ ...d, declared: used.has(d.mac) })) };
  }

  @Need('network:read') @Get('networks/:id/setup-guide')
  async guide(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    const n = await inTenant(me, (tx) => this.load(tx, id));
    return guideFor(n, fullConfig(n));
  }

  /** Hướng dẫn của một hãng khi mạng chưa lưu. `draft` giữ mã mạng, gửi lại lúc tạo để địa chỉ cổng khách không đổi. */
  @Need('network:write') @Post('networks/guide') @HttpCode(200)
  draftGuide(@Me() me: Actor, @Body(valid(guideBody)) b: z.infer<typeof guideBody>) {
    return inTenant(me, async (tx, tenantId) => {
      const network_key = openDraft(tenantId, b.draft);
      const t = await tx.one('SELECT CASE WHEN domain_ok_at IS NOT NULL THEN domain END AS domain FROM tenants WHERE id = $1', [tenantId]);
      return { ...await guideFor({ vendor: b.vendor, network_key, domain: t?.domain }, b.config), draft: b.draft ?? sealDraft(tenantId, network_key) };
    });
  }

  /** Chiến dịch chạy ở mạng này, chỉ để xem. Muốn đổi thì sửa ở chiến dịch. */
  @Need('campaign:read') @Get('networks/:id/campaigns')
  campaigns(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    if (ownerOf(me) || !me.permissions.includes('network:read')) throw notFound('Wifi Network');
    return inTenant(me, async (tx) => {
      await this.load(tx, id);
      return { data: await plansOf(tx, id) };
    });
  }
}
