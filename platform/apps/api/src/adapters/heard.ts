// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
/** Lần gần nhất thiết bị gọi tới từng mạng, để người cài đặt biết đang vướng ở bước nào. */
interface Heard { login?: number; auth?: number; ping?: number; refused?: number; reason?: string; device?: string }
const heardFrom = new Map<string, Heard>();
const startedAt = Date.now();

export function noteCall(networkKey: string, call: 'login' | 'auth' | 'ping' | 'refused', device: string, reason = '') {
  if (!heardFrom.has(networkKey) && heardFrom.size > 5000) heardFrom.delete(heardFrom.keys().next().value!);
  const s = heardFrom.get(networkKey) ?? {};
  s[call] = Date.now();
  if (device) s.device = device.slice(0, 80);
  if (reason) s.reason = reason;
  heardFrom.set(networkKey, s);
}
export const heard = (networkKey: string) => heardFrom.get(networkKey);
export const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60_000);
  return m < 1 ? 'vừa xong' : m < 60 ? `${m} phút trước` : `${Math.round(m / 60)} giờ trước`;
};
export const sinceStart = () => ago(startedAt);

const NOBODY = () => `Chưa có khách nào tới trang chào, tính từ khi máy chủ khởi động (${sinceStart()}). Hãy cho một điện thoại vào WiFi rồi kiểm tra lại`;
/** Hãng không có API để hỏi và cũng không báo lại: chỉ biết khách đã tới được trang chào hay chưa. */
export function checkLogin(networkKey: string) {
  const s = heard(networkKey);
  return s?.login ? { ok: true, message: `Khách tới trang chào: ${ago(s.login)}. Thiết bị không báo lại kết quả mở mạng, hãy thử bằng điện thoại` } : { ok: false, message: NOBODY() };
}
export function checkRadius(networkKey: string, on: boolean) {
  if (!on) return { ok: false, message: 'Máy chủ này chưa bật RADIUS, nên thiết bị chưa xác thực được khách. Cần chạy trên máy chủ riêng, xem Hướng dẫn' };
  const s = heard(networkKey);
  if (!s) return { ok: false, message: NOBODY() };
  if (s.auth && s.auth >= (s.refused ?? 0)) return { ok: true, message: `Đang hoạt động. Thiết bị hỏi RADIUS: ${ago(s.auth)}` };
  if (s.refused) return { ok: false, message: `Thiết bị có hỏi RADIUS (${ago(s.refused)}) nhưng bị từ chối: ${s.reason}` };
  return { ok: false, message: `Khách đã tới trang chào (${ago(s.login!)}) nhưng thiết bị chưa hỏi RADIUS. Kiểm tra địa chỉ RADIUS và tường lửa cổng UDP` };
}
