// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { useEffect, useState } from 'react';
import { api, Row } from './api';
import { CHANNEL, Recipients } from './care';
import { alertError, useLoad } from './pages';
import { Confirm, Dialog, Field, fmtTime, Form, More, Notice, num, Page, Tag } from './ui';

const KIND: Record<string, string> = { birthday: 'Sinh nhật khách', winback: 'Khách lâu chưa quay lại' };
const START: Record<string, Row> = {
  birthday: { kind: 'birthday', name: 'Chúc mừng sinh nhật', days: 0, channel: 'sms', active: true, body: 'Chúc mừng sinh nhật {ten}! Mời bạn ghé quán, đưa tin này để nhận quà.' },
  winback: { kind: 'winback', name: 'Mời khách quay lại', days: 30, channel: 'sms', active: true, body: 'Lâu rồi chưa gặp {ten}. Ghé lại tuần này và đưa tin này để nhận ưu đãi.' },
};
const when = (r: Row) => r.kind === 'birthday' ? (r.days ? `Trước sinh nhật ${num(r.days)} ngày` : 'Đúng ngày sinh nhật') : `Sau ${num(r.days)} ngày không quay lại`;

function Due({ rule }: { rule: Row }) {
  const [n, setN] = useState<number | null>(null);
  const days = rule.days === '' || rule.days === null ? NaN : Number(rule.days);
  useEffect(() => {
    if (!Number.isInteger(days) || days < 0 || days > 365) return;
    let live = true;
    const t = setTimeout(() => api('POST', '/care-rules/preview', { id: rule.id, kind: rule.kind, days }).then((r) => live && setN(r.guests), () => live && setN(null)), 250);
    return () => { live = false; clearTimeout(t); };
  }, [rule.id, rule.kind, days]);
  return <><p className="bubble">[QC] {(rule.body ?? '').replaceAll('{ten}', 'Khách Mẫu')} Từ chối nhận tin: …</p>{n !== null && <p className="muted">Hiện có {num(n)} khách tới dịp nhận tin này.</p>}</>;
}

export function CareRules() {
  const { data, error, reload } = useLoad<{ data: Row[]; birthdays: number }>('/care-rules');
  const { data: reach } = useLoad<Row>('/settings');
  const [edit, setEdit] = useState<Row | null>(null);
  const [remove, setRemove] = useState<Row | null>(null);
  const [view, setView] = useState<Row | null>(null);
  const done = () => { setEdit(null); setRemove(null); reload(); };
  const save = (r: Row, x: Row) => api(r.id ? 'PUT' : 'POST', `/care-rules${r.id ? `/${r.id}` : ''}`, { name: r.name, kind: r.kind, days: r.days, channel: r.channel, body: r.body, active: r.active, ...x });
  const fields = (v: Row): Field[] => [
    { name: 'name', label: 'Tên', required: true, help: 'Khách không thấy tên này.' },
    { name: 'days', label: v.kind === 'birthday' ? 'Gửi trước sinh nhật' : 'Không quay lại đã', type: 'number', unit: 'ngày', required: true, half: true, help: v.kind === 'birthday' ? '0 là gửi đúng ngày.' : 'Mỗi lần vắng chỉ nhận một tin.' },
    { name: 'channel', label: 'Gửi qua', type: 'select', required: true, half: true, options: Object.entries(CHANNEL).map(([value, label]) => ({ value, label })) },
    { name: 'body', label: 'Nội dung', type: 'textarea', required: true, help: 'Viết {ten} ở chỗ muốn chèn tên khách.' },
    { name: 'preview', label: 'Khách sẽ nhận được', type: 'custom', render: () => <Due rule={v} /> },
  ];
  const simulated = reach && data?.data.some((r) => r.active && reach[`otp_${r.channel}`] === 'simulator');
  return <Page title="Tin tự động" intro="Mỗi sáng lúc 9 giờ, phần mềm tìm khách tới dịp và gửi tin. Chỉ gửi cho khách đồng ý nhận ưu đãi."
    actions={Object.entries(KIND).map(([k, label]) => <button key={k} className="quiet" onClick={() => setEdit(START[k]!)}>Thêm: {label}</button>)}>
    {error && <Notice kind="error">{error}</Notice>}
    {simulated && <Notice kind="warn">Kênh gửi đang giả lập: phần mềm chạy đủ các bước nhưng chưa có tin nào tới khách.</Notice>}
    {data && data.birthdays === 0 && <Notice>Chưa có khách nào cho ngày sinh. Bật ô "Hỏi ngày sinh nhật" ở khối Số điện thoại và OTP của trang quảng cáo để bắt đầu thu thập.</Notice>}
    {data && !data.data.length && <div className="empty">Chưa có tin tự động nào.</div>}
    {!!data?.data.length && <div className="table"><table><thead><tr><th>Tin</th><th>Lúc gửi</th><th>Trạng thái</th><th>Kết quả</th><th><span className="sr">Thao tác</span></th></tr></thead>
      <tbody>{data.data.map((r) => <tr key={r.id}><td><span className="strong">{r.name}</span><small>{r.body}</small></td><td>{when(r)}<small>qua {CHANNEL[r.channel]}</small></td><td>{r.active ? <Tag kind="ok">Đang bật</Tag> : <Tag>Đang tắt</Tag>}</td>
        <td>{r.sent ? <>{num(r.sent)} đã gửi{r.simulated > 0 && ' (giả lập)'}<small>{num(r.came_back)} khách đã quay lại sau tin</small><small>Gần nhất {fmtTime(r.last_sent_at)}</small></> : <span className="muted">Chưa gửi tin nào</span>}</td>
        <td className="actions"><button className="link" onClick={() => { save(r, { active: !r.active }).then(reload, alertError); }}>{r.active ? 'Tắt' : 'Bật'}</button><button className="link" onClick={() => setEdit(r)}>Sửa</button><More label={r.name} items={[r.sent > 0 && ['Người nhận', () => setView(r)], ['Xóa', () => setRemove(r)]]} /></td></tr>)}</tbody></table></div>}
    {edit && <Dialog title={edit.id ? 'Sửa tin tự động' : KIND[edit.kind]!} onClose={() => setEdit(null)} wide><Form fields={fields} initial={edit} onCancel={() => setEdit(null)} submitLabel={edit.id ? 'Lưu' : 'Lưu và bật'} submit={(v) => save(v, {}).then(done)} /></Dialog>}
    {remove && <Confirm title="Xóa tin tự động" text={`Xóa "${remove.name}"? Tin đã gửi vẫn được giữ trong hồ sơ khách.`} action="Xóa" onClose={() => setRemove(null)} run={() => api('DELETE', `/care-rules/${remove.id}`).then(done)} />}
    {view && <Dialog title={`Người nhận: ${view.name}`} onClose={() => setView(null)} wide><Days rule={view} /></Dialog>}
  </Page>;
}
/** Mỗi ngày có khách tới dịp là một đợt gửi. */
function Days({ rule }: { rule: Row }) {
  const { data } = useLoad<{ data: Row[] }>(`/care-messages?limit=200&rule_id=${rule.id}`);
  const [id, setId] = useState('');
  if (!data) return <p className="form muted">Đang tải…</p>;
  const m = data.data.find((x) => x.id === id) ?? data.data[0];
  return <><div className="form"><label className="inline">Đợt gửi <select value={m?.id} onChange={(e) => setId(e.target.value)}>{data.data.map((x) => <option key={x.id} value={x.id}>{fmtTime(x.send_at)}, {num(x.counts.total)} khách</option>)}</select></label></div>{m && <Recipients key={m.id} message={m} />}</>;
}
