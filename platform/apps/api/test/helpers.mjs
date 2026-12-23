import { spawn } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';

const url = process.env.TEST_DATABASE_URL;
if (!url || !/test/.test(new URL(url).pathname)) {
  throw new Error('Đặt TEST_DATABASE_URL trỏ tới một CSDL riêng có chữ "test" trong tên. Dữ liệu trong đó sẽ bị xóa.');
}
export const ADMIN = { login: 'admin', password: 'matkhau-kiemthu-1' };
const PASSWORD = 'nguoidung-123456';

export async function start({ port, reset = true, env = {} }) {
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  if (reset) await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  const base = `http://127.0.0.1:${port}`;
  let log = '';
  const child = spawn(process.execPath, [path.join(import.meta.dirname, '..', 'dist', 'main.js')], {
    env: { PATH: process.env.PATH, DATABASE_URL: url, MASTER_KEY: Buffer.alloc(32, 7).toString('base64'), PUBLIC_URL: base, PORT: port,
      INITIAL_ADMIN_EMAIL: 'admin@test.local', INITIAL_ADMIN_PASSWORD: ADMIN.password, ...env },
  });
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  for (let i = 0; ; i++) {
    if (await fetch(`${base}/healthz`).then((r) => r.ok, () => false)) break;
    if (i > 100 || child.exitCode !== null) {
      await db.end(); // còn kết nối thì tiến trình kiểm thử không tự thoát
      throw new Error(`Máy chủ không khởi động được:\n${log}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  // Ứng dụng luôn bật RLS; bài kiểm thử cần xem thẳng CSDL nên bật chế độ hệ thống cho kết nối này.
  await db.query(`SELECT set_config('app.bypass', 'on', false)`);

  async function call(method, p, { token, tenant, body, headers = {}, raw } = {}) {
    const res = await fetch(base + p, {
      method, redirect: 'manual',
      headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(tenant && { 'X-Tenant-Id': tenant }),
        ...(body && { 'Content-Type': 'application/json' }), ...headers },
      body: raw ?? (body && JSON.stringify(body)),
    });
    const type = res.headers.get('content-type') ?? '';
    return { status: res.status, headers: res.headers, body: /json/.test(type) ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  }
  async function login(login, password = PASSWORD) {
    const r = await call('POST', '/api/v1/auth/login', { body: { login, password } });
    return { ...r, token: r.body.access_token, cookie: r.headers.getSetCookie()[0]?.split(';')[0] };
  }
  const as = (token, tenant) => (method, p, body, extra) => call(method, p, { token, tenant, body, ...extra });
  const root = (await login(ADMIN.login, ADMIN.password)).token;

  /** Tạo tenant có license, quản trị viên và một Wifi Network giả lập. */
  async function tenant(code, max_aps = 100) {
    const t = (await as(root)('POST', '/api/v1/tenants', { name: `Đơn vị ${code}`, code })).body;
    await as(root)('PUT', `/api/v1/tenants/${t.id}/license`, { max_aps, starts_on: '2020-01-01', expires_on: '2099-12-31' });
    await user(t.id, `${code}-admin`, 'tenant_admin');
    const api = as((await login(`${code}-admin`)).token);
    const n = (await api('POST', '/api/v1/networks', { name: 'Mạng thử', vendor: 'simulator', config: { behavior: 'ok', password: 'bi-mat-xyz' }, session_defaults: {} })).body;
    return { id: t.id, api, network: n };
  }
  const user = async (tenantId, username, role) => (await as(root, tenantId)('POST', '/api/v1/users',
    { username, email: `${username}@test.local`, full_name: username, role, password: PASSWORD })).body;

  return {
    base, db, call, login, as, root, tenant, user, log: () => log,
    async stop() {
      child.kill('SIGTERM');
      if (child.exitCode === null) await new Promise((r) => child.on('exit', r));
      await db.end();
    },
  };
}
