// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Component, FormEvent, ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { api, ApiError, Row } from './api';

export const fmtTime = (s?: string | null) => (s ? new Date(s).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : '');
export const fmtDate = (d?: string | null) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '');
export const num = (n: number | null | undefined) => (n ?? 0).toLocaleString('vi-VN');
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Có lỗi, hãy thử lại');

export const Notice = ({ kind = 'info', children }: { kind?: 'info' | 'error' | 'ok' | 'warn'; children: ReactNode }) =>
  <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>{children}</div>;
export const Tag = ({ kind = '', children }: { kind?: '' | 'ok' | 'warn' | 'bad'; children: ReactNode }) => <span className={`tag ${kind}`}>{children}</span>;

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  // showModal đưa con trỏ vào nút Đóng, nên ô nào cần gõ ngay thì đánh dấu data-focus.
  useEffect(() => { ref.current?.showModal(); ref.current?.querySelector<HTMLElement>('[data-focus]')?.focus(); }, []);
  return (
    <dialog ref={ref} className={wide ? 'wide' : ''} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <header><h2 id={id}>{title}</h2><button type="button" className="icon" aria-label="Đóng" onClick={onClose}>✕</button></header>
      {children}
    </dialog>
  );
}

// ---- Biểu mẫu
export interface Field {
  /** Tên trường, có thể lồng nhau: "session_defaults.duration_min" */
  name: string;
  label: string;
  type?: 'text' | 'number' | 'select' | 'textarea' | 'password' | 'date' | 'email' | 'picker' | 'custom';
  /** Cho type custom: tự vẽ ô nhập. */
  render?: (value: any, set: (v: unknown) => void) => ReactNode;
  options?: { value: string; label: string }[];
  /** Cho type picker: nơi tìm, và trường chứa tên của mục đang chọn khi sửa. */
  source?: string;
  labelFrom?: string;
  filter?: (r: Row) => boolean;
  /** Cho type picker: tên gõ vào chưa có thì thêm mới ngay tại ô. */
  create?: { label: (text: string) => string; run: (text: string) => Promise<Row> };
  /** Cho type picker: điền thêm các trường khác theo mục vừa chọn. */
  fill?: (r: Row, v: Row) => Row;
  /** Mã đăng nhập: bật bàn phím số và gợi ý mã của trình duyệt. */
  code?: boolean;
  required?: boolean;
  help?: string;
  unit?: string;
  half?: boolean;
  section?: string;
  /** Ít dùng: nằm trong phần "Tùy chọn thêm", đóng sẵn. */
  extra?: boolean;
}
export const read = (o: Row | undefined, path: string): any => path.split('.').reduce<any>((v, k) => v?.[k], o);
function write(o: Row, path: string, value: unknown): Row {
  const [k, ...rest] = path.split('.') as [string, ...string[]];
  return { ...o, [k]: rest.length ? write(o[k] ?? {}, rest.join('.'), value) : value };
}

function Picker({ id, field, value, label, onPick, invalid }: { id: string; field: Field; value: string | null; label: string; onPick: (r: Row | null) => void; invalid: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const [found, setFound] = useState<Row[] | null>(null);
  useEffect(() => {
    if (text === null) return;
    let live = true;
    const t = setTimeout(() => api<{ data: Row[] }>('GET', `${field.source}${field.source!.includes('?') ? '&' : '?'}limit=${field.filter ? 200 : 20}&q=${encodeURIComponent(text)}`)
      .then((r) => live && setFound(field.filter ? r.data.filter(field.filter).slice(0, 20) : r.data), () => live && setFound([])), 200);
    return () => { live = false; clearTimeout(t); };
  }, [text, field]);
  const [bad, setBad] = useState('');
  const close = () => { setText(null); setFound(null); setBad(''); };
  const typed = text?.trim() ?? '';
  const isNew = field.create && typed && !found?.some((r) => r.name?.toLowerCase() === typed.toLowerCase());
  return (
    <div className="picker" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) close(); }}>
      <input id={id} autoComplete="off" placeholder="Gõ để tìm" aria-invalid={invalid} value={text ?? (value ? label : '')}
        onFocus={() => setText('')} onChange={(e) => setText(e.target.value)} />
      {value && !field.required && <button type="button" className="icon" aria-label={`Bỏ chọn ${field.label}`} onClick={() => { onPick(null); close(); }}>✕</button>}
      {found && <ul>{found.length === 0 && !isNew && <li className="empty">Không tìm thấy</li>}
        {found.map((r) => <li key={r.id}><button type="button" onClick={() => { onPick(r); close(); }}>{r.name ?? r.full_name}{r.address && <small>{r.address}</small>}</button></li>)}
        {isNew && <li><button type="button" className="new" onClick={() => field.create!.run(typed).then((r) => { onPick(r); close(); }, (e) => setBad(messageOf(e)))}>{field.create!.label(typed)}</button>{bad && <p className="bad">{bad}</p>}</li>}</ul>}
    </div>
  );
}

export function Form({ fields, initial, submit, submitLabel = 'Lưu', onCancel, children, extraOpen = false }: {
  fields: Field[] | ((v: Row) => Field[]); initial: Row; submit: (v: Row) => Promise<unknown>; submitLabel?: string; onCancel?: () => void; children?: ReactNode;
  /** Mở sẵn phần "Tùy chọn thêm", khi trong đó đã có giá trị. */
  extraOpen?: boolean;
}) {
  const [v, setV] = useState(initial);
  const [error, setError] = useState<ApiError | Error | null>(null);
  const [busy, setBusy] = useState(false);
  const base = useId();
  const list = typeof fields === 'function' ? fields(v) : fields;
  const errors = error instanceof ApiError ? error.errors : [];
  const [open, setOpen] = useState(extraOpen);
  const extras = list.filter((f) => f.extra);
  const orphan = errors.filter((e) => !list.some((f) => f.name === e.field));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      let out = v;
      for (const f of list) if (f.type === 'number') {
        const raw = read(out, f.name);
        out = write(out, f.name, raw === '' || raw === undefined || raw === null ? null : Number(raw));
      }
      await submit(out);
    } catch (x) {
      if (x instanceof ApiError && x.errors.some((e) => extras.some((f) => f.name === e.field))) setOpen(true);
      setError(x as Error);
    } finally {
      setBusy(false);
    }
  }
  const draw = (f: Field) => {
        const id = `${base}-${f.name}`;
        const bad = errors.find((e) => e.field === f.name)?.message;
        const value = read(v, f.name) ?? '';
        const common = {
          id, required: f.required, 'aria-invalid': !!bad, 'aria-describedby': bad || f.help ? `${id}-d` : undefined,
          value, onChange: (e: { target: { value: string } }) => setV(write(v, f.name, e.target.value)),
        };
        return [
          f.section && <h3 key={`${f.name}-s`}>{f.section}</h3>,
          f.type === 'custom' ? <fieldset key={f.name} className="field"><legend>{f.label}</legend>{f.render!(read(v, f.name), (x) => setV((old) => write(old, f.name, x)))}
            {(bad || f.help) && <p className={bad ? 'bad' : 'help'}>{bad ?? f.help}</p>}</fieldset> :
          <div key={f.name} className={`field${f.half ? ' half' : ''}`}>
            <label htmlFor={id}>{f.label}{!f.required && !['select', 'password'].includes(f.type ?? '') && <span className="opt"> (không bắt buộc)</span>}</label>
            {f.type === 'select' ? <select {...common}>{!f.required && <option value="">Không chọn</option>}{f.required && value === '' && <option value="" disabled>Chọn…</option>}{f.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
              : f.type === 'textarea' ? <textarea rows={3} {...common} />
              : f.type === 'picker' ? <Picker id={id} field={f} value={value || null} label={read(v, f.labelFrom!) ?? ''} invalid={!!bad}
                  onPick={(r) => setV((old) => { const next = write(write(old, f.name, r?.id ?? null), f.labelFrom!, r?.name ?? r?.full_name ?? ''); return r && f.fill ? { ...next, ...f.fill(r, next) } : next; })} />
              : <div className="with-unit"><input type={f.type ?? 'text'} step={f.type === 'number' ? 'any' : undefined} autoComplete={f.type === 'password' ? 'new-password' : f.code ? 'one-time-code' : undefined} autoFocus={f.code} {...common} />{f.unit && <span>{f.unit}</span>}</div>}
            {(bad || f.help) && <p id={`${id}-d`} className={bad ? 'bad' : 'help'}>{bad ?? f.help}</p>}
          </div>,
        ];
  };
  return (
    <form onSubmit={onSubmit} className="form">
      {list.filter((f) => !f.extra).map(draw)}
      {extras.length > 0 && <details className="extra" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}><summary>Tùy chọn thêm</summary><div className="form inner">{extras.map(draw)}</div></details>}
      {children}
      {error && (!errors.length || orphan.length > 0) && <Notice kind="error">{orphan.length ? orphan.map((e) => e.message).join('. ') : error.message}</Notice>}
      <footer>{onCancel && <button type="button" className="quiet" onClick={onCancel}>Hủy</button>}<button disabled={busy}>{busy ? 'Đang lưu…' : submitLabel}</button></footer>
    </form>
  );
}

// ---- Danh sách có tìm kiếm và "tải thêm"
/** fromUrl: danh sách chính của trang, nhận chữ tìm từ ?q= khi mở bằng Tìm nhanh. */
export function useList(path: string, params = '', fromUrl = false) {
  const { key, search } = useLocation();
  const asked = fromUrl ? new URLSearchParams(search).get('q') : null;
  const [q, setQ] = useState(asked ?? '');
  useEffect(() => { if (asked !== null) setQ(asked); }, [key]);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const turn = useRef(0);
  const load = useCallback(async (from?: string) => {
    const mine = ++turn.current;
    try {
      const r = await api<{ data: Row[]; next_cursor: string | null }>('GET', `${path}?q=${encodeURIComponent(q)}${params}${from ? `&cursor=${from}` : ''}`);
      if (mine !== turn.current) return;
      setRows((old) => (from ? [...(old ?? []), ...r.data] : r.data));
      setCursor(r.next_cursor);
      setError('');
    } catch (e) {
      if (mine === turn.current) setError(messageOf(e));
    }
  }, [path, params, q]);
  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);
  return { q, setQ, rows, cursor, error, reload: () => load(), more: () => load(cursor!) };
}
export interface Column { label: string; cell: (r: Row) => ReactNode; right?: boolean }
export function List({ list, columns, empty, search, filters, actions, pick }: {
  list: ReturnType<typeof useList>; columns: Column[]; empty: ReactNode; search?: string; /** Bộ lọc, nằm cùng hàng với ô tìm. */ filters?: ReactNode; actions?: (r: Row) => ReactNode;
  /** Có thì mỗi dòng có ô chọn, để làm một việc với nhiều dòng. */
  pick?: { ids: string[]; set: (ids: string[]) => void };
}) {
  const all = !!list.rows?.length && list.rows.every((r) => pick?.ids.includes(r.id));
  return (
    <>
      {(search || filters) && <div className="toolbar">{search && <input type="search" className="search" aria-label={search} placeholder={search} value={list.q} onChange={(e) => list.setQ(e.target.value)} />}{filters}</div>}
      {list.error && <Notice kind="error">{list.error} <button type="button" className="link" onClick={list.reload}>Thử lại</button></Notice>}
      {!list.rows ? !list.error && <p className="muted">Đang tải…</p>
        : !list.rows.length ? <div className="empty">{list.q ? `Không có kết quả cho "${list.q}".` : empty}</div>
        : <div className="table"><table>
            <thead><tr>{pick && <th className="pick"><input type="checkbox" aria-label="Chọn tất cả" checked={all} onChange={() => pick.set(all ? [] : list.rows!.map((r) => r.id))} /></th>}{columns.map((c) => <th key={c.label} className={c.right ? 'right' : ''}>{c.label}</th>)}{actions && <th><span className="sr">Thao tác</span></th>}</tr></thead>
            <tbody>{list.rows.map((r) => <tr key={r.id}>{pick && <td className="pick"><input type="checkbox" aria-label={`Chọn ${r.name}`} checked={pick.ids.includes(r.id)} onChange={() => pick.set(pick.ids.includes(r.id) ? pick.ids.filter((x) => x !== r.id) : [...pick.ids, r.id])} /></td>}{columns.map((c) => <td key={c.label} className={c.right ? 'right' : ''}>{c.cell(r)}</td>)}{actions && <td className="actions">{actions(r)}</td>}</tr>)}</tbody>
          </table></div>}
      {list.cursor && <button type="button" className="quiet" onClick={list.more}>Tải thêm</button>}
    </>
  );
}
/** Các thao tác ít dùng của một dòng, gom vào một nút để dòng không bị chật. */
export function More({ label, items }: { label: string; items: (false | null | undefined | [string, () => void])[] }) {
  const id = useId();
  const shown = items.filter((x) => !!x);
  const menu = useRef<HTMLDivElement>(null);
  if (!shown.length) return null;
  // Menu nằm ở lớp trên cùng nên không bị khung cuộn của bảng cắt mất; vị trí tính theo nút lúc mở.
  const place = (button: HTMLElement) => {
    const r = button.getBoundingClientRect();
    const height = shown.length * 40 + 10;
    Object.assign(menu.current!.style, { left: `${Math.max(8, r.right - 200)}px`, top: `${r.bottom + height > innerHeight ? Math.max(8, r.top - height) : r.bottom + 4}px` });
  };
  return <><button type="button" className="link" popoverTarget={id} aria-label={`Thao tác khác với ${label}`} onClick={(e) => place(e.currentTarget)}>Khác</button>
    <div ref={menu} id={id} popover="auto" className="menu">{shown.map(([text, run]) => <button key={text} type="button" onClick={() => { menu.current!.hidePopover(); run(); }}>{text}</button>)}</div></>;
}
/** Một trang gặp lỗi thì chỉ trang đó báo lỗi, menu và các trang khác vẫn dùng được. Đặt `key` theo đường dẫn để sang trang khác là hết. */
export class Safe extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <Page title="Trang này gặp lỗi"><Notice kind="error">Chưa hiện được trang. Dữ liệu của bạn không bị ảnh hưởng. <button className="link" onClick={() => location.reload()}>Tải lại trang</button></Notice></Page> : this.props.children;
  }
}
export function Page({ title, intro, actions, children }: { title: string; intro?: string; actions?: ReactNode; children: ReactNode }) {
  useEffect(() => { document.title = `${title} · WiFi Marketing`; }, [title]);
  return <><header className="page"><div><h1>{title}</h1>{intro && <p>{intro}</p>}</div>{actions && <div className="buttons">{actions}</div>}</header>{children}</>;
}
export function Confirm({ title, text, action, run, onClose }: { title: string; text: string; action: string; run: () => Promise<unknown>; onClose: () => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <Dialog title={title} onClose={onClose}><div className="form"><p>{text}</p>{error && <Notice kind="error">{error}</Notice>}
    <footer><button type="button" className="quiet" onClick={onClose}>Hủy</button><button type="button" className="danger" disabled={busy} onClick={() => {
      setBusy(true);
      run().catch((e) => { setError(messageOf(e)); setBusy(false); });
    }}>{action}</button></footer></div></Dialog>;
}
