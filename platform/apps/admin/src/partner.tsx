// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Link } from 'react-router';
import { Row } from './api';
import { STATES } from './marketing';
import { useLoad, User } from './pages';
import { MapOf, PlaceTable } from './places';
import { monthOf, ShareTable, vnd } from './sales';
import { fmtDate, Notice, num, Page, Tag } from './ui';

const sum = (rows: Row[], key: string) => rows.reduce((n, r) => n + r[key], 0);

/** Trang đầu của nhà quảng cáo: chiến dịch tới đâu, còn nợ bao nhiêu. */
export function BrandHome() {
  const { data: campaigns, error } = useLoad<{ data: Row[] }>('/campaigns?limit=200');
  const { data: orders } = useLoad<{ data: Row[] }>('/ad-orders?limit=200');
  const { data: todo } = useLoad<{ data: Row[] }>('/attention');
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!campaigns || !orders) return <p className="muted">Đang tải…</p>;
  const c = campaigns.data;
  const views = sum(c, 'impressions');
  const clicks = sum(c, 'clicks');
  const order: Record<string, Row> = Object.fromEntries(orders.data.filter((o) => o.status === 'accepted').flatMap((o) => o.items.filter((i: Row) => i.campaign_id).map((i: Row) => [i.campaign_id, { ...i, code: o.code, order_id: o.id }])));
  const waiting = orders.data.filter((o) => o.status === 'sent');
  const goal = (x: Row) => { const i = order[x.id]; return i && i.pricing !== 'fixed' ? { now: i.pricing === 'cpm' ? x.impressions : x.clicks, max: i.quantity, unit: i.pricing === 'cpm' ? 'lượt xem đã mua' : 'lượt bấm đã mua' } : x.kpi_total ? { now: x.clicks, max: x.kpi_total, unit: 'lượt bấm' } : null; };
  return <Page title="Quảng cáo của bạn" actions={<Link className="button" to="/reports">Báo cáo chi tiết</Link>}>
    {waiting.length > 0 && <section className="todo" aria-label="Cần chú ý"><strong>Báo giá đang chờ bạn</strong>{waiting.map((o) => <Link key={o.id} to={`/orders/${o.id}`}>{o.code}, {vnd(o.total)}</Link>)}</section>}
    {!!todo?.data.length && <section className="todo" aria-label="Cần chú ý"><strong>Cần chú ý</strong>{todo.data.map((x) => <Link key={x.text} to={x.to}>{x.text}</Link>)}</section>}
    <dl className="stats four"><div><dt>Lượt xem</dt><dd>{num(views)}</dd></div><div><dt>Lượt bấm</dt><dd>{num(clicks)}</dd><small>{views ? `${((clicks / views) * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}% lượt xem` : ''}</small></div>
      <div><dt>Chiến dịch đang chạy</dt><dd>{num(c.filter((x) => x.state === 'running').length)}</dd></div><div><dt>Còn phải thanh toán</dt><dd>{vnd(sum(orders.data, 'due'))}</dd></div></dl>
    {c.length ? <ul className="cards">{c.map((x) => { const g = goal(x); return <li key={x.id} className="panel"><div className="row"><span className="strong">{x.name}</span><Tag kind={STATES[x.state]![0]}>{STATES[x.state]![1]}</Tag></div>
      <small>{fmtDate(x.starts_on)} đến {fmtDate(x.ends_on)}</small><p><strong>{num(x.impressions)}</strong> lượt xem, <strong>{num(x.clicks)}</strong> lượt bấm</p>
      {g && <div className="kpi"><span>{num(g.now)} / {num(g.max)} {g.unit}</span><i><b style={{ width: `${Math.min(100, (g.now / g.max) * 100)}%` }} /></i></div>}
      {order[x.id] && <Link to={`/orders/${order[x.id]!.order_id}`}>Đơn {order[x.id]!.code}</Link>}</li>; })}</ul> : <div className="empty">Chưa có chiến dịch nào dành cho bạn.</div>}
  </Page>;
}

/** Trang đầu của chủ địa điểm: WiFi có chạy không, có bao nhiêu khách, được chia bao nhiêu. */
export function OwnerHome() {
  const [from, to] = monthOf(0);
  const { data: places, error } = useLoad<{ data: Row[]; tiles: Row }>('/locations/status');
  const { data: money } = useLoad<Row>(`/revenue?from=${from}&to=${to}`);
  const { data: todo } = useLoad<{ data: Row[] }>('/attention');
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!places || !money) return <p className="muted">Đang tải…</p>;
  const p = places.data;
  if (!p.length) return <Page title="Địa điểm của bạn"><div className="empty">Bạn chưa được gán địa điểm nào.</div></Page>;
  return <Page title="Địa điểm của bạn" actions={<Link className="button" to="/reports">Báo cáo chi tiết</Link>}>
    {!!todo?.data.length && <section className="todo" aria-label="Cần chú ý"><strong>Cần chú ý</strong>{todo.data.map((x) => <Link key={x.text} to={x.to}>{x.text}</Link>)}</section>}
    <dl className="stats four"><div><dt>Lượt kết nối 7 ngày</dt><dd>{num(sum(p, 'connections'))}</dd></div><div><dt>AP hoạt động</dt><dd>{num(sum(p, 'aps_on'))} / {num(sum(p, 'aps'))}</dd></div><div><dt>Doanh thu tháng này</dt><dd>{vnd(money.totals.value)}</dd></div><div><dt>Bạn được hưởng</dt><dd>{vnd(money.totals.payout)}</dd></div></dl>
    <PlaceTable rows={p} />
    {p.some((x) => x.lat !== null) && <MapOf places={p} tiles={places.tiles} />}
    {money.locations.length > 0 && <><h2>Doanh thu quảng cáo tháng này</h2><ShareTable rows={money.locations} owners={false} /></>}
  </Page>;
}
export const isPartner = (me: User) => me.role === 'brand' || me.role === 'location_owner';
