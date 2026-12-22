import { useEffect, useRef, useState } from 'react';
import { api, Row } from './api';
import { LicenseBanner, User } from './pages';
import { fmtDate, messageOf, Notice, num, Page } from './ui';

const DAY = 86_400_000;
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const ago = (n: number) => iso(new Date(Date.now() - n * DAY));
const PRESETS: [string, () => [string, string]][] = [
  ['Hôm nay', () => [ago(0), ago(0)]], ['Hôm qua', () => [ago(1), ago(1)]], ['7 ngày', () => [ago(6), ago(0)]], ['30 ngày', () => [ago(29), ago(0)]],
  ['Tháng này', () => [iso(new Date(new Date().getFullYear(), new Date().getMonth(), 1)), ago(0)]],
];
const rate = (r: Row) => (r.connections + r.errors ? r.connections / (r.connections + r.errors) : null);
const pct = (x: number | null) => (x === null ? 'Chưa có' : `${(x * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%`);

function Change({ now, before }: { now: number; before: number }) {
  // Kỳ trước quá ít thì phần trăm không có nghĩa, nên ghi thẳng con số.
  if (before < 20) return <small>Kỳ trước: {num(before)}</small>;
  const d = Math.round(((now - before) / before) * 100);
  return <small>{d === 0 ? 'Bằng kỳ trước' : `${d > 0 ? 'Tăng' : 'Giảm'} ${Math.abs(d)}% so với kỳ trước`}</small>;
}

export function Dashboard({ me }: { me: User }) {
  const [range, setRange] = useState<[string, string]>(PRESETS[2]![1]());
  const [data, setData] = useState<Row | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    const load = () => api('GET', `/reports/overview?from=${range[0]}&to=${range[1]}`).then((d) => { if (live) { setData(d); setError(''); } }, (e) => live && setError(messageOf(e)));
    load();
    const t = setInterval(load, 60_000);
    return () => { live = false; clearInterval(t); };
  }, [range]);
  const c = data?.current;
  const p = data?.previous;
  return (
    <Page title="Tổng quan">
      {me.permissions.includes('license:read') && <LicenseBanner />}
      <div className="filters">
        <div className="segments" role="group" aria-label="Khoảng ngày">{PRESETS.map(([label, get]) => { const r = get(); return <button key={label} type="button" aria-pressed={r[0] === range[0] && r[1] === range[1]} onClick={() => setRange(r)}>{label}</button>; })}</div>
        <label>Từ <input type="date" value={range[0]} max={range[1]} onChange={(e) => e.target.value && setRange([e.target.value, range[1]])} /></label>
        <label>đến <input type="date" value={range[1]} min={range[0]} onChange={(e) => e.target.value && setRange([range[0], e.target.value])} /></label>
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
          <Chart series={data.series} hourly={data.granularity === 'hour'} />
          <div className="columns">
            <Bars title="Theo địa điểm" rows={data.locations} />
            <Bars title="Theo hệ điều hành" rows={data.os} />
          </div>
        </>}
      </>}
    </Page>
  );
}

/** Mốc trục tròn số: 1, 2, 5 × 10ⁿ. */
function niceMax(max: number) {
  const step = [1, 2, 5, 10].map((m) => m * 10 ** Math.floor(Math.log10(Math.max(1, max / 4)))).find((s) => s * 4 >= max)!;
  return { step, top: Math.max(step, Math.ceil(max / step) * step) };
}
function Chart({ series, hourly }: { series: { t: string; connections: number; opens: number }[]; hourly: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(900);
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e!.contentRect.width))));
    watch.observe(plot.current!);
    return () => watch.disconnect();
  }, []);
  const H = 240, L = 44, B = 26, T = 12;
  const { step, top } = niceMax(Math.max(...series.map((s) => s.connections)));
  const band = (W - L) / series.length;
  const w = Math.min(24, Math.max(2, band - 2));
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const label = (t: string) => (hourly ? t.slice(11, 13) + 'h' : fmtDate(t).slice(0, 5));
  const every = Math.ceil(series.length / Math.max(3, Math.floor((W - L) / 72)));
  const at = hover === null ? null : series[hover]!;
  return (
    <section className="chart">
      <h2>Lượt kết nối theo {hourly ? 'giờ' : 'ngày'}</h2>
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
        </svg>
        {at && <div className="tip" style={{ left: Math.min(W - 75, Math.max(75, L + band * (hover! + 0.5))) }}><strong>{num(at.connections)} lượt kết nối</strong><span>{num(at.opens)} lượt mở cổng</span><span>{hourly ? `${at.t.slice(11, 16)}, ${fmtDate(at.t)}` : fmtDate(at.t)}</span></div>}
      </div>
      <details><summary>Xem dạng bảng</summary><div className="table short"><table><thead><tr><th>{hourly ? 'Giờ' : 'Ngày'}</th><th className="right">Mở cổng</th><th className="right">Kết nối</th></tr></thead><tbody>{series.map((s) => <tr key={s.t}><td>{hourly ? s.t.slice(11, 16) : fmtDate(s.t)}</td><td className="right">{num(s.opens)}</td><td className="right">{num(s.connections)}</td></tr>)}</tbody></table></div></details>
    </section>
  );
}
function Bars({ title, rows }: { title: string; rows: { name: string; connections: number; errors?: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.connections));
  return <section><h2>{title}</h2>{rows.length === 0 ? <p className="muted">Chưa có lượt kết nối.</p> : <ul className="bars">{rows.map((r) => <li key={r.name}><span>{r.name}{!!r.errors && <small> {num(r.errors)} lượt lỗi</small>}</span><span className="value">{num(r.connections)}</span><i style={{ width: `${(r.connections / max) * 100}%` }} /></li>)}</ul>}</section>;
}
