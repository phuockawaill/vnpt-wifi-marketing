// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { z } from 'zod';

/** Những gì biết về khách lúc mở cổng, dùng để nhắm quảng cáo. */
export interface GuestProfile {
  os: string;
  device_type: string;
  browser: string;
  visits_total: number;
  visits_30d: number;
  seen: string[];
  clicked: string[];
  locations: string[];
  gender: string;
  age: number | null;
  has_phone: boolean;
  has_email: boolean;
  /** Đã đăng nhập bằng: google, facebook, zalo. */
  social: string[];
  used_voucher: boolean;
  hour: number;
  weekday: number;
}

const COMPARE = ['=', '!=', '>', '<', 'between'] as const;
const FIELDS = {
  os: 'text', device_type: 'text', browser: 'text', gender: 'text',
  visits_total: 'number', visits_30d: 'number', age: 'number', hour: 'number', weekday: 'number',
  seen: 'set', clicked: 'set', locations: 'set', segment: 'set', social: 'set',
  returning: 'flag', has_phone: 'flag', has_email: 'flag', used_voucher: 'flag',
} as const;
export type FieldName = keyof typeof FIELDS;

const leaf = z.object({
  field: z.enum(Object.keys(FIELDS) as [FieldName]),
  cmp: z.enum(COMPARE).default('='),
  value: z.union([z.string().max(100), z.number(), z.boolean()]),
  to: z.number().optional(),
}).superRefine((r, ctx) => {
  const kind = FIELDS[r.field];
  const bad = (message: string) => ctx.addIssue({ code: 'custom', message });
  if (kind === 'number' ? typeof r.value !== 'number' : kind === 'flag' ? typeof r.value !== 'boolean' : typeof r.value !== 'string' || !r.value) bad('Điều kiện đối tượng chưa nhập giá trị');
  if (kind !== 'number' && !['=', '!='].includes(r.cmp)) bad('Phép so sánh không dùng được cho tiêu chí này');
  if (r.cmp === 'between' && r.to === undefined) bad('Hãy nhập đủ hai đầu của khoảng');
});
export type Leaf = z.infer<typeof leaf>;
/** 'not' chỉ do withSegments sinh ra, người dùng không gửi lên được. */
export interface Group { op: 'and' | 'or' | 'not'; rules: (Group | Leaf)[] }
/** Lồng tối đa 3 tầng để người dùng còn đọc được và không ai gửi cây quá sâu. */
const group = (depth: number): z.ZodType<Group> => z.object({
  op: z.enum(['and', 'or']),
  rules: z.array(depth > 1 ? z.union([leaf, group(depth - 1)]) : leaf).min(1, 'Nhóm điều kiện đang trống').max(20),
}) as unknown as z.ZodType<Group>;
export const audienceRules = group(3);

function test(r: Leaf, g: GuestProfile): boolean {
  if (r.field === 'returning') return (g.visits_total > 0) === (r.cmp === '=' ? r.value : !r.value);
  if (r.field === 'segment') return false; // withSegments đã thay bằng điều kiện của nhóm
  const v = g[r.field];
  if (Array.isArray(v)) return v.includes(String(r.value)) === (r.cmp === '=');
  // Chưa biết tuổi hay giới tính: không khớp điều kiện nào về trường đó, kể cả "không là".
  if (v === null || v === '') return false;
  const x = r.value as typeof v;
  switch (r.cmp) {
    case '=': return v === x;
    case '!=': return v !== x;
    case '>': return v > x;
    case '<': return v < x;
    case 'between': return Number(v) >= Number(x) && Number(v) <= r.to!;
  }
}
export function matches(rule: Group | Leaf | null, g: GuestProfile): boolean {
  if (!rule) return true;
  if (!('op' in rule)) return test(rule, g);
  if (rule.op === 'not') return !rule.rules.some((r) => matches(r, g));
  return rule.op === 'and' ? rule.rules.every((r) => matches(r, g)) : rule.rules.some((r) => matches(r, g));
}

export function leavesOf(rule: Group | Leaf | null): Leaf[] {
  return !rule ? [] : 'op' in rule ? rule.rules.flatMap(leavesOf) : [rule];
}
/** Thay tiêu chí "thuộc nhóm khách" bằng điều kiện của nhóm đó. Nhóm không còn thì không khớp ai. */
export function withSegments<T extends Group | Leaf>(rule: T, segments: Map<string, Group>): Group | Leaf {
  if ('op' in rule) return { op: rule.op, rules: rule.rules.map((r) => withSegments(r, segments)) };
  if (rule.field !== 'segment') return rule;
  const s = segments.get(String(rule.value));
  return !s ? { op: 'or', rules: [] } : rule.cmp === '=' ? s : { op: 'not', rules: [s] };
}
