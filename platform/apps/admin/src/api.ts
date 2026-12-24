// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly errors: { field: string; message: string }[] = []) {
    super(message);
  }
}
export type Row = Record<string, any>;

// Access token chỉ nằm trong bộ nhớ; refresh token nằm trong cookie HttpOnly mà JavaScript không đọc được.
let token = '';
let tenantId = sessionStorage.getItem('tenant') ?? '';
let onSignedOut = () => {};
export const setSignedOut = (fn: () => void) => { onSignedOut = fn; };
export const getTenant = () => tenantId;
/** Chọn đơn vị cho mọi yêu cầu sau đó. Rỗng là khu quản trị hệ thống. Máy chủ tự suy ra quyền từ lựa chọn này. */
export function setTenant(id: string) {
  tenantId = id;
  if (id) sessionStorage.setItem('tenant', id);
  else sessionStorage.removeItem('tenant');
}

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (tenantId) headers['X-Tenant-Id'] = tenantId;
  const form = body instanceof FormData;
  if (body !== undefined && !form) headers['Content-Type'] = 'application/json';
  try {
    return await fetch(`/api/v1${path}`, { method, headers, body: body === undefined ? undefined : form ? body : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Không kết nối được tới máy chủ. Hãy kiểm tra mạng rồi thử lại.');
  }
}
async function check(r: Response) {
  if (r.ok) return r;
  const p = await r.json().catch(() => ({}));
  throw new ApiError(r.status, p.code ?? '', p.title ?? 'Máy chủ trả lời lỗi, hãy thử lại', p.errors);
}

let refreshing: Promise<boolean> | null = null;
export const refresh = () => (refreshing ??= (async () => {
  const r = await send('POST', '/auth/refresh');
  if (r.status === 401) return false;
  token = (await (await check(r)).json()).access_token;
  return true;
})().finally(() => { refreshing = null; }));

async function request(method: string, path: string, body?: unknown): Promise<Response> {
  let r = await send(method, path, body);
  if (r.status === 401 && token) {
    if (await refresh()) r = await send(method, path, body);
    if (r.status === 401) {
      token = '';
      onSignedOut();
    }
  }
  return check(r);
}
export async function api<T = Row>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await request(method, path, body);
  return (r.status === 204 ? undefined : r.json()) as T;
}
export async function download(path: string, name: string, body?: unknown) {
  const url = URL.createObjectURL(await (await request(body ? 'POST' : 'GET', path, body)).blob());
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export async function login(login: string, password: string, code?: string) {
  token = (await (await check(await send('POST', '/auth/login', { login, password, code }))).json()).access_token;
}
export async function logout(everywhere = false) {
  await api('POST', everywhere ? '/auth/logout-all' : '/auth/logout').catch(() => {});
  token = '';
  setTenant('');
  sessionStorage.removeItem('last-tenant');
}
