// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api, Row } from './api';
import { alertError, useLoad } from './pages';
import { Confirm, Dialog, Field, fmtTime, Form, List, messageOf, Notice, num, Page, Tag, useList } from './ui';

const STATUS: Record<string, ['' | 'ok' | 'warn' | 'bad', string]> = { draft: ['', 'Nháp'], scheduled: ['warn', 'Chờ gửi'], sending: ['warn', 'Đang gửi'], done: ['ok', 'Đã xong'], cancelled: ['', 'Đã hủy'] };
const RESULT: Record<string, ['' | 'ok' | 'warn' | 'bad', string]> = { waiting: ['', 'Đang chờ'], sending: ['', 'Đang gửi'], sent: ['ok', 'Đã gửi'], failed: ['bad', 'Gửi lỗi'], skipped: ['warn', 'Không gửi'] };
export const CHANNEL: Record<string, string> = { sms: 'SMS', zalo: 'Zalo' };
const SAMPLE = 'Khách Mẫu';

/** Tin chăm sóc khách: chỉ gửi cho khách đồng ý nhận ưu đãi, có nhãn [QC] và liên kết từ chối. */
export function Care() {
  const list = useList('/care-messages');
  const [edit, setEdit] = useState<Row | null>(null);
  const [send, setSend] = useState<Row | null>(null);
  const [remove, setRemove] = useState<Row | null>(null);
  const [cancel, setCancel] = useState<Row | null>(null);
  const [view, setView] = useState<Row | null>(null);
  const running = list.rows?.some((m) => m.status === 'sending' || (m.status === 'scheduled' && Date.parse(m.send_at) <= Date.now()));
  useEffect(() => {
    if (!running) return;
    const t = setInterval(list.reload, 4000);
    return () => clearInterval(t);
  }, [running, list.reload]);
  const done = () => { setEdit(null); setSend(null); setRemove(null); setCancel(null); list.reload(); };
  return (
    <Page title="Gửi tin cho khách" intro="Gửi SMS hoặc Zalo cho khách đồng ý nhận ưu đãi. Tin chỉ đi từ 7 đến 22 giờ, mỗi khách tối đa 3 tin trong 24 giờ."
      actions={<><button onClick={() => setEdit({ channel: 'sms', body: '' })}>Soạn tin</button></>}>
      <List list={list} search="Tìm theo tên" empty="Chưa có tin nào." columns={[
        { label: 'Tin', cell: (m) => <><span className="strong">{m.name}</span><small>{m.body}</small></> },
        { label: 'Gửi tới', cell: (m) => <>{m.segment_name || 'Mọi khách đồng ý'}<small>qua {CHANNEL[m.channel]}</small></> },
        { label: 'Trạng thái', cell: (m) => <><Tag kind={STATUS[m.status]![0]}>{STATUS[m.status]![1]}</Tag><small>{m.status === 'scheduled' ? `từ ${fmtTime(m.send_at)}` : fmtTime(m.finished_at)}</small></> },
        { label: 'Kết quả', cell: (m) => m.counts.total ? <>{num(m.counts.sent)} đã gửi{m.counts.simulated > 0 && ' (giả lập)'}<small>{[m.counts.waiting && `${num(m.counts.waiting)} đang chờ`, m.counts.failed && `${num(m.counts.failed)} lỗi`, m.counts.skipped && `${num(m.counts.skipped)} không gửi`].filter(Boolean).join(', ')}</small></> : m.status === 'done' ? 'Không có khách nào phù hợp' : '' },
      ]} actions={(m) => m.status === 'draft' ? <><button className="link" onClick={() => setSend(m)}>Gửi</button><button className="link" onClick={() => setEdit(m)}>Sửa</button><button className="link" onClick={() => setRemove(m)}>Xóa</button></>
        : <>{['scheduled', 'sending'].includes(m.status) && <button className="link" onClick={() => setCancel(m)}>Hủy gửi</button>}{m.counts.total > 0 && <button className="link" onClick={() => setView(m)}>Người nhận</button>}</>} />
      {edit && <Dialog title={edit.id ? 'Sửa tin' : 'Soạn tin'} onClose={() => setEdit(null)} wide><Compose initial={edit} onDone={done} onClose={() => setEdit(null)} /></Dialog>}
      {send && <Dialog title={`Gửi tin: ${send.name}`} onClose={() => setSend(null)}><Send message={send} onDone={done} onClose={() => setSend(null)} /></Dialog>}
      {remove && <Confirm title="Xóa tin nháp" text={`Xóa "${remove.name}"?`} action="Xóa" onClose={() => setRemove(null)} run={() => api('DELETE', `/care-messages/${remove.id}`).then(done)} />}
      {cancel && <Confirm title="Hủy gửi tin" text={`Ngừng gửi "${cancel.name}"? Tin đã tới khách thì không lấy lại được.`} action="Ngừng gửi" onClose={() => setCancel(null)} run={() => api('POST', `/care-messages/${cancel.id}/cancel`).then(done)} />}
      {view && <Dialog title={`Người nhận: ${view.name}`} onClose={() => setView(null)} wide><Recipients message={view} /></Dialog>}
    </Page>
  );
}

function Compose({ initial, onDone, onClose }: { initial: Row; onDone: () => void; onClose: () => void }) {
  const { data: segments, error } = useLoad<{ data: Row[] }>('/segments?limit=200');
  if (error) return <div className="form"><Notice kind="error">{error}</Notice></div>;
  if (!segments) return <p className="form muted">Đang tải…</p>;
  const fields = (v: Row): Field[] => [
    { name: 'name', label: 'Tên', required: true, help: 'Khách không thấy tên này.' },
    { name: 'channel', label: 'Gửi qua', type: 'select', required: true, half: true, options: Object.entries(CHANNEL).map(([value, label]) => ({ value, label })) },
    { name: 'segment_id', label: 'Gửi tới', type: 'select', required: true, half: true, options: [{ value: 'all', label: 'Mọi khách đồng ý nhận ưu đãi' }, ...segments.data.map((s) => ({ value: s.id, label: `Nhóm: ${s.name}` }))] },
    { name: 'body', label: 'Nội dung', type: 'textarea', required: true, help: 'Viết {ten} ở chỗ muốn chèn tên khách.' },
    { name: 'preview', label: 'Khách sẽ nhận được', type: 'custom', render: () => <Reach segment={v.segment_id} body={v.body ?? ''} channel={v.channel} /> },
  ];
  return <Form fields={fields} initial={{ ...initial, segment_id: initial.segment_id ?? 'all' }} submitLabel="Lưu nháp" onCancel={onClose}
    submit={({ name, channel, segment_id, body }) => api(initial.id ? 'PATCH' : 'POST', `/care-messages${initial.id ? `/${initial.id}` : ''}`, { name, channel, body, segment_id: segment_id === 'all' ? null : segment_id }).then(onDone)} />;
}
function useReach(segment: string | null) {
  const [reach, setReach] = useState<Row | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api('POST', '/care-messages/audience', { segment_id: !segment || segment === 'all' ? null : segment }).then((r) => live && setReach(r), (e) => live && setError(messageOf(e)));
    return () => { live = false; };
  }, [segment]);
  return { reach, error };
}
function Reach({ segment, body, channel }: { segment: string; body: string; channel: string }) {
  const { reach, error } = useReach(segment);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!reach) return <p className="muted">Đang tải…</p>;
  // Máy chủ trả về khung tin với nội dung trống: nhãn ở đầu, câu từ chối ở cuối.
  const text = reach.example.replace('[QC] ', `[QC] ${body.replaceAll('{ten}', SAMPLE)}`);
  return <><p className="bubble">{text}</p><p className="muted">{num(text.length)} ký tự. Hiện có {num(reach.guests)} khách nhận được tin này.</p>
    {reach.channels[channel] === 'off' && <Notice kind="warn">Kênh {CHANNEL[channel]} đang tắt. Hãy bật ở mục Cấu hình trước khi gửi.</Notice>}</>;
}
function Send({ message, onDone, onClose }: { message: Row; onDone: () => void; onClose: () => void }) {
  const { reach, error } = useReach(message.segment_id);
  if (error) return <div className="form"><Notice kind="error">{error}</Notice></div>;
  if (!reach) return <p className="form muted">Đang tải…</p>;
  const mode = reach.channels[message.channel];
  return <Form initial={{ when: 'now' }} submitLabel={`Gửi cho ${num(reach.guests)} khách`} onCancel={onClose} fields={(v) => [
    { name: 'when', label: 'Lúc gửi', type: 'select', required: true, options: [{ value: 'now', label: 'Ngay bây giờ' }, { value: 'later', label: 'Hẹn giờ' }], help: 'Ngoài khung 7 đến 22 giờ, tin chờ tới 7 giờ sáng.' },
    ...(v.when === 'later' ? [{ name: 'at', label: 'Thời điểm', type: 'custom' as const, render: (x: string, set: (v: unknown) => void) => <input type="datetime-local" aria-label="Thời điểm" value={x ?? ''} onChange={(e) => set(e.target.value)} required /> }] : []),
  ]} submit={(v) => api('POST', `/care-messages/${message.id}/send`, { send_at: v.when === 'later' ? new Date(v.at).toISOString() : null }).then(onDone)}>
    {mode === 'simulator' ? <Notice>Kênh {CHANNEL[message.channel]} đang giả lập: hệ thống chạy đủ các bước nhưng không có tin nào tới khách.</Notice>
      : mode === 'off' ? <Notice kind="warn">Kênh {CHANNEL[message.channel]} đang tắt. Hãy bật ở mục Cấu hình.</Notice> : <Notice kind="warn">Tin gửi đi không lấy lại được.</Notice>}
  </Form>;
}
export function Recipients({ message }: { message: Row }) {
  const [status, setStatus] = useState('');
  const list = useList(`/care-messages/${message.id}/recipients`, status && `&status=${status}`);
  useEffect(() => { if (list.error) alertError(new Error(list.error)); }, [list.error]);
  return <div className="form"><label className="inline">Kết quả <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Tất cả</option>{Object.entries(RESULT).filter(([k]) => k !== 'sending').map(([k, v]) => <option key={k} value={k}>{v[1]}</option>)}</select></label>
    <List list={list} empty="Không có ai." columns={[
      { label: 'Khách', cell: (r) => r.display_name || 'Chưa có tên' }, { label: 'Điện thoại', cell: (r) => r.phone_mask },
      { label: 'Kết quả', cell: (r) => <><Tag kind={RESULT[r.status]![0]}>{RESULT[r.status]![1]}</Tag><small>{r.simulated ? 'Giả lập, không tới khách' : r.result}</small></> },
      { label: 'Lúc', cell: (r) => <>{fmtTime(r.sent_at)}{r.stopped && <small>Sau đó đã từ chối nhận tin</small>}</> },
    ]} />{(message.counts.total ?? 0) > 200 && <p className="muted">Chỉ hiện 200 người đầu.</p>}</div>;
}
