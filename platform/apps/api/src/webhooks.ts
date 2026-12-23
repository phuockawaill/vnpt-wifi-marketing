import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, LookupFunction } from 'node:net';
import { z } from 'zod';
import { config } from './config.js';
import { newToken, open, seal, uuid7 } from './crypto.js';
import { asSystem, Row, Tx } from './db.js';
import { Actor, audit, inTenant, Me, Need, notFound, Problem, uuidParam, valid } from './http.js';

export const WEBHOOK_EVENTS = ['guest.consented', 'voucher.used', 'campaign.capped'] as const;
type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/** Ghi tin chờ gửi trong cùng giao dịch với việc vừa xảy ra. Dữ liệu chỉ gồm mã, không có thông tin cá nhân của khách. */
export const emit = (tx: Tx, tenantId: string, event: WebhookEvent, data: Row) => tx.count(
  `INSERT INTO webhook_deliveries (id, tenant_id, webhook_id, event, data)
   SELECT gen_random_uuid(), tenant_id, id, $2, $3 FROM webhooks WHERE tenant_id = $1 AND enabled AND $2 = ANY(events)`, [tenantId, event, JSON.stringify(data)]);

// ---- Gửi. Địa chỉ do người dùng nhập, nên không được để máy chủ gọi vào mạng nội bộ của chính nó.
const inside = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) inside.addSubnet(net, bits, 'ipv4');
// IPv6: chỉ 2000::/3 là địa chỉ công khai; trong đó bỏ 6to4 và Teredo vì có thể gói địa chỉ IPv4 nội bộ.
const outside6 = new BlockList();
outside6.addSubnet('2000::', 3, 'ipv6');
const tunnel6 = new BlockList();
tunnel6.addSubnet('2002::', 16, 'ipv6');
tunnel6.addSubnet('2001::', 32, 'ipv6');
export const isPublicAddress = (ip: string) => (isIP(ip) === 4 ? !inside.check(ip, 'ipv4') : outside6.check(ip, 'ipv6') && !tunnel6.check(ip, 'ipv6'));

/** Kiểm tra đúng địa chỉ sắp kết nối, nên tên miền đổi IP giữa chừng cũng không lách được. */
const publicLookup: LookupFunction = (host, options, done) => dns.lookup(host, { ...options, all: true }, (e, found) => {
  if (e) return done(e, '', 4);
  if (!config.WEBHOOK_ALLOW_PRIVATE && found.some((a) => !isPublicAddress(a.address))) return done(new Error('địa chỉ nằm trong mạng nội bộ'), '', 4);
  if (options.all) return (done as any)(null, found);
  done(null, found[0]!.address, found[0]!.family);
});
const TIMEOUT_MS = 10_000;
const REASONS: Record<string, string> = { ENOTFOUND: 'không tìm thấy tên miền', EAI_AGAIN: 'không tìm thấy tên miền', ECONNREFUSED: 'máy nhận từ chối kết nối', ECONNRESET: 'máy nhận ngắt kết nối', ABORT_ERR: 'quá 10 giây không trả lời' };
/** Trả về mã HTTP. Không đi theo chuyển hướng và không đọc nội dung trả lời. */
function post(url: string, body: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) && !config.WEBHOOK_ALLOW_PRIVATE && !isPublicAddress(host)) return reject(new Error('địa chỉ nằm trong mạng nội bộ'));
    const req = (u.protocol === 'https:' ? https : http).request(u, { method: 'POST', agent: false, lookup: publicLookup, signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { ...headers, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'User-Agent': 'WiFi-Marketing-Webhook' } }, (res) => {
      resolve(res.statusCode ?? 0);
      res.destroy();
    });
    req.on('error', (e: NodeJS.ErrnoException) => reject(new Error(REASONS[e.code ?? ''] ?? e.message)));
    req.end(body);
  });
}

/** Số phút chờ trước lần thử thứ 2, 3, 4, 5, 6. Sau đó thôi. */
const RETRY_MIN = [1, 5, 30, 120, 720];
let sending = false;
export async function deliverWebhooks() {
  if (sending) return;
  sending = true;
  try {
    // Đẩy lịch thử lại ra trước rồi mới gửi: máy chủ tắt giữa chừng thì tin được gửi lại, không bị mất.
    const due = await asSystem((tx) => tx.rows(
      `UPDATE webhook_deliveries d SET next_try_at = now() + interval '2 minutes', attempts = attempts + 1
         FROM webhooks w WHERE w.id = d.webhook_id AND d.id IN (
           SELECT id FROM webhook_deliveries WHERE next_try_at <= now() ORDER BY next_try_at LIMIT 50 FOR UPDATE SKIP LOCKED)
       RETURNING d.id, d.event, d.data, d.created_at, d.attempts, w.id AS webhook_id, w.url, w.secrets_enc, w.enabled`));
    await Promise.all(due.map(async (d) => {
      let ok = false;
      let result = 'Webhook đang tắt';
      if (d.enabled) {
        const body = JSON.stringify({ id: d.id, event: d.event, created_at: d.created_at, data: d.data });
        const signature = createHmac('sha256', open('secrets', d.secrets_enc, d.webhook_id)).update(body).digest('hex');
        try {
          const status = await post(d.url, body, { 'X-Signature': `sha256=${signature}` });
          ok = status >= 200 && status < 300;
          result = `HTTP ${status}`;
        } catch (e) {
          result = (e as Error).message.slice(0, 200) || 'Không kết nối được';
        }
      }
      const wait = d.enabled && !ok ? RETRY_MIN[d.attempts - 1] ?? null : null;
      await asSystem((tx) => tx.count(
        `UPDATE webhook_deliveries SET result = $2, delivered_at = CASE WHEN $3 THEN now() END, next_try_at = now() + make_interval(mins => $4::int) WHERE id = $1`, [d.id, result, ok, wait]));
    }));
  } finally {
    sending = false;
  }
}

// ---- Quản trị
const MAX = 10;
const url = z.string().trim().max(500).refine((raw) => {
  if (!URL.canParse(raw)) return false;
  const u = new URL(raw);
  if (u.username || u.password) return false;
  if (config.WEBHOOK_ALLOW_PRIVATE) return /^https?:$/.test(u.protocol);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  return u.protocol === 'https:' && (isIP(host) ? isPublicAddress(host) : host.includes('.'));
}, 'Hãy nhập địa chỉ https:// mở được từ Internet');
const createBody = z.object({ url, events: z.array(z.enum(WEBHOOK_EVENTS)).min(1, 'Hãy chọn ít nhất một sự kiện').transform((e) => [...new Set(e)]) });
const updateBody = createBody.extend({ enabled: z.boolean() });
const COLUMNS = 'w.id, w.url, w.events, w.enabled, w.created_at';

@Controller('api/v1/webhooks')
export class WebhookController {
  @Need('integration:write') @Get()
  list(@Me() me: Actor) {
    return inTenant(me, async (tx) => ({
      data: await tx.rows(
        `SELECT ${COLUMNS}, (SELECT count(*) FROM webhook_deliveries d WHERE d.webhook_id = w.id AND d.next_try_at IS NOT NULL) AS waiting,
                l.result AS last_result, l.delivered_at IS NOT NULL AS last_ok, l.created_at AS last_at
           FROM webhooks w LEFT JOIN LATERAL (SELECT * FROM webhook_deliveries d WHERE d.webhook_id = w.id AND d.attempts > 0 ORDER BY d.created_at DESC LIMIT 1) l ON true
          ORDER BY w.id DESC`), next_cursor: null,
    }));
  }

  /** Khóa ký chỉ có trong câu trả lời này. */
  @Need('integration:write') @Post()
  create(@Me() me: Actor, @Body(valid(createBody)) b: z.infer<typeof createBody>) {
    return inTenant(me, async (tx, tenantId) => {
      if ((await tx.one('SELECT count(*) AS n FROM webhooks'))!.n >= MAX) throw new Problem(409, 'LIMIT', `Mỗi đơn vị có tối đa ${MAX} webhook`);
      const id = uuid7();
      const secret = newToken();
      const w = await tx.one(`INSERT INTO webhooks AS w (id, tenant_id, url, events, secrets_enc, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$6) RETURNING ${COLUMNS}`,
        [id, tenantId, b.url, b.events, seal('secrets', secret, id), me.userId]);
      await audit(tx, me, 'create', 'webhook', id, null, w);
      return { ...w, secret };
    });
  }

  @Need('integration:write') @Patch(':id')
  update(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(updateBody)) b: z.infer<typeof updateBody>) {
    return inTenant(me, async (tx) => {
      const before = await tx.one(`SELECT ${COLUMNS} FROM webhooks w WHERE w.id = $1 FOR UPDATE`, [id]);
      if (!before) throw notFound('webhook');
      const w = await tx.one(`UPDATE webhooks w SET url = $2, events = $3, enabled = $4, updated_at = now(), updated_by = $5 WHERE w.id = $1 RETURNING ${COLUMNS}`, [id, b.url, b.events, b.enabled, me.userId]);
      await audit(tx, me, 'update', 'webhook', id, before, w);
      return w;
    });
  }

  @Need('integration:write') @Delete(':id') @HttpCode(204)
  async remove(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    await inTenant(me, async (tx) => {
      const w = await tx.one(`DELETE FROM webhooks w WHERE w.id = $1 RETURNING ${COLUMNS}`, [id]);
      if (!w) throw notFound('webhook');
      await audit(tx, me, 'delete', 'webhook', id, w);
    });
  }

  @Need('integration:write') @Post(':id/test') @HttpCode(202)
  test(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    return inTenant(me, async (tx, tenantId) => {
      if (!await tx.one('SELECT 1 FROM webhooks WHERE id = $1 AND enabled', [id])) throw new Problem(409, 'WEBHOOK_OFF', 'Webhook đang tắt hoặc không còn');
      const waiting = (await tx.one(`SELECT count(*) AS n FROM webhook_deliveries WHERE webhook_id = $1 AND event = 'ping' AND created_at > now() - interval '1 minute'`, [id]))!.n;
      if (waiting >= 5) throw new Problem(429, 'RATE_LIMITED', 'Bạn thao tác quá nhanh, hãy thử lại sau ít phút');
      await tx.count(`INSERT INTO webhook_deliveries (id, tenant_id, webhook_id, event, data) VALUES ($1,$2,$3,'ping','{}')`, [uuid7(), tenantId, id]);
      return { queued: true };
    });
  }

  @Need('integration:write') @Get(':id/deliveries')
  deliveries(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    return inTenant(me, async (tx) => ({
      data: await tx.rows('SELECT id, event, created_at, attempts, next_try_at, delivered_at, result FROM webhook_deliveries WHERE webhook_id = $1 ORDER BY created_at DESC LIMIT 50', [id]), next_cursor: null,
    }));
  }
}
