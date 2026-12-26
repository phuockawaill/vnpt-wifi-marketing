// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import dgram from 'node:dgram';
import { noteCall } from './adapters/heard.js';
import type { Grant } from './adapters/types.js';
import { config } from './config.js';
import { radiusKey } from './crypto.js';
import { noteUsage } from './device-log.js';
import { findNetwork } from './portal-cache.js';
import { normalizeMac } from './util.js';

/**
 * Máy chủ RADIUS nhỏ cho các hãng xác thực khách bằng RADIUS (RFC 2865, 2866, 2869).
 * Cổng khách cấp cho mỗi lượt một tài khoản dùng tạm; hạn, tốc độ và dung lượng nằm ngay trong tên đăng nhập, mật khẩu là chữ ký của tên đó,
 * nên không phải lưu gì và thiết bị hỏi lại lúc nào cũng trả lời được. Khóa chung của mỗi mạng suy ra từ khóa chính của hệ thống.
 */
const mac12 = (label: string, value: string) => createHmac('sha256', radiusKey).update(`radius-${label}|${value}`).digest().subarray(0, 12);
export const radiusSecret = (networkKey: string) => mac12('secret', networkKey).toString('hex');
const macTag = (mac: string | null) => (mac ? mac12('mac', mac).subarray(0, 4) : Buffer.alloc(4));
const passwordOf = (username: string) => mac12('password', username).toString('base64url');

export function issueAccount(networkKey: string, mac: string | null, g: Grant, now = Date.now()) {
  const b = Buffer.alloc(16);
  [Math.floor(now / 1000) + g.durationMin * 60, g.quotaMb, g.downKbps, g.upKbps].forEach((n, i) => b.writeUInt32BE(n, i * 4));
  const username = `${networkKey}.${Buffer.concat([b, macTag(mac)]).toString('base64url')}`;
  return { username, password: passwordOf(username) };
}
function readAccount(username: string) {
  const b = Buffer.from(username.split('.')[1] ?? '', 'base64url');
  return b.length === 20 ? { until: b.readUInt32BE(0), quotaMb: b.readUInt32BE(4), downKbps: b.readUInt32BE(8), upKbps: b.readUInt32BE(12), tag: b.subarray(16) } : null;
}

// ---- Gói tin
const md5 = (...parts: (Buffer | string)[]) => parts.reduce((h, p) => h.update(p), createHash('md5')).digest();
const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);
interface Attr { type: number; at: number; value: Buffer }
function attributes(p: Buffer): Attr[] | null {
  const out: Attr[] = [];
  for (let i = 20; i < p.length;) {
    const n = p[i + 1] ?? 0;
    if (n < 2 || i + n > p.length) return null;
    out.push({ type: p[i]!, at: i, value: p.subarray(i + 2, i + n) });
    i += n;
  }
  return out;
}
const attr = (type: number, value: Buffer) => Buffer.concat([Buffer.from([type, value.length + 2]), value]);
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(Math.min(n, 0xffffffff)); return b; };
const vsa = (vendor: number, type: number, value: Buffer) => attr(26, Buffer.concat([u32(vendor), attr(type, value)]));

/** Mọi câu trả lời đều có Message-Authenticator, đặt đầu tiên: thiết bị đã vá lỗi BlastRADIUS bắt buộc phải có. */
function reply(code: number, req: Buffer, secret: string, attrs: Buffer[], signed: boolean) {
  const body = Buffer.concat([...(signed ? [attr(80, Buffer.alloc(16))] : []), ...attrs]);
  const p = Buffer.concat([Buffer.from([code, req[1]!, 0, 0]), req.subarray(4, 20), body]);
  p.writeUInt16BE(p.length, 2);
  if (signed) createHmac('md5', secret).update(p).digest().copy(p, 22);
  md5(p, secret).copy(p, 4);
  return p;
}
function pap(value: Buffer, authenticator: Buffer, secret: string) {
  const out = Buffer.alloc(value.length);
  let last = authenticator;
  for (let i = 0; i < value.length; i += 16) {
    const pad = md5(secret, last);
    last = value.subarray(i, i + 16);
    for (let k = 0; k < last.length; k++) out[i + k] = last[k]! ^ pad[k]!;
  }
  const end = out.indexOf(0);
  return end < 0 ? out : out.subarray(0, end);
}

/** Trả về null thì im lặng, như RFC yêu cầu với gói sai chữ ký hoặc từ thiết bị không quen. */
export async function answer(raw: Buffer): Promise<Buffer | null> {
  const size = raw.length >= 20 ? raw.readUInt16BE(2) : 0;
  if (size < 20 || size > raw.length) return null;
  const p = raw.subarray(0, size);
  const list = attributes(p);
  const get = (type: number) => list?.find((a) => a.type === type)?.value;
  const username = get(1)?.toString() ?? '';
  const key = username.split('.')[0]!;
  if (!list || !key || key.length > 50) return null;
  const n = await findNetwork(key);
  if (!n) return null;
  const secret = radiusSecret(key);
  const authenticator = p.subarray(4, 20);
  const nas = get(32)?.toString() || (get(4)?.length === 4 ? [...get(4)!].join('.') : '');

  if (p[0] === 4) { // Accounting-Request
    const blank = Buffer.from(p);
    blank.fill(0, 4, 20);
    if (!same(md5(blank, secret), authenticator)) return null;
    const num = (type: number) => { const v = get(type); return v?.length === 4 ? v.readUInt32BE(0) : 0; };
    const status = num(40), id = get(44)?.toString('hex');
    // 1 bắt đầu, 2 kết thúc, 3 giữa chừng. Input là dữ liệu khách gửi lên, Gigawords (52, 53) là phần trên 4 GB.
    if (id && status >= 1 && status <= 3) noteUsage(n as { id: string; tenant_id: string }, `${username}|${nas}|${id}`, { seconds: num(46), down: num(53) * 2 ** 32 + num(43), up: num(52) * 2 ** 32 + num(42), ended: status === 2 });
    return reply(5, p, secret, [], false);
  }
  if (p[0] !== 1) return null;
  const sign = list.find((a) => a.type === 80);
  if (sign) {
    const blank = Buffer.from(p);
    blank.fill(0, sign.at + 2, sign.at + 18);
    if (sign.value.length !== 16 || !same(createHmac('md5', secret).update(blank).digest(), sign.value)) {
      noteCall(key, 'refused', nas, 'khóa chung RADIUS trên thiết bị chưa đúng');
      return null;
    }
  }
  const refuse = (reason: string) => { noteCall(key, 'refused', nas, reason); return reply(3, p, secret, [], true); };
  const expected = passwordOf(username);
  const chap = get(3);
  const given = get(2);
  const ok = chap ? chap.length === 17 && same(md5(chap.subarray(0, 1), expected, get(60) ?? authenticator), chap.subarray(1))
    : !!given && given.length % 16 === 0 && same(pap(given, authenticator, secret), Buffer.from(expected));
  const a = readAccount(username);
  if (!ok || !a) return refuse(sign ? 'tài khoản không phải do trang chào cấp' : 'mật khẩu không khớp, thường do khóa chung RADIUS trên thiết bị chưa đúng');
  const left = a.until - Math.floor(Date.now() / 1000);
  if (left <= 0) return refuse('lượt truy cập đã hết giờ');
  const mac = normalizeMac(get(31)?.toString());
  if (mac && !same(a.tag, Buffer.alloc(4)) && !same(a.tag, macTag(mac))) return refuse('tài khoản được cấp cho máy khác');

  const out = [attr(27, u32(left)), attr(85, u32(300))]; // Session-Timeout, Acct-Interim-Interval
  if (a.upKbps) out.push(vsa(14122, 7, u32(a.upKbps * 1000))); // WISPr-Bandwidth-Max-Up, -Down: bit mỗi giây
  if (a.downKbps) out.push(vsa(14122, 8, u32(a.downKbps * 1000)));
  if (a.quotaMb && n.vendor === 'mikrotik') {
    const bytes = a.quotaMb * 1_000_000;
    out.push(vsa(14988, 17, u32(bytes % 2 ** 32)), vsa(14988, 18, u32(Math.floor(bytes / 2 ** 32)))); // Mikrotik-Total-Limit, -Gigawords
  }
  if (a.quotaMb && n.vendor === 'coova') out.push(vsa(14559, 3, u32(a.quotaMb * 1_000_000))); // ChilliSpot-Max-Total-Octets
  noteCall(key, 'auth', nas);
  return reply(2, p, secret, out, true);
}

export function startRadius(port = config.RADIUS_PORT) {
  if (!port) return () => {};
  const sockets = [port, port + 1].map((at) => {
    const s = dgram.createSocket('udp4');
    s.on('message', (m, from) => { answer(m).then((r) => { if (r) s.send(r, from.port, from.address); }, (e) => console.error('RADIUS lỗi:', e.message)); });
    s.on('error', (e) => console.error(`RADIUS cổng ${at} lỗi:`, e.message));
    s.bind(at);
    return s;
  });
  console.log(`RADIUS đang nghe ở cổng UDP ${port} và ${port + 1}`);
  return () => { for (const s of sockets) s.close(); };
}
