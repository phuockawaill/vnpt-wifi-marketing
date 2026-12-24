// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api, download, Row } from './api';
import { alertError, REPORT_EVERY, useLoad, User } from './pages';
import { Dialog, fmtDate, Form, messageOf, Notice, num, Page } from './ui';

const DAY = 86_400_000;
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const ago = (n: number) => iso(new Date(Date.now() - n * DAY));
export const PRESETS: [string, () => [string, string]][] = [
  ['Hôm nay', () => [ago(0), ago(0)]], ['Hôm qua', () => [ago(1), ago(1)]], ['7 ngày', () => [ago(6), ago(0)]], ['14 ngày', () => [ago(13), ago(0)]], ['30 ngày', () => [ago(29), ago(0)]],
  ['Tháng này', () => [iso(new Date(new Date().getFullYear(), new Date().getMonth(), 1)), ago(0)]],
  ['Tháng trước', () => [iso(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1)), iso(new Date(new Date().getFullYear(), new Date().getMonth(), 0))]], ['3 tháng', () => [iso(new Date(new Date().getFullYear(), new Date().getMonth() - 3, new Date().getDate())), ago(0)]],
];
const rate = (r: Row) => (r.connections + r.errors ? r.connections / (r.connections + r.errors) : null);
export const pct = (x: number | null) => (x === null ? 'Chưa có' : `${(x * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%`);

function Change({ now, before }: { now: number; before: number }) {
  // Kỳ trước quá ít thì phần trăm không có nghĩa, nên ghi thẳng con số.
  if (before < 20) return <small>Kỳ trước: {num(before)}</small>;
  const d = Math.round(((now - before) / before) * 100);
  return <small>{d === 0 ? 'Bằng kỳ trước' : `${d > 0 ? 'Tăng' : 'Giảm'} ${Math.abs(d)}% so với kỳ trước`}</small>;
}

function ReportMail() {
  const [period, setPeriod] = useState('week');
  const { data, error } = useLoad<Row>(`/me/report-email?period=${period}`);
  const [done, setDone] = useState('');
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState(false);
  if (error) return <div className="form"><Notice kind="error">{error}</Notice></div>;
  if (!data) return <p className="form muted">Đang tải…</p>;
  const sendTest = () => {
    setBusy(true); setDone(''); setFailed('');
    api('POST', '/me/report-email/test', { period }).then(() => setDone(`Đã gửi thư thử tới ${data.email}.`), (e) => setFailed(messageOf(e))).finally(() => setBusy(false));
  };
  return <>
    {!data.mail_ready && <div className="form"><Notice kind="warn">Máy chủ chưa cấu hình gửi email nên chưa có thư nào được gửi. Lựa chọn của bạn vẫn được lưu.</Notice></div>}
    {data.can_subscribe ? <Form initial={{ report_every: data.report_every || 'off' }} fields={[{ name: 'report_every', label: `Gửi tới ${data.email}`, type: 'select', required: true, options: REPORT_EVERY, help: 'Kèm file Excel. Gửi sau 7 giờ sáng.' }]}
      submit={(v) => api('PUT', '/me/report-email', { report_every: v.report_every === 'off' ? '' : v.report_every }).then(() => setDone('Đã lưu.'))} />
      : <div className="form"><p>Báo cáo định kỳ gửi cho tài khoản của đơn vị. Hãy đặt cho từng người ở mục Người dùng.</p></div>}
    <div className="form">{done && <Notice kind="ok">{done}</Notice>}{failed && <Notice kind="error">{failed}</Notice>}
      <div className="row"><label className="inline">Xem trước <select value={period} onChange={(e) => setPeriod(e.target.value)}><option value="week">Báo cáo tuần</option><option value="month">Báo cáo tháng</option></select></label>
        {data.mail_ready && <button type="button" className="quiet" disabled={busy} onClick={sendTest}>{busy ? 'Đang gửi…' : 'Gửi thử cho tôi'}</button>}</div>
      <iframe className="mail" title={data.subject} sandbox="" srcDoc={data.html} /></div>
  </>;
}

const STEPS: [string, string, string, string][] = [
  ['network', '/networks', 'Khai báo Wifi Network', 'Hãng thiết bị và cổng khách'], ['location', '/locations', 'Thêm địa điểm', 'Nơi đặt WiFi'], ['ap', '/access-points', 'Thêm thiết bị phát', 'Cần địa chỉ MAC trên nhãn'],
  ['creative', '/creatives', 'Tạo và duyệt trang quảng cáo', 'Trang khách thấy trước khi vào mạng'], ['campaign', '/campaigns', 'Chạy chiến dịch', 'Chọn trang nào hiện ở đâu'], ['guest', '/networks', 'Kết nối thử bằng điện thoại', 'Bấm Hướng dẫn ở Wifi Network để cấu hình thiết bị'],
];
/** Dẫn đơn vị mới đi từng bước. Tự ẩn khi đã có khách đầu tiên và đủ các bước. */
export function Start() {
  const { data } = useLoad<Record<string, boolean>>('/setup');
  const next = data && STEPS.find(([key]) => !data[key]);
  if (!data || !next) return null;
  return <section className="panel start" aria-labelledby="start"><div className="row"><h2 id="start">Bắt đầu</h2><span className="muted">Xong {STEPS.filter(([key]) => data[key]).length} trên {STEPS.length} bước</span></div>
    <ol>{STEPS.map(([key, to, label, help]) => <li key={key} className={data[key] ? 'done' : key === next[0] ? 'next' : ''}><span className="dot" aria-hidden="true">{data[key] ? '✓' : ''}</span>
      <div><Link to={to}>{label}</Link><small>{data[key] ? 'Đã xong' : help}</small></div></li>)}</ol></section>;
}

/** Báo cáo chi tiết: chọn khoảng ngày, lọc, xuất file. Trang đầu của từng vai trò nằm ở nơi khác. */
export function Reports({ me }: { me: User }) {
  const [range, setRange] = useState<[string, string]>(PRESETS[2]![1]());
  const [data, setData] = useState<Row | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Record<string, string>>({});
  const [mail, setMail] = useState(false);
  const query = `from=${range[0]}&to=${range[1]}${Object.entries(filter).map(([k, v]) => v && `&${k}=${v}`).join('')}`;
  const pick = (key: string, value: string) => setFilter((f) => ({ ...f, [key]: value }));
  const has = (x: string) => me.permissions.includes(x);
  useEffect(() => {
    let live = true;
    const load = () => api('GET', `/reports/overview?${query}`).then((d) => { if (live) { setData(d); setError(''); } }, (e) => live && setError(messageOf(e)));
    load();
    const t = setInterval(load, 60_000);
    return () => { live = false; clearInterval(t); };
  }, [query]);
  const c = data?.current;
  const p = data?.previous;
  return (
    <Page title="Báo cáo chi tiết" actions={<><button className="quiet" onClick={() => setMail(true)}>Nhận qua email</button><button className="quiet" onClick={() => download(`/reports/export?${query}`, `bao-cao-${range[0]}-${range[1]}.xlsx`).catch(alertError)}>Xuất Excel</button></>}>
      {mail && <Dialog title="Nhận báo cáo qua email" onClose={() => setMail(false)} wide><ReportMail /></Dialog>}
      <div className="filters">
        <div className="segments" role="group" aria-label="Khoảng ngày">{PRESETS.map(([label, get]) => { const r = get(); return <button key={label} type="button" aria-pressed={r[0] === range[0] && r[1] === range[1]} onClick={() => setRange(r)}>{label}</button>; })}</div>
        <label>Từ <input type="date" value={range[0]} max={range[1]} onChange={(e) => e.target.value && setRange([e.target.value, range[1]])} /></label>
        <label>đến <input type="date" value={range[1]} min={range[0]} onChange={(e) => e.target.value && setRange([range[0], e.target.value])} /></label>
        {has('location:read') && <Filter label="Địa điểm" source="/locations" name="location_id" pick={pick} />}
        {has('network:read') && <Filter label="Wifi Network" source="/networks" name="network_id" pick={pick} />}
        <Filter label="Chiến dịch" source="/campaigns" name="campaign_id" pick={pick} />
        <Filter label="Trang quảng cáo" source="/creatives" name="creative_id" pick={pick} />
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      {c && p && <>
        <dl className="stats">
          <div className="lead"><dt>Lượt kết nối</dt><dd>{num(c.connections)}</dd><Change now={c.connections} before={p.connections} /></div>
          <div><dt>Thiết bị khác nhau</dt><dd>{num(c.devices)}</dd><small>{num(c.new_devices)} thiết bị mới</small></div>
          <div><dt>Kết nối thành công</dt><dd>{pct(rate(c))}</dd><small>{num(c.errors)} lượt lỗi thiết bị</small></div>
          <div><dt>Lượt mở cổng</dt><dd>{num(c.opens)}</dd><Change now={c.opens} before={p.opens} /></div>
          <div><dt>Thời gian tải trang</dt><dd>{c.load_ms === null ? 'Chưa có' : `${(c.load_ms / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} giây`}</dd><small>Trung vị</small></div>
        </dl>
        {c.opens === 0 ? <div className="empty">Chưa có khách nào trong khoảng ngày này.</div> : <>
          {c.ad_views > 0 && <dl className="stats four">
            <div><dt>Lượt xem quảng cáo</dt><dd>{num(c.ad_views)}</dd><Change now={c.ad_views} before={p.ad_views} /></div>
            <div><dt>Lượt bấm</dt><dd>{num(c.clicks)}</dd><Change now={c.clicks} before={p.clicks} /></div>
            <div><dt>Tỉ lệ bấm (CTR)</dt><dd>{pct(c.clicks / c.ad_views)}</dd><small>Kỳ trước: {p.ad_views ? pct(p.clicks / p.ad_views) : 'chưa có'}</small></div>
            <div><dt>Khách quay lại</dt><dd>{num(c.devices - c.new_devices)}</dd><small>trên {num(c.devices)} thiết bị</small></div></dl>}
          <Chart series={data.series} hourly={data.granularity === 'hour'} />
          <div className="columns">
            <Bars title="Theo địa điểm" rows={data.locations} />
            <Bars title="Theo hệ điều hành" rows={data.os} />
            <Bars title="Theo cách kết nối" rows={data.methods} />
            <Heat rows={data.heat} />
            {data.genders.length > 0 && <Bars title="Giới tính khách có hồ sơ" rows={data.genders} />}
            {data.ages.length > 0 && <Bars title="Độ tuổi khách có hồ sơ" rows={data.ages} />}
          </div>
          {data.campaigns.length > 0 && <section className="chart"><h2>Theo chiến dịch</h2><div className="table bare"><table><thead><tr><th>Chiến dịch</th><th>Trang quảng cáo</th><th className="right">Xem</th><th className="right">Bấm</th><th className="right">CTR</th><th className="right">Thiết bị</th></tr></thead>
            <tbody>{data.campaigns.map((k: Row) => <tr key={k.id + k.creative_name}><td>{k.name}</td><td>{k.creative_name}</td><td className="right">{num(k.views)}</td><td className="right">{num(k.clicks)}</td><td className="right">{k.views ? pct(k.clicks / k.views) : ''}</td><td className="right">{num(k.devices)}</td></tr>)}</tbody></table></div></section>}
        </>}
      </>}
    </Page>
  );
}

function Filter({ label, source, name, pick }: { label: string; source: string; name: string; pick: (name: string, value: string) => void }) {
  const { data } = useLoad<{ data: Row[] }>(`${source}?limit=200`);
  return (data?.data.length ?? 0) > 1 ? <label>{label} <select onChange={(e) => pick(name, e.target.value)}><option value="">Tất cả</option>{data!.data.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label> : null;
}

/** Mốc trục tròn số: 1, 2, 5 × 10ⁿ. */
export function niceMax(max: number) {
  const step = [1, 2, 5, 10].map((m) => m * 10 ** Math.floor(Math.log10(Math.max(1, max / 4)))).find((s) => s * 4 >= max)!;
  return { step, top: Math.max(step, Math.ceil(max / step) * step) };
}
/** Cột là kỳ này. `before` là tên của kỳ trước, có thì vẽ thêm một đường xám. */
export function Chart({ series, hourly, before }: { series: { t: string; connections: number; opens?: number; before?: number }[]; hourly: boolean; before?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(900);
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e!.contentRect.width))));
    watch.observe(plot.current!);
    return () => watch.disconnect();
  }, []);
  const H = W > 1000 ? 320 : 240, L = 44, B = 26, T = 12;
  const { step, top } = niceMax(Math.max(...series.map((s) => Math.max(s.connections, s.before ?? 0))));
  const band = (W - L) / series.length;
  const w = Math.min(40, Math.max(2, band * 0.8, band - 4));
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const label = (t: string) => (hourly ? t.slice(11, 13) + 'h' : fmtDate(t).slice(0, 5));
  const every = Math.ceil(series.length / Math.max(3, Math.floor((W - L) / 72)));
  const at = hover === null ? null : series[hover]!;
  return (
    <section className="chart">
      <header><h2>Lượt kết nối theo {hourly ? 'giờ' : 'ngày'}</h2>{before && <p className="keys"><span><i />{hourly ? 'Hôm nay' : 'Kỳ này'}</span><span><i className="line" />{before}</span></p>}</header>
      <div className="plot" ref={plot} onMouseLeave={() => setHover(null)}>
        <svg width={W} height={H} role="img" aria-label={`Biểu đồ lượt kết nối theo ${hourly ? 'giờ' : 'ngày'}. Số liệu ở bảng bên dưới.`}>
          {Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step).map((v) => <g key={v}><line x1={L} x2={W} y1={y(v)} y2={y(v)} className="grid" /><text x={L - 8} y={y(v) + 4} textAnchor="end">{num(v)}</text></g>)}
          {series.map((s, i) => {
            const x = L + band * i + (band - w) / 2;
            const h = y(0) - y(s.connections);
            const r = Math.min(4, w / 2, h);
            return <g key={s.t} onMouseEnter={() => setHover(i)}>
              <rect x={L + band * i} y={0} width={band} height={H} fill="transparent" />
              {h > 0 && <path className={hover === i ? 'bar on' : 'bar'} d={`M${x} ${y(0)}V${y(s.connections) + r}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}V${y(0)}z`} />}
              {i % every === 0 && <text x={x + w / 2} y={H - 8} textAnchor="middle">{label(s.t)}</text>}
            </g>;
          })}
          {before && <polyline className="past" points={series.map((s, i) => `${L + band * (i + 0.5)},${y(s.before ?? 0)}`).join(' ')} />}
        </svg>
        {at && <div className="tip" style={{ left: Math.min(W - 75, Math.max(75, L + band * (hover! + 0.5))) }}><strong>{num(at.connections)} lượt kết nối</strong><span>{before ? `${before}: ${num(at.before ?? 0)}` : `${num(at.opens ?? 0)} lượt mở cổng`}</span><span>{hourly ? `${at.t.slice(11, 16)}, ${fmtDate(at.t)}` : fmtDate(at.t)}</span></div>}
      </div>
      <details><summary>Xem dạng bảng</summary><div className="table short"><table><thead><tr><th>{hourly ? 'Giờ' : 'Ngày'}</th><th className="right">{before ?? 'Mở cổng'}</th><th className="right">Kết nối</th></tr></thead><tbody>{series.map((s) => <tr key={s.t}><td>{hourly ? s.t.slice(11, 16) : fmtDate(s.t)}</td><td className="right">{num((before ? s.before : s.opens) ?? 0)}</td><td className="right">{num(s.connections)}</td></tr>)}</tbody></table></div></details>
    </section>
  );
}
function Bars({ title, rows }: { title: string; rows: { name: string; connections: number; errors?: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.connections));
  return <section><h2>{title}</h2>{rows.length === 0 ? <p className="muted">Chưa có lượt kết nối.</p> : <ul className="bars">{rows.map((r) => <li key={r.name}><span>{r.name}{!!r.errors && <small> {num(r.errors)} lượt lỗi</small>}</span><span className="value">{num(r.connections)}</span><i style={{ width: `${(r.connections / max) * 100}%` }} /></li>)}</ul>}</section>;
}

export const WEEK = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
/** Bản đồ nhiệt giờ × thứ: một màu, đậm hơn là đông hơn. */
export function Heat({ rows }: { rows: { weekday: number; hour: number; n: number }[] }) {
  const [at, setAt] = useState<{ weekday: number; hour: number } | null>(null);
  const n = new Map(rows.map((r) => [`${r.weekday}-${r.hour}`, r.n]));
  const max = Math.max(1, ...rows.map((r) => r.n));
  const best = rows.reduce<(typeof rows)[number] | null>((a, r) => (a && a.n >= r.n ? a : r), null);
  const show = at ? { ...at, n: n.get(`${at.weekday}-${at.hour}`) ?? 0 } : best;
  return <section><h2>Giờ đông khách</h2><p className="muted">{show && `${at ? '' : 'Đông nhất: '}${WEEK[show.weekday - 1]}, ${show.hour}h đến ${show.hour + 1}h: ${num(show.n)} lượt`}</p>
    <div className="heat" role="img" aria-label={best ? `Đông nhất ${WEEK[best.weekday - 1]} lúc ${best.hour} giờ, ${num(best.n)} lượt` : 'Chưa có số liệu'} onMouseLeave={() => setAt(null)}>
      {WEEK.map((d, i) => [<span key={d}>{d}</span>, ...Array.from({ length: 24 }, (_, h) => { const v = n.get(`${i + 1}-${h}`) ?? 0; return <i key={`${d}${h}`} style={v ? { background: `color-mix(in oklab, var(--series) ${Math.round(12 + (v / max) * 88)}%, #fff)` } : undefined} onMouseEnter={() => setAt({ weekday: i + 1, hour: h })} />; })])}
      <span />{Array.from({ length: 24 }, (_, h) => <small key={h}>{h % 6 === 0 ? `${h}h` : ''}</small>)}
    </div></section>;
}
