// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { config } from './config.js';

// Cột date trả về nguyên chuỗi YYYY-MM-DD, không đổi sang Date theo múi giờ máy chủ.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);
pg.types.setTypeParser(pg.types.builtins.INT8, Number);

export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  ssl: config.DATABASE_SSL ? true : undefined,
  max: 20,
  connectionTimeoutMillis: 3000,
  idleTimeoutMillis: 30_000,
  // Câu lệnh treo không được giữ kết nối mãi, để cổng khách luôn còn kết nối mà dùng.
  statement_timeout: 30_000,
  idle_in_transaction_session_timeout: 60_000,
  // Biên dịch câu lệnh lúc chạy tốn thời gian hơn phần tiết kiệm được ở cỡ dữ liệu này.
  options: '-c jit=off -c work_mem=16MB',
});
pool.on('error', (e) => console.error('Mất kết nối CSDL:', e.message));

export type Row = Record<string, any>;
export class Tx {
  constructor(private readonly c: pg.PoolClient) {}
  async rows<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.c.query<T>(sql, params)).rows;
  }
  async one<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.rows<T>(sql, params))[0];
  }
  async count(sql: string, params: unknown[] = []): Promise<number> {
    return (await this.c.query(sql, params)).rowCount ?? 0;
  }
}

async function transaction<T>(tenantId: string, bypass: boolean, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  let broken: Error | undefined;
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.tenant_id', $1, true), set_config('app.bypass', $2, true)`, [
      tenantId, bypass ? 'on' : 'off',
    ]);
    const out = await fn(new Tx(c));
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch((r: Error) => (broken = r));
    throw e;
  } finally {
    c.release(broken);
  }
}

/** Chỉ thấy và ghi được dữ liệu của một tenant (do Row-Level Security của CSDL bảo đảm). */
export const asTenant = <T>(tenantId: string, fn: (tx: Tx) => Promise<T>) => transaction(tenantId, false, fn);
/** Việc của hệ thống, thấy mọi tenant. Nơi gọi phải tự giới hạn phạm vi. */
export const asSystem = <T>(fn: (tx: Tx) => Promise<T>) => transaction('', true, fn);

export async function migrate() {
  const dir = path.join(import.meta.dirname, '..', 'migrations');
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const c = await pool.connect();
  try {
    const role = await c.query('SELECT rolsuper OR rolbypassrls AS unsafe FROM pg_roles WHERE rolname = current_user');
    if (role.rows[0]?.unsafe) {
      throw new Error(
        'Tài khoản CSDL đang dùng bỏ qua được Row-Level Security (superuser hoặc BYPASSRLS), ' +
          'nên dữ liệu các tenant không được tách. Hãy dùng một tài khoản thường.',
      );
    }
    await c.query('SET statement_timeout = 0');
    await c.query('SELECT pg_advisory_lock(727001)');
    await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, at timestamptz DEFAULT now())');
    const done = new Set((await c.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    for (const f of files.filter((f) => !done.has(f))) {
      await c.query('BEGIN');
      // Mọi bảng đều ép phân quyền theo đơn vị; không mở thì câu lệnh sửa dữ liệu cũ chạy mà không thấy dòng nào.
      await c.query(`SELECT set_config('app.bypass', 'on', true)`);
      try {
        await c.query(await readFile(path.join(dir, f), 'utf8'));
        await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f]);
        await c.query('COMMIT');
      } catch (e) {
        await c.query('ROLLBACK');
        throw e;
      }
      console.log(`Đã áp dụng ${f}`);
    }
  } finally {
    await c.query('SELECT pg_advisory_unlock(727001)').catch(() => {});
    await c.query('RESET statement_timeout').catch(() => {});
    c.release();
  }
}
