// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { ReactNode, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { api, ApiError, Row } from './api';
import { alertError, can, Share, useLoad, User } from './pages';
import { CodeFields } from './code-block';
import { PhonePreview } from './qr';
import { NewCreative } from './templates';
import { Confirm, Dialog, fmtTime, Form, List, messageOf, More, Notice, num, Page, Tag, useList } from './ui';

export const CREATIVE_STATUS: Record<string, ['' | 'ok' | 'warn' | 'bad', string]> = {
  draft: ['', 'Nháp'], pending: ['warn', 'Chờ duyệt'], approved: ['ok', 'Đã duyệt'], rejected: ['bad', 'Bị từ chối'], archived: ['', 'Lưu trữ'],
};
const Status = ({ c }: { c: Row }) => { const [kind, text] = CREATIVE_STATUS[c.status]!; return <Tag kind={kind}>{text}</Tag>; };

export function Creatives({ me }: { me: User }) {
  const [params] = useSearchParams();
  const [status, setStatus] = useState(params.get('status') ?? '');
  const list = useList('/creatives', status && `&status=${status}`);
  const { data: templates } = useLoad<{ data: Row[]; industries: Row[] }>('/creatives/templates');
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const write = can(me, 'creative:write');
  const act = (c: Row, what: string) => api('POST', `/creatives/${c.id}/${what}`).then(list.reload, alertError);
  return (
    <Page title="Trang quảng cáo" intro="Trang khách nhìn thấy khi vào WiFi. Trang phải được duyệt trước khi đưa vào chiến dịch."
      actions={write && <button disabled={!templates} onClick={() => setCreating(true)}>Tạo trang</button>}>
      <List list={list} search="Tìm theo tên" filters={<label className="inline">Trạng thái <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Tất cả</option>{Object.entries(CREATIVE_STATUS).map(([k, v]) => <option key={k} value={k}>{v[1]}</option>)}</select></label>} empty="Chưa có trang nào. Tạo trang đầu tiên từ một mẫu có sẵn."
        columns={[
          { label: 'Tên', cell: (c) => <><button className="link strong" onClick={() => navigate(`/creatives/${c.id}`)}>{c.name}</button><small>{c.creator_name}</small></> },
          { label: 'Trạng thái', cell: (c) => <><Status c={c} />{c.status === 'rejected' && <small>{c.reject_reason}</small>}</> },
          { label: 'Phiên bản', cell: (c) => <>Bản {c.version_no}<small>{!c.approved_no ? 'Chưa có bản được duyệt' : c.approved_no === c.version_no ? '' : `Đang dùng bản ${c.approved_no}`}</small></> },
          { label: 'Chiến dịch', right: true, cell: (c) => num(c.campaign_count) },
          { label: 'Sửa lần cuối', cell: (c) => fmtTime(c.updated_at) },
        ]}
        actions={(c) => <>{can(me, 'creative:approve') && c.status === 'pending' && <button className="link" onClick={() => navigate(`/creatives/${c.id}`)}>Xem và duyệt</button>}
          {(c.status !== 'pending' || !can(me, 'creative:approve')) && <button className="link" onClick={() => navigate(`/creatives/${c.id}`)}>Mở</button>}
          <More label={c.name} items={[write && ['Nhân bản', () => act(c, 'clone')], write && c.status !== 'archived' && ['Lưu trữ', () => act(c, 'archive')]]} /></>} />
      {creating && <NewCreative templates={templates!.data} industries={templates!.industries} onClose={() => setCreating(false)} onDone={(c) => navigate(`/creatives/${c.id}`)} />}
    </Page>
  );
}

// ---- Trình dựng theo khối
const BLOCKS: Record<string, { name: string; make: () => Row }> = {
  text: { name: 'Văn bản', make: () => ({ text: 'Nội dung', bold: false }) },
  image: { name: 'Ảnh', make: () => ({ asset_id: '', alt: '' }) },
  slides: { name: 'Slide ảnh', make: () => ({ asset_ids: [], seconds: 4 }) },
  video: { name: 'Video', make: () => ({ asset_id: '', poster_id: null, wait_s: 5 }) },
  countdown: { name: 'Đếm ngược', make: () => ({ until: new Date(Date.now() + 7 * 86_400_000).toISOString(), text: 'Kết thúc sau' }) },
  link: { name: 'Liên kết', make: () => ({ label: 'Xem thêm', url: '' }) },
  code: { name: 'Mã HTML tự viết', make: () => ({ html: '<h1>Chào mừng quý khách</h1>', css: '', js: '' }) },
  connect: { name: 'Nút kết nối', make: () => ({ label: 'Kết nối Internet' }) },
  survey: { name: 'Khảo sát', make: () => ({ title: 'Mời trả lời khảo sát', label: 'Gửi và kết nối', purpose: '', ask_gender: false, questions: [{ key: 'q1', label: '', type: 'single', options: ['Có', 'Không'], required: true, field: '' }] }) },
  otp: { name: 'Số điện thoại và OTP', make: () => ({ label: 'Nhận mã', channel: 'sms', carrier: '', purpose: '' }) },
  social: { name: 'Google, Facebook, Zalo', make: () => ({ providers: ['google', 'facebook', 'zalo'], purpose: '' }) },
  voucher: { name: 'Voucher', make: () => ({ label: 'Dùng voucher' }) },
};
const ONCE = ['connect', 'survey', 'otp', 'social', 'voucher', 'video', 'code'];
export const SOCIAL: [string, string][] = [['google', 'Google'], ['facebook', 'Facebook'], ['zalo', 'Zalo']];

function Input({ label, half, children }: { label: string; half?: boolean; children: ReactNode }) {
  return <label className={`field${half ? ' half' : ''}`}><span>{label}</span>{children}</label>;
}
export const Text = ({ label, value, set, half, long }: { label: string; value: string; set: (v: string) => void; half?: boolean; long?: boolean }) =>
  <Input label={label} half={half}>{long ? <textarea rows={3} value={value} onChange={(e) => set(e.target.value)} /> : <input value={value} onChange={(e) => set(e.target.value)} />}</Input>;
const Num = ({ label, value, set, min, max }: { label: string; value: number; set: (v: number) => void; min: number; max: number }) =>
  <Input label={label} half><input type="number" min={min} max={max} value={value} onChange={(e) => set(Number(e.target.value))} /></Input>;
const Select = ({ label, value, set, options }: { label: string; value: string; set: (v: string) => void; options: [string, string][] }) =>
  <Input label={label} half><select value={value} onChange={(e) => set(e.target.value)}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Input>;
export const Check = ({ label, value, set }: { label: string; value: boolean; set: (v: boolean) => void }) =>
  <label className="check"><input type="checkbox" checked={value} onChange={(e) => set(e.target.checked)} />{label}</label>;

export function AssetPicker({ kind, onPick, onClose }: { kind: 'image' | 'video'; onPick: (id: string) => void; onClose: () => void }) {
  const list = useList('/assets', `&kind=${kind}`);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const upload = async (f?: File) => {
    if (!f) return;
    setBusy(true);
    setError('');
    const body = new FormData();
    body.append('file', f);
    try {
      const a = await api('POST', '/assets', body);
      if (a.kind === kind) onPick(a.id); else setError(kind === 'image' ? 'File vừa chọn là video, hãy chọn ảnh' : 'File vừa chọn là ảnh, hãy chọn video');
    } catch (e) { setError(messageOf(e)); }
    setBusy(false);
  };
  return <Dialog title={kind === 'image' ? 'Chọn ảnh' : 'Chọn video'} onClose={onClose} wide><div className="form">
    <label className="file">{kind === 'image' ? 'Tải ảnh lên (PNG, JPG, WebP, GIF, tối đa 5 MB)' : 'Tải video lên (MP4 hoặc WebM, tối đa 20 MB)'}
      <input type="file" disabled={busy} accept={kind === 'image' ? 'image/png,image/jpeg,image/webp,image/gif' : 'video/mp4,video/webm'} onChange={(e) => upload(e.target.files?.[0])} /></label>
    {busy && <p className="muted">Đang tải lên…</p>}
    {error && <Notice kind="error">{error}</Notice>}
    {list.rows?.length === 0 && <p className="muted">Thư viện chưa có file nào.</p>}
    <ul className="assets">{list.rows?.map((a) => <li key={a.id}><button type="button" onClick={() => onPick(a.id)}>{kind === 'image' ? <img src={`/media/${a.id}/480`} alt="" loading="lazy" /> : <span className="film">▶</span>}<span>{a.name}</span></button>
      <button type="button" className="link" onClick={() => api('DELETE', `/assets/${a.id}`).then(list.reload, (e) => setError(messageOf(e)))}>Xóa</button></li>)}</ul>
    {list.cursor && <button type="button" className="quiet" onClick={list.more}>Tải thêm</button>}
  </div></Dialog>;
}
export function Asset({ label, kind, value, set, clear }: { label: string; kind: 'image' | 'video'; value: string | null; set: (v: string) => void; clear?: () => void }) {
  const [open, setOpen] = useState(false);
  return <div className="field"><span className="label">{label}</span><div className="asset">
    {value && (kind === 'image' ? <img src={`/media/${value}/480`} alt="" /> : <span className="film">▶</span>)}
    <button type="button" className="quiet" onClick={() => setOpen(true)}>{value ? 'Đổi' : kind === 'image' ? 'Chọn ảnh' : 'Chọn video'}</button>
    {value && clear && <button type="button" className="link" onClick={clear}>Bỏ</button>}</div>
    {open && <AssetPicker kind={kind} onClose={() => setOpen(false)} onPick={(id) => { set(id); setOpen(false); }} />}</div>;
}

export function Questions({ value, set }: { value: Row[]; set: (q: Row[]) => void }) {
  const put = (i: number, o: Row) => set(value.map((q, k) => (k === i ? { ...q, ...o } : q)));
  const add = () => {
    let n = value.length + 1;
    while (value.some((q) => q.key === `q${n}`)) n++;
    set([...value, { key: `q${n}`, label: '', type: 'text', options: [], required: false, field: '' }]);
  };
  return <div className="questions">{value.map((q, i) => <fieldset key={q.key}><legend>Câu {i + 1}</legend>
    <Text label="Câu hỏi" value={q.label} set={(label) => put(i, { label })} />
    <Select label="Kiểu trả lời" value={q.type} set={(type) => put(i, { type, field: '', options: ['single', 'multi'].includes(type) ? (q.options.length ? q.options : ['Có', 'Không']) : [] })} options={[['single', 'Chọn một'], ['multi', 'Chọn nhiều'], ['text', 'Chữ'], ['number', 'Số']]} />
    {['text', 'number'].includes(q.type) && <Select label="Lưu vào hồ sơ" value={q.field} set={(field) => put(i, { field })} options={q.type === 'number' ? [['', 'Không'], ['birth_year', 'Năm sinh']] : [['', 'Không'], ['display_name', 'Tên khách'], ['email', 'Email'], ['birthday', 'Ngày sinh nhật (không hỏi năm)']]} />}
    {['single', 'multi'].includes(q.type) && <Text label="Lựa chọn, mỗi dòng một mục" long value={q.options.join('\n')} set={(x) => put(i, { options: x.split('\n') })} />}
    <div className="row"><Check label="Bắt buộc" value={q.required} set={(required) => put(i, { required })} />{value.length > 1 && <button type="button" className="link" onClick={() => set(value.filter((_, k) => k !== i))}>Xóa câu này</button>}</div>
  </fieldset>)}{value.length < 10 && <button type="button" className="quiet" onClick={add}>Thêm câu hỏi</button>}</div>;
}

function BlockFields({ b, set }: { b: Row; set: (o: Row) => void }) {
  const purpose = <Text label="Mục đích thu thập, khách sẽ đọc thấy" value={b.purpose} set={(purpose) => set({ purpose })} />;
  return <div className="form">
    {b.type === 'text' && <><Text label="Nội dung" long value={b.text} set={(text) => set({ text })} /><Check label="In đậm" value={b.bold} set={(bold) => set({ bold })} /></>}
    {b.type === 'code' && <CodeFields b={b} set={set} />}
    {b.type === 'image' && <><Asset label="Ảnh" kind="image" value={b.asset_id} set={(asset_id) => set({ asset_id })} /><Text label="Mô tả ảnh cho người dùng trình đọc màn hình" value={b.alt} set={(alt) => set({ alt })} /><Num label="Chiều rộng (%)" value={b.width ?? 100} set={(width) => set({ width })} min={20} max={100} /></>}
    {b.type === 'slides' && <>{[...b.asset_ids, ...(b.asset_ids.length < 6 ? [''] : [])].map((id: string, i: number) => <Asset key={`${i}-${id}`} label={`Ảnh ${i + 1}`} kind="image" value={id} set={(x) => set({ asset_ids: [...b.asset_ids.slice(0, i), x, ...b.asset_ids.slice(i + 1)] })} clear={() => set({ asset_ids: b.asset_ids.filter((_: string, k: number) => k !== i) })} />)}
      <Num label="Đổi ảnh sau (giây)" value={b.seconds} set={(seconds) => set({ seconds })} min={2} max={15} /></>}
    {b.type === 'video' && <><Asset label="Video" kind="video" value={b.asset_id} set={(asset_id) => set({ asset_id })} /><Asset label="Ảnh bìa" kind="image" value={b.poster_id} set={(poster_id) => set({ poster_id })} clear={() => set({ poster_id: null })} />
      <Num label="Cho kết nối sau (giây)" value={b.wait_s} set={(wait_s) => set({ wait_s })} min={0} max={60} /></>}
    {b.type === 'countdown' && <><Text label="Chữ phía trên" value={b.text} set={(text) => set({ text })} /><Input label="Kết thúc lúc"><input type="datetime-local" value={localTime(b.until)} onChange={(e) => e.target.value && set({ until: new Date(e.target.value).toISOString() })} /></Input></>}
    {b.type === 'survey' && <><Text label="Tiêu đề" value={b.title} set={(title) => set({ title })} />{purpose}<Questions value={b.questions} set={(questions) => set({ questions })} /><Check label="Hỏi giới tính (không bắt buộc trả lời)" value={b.ask_gender} set={(ask_gender) => set({ ask_gender })} /></>}
    {b.type === 'otp' && <><Select label="Gửi mã qua" value={b.channel} set={(channel) => set({ channel })} options={[['sms', 'SMS'], ['zalo', 'Zalo']]} /><Select label="Nhận số của" value={b.carrier ?? ''} set={(carrier) => set({ carrier })} options={[['', 'Mọi nhà mạng'], ['vinaphone', 'Chỉ Vinaphone']]} />{b.carrier && <p className="muted">Nhận theo đầu số, nên thuê bao đã chuyển mạng giữ số được tính theo đầu số cũ. Nếu trang còn nút kết nối thì khách mạng khác vẫn vào được bằng nút đó.</p>}<Check label="Hỏi ngày sinh nhật (ngày, tháng, không bắt buộc)" value={!!b.ask_birthday} set={(ask_birthday) => set({ ask_birthday })} />{purpose}</>}
    {b.type === 'social' && <>{SOCIAL.map(([k, t]) => <Check key={k} label={t} value={b.providers.includes(k)} set={(on) => set({ providers: SOCIAL.map(([x]) => x).filter((x) => (x === k ? on : b.providers.includes(x))) })} />)}{purpose}<p className="muted">Trang cần thêm nút kết nối hoặc OTP, vì điện thoại có thể chặn trang đăng nhập.</p></>}
    {'label' in b && <Text label="Chữ trên nút" value={b.label} set={(label) => set({ label })} />}
    {b.type === 'link' && <Text label="Địa chỉ" value={b.url} set={(url) => set({ url })} />}
    <details><summary>Căn lề, cỡ chữ, khoảng cách</summary><div className="form inner">
      <Select label="Căn lề" value={b.align ?? 'center'} set={(align) => set({ align })} options={[['left', 'Trái'], ['center', 'Giữa'], ['right', 'Phải']]} />
      <Select label="Cỡ chữ" value={b.size ?? 'm'} set={(size) => set({ size })} options={[['s', 'Nhỏ'], ['m', 'Vừa'], ['l', 'Lớn'], ['xl', 'Rất lớn']]} />
      <Num label="Khoảng cách bên dưới" value={b.space ?? 16} set={(space) => set({ space })} min={0} max={80} />
      <Input label="Màu chữ" half><input type="color" value={b.color ?? '#14263d'} onChange={(e) => set({ color: e.target.value })} /></Input></div></details>
  </div>;
}
const localTime = (s: string) => { const d = new Date(s); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

const SIZES: [string, string, number, number][] = [['phone', 'Điện thoại', 375, 667], ['tablet', 'Máy tính bảng', 768, 900], ['desktop', 'Máy tính', 1280, 800]];
function Preview({ doc }: { doc: Row }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [size, setSize] = useState(SIZES[0]!);
  const [room, setRoom] = useState(360);
  useEffect(() => {
    const on = (e: MessageEvent) => { if (e.source === ref.current?.contentWindow && e.data === 'ready') setReady(true); };
    window.addEventListener('message', on);
    const w = new ResizeObserver(([x]) => setRoom(x!.contentRect.width));
    w.observe(box.current!);
    return () => { window.removeEventListener('message', on); w.disconnect(); };
  }, []);
  useEffect(() => {
    if (!ready) return;
    // Khối chưa chọn ảnh thì tạm bỏ qua, để phần còn lại vẫn xem được.
    const blocks = doc.blocks.filter((b: Row) => !('asset_id' in b) || b.asset_id).map((b: Row) => (b.type === 'survey' ? { ...b, questions: b.questions.map((q: Row) => ({ ...q, options: q.options.filter((x: string) => x.trim()) })) } : b))
      .filter((b: Row) => b.type !== 'slides' || b.asset_ids.length);
    const t = setTimeout(() => ref.current?.contentWindow?.postMessage({ document: { ...doc, blocks } }, location.origin), doc.blocks.some((b: Row) => b.type === 'code') ? 500 : 150);
    return () => clearTimeout(t);
  }, [ready, doc]);
  const [, , w, h] = size;
  const scale = Math.min(1, room / w);
  return <section className="preview" aria-label="Xem trước"><div className="segments" role="group">{SIZES.map((s) => <button key={s[0]} type="button" aria-pressed={s === size} onClick={() => setSize(s)}>{s[1]}</button>)}</div>
    <div ref={box}><div className="frame" style={{ width: w * scale, height: h * scale }}><iframe ref={ref} title="Trang khách sẽ thấy" src="/static/preview.html?v=3" style={{ width: w, height: h, transform: `scale(${scale})` }} /></div></div></section>;
}

export function CreativeEditor({ me }: { me: User }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [c, setC] = useState<Row | null>(null);
  const [name, setName] = useState('');
  const [doc, setDoc] = useState<Row | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [asking, setAsking] = useState('');
  const take = (x: Row) => { setC(x); setName(x.name); setDoc(x.document); setDirty(false); };
  const load = () => api('GET', `/creatives/${id}`).then((x) => { take(x); return x; });
  // Trang tự viết mã thì mở sẵn ô mã.
  useEffect(() => { load().then((x) => { const at = x.document.blocks.findIndex((b: Row) => b.type === 'code'); setOpen(at < 0 ? null : at); }).catch((e) => setNote({ kind: 'error', text: messageOf(e) })); }, [id]);
  useEffect(() => {
    if (!dirty) return;
    const stay = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', stay);
    return () => window.removeEventListener('beforeunload', stay);
  }, [dirty]);
  if (!c || !doc) return note ? <Notice kind="error">{note.text}</Notice> : <p className="muted">Đang tải…</p>;

  const change = (d: Row) => { setDoc(d); setDirty(true); setNote(null); };
  const blocks: Row[] = doc.blocks;
  const setBlocks = (b: Row[]) => change({ ...doc, blocks: b });
  const move = (i: number, d: number) => { const b = [...blocks]; [b[i], b[i + d]] = [b[i + d]!, b[i]!]; setBlocks(b); setOpen(open === i ? i + d : open === i + d ? i : open); };
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setNote(null);
    try { await work(); await load(); setAsking(''); setNote({ kind: 'ok', text: done }); } catch (e) {
      const first = e instanceof ApiError ? e.errors[0] : undefined;
      const at = first && /^document\.blocks\.(\d+)/.exec(first.field);
      if (at) setOpen(Number(at[1]));
      setNote({ kind: 'error', text: first ? `${at ? `Khối ${Number(at[1]) + 1} (${BLOCKS[blocks[Number(at[1])]!.type]!.name}): ` : ''}${first.message}` : messageOf(e) });
    }
    setBusy(false);
  };
  const save = () => api('PUT', `/creatives/${id}`, { name, document: { ...doc, blocks: blocks.map((b) => (b.type === 'survey' ? { ...b, questions: b.questions.map((q: Row) => ({ ...q, options: q.options.filter((x: string) => x.trim()) })) } : b)) } });
  const approver = can(me, 'creative:approve');
  const write = can(me, 'creative:write');
  const mine = c.created_by === me.id;
  const send = async (what: string) => { if (dirty) await save(); await api('POST', `/creatives/${id}/${what}`); };
  const canSend = dirty || c.status === 'draft' || c.status === 'rejected';
  return (
    <Page title={c.name} actions={<><button className="quiet" onClick={() => (dirty ? setAsking('leave') : navigate('/creatives'))}>Quay lại</button><button className="quiet" disabled={dirty} title={dirty ? 'Hãy lưu trước' : undefined} onClick={() => setAsking('phone')}>Xem trên điện thoại</button><button className="quiet" disabled={dirty} title={dirty ? 'Hãy lưu trước' : undefined} onClick={() => setAsking('share')}>Chia sẻ</button>
      {c.status === 'pending' && approver && !dirty ? <><button className="quiet" disabled={busy} onClick={() => setAsking('reject')}>Từ chối</button><button disabled={busy} onClick={() => run(() => send('approve'), 'Đã duyệt. Chiến dịch dùng trang này sẽ hiện bản mới.')}>Duyệt</button></>
        : write && <><button className="quiet" disabled={busy || !dirty} onClick={() => run(save, 'Đã lưu nháp.')}>Lưu nháp</button>
          {approver && mine ? <button disabled={busy || !canSend} onClick={() => run(() => send('approve'), 'Đã lưu và duyệt.')}>Lưu và duyệt</button>
            : <button disabled={busy || !canSend} onClick={() => run(() => send('submit'), 'Đã gửi duyệt.')}>Gửi duyệt</button>}</>}</>}>
      <p className="muted"><Status c={c} /> {dirty ? 'Có thay đổi chưa lưu.' : c.status === 'rejected' ? `Lý do: ${c.reject_reason}` : c.approved_version_id && c.approved_version_id !== c.current_version_id ? 'Chiến dịch vẫn dùng bản đã duyệt trước đó.' : ''}</p>
      {note && <Notice kind={note.kind}>{note.text}</Notice>}
      <div className="editor">
        <div className="panel">
          <div className="form flat"><Text label="Tên trang" value={name} set={(v) => { setName(v); setDirty(true); }} />
            <div className="colors">{([['background', 'Màu nền'], ['text', 'Màu chữ'], ['accent', 'Màu nút']] as const).map(([k, t]) => <Input key={k} label={t}><input type="color" value={doc[k]} onChange={(e) => change({ ...doc, [k]: e.target.value })} /></Input>)}</div></div>
          <ol className="blocks">{blocks.map((b, i) => <li key={i}>
            <div className="bar-row"><button type="button" className="link strong" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>{i + 1}. {BLOCKS[b.type]!.name}{b.text && b.type === 'text' && <span className="muted"> {b.text.slice(0, 32)}</span>}</button>
              <span><button type="button" className="icon" aria-label={`Đưa khối ${i + 1} lên`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button><button type="button" className="icon" aria-label={`Đưa khối ${i + 1} xuống`} disabled={i === blocks.length - 1} onClick={() => move(i, 1)}>↓</button><button type="button" className="icon" aria-label={`Xóa khối ${i + 1}`} onClick={() => { setBlocks(blocks.filter((_, k) => k !== i)); setOpen(null); }}>✕</button></span></div>
            {open === i && <BlockFields b={b} set={(o) => setBlocks(blocks.map((x, k) => (k === i ? { ...x, ...o } : x)))} />}</li>)}</ol>
          <div className="add"><span className="label">Thêm khối</span><div className="buttons">{Object.entries(BLOCKS).filter(([k]) => !ONCE.includes(k) || !blocks.some((b) => b.type === k)).map(([k, v]) => <button key={k} type="button" className="quiet" onClick={() => { setBlocks([...blocks, { type: k, ...v.make(), align: 'center', size: 'm', space: 16 }]); setOpen(blocks.length); }}>{v.name}</button>)}</div></div>
          <details><summary>Các phiên bản</summary><ul className="versions">{c.versions.map((v: Row) => <li key={v.id}><span>Bản {v.version_no}{v.id === c.approved_version_id && <Tag kind="ok">Đang dùng</Tag>}<small>{fmtTime(v.created_at)}, {v.creator_name}</small></span>
            {write && v.id !== c.current_version_id && <button type="button" className="link" disabled={busy || dirty} onClick={() => run(() => api('POST', `/creatives/${id}/versions/${v.id}/restore`), `Đã lấy lại nội dung bản ${v.version_no} thành bản nháp mới.`)}>Khôi phục</button>}</li>)}</ul></details>
        </div>
        <Preview doc={doc} />
      </div>
      {asking === 'phone' && <PhonePreview id={id!} onClose={() => setAsking('')} />}
      {asking === 'share' && <Dialog title="Chia sẻ bản xem trước" onClose={() => setAsking('')}><Share kind="creative" id={id!} /></Dialog>}
      {asking === 'reject' && <Dialog title="Từ chối trang" onClose={() => setAsking('')}><Form fields={[{ name: 'reason', label: 'Lý do', type: 'textarea', required: true, help: 'Người tạo trang sẽ đọc được.' }]} initial={{}} submitLabel="Từ chối" onCancel={() => setAsking('')} submit={(v) => api('POST', `/creatives/${id}/reject`, v).then(load).then(() => { setAsking(''); setNote({ kind: 'ok', text: 'Đã từ chối.' }); })} /></Dialog>}
      {asking === 'leave' && <Confirm title="Bỏ thay đổi chưa lưu?" text="Các thay đổi từ lần lưu gần nhất sẽ mất." action="Bỏ thay đổi" onClose={() => setAsking('')} run={async () => navigate('/creatives')} />}
    </Page>
  );
}
