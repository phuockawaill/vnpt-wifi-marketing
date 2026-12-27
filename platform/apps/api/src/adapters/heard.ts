// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
/** Lần gần nhất thiết bị gọi tới từng mạng, để người cài đặt biết đang vướng ở bước nào. device-log.ts ghi lại vào CSDL. */
export interface Heard { login?: number; auth?: number; ping?: number; refused?: number; reason?: string; device?: string; recent?: { at: number; what: string }[] }
const heardFrom = new Map<string, Heard>();
const changed = new Set<string>();

export function noteCall(networkKey: string, call: 'login' | 'auth' | 'ping' | 'refused', device: string, reason = '') {
  if (!heardFrom.has(networkKey) && heardFrom.size > 5000) heardFrom.delete(heardFrom.keys().next().value!);
  const s = heardFrom.get(networkKey) ?? {};
  s[call] = Date.now();
  if (device) s.device = device.slice(0, 80);
  if (reason) s.reason = reason;
  heardFrom.set(networkKey, s);
  changed.add(networkKey);
}
/** Nhật ký ngắn các lượt gọi của AP, kể cả lượt sai, để tìm lỗi lúc lắp đặt. Không ghi mã kết nối hay MAC của khách. */
export function noteTrace(networkKey: string, what: string) {
  const s = heardFrom.get(networkKey) ?? {};
  const last = s.recent?.at(-1), at = Date.now();
  s.recent = last?.what === what ? [...s.recent!.slice(0, -1), { at, what }] : [...(s.recent ?? []), { at, what: what.slice(0, 160) }].slice(-12);
  if (!heardFrom.has(networkKey)) heardFrom.set(networkKey, s);
  changed.add(networkKey);
}
export const heard = (networkKey: string) => heardFrom.get(networkKey);
/** Những gì đã lưu từ lần chạy trước. Lượt gọi vừa tới trong lúc nạp thì giữ, vì mới hơn. */
export const remember = (networkKey: string, calls: Heard) => heardFrom.set(networkKey, { ...calls, ...heardFrom.get(networkKey) });
export function takeChanged(): [string, Heard][] {
  const out = [...changed].flatMap((k): [string, Heard][] => { const h = heardFrom.get(k); return h ? [[k, { ...h }]] : []; });
  changed.clear();
  return out;
}
export const keepChanged = (list: [string, Heard][]) => list.forEach(([k]) => changed.add(k));

export const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60_000);
  return m < 1 ? 'vừa xong' : m < 60 ? `${m} phút trước` : m < 2880 ? `${Math.round(m / 60)} giờ trước` : `${Math.round(m / 1440)} ngày trước`;
};
/** Lâu không có khách thì không nói là đang chạy, chỉ nói lần cuối. */
export const working = (t: number) => (Date.now() - t < 86_400_000 ? 'Đang hoạt động' : 'Đã từng hoạt động');

const NOBODY = 'Chưa có khách nào tới trang chào. Hãy cho một điện thoại vào WiFi rồi kiểm tra lại';
/** Hãng không có API để hỏi và cũng không báo lại: chỉ biết khách đã tới được trang chào hay chưa. */
export function checkLogin(networkKey: string) {
  const s = heard(networkKey);
  return s?.login ? { ok: true, message: `Khách tới trang chào: ${ago(s.login)}. Thiết bị không báo lại kết quả mở mạng, hãy thử bằng điện thoại` } : { ok: false, message: NOBODY };
}
export function checkRadius(networkKey: string, on: boolean) {
  if (!on) return { ok: false, message: 'Máy chủ này chưa bật RADIUS, nên thiết bị chưa xác thực được khách. Cần chạy trên máy chủ riêng, xem Hướng dẫn' };
  const s = heard(networkKey);
  if (!s) return { ok: false, message: NOBODY };
  if (s.auth && s.auth >= (s.refused ?? 0)) return { ok: true, message: `${working(s.auth)}. Thiết bị hỏi RADIUS: ${ago(s.auth)}` };
  if (s.refused) return { ok: false, message: `Thiết bị có hỏi RADIUS (${ago(s.refused)}) nhưng bị từ chối: ${s.reason}` };
  return { ok: false, message: `Khách đã tới trang chào (${ago(s.login!)}) nhưng thiết bị chưa hỏi RADIUS. Kiểm tra địa chỉ RADIUS và tường lửa cổng UDP` };
}
