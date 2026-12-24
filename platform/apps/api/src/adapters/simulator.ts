// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { httpUrl, normalizeMac } from '../util.js';
import type { ControllerAdapter } from './types.js';

/** Thiết bị giả lập: chạy trọn luồng cổng khách mà không cần router thật. */
export const simulator: ControllerAdapter = {
  id: 'simulator',
  displayName: 'Thiết bị giả lập',
  tested: 'simulated',
  limits: { time: true, speed: true, quota: true },
  configFields: [
    {
      key: 'behavior', label: 'Khi khách bấm kết nối', type: 'select', required: true,
      options: [
        { value: 'ok', label: 'Mở mạng thành công' },
        { value: 'fail', label: 'Báo lỗi (thử màn hình lỗi)' },
        { value: 'timeout', label: 'Không trả lời (thử hết giờ chờ)' },
      ],
    },
    { key: 'password', label: 'Mật khẩu thiết bị', type: 'text', secret: true, help: 'Nhập "sai" để thử kiểm tra kết nối bị lỗi.' },
  ],
  parseRedirect: (q) => ({
    clientMac: normalizeMac(q.client_mac), apMac: normalizeMac(q.ap_mac), ssid: q.ssid ?? '',
    clientIp: q.client_ip ?? '', loginUrl: null, originalUrl: httpUrl(q.url),
  }),
  async authorize(cfg, _ctx, _grant, signal) {
    if (cfg.behavior === 'timeout') {
      await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    }
    return cfg.behavior === 'fail' ? { ok: false, errorCode: 'SIMULATED' } : { ok: true, mode: 'done' };
  },
  async verify(cfg) {
    return cfg.password === 'sai'
      ? { ok: false, message: 'Sai mật khẩu thiết bị (giả lập)' }
      : { ok: true, message: 'Thiết bị giả lập sẵn sàng' };
  },
  walledGarden: () => [],
  setupSteps: (portalUrl) => [
    'Tạo một địa điểm và một AP thuộc Wifi Network này.',
    `Mở địa chỉ sau trên điện thoại hoặc trình duyệt để đóng vai khách: ${portalUrl}?client_mac=02:00:00:00:00:01&ap_mac=<MAC của AP>`,
    'Bấm nút kết nối, rồi xem số liệu ở trang Tổng quan.',
  ],
};
