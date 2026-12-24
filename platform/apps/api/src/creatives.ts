// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { creatorOf } from './assets.js';
import { assetsOf, CreativeDocument, creativeDocument, find, INDUSTRIES, TEMPLATES } from './creative-doc.js';
import { uuid7 } from './crypto.js';
import { Row, Tx } from './db.js';
import { Actor, audit, inTenant, like, listQuery, Me, Need, notFound, page, Problem, uuidParam, valid } from './http.js';
import { thenRefreshPortal } from './portal-cache.js';
import { settingsOf } from './settings.js';
import { SOCIAL_NAMES } from './social-providers.js';

const FIRST_LOAD_MAX = 1.5 * 1024 * 1024;
const body = z.object({ name: z.string().trim().min(1, 'Hãy nhập tên').max(200), document: creativeDocument });
const query = listQuery.extend({ status: z.enum(['draft', 'pending', 'approved', 'rejected', 'archived']).optional(), usable: z.literal('1').optional() });
const rejectBody = z.object({ reason: z.string().trim().min(1, 'Hãy ghi lý do').max(500) });

@Controller('api/v1/creatives')
export class CreativeController {
  private async load(tx: Tx, me: Actor, id: string, lock = ''): Promise<Row> {
    const c = await tx.one(`SELECT * FROM creatives WHERE id = $1 AND ($2::uuid IS NULL OR created_by = $2) ${lock}`, [id, creatorOf(me)]);
    if (!c) throw notFound('trang quảng cáo');
    return c;
  }
  private async documentOf(tx: Tx, versionId: string): Promise<CreativeDocument> {
    return (await tx.one('SELECT document FROM creative_versions WHERE id = $1', [versionId]))!.document;
  }
  private async addVersion(tx: Tx, me: Actor, tenantId: string, creativeId: string, doc: CreativeDocument) {
    const v = await tx.one(
      `INSERT INTO creative_versions (id, tenant_id, creative_id, version_no, document, created_by)
       SELECT $1, $2, $3, coalesce(max(version_no), 0) + 1, $4, $5 FROM creative_versions WHERE creative_id = $3 RETURNING id`,
      [uuid7(), tenantId, creativeId, doc, me.userId]);
    return v!.id as string;
  }
  private async insert(tx: Tx, me: Actor, tenantId: string, name: string, doc: CreativeDocument) {
    await this.checkAssets(tx, me, doc);
    const id = uuid7();
    await tx.count('INSERT INTO creatives (id, tenant_id, name, created_by, updated_by) VALUES ($1,$2,$3,$4,$4)', [id, tenantId, name, me.userId]);
    const version = await this.addVersion(tx, me, tenantId, id, doc);
    const c = await tx.one('UPDATE creatives SET current_version_id = $2 WHERE id = $1 RETURNING *', [id, version]);
    await audit(tx, me, 'create', 'creative', id, null, c);
    return c;
  }
  private async checkAssets(tx: Tx, me: Actor, doc: CreativeDocument) {
    const ids = assetsOf(doc);
    const kinds = new Map((await tx.rows('SELECT id, kind FROM assets WHERE id = ANY($1) AND deleted_at IS NULL AND ($2::uuid IS NULL OR created_by = $2)', [ids, creatorOf(me)])).map((a) => [a.id, a.kind]));
    const video = find(doc, 'video')?.asset_id;
    if (ids.some((id) => kinds.get(id) !== (id === video ? 'video' : 'image'))) throw new Problem(422, 'VALIDATION', 'Có ảnh hoặc video không còn trong thư viện, hãy chọn lại');
  }
  /** Điều kiện trước khi cho khách xem: đủ nhẹ, và kênh gửi mã đã bật. */
  private async checkReady(tx: Tx, tenantId: string, c: Row) {
    const doc = await this.documentOf(tx, c.current_version_id);
    const { bytes } = (await tx.one(`SELECT coalesce(sum(octet_length(data)), 0) AS bytes FROM asset_files WHERE asset_id = ANY($1) AND variant = '960'`, [assetsOf(doc)]))!;
    if (Number(bytes) > FIRST_LOAD_MAX) throw new Problem(422, 'CREATIVE_TOO_HEAVY', 'Tổng dung lượng ảnh vượt 1,5 MB, khách sẽ phải chờ lâu. Hãy bớt hoặc đổi ảnh.');
    const otp = find(doc, 'otp'), social = find(doc, 'social');
    if (!otp && !social && !find(doc, 'survey')) return;
    const t = (await tx.one('SELECT settings, EXISTS (SELECT 1 FROM privacy_policies WHERE tenant_id = $1) AS policy FROM tenants WHERE id = $1', [tenantId]))!;
    if (!t.policy) throw new Problem(422, 'POLICY_REQUIRED', 'Trang này thu dữ liệu cá nhân. Hãy nhập chính sách dữ liệu ở mục Cấu hình trước.');
    if (otp && (t.settings[`otp_${otp.channel}`] ?? 'off') === 'off') throw new Problem(422, 'CHANNEL_OFF', `Kênh gửi mã ${otp.channel === 'sms' ? 'SMS' : 'Zalo'} chưa bật ở mục Cấu hình`);
    const off = social?.providers.filter((p) => (t.settings[`social_${p}`] ?? 'off') === 'off') ?? [];
    if (off.length) throw new Problem(422, 'CHANNEL_OFF', `Đăng nhập bằng ${off.map((p) => SOCIAL_NAMES[p]).join(', ')} chưa bật ở mục Cấu hình`);
  }
  private async move(tx: Tx, me: Actor, c: Row, action: string, status: string, extra: Row = {}) {
    const after = await tx.one(
      `UPDATE creatives SET status=$2, reject_reason=$3, approved_version_id=$4, updated_at=now(), updated_by=$5 WHERE id=$1 RETURNING *`,
      [c.id, status, extra.reject_reason ?? '', extra.approved_version_id ?? c.approved_version_id, me.userId]);
    // Nội dung mới thì thử nghiệm A/B đang chạy phải tính lại từ đầu.
    if (after!.approved_version_id !== c.approved_version_id) {
      await tx.count(`UPDATE campaigns SET split_since = now() WHERE split_since IS NOT NULL AND id IN (SELECT campaign_id FROM campaign_creatives WHERE creative_id = $1)`, [c.id]);
    }
    await audit(tx, me, action, 'creative', c.id, c, after);
    return after;
  }

  /** Người soạn trang không có quyền xem Cấu hình, nhưng cần logo và màu để áp vào mẫu. */
  @Need('creative:read') @Get('brand')
  brand(@Me() me: Actor) {
    return inTenant(me, async (tx, id) => {
      const s = settingsOf((await tx.one('SELECT settings FROM tenants WHERE id = $1', [id]))!.settings);
      return { brand_name: s.brand_name, brand_logo: s.brand_logo, brand_accent: s.brand_accent };
    });
  }

  @Need('creative:read') @Get('templates')
  templates() { return { data: TEMPLATES, industries: Object.entries(INDUSTRIES).map(([id, name]) => ({ id, name })) }; }

  @Need('creative:read') @Get()
  list(@Me() me: Actor, @Query(valid(query)) q: z.infer<typeof query>) {
    return inTenant(me, async (tx) => page(await tx.rows(
      `SELECT c.*, v.version_no, a.version_no AS approved_no,
              ARRAY(SELECT DISTINCT CASE WHEN b->>'carrier' <> '' THEN b->>'carrier' ELSE b->>'type' END FROM jsonb_array_elements(coalesce(a.document, v.document)->'blocks') b
                     WHERE b->>'type' IN ('connect', 'survey', 'otp', 'social', 'voucher') ORDER BY 1) AS kinds, u.full_name AS creator_name,
              (SELECT count(*) FROM campaign_creatives cc JOIN campaigns k ON k.id = cc.campaign_id WHERE cc.creative_id = c.id AND k.deleted_at IS NULL) AS campaign_count
         FROM creatives c JOIN creative_versions v ON v.id = c.current_version_id LEFT JOIN creative_versions a ON a.id = c.approved_version_id
         LEFT JOIN users u ON u.id = c.created_by
        WHERE c.name ILIKE $1 AND ($2::text IS NULL OR c.status = $2) AND ($3::boolean IS FALSE OR (c.approved_version_id IS NOT NULL AND c.status <> 'archived'))
          AND ($4::uuid IS NULL OR c.id < $4) AND ($5::uuid IS NULL OR c.created_by = $5) ORDER BY c.id DESC LIMIT $6`,
      [like(q.q), q.status ?? null, !!q.usable, q.cursor ?? null, creatorOf(me), q.limit + 1]), q.limit));
  }

  @Need('creative:read') @Get(':id')
  get(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    return inTenant(me, async (tx) => {
      const c = await this.load(tx, me, id);
      return {
        ...c, document: await this.documentOf(tx, c.current_version_id),
        versions: await tx.rows('SELECT v.id, v.version_no, v.created_at, u.full_name AS creator_name FROM creative_versions v LEFT JOIN users u ON u.id = v.created_by WHERE creative_id = $1 ORDER BY version_no DESC', [id]),
      };
    });
  }

  @Need('creative:write') @Post()
  create(@Me() me: Actor, @Body(valid(body)) b: z.infer<typeof body>) {
    return inTenant(me, (tx, tenantId) => this.insert(tx, me, tenantId, b.name, b.document));
  }

  /** Lưu bản nháp. Bản đã duyệt không bị sửa: lưu tạo phiên bản mới, chiến dịch vẫn chạy bản đã duyệt. */
  @Need('creative:write') @Put(':id')
  save(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(body)) b: z.infer<typeof body>) {
    return inTenant(me, async (tx, tenantId) => {
      const c = await this.load(tx, me, id, 'FOR UPDATE');
      await this.checkAssets(tx, me, b.document);
      let version = c.current_version_id;
      if (version === c.approved_version_id) version = await this.addVersion(tx, me, tenantId, id, b.document);
      else await tx.count('UPDATE creative_versions SET document = $2, created_at = now(), created_by = $3 WHERE id = $1', [version, b.document, me.userId]);
      const after = await tx.one(`UPDATE creatives SET name=$2, current_version_id=$3, status='draft', reject_reason='', updated_at=now(), updated_by=$4 WHERE id=$1 RETURNING *`, [id, b.name, version, me.userId]);
      await audit(tx, me, 'update', 'creative', id, c, after);
      return after;
    });
  }

  @Need('creative:write') @Post(':id/submit') @HttpCode(200)
  submit(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    return inTenant(me, async (tx, tenantId) => {
      const c = await this.load(tx, me, id, 'FOR UPDATE');
      if (!['draft', 'rejected'].includes(c.status)) throw new Problem(409, 'BAD_STATE', 'Trang này không ở trạng thái nháp');
      await this.checkReady(tx, tenantId, c);
      return this.move(tx, me, c, 'submit', 'pending');
    });
  }
  @Need('creative:approve') @Post(':id/approve') @HttpCode(200)
  approve(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    return thenRefreshPortal(inTenant(me, async (tx, tenantId) => {
      const c = await this.load(tx, me, id, 'FOR UPDATE');
      // Trang của người khác phải được gửi duyệt trước: họ đang sửa dở thì không duyệt nhầm bản chưa xem.
      if (c.status !== 'pending' && !(c.status === 'draft' && c.created_by === me.userId)) throw new Problem(409, 'BAD_STATE', 'Trang này không ở trạng thái chờ duyệt');
      await this.checkReady(tx, tenantId, c);
      return this.move(tx, me, c, 'approve', 'approved', { approved_version_id: c.current_version_id });
    }));
  }
  @Need('creative:approve') @Post(':id/reject') @HttpCode(200)
  reject(@Me() me: Actor, @Param('id', uuidParam) id: string, @Body(valid(rejectBody)) b: z.infer<typeof rejectBody>) {
    return inTenant(me, async (tx) => {
      const c = await this.load(tx, me, id, 'FOR UPDATE');
      if (c.status !== 'pending') throw new Problem(409, 'BAD_STATE', 'Trang này không ở trạng thái chờ duyệt');
      return this.move(tx, me, c, 'reject', 'rejected', { reject_reason: b.reason });
    });
  }
  @Need('creative:write') @Post(':id/archive') @HttpCode(200)
  archive(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    return inTenant(me, async (tx) => {
      const c = await this.load(tx, me, id, 'FOR UPDATE');
      if (await tx.one(`SELECT 1 FROM campaign_creatives cc JOIN campaigns k ON k.id = cc.campaign_id WHERE cc.creative_id = $1 AND k.deleted_at IS NULL AND k.status IN ('active', 'paused')`, [id])) {
        throw new Problem(409, 'CREATIVE_IN_USE', 'Trang đang dùng trong chiến dịch chưa kết thúc');
      }
      return this.move(tx, me, c, 'archive', 'archived');
    });
  }
  @Need('creative:write') @Post(':id/clone')
  clone(@Me() me: Actor, @Param('id', uuidParam) id: string) {
    return inTenant(me, async (tx, tenantId) => {
      const c = await this.load(tx, me, id);
      return this.insert(tx, me, tenantId, `${c.name} (bản sao)`.slice(0, 200), await this.documentOf(tx, c.current_version_id));
    });
  }
  @Need('creative:write') @Post(':id/versions/:version/restore') @HttpCode(200)
  restore(@Me() me: Actor, @Param('id', uuidParam) id: string, @Param('version', uuidParam) version: string) {
    return inTenant(me, async (tx, tenantId) => {
      const c = await this.load(tx, me, id, 'FOR UPDATE');
      const v = await tx.one('SELECT document FROM creative_versions WHERE id = $1 AND creative_id = $2', [version, id]);
      if (!v) throw notFound('phiên bản');
      const after = await tx.one(`UPDATE creatives SET current_version_id=$2, status='draft', reject_reason='', updated_at=now(), updated_by=$3 WHERE id=$1 RETURNING *`,
        [id, await this.addVersion(tx, me, tenantId, id, v.document), me.userId]);
      await audit(tx, me, 'restore', 'creative', id, c, after);
      return after;
    });
  }
}
