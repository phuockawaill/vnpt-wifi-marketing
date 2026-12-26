// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import http from 'node:http';
import { adapters } from './adapters/index.js';
import { heard, working, ago } from './adapters/heard.js';
import { sampleRedirect } from './adapters/samples.js';
import { config, isHttps } from './config.js';
import { hashDevice } from './crypto.js';
import { asSystem, Row, Tx } from './db.js';
import { Actor, inTenant, Me, Need, notFound, uuidParam } from './http.js';
import { mailReady } from './mail.js';
import { runningAt } from './network-campaigns.js';
import { fullConfig } from './networks.js';
import { findAp, findNetwork } from './portal-cache.js';
import { pickAd } from './portal.js';
import { CHANNELS } from './messaging.js';
import { FAILURES_TO_WARN } from './state.js';
import { parseUserAgent } from './util.js';

/** ok: đã đạt. warn: chạy được nhưng nên xử lý trước khi phục vụ khách. bad: phải xử lý xong mới cho khách dùng. */
export interface Step { level: 'ok' | 'warn' | 'bad'; name: string; text: string }
const step = (level: Step['level'], name: string, text: string): Step => ({ level, name, text });
const count = (n: number) => n.toLocaleString('vi-VN');
const size = (b: number) => (b < 1e9 ? `${(b / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} MB` : `${(b / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} GB`);

type Port80 = 'ok' | 'redirect' | 'unknown';
let port80: { at: number; is: Promise<Port80> } | null = null;
/** Tự gọi địa chỉ công khai của mình như một AP Ruijie: phải trả lời ngay ở HTTP cổng 80, không chuyển sang HTTPS. */
function httpForDevices(): Promise<Port80> {
  if (port80 && Date.now() - port80.at < 600_000) return port80.is;
  const u = new URL(config.PUBLIC_URL);
  const is = new Promise<Port80>((resolve) => {
    const req = http.get({ host: u.hostname.replace(/^\[|\]$/g, ''), port: isHttps ? 80 : Number(u.port) || 80, path: '/wifidog/kiem-tra/ping', timeout: 4000, agent: false }, (res) => {
      res.resume();
      resolve(res.statusCode === 200 ? 'ok' : (res.statusCode ?? 0) >= 300 && res.statusCode! < 400 ? 'redirect' : 'unknown');
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve('unknown'));
    req.on('close', () => resolve('unknown'));
  });
  port80 = { at: Date.now(), is };
  return is;
}

export async function serverSteps(): Promise<Step[]> {
  const web = await httpForDevices();
  const real = CHANNELS.some((c) => c.id !== 'simulator');
  return [
    isHttps ? step('ok', 'Trang chào HTTPS', 'Điện thoại mở được trang chào an toàn') : step('bad', 'Trang chào HTTPS', 'Địa chỉ công khai chưa có HTTPS'),
    web === 'ok' ? step('ok', 'HTTP cho AP Ruijie, WiFiDog', 'AP gọi được máy chủ ở cổng 80')
      : web === 'redirect' ? step('warn', 'HTTP cho AP Ruijie, WiFiDog', 'Máy chủ này chuyển mọi lượt gọi sang HTTPS, AP chỉ nói HTTP sẽ không mở được mạng. Cần máy chủ riêng')
        : step('warn', 'HTTP cho AP Ruijie, WiFiDog', 'Máy chủ không tự gọi được địa chỉ công khai của mình, hãy thử từ mạng khác'),
    config.RADIUS_PORT ? step('ok', 'RADIUS', `Đang nghe ở cổng UDP ${config.RADIUS_PORT} và ${config.RADIUS_PORT + 1}`)
      : step('warn', 'RADIUS', 'Chưa bật. Aruba, Cisco 9800, Ruckus, Fortinet, Cambium, Grandstream, CoovaChilli cần có. Phải chạy trên máy chủ riêng'),
    mailReady ? step('ok', 'Gửi email', 'Đã cấu hình') : step('warn', 'Gửi email', 'Chưa cấu hình, nên không gửi được báo cáo, cảnh báo và thư quên mật khẩu'),
    real ? step('ok', 'SMS, Zalo', 'Đã nối nhà cung cấp') : step('warn', 'SMS, Zalo', 'Đang giả lập, chưa gửi tin thật tới khách'),
    ...(config.DEMO_PASSWORD ? [step('warn', 'Dữ liệu', 'Đang có dữ liệu và tài khoản mẫu, chỉ hợp để xem thử')] : []),
    ...(process.env.RENDER ? [step('warn', 'Nơi đặt máy chủ', 'Render là nơi xem thử. Dữ liệu khách thật cần máy chủ tại Việt Nam')] : []),
  ];
}

const usageOf = (tx: Tx) => tx.rows(
  `SELECT network_id, count(*) AS sessions, sum(bytes_down + bytes_up)::float8 AS bytes FROM device_sessions WHERE updated_at > now() - interval '24 hours' GROUP BY 1`);
const NETWORKS = `SELECT n.*, (SELECT count(*) FROM access_points a JOIN locations l ON l.id = a.location_id WHERE l.network_id = n.id AND a.deleted_at IS NULL AND l.deleted_at IS NULL) AS aps,
    (SELECT m.mac FROM ap_macs m JOIN access_points a ON a.id = m.ap_id JOIN locations l ON l.id = a.location_id WHERE l.network_id = n.id AND a.deleted_at IS NULL AND l.deleted_at IS NULL ORDER BY a.name LIMIT 1) AS first_mac
  FROM networks n WHERE n.deleted_at IS NULL`;

/** Phần chung của trang tổng hợp và lượt chạy thử: mọi thứ biết được mà không phải gọi tới thiết bị. */
async function setupSteps(n: Row, running: string[], used?: Row): Promise<Step[]> {
  const a = adapters.get(n.vendor);
  if (!a) return [step('bad', 'Hãng', 'Hãng này không còn được hỗ trợ')];
  const cfg = fullConfig(n);
  const live = await findNetwork(n.network_key);
  const calls = heard(n.network_key);
  const out: Step[] = [];
  if (a.radius?.(cfg) && !config.RADIUS_PORT) out.push(step('bad', 'Cách nối', `${a.displayName} cần RADIUS, máy chủ này chưa bật`));
  else if (a.portalPath === 'wifidog' && await httpForDevices() === 'redirect') out.push(step('warn', 'Cách nối', 'AP có thể gọi máy chủ qua HTTP cổng 80, nhưng máy chủ này chuyển sang HTTPS. Phải thử bằng điện thoại mới chắc'));
  else out.push(step('ok', 'Cách nối', `Máy chủ này nối được ${a.displayName}`));
  out.push(n.aps ? step('ok', 'Khai báo AP', `${count(n.aps)} AP`) : step('bad', 'Khai báo AP', 'Chưa có AP nào, nên không biết khách đang ở đâu'));
  out.push(!live?.licensed ? step('bad', 'License', 'Đã hết hạn hoặc chưa cấp, khách chỉ thấy trang mặc định') : running.length ? step('ok', 'Chiến dịch', `${count(running.length)} chiến dịch đang chạy`) : step('warn', 'Chiến dịch', 'Chưa có chiến dịch chạy ở đây, khách thấy trang kết nối mặc định'));
  if (!live?.policy_version) out.push(step('warn', 'Chính sách dữ liệu', 'Chưa có, nên khảo sát, mã điện thoại và đăng nhập mạng xã hội đang bị ẩn'));
  if (n.check_failures >= FAILURES_TO_WARN) out.push(step('bad', 'Thiết bị điều khiển', n.check_message || 'Không trả lời'));
  const data = used ? `. 24 giờ qua thiết bị báo ${count(used.sessions)} phiên, ${size(used.bytes)}` : '';
  if (n.vendor === 'simulator') out.push(step('warn', 'Thiết bị thật', 'Đang dùng thiết bị giả lập'));
  else if (calls?.auth) out.push(step('ok', 'Thiết bị thật', `${working(calls.auth)}, thiết bị hỏi xác nhận khách ${ago(calls.auth)}${data}`));
  else if (calls?.refused) out.push(step('bad', 'Thiết bị thật', `Thiết bị bị từ chối ${ago(calls.refused)}: ${calls.reason}`));
  else if (calls?.login) out.push(step('warn', 'Thiết bị thật', `Khách tới trang chào ${ago(calls.login)}, chưa có xác nhận từ thiết bị`));
  else if (calls?.ping) out.push(step('warn', 'Thiết bị thật', `AP đã gọi tới máy chủ ${ago(calls.ping)}, chưa có khách nào vào`));
  else out.push(step('warn', 'Thiết bị thật', 'Chưa có thiết bị hay điện thoại nào tới. Hãy cho một điện thoại vào WiFi'));
  return out;
}

const WHY: Record<string, string> = { RADIUS_OFF: 'Máy chủ này chưa bật RADIUS', NOT_FROM_DEVICE: 'Không đủ thông tin để mở mạng, hãy xem lại cấu hình', SIMULATED: 'Thiết bị giả lập đang đặt ở chế độ báo lỗi' };
const PHONE = '02:00:00:00:00:FE';

/** Đi hết đường của một khách mới, bằng đúng mã của cổng khách, nhưng không ghi số liệu và không mở mạng cho ai. */
async function walk(n: Row): Promise<Step[]> {
  const a = adapters.get(n.vendor)!;
  const cfg = fullConfig(n);
  const live = await findNetwork(n.network_key);
  const mac = String(n.first_mac ?? '02:00:00:00:00:FD').toUpperCase();
  const sample = sampleRedirect(n.vendor, PHONE, mac, (n.ssids as { name: string }[])[0]?.name ?? 'WiFi');
  if (!live || !sample) return [step('bad', 'Trang chào', 'Không mở được trang chào của mạng này')];
  const ctx = a.parseRedirect(sample);
  const out = [step(ctx.clientMac ? 'ok' : 'bad', '1. Khách được chuyển tới trang chào', ctx.clientMac ? 'Đọc đúng thông tin thiết bị gửi sang' : 'Không đọc được thông tin thiết bị gửi sang')];
  const ap = n.first_mac && ctx.apMac ? await findAp(n.id, ctx.apMac) : null;
  out.push(ap ? step('ok', '2. Nhận ra nơi khách đứng', ap.name) : step('bad', '2. Nhận ra nơi khách đứng', n.first_mac ? 'Không nhận ra AP đã khai' : 'Chưa khai báo AP nào'));
  const ad = await pickAd(live, { ap_id: ap?.ap_id ?? null, ssid: null, location_id: ap?.location_id ?? null, category: ap?.category ?? '', ward: ap?.ward ?? '' }, hashDevice(PHONE), parseUserAgent('Mozilla/5.0 (Linux; Android 14) AppleWebKit Chrome/130 Mobile'));
  const name = ad && (await asSystem((tx) => tx.one('SELECT name FROM campaigns WHERE id = $1', [ad.campaign.id])))?.name;
  out.push(name ? step('ok', '3. Hiện quảng cáo', name) : step('warn', '3. Hiện quảng cáo', 'Lúc này khách mới thấy trang kết nối mặc định'));
  const signal = AbortSignal.timeout(15_000);
  const asks = !!a.monitored?.(cfg);
  try {
    // Bộ điều khiển có API thì chỉ hỏi thăm. Mọi hãng còn lại chỉ tạo địa chỉ hoặc tài khoản cho trình duyệt, không đụng tới thiết bị.
    if (asks || n.vendor === 'simulator') {
      const v = await a.verify(cfg, signal, n.network_key);
      out.push(step(v.ok ? 'ok' : asks && a.portalPath ? 'warn' : 'bad', '4. Mở mạng', v.message));
    }
    if (!asks || a.portalPath) {
      const r = await a.authorize(cfg, ctx, { durationMin: 1, downKbps: 0, upKbps: 0, quotaMb: 0 }, signal, n.network_key);
      out.push(r.ok ? step('ok', '4. Mở mạng', r.mode === 'done' ? 'Thiết bị giả lập đã mở' : 'Đã tạo đúng lệnh mở mạng. Máy thật nhận hay không thì phải thử bằng điện thoại') : step('bad', '4. Mở mạng', WHY[r.errorCode] ?? `Thiết bị báo lỗi ${r.errorCode}`));
    }
  } catch (e) {
    out.push(step('bad', '4. Mở mạng', (e as Error).message));
  }
  return out;
}

@Controller('api/v1')
export class ReadinessController {
  @Need('network:read') @Get('readiness')
  async all(@Me() me: Actor) {
    const { list, running, used } = await inTenant(me, async (tx) => {
      const list = await tx.rows(`${NETWORKS} ORDER BY n.name, n.id LIMIT 200`);
      return { list, running: await runningAt(tx, list.map((n) => n.id)), used: new Map((await usageOf(tx)).map((u) => [u.network_id, u])) };
    });
    return {
      server: await serverSteps(),
      networks: await Promise.all(list.map(async (n) => ({ id: n.id, name: n.name, vendor: adapters.get(n.vendor)?.displayName ?? n.vendor, tested: adapters.get(n.vendor)?.tested, steps: await setupSteps(n, running.get(n.id) ?? [], used.get(n.id)) }))),
    };
  }

  @Need('network:write') @Post('networks/:id/dry-run') @HttpCode(200)
  async dryRun(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    const n = await inTenant(me, (tx) => tx.one(`${NETWORKS} AND n.id = $1`, [id]));
    if (!n) throw notFound('Wifi Network');
    return { steps: await walk(n) };
  }
}
