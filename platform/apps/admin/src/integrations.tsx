// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { useState } from 'react';
import { api, Row } from './api';
import { alertError, can, Copy, User } from './pages';
import { Confirm, Dialog, Field, fmtTime, Form, List, Notice, num, Page, Tag, useList } from './ui';

const SCOPES: Record<string, string> = {
  'report:read': 'Xem báo cáo', 'campaign:read': 'Xem chiến dịch', 'location:read': 'Xem địa điểm và AP', 'guest:read': 'Xem danh sách khách (số điện thoại, email bị che)',
  'voucher:read': 'Xem voucher', 'voucher:write': 'Tạo và thu hồi voucher',
};
const EVENTS: Record<string, string> = { 'guest.consented': 'Khách chia sẻ thông tin', 'voucher.used': 'Voucher được dùng', 'campaign.capped': 'Chiến dịch đạt KPI', ping: 'Tin thử' };
const PATHS: [string, string, string][] = [
  ['GET', '/reports/overview?from=2026-12-01&to=2026-12-31', 'Số liệu tổng quan'], ['GET', '/campaigns', 'Chiến dịch'], ['GET', '/locations', 'Địa điểm'], ['GET', '/access-points', 'AP'],
  ['GET', '/guests', 'Khách'], ['GET', '/voucher-batches', 'Lô voucher'], ['GET', '/vouchers?batch_id=…', 'Mã trong một lô'], ['POST', '/voucher-batches', 'Tạo lô voucher'], ['POST', '/vouchers/{id}/revoke', 'Thu hồi một mã'],
];
const checks = (name: string, label: string, all: Record<string, string>): Field => ({
  name, label, type: 'custom', render: (v: string[] = [], set) => <div className="checks">{Object.entries(all).map(([k, t]) =>
    <label key={k}><input type="checkbox" checked={v.includes(k)} onChange={(e) => set(e.target.checked ? [...v, k] : v.filter((x) => x !== k))} /> {t}</label>)}</div>,
});
const { ping: _, ...CHOOSABLE } = EVENTS;

export function Integrations({ me }: { me: User }) {
  const keys = useList('/api-keys'), hooks = useList('/webhooks');
  const [addKey, setAddKey] = useState(false);
  const [edit, setEdit] = useState<Row | null>(null);
  const [once, setOnce] = useState<{ title: string; text: string; value: string } | null>(null);
  const [revoke, setRevoke] = useState<Row | null>(null);
  const [remove, setRemove] = useState<Row | null>(null);
  const [log, setLog] = useState<Row | null>(null);
  const [help, setHelp] = useState(false);
  return (
    <Page title="Kết nối phần mềm" intro="Cho phần mềm bán hàng, chăm sóc khách hàng của bạn lấy dữ liệu hoặc nhận tin từ hệ thống WiFi." actions={<button className="quiet" onClick={() => setHelp(true)}>Hướng dẫn cho lập trình viên</button>}>
      <section className="block"><header className="page"><div><h2>Khóa API</h2><p>Phần mềm khác dùng khóa này để lấy dữ liệu, trong đúng các quyền bạn chọn.</p></div><div className="buttons"><button onClick={() => setAddKey(true)}>Tạo khóa</button></div></header>
        <List list={keys} empty="Chưa có khóa nào." columns={[
          { label: 'Tên', cell: (k) => <><span className="strong">{k.name}</span><small className="mono">wm_…{k.hint}</small></> },
          { label: 'Quyền', cell: (k) => k.scopes.map((s: string) => SCOPES[s]).join(', ') },
          { label: 'Dùng gần nhất', cell: (k) => fmtTime(k.last_used_at) || 'Chưa dùng' },
        ]} actions={(k) => <button className="link" onClick={() => setRevoke(k)}>Thu hồi</button>} /></section>
      <section className="block"><header className="page"><div><h2>Webhook</h2><p>Hệ thống tự gửi tin tới địa chỉ của bạn ngay khi có sự kiện.</p></div><div className="buttons"><button onClick={() => setEdit({ url: '', events: Object.keys(CHOOSABLE) })}>Thêm webhook</button></div></header>
        <List list={hooks} empty="Chưa có webhook nào." columns={[
          { label: 'Địa chỉ', cell: (w) => <><span className="strong break">{w.url}</span><small>{w.events.map((e: string) => EVENTS[e]).join(', ')}</small></> },
          { label: 'Trạng thái', cell: (w) => <>{!w.enabled ? <Tag>Đang tắt</Tag> : !w.last_at ? <Tag>Chưa gửi tin nào</Tag> : w.last_ok ? <Tag kind="ok">Gửi được</Tag> : <Tag kind="bad">Gửi lỗi</Tag>}{w.enabled && w.waiting > 0 && <small>{num(w.waiting)} tin đang chờ</small>}</> },
        ]} actions={(w) => <><button className="link" onClick={() => setLog(w)}>Lịch sử gửi</button><button className="link" onClick={() => setEdit(w)}>Sửa</button><button className="link" onClick={() => setRemove(w)}>Xóa</button></>} /></section>

      {addKey && <Dialog title="Tạo khóa API" onClose={() => setAddKey(false)}><Form initial={{ scopes: [] }} submitLabel="Tạo" onCancel={() => setAddKey(false)} fields={[
        { name: 'name', label: 'Tên', required: true, help: 'Đặt theo phần mềm sẽ dùng khóa này, mỗi phần mềm một khóa.' }, checks('scopes', 'Quyền', Object.fromEntries(Object.entries(SCOPES).filter(([s]) => can(me, s)))),
      ]} submit={(v) => api('POST', '/api-keys', v).then((k) => { setAddKey(false); keys.reload(); setOnce({ title: 'Khóa API mới', text: 'Hãy chép khóa này ngay. Đóng hộp này rồi thì không xem lại được, chỉ có thể tạo khóa khác.', value: k.key }); })} /></Dialog>}
      {edit && <Dialog title={edit.id ? 'Sửa webhook' : 'Thêm webhook'} onClose={() => setEdit(null)}><Form initial={{ ...edit, enabled: edit.enabled === false ? '0' : '1' }} onCancel={() => setEdit(null)} fields={[
        { name: 'url', label: 'Địa chỉ nhận tin', required: true, help: 'Bắt đầu bằng https:// và mở được từ Internet.' }, checks('events', 'Gửi tin khi', CHOOSABLE),
        ...(edit.id ? [{ name: 'enabled', label: 'Trạng thái', type: 'select' as const, required: true, options: [{ value: '1', label: 'Bật' }, { value: '0', label: 'Tắt' }] }] : []),
      ]} submit={({ url, events, enabled }) => (edit.id ? api('PATCH', `/webhooks/${edit.id}`, { url, events, enabled: enabled === '1' }) : api('POST', '/webhooks', { url, events })).then((w) => {
        setEdit(null); hooks.reload();
        if (w.secret) setOnce({ title: 'Khóa ký của webhook', text: 'Bên nhận dùng khóa này để kiểm tra tin đúng là do hệ thống gửi. Hãy chép ngay, đóng hộp này rồi thì không xem lại được.', value: w.secret });
      })} /></Dialog>}
      {once && <Dialog title={once.title} onClose={() => setOnce(null)}><div className="form"><Notice kind="warn">{once.text}</Notice><Copy text={once.value} /><footer><button onClick={() => setOnce(null)}>Tôi đã chép</button></footer></div></Dialog>}
      {revoke && <Confirm title="Thu hồi khóa API" action="Thu hồi" text={`Phần mềm đang dùng khóa "${revoke.name}" sẽ ngừng lấy được dữ liệu ngay.`} onClose={() => setRevoke(null)} run={() => api('POST', `/api-keys/${revoke.id}/revoke`).then(() => { setRevoke(null); keys.reload(); })} />}
      {remove && <Confirm title="Xóa webhook" action="Xóa" text={`Ngừng gửi tin tới ${remove.url} và xóa lịch sử gửi?`} onClose={() => setRemove(null)} run={() => api('DELETE', `/webhooks/${remove.id}`).then(() => { setRemove(null); hooks.reload(); })} />}
      {log && <Dialog title="Lịch sử gửi" onClose={() => { setLog(null); hooks.reload(); }} wide><Deliveries hook={log} /></Dialog>}
      {help && <Dialog title="Hướng dẫn cho lập trình viên" onClose={() => setHelp(false)} wide><div className="form">
        <h3>Gọi API</h3><p>Gửi khóa trong header <code>X-API-Key</code>. Danh sách trả về <code>data</code> và <code>next_cursor</code>; gửi lại <code>?cursor=</code> để lấy trang sau. Tối đa 600 lần gọi mỗi phút.</p>
        <Copy text={`curl -H "X-API-Key: wm_..." ${location.origin}/api/v1/campaigns`} />
        <div className="table"><table><thead><tr><th>Đường dẫn</th><th>Nội dung</th></tr></thead><tbody>{PATHS.map(([m, p, t]) => <tr key={m + p}><td className="mono">{m} /api/v1{p}</td><td>{t}</td></tr>)}</tbody></table></div>
        <h3>Nhận webhook</h3><p>Mỗi tin là một yêu cầu POST dạng JSON. Trả về mã 2xx trong 10 giây là đã nhận; nếu không, hệ thống gửi lại thêm 5 lần trong khoảng 15 giờ. Một tin có thể tới hai lần, hãy bỏ tin trùng <code>id</code>.</p>
        <Copy text={'{"id":"…","event":"voucher.used","created_at":"2026-12-23T03:00:00.000Z","data":{"voucher_id":"…","code":"ABCD2345","batch_id":"…","location_id":"…","device_number":1}}'} />
        <p>Header <code>X-Signature</code> là <code>sha256=</code> cộng với HMAC-SHA256 (dạng hex) của nguyên nội dung tin, tính bằng khóa ký. Hãy so khớp trước khi dùng dữ liệu. Tin không chứa tên, số điện thoại hay email của khách.</p></div></Dialog>}
    </Page>
  );
}
function Deliveries({ hook }: { hook: Row }) {
  const list = useList(`/webhooks/${hook.id}/deliveries`);
  const [sent, setSent] = useState(false);
  const send = () => api('POST', `/webhooks/${hook.id}/test`).then(() => { setSent(true); setTimeout(list.reload, 6000); }, alertError);
  return <div className="form"><div className="row"><p className="muted">50 tin gần nhất, giữ trong 30 ngày.</p><div className="buttons"><button className="quiet" onClick={list.reload}>Tải lại</button>{hook.enabled && <button className="quiet" onClick={send}>Gửi tin thử</button>}</div></div>
    {sent && <Notice>Tin thử được gửi trong vài giây, danh sách sẽ tự tải lại.</Notice>}
    <List list={list} empty="Chưa có tin nào." columns={[
      { label: 'Lúc', cell: (d) => fmtTime(d.created_at) }, { label: 'Sự kiện', cell: (d) => EVENTS[d.event] },
      { label: 'Kết quả', cell: (d) => d.delivered_at ? <Tag kind="ok">Đã nhận</Tag> : d.next_try_at ? <Tag kind="warn">{d.attempts ? 'Sẽ gửi lại' : 'Đang chờ'}</Tag> : <Tag kind="bad">Đã thôi gửi</Tag> },
      { label: 'Trả lời', cell: (d) => <>{d.result}{d.attempts > 0 && !d.delivered_at && d.next_try_at && <small>Lần sau: {fmtTime(d.next_try_at)}</small>}</> }, { label: 'Số lần', right: true, cell: (d) => d.attempts },
    ]} /></div>;
}
