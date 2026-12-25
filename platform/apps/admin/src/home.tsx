// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { CSSProperties, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api, Row } from './api';
import { Chart, pct, Start } from './dashboard';
import { LicenseBanner, useLoad, User } from './pages';
import { vnd } from './sales';
import { fmtDate, messageOf, Notice, num, Page, Tag } from './ui';

const PERIODS: [number, string, string][] = [[1, 'Hôm nay', 'cùng giờ hôm qua'], [7, '7 ngày', '7 ngày trước đó'], [30, '30 ngày', '30 ngày trước đó']];
const EVERY = 30_000;

/** Tải theo kỳ và tự làm mới. Đang ở thẻ trình duyệt khác thì nghỉ. */
export function useDashboard(path: string) {
  const [days, setDays] = useState(1);
  const [got, setGot] = useState<{ days: number; data: Row } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    const load = () => api<Row>('GET', `${path}?days=${days}`).then((data) => { if (live) { setGot({ days, data }); setError(''); } }, (e) => live && setError(messageOf(e)));
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), EVERY);
    return () => { live = false; clearInterval(t); };
  }, [path, days]);
  // Số trên màn hình luôn đi với kỳ của chính nó, kể cả lúc kỳ mới đang tải.
  return { days, setDays, shown: got?.days ?? days, data: got?.data ?? null, error };
}
export const Period = ({ days, set }: { days: number; set: (n: number) => void }) =>
  <div className="segments" role="group" aria-label="Khoảng thời gian">{PERIODS.map(([n, label]) => <button key={n} type="button" aria-pressed={n === days} onClick={() => set(n)}>{label}</button>)}</div>;

const ICONS: Record<string, [string, string]> = {
  wifi: ['#1769c2', 'M4 10a12 12 0 0 1 16 0M7.5 14a7 7 0 0 1 9 0M12 18.5v.01'], people: ['#cc2f68', 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19a6 6 0 0 1 12 0M16 5.5a3 3 0 0 1 0 5M17.5 14a6 6 0 0 1 3.5 5'],
  unit: ['#8440c4', 'M4 20V6l8-3 8 3v14M2.5 20h19M9 9.5h.01M15 9.5h.01M9 13.5h.01M15 13.5h.01M12 20v-3'], ap: ['#0b7285', 'M4 14h16v5H4zM8 14V6M16 14V6M8 16.5v.01'], view: ['#d9480f', 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z'], ok: ['#17683a', 'M5 12.5l4.5 4.5L19 7.5'],
};
export const Icon = ({ of }: { of: string }) => <svg className="chip" viewBox="0 0 24 24" aria-hidden="true" style={{ '--part': ICONS[of]![0] } as CSSProperties}><path d={ICONS[of]![1]} /></svg>;

/** So với kỳ trước. */
export function Change({ now, before, days }: { now: number; before: number; days: number }) {
  const than = PERIODS.find(([n]) => n === days)![2];
  if (before < 20) return <small>{than[0]!.toUpperCase() + than.slice(1)}: {num(before)}</small>;
  // Đơn vị mới dùng thì kỳ trước rất ít, phần trăm hàng nghìn khó đọc.
  if (now >= before * 4) return <small><b className="up">▲ Gấp {num(Math.round(now / before))} lần</b> {than}</small>;
  const d = Math.round(((now - before) / before) * 100);
  return <small>{d === 0 ? 'Bằng' : <b className={d > 0 ? 'up' : 'down'}>{d > 0 ? '▲ Tăng' : '▼ Giảm'} {num(Math.abs(d))}%</b>} so với {than}</small>;
}
export const success = (r: Row) => (r.connections + r.errors ? r.connections / (r.connections + r.errors) : null);
/** Vạch cho biết đã dùng bao nhiêu phần. */
export const Meter = ({ value, max, kind = '' }: { value: number; max: number; kind?: '' | 'ok' | 'warn' | 'bad' }) => <i className={`meter ${kind}`} aria-hidden="true"><b style={{ width: `${max ? Math.min(100, (value / max) * 100) : 0}%` }} /></i>;
export const apKind = (on: number, all: number) => (!all ? '' : on === all ? 'ok' : on * 2 >= all ? 'warn' : 'bad');

const ago = (ts: string) => {
  const m = Math.max(0, Math.floor((Date.now() - new Date(ts).getTime()) / 60_000));
  return m < 1 ? 'vừa xong' : m < 60 ? `${m} phút trước` : m < 1440 ? `${Math.floor(m / 60)} giờ trước` : `${Math.floor(m / 1440)} ngày trước`;
};
const left = (n: number) => (n === 0 ? 'hết hôm nay' : `còn ${num(n)} ngày`);

/** Trang đầu của mảng Vận hành khai thác: đơn vị đang chạy thế nào. Số liệu sâu hơn nằm ở Báo cáo chi tiết. */
export function UnitHome({ me }: { me: User }) {
  const { days, setDays, shown, data, error } = useDashboard('/dashboard');
  const { data: todo } = useLoad<{ data: Row[] }>('/attention');
  const has = (x: string) => me.permissions.includes(x);
  const place = has('location:read');
  const c = data?.now, p = data?.before;
  return <Page title="Tổng quan" actions={<><Period days={days} set={setDays} /><Link className="button" to="/reports">Báo cáo chi tiết</Link></>}>
    {has('license:read') && <LicenseBanner />}
    {['network:write', 'location:write', 'campaign:write'].every(has) && <Start />}
    {!!todo?.data.length && <section className="todo" aria-label="Cần chú ý"><strong>Cần chú ý</strong>{todo.data.map((x) => <Link key={x.text} to={x.to}>{x.text}</Link>)}</section>}
    {error && <Notice kind="error">{error}</Notice>}
    {!data && !error && <p className="muted">Đang tải…</p>}
    {data && c && p && <>
      <dl className="stats">
        <div className="lead"><Icon of="wifi" /><dt>Lượt kết nối</dt><dd>{num(c.connections)}</dd><Change now={c.connections} before={p.connections} days={shown} /></div>
        <div><Icon of="people" /><dt>Khách</dt><dd>{num(c.devices)}</dd><small>{num(data.new_devices)} khách mới</small></div>
        <div><Icon of="ap" /><dt>AP hoạt động</dt><dd>{num(data.aps.active)} / {num(data.aps.total)}</dd><Meter value={data.aps.active} max={data.aps.total} kind={apKind(data.aps.active, data.aps.total)} />{data.aps.unused > 0 && <small>{num(data.aps.unused)} AP chưa có khách nào</small>}</div>
        <div><Icon of="view" /><dt>Xem quảng cáo</dt><dd>{num(c.views)}</dd><small>{c.views ? `${pct(c.clicks / c.views)} bấm vào` : 'Chưa có lượt xem'}</small></div>
        <div><Icon of="ok" /><dt>Thành công</dt><dd>{pct(success(c))}</dd><small>{num(c.errors)} lượt lỗi thiết bị</small></div>
      </dl>
      <div className="home">
        <Chart series={data.series} hourly={shown === 1} before={shown === 1 ? 'Hôm qua' : 'Kỳ trước'} />
        <section className="chart"><h2>Vừa kết nối</h2>
          {data.recent.length ? <ul className="feed">{data.recent.map((r: Row, i: number) => <li key={r.ts + i}><div><span className="strong">{r.location ?? 'AP chưa khai báo'}</span><small>{[r.os, r.method, r.campaign].filter(Boolean).join(', ')}</small></div><small className="nowrap">{ago(r.ts)}</small></li>)}</ul>
            : <p className="muted">Chưa có khách nào trong 30 ngày qua.</p>}</section>
      </div>
      <div className="columns">
        {data.campaigns && <section><header><h2>Chiến dịch đang chạy</h2><Link to="/campaigns?status=running">{data.campaigns[0] ? `Xem cả ${num(data.campaigns[0].running)}` : 'Mở Chiến dịch'}</Link></header>
          {data.campaigns.length ? <ul className="feed">{data.campaigns.map((x: Row) => <li key={x.id}><div><span className="strong">{x.name}</span><small>{num(x.views)} lượt xem, {num(x.clicks)} lượt bấm{x.views > 0 && `, CTR ${pct(x.clicks / x.views)}`}</small></div>
            {x.days_left <= 3 ? <Tag kind="warn">{left(x.days_left)}</Tag> : <small className="nowrap" title={`Đến hết ${fmtDate(x.ends_on)}`}>{left(x.days_left)}</small>}</li>)}</ul>
            : <p className="muted">Chưa có chiến dịch nào đang chạy. Khách thấy trang kết nối mặc định.</p>}</section>}
        <section><header><h2>Điểm phát đông khách</h2>{place && <Link to="/map">Xem bản đồ</Link>}</header>
          {data.locations.length ? <ul className="bars">{data.locations.map((l: Row) => <li key={l.id}><span>{l.name} <small className={l.aps_on < l.aps ? 'bad' : ''}>{num(l.aps_on)}/{num(l.aps)} AP hoạt động</small></span><span className="value">{num(l.connections)}</span><i style={{ width: `${(l.connections / data.locations[0].connections) * 100}%` }} /></li>)}</ul>
            : <p className="muted">Chưa có lượt kết nối.</p>}</section>
      </div>
      {(data.guests || data.money) && <dl className="stats even">
        {data.guests && <><div><dt>Hồ sơ khách mới</dt><dd>{num(data.guests.new)}</dd><small>trên {num(data.guests.total)} hồ sơ</small></div>
          <div><dt>Có số điện thoại</dt><dd>{num(data.guests.with_phone)}</dd><small>tính mọi hồ sơ</small></div>
          <div><dt>Phiếu khảo sát</dt><dd>{num(c.surveys)}</dd><Change now={c.surveys} before={p.surveys} days={shown} /></div></>}
        {data.money && <><div><dt>Doanh thu tháng này</dt><dd>{vnd(data.money.value)}</dd><small>đã thu {vnd(data.money.paid)}</small></div>
          <div><dt>Còn phải thu</dt><dd>{vnd(data.money.due)}</dd><small><Link to="/revenue">Mở Đối soát</Link></small></div></>}
      </dl>}
    </>}
  </Page>;
}
