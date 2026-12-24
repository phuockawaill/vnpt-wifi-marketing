// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { config } from './config.js';

const master = Buffer.from(config.MASTER_KEY, 'base64');
const derive = (purpose: string) => Buffer.from(hkdfSync('sha256', master, '', `wifi:${purpose}`, 32));

export const jwtKey = derive('jwt');
export const domainKey = derive('domain');
export const radiusKey = derive('radius');
export const portalTokenKey = derive('wifidog-token');
const macKey = derive('device-hash');
const piiKey = derive('pii-hash');
const boxKeys = { secrets: derive('secrets'), portal: derive('portal-session'), pii: derive('pii') };

/** AES-256-GCM. `aad` gắn bản mã với bản ghi, để không chép được sang bản ghi khác. */
export function seal(box: keyof typeof boxKeys, plain: string, aad: string): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', boxKeys[box], iv).setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
export function open(box: keyof typeof boxKeys, data: Buffer, aad: string): string {
  const d = createDecipheriv('aes-256-gcm', boxKeys[box], data.subarray(0, 12), { authTagLength: 16 })
    .setAAD(Buffer.from(aad))
    .setAuthTag(data.subarray(12, 28));
  return Buffer.concat([d.update(data.subarray(28)), d.final()]).toString('utf8');
}

export const newToken = () => randomBytes(32).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
/** Băm có khóa cho MAC của khách: tra cứu được nhưng không suy ngược ra MAC. */
export const hashDevice = (value: string) => createHmac('sha256', macKey).update(value).digest('base64url');

/** Băm có khóa cho SĐT và mã OTP. Tách theo tenant để không đối chiếu được khách giữa các đơn vị. */
export const hashPii = (tenantId: string, value: string) => createHmac('sha256', piiKey).update(`${tenantId}:${value}`).digest('base64url');

let lastMs = 0;
let seq = 0;
/** UUID v7: tăng dần theo thời gian, kể cả các mã sinh trong cùng một mili giây. */
export function uuid7(): string {
  const now = Date.now();
  if (now > lastMs) {
    lastMs = now;
    seq = randomBytes(2).readUInt16BE() & 0x7ff;
  } else if (++seq > 0xfff) {
    lastMs++;
    seq = 0;
  }
  const b = randomBytes(16);
  b.writeUIntBE(lastMs, 0, 6);
  b.writeUInt16BE(0x7000 | seq, 6);
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
