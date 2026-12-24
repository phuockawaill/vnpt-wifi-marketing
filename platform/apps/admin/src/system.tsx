import { Link } from 'react-router';
import { Row } from './api';
import { useLoad } from './pages';
import { fmtDate, Notice, num, Page, Tag } from './ui';

const size = (bytes: number) => `${(bytes / 1_048_576).toLocaleString('vi-VN', { maximumFractionDigits: 0 })} MB`;
const since = (s: number) => (s < 3600 ? `${Math.max(1, Math.floor(s / 60))} phút` : s < 172_800 ? `${Math.floor(s / 3600)} giờ` : `${Math.floor(s / 86_400)} ngày`);
const licenseNote = (t: Row) => (t.license === 'none' ? 'chưa được cấp license' : t.days_left < 0 ? `license đã hết hạn ngày ${fmtDate(t.expires_on)}` : t.days_left <= 30 ? `license còn ${t.days_left} ngày` : '');

/** Trang đầu của khu quản trị hệ thống. */
export function SystemHome({ onChoose, units, tenants: manage }: { onChoose: (id: string) => void; units: Row[]; tenants: boolean }) {
  const { data, error } = useLoad<Row>('/system/overview');
  if (error) return <Page title="Tổng quan hệ thống"><Notice kind="error">{error}</Notice></Page>;
  if (!data) return <Page title="Tổng quan hệ thống"><p className="muted">Đang tải…</p></Page>;
  const tenants = data.tenants as Row[];
  const active = tenants.filter((t) => t.status === 'active');
  const sum = (key: string) => active.reduce((n, t) => n + (t[key] ?? 0), 0);
  const licenses = active.map((t) => ({ ...t, note: licenseNote(t) })).filter((t) => t.note) as Row[];
  return (
    <Page title="Tổng quan hệ thống" intro="Số tổng của mọi đơn vị. Muốn làm việc trong một đơn vị thì chuyển sang vai trò Vận hành hoặc Khai thác.">
      {licenses.length > 0 && <section className="todo" aria-label="Cần chú ý"><strong>Cần chú ý</strong>{licenses.map((t) => manage ? <Link key={t.id} to="/tenants">{t.name}: {t.note}</Link> : <span key={t.id}>{t.name}: {t.note}</span>)}</section>}
      <dl className="stats four">
        <div><dt>Đơn vị hoạt động</dt><dd>{num(active.length)}</dd><small>trên {num(tenants.length)} đơn vị</small></div>
        <div><dt>AP đã khai báo</dt><dd>{num(sum('used_aps'))}</dd><small>được cấp {num(sum('max_aps'))}</small></div>
        <div><dt>Lượt kết nối 7 ngày</dt><dd>{num(sum('connections'))}</dd><small>{num(sum('errors'))} lượt lỗi thiết bị</small></div>
        <div><dt>AP im lặng</dt><dd>{num(sum('silent_aps'))}</dd><small>không có khách quá 24 giờ</small></div>
      </dl>
      <section className="chart"><h2>Theo đơn vị, 7 ngày qua</h2>
        {!tenants.length ? <p className="muted">Chưa có đơn vị nào. {manage && <Link to="/tenants">Thêm đơn vị đầu tiên</Link>}</p>
          : <div className="table bare"><table><thead><tr><th>Đơn vị</th><th className="right">Kết nối</th><th className="right">Lỗi</th><th className="right">AP</th><th>License</th><th><span className="sr">Thao tác</span></th></tr></thead>
            <tbody>{tenants.map((t) => <tr key={t.id}><td><span className="strong">{t.name}</span><small>{t.code}</small></td><td className="right">{num(t.connections)}</td><td className="right">{num(t.errors)}</td><td className="right">{num(t.used_aps)}</td>
              <td>{t.status !== 'active' ? <Tag kind="bad">Tạm ngưng</Tag> : t.license === 'active' ? fmtDate(t.expires_on) : <Tag kind={t.license === 'grace' ? 'warn' : 'bad'}>{t.license === 'none' ? 'Chưa cấp' : 'Hết hạn'}</Tag>}</td>
              <td className="actions">{units.some((u) => u.id === t.id) && <button className="link" onClick={() => onChoose(t.id)}>Vào làm việc</button>}</td></tr>)}</tbody></table></div>}</section>
      <section className="chart"><h2>Tình trạng máy chủ</h2>
        <dl className="facts spaced">
          <div><dt>Gửi email</dt><dd>{data.mail_ready ? 'Đã cấu hình' : 'Chưa cấu hình, thư chưa được gửi'}</dd></div>
          <div><dt>Super Admin chưa bật hai lớp</dt><dd>{num(data.admins.without_two_factor)} trên {num(data.admins.total)}</dd></div>
          <div><dt>Dung lượng dữ liệu</dt><dd>{size(data.database_bytes)}</dd></div>
          <div><dt>Chạy liên tục</dt><dd>{since(data.uptime_seconds)}</dd></div>
        </dl></section>
    </Page>
  );
}
