// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Row } from './api';
import { Heat, niceMax, pct, PRESETS, WEEK } from './dashboard';
import { can, useLoad, User } from './pages';
import { fmtDate, Notice, num, Page } from './ui';

export function Loyalty({ me }: { me: User }) {
  const [range, setRange] = useState<[string, string]>(PRESETS[4]![1]());
  const [place, setPlace] = useState('');
  const { data: places } = useLoad<{ data: Row[] }>('/locations?limit=200');
  const { data, error } = useLoad<Row>(`/reports/loyalty?from=${range[0]}&to=${range[1]}${place && `&location_id=${place}`}`);
  const p = data?.people;
  return <Page title="Khách quay lại">
    <div className="filters"><div className="segments" role="group" aria-label="Khoảng ngày">{PRESETS.slice(2).map(([label, get]) => { const r = get(); return <button key={label} type="button" aria-pressed={r[0] === range[0] && r[1] === range[1]} onClick={() => setRange(r)}>{label}</button>; })}</div>
      {(places?.data.length ?? 0) > 1 && <label>Địa điểm <select value={place} onChange={(e) => setPlace(e.target.value)}><option value="">Tất cả</option>{places!.data.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}</div>
    {error && <Notice kind="error">{error}</Notice>}
    {data && <>
      <dl className="stats four"><div><dt>Khách mới</dt><dd>{num(p.fresh)}</dd></div><div><dt>Khách cũ từ kỳ trước</dt><dd>{num(p.total - p.fresh)}</dd><small>{p.total ? `${pct((p.total - p.fresh) / p.total)} trong ${num(p.total)} khách` : ''}</small></div>
        <div><dt>Quay lại trong 30 ngày</dt><dd>{data.cohort.size ? pct(data.cohort.back / data.cohort.size) : 'Chưa đủ ngày'}</dd><small>{data.cohort.size ? `${num(data.cohort.back)} trong ${num(data.cohort.size)} khách mới của kỳ trước` : 'Cần hơn 30 ngày số liệu'}</small></div>
        <div><dt>Hơn 30 ngày chưa quay lại</dt><dd>{num(data.known.away)}</dd><small>{can(me, 'care:write') ? <Link to="/care-rules">{num(data.known.reachable)} khách gửi tin được</Link> : `${num(data.known.reachable)} khách gửi tin được`}</small></div></dl>
      {!p.total ? <div className="empty">Chưa có khách nào trong khoảng ngày này.</div> : <><Stacked series={data.series} />
        <div className="columns"><section><h2>Số ngày ghé trong kỳ</h2><Bars rows={[['1 ngày', p.once], ['2 ngày', p.twice], ['3 đến 5 ngày', p.few], ['Trên 5 ngày', p.often]]} total={p.total} /></section>
          <section><h2>Giờ cao điểm</h2><p className="muted">Trung bình lượt kết nối mỗi giờ</p><Bars rows={data.peaks.map((x: Row) => [`${WEEK[x.weekday - 1]}, ${x.hour}h đến ${x.hour + 1}h`, x.average])} /></section>
          <Heat rows={data.heat} /></div></>}
      <p className="muted">Đếm theo điện thoại, mỗi ngày tính một lần ghé. Điện thoại đổi địa chỉ mạng ngẫu nhiên sẽ được tính là khách mới.</p>
    </>}
  </Page>;
}

export const dec = (n: number) => n.toLocaleString('vi-VN', { maximumFractionDigits: 1 });
export function Bars({ rows, total }: { rows: [string, number][]; total?: number }) {
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return <ul className="bars">{rows.map(([name, n]) => <li key={name}><span>{name}</span><span className="value">{dec(n)}{total ? `, ${pct(n / total)}` : ''}</span><i style={{ width: `${(n / max) * 100}%` }} /></li>)}</ul>;
}

/** Cột chồng: khách mới ở dưới, khách quay lại ở trên. */
function Stacked({ series }: { series: { day: string; fresh: number; again: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(900);
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e!.contentRect.width))));
    watch.observe(plot.current!);
    return () => watch.disconnect();
  }, []);
  const H = 240, L = 44, B = 26, T = 12;
  const { step, top } = niceMax(Math.max(1, ...series.map((s) => s.fresh + s.again)));
  const band = (W - L) / series.length;
  const w = Math.min(24, Math.max(2, band - 2));
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const every = Math.ceil(series.length / Math.max(3, Math.floor((W - L) / 72)));
  const at = hover === null ? null : series[hover]!;
  /** Cột có đầu trên bo tròn khi là phần trên cùng. */
  const bar = (x: number, from: number, to: number, round: boolean) => {
    const h = y(from) - y(to), r = round ? Math.min(4, w / 2, h) : 0;
    return `M${x} ${y(from)}V${y(to) + r}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}V${y(from)}z`;
  };
  return <section className="chart"><div className="row"><h2>Khách mỗi ngày</h2><p className="keys"><span><i className="fresh" />Khách mới</span><span><i className="again" />Khách quay lại</span></p></div>
    <div className="plot" ref={plot} onMouseLeave={() => setHover(null)}><svg width={W} height={H} role="img" aria-label="Biểu đồ khách mới và khách quay lại theo ngày. Số liệu ở bảng bên dưới.">
      {Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step).map((v) => <g key={v}><line x1={L} x2={W} y1={y(v)} y2={y(v)} className="grid" /><text x={L - 8} y={y(v) + 4} textAnchor="end">{num(v)}</text></g>)}
      {series.map((s, i) => { const x = L + band * i + (band - w) / 2; return <g key={s.day} onMouseEnter={() => setHover(i)} opacity={hover === null || hover === i ? 1 : 0.55}><rect x={L + band * i} y={0} width={band} height={H} fill="transparent" />
        {s.fresh > 0 && <path className="fresh" d={bar(x, 0, s.fresh, !s.again)} />}{s.again > 0 && <path className="again" d={bar(x, s.fresh, s.fresh + s.again, true)} />}
        {i % every === 0 && <text x={x + w / 2} y={H - 8} textAnchor="middle">{fmtDate(s.day).slice(0, 5)}</text>}</g>; })}</svg>
      {at && <div className="tip" style={{ left: Math.min(W - 80, Math.max(80, L + band * (hover! + 0.5))) }}><strong>{fmtDate(at.day)}</strong><span>{num(at.fresh)} khách mới</span><span>{num(at.again)} khách quay lại</span></div>}</div>
    <details><summary>Xem dạng bảng</summary><div className="table short"><table><thead><tr><th>Ngày</th><th className="right">Khách mới</th><th className="right">Khách quay lại</th></tr></thead><tbody>{series.map((s) => <tr key={s.day}><td>{fmtDate(s.day)}</td><td className="right">{num(s.fresh)}</td><td className="right">{num(s.again)}</td></tr>)}</tbody></table></div></details></section>;
}
