// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
export function normalizeMac(raw: unknown): string | null {
  const s = String(raw ?? '').trim();
  if (!/^[0-9a-fA-F]{2}([:.\- ]?[0-9a-fA-F]{2}){5}$/.test(s) && !/^([0-9a-fA-F]{4}\.){2}[0-9a-fA-F]{4}$/.test(s)) return null;
  return s.replace(/[^0-9a-fA-F]/g, '').toUpperCase().match(/../g)!.join(':');
}

export function httpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 2000) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

export function parseUserAgent(ua: string) {
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows'
    : /Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Khác';
  const device = /iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua)) ? 'tablet'
    : /Mobi|iPhone|iPod/.test(ua) ? 'phone' : 'desktop';
  const browser = /Edg/.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox|FxiOS/.test(ua) ? 'Firefox'
    : /Chrome|CriOS/.test(ua) ? 'Chrome' : /AppleWebKit/.test(ua) ? 'Safari' : 'Khác';
  return { os, device, browser };
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

/** Logo của đơn vị ở đầu trang công khai; chưa có thì dùng hình sóng WiFi. */
export const brandMark = (logo?: string | null) => (logo ? `<img class="logo" src="/media/${logo}/480" alt="">`
  : '<svg class="mark" viewBox="0 0 48 48" aria-hidden="true"><path d="M6 19a26 26 0 0 1 36 0M12.5 26a17 17 0 0 1 23 0M19 33a8 8 0 0 1 10 0"/><circle cx="24" cy="39" r="2.6"/></svg>');
