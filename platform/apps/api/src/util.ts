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
