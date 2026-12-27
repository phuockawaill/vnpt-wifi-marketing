// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { download, Row } from './api';
import { pct } from './dashboard';
import { Bars, dec } from './loyalty';
import { can, useLoad, User } from './pages';
import { Dialog, fmtTime, Form, Notice, num, Page } from './ui';

const GENDER: Record<string, string> = { male: 'Nam', female: 'Nữ', other: 'Khác' };

export function Surveys({ me }: { me: User }) {
  const [params, setParams] = useSearchParams();
  const { data: all, error } = useLoad<{ data: Row[] }>('/surveys');
  const id = params.get('page') || all?.data[0]?.id;
  const { data: r, error: e2 } = useLoad<Row>(id ? `/surveys/${id}` : '');
  const [exporting, setExporting] = useState(false);
  const fresh = r?.id === id ? r : null;
  return <Page title="Kết quả khảo sát" intro="Câu trả lời của khách đã gửi phiếu trên trang chào. Khách rút đồng ý thì phiếu không còn ở đây."
    actions={can(me, 'guest:export') && !!fresh?.total && <button onClick={() => setExporting(true)}>Xuất Excel</button>}>
    {(error || e2) && <Notice kind="error">{error || e2}</Notice>}
    {all && !all.data.length && <div className="empty">Chưa có trang nào hỏi khảo sát. Tạo ở mục Trang quảng cáo, thêm khối Khảo sát.</div>}
    {!!all?.data.length && <div className="filters"><label>Khảo sát <select style={{ width: "auto", maxWidth: "100%" }} value={id} onChange={(e) => setParams({ page: e.target.value }, { replace: true })}>{all.data.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label></div>}
    {id && !fresh && !e2 && <p className="muted">Đang tải…</p>}
    {fresh && (!fresh.total ? <div className="empty">Chưa có phiếu nào. Phiếu hiện ở đây ngay sau khi khách bấm gửi.</div> : <>
      <p className="muted"><strong>{num(fresh.total)} phiếu</strong>, phiếu mới nhất lúc {fmtTime(fresh.last_at)}</p>
      <div className="columns">{fresh.summary.map((s: Row, i: number) => <section key={i}><h2>{s.label}</h2>
        <p className="muted">{num(s.answered)} người trả lời ({pct(s.answered / fresh.total)}){s.average !== undefined && `, trung bình ${dec(s.average)}`}</p>
        {s.rows.length > 0 && <Bars rows={s.rows.map((x: Row) => [x.name, x.count])} total={s.answered || 1} />}</section>)}</div>
      <h2>Từng phiếu</h2>
      <div className="table"><table><thead><tr><th>Thời gian</th><th>Tên</th><th className="right">Năm sinh</th><th className="right">Tuổi</th><th>Giới tính</th>{fresh.columns.map((q: Row) => <th key={q.key}>{q.label}</th>)}<th>Địa điểm</th></tr></thead>
        <tbody>{fresh.rows.map((x: Row) => <tr key={x.id}><td>{fmtTime(x.at)}</td><td className="strong">{x.display_name}</td><td className="right">{x.birth_year}</td><td className="right">{x.age}</td><td>{GENDER[x.gender]}</td>
          {fresh.columns.map((q: Row) => <td key={q.key}>{[x.answers[q.key] ?? ''].flat().join(', ')}</td>)}<td>{x.location_name}</td></tr>)}</tbody></table></div>
      {fresh.total > fresh.rows.length && <p className="muted">Đang hiện {num(fresh.rows.length)} phiếu mới nhất. File Excel có đủ {num(fresh.total)} phiếu.</p>}</>)}
    {exporting && <Dialog title="Xuất phiếu khảo sát" onClose={() => setExporting(false)}><Form initial={{}} submitLabel="Xuất" onCancel={() => setExporting(false)}
      fields={[{ name: 'reason', label: 'Lý do xuất', type: 'textarea', required: true, help: 'Lý do được ghi vào nhật ký. File có tên và câu trả lời, không có số điện thoại và email.' }]}
      submit={(v) => download(`/surveys/${id}/export`, 'khao-sat.xlsx', v).then(() => setExporting(false))} /></Dialog>}
  </Page>;
}
