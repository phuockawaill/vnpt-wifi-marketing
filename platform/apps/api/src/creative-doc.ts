import { z } from 'zod';
import { SOCIAL } from './social-providers.js';
import { httpUrl } from './util.js';

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Màu phải có dạng #RRGGBB');
const style = {
  align: z.enum(['left', 'center', 'right']).default('center'),
  size: z.enum(['s', 'm', 'l', 'xl']).default('m'),
  color: color.optional(),
  space: z.number().int().min(0).max(80).default(16),
};
const label = (text: string) => z.string().trim().min(1, 'Hãy nhập chữ trên nút').max(60).default(text);
const purpose = z.string().trim().min(1, 'Hãy ghi mục đích thu thập dữ liệu').max(300);

const question = z.object({
  key: z.string().regex(/^[a-z0-9_]{1,40}$/),
  label: z.string().trim().min(1, 'Hãy nhập câu hỏi').max(200),
  type: z.enum(['single', 'multi', 'text', 'number']),
  options: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
  required: z.boolean().default(false),
  /** Ghi câu trả lời vào trường nào của hồ sơ khách. */
  field: z.enum(['', 'display_name', 'email', 'birth_year']).default(''),
}).refine((q) => !['single', 'multi'].includes(q.type) || q.options.length >= 2, { path: ['options'], message: 'Câu hỏi chọn cần ít nhất 2 lựa chọn' });

const block = z.discriminatedUnion('type', [
  z.object({ type: z.literal('image'), asset_id: z.uuid('Hãy chọn ảnh'), alt: z.string().max(200).default(''), ...style }),
  z.object({ type: z.literal('slides'), asset_ids: z.array(z.uuid()).min(2, 'Cần ít nhất 2 ảnh').max(6), seconds: z.number().int().min(2).max(15).default(4), ...style }),
  z.object({ type: z.literal('text'), text: z.string().trim().min(1, 'Hãy nhập nội dung').max(2000), bold: z.boolean().default(false), ...style }),
  z.object({ type: z.literal('video'), asset_id: z.uuid('Hãy chọn video'), poster_id: z.uuid().nullable().default(null), wait_s: z.number().int().min(0).max(60).default(5), ...style }),
  z.object({ type: z.literal('countdown'), until: z.iso.datetime({ offset: true, message: 'Hãy chọn thời điểm kết thúc' }), text: z.string().max(200).default(''), ...style }),
  z.object({ type: z.literal('link'), label: label('Xem thêm'), url: z.string().refine((u) => httpUrl(u), 'Địa chỉ phải bắt đầu bằng http:// hoặc https://'), ...style }),
  z.object({ type: z.literal('connect'), label: label('Kết nối Internet'), ...style }),
  z.object({ type: z.literal('survey'), title: z.string().trim().max(200).default(''), label: label('Gửi và kết nối'), purpose, questions: z.array(question).min(1, 'Hãy thêm ít nhất một câu hỏi').max(10), ask_gender: z.boolean().default(false), ...style }),
  z.object({ type: z.literal('otp'), label: label('Nhận mã'), channel: z.enum(['sms', 'zalo']).default('sms'), carrier: z.enum(['', 'vinaphone']).default(''), purpose, ...style }),
  z.object({ type: z.literal('social'), providers: z.array(z.enum(SOCIAL)).min(1, 'Hãy chọn ít nhất một nơi đăng nhập').transform((p) => SOCIAL.filter((x) => p.includes(x))), purpose, ...style }),
  z.object({ type: z.literal('voucher'), label: label('Dùng voucher'), ...style }),
]);
export type Block = z.infer<typeof block>;
const METHODS = { connect: 'click', survey: 'survey', otp: 'otp', social: 'social', voucher: 'voucher' } as const;
export type Method = (typeof METHODS)[keyof typeof METHODS];
const methodOf = (b: Block): Method | undefined => METHODS[b.type as keyof typeof METHODS];

export const creativeDocument = z.object({
  background: color.default('#ffffff'),
  text: color.default('#14263d'),
  accent: color.default('#1757ac'),
  blocks: z.array(block).min(1, 'Hãy thêm ít nhất một khối').max(30),
}).superRefine((d, ctx) => {
  const methods = d.blocks.map(methodOf).filter(Boolean);
  if (!methods.length) ctx.addIssue({ code: 'custom', path: ['blocks'], message: 'Cần ít nhất một cách kết nối: nút kết nối, khảo sát, OTP, mạng xã hội hoặc voucher' });
  // FR-GA-05: trình duyệt cổng của điện thoại có thể chặn trang đăng nhập.
  if (methods.includes('social') && !methods.includes('click') && !d.blocks.some((b) => b.type === 'otp' && !b.carrier)) ctx.addIssue({ code: 'custom', path: ['blocks'], message: 'Đăng nhập mạng xã hội cần thêm nút kết nối hoặc OTP, phòng khi điện thoại chặn trang đăng nhập' });
  if (new Set(methods).size !== methods.length || d.blocks.filter((b) => b.type === 'video').length > 1) {
    ctx.addIssue({ code: 'custom', path: ['blocks'], message: 'Mỗi loại khối kết nối và video chỉ dùng một lần trong một trang' });
  }
  for (const b of d.blocks) if (b.type === 'survey' && new Set(b.questions.map((q) => q.key)).size !== b.questions.length) {
    ctx.addIssue({ code: 'custom', path: ['blocks'], message: 'Các câu hỏi bị trùng mã' });
  }
});
export type CreativeDocument = z.infer<typeof creativeDocument>;

export const methodsOf = (d: CreativeDocument): Method[] => d.blocks.map(methodOf).filter((m) => m !== undefined);
export const assetsOf = (d: CreativeDocument) => [...new Set(d.blocks.flatMap((b) =>
  b.type === 'image' ? [b.asset_id] : b.type === 'slides' ? b.asset_ids : b.type === 'video' ? [b.asset_id, ...(b.poster_id ? [b.poster_id] : [])] : []))];
export const waitOf = (d: CreativeDocument) => Math.max(0, ...d.blocks.map((b) => (b.type === 'video' ? b.wait_s : 0)));
export const find = <T extends Block['type']>(d: CreativeDocument, type: T) => d.blocks.find((b): b is Extract<Block, { type: T }> => b.type === type);

const text = (t: string, more = {}) => ({ type: 'text', text: t, ...more });
/** Mẫu dựng sẵn, không cần ảnh để dùng được ngay. */
export const TEMPLATES = [
  { id: 'simple', name: 'Lời chào và nút kết nối', document: { blocks: [text('Chào mừng quý khách', { size: 'xl', bold: true }), text('Truy cập Internet miễn phí.'), { type: 'connect' }] } },
  { id: 'government', name: 'Cơ quan nhà nước: thông báo và khảo sát hài lòng', document: { accent: '#a3201c', blocks: [
    text('Kính chào quý công dân', { size: 'l', bold: true }),
    { type: 'survey', title: 'Mời đánh giá chất lượng phục vụ', purpose: 'Cải thiện chất lượng phục vụ', questions: [
      { key: 'hai_long', label: 'Mức độ hài lòng của ông/bà?', type: 'single', options: ['Rất hài lòng', 'Hài lòng', 'Chưa hài lòng'], required: true },
      { key: 'gop_y', label: 'Góp ý thêm', type: 'text' }] },
    { type: 'connect', label: 'Bỏ qua, kết nối ngay' }] } },
  { id: 'shop', name: 'Cửa hàng: ưu đãi có đếm ngược', document: { background: '#fff8ec', accent: '#b4400b', blocks: [
    text('Ưu đãi hôm nay', { size: 'xl', bold: true }), text('Đưa màn hình này cho nhân viên để được giảm giá.'),
    { type: 'countdown', until: '2030-12-31T21:00:00+07:00', text: 'Kết thúc sau' }, { type: 'connect' }] } },
  { id: 'hotel', name: 'Khách sạn: nhập voucher', document: { background: '#f4f7f3', accent: '#1f5f4a', blocks: [
    text('WiFi dành cho khách lưu trú', { size: 'l', bold: true }), text('Nhập mã trên phiếu nhận tại quầy lễ tân.'), { type: 'voucher', label: 'Kết nối' }] } },
  { id: 'otp', name: 'Đăng nhập bằng số điện thoại', document: { blocks: [
    text('Kết nối WiFi miễn phí', { size: 'l', bold: true }), { type: 'otp', purpose: 'Xác thực khách và gửi thông tin ưu đãi khi khách đồng ý' }, { type: 'connect', label: 'Kết nối không cần số điện thoại' }] } },
  { id: 'vinaphone', name: 'Miễn phí cho thuê bao Vinaphone', document: { accent: '#0066b3', blocks: [
    text('WiFi miễn phí cho thuê bao Vinaphone', { size: 'l', bold: true }), text('Nhập số Vinaphone của bạn để nhận mã.'),
    { type: 'otp', carrier: 'vinaphone', purpose: 'Xác nhận thuê bao Vinaphone để cho truy cập miễn phí' }] } },
  { id: 'social', name: 'Đăng nhập bằng mạng xã hội', document: { blocks: [
    text('Kết nối WiFi miễn phí', { size: 'l', bold: true }), { type: 'social', providers: ['google', 'facebook', 'zalo'], purpose: 'Nhận ra khách quay lại và gửi thông tin ưu đãi khi khách đồng ý' }, { type: 'connect', label: 'Kết nối không cần đăng nhập' }] } },
].map((t) => ({ ...t, document: creativeDocument.parse(t.document) }));
