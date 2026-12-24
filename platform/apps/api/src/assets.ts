// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Controller, Delete, Get, HttpCode, Param, Post, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import sharp from 'sharp';
import { z } from 'zod';
import { uuid7 } from './crypto.js';
import { asSystem } from './db.js';
import { Actor, audit, inTenant, like, listQuery, Me, Need, notFound, page, Problem, Public, uuidParam, valid } from './http.js';

const MB = 1024 * 1024;
const IMAGE_MAX = 5 * MB;
const VIDEO_MAX = 20 * MB;
const WIDTHS = [480, 960, 1600];
const CHUNK = MB;
const query = listQuery.extend({ kind: z.enum(['image', 'video']).optional() });

/** Nhận dạng video theo nội dung, không theo tên file. */
function videoType(b: Buffer): string | null {
  if (b.subarray(4, 8).toString('latin1') === 'ftyp') return 'video/mp4';
  return b.readUInt32BE(0) === 0x1a45dfa3 ? 'video/webm' : null;
}
async function imageVariants(data: Buffer) {
  if (data.length > IMAGE_MAX) throw new Problem(413, 'TOO_LARGE', 'Ảnh tối đa 5 MB');
  try {
    // animated: giữ ảnh gif động. limitInputPixels chặn ảnh nhỏ nhưng bung ra rất lớn.
    const source = () => sharp(data, { animated: true, limitInputPixels: 60_000_000 }).autoOrient();
    const meta = await source().metadata();
    if (!['png', 'jpeg', 'webp', 'gif'].includes(meta.format ?? '')) throw new Error(meta.format);
    const files = [];
    for (const w of WIDTHS) {
      const out = await source().resize({ width: w, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer({ resolveWithObject: true });
      files.push({ variant: String(w), mime: 'image/webp', data: out.data, width: out.info.width, height: out.info.pageHeight ?? out.info.height });
    }
    return files;
  } catch (e) {
    if (e instanceof Problem) throw e;
    throw new Problem(422, 'BAD_FILE', 'File không phải ảnh PNG, JPG, WebP hoặc GIF đọc được');
  }
}

/** Nhà quảng cáo và chủ địa điểm chỉ thấy tài nguyên và trang quảng cáo do mình tạo. */
export const creatorOf = (me: Actor) => (me.role === 'brand' || me.role === 'location_owner' ? me.userId : null);

@Controller()
export class AssetController {
  private readonly cache = new Map<string, { mime: string; data: Buffer }>();
  private cached = 0;

  @Need('creative:read') @Get('api/v1/assets')
  list(@Me() me: Actor, @Query(valid(query)) q: z.infer<typeof query>) {
    return inTenant(me, async (tx) => page(await tx.rows(
      `SELECT * FROM assets WHERE deleted_at IS NULL AND name ILIKE $1 AND ($2::text IS NULL OR kind = $2) AND ($3::uuid IS NULL OR id < $3)
          AND ($4::uuid IS NULL OR created_by = $4) ORDER BY id DESC LIMIT $5`,
      [like(q.q), q.kind ?? null, q.cursor ?? null, creatorOf(me), q.limit + 1]), q.limit));
  }

  @Need('creative:write') @Post('api/v1/assets')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: VIDEO_MAX, files: 1 } }))
  async upload(@Me() me: Actor, @UploadedFile() file?: Express.Multer.File) {
    if (!file || file.size < 12) throw new Problem(422, 'BAD_FILE', 'Hãy chọn file ảnh hoặc video');
    const mime = videoType(file.buffer);
    const files = mime ? [{ variant: 'video', mime, data: file.buffer, width: null, height: null }] : await imageVariants(file.buffer);
    const last = files.at(-1)!;
    // Trình duyệt gửi tên file dạng UTF-8 nhưng multer đọc thành latin1.
    const name = Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 200);
    return inTenant(me, async (tx, tenantId) => {
      const a = await tx.one('INSERT INTO assets (id, tenant_id, name, kind, bytes, width, height, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
        [uuid7(), tenantId, name, mime ? 'video' : 'image', files.reduce((n, f) => n + f.data.length, 0), last.width, last.height, me.userId]);
      for (const f of files) await tx.count('INSERT INTO asset_files (tenant_id, asset_id, variant, mime, data) VALUES ($1,$2,$3,$4,$5)', [tenantId, a!.id, f.variant, f.mime, f.data]);
      await audit(tx, me, 'create', 'asset', a!.id, null, a);
      return a;
    });
  }

  @Need('creative:write') @Delete('api/v1/assets/:id') @HttpCode(204)
  async remove(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    await inTenant(me, async (tx) => {
      const a = await tx.one('SELECT * FROM assets WHERE id = $1 AND deleted_at IS NULL AND ($2::uuid IS NULL OR created_by = $2) FOR UPDATE', [id, creatorOf(me)]);
      if (!a) throw notFound('file');
      // Phiên bản cũ vẫn khôi phục được, nên file còn nằm trong phiên bản nào thì chưa xóa.
      if (await tx.one('SELECT 1 FROM creative_versions WHERE document::text LIKE $1 LIMIT 1', [`%${id}%`])) {
        throw new Problem(409, 'ASSET_IN_USE', 'File đang được dùng trong một trang quảng cáo');
      }
      if (await tx.one(`SELECT 1 FROM tenants WHERE id = $1 AND settings->>'brand_logo' = $2`, [a.tenant_id, id])) throw new Problem(409, 'ASSET_IN_USE', 'Ảnh đang là logo của đơn vị');
      await tx.count('UPDATE assets SET deleted_at = now() WHERE id = $1', [id]);
      await tx.count('DELETE FROM asset_files WHERE asset_id = $1', [id]);
      await audit(tx, me, 'delete', 'asset', id, a);
    });
  }

  /** Công khai: trang chào khách phải tải được. Mã file là UUID nên nội dung của một địa chỉ không bao giờ đổi. */
  @Public() @Get('media/:id/:variant')
  async media(@Param('id', uuidParam) id: string, @Param('variant') variant: string, @Req() req: Request, @Res() res: Response) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    if (variant === 'video') return this.video(id, req, res);
    const key = `${id}/${variant}`;
    let f = this.cache.get(key);
    if (!f) {
      f = await asSystem((tx) => tx.one<any>('SELECT mime, data FROM asset_files WHERE asset_id = $1 AND variant = $2', [id, variant]));
      if (!f) { res.removeHeader('Cache-Control'); throw notFound('file'); }
      this.cache.set(key, f);
      this.cached += f.data.length;
      for (const [k, v] of this.cache) {
        if (this.cached <= 48 * MB) break;
        this.cache.delete(k);
        this.cached -= v.data.length;
      }
    }
    res.type(f.mime).send(f.data);
  }

  /** iOS chỉ phát video khi máy chủ trả từng đoạn (Range). */
  private async video(id: string, req: Request, res: Response) {
    const f = await asSystem((tx) => tx.one(`SELECT mime, octet_length(data) AS size FROM asset_files WHERE asset_id = $1 AND variant = 'video'`, [id]));
    if (!f) { res.removeHeader('Cache-Control'); throw notFound('file'); }
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    let from = 0, to = f.size - 1;
    if (range && (range[1] || range[2])) {
      from = range[1] ? Number(range[1]) : Math.max(0, f.size - Number(range[2]));
      if (range[1] && range[2]) to = Math.min(to, Number(range[2]));
      if (from > to) return void res.status(416).setHeader('Content-Range', `bytes */${f.size}`).end();
      res.status(206).setHeader('Content-Range', `bytes ${from}-${to}/${f.size}`);
    }
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', to - from + 1);
    res.type(f.mime);
    if (req.method === 'HEAD') return void res.end();
    for (let at = from; at <= to && !res.destroyed; at += CHUNK) {
      const part = await asSystem((tx) => tx.one(`SELECT substring(data FROM $2::int FOR $3::int) AS d FROM asset_files WHERE asset_id = $1 AND variant = 'video'`, [id, at + 1, Math.min(CHUNK, to - at + 1)]));
      if (!part) return void res.destroy();
      if (!res.write(part.d)) await new Promise<void>((r) => { res.once('drain', r); res.once('close', r); });
    }
    res.end();
  }
}
