// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { KeyboardEvent, useEffect, useId, useState } from 'react';
import { Link } from 'react-router';
import { api, Row } from './api';
import { Days, DAYS, Hours } from './contents';
import { STATES } from './marketing';
import { Copy, controls, saveText, useLoad } from './pages';
import { fmtDate, messageOf, Notice, num, Tag } from './ui';

// ---- Hướng dẫn cấu hình thiết bị của từng hãng
export function GuideBody({ guide }: { guide: Row }) {
  return <>
    {guide.tested === 'simulated' && <Notice kind="warn">Cách nối này viết theo tài liệu của hãng và mới thử với thiết bị giả lập. Hãy thử trên một AP hoặc một SSID riêng trước khi dùng cho khách.</Notice>}
    <p className="muted">{controls(guide.limits)}{guide.limits.speed && guide.limits.quota ? '.' : '. Phần còn lại đặt trên thiết bị.'}</p>
    <h3>Địa chỉ cổng khách</h3><Copy text={guide.portal_url} />
    {guide.portal_ips?.length > 0 && <><h3>Địa chỉ IP của cổng khách</h3><Copy text={guide.portal_ips.join('\n')} /></>}
    {guide.radius && <><h3>Máy chủ RADIUS</h3>{guide.radius.on
      ? <Copy text={`Địa chỉ: ${guide.radius.host}\nCổng xác thực (UDP): ${guide.radius.auth_port}\nCổng accounting (UDP): ${guide.radius.acct_port}\nKhóa chung: ${guide.radius.secret}`} />
      : <Notice kind="warn">Máy chủ này chưa bật RADIUS nên khách chưa vào mạng được bằng cách này. Nơi chạy thử miễn phí chỉ cho HTTP; cần chạy phần mềm trên máy chủ riêng.</Notice>}</>}
    {guide.files.map((f: Row) => <div key={f.name}><h3>File {f.name}</h3><button type="button" className="quiet" onClick={() => saveText(f.name, f.content)}>Tải {f.name}</button></div>)}
    <h3>Tên miền cho phép trước khi đăng nhập</h3><Copy text={guide.walled_garden.join('\n')} />
    <h3>Các bước</h3><ol>{guide.steps.map((s: string) => <li key={s}>{s}</li>)}</ol>
  </>;
}

/** Hướng dẫn ngay trong biểu mẫu. Mạng chưa lưu thì máy chủ giữ sẵn mã mạng trong `draft`, để địa chỉ cổng khách ở đây là địa chỉ thật. */
export function FormGuide({ network, vendor, config, draft, setDraft }: { network?: string; vendor: string; config: Row; draft?: string; setDraft: (v: string) => void }) {
  const [guide, setGuide] = useState<Row | null>(null);
  const [error, setError] = useState('');
  const chosen = JSON.stringify(config);
  useEffect(() => {
    let live = true;
    setError('');
    (network ? api<Row>('GET', `/networks/${network}/setup-guide`) : api<Row>('POST', '/networks/guide', { vendor, config: JSON.parse(chosen), draft }))
      .then((g) => { if (!live) return; setGuide(g); if (!network) setDraft(g.draft); }, (e) => { if (live) setError(messageOf(e)); });
    return () => { live = false; };
  }, [network, vendor, chosen]);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!guide) return <p className="muted">Đang lấy hướng dẫn…</p>;
  return <details className="guide-box" open={!network}><summary>{network ? 'Xem hướng dẫn theo cấu hình đã lưu' : 'Làm trên thiết bị theo các mục dưới đây'}</summary><div className="guide"><GuideBody guide={guide} /></div></details>;
}

// ---- Chiến dịch ở một Wifi Network
const GOALS: Record<string, { name: string; unit: string }> = {
  time: { name: 'Theo thời gian, chạy tới lúc kết thúc', unit: '' }, visits: { name: 'Lượt truy cập', unit: 'lượt truy cập' },
  phones: { name: 'Khách để lại số điện thoại', unit: 'khách để lại số' }, surveys: { name: 'Phiếu khảo sát thu được', unit: 'phiếu khảo sát' },
};
const plain = { ssids: [] as string[], starts_at: null, ends_at: null, weekdays: [1, 2, 3, 4, 5, 6, 7], day_parts: [], goal_type: 'time', goal_value: 0, on_goal: 'stop' };
const custom = (p: Row) => !!(p.ssids.length || p.starts_at || p.ends_at || p.weekdays.length < 7 || p.day_parts.length || p.goal_type !== 'time');
/** Mạng không đặt gì thì không gửi, để theo đúng lịch chung của chiến dịch. */
export const plansToSave = (list: Row[], picked: string[]) => list.filter((p) => picked.includes(p.network_id) && custom(p)).map(({ done: _, ...p }) => ({ ...p, goal_value: p.goal_type === 'time' ? 0 : Number(p.goal_value) || 0 }));

const moment = (v: string) => `${v.slice(11)} ngày ${fmtDate(v.slice(0, 10))}`;
const planText = (p?: Row) => p && [
  p.ssid_names?.length && `SSID ${p.ssid_names.join(', ')}`,
  p.starts_at && `từ ${moment(p.starts_at)}`, p.ends_at && `đến ${moment(p.ends_at)}`, p.day_parts.map((x: Row) => `${x.from} đến ${x.to}`).join(', '),
  p.weekdays.length < 7 && p.weekdays.map((d: number) => DAYS[d - 1]).join(', '),
].filter(Boolean).join(', ');

const Progress = ({ plan: p }: { plan: Row }) => p.goal_type === 'time' || !p.goal_value ? null
  : <div className="kpi"><span>{num(p.done ?? 0)} / {num(Number(p.goal_value))} {GOALS[p.goal_type]!.unit}{p.done >= p.goal_value ? (p.on_goal === 'stop' ? ', đã dừng' : ', đã đạt') : ''}</span><i><b style={{ width: `${Math.min(100, ((p.done ?? 0) / p.goal_value) * 100)}%` }} /></i></div>;

// ---- Các sóng (SSID) mà AP của một mạng cùng phát
const WAVES: Record<string, string> = { guest: 'Khách', vip: 'VIP, ưu đãi', staff: 'Nội bộ, không quảng cáo' };
const LIMITS: [string, string][] = [['duration_min', 'Phút mỗi phiên'], ['down_kbps', 'Tải xuống (kbps)'], ['up_kbps', 'Tải lên (kbps)'], ['quota_mb', 'Dung lượng (MB)']];
/** Giới hạn ghi đè. Ô trống thì không lưu, để theo mức chung. */
export const Limits = ({ value, set }: { value: Row; set: (v: Row) => void }) => <div className="dates">{LIMITS.map(([k, label]) => <label key={k}>{label}<input type="number" min={k === 'duration_min' ? 1 : 0} value={value[k] ?? ''}
  onChange={(e) => { const { [k]: _, ...rest } = value; set(e.target.value === '' ? rest : { ...rest, [k]: Number(e.target.value) }); }} /></label>)}</div>;
export function Waves({ value, set }: { value: Row[]; set: (v: Row[]) => void }) {
  const put = (i: number, o: Row) => set(value.map((x, k) => (k === i ? { ...x, ...o } : x)));
  return <div className="contents">
    {value.map((s, i) => <section key={s.id} aria-label={s.name || 'Sóng mới'}>
      <div className="dates"><label>Tên sóng (SSID)<input required maxLength={32} value={s.name} onChange={(e) => put(i, { name: e.target.value })} /></label>
        <label>Dành cho<select value={s.kind} onChange={(e) => put(i, { kind: e.target.value })}>{Object.entries(WAVES).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
        <label>VLAN<input type="number" min={1} max={4094} value={s.vlan ?? ''} onChange={(e) => put(i, { vlan: e.target.value ? Number(e.target.value) : null })} /></label></div>
      <details open={Object.keys(s.limits).length > 0}><summary>Giới hạn riêng của sóng</summary><Limits value={s.limits} set={(limits) => put(i, { limits })} /></details>
      <button type="button" className="link" onClick={() => set(value.filter((_, k) => k !== i))}>Bỏ sóng này</button></section>)}
    <button type="button" className="link" onClick={() => set([...value, { id: crypto.randomUUID(), name: '', kind: 'guest', vlan: null, limits: {} }])}>Thêm sóng</button>
  </div>;
}

/** Chọn AP của một mạng. Ở các AP này chiến dịch đứng trên mọi chiến dịch khác. */
function PickAps({ network, value, set }: { network: string; value: Row[]; set: (v: Row[]) => void }) {
  const { data, error } = useLoad<{ data: Row[] }>(`/access-points?limit=200&network_id=${network}`);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!data) return <p className="muted">Đang tải…</p>;
  const free = data.data.filter((a) => !value.some((x) => x.target === a.id));
  if (!data.data.length && !value.length) return <p className="muted">Mạng này chưa khai báo AP nào.</p>;
  return <>
    {value.length > 0 && <ul className="chips">{value.map((a) => <li key={a.target}>{a.name}<button type="button" className="icon" aria-label={`Bỏ ${a.name}`} onClick={() => set(value.filter((x) => x !== a))}>✕</button></li>)}</ul>}
    {free.length > 0 && <select aria-label="Thêm AP" value="" onChange={(e) => { const a = free.find((x) => x.id === e.target.value)!; set([...value, { target: a.id, name: a.name, network_id: network }]); }}>
      <option value="" disabled>Chọn AP…</option>{free.map((a) => <option key={a.id} value={a.id}>{a.name}, {a.location_name}</option>)}</select>}
    <p className="help">Ở các AP này, chiến dịch được hiện trước mọi chiến dịch khác.</p>
  </>;
}

/** `picked` là các mạng đã chọn, `byAp` là những mạng trong đó chỉ chạy ở vài AP, `aps` là các AP ấy. */
export interface Wifi { picked: string[]; byAp: string[]; aps: Row[]; plans: Row[] }
export const isWifi = (g: Row) => g.type === 'network' || (g.type === 'ap' && !!g.network_id);
export function wifiOf(targets: Row[], plans: Row[]): Wifi {
  const aps = targets.filter((g) => g.type === 'ap' && g.network_id);
  const whole = targets.filter((g) => g.type === 'network').map((g) => g.target as string);
  // Đã chọn cả mạng mà vẫn có AP riêng (đặt qua API) thì hiện theo cả mạng.
  const byAp = [...new Set(aps.map((a) => a.network_id as string))].filter((n) => !whole.includes(n));
  return { picked: [...whole, ...byAp], byAp, aps: aps.map(({ target, name, network_id }) => ({ target, name, network_id })), plans };
}
export const wifiTargets = (w: Wifi): Row[] => [
  ...w.picked.filter((n) => !w.byAp.includes(n)).map((target) => ({ type: 'network', target, kpi_daily: 0 })),
  ...w.aps.filter((a) => w.picked.includes(a.network_id)).map((a) => ({ type: 'ap', target: a.target, kpi_daily: 0 })),
];
const lacksAp = (w: Wifi, id: string) => w.byAp.includes(id) && !w.aps.some((a) => a.network_id === id);
export const wifiError = (w: Wifi) => (w.picked.some((n) => lacksAp(w, n)) ? 'Có mạng WiFi đặt chỉ chạy ở một số AP nhưng chưa chọn AP nào.' : '');

/** Chọn Wifi Network cho chiến dịch. Mỗi mạng một tab, chứa AP, sóng, giờ chạy và mục tiêu ở mạng đó. */
export function Networks({ value, set, networks: all }: { value: Wifi; set: (v: Wifi) => void; networks: Row[] }) {
  const networks = all.map((n): [string, string] => [n.id, n.name]);
  const base = useId();
  const { picked, plans } = value;
  const [tab, setTab] = useState(picked[0] ?? '');
  const id = picked.includes(tab) ? tab : picked[0] ?? '';
  const planOf = (x: string): Row => plans.find((p) => p.network_id === x) ?? plain;
  const nameOf = (x: string) => networks.find(([n]) => n === x)?.[1] ?? 'Mạng đã xóa';
  const free = networks.filter(([x]) => !picked.includes(x));
  const add = (ids: string[]) => { set({ ...value, picked: [...picked, ...ids] }); setTab(ids[0]!); };
  const put = (o: Row) => set({ ...value, plans: plans.some((p) => p.network_id === id) ? plans.map((p) => (p.network_id === id ? { ...p, ...o } : p)) : [...plans, { ...plain, network_id: id, ...o }] });
  const byAp = value.byAp.includes(id);
  // Sóng nội bộ không hiện quảng cáo nên không đưa ra chọn.
  const waves = ((all.find((n) => n.id === id)?.ssids ?? []) as Row[]).filter((s) => s.kind !== 'staff');
  const p = { ...plain, ...planOf(id) };
  const goal = p.goal_type !== 'time';
  const move = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = picked[(picked.indexOf(id) + step + picked.length) % picked.length]!;
    setTab(next);
    document.getElementById(`${base}-${next}`)?.focus();
  };
  return <div className="contents">
    {picked.length > 0 && <div>
      <div className="tabs" role="tablist" aria-label="Mạng WiFi đã chọn" onKeyDown={move}>{picked.map((x) => {
        const { goal_type, goal_value } = planOf(x);
        return <button key={x} id={`${base}-${x}`} type="button" role="tab" aria-selected={x === id} aria-controls={`${base}-panel`} tabIndex={x === id ? 0 : -1} onClick={() => setTab(x)}>{nameOf(x)}{goal_type !== 'time' && !goal_value && <small> thiếu số cần đạt</small>}{lacksAp(value, x) && <small> chưa chọn AP</small>}</button>;
      })}</div>
      <section className="tab-panel" role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-${id}`}>
        <header><div><small>{planText({ ...p, ssid_names: waves.filter((s) => p.ssids.includes(s.id)).map((s) => s.name) }) || 'Theo lịch của chiến dịch'}</small><Progress plan={p} /></div>
          <button type="button" className="link nowrap" onClick={() => set({ ...value, picked: picked.filter((x) => x !== id), byAp: value.byAp.filter((x) => x !== id), aps: value.aps.filter((a) => a.network_id !== id) })}>Bỏ mạng này</button></header>
        <div className="plan">
          <div><label>Phạm vi<select value={byAp ? 'ap' : 'all'} onChange={(e) => set({ ...value, byAp: e.target.value === 'ap' ? [...value.byAp, id] : value.byAp.filter((x) => x !== id), aps: value.aps.filter((a) => a.network_id !== id) })}>
            <option value="all">Mọi AP của mạng</option><option value="ap">Chỉ một số AP</option></select></label>
            {byAp && <PickAps key={id} network={id} value={value.aps.filter((a) => a.network_id === id)} set={(list) => set({ ...value, aps: [...value.aps.filter((a) => a.network_id !== id), ...list] })} />}</div>
          {waves.length > 0 && <div><span className="label">Sóng WiFi (SSID)</span><div className="checks">{waves.map((s) => <label key={s.id}><input type="checkbox" checked={p.ssids.includes(s.id)}
            onChange={(e) => put({ ssids: waves.map((x) => x.id).filter((x) => (x === s.id ? e.target.checked : p.ssids.includes(x))) })} />{s.name}</label>)}</div>
            <p className="help">Không chọn sóng nào thì chạy ở mọi sóng.</p></div>}
          <div className="dates"><label>Bắt đầu<input type="datetime-local" value={p.starts_at ?? ''} onChange={(e) => put({ starts_at: e.target.value || null })} /></label>
            <label>Kết thúc<input type="datetime-local" value={p.ends_at ?? ''} onChange={(e) => put({ ends_at: e.target.value || null })} /></label></div>
          <div><span className="label">Khung giờ mỗi ngày</span><Hours value={p.day_parts} set={(day_parts) => put({ day_parts })} /></div>
          <div><span className="label">Ngày trong tuần</span><Days value={p.weekdays} set={(weekdays) => put({ weekdays })} /></div>
          <div className="dates"><label>Mục tiêu<select value={p.goal_type} onChange={(e) => put({ goal_type: e.target.value, done: 0 })}>{Object.entries(GOALS).map(([k, g]) => <option key={k} value={k}>{g.name}</option>)}</select></label>
            {goal && <><label>Số cần đạt<input type="number" min={1} value={p.goal_value || ''} onChange={(e) => put({ goal_value: Number(e.target.value) })} /></label>
              <label>Khi đạt<select value={p.on_goal} onChange={(e) => put({ on_goal: e.target.value })}><option value="stop">Dừng ở mạng này</option><option value="report">Vẫn chạy, chỉ báo</option></select></label></>}</div>
          <p className="help">Để trống phần nào thì theo lịch của chiến dịch.{goal && ' Mục tiêu đếm từ lúc bắt đầu, hoặc từ lúc lưu mục tiêu lần đầu.'}</p></div>
      </section></div>}
    {free.length > 0 && <div className="row"><select aria-label="Thêm mạng WiFi" value="" onChange={(e) => add([e.target.value])}>
      <option value="" disabled>{picked.length ? 'Thêm mạng WiFi…' : 'Chọn mạng WiFi…'}</option>{free.map(([x, name]) => <option key={x} value={x}>{name}</option>)}</select>
      {free.length > 1 && <button type="button" className="link nowrap" onClick={() => add(free.map(([x]) => x))}>Chọn tất cả</button>}</div>}
  </div>;
}

/** Xem từ phía mạng WiFi: chiến dịch nào đang chạy ở đây, bấm để sửa ở chính chiến dịch đó. */
export function NetworkCampaigns({ network, write }: { network: Row; write: boolean }) {
  const { data, error } = useLoad<{ data: Row[] }>(`/networks/${network.id}/campaigns`);
  if (error) return <div className="form"><Notice kind="error">{error}</Notice></div>;
  if (!data) return <p className="form muted">Đang tải…</p>;
  return <div className="form"><div className="contents">
    {!data.data.length && <p className="muted">Chưa có chiến dịch nào chạy ở mạng này. Khách thấy trang kết nối mặc định.</p>}
    {data.data.map((c) => <section key={c.id} aria-label={c.name}><header><div><span className="strong">{c.name}</span> <Tag kind={STATES[c.state]![0]}>{STATES[c.state]![1]}</Tag>
      <small>{planText(c.plan) || `${fmtDate(c.starts_on)} đến ${fmtDate(c.ends_on)}`}</small>{c.plan && <Progress plan={c.plan} />}</div>
      {write && <Link className="nowrap" to={`/campaigns?edit=${c.id}`}>Sửa chiến dịch</Link>}</header></section>)}
    {write && <Link to={`/campaigns?network=${network.id}`}>Tạo chiến dịch cho mạng này</Link>}
  </div></div>;
}
