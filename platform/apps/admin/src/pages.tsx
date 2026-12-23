import { useEffect, useState } from 'react';
import { api, download, Row } from './api';
import { Column, Confirm, Dialog, Field, fmtDate, fmtTime, Form, List, messageOf, More, Notice, num, Page, Tag, useList } from './ui';

export interface User { id: string; full_name: string; role: string; platform: boolean; permissions: string[]; tenant_id: string | null; tenant_name: string | null; email: string }
type Props = { me: User };
export const can = (me: User, p: string) => me.permissions.includes(p);
export const ROLES: Record<string, string> = { super_admin: 'Quản trị hệ thống', tenant_admin: 'Quản trị đơn vị', location_owner: 'Chủ địa điểm', brand: 'Nhà quảng cáo' };

export function useLoad<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [turn, setTurn] = useState(0);
  useEffect(() => { api<T>('GET', path).then(setData, (e) => setError(messageOf(e))); }, [path, turn]);
  return { data, error, reload: () => setTurn((n) => n + 1) };
}

// ---- Tenant và license (Super Admin)
const LICENSE = { none: ['bad', 'Chưa cấp'], active: ['ok', 'Còn hạn'], grace: ['warn', 'Đang ân hạn'], expired: ['bad', 'Hết hạn'] } as const;
const tenantFields = (creating: boolean): Field[] => [
  { name: 'name', label: 'Tên đơn vị', required: true },
  ...(creating ? [{ name: 'code', label: 'Mã', required: true, help: 'Chữ thường không dấu, số, gạch ngang. Ví dụ: vnpt-daklak. Không đổi được về sau.' }] : []),
  { name: 'contact_name', label: 'Người đầu mối', half: true },
  { name: 'contact_phone', label: 'Điện thoại', half: true },
  { name: 'contact_email', label: 'Email', type: 'email', help: 'Nhận thư nhắc khi license sắp hết hạn.' },
  { name: 'timezone', label: 'Múi giờ', required: true, half: true },
  { name: 'locale', label: 'Ngôn ngữ', type: 'select', required: true, half: true, options: [{ value: 'vi', label: 'Tiếng Việt' }, { value: 'en', label: 'English' }] },
  ...(creating ? [] : [{ name: 'status', label: 'Trạng thái', type: 'select' as const, required: true, options: [{ value: 'active', label: 'Hoạt động' }, { value: 'suspended', label: 'Tạm ngưng: người dùng của đơn vị không đăng nhập được' }] }]),
];
export function Tenants({ onChoose, onChanged }: { onChoose: (id: string) => void; onChanged: () => void }) {
  const list = useList('/tenants');
  const [edit, setEdit] = useState<Row | null>(null);
  const [license, setLicense] = useState<Row | null>(null);
  const done = () => { setEdit(null); setLicense(null); list.reload(); onChanged(); };
  const today = new Date().toISOString().slice(0, 10);
  return (
    <Page title="Đơn vị và license" intro="Mỗi đơn vị có dữ liệu riêng, tách biệt với đơn vị khác." actions={<button onClick={() => setEdit({ timezone: 'Asia/Ho_Chi_Minh', locale: 'vi' })}>Thêm đơn vị</button>}>
      <List list={list} search="Tìm theo tên hoặc mã" empty="Chưa có đơn vị nào. Thêm đơn vị đầu tiên, rồi cấp license để đơn vị đó khai báo được AP."
        columns={[
          { label: 'Tên', cell: (t) => <><span className="strong">{t.name}</span><small>{t.code}</small></> },
          { label: 'Đầu mối', cell: (t) => <>{t.contact_name}<small>{t.contact_phone}</small></> },
          { label: 'AP đã dùng', right: true, cell: (t) => t.max_aps === null ? <Tag kind="bad">Chưa có license</Tag> : `${num(t.used_aps)} / ${num(t.max_aps)}` },
          { label: 'Hết hạn', cell: (t) => fmtDate(t.expires_on) },
          { label: 'Trạng thái', cell: (t) => t.status === 'active' ? <Tag kind="ok">Hoạt động</Tag> : <Tag kind="bad">Tạm ngưng</Tag> },
        ]}
        actions={(t) => <><button className="link" onClick={() => onChoose(t.id)}>Vào làm việc</button><More label={t.name} items={[['Cấp license', () => setLicense(t)], ['Sửa thông tin', () => setEdit(t)]]} /></>} />
      {edit && <Dialog title={edit.id ? 'Sửa đơn vị' : 'Thêm đơn vị'} onClose={() => setEdit(null)}>
        <Form fields={tenantFields(!edit.id)} initial={edit} onCancel={() => setEdit(null)} submit={(v) => api(edit.id ? 'PATCH' : 'POST', `/tenants${edit.id ? `/${edit.id}` : ''}`, v).then(done)} /></Dialog>}
      {license && <Dialog title={`License của ${license.name}`} onClose={() => setLicense(null)}>
        <Form fields={[{ name: 'max_aps', label: 'Số AP tối đa', type: 'number', required: true }, { name: 'starts_on', label: 'Từ ngày', type: 'date', required: true, half: true }, { name: 'expires_on', label: 'Hết hạn', type: 'date', required: true, half: true, help: 'Sau ngày này có 15 ngày ân hạn. Khách vẫn vào được Internet.' }]}
          initial={{ max_aps: license.max_aps ?? 50, starts_on: today, expires_on: license.expires_on ?? `${Number(today.slice(0, 4)) + 1}${today.slice(4)}` }}
          onCancel={() => setLicense(null)} submit={(v) => api('PUT', `/tenants/${license.id}/license`, v).then(done)} /></Dialog>}
    </Page>
  );
}

export function LicenseBanner() {
  const { data } = useLoad<{ license: Row | null }>('/license');
  if (!data) return null;
  const l = data.license;
  if (!l) return <Notice kind="warn">Đơn vị chưa được cấp license nên chưa thêm được AP.</Notice>;
  if (l.state === 'active' && l.days_left > 30) return null;
  return <Notice kind="warn">{l.state === 'active' ? `License còn ${l.days_left} ngày, hết hạn ${fmtDate(l.expires_on)}.` : `License đã hết hạn ngày ${fmtDate(l.expires_on)}. Khách vẫn vào được Internet.`}</Notice>;
}
export function LicenseSummary() {
  const { data } = useLoad<{ license: Row | null }>('/license');
  const l = data?.license;
  if (!l) return null;
  const [kind, text] = LICENSE[l.state as keyof typeof LICENSE];
  return <p className="muted">License: đang dùng {num(l.used_aps)} trên {num(l.max_aps)} AP, hết hạn {fmtDate(l.expires_on)} <Tag kind={kind}>{text}</Tag></p>;
}

// ---- Người dùng
export function Users({ me }: Props) {
  const list = useList('/users');
  const [edit, setEdit] = useState<Row | null>(null);
  const [password, setPassword] = useState<Row | null>(null);
  const [off, setOff] = useState<Row | null>(null);
  const platform = me.role === 'super_admin';
  const roles = platform ? ['super_admin'] : ['tenant_admin', 'location_owner', 'brand'];
  const done = () => { setEdit(null); setPassword(null); list.reload(); };
  const pass: Field = { name: 'password', label: 'Mật khẩu', type: 'password', required: true, help: 'Ít nhất 10 ký tự, có chữ và số.' };
  const fields = (creating: boolean): Field[] => [
    { name: 'full_name', label: 'Họ tên', required: true },
    ...(creating ? [{ name: 'username', label: 'Tên đăng nhập', required: true }] : []),
    { name: 'email', label: 'Email', type: 'email', required: true, half: true, help: 'Dùng để nhận liên kết đặt lại mật khẩu.' },
    { name: 'phone', label: 'Điện thoại', half: true },
    { name: 'role', label: 'Vai trò', type: 'select', required: true, options: roles.map((r) => ({ value: r, label: ROLES[r]! })) },
    creating ? pass : { name: 'status', label: 'Trạng thái', type: 'select', required: true, options: [{ value: 'active', label: 'Hoạt động' }, { value: 'locked', label: 'Khóa: đăng xuất ngay và không đăng nhập được' }] },
    ...(creating || platform ? [] : [{ name: 'report_every', label: 'Gửi báo cáo qua email', type: 'select' as const, required: true, options: REPORT_EVERY, help: 'Người này nhận phần số liệu mà họ xem được khi đăng nhập.' }]),
  ];
  return (
    <Page title={platform ? 'Quản trị viên hệ thống' : 'Người dùng'} intro={platform ? 'Người quản lý mọi đơn vị thuê. Người dùng của từng đơn vị nằm trong khu Vận hành đơn vị.' : 'Chủ địa điểm chỉ xem được địa điểm được gán cho mình.'}
      actions={<button onClick={() => setEdit({ role: roles[0] })}>{platform ? 'Thêm quản trị viên' : 'Thêm người dùng'}</button>}>
      <List list={list} search="Tìm theo tên, email" empty="Chưa có người dùng nào."
        columns={[
          { label: 'Họ tên', cell: (u) => <><span className="strong">{u.full_name}</span><small>{u.username}</small></> },
          { label: 'Email', cell: (u) => u.email },
          { label: 'Vai trò', cell: (u) => ROLES[u.role] },
          { label: 'Trạng thái', cell: (u) => <>{u.status === 'locked' ? <Tag kind="bad">Đã khóa</Tag> : u.paused ? <Tag kind="warn">Tạm khóa 15 phút</Tag> : <Tag kind="ok">Hoạt động</Tag>}{u.totp_on && <small>Có hai lớp</small>}</> },
          { label: 'Đăng nhập gần nhất', cell: (u) => fmtTime(u.last_login_at) || 'Chưa đăng nhập' },
        ]}
        actions={(u) => <><button className="link" onClick={() => setEdit(u)}>Sửa</button><More label={u.full_name} items={[u.id !== me.id && ['Đặt mật khẩu', () => setPassword(u)], u.id !== me.id && u.totp_on && ['Tắt hai lớp', () => setOff(u)]]} /></>} />
      {edit && <Dialog title={edit.id ? 'Sửa người dùng' : 'Thêm người dùng'} onClose={() => setEdit(null)}>
        <Form fields={fields(!edit.id)} initial={{ ...edit, report_every: edit.report_every || 'off' }} onCancel={() => setEdit(null)} submit={(v) => api(edit.id ? 'PATCH' : 'POST', `/users${edit.id ? `/${edit.id}` : ''}`, { ...v, report_every: v.report_every === 'off' ? '' : v.report_every }).then(done)} /></Dialog>}
      {password && <Dialog title={`Đặt mật khẩu cho ${password.full_name}`} onClose={() => setPassword(null)}>
        <Form fields={[{ ...pass, help: 'Người dùng sẽ bị đăng xuất khỏi mọi thiết bị.' }]} initial={{}} onCancel={() => setPassword(null)} submit={(v) => api('POST', `/users/${password.id}/password`, v).then(done)} /></Dialog>}
      {off && <Confirm title="Tắt đăng nhập hai lớp" action="Tắt hai lớp" text={`Chỉ tắt khi ${off.full_name} mất điện thoại và bạn chắc chắn đúng là người đó. Lần đăng nhập sau chỉ cần mật khẩu, mọi thiết bị đang dùng bị đăng xuất.`} run={() => api('POST', `/users/${off.id}/two-factor/disable`).then(() => { setOff(null); list.reload(); })} onClose={() => setOff(null)} />}
    </Page>
  );
}

/** Giá trị rỗng của ô chọn bắt buộc là "chưa chọn", nên "không gửi" có mã riêng khi hiện và đổi lại khi lưu. */
export const REPORT_EVERY = [{ value: 'off', label: 'Không gửi' }, { value: 'week', label: 'Hàng tuần, sáng thứ Hai' }, { value: 'month', label: 'Hàng tháng, sáng ngày 1' }, { value: 'both', label: 'Cả tuần và tháng' }];

// ---- Wifi Network
const sessionFields = (prefix: string, overrides: boolean): Field[] => [
  { name: `${prefix}.duration_min`, label: 'Thời gian mỗi phiên', type: 'number', unit: 'phút', half: true, required: !overrides, section: overrides ? 'Ghi đè tham số phiên' : 'Phiên của khách', help: overrides ? 'Để trống = theo Wifi Network.' : undefined },
  { name: `${prefix}.quota_mb`, label: 'Dung lượng', type: 'number', unit: 'MB', half: true, required: !overrides, help: '0 = không giới hạn.' },
  { name: `${prefix}.down_kbps`, label: 'Tốc độ tải xuống', type: 'number', unit: 'kbps', half: true, required: !overrides, help: '0 = không giới hạn.' },
  { name: `${prefix}.up_kbps`, label: 'Tốc độ tải lên', type: 'number', unit: 'kbps', half: true, required: !overrides, help: '0 = không giới hạn.' },
];
const landing: Field = { name: 'landing_url', label: 'Trang mở sau khi kết nối', help: 'Để trống thì khách quay lại trang đang mở dở.' };

const TESTED: Record<string, { kind: 'ok' | 'warn' | undefined; label: string }> = {
  device: { kind: 'ok', label: 'Đã chạy trên máy thật' }, partial: { kind: 'warn', label: 'Máy thật đã nhận cấu hình' }, simulated: { kind: undefined, label: 'Mới thử giả lập' },
};
const controls = (l: Row) => `Phần mềm đặt được ${[l.time && 'thời gian', l.speed && 'tốc độ', l.quota && 'dung lượng'].filter(Boolean).join(', ')}`;

/** Chọn hãng, thấy ngay hãng nào đã thử tới đâu và cần gì. */
function VendorPicker({ list, value, onPick }: { list: Row[]; value: string; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(!value);
  const shown = open ? list : list.filter((a) => a.id === value);
  return <><div className="vendors">{shown.map((a) => <label key={a.id} className={a.id === value ? 'on' : ''}>
    <input type="radio" name="vendor" checked={a.id === value} onChange={() => { onPick(a.id); setOpen(false); }} />
    <span><span className="strong">{a.name}</span><Tag kind={TESTED[a.tested]?.kind}>{TESTED[a.tested]?.label}</Tag>
      <small>{controls(a.limits)}.{a.can_list && ' Lấy được danh sách AP.'}{a.radius && (a.radius_on ? ' Dùng RADIUS.' : ' Cần RADIUS: máy chủ này chưa bật, chỉ khai báo trước được.')}</small></span></label>)}</div>
    {!open && <button type="button" className="link" onClick={() => setOpen(true)}>Chọn hãng khác</button>}</>;
}

/** Lấy AP từ thiết bị điều khiển và thêm vào một địa điểm. */
function DeviceImport({ network, onDone, onClose }: { network: Row; onDone: (message: string) => void; onClose: () => void }) {
  const { data, error } = useLoad<{ data: Row[] }>(`/networks/${network.id}/devices`);
  if (error) return <div className="form"><Notice kind="error">{error}</Notice></div>;
  if (!data) return <p className="form muted">Đang hỏi thiết bị…</p>;
  const free = data.data.filter((d) => !d.declared);
  if (!free.length) return <p className="form muted">{data.data.length ? `Thiết bị có ${num(data.data.length)} AP, tất cả đã được khai báo.` : 'Thiết bị chưa quản lý AP nào.'}</p>;
  const pick = (chosen: string[], set: (v: unknown) => void) => <div className="checks">
    <label><input type="checkbox" checked={chosen.length === free.length} onChange={(e) => set(e.target.checked ? free.map((d) => d.mac) : [])} /> Chọn tất cả {num(free.length)} AP chưa khai báo</label>
    {free.map((d) => <label key={d.mac}><input type="checkbox" checked={chosen.includes(d.mac)} onChange={(e) => set(e.target.checked ? [...chosen, d.mac] : chosen.filter((m) => m !== d.mac))} />
      <span>{d.name || d.mac} <span className="muted">{[d.model, d.mac, d.online === false && 'đang mất kết nối'].filter(Boolean).join(', ')}</span></span></label>)}</div>;
  return <Form initial={{ macs: free.map((d) => d.mac) }} submitLabel="Thêm vào địa điểm" onCancel={onClose}
    fields={[{ name: 'location_id', label: 'Địa điểm', type: 'picker', source: '/locations', labelFrom: 'location_name', required: true, filter: (l) => l.network_id === network.id, help: 'Mỗi lần thêm cho một địa điểm. Có nhiều địa điểm thì chọn từng nhóm AP.' },
      { name: 'macs', label: 'AP', type: 'custom', required: true, render: (v, set) => pick(v ?? [], set) }]}
    submit={(v) => api('POST', '/access-points/from-devices', { location_id: v.location_id, devices: free.filter((d) => v.macs.includes(d.mac)).map((d) => ({ mac: d.mac, name: d.name, model: d.model })) })
      .then((r) => onDone(`Đã thêm ${num(r.imported)} AP vào ${v.location_name}.`))} />;
}

export function Networks({ me }: Props) {
  const list = useList('/networks');
  const { data: adapters } = useLoad<{ data: Row[] }>('/adapters');
  const [edit, setEdit] = useState<Row | null>(null);
  const [guide, setGuide] = useState<Row | null>(null);
  const [remove, setRemove] = useState<Row | null>(null);
  const [importing, setImporting] = useState<Row | null>(null);
  const [note, setNote] = useState('');
  const [verify, setVerify] = useState<Record<string, { ok?: boolean; message: string }>>({});
  const write = can(me, 'network:write');
  const names = Object.fromEntries((adapters?.data ?? []).map((a) => [a.id, a.name]));
  const done = () => { setEdit(null); setRemove(null); list.reload(); };
  const test = async (n: Row) => {
    setVerify((v) => ({ ...v, [n.id]: { message: 'Đang kiểm tra…' } }));
    const r = await api<{ ok: boolean; message: string }>('POST', `/networks/${n.id}/verify`).catch((e) => ({ ok: false, message: messageOf(e) }));
    setVerify((v) => ({ ...v, [n.id]: r }));
  };
  const fields = (v: Row): Field[] => [
    { name: 'name', label: 'Tên', required: true },
    ...(edit?.id ? [] : [{ name: 'vendor', label: 'Hãng thiết bị', type: 'custom' as const, required: true, render: (x: string, set: (v: unknown) => void) => <VendorPicker list={adapters!.data} value={x} onPick={set} /> }]),
    ...((adapters!.data.find((a) => a.id === v.vendor)?.fields ?? []) as Row[]).filter((f) => !f.when || f.when.in.includes(v.config?.[f.when.key])).map((f): Field => ({
      name: `config.${f.key}`, label: f.label, required: f.required, options: f.options,
      type: f.secret ? 'password' : f.type === 'select' ? 'select' : 'text',
      help: f.secret && edit?.saved_secrets?.includes(f.key) ? 'Đã lưu. Để trống nếu không đổi.' : f.help,
    })),
    ...sessionFields('session_defaults', false), landing, { name: 'note', label: 'Ghi chú', type: 'textarea' },
  ];
  return (
    <Page title="Wifi Network" intro="Nhóm địa điểm dùng chung một thiết bị điều khiển và một cổng khách."
      actions={write && <button disabled={!adapters} onClick={() => setEdit({ vendor: '', session_defaults: { duration_min: 60, down_kbps: 0, up_kbps: 0, quota_mb: 0, returning_days: 0 } })}>Thêm Wifi Network</button>}>
      {note && <Notice kind="ok">{note}</Notice>}
      <List list={list} search="Tìm theo tên" empty="Chưa có Wifi Network nào. Thêm một mạng để bắt đầu khai báo địa điểm."
        columns={[
          { label: 'Tên', cell: (n) => <><span className="strong">{n.name}</span><small>{n.note}</small></> },
          { label: 'Hãng', cell: (n) => <>{names[n.vendor] ?? n.vendor}<small>{TESTED[n.tested]?.label}</small></> },
          { label: 'Mỗi phiên', right: true, cell: (n) => `${num(n.session_defaults.duration_min)} phút` },
          { label: 'Địa điểm', right: true, cell: (n) => num(n.location_count) },
          { label: 'Kết nối thiết bị', cell: (n) => { const r = verify[n.id]; const again = write && <button className="link" onClick={() => test(n)}>Kiểm tra</button>;
            if (r) return r.ok === undefined ? r.message : <div className="verdict"><Tag kind={r.ok ? 'ok' : 'bad'}>{r.ok ? 'Tốt' : 'Chưa được'}</Tag> {again}<small>{r.message}</small></div>;
            return n.down ? <div className="verdict"><Tag kind="bad">Mất kết nối</Tag> {again}<small>{n.check_message}. Kiểm tra gần nhất {fmtTime(n.checked_at)}</small></div> : n.checked_at && !n.check_failures ? <div className="verdict"><Tag kind="ok">Đang nối</Tag> {again}</div> : again; } },
        ]}
        actions={(n) => <><button className="link" onClick={() => api('GET', `/networks/${n.id}/setup-guide`).then((g) => setGuide({ ...g, name: n.name }), (e) => alertError(e))}>Hướng dẫn</button>
          {write && <><button className="link" onClick={() => setEdit(n)}>Sửa</button><More label={n.name} items={[n.can_list && ['Lấy AP từ thiết bị', () => setImporting(n)], ['Xóa', () => setRemove(n)]]} /></>}</>} />
      {edit && adapters && <Dialog title={edit.id ? 'Sửa Wifi Network' : 'Thêm Wifi Network'} onClose={() => setEdit(null)} wide={!edit.id}>
        <Form fields={fields} initial={edit} onCancel={() => setEdit(null)} submit={(v) => api(edit.id ? 'PATCH' : 'POST', `/networks${edit.id ? `/${edit.id}` : ''}`, v).then(done)} /></Dialog>}
      {guide && <Dialog title={`Cấu hình thiết bị cho ${guide.name}`} onClose={() => setGuide(null)} wide><div className="form guide">
        {guide.tested === 'simulated' && <Notice kind="warn">Cách nối này viết theo tài liệu của hãng và mới thử với thiết bị giả lập. Hãy thử trên một AP hoặc một SSID riêng trước khi dùng cho khách.</Notice>}
        <p className="muted">{controls(guide.limits)}{guide.limits.speed && guide.limits.quota ? '.' : '. Phần còn lại đặt trên thiết bị.'}</p>
        <h3>Địa chỉ cổng khách</h3><Copy text={guide.portal_url} />
        {guide.portal_ips?.length > 0 && <><h3>Địa chỉ IP của cổng khách</h3><Copy text={guide.portal_ips.join('\n')} /></>}
        {guide.radius && <><h3>Máy chủ RADIUS</h3>{guide.radius.on
          ? <Copy text={`Địa chỉ: ${guide.radius.host}\nCổng xác thực (UDP): ${guide.radius.auth_port}\nCổng accounting (UDP): ${guide.radius.acct_port}\nKhóa chung: ${guide.radius.secret}`} />
          : <Notice kind="warn">Máy chủ này chưa bật RADIUS nên khách chưa vào mạng được bằng cách này. Nơi chạy thử miễn phí chỉ cho HTTP; cần chạy phần mềm trên máy chủ riêng.</Notice>}</>}
        {guide.files.map((f: Row) => <div key={f.name}><h3>File {f.name}</h3><button type="button" className="quiet" onClick={() => saveText(f.name, f.content)}>Tải {f.name}</button></div>)}
        <h3>Tên miền cho phép trước khi đăng nhập</h3><Copy text={guide.walled_garden.join('\n')} />
        <h3>Các bước</h3><ol>{guide.steps.map((s: string) => <li key={s}>{s}</li>)}</ol></div></Dialog>}
      {importing && <Dialog title={`AP của ${importing.name}`} onClose={() => setImporting(null)} wide><DeviceImport network={importing} onClose={() => setImporting(null)} onDone={(m) => { setImporting(null); setNote(m); list.reload(); }} /></Dialog>}
      {remove && <Confirm title="Xóa Wifi Network" text={`Xóa "${remove.name}"? Cổng khách của mạng này sẽ ngừng hoạt động.`} action="Xóa" onClose={() => setRemove(null)} run={() => api('DELETE', `/networks/${remove.id}`).then(done)} />}
    </Page>
  );
}
function saveText(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/html' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const alertError = (e: unknown) => window.dispatchEvent(new CustomEvent('app-error', { detail: messageOf(e) }));
export function Copy({ text }: { text: string }) {
  const [ok, setOk] = useState(false);
  return <div className="copy"><pre>{text}</pre><button type="button" className="quiet" onClick={() => navigator.clipboard.writeText(text).then(() => setOk(true), () => alertError(new Error('Trình duyệt không cho sao chép. Hãy bôi đen rồi sao chép bằng tay.')))}>{ok ? 'Đã chép' : 'Sao chép'}</button></div>;
}

// ---- Địa điểm
export function Locations({ me }: Props) {
  const list = useList('/locations');
  const { data: categories } = useLoad<{ data: Row[] }>('/location-categories');
  const [edit, setEdit] = useState<Row | null>(null);
  const [remove, setRemove] = useState<Row | null>(null);
  const [ads, setAds] = useState<Row | null>(null);
  const write = can(me, 'location:write');
  const names = Object.fromEntries((categories?.data ?? []).map((c) => [c.id, c.name]));
  const done = () => { setEdit(null); setRemove(null); list.reload(); };
  const fields: Field[] = [
    { name: 'name', label: 'Tên địa điểm', required: true },
    { name: 'network_id', label: 'Wifi Network', type: 'picker', source: '/networks', labelFrom: 'network_name', required: true },
    { name: 'category', label: 'Loại địa điểm', type: 'select', required: true, half: true, options: (categories?.data ?? []).map((c) => ({ value: c.id, label: c.name })) },
    { name: 'owner_user_id', label: 'Chủ địa điểm', type: 'picker', source: '/users', labelFrom: 'owner_name', filter: (u) => u.role === 'location_owner', half: true },
    { name: 'province', label: 'Tỉnh, thành phố', half: true }, { name: 'ward', label: 'Xã, phường', half: true },
    { name: 'address', label: 'Địa chỉ' },
    { name: 'lat', label: 'Vĩ độ', type: 'number', half: true }, { name: 'lng', label: 'Kinh độ', type: 'number', half: true },
    landing, ...sessionFields('session_overrides', true),
  ];
  const save = (v: Row) => {
    const overrides = Object.fromEntries(Object.entries(v.session_overrides ?? {}).filter(([, x]) => x !== null && x !== ''));
    return api(v.id ? 'PATCH' : 'POST', `/locations${v.id ? `/${v.id}` : ''}`, { ...v, session_overrides: overrides }).then(done);
  };
  return (
    <Page title="Địa điểm" actions={write && <button onClick={() => setEdit({ category: 'other', session_overrides: {} })}>Thêm địa điểm</button>}>
      <List list={list} search="Tìm theo tên, địa chỉ, xã phường" empty={write ? 'Chưa có địa điểm nào. Cần có Wifi Network trước, rồi thêm địa điểm vào mạng đó.' : 'Bạn chưa được gán địa điểm nào.'}
        columns={[
          { label: 'Tên', cell: (l) => <><span className="strong">{l.name}</span><small>{[l.address, l.ward, l.province].filter(Boolean).join(', ')}</small></> },
          { label: 'Loại', cell: (l) => names[l.category] }, { label: 'Wifi Network', cell: (l) => l.network_name },
          { label: 'Chủ địa điểm', cell: (l) => l.owner_name }, { label: 'AP', right: true, cell: (l) => num(l.ap_count) },
        ]}
        actions={(l) => <><button className="link" onClick={() => setAds(l)}>Chiến dịch</button>{write && <><button className="link" onClick={() => setEdit(l)}>Sửa</button><button className="link" onClick={() => setRemove(l)}>Xóa</button></>}</>} />
      {ads && <Dialog title={`Chiến dịch tại ${ads.name}`} onClose={() => setAds(null)} wide><LocationCampaigns me={me} location={ads} /></Dialog>}
      {edit && <Dialog title={edit.id ? 'Sửa địa điểm' : 'Thêm địa điểm'} onClose={() => setEdit(null)}><Form fields={fields} initial={edit} onCancel={() => setEdit(null)} submit={save} /></Dialog>}
      {remove && <Confirm title="Xóa địa điểm" text={`Xóa "${remove.name}"? Số liệu đã có vẫn được giữ.`} action="Xóa" onClose={() => setRemove(null)} run={() => api('DELETE', `/locations/${remove.id}`).then(done)} />}
    </Page>
  );
}

/** Chiến dịch đang chạy ở một địa điểm, xếp theo thứ tự cổng khách sẽ chọn. */
function LocationCampaigns({ me, location }: { me: User; location: Row }) {
  const { data, error, reload } = useLoad<{ data: Row[] }>(`/campaigns?limit=200&status=running&location_id=${location.id}`);
  const [failed, setFailed] = useState('');
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!data) return <p className="form muted">Đang tải…</p>;
  const rows = [...data.data].sort((a, b) => b.priority - a.priority);
  const set = (id: string, priority: number) => api('PATCH', `/campaigns/${id}/priority`, { priority }).then(() => { setFailed(''); reload(); }, (e) => setFailed(messageOf(e)));
  if (!rows.length) return <p className="form muted">Không có chiến dịch nào đang chạy ở đây. Khách thấy trang kết nối mặc định.</p>;
  return <div className="form"><p className="muted">Chiến dịch có mức ưu tiên cao nhất được chọn trước. Bằng nhau thì chia lượt. Đổi mức ưu tiên có tác dụng ở mọi nơi chiến dịch đó chạy.</p>
    {failed && <Notice kind="error">{failed}</Notice>}
    <div className="table"><table><thead><tr><th>Chiến dịch</th><th>Khung giờ</th><th>Ưu tiên</th></tr></thead><tbody>{rows.map((c) => <tr key={c.id}><td className="strong">{c.name}</td><td>{c.day_parts.length ? c.day_parts.map((p: Row) => `${p.from} đến ${p.to}`).join(', ') : 'Cả ngày'}</td>
      <td>{can(me, 'campaign:write') ? <select aria-label={`Ưu tiên của ${c.name}`} value={c.priority} onChange={(e) => set(c.id, Number(e.target.value))}>{Array.from({ length: 10 }, (_, i) => <option key={i} value={10 - i}>{10 - i}</option>)}</select> : c.priority}</td></tr>)}</tbody></table></div></div>;
}

/** Tạo liên kết công khai có hạn. Mã trong liên kết chỉ hiện một lần nên phải chép ngay. */
export function Share({ kind, id }: { kind: 'creative' | 'campaign'; id: string }) {
  const [link, setLink] = useState<Row | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const run = (work: Promise<void>) => { setError(''); setNote(''); work.catch((e) => setError(messageOf(e))); };
  return <div className="form"><p>{kind === 'creative' ? 'Người có liên kết xem được trang này trong 7 ngày, đúng nội dung đã lưu lúc tạo liên kết, không cần đăng nhập.' : 'Người có liên kết xem được số liệu tổng hợp của chiến dịch này trong 30 ngày, không cần đăng nhập. Không có thông tin khách.'}</p>
    {error && <Notice kind="error">{error}</Notice>}{note && <Notice kind="ok">{note}</Notice>}
    {link && <><Copy text={link.url} /><p className="muted">Hãy chép ngay, liên kết không hiện lại lần nữa. Hết hạn {fmtTime(link.expires_at)}.</p></>}
    <footer><button className="quiet" onClick={() => run(api('POST', '/shares/revoke', { kind, id }).then((r) => { setLink(null); setNote(r.count ? `Đã thu hồi ${r.count} liên kết.` : 'Không có liên kết nào còn hạn.'); }))}>Thu hồi mọi liên kết</button>
      <button onClick={() => run(api('POST', '/shares', { kind, id }).then(setLink))}>Tạo liên kết</button></footer></div>;
}

// ---- AP
export function AccessPoints({ me }: Props) {
  const list = useList('/access-points');
  const [edit, setEdit] = useState<Row | null>(null);
  const [remove, setRemove] = useState<Row | null>(null);
  const [importing, setImporting] = useState(false);
  const write = can(me, 'location:write');
  const done = () => { setEdit(null); setRemove(null); list.reload(); };
  const active = (a: Row) => a.last_seen_at && Date.now() - Date.parse(a.last_seen_at) < 86_400_000;
  const macs: Column = { label: 'MAC', cell: (a) => <span className="mono">{[a.mac_lan, a.mac_24, a.mac_5].filter(Boolean).map((m: string) => <span key={m}>{m}</span>)}</span> };
  return (
    <Page title="Thiết bị phát (AP)" actions={<><button className="quiet" onClick={() => download('/access-points/export', 'danh-sach-ap.xlsx').catch(alertError)}>Xuất Excel</button>
      {write && <><button className="quiet" onClick={() => setImporting(true)}>Nhập từ file</button><button onClick={() => setEdit({})}>Thêm AP</button></>}</>}>
      {can(me, 'license:read') && <LicenseSummary key={list.rows?.length} />}
      <List list={list} search="Tìm theo tên, địa điểm, MAC" empty={write ? 'Chưa có AP nào. Thêm từng AP, hoặc nhập cả danh sách từ file Excel.' : 'Địa điểm của bạn chưa có AP nào.'}
        columns={[
          { label: 'Tên', cell: (a) => <><span className="strong">{a.name}</span><small>{a.model}</small></> }, { label: 'Địa điểm', cell: (a) => a.location_name }, macs,
          { label: 'Khách gần nhất', cell: (a) => a.last_seen_at ? <>{active(a) ? <Tag kind="ok">Trong 24 giờ</Tag> : <Tag kind="warn">Quá 24 giờ</Tag>}<small>{fmtTime(a.last_seen_at)}</small></> : <Tag>Chưa có khách</Tag> },
          { label: 'Thiết bị báo', cell: (a) => a.reported_at ? <>{a.reported_online ? <Tag kind="ok">Đang bật</Tag> : <Tag kind="bad">Mất kết nối</Tag>}<small>{fmtTime(a.reported_at)}</small></> : <span className="muted">Không có</span> },
        ]}
        actions={write ? (a) => <><button className="link" onClick={() => setEdit(a)}>Sửa</button><button className="link" onClick={() => setRemove(a)}>Xóa</button></> : undefined} />
      {edit && <Dialog title={edit.id ? 'Sửa AP' : 'Thêm AP'} onClose={() => setEdit(null)}>
        <Form initial={edit} onCancel={() => setEdit(null)} fields={[
          { name: 'name', label: 'Tên AP', required: true }, { name: 'location_id', label: 'Địa điểm', type: 'picker', source: '/locations', labelFrom: 'location_name', required: true },
          { name: 'mac_lan', label: 'MAC LAN', help: 'Cần ít nhất một MAC. Thường in trên nhãn của thiết bị.' }, { name: 'mac_24', label: 'MAC 2.4 GHz', half: true }, { name: 'mac_5', label: 'MAC 5 GHz', half: true },
          { name: 'model', label: 'Model' }, { name: 'note', label: 'Ghi chú', type: 'textarea' }]}
          submit={(v) => api(v.id ? 'PATCH' : 'POST', `/access-points${v.id ? `/${v.id}` : ''}`, { ...v, mac_lan: v.mac_lan ?? '', mac_24: v.mac_24 ?? '', mac_5: v.mac_5 ?? '' }).then(done)} /></Dialog>}
      {remove && <Confirm title="Xóa AP" text={`Xóa "${remove.name}"? Khách qua AP này sẽ thấy cấu hình mặc định của Wifi Network.`} action="Xóa" onClose={() => setRemove(null)} run={() => api('DELETE', `/access-points/${remove.id}`).then(done)} />}
      {importing && <Import onClose={() => { setImporting(false); list.reload(); }} />}
    </Page>
  );
}
function Import({ onClose }: { onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<Row | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function send(mode: string, f: File) {
    setBusy(true);
    setError('');
    const body = new FormData();
    body.append('file', f);
    try { setResult({ ...await api('POST', `/access-points/import?mode=${mode}`, body), mode }); } catch (e) { setError(messageOf(e)); }
    setBusy(false);
  }
  const saved = result?.mode === 'skip';
  return (
    <Dialog title="Nhập AP từ file" onClose={onClose} wide><div className="form">
      {!saved && <><p>Dùng <button className="link" onClick={() => download('/access-points/template', 'mau-nhap-ap.xlsx').catch((e) => setError(messageOf(e)))}>file mẫu Excel</button>. Tên địa điểm trong file phải trùng với địa điểm đã khai báo.</p>
        <label className="file">Chọn file .xlsx hoặc .csv<input type="file" accept=".xlsx,.csv" onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); setResult(null); if (f) void send('check', f); }} /></label></>}
      {busy && <p className="muted">Đang xử lý…</p>}
      {error && <Notice kind="error">{error}</Notice>}
      {result && <Notice kind={saved || !result.errors.length ? 'ok' : 'warn'}>{saved ? `Đã nhập ${num(result.imported)} AP${result.errors.length ? `, bỏ ${num(result.errors.length)} dòng lỗi` : ''}.` : `${num(result.total)} dòng: ${num(result.valid)} dòng hợp lệ, ${num(result.errors.length)} dòng lỗi.`}</Notice>}
      {!!result?.errors.length && <div className="table short"><table><thead><tr><th className="right">Dòng</th><th>Lỗi</th></tr></thead><tbody>{result.errors.map((e: Row) => <tr key={e.line}><td className="right">{e.line}</td><td>{e.message}</td></tr>)}</tbody></table></div>}
      <footer><button type="button" className={saved ? '' : 'quiet'} onClick={onClose}>{saved ? 'Xong' : 'Hủy cả file'}</button>
        {result && !saved && result.valid > 0 && <button type="button" disabled={busy} onClick={() => send('skip', file!)}>{result.errors.length ? `Bỏ dòng lỗi, nhập ${num(result.valid)} AP` : `Nhập ${num(result.valid)} AP`}</button>}</footer>
    </div></Dialog>
  );
}

// ---- Nhật ký
const ACTIONS: Record<string, string> = { create: 'Tạo', update: 'Sửa', delete: 'Xóa', import: 'Nhập từ file', login: 'Đăng nhập', login_failed: 'Đăng nhập sai', login_code_failed: 'Nhập sai mã hai lớp', login_recovery: 'Đăng nhập bằng mã dự phòng', two_factor_on: 'Bật đăng nhập hai lớp', two_factor_off: 'Tắt đăng nhập hai lớp', two_factor_reset: 'Tắt hai lớp cho người khác', login_blocked: 'Bị khóa 15 phút do sai mật khẩu', logout_all: 'Đăng xuất mọi thiết bị', enter: 'Quản trị hệ thống vào làm việc', lock: 'Khóa', unlock: 'Mở khóa', password_set: 'Đặt mật khẩu cho người khác', password_change: 'Đổi mật khẩu', password_reset: 'Đặt lại mật khẩu qua email',
  pick_winner: 'Kết thúc thử nghiệm A/B', share: 'Tạo liên kết chia sẻ', unshare: 'Thu hồi liên kết', submit: 'Gửi duyệt', approve: 'Duyệt', reject: 'Từ chối', archive: 'Lưu trữ', restore: 'Khôi phục phiên bản', start: 'Chạy', pause: 'Tạm dừng', complete: 'Đạt KPI, hoàn thành',
  send: 'Gửi tin', cancel: 'Hủy gửi tin', stop_messages: 'Khách từ chối nhận tin', revoke: 'Thu hồi', export: 'Xuất dữ liệu', view_personal: 'Xem thông tin cá nhân', withdraw: 'Khách rút đồng ý', self_delete: 'Khách tự xóa dữ liệu' };
const RESOURCES: Record<string, string> = { tenant: 'Đơn vị', license: 'License', user: 'Người dùng', network: 'Wifi Network', location: 'Địa điểm', access_point: 'AP',
  segment: 'Nhóm khách', care_message: 'Tin chăm sóc khách', api_key: 'Khóa API', webhook: 'Webhook', creative: 'Trang quảng cáo', campaign: 'Chiến dịch', asset: 'Ảnh, video', voucher_batch: 'Lô voucher', voucher: 'Voucher', guest: 'Khách', report: 'Báo cáo', settings: 'Cấu hình' };
export function Audit({ me }: Props) {
  const platform = me.role === 'super_admin';
  const resources = Object.entries(RESOURCES).filter(([k]) => !platform || ['tenant', 'license', 'user'].includes(k));
  const [resource, setResource] = useState('');
  const list = useList('/audit-logs', resource && `&resource=${resource}`);
  const [detail, setDetail] = useState<Row | null>(null);
  return (
    <Page title={platform ? 'Nhật ký hệ thống' : 'Nhật ký'} intro={platform ? 'Thao tác với đơn vị, license và tài khoản quản trị. Việc bên trong từng đơn vị nằm ở nhật ký của đơn vị đó.' : 'Mọi thao tác đều được ghi lại và không sửa hay xóa được.'}>
      <label className="inline">Đối tượng <select value={resource} onChange={(e) => setResource(e.target.value)}><option value="">Tất cả</option>{resources.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <List list={list} empty="Chưa có thao tác nào." columns={[
        { label: 'Thời gian', cell: (a) => fmtTime(a.at) }, { label: 'Người thực hiện', cell: (a) => a.actor_name }, { label: 'Thao tác', cell: (a) => ACTIONS[a.action] ?? a.action },
        { label: 'Đối tượng', cell: (a) => <>{RESOURCES[a.resource]}<small>{a.after?.name ?? a.before?.name ?? a.after?.full_name ?? a.after?.code ?? a.after?.reason ?? ''}</small></> }, { label: 'IP', cell: (a) => a.ip },
      ]} actions={(a) => (a.before || a.after) && <button className="link" onClick={() => setDetail(a)}>Chi tiết</button>} />
      {detail && <Dialog title="Chi tiết thay đổi" onClose={() => setDetail(null)} wide><Diff before={detail.before ?? {}} after={detail.after ?? {}} /></Dialog>}
    </Page>
  );
}
function Diff({ before, after }: { before: Row; after: Row }) {
  const show = (v: unknown) => (v === undefined || v === null || v === '' ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => show(before[k]) !== show(after[k]));
  return <div className="form"><div className="table"><table><thead><tr><th>Trường</th><th>Trước</th><th>Sau</th></tr></thead><tbody>{keys.map((k) => <tr key={k}><td className="mono">{k}</td><td>{show(before[k])}</td><td>{show(after[k])}</td></tr>)}</tbody></table></div></div>;
}
