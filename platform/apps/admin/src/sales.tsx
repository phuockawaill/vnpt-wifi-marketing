// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, download, Row } from './api';
import { alertError, can, useLoad, User } from './pages';
import { Confirm, Dialog, Field, fmtDate, Form, List, More, Notice, num, Page, Tag, useList } from './ui';

export const vnd = (n: number | null | undefined) => `${num(n)} đ`;
const PRICING: Record<string, string> = { cpm: 'Theo 1.000 lượt xem', cpc: 'Theo lượt bấm', fixed: 'Trọn gói' };
const UNIT: Record<string, string> = { cpm: 'lượt xem', cpc: 'lượt bấm', fixed: 'gói' };
const STATUS: Record<string, ['' | 'ok' | 'warn' | 'bad', string]> = { draft: ['', 'Nháp'], sent: ['warn', 'Đã gửi báo giá'], accepted: ['ok', 'Đã chốt'], cancelled: ['bad', 'Đã hủy'] };
const priceOf = (i: Row) => `${vnd(i.unit_price)}${i.pricing === 'cpm' ? ' / 1.000' : ''}`;
const grossOf = (i: Row) => Math.round(((i.unit_price ?? 0) * (i.quantity ?? 0)) / (i.pricing === 'cpm' ? 1000 : 1));
const localDay = (n = 0) => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000 + n * 86_400_000).toISOString().slice(0, 10);
const pricingField: Field = { name: 'pricing', label: 'Cách tính tiền', type: 'select', required: true, options: Object.entries(PRICING).map(([value, label]) => ({ value, label })) };

// ---- Gói quảng cáo
export function Packages() {
  const { data, error, reload } = useLoad<{ data: Row[] }>('/ad-packages');
  const [edit, setEdit] = useState<Row | null>(null);
  const [remove, setRemove] = useState<Row | null>(null);
  const done = () => { setEdit(null); setRemove(null); reload(); };
  return <Page title="Gói quảng cáo" intro="Bảng giá dùng sẵn khi lập báo giá." actions={<button onClick={() => setEdit({ pricing: 'cpm', active: true })}>Thêm gói</button>}>
    {error && <Notice kind="error">{error}</Notice>}
    {data && !data.data.length && <div className="empty">Chưa có gói nào.</div>}
    {!!data?.data.length && <div className="table"><table><thead><tr><th>Gói</th><th>Cách tính tiền</th><th className="right">Đơn giá</th><th className="right">Số lượng</th><th className="right">Giá gói</th><th><span className="sr">Thao tác</span></th></tr></thead>
      <tbody>{data.data.map((p) => <tr key={p.id}><td><span className="strong">{p.name}</span> {!p.active && <Tag>Ngừng bán</Tag>}<small>{p.note}</small></td><td>{PRICING[p.pricing]}</td><td className="right">{priceOf(p)}</td><td className="right">{num(p.quantity)} {UNIT[p.pricing]}</td><td className="right strong">{vnd(grossOf(p))}</td>
        <td className="actions"><button className="link" onClick={() => setEdit(p)}>Sửa</button><button className="link" onClick={() => setRemove(p)}>Xóa</button></td></tr>)}</tbody></table></div>}
    {edit && <Dialog title={edit.id ? 'Sửa gói' : 'Thêm gói'} onClose={() => setEdit(null)}><Form initial={{ ...edit, active: edit.active ? 'yes' : 'no' }} onCancel={() => setEdit(null)}
      fields={(v) => [{ name: 'name', label: 'Tên gói', required: true }, pricingField, { name: 'unit_price', label: v.pricing === 'cpm' ? 'Giá 1.000 lượt xem' : v.pricing === 'cpc' ? 'Giá một lượt bấm' : 'Giá gói', type: 'number', unit: 'đ', required: true, half: true },
        { name: 'quantity', label: 'Số lượng', type: 'number', unit: UNIT[v.pricing], required: true, half: true }, { name: 'note', label: 'Mô tả' }, { name: 'active', label: 'Trạng thái', type: 'select', required: true, options: [{ value: 'yes', label: 'Đang bán' }, { value: 'no', label: 'Ngừng bán' }] }]}
      submit={(v) => api(edit.id ? 'PUT' : 'POST', `/ad-packages${edit.id ? `/${edit.id}` : ''}`, { ...v, active: v.active === 'yes' }).then(done)} /></Dialog>}
    {remove && <Confirm title="Xóa gói" text={`Xóa "${remove.name}"? Đơn đã lập không bị ảnh hưởng.`} action="Xóa" onClose={() => setRemove(null)} run={() => api('DELETE', `/ad-packages/${remove.id}`).then(done)} />}
  </Page>;
}

// ---- Báo giá và đơn hàng
function Items({ value, set }: { value: Row[]; set: (v: Row[]) => void }) {
  const { data } = useLoad<{ data: Row[] }>('/ad-packages');
  const packs = data?.data.filter((p) => p.active) ?? [];
  const put = (n: number, x: Row) => set(value.map((i, k) => (k === n ? { ...i, ...x } : i)));
  const number = (n: number, key: string, label: string) => <label>{label}<input type="number" min={0} required value={value[n]![key] ?? ''} onChange={(e) => put(n, { [key]: e.target.value === '' ? null : Number(e.target.value) })} /></label>;
  return <div className="items">{value.map((i, n) => <div key={n}>
    <label className="wide">Nội dung<input required value={i.name} onChange={(e) => put(n, { name: e.target.value })} /></label>
    <label>Cách tính<select value={i.pricing} onChange={(e) => put(n, { pricing: e.target.value })}>{Object.entries(PRICING).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select></label>
    {number(n, 'unit_price', i.pricing === 'cpm' ? 'Giá 1.000 lượt' : 'Đơn giá')}{number(n, 'quantity', `Số ${UNIT[i.pricing]}`)}
    <p><strong>{vnd(grossOf(i))}</strong><button type="button" className="link" onClick={() => set(value.filter((_, k) => k !== n))}>Xóa dòng</button></p></div>)}
    <div className="buttons">{packs.length > 0 && <select aria-label="Thêm từ gói" value="" onChange={(e) => { const p = packs.find((x) => x.id === e.target.value)!; set([...value, { name: p.name, pricing: p.pricing, unit_price: p.unit_price, quantity: p.quantity, campaign_id: null }]); }}><option value="" disabled>Thêm từ gói…</option>{packs.map((p) => <option key={p.id} value={p.id}>{p.name}, {vnd(grossOf(p))}</option>)}</select>}
      <button type="button" className="quiet" onClick={() => set([...value, { name: '', pricing: 'cpm', unit_price: null, quantity: null, campaign_id: null }])}>Thêm dòng</button></div></div>;
}
function OrderForm({ initial, onDone, onClose }: { initial: Row; onDone: (o: Row) => void; onClose: () => void }) {
  return <Form initial={initial} onCancel={onClose} submitLabel="Lưu báo giá" fields={[
    { name: 'customer_name', label: 'Khách hàng', required: true }, { name: 'customer_info', label: 'Địa chỉ, mã số thuế, liên hệ', type: 'textarea' },
    { name: 'items', label: 'Các dòng', type: 'custom', render: (v, set) => <Items value={v} set={set} /> },
    { name: 'discount_pct', label: 'Giảm giá', type: 'number', unit: '%', half: true }, { name: 'vat_pct', label: 'Thuế GTGT', type: 'number', unit: '%', half: true, help: 'Theo thuế suất đang áp dụng.' },
    { name: 'valid_until', label: 'Báo giá có hiệu lực tới', type: 'date', required: true, half: true },
    { name: 'brand_user_id', label: 'Tài khoản nhà quảng cáo', type: 'picker', source: '/partners?role=brand', labelFrom: 'brand_name', half: true, help: 'Người này xem được đơn và tiến độ.' },
    { name: 'note', label: 'Ghi chú trên báo giá', type: 'textarea' },
  ]} submit={(v) => api(v.id ? 'PUT' : 'POST', `/ad-orders${v.id ? `/${v.id}` : ''}`, { ...v, discount_pct: v.discount_pct ?? 0, vat_pct: v.vat_pct ?? 0 }).then(onDone)} />;
}

export function Orders({ me }: { me: User }) {
  const [status, setStatus] = useState('');
  const list = useList('/ad-orders', status && `&status=${status}`);
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  const write = can(me, 'order:write');
  return <Page title="Đơn quảng cáo" actions={write && <button onClick={() => setAdding(true)}>Lập báo giá</button>}>
    <List list={list} search="Tìm theo số đơn, khách hàng" filters={<label className="inline">Trạng thái <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Tất cả</option>{Object.entries(STATUS).filter(([k]) => write || k !== 'draft').map(([k, v]) => <option key={k} value={k}>{v[1]}</option>)}</select></label>} empty={write ? 'Chưa có đơn nào. Lập báo giá đầu tiên cho một nhà quảng cáo.' : 'Chưa có đơn nào dành cho bạn.'} columns={[
      { label: 'Khách hàng', cell: (o) => <><Link className="strong" to={`/orders/${o.id}`}>{o.customer_name}</Link><small>{o.code}, {fmtDate(o.created_at)}</small></> },
      { label: 'Trạng thái', cell: (o) => <Tag kind={STATUS[o.status]![0]}>{STATUS[o.status]![1]}</Tag> },
      { label: 'Tổng tiền', right: true, cell: (o) => vnd(o.total) }, { label: 'Đã thu', right: true, cell: (o) => vnd(o.paid) },
      { label: 'Còn phải thu', right: true, cell: (o) => o.status === 'accepted' ? vnd(o.due) : '' },
    ]} />
    {adding && <Dialog title="Lập báo giá" onClose={() => setAdding(false)} wide><OrderForm initial={{ items: [], discount_pct: 0, vat_pct: 0, valid_until: localDay(30) }} onClose={() => setAdding(false)} onDone={(o) => navigate(`/orders/${o.id}`)} /></Dialog>}
  </Page>;
}

function LinkCampaigns({ order, onDone, onClose }: { order: Row; onDone: () => void; onClose: () => void }) {
  const { data } = useLoad<{ data: Row[] }>('/campaigns?limit=200');
  if (!data) return <p className="form muted">Đang tải…</p>;
  const options = data.data.map((c) => ({ value: c.id, label: c.name }));
  return <Form initial={Object.fromEntries(order.items.map((i: Row) => [i.id, i.campaign_id ?? '']))} onCancel={onClose} fields={order.items.map((i: Row): Field => ({ name: i.id, label: i.name, type: 'select', options }))}
    submit={(v) => api('PUT', `/ad-orders/${order.id}/campaigns`, { links: order.items.map((i: Row) => ({ item_id: i.id, campaign_id: v[i.id] || null })) }).then(onDone)} />;
}

export function OrderPage({ me }: { me: User }) {
  const { id } = useParams();
  const { data: o, error, reload } = useLoad<Row>(`/ad-orders/${id}`);
  const [asking, setAsking] = useState('');
  const [unpay, setUnpay] = useState<Row | null>(null);
  const navigate = useNavigate();
  if (error) return <Page title="Đơn quảng cáo"><Notice kind="error">{error}</Notice></Page>;
  if (!o) return <Page title="Đơn quảng cáo"><p className="muted">Đang tải…</p></Page>;
  const write = can(me, 'order:write');
  const close = () => { setAsking(''); setUnpay(null); };
  const done = () => { close(); reload(); };
  const move = (status: string) => api('POST', `/ad-orders/${id}/status`, { status }).then(done);
  const go = (status: string) => { move(status).catch(alertError); };
  const open = o.status === 'draft' || o.status === 'sent';
  const expired = o.status === 'sent' && o.valid_until < localDay();
  return <Page title={`${o.code}: ${o.customer_name}`} actions={<><button className="quiet" onClick={() => navigate('/orders')}>Quay lại</button><button className="quiet" onClick={() => window.print()}>In hoặc lưu PDF</button>
    {write && open && <button className="quiet" onClick={() => setAsking('edit')}>Sửa</button>}{write && o.status === 'draft' && <button className="quiet" onClick={() => go('sent')}>Đánh dấu đã gửi</button>}
    {write && open && <button onClick={() => setAsking('accept')}>Chốt đơn</button>}{write && o.status === 'accepted' && o.due > 0 && <button onClick={() => setAsking('pay')}>Ghi thu tiền</button>}
    {write && <More label={o.code} items={[o.status !== 'cancelled' && ['Gắn chiến dịch', () => setAsking('link')], o.status === 'sent' && ['Chuyển về nháp', () => go('draft')], o.status === 'cancelled' && ['Mở lại thành nháp', () => go('draft')], o.status !== 'cancelled' && ['Hủy đơn', () => setAsking('cancel')]]} />}</>}>
    <div className="noprint block"><p><Tag kind={STATUS[o.status]![0]}>{STATUS[o.status]![1]}</Tag> {expired && <Tag kind="bad">Hết hiệu lực báo giá</Tag>}</p>
      {o.status === 'accepted' && <dl className="stats three"><div className="lead"><dt>Tổng tiền</dt><dd>{vnd(o.total)}</dd></div><div><dt>Đã thu</dt><dd>{vnd(o.paid)}</dd></div><div><dt>Còn phải thu</dt><dd>{vnd(o.due)}</dd></div></dl>}</div>
    <article className="quote"><header>{me.brand_logo && <img src={`/media/${me.brand_logo}/480`} alt="" />}<div><strong>{me.brand_name || o.seller.name}</strong><span>{[me.brand_name && o.seller.name, o.seller.phone, o.seller.email].filter(Boolean).join(', ')}</span></div>
      <div className="right"><h2>{o.status === 'accepted' ? 'Đơn quảng cáo' : 'Báo giá'}</h2><span>Số {o.code}</span><span>Ngày {fmtDate(o.created_at)}</span></div></header>
      <p><strong>Khách hàng: {o.customer_name}</strong><br />{o.customer_info}</p>
      <div className="table bare"><table><thead><tr><th>Nội dung</th><th>Cách tính tiền</th><th className="right">Đơn giá</th><th className="right">Số lượng</th><th className="right">Thành tiền</th></tr></thead>
        <tbody>{o.items.map((i: Row) => <tr key={i.id}><td>{i.name}</td><td>{PRICING[i.pricing]}</td><td className="right">{priceOf(i)}</td><td className="right">{num(i.quantity)} {UNIT[i.pricing]}</td><td className="right">{vnd(grossOf(i))}</td></tr>)}</tbody>
        <tfoot>{([['Cộng', o.subtotal, true], [`Giảm giá ${num(o.discount_pct)}%`, -o.discount, o.discount > 0], [`Thuế GTGT ${num(o.vat_pct)}%`, o.vat, o.vat > 0], ['Tổng cộng', o.total, true]] as const).filter((x) => x[2]).map(([label, n]) => <tr key={label}><td colSpan={4} className="right">{label}</td><td className="right">{vnd(n)}</td></tr>)}</tfoot></table></div>
      {o.note && <p className="pre">{o.note}</p>}
      <p className="muted">{open && `Báo giá có hiệu lực tới ${fmtDate(o.valid_until)}. `}Giấy này không thay cho hóa đơn.</p></article>
    <div className="noprint block"><h2>Tiến độ</h2><div className="table"><table><thead><tr><th>Dòng</th><th>Chiến dịch</th><th>Đã chạy</th></tr></thead><tbody>{o.items.map((i: Row) => <tr key={i.id}><td>{i.name}</td><td>{i.campaign_name ?? <span className="muted">Chưa gắn chiến dịch</span>}</td>
      <td>{i.campaign_id && <div className="kpi"><span>{i.pricing === 'fixed' ? `${Math.round(i.progress * 100)}% thời gian` : `${num(i.pricing === 'cpm' ? i.views : i.clicks)} / ${num(i.quantity)} ${UNIT[i.pricing]}`}</span><i><b style={{ width: `${i.progress * 100}%` }} /></i></div>}</td></tr>)}</tbody></table></div>
      {o.payments.length > 0 && <><h2>Các lần thu tiền</h2><div className="table"><table><thead><tr><th>Ngày</th><th className="right">Số tiền</th><th>Ghi chú</th>{write && <th><span className="sr">Thao tác</span></th>}</tr></thead><tbody>{o.payments.map((p: Row) => <tr key={p.id}><td>{fmtDate(p.paid_on)}</td><td className="right">{vnd(p.amount)}</td><td>{p.note}</td>{write && <td className="actions"><button className="link" onClick={() => setUnpay(p)}>Xóa</button></td>}</tr>)}</tbody></table></div></>}</div>
    {asking === 'edit' && <Dialog title="Sửa báo giá" onClose={close} wide><OrderForm initial={o} onClose={close} onDone={done} /></Dialog>}
    {asking === 'link' && <Dialog title="Gắn chiến dịch để tính tiến độ" onClose={close}><LinkCampaigns order={o} onClose={close} onDone={done} /></Dialog>}
    {asking === 'pay' && <Dialog title="Ghi thu tiền" onClose={close}><Form initial={{ amount: o.due, paid_on: localDay() }} onCancel={close} fields={[{ name: 'amount', label: 'Số tiền', type: 'number', unit: 'đ', required: true, half: true }, { name: 'paid_on', label: 'Ngày thu', type: 'date', required: true, half: true }, { name: 'note', label: 'Ghi chú' }]} submit={(v) => api('POST', `/ad-orders/${id}/payments`, v).then(done)} /></Dialog>}
    {asking === 'accept' && <Confirm title="Chốt đơn" text={`Khách hàng đã đồng ý ${vnd(o.total)}? Chốt rồi thì không sửa giá được nữa.`} action="Chốt đơn" onClose={close} run={() => move('accepted')} />}
    {asking === 'cancel' && <Confirm title="Hủy đơn" text={`Hủy ${o.code}? Đơn không còn được tính vào đối soát.${o.paid ? ` Đã thu ${vnd(o.paid)}.` : ''}`} action="Hủy đơn" onClose={close} run={() => move('cancelled')} />}
    {unpay && <Confirm title="Xóa khoản thu" text={`Xóa khoản ${vnd(unpay.amount)} ngày ${fmtDate(unpay.paid_on)}?`} action="Xóa" onClose={close} run={() => api('DELETE', `/ad-orders/${id}/payments/${unpay.id}`).then(done)} />}
  </Page>;
}

// ---- Đối soát
export const monthOf = (back: number): [string, string] => {
  const [y, m] = localDay().split('-').map(Number) as [number, number];
  const at = (n: number, d: number) => new Date(Date.UTC(y, m - 1 + n, d)).toISOString().slice(0, 10);
  return [at(-back, 1), at(-back + 1, 0)];
};
export function ShareTable({ rows, owners }: { rows: Row[]; owners: boolean }) {
  return <div className="table"><table><thead><tr><th>Địa điểm</th><th className="right">Lượt xem</th><th className="right">Lượt bấm</th><th className="right">Doanh thu</th><th className="right">Tỉ lệ chia</th><th className="right">{owners ? 'Phần chủ địa điểm' : 'Bạn được hưởng'}</th></tr></thead>
    <tbody>{rows.map((l) => <tr key={l.id ?? 'none'}><td><span className="strong">{l.name}</span>{owners && <small>{l.owner_name}</small>}</td><td className="right">{num(l.views)}</td><td className="right">{num(l.clicks)}</td><td className="right">{vnd(l.value)}</td><td className="right">{num(l.share_pct)}%</td><td className="right strong">{vnd(l.payout)}</td></tr>)}</tbody></table></div>;
}
export function Revenue({ me }: { me: User }) {
  const [range, setRange] = useState(monthOf(0));
  const query = `from=${range[0]}&to=${range[1]}`;
  const { data, error } = useLoad<Row>(`/revenue?${query}`);
  const admin = can(me, 'order:read');
  return <Page title="Đối soát" intro="Doanh thu tính trên số đã chạy của các đơn đã chốt, chưa gồm thuế." actions={<button className="quiet" onClick={() => download(`/revenue/export?${query}`, `doi-soat-${range[0]}-${range[1]}.xlsx`).catch(alertError)}>Xuất Excel</button>}>
    <div className="filters"><div className="segments" role="group" aria-label="Kỳ">{['Tháng này', 'Tháng trước'].map((label, n) => { const r = monthOf(n); return <button key={label} type="button" aria-pressed={r[0] === range[0] && r[1] === range[1]} onClick={() => setRange(r)}>{label}</button>; })}</div>
      <label>Từ <input type="date" value={range[0]} max={range[1]} onChange={(e) => e.target.value && setRange([e.target.value, range[1]])} /></label><label>đến <input type="date" value={range[1]} min={range[0]} onChange={(e) => e.target.value && setRange([range[0], e.target.value])} /></label></div>
    {error && <Notice kind="error">{error}</Notice>}
    {data && <><dl className={`stats ${admin ? 'four' : 'two'}`}><div><dt>Doanh thu trong kỳ</dt><dd>{vnd(data.totals.value)}</dd></div><div><dt>{admin ? 'Trả chủ địa điểm' : 'Bạn được hưởng'}</dt><dd>{vnd(data.totals.payout)}</dd></div>
      {admin && <><div><dt>Đã thu trong kỳ</dt><dd>{vnd(data.totals.paid)}</dd></div><div><dt>Còn phải thu tới nay</dt><dd>{vnd(data.totals.due)}</dd></div></>}</dl>
      {data.orders.some((o: Row) => o.unlinked) && <Notice kind="warn">Có đơn chưa gắn đủ chiến dịch nên chưa tính được doanh thu: {data.orders.filter((o: Row) => o.unlinked).map((o: Row) => o.code).join(', ')}.</Notice>}
      {data.locations.length ? <><h2>Theo địa điểm</h2><ShareTable rows={data.locations} owners={admin} /></> : <div className="empty">Chưa có doanh thu trong kỳ này.</div>}
      {data.orders.length > 0 && <><h2>Theo đơn</h2><div className="table"><table><thead><tr><th>Khách hàng</th><th className="right">Doanh thu kỳ này</th><th className="right">Đã thực hiện</th><th className="right">Giá trị đơn</th><th className="right">Đã thu</th><th className="right">Còn phải thu</th></tr></thead>
        <tbody>{data.orders.map((o: Row) => <tr key={o.id}><td><Link className="strong" to={`/orders/${o.id}`}>{o.customer_name}</Link><small>{o.code}</small></td><td className="right strong">{vnd(o.value)}</td><td className="right">{vnd(o.done)}<small>trên {vnd(o.net)}</small></td><td className="right">{vnd(o.total)}</td><td className="right">{vnd(o.paid)}</td><td className="right">{vnd(o.due)}</td></tr>)}</tbody></table></div></>}
    </>}
  </Page>;
}
