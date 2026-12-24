// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { KeyboardEvent, useEffect, useState } from 'react';
import { api, ApiError, Row } from './api';
import { Asset, Check, Questions, SOCIAL, Text } from './creatives';
import { fmtDate, messageOf, Notice, Tag } from './ui';

export const DAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
export const TARGETS: Record<string, string> = { location: 'Địa điểm', network: 'Wifi Network', category: 'Loại địa điểm', ward: 'Khu vực (xã, phường)', ap: 'AP' };
/** Các nơi chọn được theo từng kiểu phạm vi: [mã, tên]. */
export type Places = Record<string, [string, string][]>;

// ---- Ô nhập dùng chung cho lịch của chiến dịch và lịch riêng của từng nội dung
export const Days = ({ value, set }: { value: number[]; set: (v: number[]) => void }) =>
  <div className="days">{DAYS.map((d, i) => <button key={d} type="button" aria-pressed={value.includes(i + 1)} onClick={() => set(value.includes(i + 1) ? value.filter((x) => x !== i + 1) : [...value, i + 1].sort())}>{d}</button>)}</div>;

export const Hours = ({ value, set }: { value: Row[]; set: (v: Row[]) => void }) => <>
  {value.map((p, i) => <div key={i} className="rule"><input aria-label="Từ giờ" value={p.from} placeholder="18:00" onChange={(e) => set(value.map((x, k) => (k === i ? { ...x, from: e.target.value } : x)))} /><span>đến</span><input aria-label="Đến giờ" value={p.to} placeholder="21:00" onChange={(e) => set(value.map((x, k) => (k === i ? { ...x, to: e.target.value } : x)))} /><button type="button" className="icon" aria-label="Bỏ khung giờ" onClick={() => set(value.filter((_, k) => k !== i))}>✕</button></div>)}
  <button type="button" className="link" onClick={() => set([...value, { from: '18:00', to: '21:00' }])}>Thêm khung giờ</button></>;

export const Where = ({ value, set, places, limits }: { value: Row[]; set: (v: Row[]) => void; places: Places; limits?: boolean }) => <>
  {value.map((g, i) => <div key={i} className="rule"><select aria-label="Kiểu phạm vi" value={g.type} onChange={(e) => set(value.map((x, k) => (k === i ? { type: e.target.value, target: places[e.target.value]![0]?.[0] ?? '', kpi_daily: 0 } : x)))}>{Object.entries(TARGETS).filter(([k]) => places[k]?.length).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
    <select aria-label="Nơi" value={g.target} onChange={(e) => set(value.map((x, k) => (k === i ? { ...x, target: e.target.value } : x)))}>{places[g.type]!.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
    {limits && g.type === 'location' && <label className="mini">Tối đa mỗi ngày<input type="number" min={0} value={g.kpi_daily} onChange={(e) => set(value.map((x, k) => (k === i ? { ...x, kpi_daily: Number(e.target.value) } : x)))} /></label>}
    <button type="button" className="icon" aria-label="Bỏ nơi này" onClick={() => set(value.filter((_, k) => k !== i))}>✕</button></div>)}
  {places.location!.length > 0 && <button type="button" className="link" onClick={() => set([...value, { type: 'location', target: (places.location!.find(([id]) => !value.some((g) => g.target === id)) ?? places.location![0]!)[0], kpi_daily: 0 }])}>Thêm nơi</button>}</>;

// ---- Kiểu nội dung
const KINDS: Record<string, { name: string; hint: string; title: string; text: string; label?: string; purpose?: string }> = {
  connect: { name: 'Bấm để kết nối', hint: 'Khách bấm một nút là vào mạng.', title: 'Chào mừng quý khách', text: 'Truy cập Internet miễn phí.', label: 'Kết nối Internet' },
  otp: { name: 'Xác thực SMS', hint: 'Khách nhập số điện thoại, nhận mã rồi vào mạng.', title: 'Kết nối WiFi miễn phí', text: 'Nhập số điện thoại để nhận mã.', label: 'Nhận mã', purpose: 'Xác thực khách và gửi thông tin ưu đãi khi khách đồng ý' },
  vinaphone: { name: 'Thuê bao Vinaphone', hint: 'Chỉ số có đầu số Vinaphone nhận được mã. Thuê bao đã chuyển mạng giữ số được tính theo đầu số cũ.', title: 'WiFi miễn phí cho thuê bao Vinaphone', text: 'Nhập số Vinaphone của bạn để nhận mã.', label: 'Nhận mã', purpose: 'Xác nhận thuê bao Vinaphone để cho truy cập miễn phí' },
  survey: { name: 'Phiếu khảo sát', hint: 'Khách trả lời xong thì vào mạng.', title: 'Mời trả lời khảo sát', text: '', label: 'Gửi và kết nối', purpose: 'Cải thiện chất lượng phục vụ' },
  social: { name: 'Google, Facebook, Zalo', hint: 'Luôn kèm nút kết nối thường, vì điện thoại có thể chặn trang đăng nhập.', title: 'Kết nối WiFi miễn phí', text: '', purpose: 'Nhận ra khách quay lại và gửi thông tin ưu đãi khi khách đồng ý' },
  voucher: { name: 'Nhập voucher', hint: 'Khách nhập mã trên phiếu. Tạo mã ở mục Voucher.', title: 'WiFi dành cho khách có mã', text: 'Nhập mã trên phiếu.', label: 'Kết nối' },
};

function documentOf(kind: string, v: Row) {
  const more = { label: v.label, purpose: v.purpose };
  const main = kind === 'connect' || kind === 'voucher' ? { type: kind, label: v.label }
    : kind === 'survey' ? { type: 'survey', ...more, questions: v.questions.map((q: Row) => ({ ...q, options: q.options.filter((x: string) => x.trim()) })) }
      : kind === 'social' ? { type: 'social', providers: v.providers, purpose: v.purpose }
        : { type: 'otp', channel: 'sms', carrier: kind === 'vinaphone' ? 'vinaphone' : '', ...more };
  return { ...(kind === 'vinaphone' ? { accent: '#0066b3' } : {}), blocks: [
    v.image && { type: 'image', asset_id: v.image, alt: v.title }, v.title.trim() && { type: 'text', text: v.title, size: 'l', bold: true }, v.text.trim() && { type: 'text', text: v.text }, main,
    (kind === 'social' || v.skip) && { type: 'connect', label: kind === 'social' ? 'Kết nối không cần đăng nhập' : 'Bỏ qua, kết nối ngay' },
  ].filter(Boolean) };
}

/** Tạo nhanh một nội dung ngay trong chiến dịch. Muốn trình bày kỹ hơn thì mở lại ở mục Trang quảng cáo. */
function Quick({ kind, busy, setBusy, onDone, onClose }: { kind: string; busy: boolean; setBusy: (on: boolean) => void; onDone: (c: Row) => void; onClose: () => void }) {
  const k = KINDS[kind]!;
  // Chỉ giữ những gì người dùng đã sửa, nên đổi kiểu thì chữ mẫu đổi theo mà chữ đã gõ vẫn còn. Chữ trên nút và mục đích thu thập riêng cho từng kiểu.
  const [typed, setTyped] = useState<Row>({});
  const [own, setOwn] = useState<Record<string, Row>>({});
  const v: Row = { name: k.name, title: k.title, text: k.text, label: k.label, purpose: k.purpose, image: '', skip: false, providers: SOCIAL.map(([id]) => id),
    questions: [{ key: 'q1', label: 'Bạn hài lòng với dịch vụ ở đây không?', type: 'single', options: ['Rất hài lòng', 'Hài lòng', 'Chưa hài lòng'], required: true, field: '' }], ...typed, ...own[kind] };
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  const put = (o: Row) => setTyped({ ...typed, ...o });
  const putOwn = (o: Row) => setOwn({ ...own, [kind]: { ...own[kind], ...o } });
  useEffect(() => setError(''), [kind]);
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const body = { name: v.name, document: documentOf(kind, v) };
      // Duyệt chưa được (ví dụ chưa bật kênh SMS) thì lần sau sửa tiếp trang vừa tạo, không tạo trang thứ hai.
      const id = saved || (await api('POST', '/creatives', body)).id;
      if (saved) await api('PUT', `/creatives/${id}`, body);
      setSaved(id);
      await api('POST', `/creatives/${id}/approve`);
      onDone({ id, name: v.name, kinds: [kind] });
    } catch (e) { setError(e instanceof ApiError && e.errors[0] ? e.errors[0].message : messageOf(e)); }
    setBusy(false);
  };
  return <div className="quick form">
    <p className="muted">{k.hint}</p>
    <Text label="Tên nội dung, khách không thấy" value={v.name} set={(name) => put({ name })} />
    <Asset label="Ảnh quảng cáo (không bắt buộc)" kind="image" value={v.image} set={(image) => put({ image })} clear={() => put({ image: '' })} />
    <Text label="Tiêu đề" value={v.title} set={(title) => put({ title })} />
    <Text label="Lời giới thiệu" long value={v.text} set={(text) => put({ text })} />
    {kind === 'survey' && <Questions value={v.questions} set={(questions) => put({ questions })} />}
    {kind === 'social' && SOCIAL.map(([id, t]) => <Check key={id} label={t} value={v.providers.includes(id)} set={(on) => put({ providers: SOCIAL.map(([x]) => x).filter((x) => (x === id ? on : v.providers.includes(x))) })} />)}
    {k.purpose && <Text label="Mục đích thu thập, khách sẽ đọc thấy" value={v.purpose} set={(purpose) => putOwn({ purpose })} />}
    {k.label && <Text label="Chữ trên nút" value={v.label} set={(label) => putOwn({ label })} />}
    {['otp', 'survey'].includes(kind) && <Check label="Cho khách bỏ qua và kết nối ngay" value={v.skip} set={(skip) => put({ skip })} />}
    {error && <Notice kind="error">{error}</Notice>}
    <div className="row"><button type="button" disabled={busy} onClick={save}>{busy ? 'Đang tạo…' : 'Tạo và thêm vào chiến dịch'}</button><button type="button" className="quiet" onClick={onClose}>Hủy</button></div>
  </div>;
}

// ---- Danh sách nội dung của chiến dịch
export const hasPlan = (c: Row) => !!(c.starts_on || c.ends_on || c.day_parts.length || c.targets.length || c.weekdays.length < 7);
const plain = { weight: 1, starts_on: null, ends_on: null, weekdays: [1, 2, 3, 4, 5, 6, 7], day_parts: [], targets: [] };
function planText(c: Row, places: Places) {
  const where = c.targets.map((g: Row) => places[g.type]?.find(([id]) => id === g.target)?.[1] ?? 'Nơi đã xóa').join(', ');
  return [
    c.day_parts.map((p: Row) => `${p.from} đến ${p.to}`).join(', '), c.weekdays.length < 7 && c.weekdays.map((d: number) => DAYS[d - 1]).join(', '),
    c.starts_on && `từ ${fmtDate(c.starts_on)}`, c.ends_on && `đến hết ${fmtDate(c.ends_on)}`, where && `tại ${where}`,
  ].filter(Boolean).join(', ') || 'Theo giờ và nơi của chiến dịch';
}

const minutes = (t: string) => { const m = /^(\d\d):(\d\d)$/.exec(t); return m ? Math.min(1440, Number(m[1]) * 60 + Number(m[2])) : NaN; };
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const spans = (list: Row[]) => (list.length ? list.map((p) => [minutes(p.from), minutes(p.to)] as [number, number]).filter(([a, b]) => a < b) : [[0, 1440] as [number, number]]);
/** Giờ hiện trong ngày của từng nội dung, đã cắt theo khung giờ chiến dịch, kèm những lúc bỏ trống. */
function DayChart({ contents, hours, nameOf }: { contents: Row[]; hours: Row[]; nameOf: (id: string) => string }) {
  const whole = spans(hours);
  const rows = contents.map((c) => ({ id: c.creative_id, bars: spans(c.day_parts).flatMap(([a, b]) => whole.map(([x, y]) => [Math.max(a, x), Math.min(b, y)] as [number, number])).filter(([a, b]) => a < b) }));
  const gaps = whole.flatMap((w) => rows.flatMap((r) => r.bars).sort((a, b) => a[0] - b[0]).reduce<{ at: number; out: [number, number][] }>((s, [a, b]) => {
    if (b <= s.at || a >= w[1]) return s;
    if (a > s.at) s.out.push([s.at, a]);
    return { at: Math.max(s.at, b), out: s.out };
  }, { at: w[0], out: [] }));
  const missing = gaps.flatMap((g, i) => [...g.out, ...(g.at < whole[i]![1] ? [[g.at, whole[i]![1]] as [number, number]] : [])]);
  return <div className="daychart"><p className="strong">Giờ hiện trong ngày</p>
    {rows.map((r) => <div key={r.id} className="lane"><span>{nameOf(r.id)}</span><i role="img" aria-label={r.bars.map(([a, b]) => `${clock(a)} đến ${clock(b)}`).join(', ') || 'Không có giờ nào'}>{r.bars.map(([a, b]) => <b key={a} title={`${clock(a)} đến ${clock(b)}`} style={{ left: `${a / 14.4}%`, width: `${(b - a) / 14.4}%` }} />)}</i></div>)}
    <div className="lane scale" aria-hidden="true"><span /><i>{[0, 6, 12, 18, 24].map((h) => <em key={h} style={{ left: `${h / 0.24}%` }}>{h}h</em>)}</i></div>
    {missing.length > 0 && <p className="help">Không có nội dung nào từ {missing.map(([a, b]) => `${clock(a)} đến ${clock(b)}`).join(', ')}. Lúc đó khách thấy chiến dịch khác hoặc trang mặc định.</p>}</div>;
}

export function Contents({ value, set, pages, places, hours, split, onCreate }: {
  value: Row[]; set: (v: Row[]) => void; pages: Row[]; places: Places; hours: Row[]; split: string; onCreate: (page: Row) => void;
}) {
  const [making, setMaking] = useState('');
  /** Đang lưu thì khóa các nút kiểu, để nội dung tạo ra đúng kiểu đã bấm. */
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState('');
  const put = (i: number, o: Row) => set(value.map((x, k) => (k === i ? { ...x, ...o } : x)));
  const page = (id: string) => pages.find((p) => p.id === id);
  const nameOf = (id: string) => page(id)?.name ?? 'Trang đã xóa';
  const free = pages.filter((p) => !p.blocked && !value.some((c) => c.creative_id === p.id));
  // Phần này nằm trong biểu mẫu chiến dịch: Enter ở một ô không được lưu cả chiến dịch khi nội dung còn đang nhập dở.
  const hold = (e: KeyboardEvent) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') e.preventDefault(); };
  return <div className="contents" onKeyDown={hold}>
    {value.map((c, i) => <section key={c.creative_id} aria-label={nameOf(c.creative_id)}>
      <header><div><span className="strong">{nameOf(c.creative_id)}</span> {(page(c.creative_id)?.kinds ?? []).map((k: string) => <Tag key={k}>{KINDS[k]?.name ?? k}</Tag>)}<small>{planText(c, places)}</small></div>
        <button type="button" className="link nowrap" aria-expanded={open === c.creative_id} onClick={() => setOpen(open === c.creative_id ? '' : c.creative_id)}>{open === c.creative_id ? 'Xong' : 'Đặt giờ và nơi'}</button>
        <button type="button" className="icon" aria-label={`Bỏ ${nameOf(c.creative_id)}`} onClick={() => set(value.filter((_, k) => k !== i))}>✕</button></header>
      {open === c.creative_id && <div className="plan">
        <div><span className="label">Khung giờ</span><Hours value={c.day_parts} set={(day_parts) => put(i, { day_parts })} /></div>
        <div><span className="label">Ở các điểm WiFi</span><Where value={c.targets} set={(targets) => put(i, { targets })} places={places} /></div>
        <div><span className="label">Ngày trong tuần</span><Days value={c.weekdays} set={(weekdays) => put(i, { weekdays })} /></div>
        <div className="dates"><label>Từ ngày<input type="date" value={c.starts_on ?? ''} onChange={(e) => put(i, { starts_on: e.target.value || null })} /></label><label>Đến hết ngày<input type="date" value={c.ends_on ?? ''} onChange={(e) => put(i, { ends_on: e.target.value || null })} /></label>
          {value.length > 1 && split !== 'auto' && <label>Tỉ trọng<input type="number" min={1} max={100} value={c.weight} onChange={(e) => put(i, { weight: Number(e.target.value) })} /></label>}</div>
        <p className="help">Để trống phần nào thì theo chiến dịch.</p></div>}
    </section>)}
    <div className="adding"><span className="label">{value.length ? 'Thêm nội dung' : 'Chọn kiểu nội dung đầu tiên'}</span><div className="kinds">{Object.entries(KINDS).map(([k, x]) => <button key={k} type="button" className="quiet" aria-pressed={making === k} disabled={busy} onClick={() => setMaking(k)}>{x.name}</button>)}</div>
      {!making && free.length > 0 && <select aria-label="Dùng trang quảng cáo có sẵn" value="" onChange={(e) => set([...value, { ...plain, creative_id: e.target.value }])}><option value="" disabled>Hoặc dùng trang quảng cáo có sẵn…</option>{free.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}</div>
    {making && <Quick kind={making} busy={busy} setBusy={setBusy} onClose={() => setMaking('')} onDone={(p) => { onCreate(p); set([...value, { ...plain, creative_id: p.id }]); setMaking(''); }} />}
    {value.some((c) => c.day_parts.length) && <DayChart contents={value} hours={hours} nameOf={nameOf} />}
    {value.length > 1 && value.some(hasPlan) && <p className="help">Nội dung trùng cả giờ và nơi thì hiện luân phiên theo tỉ trọng.</p>}
  </div>;
}
