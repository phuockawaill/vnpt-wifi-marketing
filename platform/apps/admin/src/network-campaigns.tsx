import { useEffect, useState } from 'react';
import { api, Row } from './api';
import { Days, DAYS, Hours } from './contents';
import { STATES } from './marketing';
import { Copy, controls, saveText } from './pages';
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
const plain = { attached: false, off: false, starts_at: null, ends_at: null, weekdays: [1, 2, 3, 4, 5, 6, 7], day_parts: [], goal_type: 'time', goal_value: 0, on_goal: 'stop' };
const custom = (p: Row) => !!(p.off || p.attached || p.starts_at || p.ends_at || p.weekdays.length < 7 || p.day_parts.length || p.goal_type !== 'time');
export const plansFrom = (choices: Row[]): Row[] => choices.filter((c) => c.plan).map(({ id, plan: { network_id: _, done: _d, ...plan } }) => ({ ...plan, campaign_id: id }));
/** Dòng không đặt gì thì không gửi, để chiến dịch theo đúng lịch chung của nó. */
export const plansToSave = (list: Row[]) => list.filter(custom).map((p) => ({ ...p, goal_value: p.goal_type === 'time' ? 0 : Number(p.goal_value) || 0 }));

const moment = (v: string) => `${v.slice(11)} ngày ${fmtDate(v.slice(0, 10))}`;
const planText = (p?: Row) => p && [
  p.starts_at && `từ ${moment(p.starts_at)}`, p.ends_at && `đến ${moment(p.ends_at)}`, p.day_parts.map((x: Row) => `${x.from} đến ${x.to}`).join(', '),
  p.weekdays.length < 7 && p.weekdays.map((d: number) => DAYS[d - 1]).join(', '),
].filter(Boolean).join(', ');

export function Plans({ value, set, choices }: { value: Row[]; set: (v: Row[]) => void; choices: Row[] }) {
  const [open, setOpen] = useState('');
  const of = (id: string) => value.find((p) => p.campaign_id === id);
  const [all, setAll] = useState(false);
  const here = choices.filter((c) => c.by_target || of(c.id));
  const free = choices.filter((c) => !here.includes(c));
  // Bản nháp và chiến dịch tạm dừng không có gì riêng ở đây thì thu gọn, để thấy ngay những chiến dịch đang chạy.
  const live = (c: Row) => ['running', 'scheduled'].includes(c.state) || !!of(c.id);
  const idle = here.filter((c) => !live(c));
  const shown = [...here.filter(live), ...(all ? idle : [])];
  const put = (id: string, o: Row) => set(of(id) ? value.map((p) => (p.campaign_id === id ? { ...p, ...o } : p)) : [...value, { ...plain, campaign_id: id, ...o }]);
  return <div className="contents">
    {!shown.length && <p className="muted">Chưa có chiến dịch nào đang chạy ở mạng này. Khách thấy trang kết nối mặc định.</p>}
    {shown.map((c) => {
      const p: Row = of(c.id) ?? plain;
      const goal = p.goal_type !== 'time' && !p.off;
      const done = c.plan?.goal_type === p.goal_type ? c.plan.done : 0;
      const on = open === c.id && !p.off;
      return <section key={c.id} aria-label={c.name} className={p.off ? 'is-off' : ''}>
        <header><div><span className="strong">{c.name}</span> <Tag kind={p.off ? '' : STATES[c.state]![0]}>{p.off ? 'Tắt ở mạng này' : STATES[c.state]![1]}</Tag>
          <small>{p.off ? 'Vẫn chạy ở các nơi khác.' : planText(p) || `Theo lịch của chiến dịch, ${fmtDate(c.starts_on)} đến ${fmtDate(c.ends_on)}`}</small>
          {goal && p.goal_value > 0 && <div className="kpi"><span>{num(done)} / {num(Number(p.goal_value))} {GOALS[p.goal_type]!.unit}{done >= p.goal_value ? (p.on_goal === 'stop' ? ', đã dừng' : ', đã đạt') : ''}</span><i><b style={{ width: `${Math.min(100, (done / p.goal_value) * 100)}%` }} /></i></div>}</div>
          {!p.off && <button type="button" className="link nowrap" aria-expanded={on} onClick={() => setOpen(on ? '' : c.id)}>{on ? 'Xong' : 'Hẹn giờ, mục tiêu'}</button>}
          {c.by_target ? <button type="button" className="link nowrap" onClick={() => put(c.id, { off: !p.off })}>{p.off ? 'Bật' : 'Tắt'}</button>
            : <button type="button" className="icon" aria-label={`Bỏ ${c.name}`} onClick={() => set(value.filter((x) => x.campaign_id !== c.id))}>✕</button>}</header>
        {on && <div className="plan">
          <div className="dates"><label>Bắt đầu<input type="datetime-local" value={p.starts_at ?? ''} onChange={(e) => put(c.id, { starts_at: e.target.value || null })} /></label>
            <label>Kết thúc<input type="datetime-local" value={p.ends_at ?? ''} onChange={(e) => put(c.id, { ends_at: e.target.value || null })} /></label></div>
          <div><span className="label">Khung giờ mỗi ngày</span><Hours value={p.day_parts} set={(day_parts) => put(c.id, { day_parts })} /></div>
          <div><span className="label">Ngày trong tuần</span><Days value={p.weekdays} set={(weekdays) => put(c.id, { weekdays })} /></div>
          <div className="dates"><label>Mục tiêu<select value={p.goal_type} onChange={(e) => put(c.id, { goal_type: e.target.value })}>{Object.entries(GOALS).map(([k, g]) => <option key={k} value={k}>{g.name}</option>)}</select></label>
            {goal && <><label>Số cần đạt<input type="number" min={1} value={p.goal_value || ''} onChange={(e) => put(c.id, { goal_value: Number(e.target.value) })} /></label>
              <label>Khi đạt<select value={p.on_goal} onChange={(e) => put(c.id, { on_goal: e.target.value })}><option value="stop">Dừng ở mạng này</option><option value="report">Vẫn chạy, chỉ báo</option></select></label></>}</div>
          <p className="help">Để trống phần nào thì theo chiến dịch ({fmtDate(c.starts_on)} đến {fmtDate(c.ends_on)}).{goal && ' Mục tiêu đếm từ lúc bắt đầu, hoặc từ lúc gắn vào mạng.'}</p></div>}
      </section>;
    })}
    {idle.length > 0 && !all && <button type="button" className="link" onClick={() => setAll(true)}>Hiện {num(idle.length)} chiến dịch còn nháp, tạm dừng hoặc đã xong</button>}
    {free.length > 0 && <select aria-label="Thêm chiến dịch" value="" onChange={(e) => { put(e.target.value, { attached: true }); setOpen(e.target.value); }}>
      <option value="" disabled>Thêm chiến dịch có sẵn…</option>{free.map((c) => <option key={c.id} value={c.id}>{c.name} ({STATES[c.state]![1].toLowerCase()})</option>)}</select>}
  </div>;
}
