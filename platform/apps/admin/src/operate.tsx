import { Link } from 'react-router';
import { Row } from './api';
import { Start } from './dashboard';
import { can, LicenseBanner, useLoad, User } from './pages';
import { PlaceTable } from './places';
import { Notice, num, Page } from './ui';

/** License đã có dải thông báo riêng. */
const TECHNICAL = ['ap', 'network', 'domain'];
const sum = (rows: Row[], key: string) => rows.reduce((n, r) => n + r[key], 0);

/** Trang đầu của vai trò Vận hành: WiFi có chạy không, chỗ nào cần xử lý. */
export function OperateHome({ me }: { me: User }) {
  const { data, error } = useLoad<{ data: Row[] }>('/locations/status');
  const { data: todo } = useLoad<{ data: Row[] }>('/attention');
  const title = 'Tổng quan vận hành';
  if (error) return <Page title={title}><Notice kind="error">{error}</Notice></Page>;
  if (!data) return <Page title={title}><p className="muted">Đang tải…</p></Page>;
  const places = data.data;
  const jobs = (todo?.data ?? []).filter((x) => TECHNICAL.includes(x.kind));
  const bad = places.filter((p) => p.state === 'down' || p.state === 'part').sort((a) => (a.state === 'down' ? -1 : 1));
  return <Page title={title} intro="Tình trạng điểm phát WiFi và thiết bị của đơn vị." actions={<Link className="button" to="/map">Xem bản đồ</Link>}>
    {can(me, 'license:read') && <LicenseBanner />}
    {['network:write', 'location:write', 'campaign:write'].every((p) => can(me, p)) && <Start />}
    {jobs.length > 0 && <section className="todo" aria-label="Cần chú ý"><strong>Cần chú ý</strong>{jobs.map((x) => <Link key={x.text} to={x.to}>{x.text}</Link>)}</section>}
    <dl className="stats four"><div><dt>Địa điểm</dt><dd>{num(places.length)}</dd></div><div><dt>AP hoạt động</dt><dd>{num(sum(places, 'aps_on'))} / {num(sum(places, 'aps'))}</dd></div>
      <div><dt>Địa điểm cần kiểm tra</dt><dd>{num(bad.length)}</dd></div><div><dt>Lượt kết nối 7 ngày</dt><dd>{num(sum(places, 'connections'))}</dd></div></dl>
    {!places.length ? <div className="empty">Chưa có địa điểm nào.</div> : bad.length > 0 ? <><h2>Địa điểm cần kiểm tra</h2><PlaceTable rows={bad} /></> : <Notice kind="ok">Không có địa điểm nào mất tín hiệu.</Notice>}
  </Page>;
}
