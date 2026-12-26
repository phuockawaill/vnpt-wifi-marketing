// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, Row } from './api';
import { STATES } from './marketing';
import { can, useLoad, User } from './pages';
import { ORDER_STATUS, vnd } from './sales';
import { Confirm, Dialog, Field, fmtDate, Form, List, Notice, num, Page, Tag, useList } from './ui';

/** Ô chọn khách hàng, gõ tên chưa có thì thêm được ngay. */
export const customerField = (me: User, extra: Partial<Field> = {}): Field => ({
  name: 'customer_id', label: 'Khách hàng', type: 'picker', source: '/ad-customers', labelFrom: 'customer_name',
  create: can(me, 'customer:write') ? { label: (text) => `Thêm khách hàng "${text}"`, run: (name) => api<Row>('POST', '/ad-customers', { name }) } : undefined, ...extra,
});
/** Dòng thông tin in trên báo giá. */
export const infoOf = (c: Row) => [c.address, c.tax_code && `Mã số thuế: ${c.tax_code}`, [c.contact_name, c.phone, c.email].filter(Boolean).join(', ')].filter(Boolean).join('\n');

const FIELDS: Field[] = [
  { name: 'name', label: 'Tên khách hàng', required: true },
  { name: 'contact_name', label: 'Người liên hệ', half: true }, { name: 'phone', label: 'Điện thoại', half: true },
  { name: 'email', label: 'Email', type: 'email', half: true }, { name: 'tax_code', label: 'Mã số thuế', half: true },
  { name: 'address', label: 'Địa chỉ' },
  { name: 'brand_user_id', label: 'Tài khoản xem số liệu', type: 'picker', source: '/partners?role=brand', labelFrom: 'brand_name', help: 'Tài khoản Nhà quảng cáo của khách hàng, xem được chiến dịch và đơn của họ.' },
  { name: 'note', label: 'Ghi chú nội bộ', type: 'textarea' },
];
const Edit = ({ value, onDone, onClose }: { value: Row; onDone: (c: Row) => void; onClose: () => void }) => <Dialog title={value.id ? 'Sửa khách hàng' : 'Thêm khách hàng'} onClose={onClose}>
  <Form fields={FIELDS} initial={value} onCancel={onClose} submit={(v) => api<Row>(v.id ? 'PUT' : 'POST', `/ad-customers${v.id ? `/${v.id}` : ''}`, v).then(onDone)} /></Dialog>;

export function Customers({ me }: { me: User }) {
  const list = useList('/ad-customers', '', true);
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  const money = can(me, 'order:read');
  return <Page title="Khách hàng quảng cáo" intro="Bên đặt và trả tiền quảng cáo." actions={can(me, 'customer:write') && <button onClick={() => setAdding(true)}>Thêm khách hàng</button>}>
    <List list={list} search="Tìm theo tên, người liên hệ, điện thoại, mã số thuế" empty="Chưa có khách hàng nào." columns={[
      { label: 'Khách hàng', cell: (c) => <><Link className="strong" to={`/customers/${c.id}`}>{c.name}</Link><small>{[c.contact_name, c.phone].filter(Boolean).join(', ')}</small></> },
      { label: 'Chiến dịch', right: true, cell: (c) => num(c.campaigns) },
      ...(money ? [{ label: 'Đơn', right: true, cell: (c: Row) => num(c.money.orders) }, { label: 'Đã chốt', right: true, cell: (c: Row) => vnd(c.money.total) },
        { label: 'Còn phải thu', right: true, cell: (c: Row) => <span className={c.money.due ? 'strong' : 'muted'}>{vnd(c.money.due)}</span> }] : []),
    ]} />
    {adding && <Edit value={{}} onClose={() => setAdding(false)} onDone={(c) => navigate(`/customers/${c.id}`)} />}
  </Page>;
}

export function CustomerPage({ me }: { me: User }) {
  const { id } = useParams();
  const { data: c, error, reload } = useLoad<Row>(`/ad-customers/${id}`);
  const [asking, setAsking] = useState('');
  const navigate = useNavigate();
  if (error) return <Page title="Khách hàng quảng cáo"><Notice kind="error">{error}</Notice></Page>;
  if (!c) return <Page title="Khách hàng quảng cáo"><p className="muted">Đang tải…</p></Page>;
  const write = can(me, 'customer:write'), orders = can(me, 'order:read'), close = () => setAsking('');
  const facts = [['Người liên hệ', c.contact_name], ['Điện thoại', c.phone], ['Email', c.email], ['Mã số thuế', c.tax_code], ['Địa chỉ', c.address], ['Tài khoản xem số liệu', c.brand_name], ['Ghi chú', c.note]].filter((x) => x[1]);
  return <Page title={c.name} actions={<><button className="quiet" onClick={() => navigate('/customers')}>Quay lại</button>
    {write && !c.campaign_list.length && !c.money.orders && <button className="quiet" onClick={() => setAsking('remove')}>Xóa</button>}{write && <button className="quiet" onClick={() => setAsking('edit')}>Sửa</button>}
    {can(me, 'campaign:write') && <button className="quiet" onClick={() => navigate(`/campaigns?new=1&customer=${id}`)}>Tạo chiến dịch</button>}{can(me, 'order:write') && <button onClick={() => navigate(`/orders?customer=${id}`)}>Tạo đơn hàng</button>}</>}>
    {orders && <dl className="stats three"><div className="lead"><dt>Đã chốt</dt><dd>{vnd(c.money.total)}</dd></div><div><dt>Đã thu</dt><dd>{vnd(c.money.paid)}</dd></div><div><dt>Còn phải thu</dt><dd>{vnd(c.money.due)}</dd></div></dl>}
    {facts.length > 0 && <dl className="facts card">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
    <h2>Chiến dịch</h2>
    {c.campaign_list.length ? <div className="table"><table><thead><tr><th>Tên</th><th>Trạng thái</th><th>Lịch</th><th className="right">Xem</th><th className="right">Bấm</th></tr></thead><tbody>{c.campaign_list.map((x: Row) => <tr key={x.id}>
      <td><Link className="strong" to={`/campaigns?q=${encodeURIComponent(x.name)}`}>{x.name}</Link></td><td><Tag kind={STATES[x.state]![0]}>{STATES[x.state]![1]}</Tag></td><td>{fmtDate(x.starts_on)} đến {fmtDate(x.ends_on)}</td><td className="right">{num(x.impressions)}</td><td className="right">{num(x.clicks)}</td></tr>)}</tbody></table></div>
      : <div className="empty">Chưa có chiến dịch nào.</div>}
    {orders && <><h2>Đơn hàng</h2>{c.orders.length ? <div className="table"><table><thead><tr><th>Số đơn</th><th>Trạng thái</th><th className="right">Tổng tiền</th><th className="right">Đã thu</th><th className="right">Còn phải thu</th></tr></thead><tbody>{c.orders.map((o: Row) => <tr key={o.id}>
      <td><Link className="strong" to={`/orders/${o.id}`}>{o.code}</Link><small>{fmtDate(o.created_at)}</small></td><td><Tag kind={ORDER_STATUS[o.status]![0]}>{ORDER_STATUS[o.status]![1]}</Tag></td><td className="right">{vnd(o.total)}</td><td className="right">{vnd(o.paid)}</td><td className="right">{o.status === 'accepted' ? vnd(o.due) : ''}</td></tr>)}</tbody></table></div>
      : <div className="empty">Chưa có đơn nào.</div>}</>}
    {asking === 'edit' && <Edit value={c} onClose={close} onDone={() => { close(); reload(); }} />}
    {asking === 'remove' && <Confirm title="Xóa khách hàng" text={`Xóa "${c.name}"?`} action="Xóa" onClose={close} run={() => api('DELETE', `/ad-customers/${id}`).then(() => navigate('/customers'))} />}
  </Page>;
}
