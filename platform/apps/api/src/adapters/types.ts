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
}
export type AdapterConfig = Record<string, string>;

export interface RedirectContext {
  clientMac: string | null;
  apMac: string | null;
  ssid: string;
  clientIp: string;
  loginUrl: string | null;
  originalUrl: string | null;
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

export interface ControllerAdapter {
  id: string;
  displayName: string;
  /** Đoạn đầu địa chỉ cổng khách khai báo trên thiết bị. Mặc định là 'p'. */
  portalPath?: string;
  configFields: ConfigField[];
  parseRedirect(query: Record<string, string>): RedirectContext;
  authorize(cfg: AdapterConfig, ctx: RedirectContext, grant: Grant, signal: AbortSignal, networkKey: string): Promise<AuthResult>;
  verify(cfg: AdapterConfig, signal: AbortSignal, networkKey: string): Promise<{ ok: boolean; message: string }>;
  walledGarden(): string[];
  setupSteps(portalUrl: string): string[];
}
