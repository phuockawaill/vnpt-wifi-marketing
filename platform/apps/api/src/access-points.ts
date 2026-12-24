// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { parse } from 'csv-parse/sync';
import type { Response } from 'express';
import { readSheet } from 'read-excel-file/node';
import { z } from 'zod';
import { uuid7 } from './crypto.js';
import { asSystem, Row, Tx } from './db.js';
import { Actor, audit, inTenant, like, listQuery, Me, Need, notFound, page, Problem, uuidParam, valid } from './http.js';
import { newPlace, ownerOf, placeIn, position } from './locations.js';
import { thenRefreshPortal } from './portal-cache.js';
import { reserveAps } from './tenants.js';
import { normalizeMac } from './util.js';
import { xlsx, XLSX_TYPE } from './xlsx.js';

const KINDS = [['mac_lan', 'lan', 'MAC LAN'], ['mac_24', '24', 'MAC 2.4 GHz'], ['mac_5', '5', 'MAC 5 GHz']] as const;
const mac = z.string().default('').transform((v, ctx) => {
  if (!v.trim()) return null;
  const m = normalizeMac(v);
  if (!m) ctx.addIssue({ code: 'custom', message: 'MAC không hợp lệ, ví dụ đúng: AA:BB:CC:DD:EE:FF' });
  return m;
});
const text = (max: number) => z.string().trim().max(max, `Tối đa ${max} ký tự`).default('');
const fields = {
  name: z.string().trim().min(1, 'Hãy nhập tên AP').max(200),
  mac_lan: mac, mac_24: mac, mac_5: mac, model: text(100), note: text(2000),
};
const macsOf = (a: Pick<Ap, 'mac_lan' | 'mac_24' | 'mac_5'>) => KINDS.flatMap(([f, kind]) => (a[f] ? [{ kind, mac: a[f] }] : []));
const checkMacs = (a: any, ctx: z.RefinementCtx) => {
  const m = macsOf(a).map((x) => x.mac);
  if (!m.length) ctx.addIssue({ code: 'custom', path: ['mac_lan'], message: 'Hãy nhập ít nhất một địa chỉ MAC' });
  if (new Set(m).size < m.length) ctx.addIssue({ code: 'custom', path: ['mac_lan'], message: 'Các MAC của một AP phải khác nhau' });
};
/** AP nằm ở một điểm phát đã có, hoặc ở điểm phát mới tạo ngay trong khu vực. */
const place = { location_id: z.uuid('Hãy chọn điểm phát').optional(), new_location: newPlace.optional() };
const checkPlace = (b: { location_id?: string; new_location?: unknown }, ctx: z.RefinementCtx) => {
  if (!b.location_id === !b.new_location) ctx.addIssue({ code: 'custom', path: ['location_id'], message: 'Hãy chọn điểm phát' });
};
const body = z.object({ ...place, ...fields, ...position }).superRefine(checkMacs).superRefine(checkPlace)
  .refine((a) => (a.lat === null) === (a.lng === null), { path: ['pos'], message: 'Hãy nhập đủ vĩ độ và kinh độ' });
type Ap = z.infer<typeof body>;
const importRow = z.object({ location: z.string().trim().min(1, 'Hãy nhập tên địa điểm'), ...fields }).superRefine(checkMacs);
const query = listQuery.extend({ location_id: z.uuid().optional(), ward: z.string().trim().max(100).optional(), network_id: z.uuid().optional() });
const deviceBody = z.object({
  ...place,
  devices: z.array(z.object({ mac, name: text(200), model: text(100) })).min(1, 'Hãy chọn ít nhất một AP').max(2000),
}).superRefine(checkPlace);
const importQuery = z.object({ mode: z.enum(['check', 'skip', 'strict']) });

const SELECT = `
  SELECT a.*, l.name AS location_name, l.ward, l.province,
         ${KINDS.map(([f, k]) => `(SELECT upper(m.mac::text) FROM ap_macs m WHERE m.ap_id = a.id AND m.kind = '${k}') AS ${f}`).join(', ')}
    FROM access_points a JOIN locations l ON l.id = a.location_id`;

/** Xếp theo khu vực, rồi điểm phát; nơi chưa có khu vực đứng cuối. */
const ORDER = "l.ward = '', lower(l.ward), l.ward, lower(l.name), l.id, lower(a.name), a.id";

const HEADERS = ['Địa điểm', 'Tên AP', 'MAC LAN', 'MAC 2.4 GHz', 'MAC 5 GHz', 'Model', 'Ghi chú'];
const KEYS = ['location', 'name', 'mac_lan', 'mac_24', 'mac_5', 'model', 'note'] as const;
const WIDTHS = [32, 24, 20, 20, 20, 18, 30];
const MAX_ROWS = 5000;

async function readTable(file?: Express.Multer.File): Promise<string[][]> {
  if (!file) throw new Problem(422, 'VALIDATION', 'Hãy chọn file CSV hoặc XLSX');
  try {
    // File .xlsx là file zip nên luôn bắt đầu bằng "PK".
    if (file.buffer.subarray(0, 2).toString() === 'PK') {
      return (await readSheet(file.buffer)).map((r) => r.map((c) => String(c ?? '').trim()));
    }
    const content = new TextDecoder('utf-8', { fatal: true }).decode(file.buffer);
    const first = content.split('\n', 1)[0]!;
    const delimiter = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
    return parse(content, { delimiter, bom: true, relax_column_count: true, skip_empty_lines: false, trim: true }) as string[][];
  } catch {
    throw new Problem(422, 'IMPORT_UNREADABLE', 'Không đọc được file. Hãy dùng file mẫu .xlsx, hoặc CSV mã hóa UTF-8.');
  }
}

interface ImportRow { line: number; ap: z.infer<typeof importRow>; locationId: string }

/** Kiểm tra từng dòng; `line` là số dòng như người dùng thấy trong Excel. */
async function checkRows(tx: Tx, table: string[][]) {
  const norm = (s: string) => s.normalize('NFC').toLowerCase().trim();
  const header = (table[0] ?? []).map(norm);
  const at = HEADERS.map((h) => header.indexOf(norm(h)));
  const missing = HEADERS.slice(0, 2).filter((_, i) => at[i] === -1);
  if (missing.length || at.slice(2, 5).every((i) => i === -1)) {
    throw new Problem(422, 'IMPORT_HEADER', `Dòng đầu phải là tiêu đề cột như file mẫu: ${HEADERS.join(', ')}`);
  }
  const lines = table.slice(1).map((r, i) => ({ line: i + 2, r })).filter(({ r }) => r.some((c) => c));
  if (!lines.length) throw new Problem(422, 'IMPORT_EMPTY', 'File không có dòng dữ liệu nào');
  if (lines.length > MAX_ROWS) throw new Problem(422, 'IMPORT_TOO_MANY', `Mỗi lần nhập tối đa ${MAX_ROWS} dòng`);

  const locations = new Map((await tx.rows('SELECT id, name FROM locations WHERE deleted_at IS NULL')).map((l) => [norm(l.name), l.id as string]));
  const seen = new Map<string, number>();
  const good: ImportRow[] = [];
  const errors: { line: number; message: string }[] = [];
  for (const { line, r } of lines) {
    const parsed = importRow.safeParse(Object.fromEntries(KEYS.map((k, i) => [k, at[i] === -1 ? '' : r[at[i]!] ?? ''])));
    if (!parsed.success) {
      errors.push({ line, message: parsed.error.issues.map((i) => `${HEADERS[KEYS.indexOf(i.path[0] as any)]}: ${i.message}`).join('; ') });
      continue;
    }
    const ap = parsed.data;
    const locationId = locations.get(norm(ap.location));
    const dup = macsOf(ap).find((m) => seen.has(m.mac));
    if (!locationId) errors.push({ line, message: `Chưa có địa điểm "${ap.location}"` });
    else if (dup) errors.push({ line, message: `MAC ${dup.mac} trùng với dòng ${seen.get(dup.mac)}` });
    else {
      for (const m of macsOf(ap)) seen.set(m.mac, line);
      good.push({ line, ap, locationId });
    }
  }
  // MAC là duy nhất trên toàn hệ thống nên phải tra cả các tenant khác; chỉ báo là đã dùng, không nói của ai.
  const taken = new Set((await asSystem((sys) => sys.rows('SELECT upper(mac::text) AS mac FROM ap_macs WHERE mac = ANY($1::macaddr[])', [[...seen.keys()]]))).map((m) => m.mac));
  const free = good.filter(({ line, ap }) => {
    const used = macsOf(ap).find((m) => taken.has(m.mac));
    if (used) errors.push({ line, message: `MAC ${used.mac} đã thuộc AP khác` });
    return !used;
  });
  return { total: lines.length, good: free, errors: errors.sort((a, b) => a.line - b.line) };
}

async function insertAps(tx: Tx, me: Actor, tenantId: string, rows: { locationId: string; ap: Omit<Ap, 'location_id' | 'new_location' | 'lat' | 'lng'> & Partial<Pick<Ap, 'lat' | 'lng'>> }[]) {
  const list = rows.map((r) => ({ id: uuid7(), location_id: r.locationId, name: r.ap.name, model: r.ap.model, note: r.ap.note, lat: r.ap.lat ?? null, lng: r.ap.lng ?? null, macs: macsOf(r.ap) }));
  await tx.count(
    `INSERT INTO access_points (id, tenant_id, location_id, name, model, note, lat, lng, created_by, updated_by)
     SELECT id, $2, location_id, name, model, note, lat, lng, $3, $3 FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, location_id uuid, name text, model text, note text, lat float8, lng float8)`,
    [JSON.stringify(list), tenantId, me.userId]);
  await insertMacs(tx, tenantId, list.flatMap((a) => a.macs.map((m) => ({ ap_id: a.id, ...m }))));
  return list.map((a) => a.id);
}
const insertMacs = (tx: Tx, tenantId: string, macs: Row[]) => tx.count(
  `INSERT INTO ap_macs (tenant_id, ap_id, kind, mac) SELECT $2, ap_id, kind, mac FROM jsonb_to_recordset($1::jsonb) AS x(ap_id uuid, kind text, mac macaddr)`,
  [JSON.stringify(macs), tenantId]);

function sendXlsx(res: Response, name: string, rows: string[][], more: string[] = []) {
  res.type(XLSX_TYPE).attachment(name).send(xlsx('AP', [...WIDTHS, ...more.map(() => 24)], [[...HEADERS, ...more], ...rows]));
}

@Controller('api/v1/access-points')
export class AccessPointController {
  private async load(tx: Tx, id: string) {
    if (!await tx.one('SELECT 1 FROM access_points WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])) throw notFound('AP');
    return (await tx.one(`${SELECT} WHERE a.id = $1`, [id]))!;
  }
  /** Mã điểm phát để gắn AP vào; điểm phát mới thì tạo luôn trong cùng giao dịch. */
  private async place(tx: Tx, me: Actor, tenantId: string, b: Pick<Ap, 'location_id' | 'new_location'> & Partial<Pick<Ap, 'lat' | 'lng'>>): Promise<string> {
    if (b.new_location) return placeIn(tx, me, tenantId, b.new_location, { lat: b.lat ?? null, lng: b.lng ?? null });
    const id = b.location_id!;
    if (!await tx.one('SELECT 1 FROM locations WHERE id = $1 AND deleted_at IS NULL FOR SHARE', [id])) {
      throw new Problem(422, 'VALIDATION', 'Dữ liệu chưa hợp lệ', [{ field: 'location_id', message: 'Không tìm thấy điểm phát' }]);
    }
    return id;
  }

  @Need('location:read') @Get()
  list(@Me() me: Actor, @Query(valid(query)) q: z.infer<typeof query>) {
    return inTenant(me, async (tx) => page(await tx.rows(
      `${SELECT} WHERE a.deleted_at IS NULL AND ($2::uuid IS NULL OR (${ORDER}) > (SELECT ${ORDER} FROM access_points a JOIN locations l ON l.id = a.location_id WHERE a.id = $2)) AND ($3::uuid IS NULL OR a.location_id = $3)
          AND ($4::uuid IS NULL OR l.owner_user_id = $4)
          AND ($6::text IS NULL OR l.ward = $6) AND ($7::uuid IS NULL OR l.network_id = $7)
          AND (a.name ILIKE $1 OR l.name ILIKE $1 OR l.ward ILIKE $1 OR EXISTS (SELECT 1 FROM ap_macs m WHERE m.ap_id = a.id AND m.mac::text ILIKE $1))
        ORDER BY ${ORDER} LIMIT $5`, [like(q.q), q.cursor ?? null, q.location_id ?? null, ownerOf(me), q.limit + 1, q.ward ?? null, q.network_id ?? null]), q.limit));
  }

  @Need('location:write') @Get('template')
  template(@Res() res: Response) {
    sendXlsx(res, 'mau-nhap-ap.xlsx', []);
  }

  @Need('location:read') @Get('export')
  async export(@Me() me: Actor, @Res() res: Response) {
    const rows = await inTenant(me, (tx) => tx.rows(
      `${SELECT} WHERE a.deleted_at IS NULL AND ($1::uuid IS NULL OR l.owner_user_id = $1) ORDER BY ${ORDER}`, [ownerOf(me)]));
    sendXlsx(res, 'danh-sach-ap.xlsx', rows.map((a) => [a.location_name, a.name, a.mac_lan ?? '', a.mac_24 ?? '', a.mac_5 ?? '', a.model, a.note, a.ward, a.lat ?? '', a.lng ?? ''].map(String)), ['Khu vực', 'Vĩ độ', 'Kinh độ']);
  }

  /** mode=check: chỉ kiểm tra. skip: bỏ dòng lỗi, nhập phần còn lại. strict: có một dòng lỗi thì không nhập gì. */
  @Need('location:write') @Post('import') @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  async import(@Me() me: Actor, @Query(valid(importQuery)) q: z.infer<typeof importQuery>, @UploadedFile() file?: Express.Multer.File) {
    const table = await readTable(file);
    return thenRefreshPortal(inTenant(me, async (tx, tenantId) => {
      const { total, good, errors } = await checkRows(tx, table);
      const save = q.mode === 'skip' || (q.mode === 'strict' && !errors.length);
      if (save && good.length) {
        await reserveAps(tx, tenantId, good.length);
        await insertAps(tx, me, tenantId, good);
        await audit(tx, me, 'import', 'access_point', null, null, { imported: good.length, skipped: errors.length });
      }
      return { total, valid: good.length, imported: save ? good.length : 0, errors };
    }));
  }

  @Need('location:write') @Post()
  create(@Me() me: Actor, @Body(valid(body)) b: Ap) {
    return thenRefreshPortal(inTenant(me, async (tx, tenantId) => {
      await reserveAps(tx, tenantId, 1);
      const [id] = await insertAps(tx, me, tenantId, [{ locationId: await this.place(tx, me, tenantId, b), ap: b }]);
      const a = await this.load(tx, id!);
      await audit(tx, me, 'create', 'access_point', id!, null, a);
      return a;
    }));
  }

  /** Thêm các AP chọn từ danh sách của thiết bị điều khiển vào một điểm phát. */
  @Need('location:write') @Post('from-devices')
  addDevices(@Me() me: Actor, @Body(valid(deviceBody)) b: z.infer<typeof deviceBody>) {
    return thenRefreshPortal(inTenant(me, async (tx, tenantId) => {
      const wanted = new Map(b.devices.flatMap((d) => (d.mac ? [[d.mac, d] as const] : [])));
      for (const m of await asSystem((sys) => sys.rows('SELECT upper(mac::text) AS mac FROM ap_macs WHERE mac = ANY($1::macaddr[])', [[...wanted.keys()]]))) wanted.delete(m.mac);
      if (wanted.size) {
        await reserveAps(tx, tenantId, wanted.size);
        const locationId = await this.place(tx, me, tenantId, b);
        await insertAps(tx, me, tenantId, [...wanted].map(([m, d]) => ({ locationId, ap: { name: d.name || m, model: d.model, note: '', mac_lan: m, mac_24: null, mac_5: null } })));
        await audit(tx, me, 'import', 'access_point', null, null, { imported: wanted.size, skipped: b.devices.length - wanted.size });
      }
      return { imported: wanted.size, skipped: b.devices.length - wanted.size };
    }));
  }

  @Need('location:write') @Patch(':id')
  update(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(body)) b: Ap) {
    return thenRefreshPortal(inTenant(me, async (tx, tenantId) => {
      const before = await this.load(tx, id);
      const locationId = await this.place(tx, me, tenantId, b);
      await tx.count('UPDATE access_points SET location_id=$2, name=$3, model=$4, note=$5, updated_at=now(), updated_by=$6, lat=$7, lng=$8 WHERE id=$1',
        [id, locationId, b.name, b.model, b.note, me.userId, b.lat, b.lng]);
      await tx.count('DELETE FROM ap_macs WHERE ap_id = $1', [id]);
      await insertMacs(tx, tenantId, macsOf(b).map((m) => ({ ap_id: id, ...m })));
      const a = await this.load(tx, id);
      await audit(tx, me, 'update', 'access_point', id, before, a);
      return a;
    }));
  }

  @Need('location:write') @Delete(':id') @HttpCode(204)
  async remove(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    await thenRefreshPortal(inTenant(me, async (tx) => {
      const a = await this.load(tx, id);
      await tx.count('UPDATE access_points SET deleted_at = now(), updated_by = $2 WHERE id = $1', [id, me.userId]);
      await tx.count('DELETE FROM ap_macs WHERE ap_id = $1', [id]); // trả lại MAC để dùng được cho AP khác
      await audit(tx, me, 'delete', 'access_point', id, a);
    }));
  }
}
