// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { FormEvent, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, Row } from './api';
import { alertError, can, useLoad, User } from './pages';
import { Dialog, fmtTime, Form, List, messageOf, Notice, num, Page, Tag, useList } from './ui';

const STATUS: Record<string, ['ok' | 'warn' | 'bad', string]> = { open: ['bad', 'Chưa xử lý'], doing: ['warn', 'Đang xử lý'], done: ['ok', 'Đã xong'] };
/** Khoảng thời gian, chỉ lấy đơn vị lớn nhất cho dễ đọc. */
const lasted = (seconds: number) => (seconds < 3600 ? `${Math.max(1, Math.round(seconds / 60))} phút` : seconds < 172800 ? `${Math.round(seconds / 3600)} giờ` : `${Math.round(seconds / 86400)} ngày`);
const between = (from: string, to?: string | null) => lasted(((to ? new Date(to) : new Date()).getTime() - new Date(from).getTime()) / 1000);

export function Incidents({ me }: { me: User }) {
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState('open');
  const [mine, setMine] = useState(false);
  const [adding, setAdding] = useState(false);
  const { data: sum, reload } = useLoad<Row>('/incidents/summary');
  const list = useList('/incidents', `&status=${status}${mine ? '&mine=1' : ''}`);
  const write = can(me, 'location:write'), owner = me.role === 'location_owner';
  const open = params.get('open');
  const show = (id?: string) => setParams(id ? { open: id } : {}, { replace: true });
  const changed = () => { reload(); list.reload(); };
  return (
    <Page title="Sự cố" intro="Tự mở khi AP hoặc thiết bị điều khiển mất kết nối, tự đóng khi hết lỗi."
      actions={(write || owner) && <button onClick={() => setAdding(true)}>Báo sự cố</button>}>
      <dl className="stats even">
        <div><dt>Chưa xử lý</dt><dd>{sum ? num(sum.open) : '…'}</dd></div>
        <div><dt>Đang xử lý</dt><dd>{sum ? num(sum.doing) : '…'}</dd></div>
        <div><dt>Đã xong trong 30 ngày</dt><dd>{sum ? num(sum.done) : '…'}</dd></div>
        <div><dt>Thời gian khắc phục thường gặp</dt><dd>{sum?.seconds ? lasted(sum.seconds) : 'Chưa có'}</dd></div>
      </dl>
      <div className="row wrap"><div className="states" role="group" aria-label="Trạng thái">{Object.entries(STATUS).map(([k, [, label]]) => <button key={k} type="button" aria-pressed={k === status} onClick={() => setStatus(k)}>{label}</button>)}</div>
        {write && <label className="check"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Giao cho tôi</label>}</div>
      <List list={list} search="Tìm theo nơi, phường xã, người xử lý" empty={status === 'done' ? 'Chưa có sự cố nào đã xong.' : 'Không có sự cố nào.'} columns={[
        { label: 'Sự cố', cell: (i) => <><button className="link strong" onClick={() => show(i.id)}>{i.place || i.title}</button><small>{i.place ? i.title : ''}</small></> },
        { label: 'Phường, xã', cell: (i) => i.ward },
        { label: 'Bắt đầu', cell: (i) => <>{fmtTime(i.started_at)}<small>{status === 'done' ? `Kéo dài ${between(i.started_at, i.resolved_at)}` : `Đã ${between(i.started_at)}`}</small></> },
        { label: 'Người xử lý', cell: (i) => i.assignee_name || <span className="muted">Chưa giao</span> },
      ]} />
      {open && <Dialog title="Chi tiết sự cố" onClose={() => show()}><Detail key={open} id={open} me={me} write={write} onChanged={changed} /></Dialog>}
      {adding && <Dialog title="Báo sự cố" onClose={() => setAdding(false)}><Form initial={{}} submitLabel="Báo sự cố" onCancel={() => setAdding(false)} fields={[
        { name: 'title', label: 'Sự cố', required: true, help: 'Ví dụ: Khách không vào được trang chào.' },
        { name: 'location_id', label: 'Địa điểm', type: 'picker', source: '/locations', labelFrom: 'location_name', required: owner },
        { name: 'note', label: 'Mô tả thêm', type: 'textarea' },
      ]} submit={(v) => api<Row>('POST', '/incidents', { title: v.title, location_id: v.location_id ?? null, note: v.note ?? '' }).then((i) => { setAdding(false); setStatus('open'); changed(); show(i.id); })} /></Dialog>}
    </Page>
  );
}

function Detail({ id, me, write, onChanged }: { id: string; me: User; write: boolean; onChanged: () => void }) {
  const [i, setI] = useState<Row | null>(null);
  const [people, setPeople] = useState<Row[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<Row>('GET', `/incidents/${id}`).then(setI, (e) => setError(messageOf(e)));
    if (write) api<{ data: Row[] }>('GET', '/incidents/people').then((r) => setPeople(r.data), alertError);
  }, [id, write]);
  const send = (body: Row) => {
    setBusy(true);
    setError('');
    // Ghi chú đang viết dở thì gửi kèm luôn.
    api<Row>('POST', `/incidents/${id}`, { ...body, note }).then((r) => { setI(r); setNote(''); onChanged(); }, (e) => setError(messageOf(e))).finally(() => setBusy(false));
  };
  if (!i) return <div className="form">{error ? <Notice kind="error">{error}</Notice> : <p className="muted">Đang tải…</p>}</div>;
  const done = i.status === 'done', down = i.aps.filter((a: Row) => a.down).length;
  const [kind, label] = STATUS[i.status]!;
  return (
    <div className="form incident">
      <div><h3>{i.place || i.title}</h3><p>{i.place && `${i.title}. `}{done ? `Kéo dài ${between(i.started_at, i.resolved_at)}.` : `Đã ${between(i.started_at)}, từ ${fmtTime(i.started_at)}.`} <Tag kind={kind}>{label}</Tag></p>
        {(i.address || i.ward) && <p>{[i.address, i.ward].filter(Boolean).join(', ')}</p>}
        {i.lat != null && <p><a href={`https://www.google.com/maps/dir/?api=1&destination=${i.lat},${i.lng}`} target="_blank" rel="noreferrer">Chỉ đường bằng Google Maps</a></p>}
        {!done && i.kind === 'network' && i.check_message && <p className="muted">{i.check_message}</p>}</div>
      {i.aps.length > 0 && <div><h3>{down ? `${num(down)} trên ${num(i.aps.length)} AP mất tín hiệu` : `${num(i.aps.length)} AP`}</h3>
        <ul className="lines">{i.aps.map((a: Row) => <li key={a.id}><span>{a.name}<small>{[a.model, a.note].filter(Boolean).join(', ')}</small></span><span><Tag kind={a.down ? 'bad' : a.last_seen_at ? 'ok' : ''}>{a.down ? 'Mất tín hiệu' : a.last_seen_at ? 'Bình thường' : 'Chưa có khách'}</Tag>{a.last_seen_at && <small>Khách gần nhất {fmtTime(a.last_seen_at)}</small>}</span></li>)}</ul></div>}
      {write && <><label className="field"><span>Người xử lý</span><select disabled={busy} value={i.assignee_id ?? ''} onChange={(e) => send({ assignee_id: e.target.value || null })}><option value="">Chưa giao</option>
        {i.assignee_id && !people.some((p) => p.id === i.assignee_id) && <option value={i.assignee_id}>{i.assignee_name}</option>}{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); send({}); }}><label className="field"><span>Ghi chú</span><textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Đã kiểm tra gì, cần thêm gì" /></label>
          <div className="buttons">{!done && i.assignee_id !== me.id && <button type="button" disabled={busy} onClick={() => send({ assignee_id: me.id })}>Nhận việc</button>}
            {done ? <button type="button" disabled={busy} className="quiet" onClick={() => send({ status: i.assignee_id ? 'doing' : 'open' })}>Mở lại</button> : <button type="button" disabled={busy} className={i.assignee_id === me.id ? '' : 'quiet'} onClick={() => send({ status: 'done' })}>Đã xong</button>}
            <button className="quiet" disabled={busy || !note.trim()}>Lưu ghi chú</button></div></form></>}
      {error && <Notice kind="error">{error}</Notice>}
      <div><h3>Diễn biến</h3><ol className="lines">{[...i.notes].reverse().map((n: Row) => <li key={n.id}><span>{n.text}</span><small>{n.actor_name || 'Hệ thống'}, {fmtTime(n.at)}</small></li>)}</ol></div>
    </div>
  );
}
