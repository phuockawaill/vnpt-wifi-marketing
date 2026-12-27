// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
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
  field: z.enum(['', 'display_name', 'email', 'birth_year', 'birthday']).default(''),
}).refine((q) => !['single', 'multi'].includes(q.type) || q.options.length >= 2, { path: ['options'], message: 'Câu hỏi chọn cần ít nhất 2 lựa chọn' });

const CODE_MAX = 40_000, TOO_LONG = 'Mã dài quá 40.000 ký tự. Ảnh hãy đưa vào thư viện thay vì nhúng thẳng vào mã.';

const block = z.discriminatedUnion('type', [
  z.object({ type: z.literal('image'), asset_id: z.uuid('Hãy chọn ảnh'), alt: z.string().max(200).default(''), width: z.number().int().min(20).max(100).default(100), ...style }),
  z.object({ type: z.literal('slides'), asset_ids: z.array(z.uuid()).min(2, 'Cần ít nhất 2 ảnh').max(6), seconds: z.number().int().min(2).max(15).default(4), ...style }),
  z.object({ type: z.literal('text'), text: z.string().trim().min(1, 'Hãy nhập nội dung').max(2000), bold: z.boolean().default(false), ...style }),
  z.object({ type: z.literal('video'), asset_id: z.uuid('Hãy chọn video'), poster_id: z.uuid().nullable().default(null), wait_s: z.number().int().min(0).max(60).default(5), ...style }),
  z.object({ type: z.literal('countdown'), until: z.iso.datetime({ offset: true, message: 'Hãy chọn thời điểm kết thúc' }), text: z.string().max(200).default(''), ...style }),
  z.object({ type: z.literal('link'), label: label('Xem thêm'), url: z.string().refine((u) => httpUrl(u), 'Địa chỉ phải bắt đầu bằng http:// hoặc https://'), ...style }),
  // Mã đơn vị tự viết. Chạy trong khung cách ly (public/code.html), nên không cần lọc nội dung ở đây.
  z.object({ type: z.literal('code'), html: z.string().max(CODE_MAX, TOO_LONG).refine((x) => x.trim(), 'Hãy nhập mã HTML'), css: z.string().max(CODE_MAX, TOO_LONG).default(''), js: z.string().max(CODE_MAX, TOO_LONG).default(''), ...style }),
  z.object({ type: z.literal('connect'), label: label('Kết nối Internet'), ...style }),
  z.object({ type: z.literal('survey'), title: z.string().trim().max(200).default(''), label: label('Gửi và kết nối'), purpose, questions: z.array(question).min(1, 'Hãy thêm ít nhất một câu hỏi').max(10), ask_gender: z.boolean().default(false), ...style }),
  z.object({ type: z.literal('otp'), label: label('Nhận mã'), channel: z.enum(['sms', 'zalo']).default('sms'), carrier: z.enum(['', 'vinaphone']).default(''), ask_birthday: z.boolean().default(false), purpose, ...style }),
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
  if (new Set(methods).size !== methods.length || ['video', 'code'].some((t) => d.blocks.filter((b) => b.type === t).length > 1)) {
    ctx.addIssue({ code: 'custom', path: ['blocks'], message: 'Mỗi loại khối kết nối, video và mã tự viết chỉ dùng một lần trong một trang' });
  }
  for (const b of d.blocks) if (b.type === 'survey' && new Set(b.questions.map((q) => q.key)).size !== b.questions.length) {
    ctx.addIssue({ code: 'custom', path: ['blocks'], message: 'Các câu hỏi bị trùng mã' });
  }
});
export type CreativeDocument = z.infer<typeof creativeDocument>;

export const methodsOf = (d: CreativeDocument): Method[] => d.blocks.map(methodOf).filter((m) => m !== undefined);
/** Ảnh trong thư viện mà mã tự viết dùng tới. */
const CODE_IMAGE = /\/media\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/(?:480|960|1600)/gi;
export const assetsOf = (d: CreativeDocument) => [...new Set(d.blocks.flatMap((b) =>
  b.type === 'image' ? [b.asset_id] : b.type === 'slides' ? b.asset_ids : b.type === 'video' ? [b.asset_id, ...(b.poster_id ? [b.poster_id] : [])]
    : b.type === 'code' ? [...`${b.html}${b.css}${b.js}`.matchAll(CODE_IMAGE)].map((m) => m[1]!.toLowerCase()) : []))];
export const waitOf = (d: CreativeDocument) => Math.max(0, ...d.blocks.map((b) => (b.type === 'video' ? b.wait_s : 0)));
export const find = <T extends Block['type']>(d: CreativeDocument, type: T) => d.blocks.find((b): b is Extract<Block, { type: T }> => b.type === type);

const text = (t: string, more = {}) => ({ type: 'text', text: t, ...more });
const single = (key: string, q: string, options: string[], required = true) => ({ key, label: q, type: 'single', options, required });
const open = (key: string, q: string, field = '') => ({ key, label: q, type: 'text', field });
const skip = { type: 'connect', label: 'Bỏ qua, kết nối ngay' };
const SATISFIED = ['Rất hài lòng', 'Hài lòng', 'Chưa hài lòng'];

/** Mẫu gộp cả ba loại mã trong ô HTML, để dán cả trang khác đè lên thì không còn sót CSS hay JavaScript của mẫu. */
const CODE_HTML = `<style>
  .hero { padding: 48px 24px; text-align: center; }
  h1 { margin: 8px 0 12px; font-size: 32px; line-height: 1.2; }
  button { width: 100%; margin-top: 28px; padding: 16px; border: 0; border-radius: 12px; font: inherit; font-weight: 700; color: #fff; background: var(--accent); }
</style>

<section class="hero">
  <p id="time"></p>
  <h1>Chào mừng quý khách</h1>
  <p>Ghi lời giới thiệu của bạn ở đây.</p>
  <button data-wifi="connect">Kết nối Internet</button>
</section>

<script>
  document.getElementById('time').textContent = new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: 'numeric', month: 'long' });
</script>`;

export const INDUSTRIES = {
  general: 'Dùng chung', cafe: 'Cà phê, nhà hàng', hotel: 'Khách sạn, lưu trú', hospital: 'Bệnh viện, phòng khám', government: 'Cơ quan nhà nước',
  shop: 'Cửa hàng, siêu thị', school: 'Trường học', travel: 'Du lịch, sự kiện', beauty: 'Làm đẹp, thể thao',
} as const;
/** Mẫu dựng sẵn, không cần ảnh để dùng được ngay. Câu chữ là gợi ý để đơn vị sửa, không hứa thay một ưu đãi cụ thể nào. */
export const TEMPLATES = ([
  { id: 'simple', industry: 'general', name: 'Lời chào và nút kết nối', document: { blocks: [text('Chào mừng quý khách', { size: 'xl', bold: true }), text('Truy cập Internet miễn phí.'), { type: 'connect' }] } },
  { id: 'code', industry: 'general', name: 'Tự viết mã HTML', document: { background: '#eef4ff', text: '#15294d', accent: '#1f4fa3', blocks: [
    { type: 'code', space: 0, html: CODE_HTML }, { type: 'connect' }] } },
  { id: 'otp', industry: 'general', name: 'Đăng nhập bằng số điện thoại', document: { blocks: [
    text('Kết nối WiFi miễn phí', { size: 'l', bold: true }), { type: 'otp', purpose: 'Xác thực khách và gửi thông tin ưu đãi khi khách đồng ý' }, { type: 'connect', label: 'Kết nối không cần số điện thoại' }] } },
  { id: 'vinaphone', industry: 'general', name: 'Miễn phí cho thuê bao Vinaphone', document: { accent: '#0066b3', blocks: [
    text('WiFi miễn phí cho thuê bao Vinaphone', { size: 'l', bold: true }), text('Nhập số Vinaphone của bạn để nhận mã.'),
    { type: 'otp', carrier: 'vinaphone', purpose: 'Xác nhận thuê bao Vinaphone để cho truy cập miễn phí' }] } },
  { id: 'social', industry: 'general', name: 'Đăng nhập bằng mạng xã hội', document: { blocks: [
    text('Kết nối WiFi miễn phí', { size: 'l', bold: true }), { type: 'social', providers: ['google', 'facebook', 'zalo'], purpose: 'Nhận ra khách quay lại và gửi thông tin ưu đãi khi khách đồng ý' }, { type: 'connect', label: 'Kết nối không cần đăng nhập' }] } },

  { id: 'cafe-menu', industry: 'cafe', name: 'Món mới và thực đơn', document: { background: '#fbf3e7', text: '#3a2416', accent: '#8a4b1f', blocks: [
    text('Hôm nay uống gì?', { size: 'xl', bold: true }), text('Ghi tên món mới của quán ở đây.', { size: 'l' }), { type: 'connect', label: 'Vào WiFi và xem thực đơn' }] } },
  { id: 'cafe-review', industry: 'cafe', name: 'Hỏi ý kiến sau bữa ăn', document: { background: '#fff8f0', text: '#3a2416', accent: '#b4400b', blocks: [
    text('Món ăn hôm nay thế nào?', { size: 'l', bold: true }),
    { type: 'survey', purpose: 'Cải thiện món ăn và phục vụ', questions: [single('mon_an', 'Món ăn, đồ uống', ['Rất ngon', 'Vừa miệng', 'Cần cải thiện']), single('phuc_vu', 'Phục vụ', SATISFIED), open('gop_y', 'Góp ý cho quán')] }, skip] } },
  { id: 'cafe-member', industry: 'cafe', name: 'Mời làm khách thân thiết', document: { background: '#2b1d14', text: '#fdf1e3', accent: '#b45a14', blocks: [
    text('Khách thân thiết của quán', { size: 'l', bold: true }), text('Để lại số điện thoại để nhận ưu đãi dành riêng cho bạn.'),
    { type: 'otp', ask_birthday: true, purpose: 'Xác thực khách thân thiết, gửi ưu đãi và quà sinh nhật khi khách đồng ý' }, { type: 'connect', label: 'Vào WiFi, để sau' }] } },

  { id: 'hotel', industry: 'hotel', name: 'Nhập mã tại quầy lễ tân', document: { background: '#f4f7f3', accent: '#1f5f4a', blocks: [
    text('WiFi dành cho khách lưu trú', { size: 'l', bold: true }), text('Nhập mã trên phiếu nhận tại quầy lễ tân.'), { type: 'voucher', label: 'Kết nối' }] } },
  { id: 'hotel-welcome', industry: 'hotel', name: 'Chào khách và dịch vụ', document: { background: '#f6f1e7', text: '#23313a', accent: '#7a5a1e', blocks: [
    text('Kính chào quý khách', { size: 'xl', bold: true }), text('Lễ tân: gọi số 0\nBữa sáng: ghi giờ phục vụ\nTrả phòng: ghi giờ trả phòng', { align: 'left' }), { type: 'connect' }] } },
  { id: 'hotel-review', industry: 'hotel', name: 'Đánh giá kỳ nghỉ', document: { background: '#eef4f7', text: '#173042', accent: '#1d5f86', blocks: [
    text('Kỳ nghỉ của quý khách', { size: 'l', bold: true }),
    { type: 'survey', purpose: 'Cải thiện dịch vụ lưu trú', questions: [single('phong', 'Phòng nghỉ', SATISFIED), single('nhan_vien', 'Nhân viên', SATISFIED), open('gop_y', 'Điều quý khách muốn chúng tôi làm tốt hơn')] }, skip] } },

  { id: 'hospital', industry: 'hospital', name: 'Hướng dẫn người bệnh', document: { background: '#eef7f7', text: '#12363b', accent: '#0b6b74', blocks: [
    text('Chào mừng đến khám bệnh', { size: 'l', bold: true }), text('1. Lấy số tại quầy tiếp đón\n2. Chờ gọi số ở phòng khám\n3. Nhận thuốc và thanh toán', { align: 'left' }), { type: 'connect', label: 'Kết nối WiFi' }] } },
  { id: 'hospital-review', industry: 'hospital', name: 'Khảo sát hài lòng người bệnh', document: { background: '#f3f9fb', text: '#12363b', accent: '#0b5f8a', blocks: [
    text('Ý kiến của người bệnh và người nhà', { size: 'l', bold: true }),
    { type: 'survey', purpose: 'Cải thiện chất lượng khám chữa bệnh', questions: [single('thoi_gian', 'Thời gian chờ', ['Nhanh', 'Chấp nhận được', 'Quá lâu']), single('thai_do', 'Thái độ phục vụ', SATISFIED), open('gop_y', 'Góp ý thêm')] }, skip] } },

  { id: 'government', industry: 'government', name: 'Khảo sát hài lòng của công dân', document: { accent: '#a3201c', blocks: [
    text('Kính chào quý công dân', { size: 'l', bold: true }),
    { type: 'survey', title: 'Mời đánh giá chất lượng phục vụ', purpose: 'Cải thiện chất lượng phục vụ', questions: [single('hai_long', 'Mức độ hài lòng của ông/bà?', SATISFIED), open('gop_y', 'Góp ý thêm')] }, skip] } },
  { id: 'government-notice', industry: 'government', name: 'Thông báo và dịch vụ công trực tuyến', document: { background: '#fffaf2', text: '#3b1512', accent: '#a3201c', blocks: [
    text('Trung tâm Phục vụ hành chính công', { size: 'l', bold: true }), text('Ông/bà có thể nộp hồ sơ và theo dõi kết quả trực tuyến.'),
    { type: 'link', label: 'Cổng Dịch vụ công quốc gia', url: 'https://dichvucong.gov.vn' }, { type: 'connect', label: 'Kết nối WiFi miễn phí' }] } },

  { id: 'shop', industry: 'shop', name: 'Ưu đãi có đếm ngược', document: { background: '#fff8ec', accent: '#b4400b', blocks: [
    text('Ưu đãi hôm nay', { size: 'xl', bold: true }), text('Đưa màn hình này cho nhân viên để nhận ưu đãi.'),
    { type: 'countdown', until: '2030-12-31T21:00:00+07:00', text: 'Kết thúc sau' }, { type: 'connect' }] } },
  { id: 'shop-interest', industry: 'shop', name: 'Hỏi nhu cầu mua sắm', document: { background: '#f3f1fb', text: '#271d4a', accent: '#5a3fb0', blocks: [
    text('Bạn đang tìm gì hôm nay?', { size: 'l', bold: true }),
    { type: 'survey', purpose: 'Giới thiệu hàng hóa phù hợp', ask_gender: true, questions: [{ key: 'nhom_hang', label: 'Nhóm hàng quan tâm', type: 'multi', options: ['Thực phẩm', 'Gia dụng', 'Thời trang', 'Điện tử'], required: true }, open('ten', 'Tên của bạn', 'display_name')] }, skip] } },

  { id: 'school', industry: 'school', name: 'Thông báo của nhà trường', document: { background: '#eef4ff', text: '#15294d', accent: '#1f4fa3', blocks: [
    text('Chào mừng đến trường', { size: 'xl', bold: true }), text('Ghi thông báo dành cho học sinh, sinh viên và phụ huynh ở đây.'), { type: 'connect', label: 'Kết nối WiFi' }] } },
  { id: 'travel', industry: 'travel', name: 'Chào du khách', document: { background: '#e9f6ef', text: '#12382a', accent: '#13684a', blocks: [
    text('Chào mừng du khách', { size: 'xl', bold: true }), text('Welcome!', { size: 'l' }), text('Ghi giờ mở cửa và số điện thoại hỗ trợ ở đây.'), { type: 'connect', label: 'Kết nối WiFi / Connect' }] } },
  { id: 'event', industry: 'travel', name: 'Sự kiện, hội nghị', document: { background: '#14213d', text: '#f7f4ea', accent: '#a85a00', blocks: [
    text('Tên sự kiện', { size: 'xl', bold: true }), { type: 'countdown', until: '2030-12-31T08:00:00+07:00', text: 'Khai mạc sau' }, text('Ghi địa điểm và chương trình ở đây.'), { type: 'connect', label: 'Vào WiFi sự kiện' }] } },
  { id: 'beauty', industry: 'beauty', name: 'Đặt lịch và tư vấn', document: { background: '#fdf1f4', text: '#4a1f30', accent: '#a83262', blocks: [
    text('Dành thời gian cho bạn', { size: 'l', bold: true }),
    { type: 'survey', purpose: 'Tư vấn dịch vụ phù hợp', questions: [{ key: 'dich_vu', label: 'Dịch vụ bạn quan tâm', type: 'multi', options: ['Chăm sóc da', 'Tóc', 'Móng', 'Thể hình'], required: true }, open('ten', 'Tên của bạn', 'display_name')] }, skip] } },
] as { id: string; industry: keyof typeof INDUSTRIES; name: string; document: object }[]).map((t) => ({ ...t, document: creativeDocument.parse(t.document) }));
