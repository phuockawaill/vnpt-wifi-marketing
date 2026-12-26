// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Link } from 'react-router';
import { Row } from './api';
import { Chart, pct } from './dashboard';
import { apKind, Change, Meter, Period, success, useDashboard, Icon } from './home';
import { fmtDate, Notice, num, Page, Tag } from './ui';

const size = (bytes: number) => `${(bytes / 1_048_576).toLocaleString('vi-VN', { maximumFractionDigits: 0 })} MB`;
const since = (s: number) => (s < 3600 ? `${Math.max(1, Math.floor(s / 60))} phút` : s < 172_800 ? `${Math.floor(s / 3600)} giờ` : `${Math.floor(s / 86_400)} ngày`);
/** Việc cần để ý ở một đơn vị. */
const notesOf = (t: Row): string[] => [
  t.license === 'none' ? 'chưa được cấp license' : t.days_left < 0 ? `license đã hết hạn ngày ${fmtDate(t.expires_on)}` : t.days_left <= 30 ? `license còn ${t.days_left} ngày` : '',
  t.max_aps && t.used_aps >= t.max_aps * 0.9 ? `đã dùng ${num(t.used_aps)} trên ${num(t.max_aps)} AP được cấp` : '',
  t.networks_down ? `${num(t.networks_down)} Wifi Network mất kết nối thiết bị` : '',
].filter(Boolean);

/** Trang đầu của mảng Quản trị: mọi đơn vị cộng lại. */
export function SystemHome({ onChoose, units, tenants: manage }: { onChoose: (id: string) => void; units: Row[]; tenants: boolean }) {
  const { days, setDays, shown, data, error } = useDashboard('/system/overview');
  const tenants = (data?.tenants ?? []) as Row[];
  const active = tenants.filter((t) => t.status === 'active');
  const sum = (key: string) => active.reduce((n, t) => n + (t[key] ?? 0), 0);
  const notes = active.flatMap((t) => { const list = notesOf(t); return list.length ? [{ id: t.id, text: `${t.name}: ${list.join(', ')}` }] : []; });
  const most = Math.max(1, ...tenants.map((t) => t.connections));
  const used = sum('used_aps'), on = sum('aps_on');
  const c = data?.now, p = data?.before;
  const state = (ok: boolean, good: string, bad: string) => <Tag kind={ok ? 'ok' : 'warn'}>{ok ? good : bad}</Tag>;
  return (
    <Page title="Tổng quan hệ thống" actions={<Period days={days} set={setDays} />}>
      {error && <Notice kind="error">{error}</Notice>}
      {!data && !error && <p className="muted">Đang tải…</p>}
      {data && c && p && <>
        {notes.length > 0 && <section className="todo" aria-label="Cần chú ý"><strong>Cần chú ý</strong>{notes.map((t) => manage ? <Link key={t.id} to="/tenants">{t.text}</Link> : <span key={t.id}>{t.text}</span>)}</section>}
        <dl className="stats">
          <div className="lead"><Icon of="wifi" /><dt>Lượt kết nối</dt><dd>{num(c.connections)}</dd><Change now={c.connections} before={p.connections} days={shown} /></div>
          <div><Icon of="unit" /><dt>Đơn vị hoạt động</dt><dd>{num(active.length)}</dd><small>trên {num(tenants.length)} đơn vị</small></div>
          <div><Icon of="ap" /><dt>AP hoạt động</dt><dd>{num(on)} / {num(used)}</dd><Meter value={on} max={used} kind={apKind(on, used)} /><small>được cấp {num(sum('max_aps'))} AP</small></div>
          <div><Icon of="view" /><dt>Xem quảng cáo</dt><dd>{num(c.views)}</dd><small>{c.views ? `${pct(c.clicks / c.views)} bấm vào` : 'Chưa có lượt xem'}</small></div>
          <div><Icon of="ok" /><dt>Thành công</dt><dd>{pct(success(c))}</dd><small>{num(c.errors)} lượt lỗi thiết bị</small></div>
        </dl>
        <div className="home">
          <Chart series={data.series} hourly={shown === 1} before={shown === 1 ? 'Hôm qua' : 'Kỳ trước'} />
          <section className="chart"><h2>Tình trạng máy chủ</h2><ul className="feed">
            <li><span>Chạy liên tục</span><span className="strong">{since(data.uptime_seconds)}</span></li>
            <li><span>Dung lượng dữ liệu</span><span className="strong">{size(data.database_bytes)}</span></li>
            {data.server.map((s: Row) => <li key={s.name} title={s.text}><span>{s.name}</span><Tag kind={s.level}>{s.level === 'ok' ? 'Đạt' : s.level === 'warn' ? 'Cần xem' : 'Chưa đạt'}</Tag></li>)}
            <li><span>Super Admin bật hai lớp</span>{state(!data.admins.without_two_factor, 'Đủ', `${num(data.admins.total - data.admins.without_two_factor)} trên ${num(data.admins.total)}`)}</li></ul>
            {data.vendors.length > 0 && <><h2 className="next">Hãng thiết bị</h2><ul className="feed">{data.vendors.map((v: Row) => <li key={v.vendor}><span>{v.name}</span><span className="strong">{num(v.aps)} AP, {num(v.networks)} mạng</span></li>)}</ul></>}</section>
        </div>
        <section className="chart"><h2>Theo đơn vị</h2>
          {!tenants.length ? <p className="muted">Chưa có đơn vị nào. {manage && <Link to="/tenants">Thêm đơn vị đầu tiên</Link>}</p>
            : <div className="table bare"><table><thead><tr><th>Đơn vị</th><th>Lượt kết nối</th><th>AP hoạt động</th><th>License</th><th><span className="sr">Thao tác</span></th></tr></thead>
              <tbody>{tenants.map((t) => <tr key={t.id}><td><span className="strong">{t.name}</span><small>{t.code}</small></td>
                <td>{num(t.connections)}{t.errors > 0 && <span className="muted">, {num(t.errors)} lỗi</span>}<Meter value={t.connections} max={most} /></td>
                <td>{num(t.aps_on)} / {num(t.used_aps)}<Meter value={t.aps_on} max={t.used_aps} kind={apKind(t.aps_on, t.used_aps)} /></td>
                <td>{t.status !== 'active' ? <Tag kind="bad">Tạm ngưng</Tag> : t.license === 'active' ? <>{fmtDate(t.expires_on)}{t.days_left <= 30 && <> <Tag kind="warn">còn {num(t.days_left)} ngày</Tag></>}</> : <Tag kind={t.license === 'grace' ? 'warn' : 'bad'}>{t.license === 'none' ? 'Chưa cấp' : 'Hết hạn'}</Tag>}</td>
                <td className="actions">{units.some((u) => u.id === t.id) && <button className="link" onClick={() => onChoose(t.id)}>Vào làm việc</button>}</td></tr>)}</tbody></table></div>}</section>
      </>}
    </Page>
  );
}
