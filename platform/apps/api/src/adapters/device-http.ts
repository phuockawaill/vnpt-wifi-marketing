// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { X509Certificate } from 'node:crypto';
import http from 'node:http';
import net, { isIP } from 'node:net';
import tls from 'node:tls';
import { config } from '../config.js';
import { guardedLookup, isPublicAddress } from '../safe-net.js';
import type { ConfigField } from './types.js';

const MAX_BODY = 5 * 1024 * 1024;
const REASONS: Record<string, string> = {
  ENOTFOUND: 'không tìm thấy tên miền', EAI_AGAIN: 'không tìm thấy tên miền', ECONNREFUSED: 'thiết bị từ chối kết nối, hãy kiểm tra cổng', ECONNRESET: 'thiết bị ngắt kết nối',
  EHOSTUNREACH: 'không có đường tới thiết bị', ENETUNREACH: 'không có đường tới thiết bị', ABORT_ERR: 'thiết bị không trả lời kịp', EPROTO: 'cổng này không nói HTTPS',
};
export interface Reply { status: number; headers: http.IncomingHttpHeaders; body: any }

/** Ô nhập dùng chung cho bộ điều khiển dùng chứng chỉ tự ký. */
export const fingerprintField: ConfigField = {
  key: 'fingerprint', label: 'Dấu vân tay chứng chỉ (SHA-256)', type: 'text',
  help: 'Chỉ cần khi thiết bị dùng chứng chỉ tự ký. Để trống, bấm Kiểm tra: phần mềm sẽ cho biết dấu vân tay để bạn đối chiếu rồi chép vào đây.',
};
const clean = (f: string) => f.replace(/[^0-9a-f]/gi, '').toUpperCase();

/** Mở kết nối TLS và kiểm tra chứng chỉ xong mới trả về, nên khóa API không bao giờ tới tay máy lạ. */
function openTls(u: URL, fingerprint: string, signal: AbortSignal): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const host = u.hostname.replace(/^\[|\]$/g, '');
    const raw = net.connect({ host, port: Number(u.port) || 443, lookup: guardedLookup(config.DEVICE_ALLOW_PRIVATE), signal });
    const s = tls.connect({ socket: raw, host, servername: isIP(host) ? undefined : host, rejectUnauthorized: false });
    const fail = (e: Error) => { s.destroy(); raw.destroy(); reject(e); };
    raw.on('error', fail);
    s.on('error', fail);
    s.once('secureConnect', () => {
      const cert = s.getPeerCertificate();
      const seen = cert.raw ? new X509Certificate(cert.raw).fingerprint256 : '';
      if (fingerprint ? clean(fingerprint) === clean(seen) : s.authorized) return resolve(s);
      fail(new Error(fingerprint
        ? `chứng chỉ của thiết bị đã đổi, không khớp dấu vân tay đã lưu. Dấu vân tay hiện tại: ${seen}`
        : `không tin được chứng chỉ của thiết bị (${s.authorizationError}). Nếu đúng là thiết bị của bạn, chép dấu vân tay này vào cấu hình: ${seen}`));
    });
  });
}

/** Gọi API của thiết bị. Không đi theo chuyển hướng. Lỗi mạng trở thành câu tiếng Việt đọc được. */
export async function callDevice(url: string, o: { method?: string; headers?: Record<string, string>; json?: unknown; fingerprint?: string; signal: AbortSignal }): Promise<Reply> {
  const u = new URL(url);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !config.DEVICE_ALLOW_PRIVATE && !isPublicAddress(host)) throw new Error('địa chỉ nằm trong mạng nội bộ mà máy chủ này không với tới được');
  try {
    const socket = u.protocol === 'https:' ? await openTls(u, o.fingerprint ?? '', o.signal) : null;
    return await new Promise<Reply>((resolve, reject) => {
      const body = o.json === undefined ? undefined : JSON.stringify(o.json);
      const options = { method: o.method ?? 'GET', signal: o.signal, headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }), ...o.headers } };
      const done = (res: http.IncomingMessage) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => { if ((size += c.length) > MAX_BODY) res.destroy(new Error('thiết bị trả lời quá dài')); else chunks.push(c); });
        res.on('error', reject);
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString();
          let parsed: unknown = null;
          try { parsed = text ? JSON.parse(text) : null; } catch { /* trang lỗi dạng HTML: chỉ cần mã trạng thái */ }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: parsed });
        });
      };
      // Đã có sẵn đường truyền TLS thì chỉ nói HTTP trên đó, không để thư viện tự mở kết nối khác.
      const req = socket ? http.request({ ...options, headers: { Host: u.host, Connection: 'close', ...options.headers }, path: u.pathname + u.search, createConnection: () => socket }, done)
        : http.request(u, { ...options, agent: false, lookup: guardedLookup(config.DEVICE_ALLOW_PRIVATE) }, done);
      req.on('error', reject);
      req.end(body);
    });
  } catch (e) {
    const x = e as NodeJS.ErrnoException;
    throw new Error(o.signal.aborted ? REASONS.ABORT_ERR : REASONS[x.code ?? ''] ?? x.message);
  }
}

/**
 * Địa chỉ đăng nhập mà thiết bị ghi trong lượt chuyển hướng. Chỉ nhận địa chỉ IP nội bộ hoặc đúng tên miền đã khai,
 * để không ai mượn cổng khách chuyển người dùng sang trang lạ.
 */
export function loginHost(host: string, known = ''): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  return (!!known && h === known.trim().toLowerCase()) || (isIP(h) === 4 && !isPublicAddress(h));
}
