// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { useState } from 'react';
import { api, Row } from './api';
import { can, useLoad, User } from './pages';
import { messageOf, Notice, num, Page, Tag } from './ui';

interface Step { level: 'ok' | 'warn' | 'bad'; name: string; text: string }
interface Network { id: string; name: string; vendor: string; steps: Step[] }
const LABEL = { ok: 'Đạt', warn: 'Cần xem', bad: 'Chưa đạt' };
const worst = (list: Step[]) => (list.some((s) => s.level === 'bad') ? 'bad' : list.some((s) => s.level === 'warn') ? 'warn' : 'ok');
const WHOLE = { ok: 'Sẵn sàng', warn: 'Còn việc cần xem', bad: 'Chưa sẵn sàng' };

export const Steps = ({ list }: { list: Step[] }) => <ul className="feed checks">{list.map((s) => <li key={s.name + s.text}><div><span className="strong">{s.name}</span><small>{s.text}</small></div><Tag kind={s.level}>{LABEL[s.level]}</Tag></li>)}</ul>;

/** Những gì còn thiếu trước khi cho khách thật dùng, của máy chủ và của từng mạng WiFi. */
export function Readiness({ me }: { me: User }) {
  const { data, error, reload } = useLoad<{ server: Step[]; networks: Network[] }>('/readiness');
  const [open, setOpen] = useState('');
  const list = data?.networks ?? [];
  const of = (k: Step['level']) => list.filter((n) => worst(n.steps) === k).length;
  return (
    <Page title="Sẵn sàng vận hành" intro="Những gì đã đạt và còn thiếu trước khi cho khách thật dùng." actions={<button className="quiet" onClick={reload}>Kiểm tra lại</button>}>
      {error && <Notice kind="error">{error}</Notice>}
      {!data && !error && <p className="muted">Đang tải…</p>}
      {data && <>
        <dl className="stats three">
          <div><dt>Mạng sẵn sàng</dt><dd>{num(of('ok'))}</dd></div>
          <div><dt>Mạng còn việc cần xem</dt><dd>{num(of('warn'))}</dd></div>
          <div><dt>Mạng chưa sẵn sàng</dt><dd>{num(of('bad'))}</dd></div>
        </dl>
        <div className="ready">
          <section className="chart"><h2>Máy chủ</h2><Steps list={data.server} /></section>
          <section className="chart"><h2>Wifi Network</h2>
            {!list.length && <p className="muted">Chưa có Wifi Network nào.</p>}
            {list.map((n) => { const w = worst(n.steps), on = open === n.id; return (
              <div key={n.id} className="net">
                <button type="button" className="net-head" aria-expanded={on} onClick={() => setOpen(on ? '' : n.id)}><span><span className="strong">{n.name}</span><small>{n.vendor}</small></span><Tag kind={w}>{WHOLE[w]}</Tag></button>
                {on && <div className="net-body"><Steps list={n.steps} />{can(me, 'network:write') && <DryRun id={n.id} />}</div>}
              </div>); })}
          </section>
        </div>
      </>}
    </Page>
  );
}

function DryRun({ id }: { id: string }) {
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = () => {
    setBusy(true);
    setError('');
    api<{ steps: Step[] }>('POST', `/networks/${id}/dry-run`).then((r) => setSteps(r.steps), (e) => setError(messageOf(e))).finally(() => setBusy(false));
  };
  return <div className="dry">
    <div className="buttons"><button type="button" disabled={busy} onClick={run}>{busy ? 'Đang chạy thử…' : 'Chạy thử như một khách'}</button><small>Không ghi vào báo cáo, không mở mạng cho ai.</small></div>
    {error && <Notice kind="error">{error}</Notice>}
    {steps && <Steps list={steps} />}
  </div>;
}
