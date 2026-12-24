// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
/** Hợp đồng chung cho mọi hãng controller (mục 6.1 của SRS). Thêm hãng = thêm một file và ghi vào index.ts. */
export interface ConfigField {
  key: string;
  label: string;
  type: 'text' | 'url' | 'number' | 'select';
  required?: boolean;
  /** Mã hóa khi lưu và không bao giờ trả về qua API. */
  secret?: boolean;
  options?: { value: string; label: string }[];
  help?: string;
  /** Chỉ hiện và chỉ kiểm tra khi trường `key` đang có một trong các giá trị này. */
  when?: { key: string; in: string[] };
}
export type AdapterConfig = Record<string, string>;

export interface RedirectContext {
  clientMac: string | null;
  apMac: string | null;
  ssid: string;
  clientIp: string;
  loginUrl: string | null;
  originalUrl: string | null;
  /** Tham số riêng của hãng cần gửi trả nguyên văn khi cấp quyền. */
  vendor?: Record<string, string>;
  /** Địa chỉ gốc của cổng khách khi đơn vị dùng tên miền riêng. */
  base?: string;
}
export interface Grant {
  durationMin: number;
  /** 0 = không giới hạn */
  downKbps: number;
  upKbps: number;
  quotaMb: number;
}
export type AuthResult =
  | { ok: true; mode: 'done' }
  | { ok: true; mode: 'browser_post'; postUrl: string; fields: Record<string, string> }
  /** Trình duyệt của khách mở địa chỉ này trên thiết bị để nhận quyền vào mạng. */
  | { ok: true; mode: 'browser_get'; url: string }
  | { ok: false; errorCode: string };

/** Thiết bị mà bộ điều khiển đang quản lý. `online` là null khi hãng không cho biết. */
export interface Device { mac: string; name: string; model: string; ip: string; online: boolean | null }

export interface ControllerAdapter {
  id: string;
  displayName: string;
  /** Mức độ đã thử, hiện cho người dùng khi chọn hãng. device: chạy trọn trên máy thật; partial: máy thật đã nhận cấu hình; simulated: mới thử với máy giả lập viết theo tài liệu hãng. */
  tested: 'device' | 'partial' | 'simulated';
  /** Các giới hạn mà cách nối này áp được lên thiết bị. */
  limits: { time: boolean; speed: boolean; quota: boolean };
  /** Cách nối này cần máy chủ RADIUS của phần mềm. */
  radius?(cfg: AdapterConfig): boolean;
  /** Thời gian chờ mỗi lần mở mạng, mặc định 3 giây. */
  timeoutMs?: number;
  /** Có API để hỏi trạng thái định kỳ. */
  monitored?(cfg: AdapterConfig): boolean;
  devices?(cfg: AdapterConfig, signal: AbortSignal): Promise<Device[]>;
  /** Đoạn đầu địa chỉ cổng khách khai báo trên thiết bị. Mặc định là 'p'. */
  portalPath?: string;
  /** Thiết bị không cho cổng khách biết khách vào bằng sóng (SSID) nào. */
  noSsid?: boolean;
  configFields: ConfigField[];
  parseRedirect(query: Record<string, string>): RedirectContext;
  authorize(cfg: AdapterConfig, ctx: RedirectContext, grant: Grant, signal: AbortSignal, networkKey: string): Promise<AuthResult>;
  verify(cfg: AdapterConfig, signal: AbortSignal, networkKey: string): Promise<{ ok: boolean; message: string }>;
  walledGarden(): string[];
  setupSteps(portalUrl: string, cfg: AdapterConfig): string[];
  /** File cần chép lên thiết bị. */
  files?(portalUrl: string, cfg: AdapterConfig): { name: string; content: string }[];
}
