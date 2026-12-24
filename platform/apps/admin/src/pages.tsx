import { useEffect, useState } from 'react';
import { api, download, Row } from './api';
import { CampaignForm, newCampaign } from './marketing';
import { FormGuide, GuideBody, Plans, plansFrom, plansToSave } from './network-campaigns';
import { PLACE_STATE, Position } from './places';
import { Confirm, Dialog, Field, fmtDate, fmtTime, Form, List, messageOf, More, Notice, num, Page, Tag, useList } from './ui';

export interface User { id: string; full_name: string; role: string; platform: boolean; permissions: string[]; groups: string[]; can_system: boolean; tenant_id: string | null; tenant_name: string | null; email: string; brand_name?: string | null; brand_logo?: string | null }
type Props = { me: User };
export const can = (me: User, p: string) => me.permissions.includes(p);
export const ROLES: Record<string, string> = { super_admin: 'Quản trị hệ thống', tenant_admin: 'Quản trị đơn vị', location_owner: 'Chủ địa điểm', brand: 'Nhà quảng cáo', staff: 'Nhân viên' };
/** Nhân viên thì hiện tên nhóm quyền, vì đó mới là việc họ làm. */
export const roleOf = (me: User) => me.groups.join(', ') || ROLES[me.role]!;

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
export function Tenants({ me, units, onChoose, onChanged }: { me: User; units: Row[]; onChoose: (id: string) => void; onChanged: () => void }) {
  const list = useList('/tenants');
  const [edit, setEdit] = useState<Row | null>(null);
  const [license, setLicense] = useState<Row | null>(null);
  const done = () => { setEdit(null); setLicense(null); list.reload(); onChanged(); };
  const today = new Date().toISOString().slice(0, 10);
  return (
    <Page title="Đơn vị và license" intro="Mỗi đơn vị có dữ liệu riêng, tách biệt với đơn vị khác." actions={can(me, 'tenant:write') && <button onClick={() => setEdit({ timezone: 'Asia/Ho_Chi_Minh', locale: 'vi' })}>Thêm đơn vị</button>}>
      <List list={list} search="Tìm theo tên hoặc mã" empty="Chưa có đơn vị nào. Thêm đơn vị đầu tiên, rồi cấp license để đơn vị đó khai báo được AP."
        columns={[
          { label: 'Tên', cell: (t) => <><span className="strong">{t.name}</span><small>{t.code}</small></> },
          { label: 'Đầu mối', cell: (t) => <>{t.contact_name}<small>{t.contact_phone}</small></> },
          { label: 'AP đã dùng', right: true, cell: (t) => t.max_aps === null ? <Tag kind="bad">Chưa có license</Tag> : `${num(t.used_aps)} / ${num(t.max_aps)}` },
          { label: 'Hết hạn', cell: (t) => fmtDate(t.expires_on) },
          { label: 'Trạng thái', cell: (t) => t.status === 'active' ? <Tag kind="ok">Hoạt động</Tag> : <Tag kind="bad">Tạm ngưng</Tag> },
        ]}
        actions={(t) => <>{units.some((u) => u.id === t.id) && <button className="link" onClick={() => onChoose(t.id)}>Vào làm việc</button>}<More label={t.name} items={[can(me, 'license:write') && ['Cấp license', () => setLicense(t)], can(me, 'tenant:write') && ['Sửa thông tin', () => setEdit(t)]]} /></>} />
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
export const controls = (l: Row) => `Phần mềm đặt được ${[l.time && 'thời gian', l.speed && 'tốc độ', l.quota && 'dung lượng'].filter(Boolean).join(', ')}`;

/** Một dòng dưới ô chọn hãng: đã thử tới đâu, và điều có thể làm khách chưa vào mạng được. */
const hint = (a?: Row) => a && `${TESTED[a.tested]?.label}.${a.radius && !a.radius_on ? ' Cần RADIUS, máy chủ này chưa bật.' : ''}`;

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
  return <Form initial={{ place: {}, macs: free.map((d) => d.mac) }} submitLabel="Thêm vào điểm phát" onCancel={onClose}
    fields={[{ name: 'place', label: 'Nơi đặt', type: 'custom', help: 'Mỗi lần thêm cho một điểm phát. Có nhiều điểm phát thì chọn từng nhóm AP.', render: (v, set) => <PlacePick value={v} set={set} network={network} /> },
      { name: 'macs', label: 'AP', type: 'custom', required: true, render: (v, set) => pick(v ?? [], set) }]}
    submit={(v) => api('POST', '/access-points/from-devices', { ...placeBody(v.place), devices: free.filter((d) => v.macs.includes(d.mac)).map((d) => ({ mac: d.mac, name: d.name, model: d.model })) })
      .then((r) => onDone(`Đã thêm ${num(r.imported)} AP.`))} />;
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
  const ads = can(me, 'campaign:write');
  /** Chiến dịch chọn được cho mạng đang mở. */
  const [choices, setChoices] = useState<Row[]>([]);
  const [plans, setPlans] = useState<Row | null>(null);
  const [making, setMaking] = useState<Row | null>(null);
  const begin = async (n: Row, show: (n: Row) => void) => {
    try {
      const data = ads ? (await api<{ data: Row[] }>('GET', n.id ? `/networks/${n.id}/campaigns` : '/network-campaigns')).data : [];
      setChoices(data);
      show(ads ? { ...n, campaigns: plansFrom(data), then_make: false } : n);
    } catch (e) { alertError(e); }
  };
  const done = () => { setEdit(null); setRemove(null); setPlans(null); setMaking(null); list.reload(); };
  /** Lưu mạng xong thì mở luôn biểu mẫu tạo chiến dịch chỉ chạy ở mạng này, nếu người dùng đã chọn. */
  const saved = (n: Row, make: boolean) => { done(); if (make) setMaking(newCampaign([{ type: 'network', target: n.id, kpi_daily: 0 }])); };
  const adFields: Field[] = ads ? [
    { name: 'campaigns', label: 'Chiến dịch ở mạng này', type: 'custom', section: 'Chiến dịch quảng cáo', render: (v, set) => <Plans value={v} set={set} choices={choices} /> },
    { name: 'then_make', label: 'Chiến dịch mới', type: 'custom', render: (v, set) => <label className="check"><input type="checkbox" checked={!!v} onChange={(e) => set(e.target.checked)} /> Lưu xong thì tạo chiến dịch mới cho mạng này</label> },
  ] : [];
  const test = async (n: Row) => {
    setVerify((v) => ({ ...v, [n.id]: { message: 'Đang kiểm tra…' } }));
    const r = await api<{ ok: boolean; message: string }>('POST', `/networks/${n.id}/verify`).catch((e) => ({ ok: false, message: messageOf(e) }));
    setVerify((v) => ({ ...v, [n.id]: r }));
  };
  const fields = (v: Row): Field[] => [
    { name: 'name', label: 'Tên', required: true },
    ...(edit?.id ? [] : [{ name: 'vendor', label: 'Hãng thiết bị', type: 'select' as const, required: true, options: adapters!.data.map((a) => ({ value: a.id, label: a.name })), help: hint(adapters!.data.find((a) => a.id === v.vendor)) }]),
    ...((adapters!.data.find((a) => a.id === v.vendor)?.fields ?? []) as Row[]).filter((f) => !f.when || f.when.in.includes(v.config?.[f.when.key])).map((f): Field => ({
      name: `config.${f.key}`, label: f.label, required: f.required, options: f.options,
      type: f.secret ? 'password' : f.type === 'select' ? 'select' : 'text',
      help: f.secret && edit?.saved_secrets?.includes(f.key) ? 'Đã lưu. Để trống nếu không đổi.' : f.help,
    })),
    ...(v.vendor && write ? [{ name: 'draft', label: 'Hướng dẫn cấu hình', type: 'custom' as const, section: `Cài đặt trên thiết bị ${names[v.vendor] ?? ''}`, render: (draft: string | undefined, set: (x: unknown) => void) =>
      <FormGuide network={edit?.id} vendor={v.vendor} draft={draft} setDraft={set}
        config={Object.fromEntries(((adapters!.data.find((a) => a.id === v.vendor)?.fields ?? []) as Row[]).filter((f) => f.type === 'select' && v.config?.[f.key]).map((f) => [f.key, v.config[f.key]]))} /> }] : []),
    ...adFields,
    ...sessionFields('session_defaults', false), landing, { name: 'note', label: 'Ghi chú', type: 'textarea' },
  ];
  return (
    <Page title="Wifi Network" intro="Nhóm địa điểm dùng chung một thiết bị điều khiển và một cổng khách."
      actions={write && <button disabled={!adapters} onClick={() => begin({ vendor: '', session_defaults: { duration_min: 60, down_kbps: 0, up_kbps: 0, quota_mb: 0, returning_days: 0 } }, setEdit)}>Thêm Wifi Network</button>}>
      {note && <Notice kind="ok">{note}</Notice>}
      <List list={list} search="Tìm theo tên" empty="Chưa có Wifi Network nào. Thêm một mạng để bắt đầu khai báo địa điểm."
        columns={[
          { label: 'Tên', cell: (n) => <><span className="strong">{n.name}</span><small>{n.note}</small></> },
          { label: 'Hãng', cell: (n) => names[n.vendor] ?? n.vendor },
          { label: 'Địa điểm', right: true, cell: (n) => num(n.location_count) },
          { label: 'Chiến dịch đang chạy', cell: (n) => !n.campaigns_running ? null : n.campaigns_running.length ? <>{num(n.campaigns_running.length)}<small>{n.campaigns_running.slice(0, 2).join(', ')}{n.campaigns_running.length > 2 && '…'}</small></> : <span className="muted">Chưa có</span> },
          { label: 'Kết nối thiết bị', cell: (n) => { const r = verify[n.id]; const again = write && <button className="link" onClick={() => test(n)}>Kiểm tra</button>;
            if (r) return r.ok === undefined ? r.message : <div className="verdict"><Tag kind={r.ok ? 'ok' : 'bad'}>{r.ok ? 'Tốt' : 'Chưa được'}</Tag> {again}<small>{r.message}</small></div>;
            return n.down ? <div className="verdict"><Tag kind="bad">Mất kết nối</Tag> {again}<small>{n.check_message}. Kiểm tra gần nhất {fmtTime(n.checked_at)}</small></div> : n.checked_at && !n.check_failures ? <div className="verdict"><Tag kind="ok">Đang nối</Tag> {again}</div> : again; } },
        ]}
        actions={(n) => <><button className="link" onClick={() => api('GET', `/networks/${n.id}/setup-guide`).then((g) => setGuide({ ...g, name: n.name }), (e) => alertError(e))}>Hướng dẫn</button>
          {ads && <button className="link" onClick={() => begin(n, setPlans)}>Chiến dịch</button>}
          {write && <><button className="link" onClick={() => begin(n, setEdit)}>Sửa</button><More label={n.name} items={[n.can_list && ['Lấy AP từ thiết bị', () => setImporting(n)], ['Xóa', () => setRemove(n)]]} /></>}</>} />
      {edit && adapters && <Dialog title={edit.id ? 'Sửa Wifi Network' : 'Thêm Wifi Network'} onClose={() => setEdit(null)} wide>
        <Form fields={fields} initial={edit} onCancel={() => setEdit(null)} submit={(v) => api<Row>(edit.id ? 'PATCH' : 'POST', `/networks${edit.id ? `/${edit.id}` : ''}`, { ...v, campaigns: ads ? plansToSave(v.campaigns) : undefined }).then((n) => saved(n, !!v.then_make))} /></Dialog>}
      {plans && <Dialog title={`Chiến dịch ở ${plans.name}`} onClose={() => setPlans(null)} wide>
        <Form fields={adFields.map((f) => ({ ...f, section: undefined }))} initial={plans} onCancel={() => setPlans(null)} submit={(v) => api('PUT', `/networks/${plans.id}/campaigns`, { campaigns: plansToSave(v.campaigns) }).then(() => saved(plans, !!v.then_make))} /></Dialog>}
      {making && <Dialog title="Tạo chiến dịch cho mạng này" onClose={() => setMaking(null)} wide><CampaignForm initial={making} onClose={() => setMaking(null)} onDone={(c) => { done(); setNote(`Đã tạo chiến dịch "${c.name}" ở dạng bản nháp. Mở mục Chiến dịch và bấm Chạy để khách thấy.`); }} /></Dialog>}
      {guide && <Dialog title={`Cấu hình thiết bị cho ${guide.name}`} onClose={() => setGuide(null)} wide><div className="form guide">
        <GuideBody guide={guide} /></div></Dialog>}
      {importing && <Dialog title={`AP của ${importing.name}`} onClose={() => setImporting(null)} wide><DeviceImport network={importing} onClose={() => setImporting(null)} onDone={(m) => { setImporting(null); setNote(m); list.reload(); }} /></Dialog>}
      {remove && <Confirm title="Xóa Wifi Network" text={`Xóa "${remove.name}"? Cổng khách của mạng này sẽ ngừng hoạt động.`} action="Xóa" onClose={() => setRemove(null)} run={() => api('DELETE', `/networks/${remove.id}`).then(done)} />}
    </Page>
  );
}
export function saveText(name: string, content: string) {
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
    { name: 'owner_user_id', label: 'Chủ địa điểm', type: 'picker', source: '/partners?role=location_owner', labelFrom: 'owner_name', half: true },
    { name: 'province', label: 'Tỉnh, thành phố', half: true }, { name: 'ward', label: 'Khu vực (xã, phường)', half: true },
    { name: 'address', label: 'Địa chỉ' },
    { name: 'pos', label: 'Vị trí trên bản đồ', type: 'custom', render: (v, set) => <Position value={v} set={set} /> },
    { name: 'share_pct', label: 'Doanh thu quảng cáo chia cho chủ địa điểm', type: 'number', unit: '%', help: 'Đổi tỉ lệ thì các kỳ cũ cũng tính lại theo tỉ lệ mới. Hãy xuất Excel khi chốt từng kỳ.' },
    landing, ...sessionFields('session_overrides', true),
  ];
  const save = (v: Row) => {
    const overrides = Object.fromEntries(Object.entries(v.session_overrides ?? {}).filter(([, x]) => x !== null && x !== ''));
    return api(v.id ? 'PATCH' : 'POST', `/locations${v.id ? `/${v.id}` : ''}`, { ...v, ...v.pos, share_pct: v.share_pct ?? 0, session_overrides: overrides }).then(done);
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
      {edit && <Dialog title={edit.id ? 'Sửa địa điểm' : 'Thêm địa điểm'} onClose={() => setEdit(null)}><Form fields={fields} initial={{ ...edit, pos: { lat: edit.lat ?? null, lng: edit.lng ?? null } }} onCancel={() => setEdit(null)} submit={save} /></Dialog>}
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
/** Nơi đặt đang chọn trong biểu mẫu: khu vực (undefined là chưa chọn), rồi điểm phát có sẵn hoặc mới. */
interface Place { ward?: string; location_id?: string; fresh?: boolean; area?: string; province?: string; name?: string; network_id?: string }
const NEW = '+';
const placeBody = (p: Place) => (p.fresh ? { new_location: { ward: (p.ward === NEW ? p.area : p.ward) ?? '', province: p.ward === NEW ? p.province ?? '' : '', name: p.name ?? '', network_id: p.network_id ?? '' } } : { location_id: p.location_id });

/** Chọn khu vực, rồi điểm phát trong khu vực đó. Chưa có thì tạo ngay tại đây. */
function PlacePick({ value: v, set, network }: { value: Place; set: (p: unknown) => void; network?: Row }) {
  const { data: areas, error } = useLoad<{ data: Row[] }>('/locations/areas');
  const { data: networks } = useLoad<{ data: Row[] }>('/networks?limit=200');
  const [spots, setSpots] = useState<Row[] | null>(null);
  useEffect(() => {
    if (v.ward === undefined || v.ward === NEW) return;
    let live = true;
    setSpots(null);
    api<{ data: Row[] }>('GET', `/locations?limit=200&ward=${encodeURIComponent(v.ward)}${network ? `&network_id=${network.id}` : ''}`).then((r) => live && setSpots(r.data), alertError);
    return () => { live = false; };
  }, [v.ward, network]);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!areas || !networks) return <p className="muted">Đang tải…</p>;
  const nets = network ? [network] : networks.data;
  const fresh = { fresh: true, network_id: nets.length === 1 ? nets[0]!.id : undefined };
  return <div className="place">
    <label>Khu vực<select aria-label="Khu vực" required value={v.ward === undefined ? '-' : v.ward} onChange={(e) => set(e.target.value === NEW ? { ward: NEW, ...fresh } : { ward: e.target.value })}>
      <option value="-" disabled>Chọn khu vực…</option>{areas.data.map((a) => <option key={a.ward} value={a.ward}>{a.ward || 'Chưa xếp khu vực'}</option>)}<option value={NEW}>+ Khu vực mới</option></select></label>
    {v.ward === NEW && <div className="pair"><label>Tên khu vực mới<input required maxLength={100} placeholder="Ví dụ: Phường Tân An" value={v.area ?? ''} onChange={(e) => set({ ...v, area: e.target.value })} /></label>
      <label>Tỉnh, thành phố<input maxLength={100} value={v.province ?? ''} onChange={(e) => set({ ...v, province: e.target.value })} /></label></div>}
    {v.ward !== undefined && v.ward !== NEW && <label>Điểm phát<select aria-label="Điểm phát" required disabled={!spots} value={v.fresh ? NEW : v.location_id ?? ''} onChange={(e) => set(e.target.value === NEW ? { ward: v.ward, ...fresh } : { ward: v.ward, location_id: e.target.value })}>
      <option value="" disabled>{spots ? 'Chọn điểm phát…' : 'Đang tải…'}</option>{spots?.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}{v.ward && <option value={NEW}>+ Điểm phát mới</option>}</select></label>}
    {v.fresh && <div className="pair"><label>Tên điểm phát mới<input maxLength={200} placeholder="Để trống thì lấy tên khu vực" value={v.name ?? ''} onChange={(e) => set({ ...v, name: e.target.value })} /></label>
      <label>Wifi Network<select aria-label="Wifi Network" required value={v.network_id ?? ''} onChange={(e) => set({ ...v, network_id: e.target.value })}><option value="" disabled>Chọn…</option>{nets.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select></label></div>}
  </div>;
}

interface ApActions { add?: (place: Row) => void; edit?: (a: Row) => void; remove?: (a: Row) => void }

const At = ({ at }: { at: Row }) => (typeof at.lat === 'number' ? <small>Tọa độ {at.lat.toFixed(5)}, {at.lng.toFixed(5)}</small> : null);

function ApRow({ a, act }: { a: Row; act: ApActions }) {
  const recent = a.last_seen_at && Date.now() - Date.parse(a.last_seen_at) < 86_400_000;
  return <li className="ap"><div><span className="strong">{a.name}</span><small>{a.model}</small><At at={a} /></div>
    <span className="mono">{[a.mac_lan, a.mac_24, a.mac_5].filter(Boolean).map((m: string) => <span key={m}>{m}</span>)}</span>
    <div>{a.last_seen_at ? <Tag kind={recent ? 'ok' : 'warn'}>{recent ? 'Có khách trong 24 giờ' : 'Quá 24 giờ không có khách'}</Tag> : <Tag>Chưa có khách</Tag>}{a.last_seen_at && <small>Khách gần nhất {fmtTime(a.last_seen_at)}</small>}
      {a.reported_at && <small>Thiết bị báo {a.reported_online ? 'đang bật' : <b className="bad">mất kết nối</b>} lúc {fmtTime(a.reported_at)}</small>}</div>
    {act.edit && <div className="buttons"><button className="link" onClick={() => act.edit!(a)}>Sửa</button><button className="link" onClick={() => act.remove!(a)}>Xóa</button></div>}</li>;
}

/** Các điểm phát của một khu vực, mỗi điểm phát kèm AP bên trong. */
function Spots({ spots, aps, act }: { spots: Row[]; aps: Row[]; act: ApActions }) {
  return <div className="spots">{spots.map((l) => {
    const mine = aps.filter((a) => a.location_id === l.id);
    return <section key={l.id} className="spot"><header><div><h3>{l.name}</h3><At at={l} /></div>{l.state && <Tag kind={PLACE_STATE[l.state]![0]}>{PLACE_STATE[l.state]![1]}</Tag>}
      {act.add && <button className="link" onClick={() => act.add!(l)}>Thêm AP vào đây</button>}</header>
      {mine.length ? <ul>{mine.map((a) => <ApRow key={a.id} a={a} act={act} />)}</ul> : l.aps ? null : <p className="muted">Chưa có AP nào.</p>}</section>;
  })}</div>;
}

/** Phần mở ra của một khu vực; chỉ tải AP khi người dùng bấm mở. */
function AreaBody({ ward, spots, turn, act }: { ward: string; spots: Row[]; turn: number; act: ApActions }) {
  const { rows, error, cursor, more, reload } = useList('/access-points', `&limit=200&ward=${encodeURIComponent(ward)}`);
  useEffect(() => { if (turn) reload(); }, [turn]);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!rows) return <p className="spots muted">Đang tải…</p>;
  return <><Spots spots={spots} aps={rows} act={act} />{cursor && <p className="spots"><button className="quiet" onClick={more}>Xem thêm AP</button></p>}</>;
}

/** Tình trạng chung của một khu vực, tính từ số AP đang hoạt động. */
const areaState = (spots: Row[], aps: number, on: number) => (spots.every((l) => l.state === 'new') ? 'new' : on === aps && spots.every((l) => l.state !== 'down') ? 'ok' : on ? 'part' : 'down');
function groupBy(rows: Row[], key: string): [string, Row[]][] {
  const groups = new Map<string, Row[]>();
  for (const r of rows) groups.set(r[key], [...(groups.get(r[key]) ?? []), r]);
  return [...groups];
}
const byName = (a: string, b: string) => Number(!a) - Number(!b) || a.localeCompare(b, 'vi');

export function AccessPoints({ me }: Props) {
  const places = useLoad<{ data: Row[] }>('/locations/status');
  const found = useList('/access-points', '&limit=200');
  const [opened, setOpened] = useState<string[]>([]);
  const [turn, setTurn] = useState(0);
  const [again, setAgain] = useState(false);
  const [added, setAdded] = useState('');
  const [edit, setEdit] = useState<Row | null>(null);
  const [remove, setRemove] = useState<Row | null>(null);
  const [importing, setImporting] = useState(false);
  const write = can(me, 'location:write');
  const reload = () => { places.reload(); found.reload(); setTurn((n) => n + 1); };
  const done = () => { setEdit(null); setRemove(null); reload(); };
  const open = (a: Row) => { setAdded(''); setEdit(a); };
  const save = (v: Row) => api(v.id ? 'PATCH' : 'POST', `/access-points${v.id ? `/${v.id}` : ''}`, { ...placeBody(v.place), name: v.name, model: v.model ?? '', note: v.note ?? '', lat: v.pos.lat ?? null, lng: v.pos.lng ?? null, mac_lan: v.mac_lan ?? '', mac_24: v.mac_24 ?? '', mac_5: v.mac_5 ?? '' }).then((a) => {
    setOpened((old) => (old.includes(a.ward) ? old : [...old, a.ward]));
    if (v.id || !again) return done();
    setAdded(`Đã thêm ${a.name} vào ${a.location_name}.`);
    setEdit({ ward: a.ward, location_id: a.location_id, turn: a.id });
    reload();
  });
  const act: ApActions = write ? { add: (l) => open({ ward: l.ward, location_id: l.id, lat: l.lat, lng: l.lng }), edit: open, remove: setRemove } : {};
  const searching = found.q.trim() !== '';
  const areas = groupBy(places.data?.data ?? [], 'ward').sort(([a], [b]) => byName(a, b));
  const wards = areas.map(([w]) => w);
  // Khi tìm thì chỉ hiện nơi có AP khớp, và mở sẵn.
  const hits = groupBy(found.rows ?? [], 'ward').map(([ward, aps]) => ({ ward, aps, spots: groupBy(aps, 'location_id').map(([id, [a]]) => places.data?.data.find((l) => l.id === id) ?? { id, ward, name: a!.location_name, aps: 1 }) }));
  return (
    <Page title="Thiết bị phát (AP)" actions={<><button className="quiet" onClick={() => download('/access-points/export', 'danh-sach-ap.xlsx').catch(alertError)}>Xuất Excel</button>
      {write && <><button className="quiet" onClick={() => setImporting(true)}>Nhập từ file</button><button onClick={() => open({})}>Thêm AP</button></>}</>}>
      {can(me, 'license:read') && <LicenseSummary key={turn} />}
      <div className="row"><input className="search" type="search" aria-label="Tìm" placeholder="Tìm theo tên, khu vực, điểm phát, MAC" value={found.q} onChange={(e) => found.setQ(e.target.value)} />
        {!searching && areas.length > 1 && <button className="link" onClick={() => setOpened(opened.length ? [] : wards)}>{opened.length ? 'Thu gọn tất cả' : 'Mở tất cả'}</button>}</div>
      {(places.error || found.error) && <Notice kind="error">{places.error || found.error}</Notice>}
      {searching ? <>{found.rows && !hits.length && <p className="muted">Không có AP nào khớp.</p>}
        <ul className="areas">{hits.map((h) => <li key={h.ward} className="area open"><div className="area-head"><h2>{h.ward || 'Chưa xếp khu vực'}</h2><span>{num(h.aps.length)} AP khớp</span></div><Spots spots={h.spots} aps={h.aps} act={act} /></li>)}</ul>
        {found.cursor && <button className="quiet" onClick={found.more}>Xem thêm</button>}</>
        : !places.data ? <p className="muted">Đang tải…</p> : !areas.length ? <p className="muted">{write ? 'Chưa có khu vực nào. Bấm Thêm AP để tạo khu vực, điểm phát và AP đầu tiên.' : 'Địa điểm của bạn chưa có AP nào.'}</p>
        : <ul className="areas">{areas.map(([ward, spots]) => {
          const aps = spots.reduce((n, l) => n + l.aps, 0), on = spots.reduce((n, l) => n + l.aps_on, 0);
          const state = PLACE_STATE[areaState(spots, aps, on)]!, show = opened.includes(ward);
          return <li key={ward} className={show ? 'area open' : 'area'}>
            <button className="area-head" aria-expanded={show} onClick={() => setOpened(show ? opened.filter((w) => w !== ward) : [...opened, ward])}>
              <h2>{ward || 'Chưa xếp khu vực'}{ward && spots[0]!.province && <small>{spots[0]!.province}</small>}</h2>
              <span><b>{num(spots.length)}</b> điểm phát</span><span><b>{num(aps)}</b> AP</span><Tag kind={state[0]}>{state[1]}</Tag></button>
            {show && <AreaBody ward={ward} spots={spots} turn={turn} act={act} />}</li>;
        })}</ul>}
      {edit && <Dialog title={edit.id ? 'Sửa AP' : 'Thêm AP'} onClose={() => setEdit(null)}>
        <Form key={edit.turn} initial={{ ...edit, place: { ward: edit.ward, location_id: edit.location_id }, pos: { lat: edit.lat ?? null, lng: edit.lng ?? null } }} onCancel={() => setEdit(null)} fields={[
          { name: 'place', label: 'Nơi đặt', type: 'custom', render: (v, set) => <PlacePick value={v} set={set} /> }, { name: 'name', label: 'Tên AP', required: true },
          { name: 'mac_lan', label: 'MAC LAN', help: 'Cần ít nhất một MAC. Thường in trên nhãn của thiết bị.' }, { name: 'mac_24', label: 'MAC 2.4 GHz', half: true }, { name: 'mac_5', label: 'MAC 5 GHz', half: true },
          { name: 'pos', label: 'Tọa độ lắp đặt', type: 'custom', help: 'Để trống thì dùng vị trí của điểm phát.', render: (v, set) => <Position value={v} set={set} /> },
          { name: 'model', label: 'Model' }, { name: 'note', label: 'Ghi chú', type: 'textarea' }]}
          submit={save}>{!edit.id && <label className="again"><input type="checkbox" checked={again} onChange={(e) => setAgain(e.target.checked)} /> Lưu xong thêm tiếp AP khác ở cùng nơi</label>}{added && <Notice kind="ok">{added}</Notice>}</Form></Dialog>}
      {remove && <Confirm title="Xóa AP" text={`Xóa "${remove.name}"? Khách qua AP này sẽ thấy cấu hình mặc định của Wifi Network.`} action="Xóa" onClose={() => setRemove(null)} run={() => api('DELETE', `/access-points/${remove.id}`).then(done)} />}
      {importing && <Import onClose={() => { setImporting(false); reload(); }} />}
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
const ACTIONS: Record<string, string> = { create: 'Tạo', update: 'Sửa', delete: 'Xóa', import: 'Nhập từ file', login: 'Đăng nhập', login_failed: 'Đăng nhập sai', login_code_failed: 'Nhập sai mã hai lớp', login_recovery: 'Đăng nhập bằng mã dự phòng', two_factor_on: 'Bật đăng nhập hai lớp', two_factor_off: 'Tắt đăng nhập hai lớp', two_factor_reset: 'Tắt hai lớp cho người khác', login_blocked: 'Bị khóa 15 phút do sai mật khẩu', logout_all: 'Đăng xuất mọi thiết bị', enter: 'Người của hệ thống vào làm việc', lock: 'Khóa', unlock: 'Mở khóa', password_set: 'Đặt mật khẩu cho người khác', password_change: 'Đổi mật khẩu', password_reset: 'Đặt lại mật khẩu qua email',
  pick_winner: 'Kết thúc thử nghiệm A/B', share: 'Tạo liên kết chia sẻ', unshare: 'Thu hồi liên kết', submit: 'Gửi duyệt', approve: 'Duyệt', reject: 'Từ chối', archive: 'Lưu trữ', restore: 'Khôi phục phiên bản', start: 'Chạy', pause: 'Tạm dừng', complete: 'Đạt KPI, hoàn thành',
  send: 'Gửi tin', cancel: 'Hủy gửi tin', stop_messages: 'Khách từ chối nhận tin', revoke: 'Thu hồi', export: 'Xuất dữ liệu', view_personal: 'Xem thông tin cá nhân', withdraw: 'Khách rút đồng ý', self_delete: 'Khách tự xóa dữ liệu' };
const RESOURCES: Record<string, string> = { tenant: 'Đơn vị', license: 'License', user: 'Người dùng', access_group: 'Nhóm quyền', network: 'Wifi Network', location: 'Địa điểm', ad_order: 'Đơn quảng cáo', ad_payment: 'Thu tiền', ad_package: 'Gói quảng cáo', revenue: 'Đối soát', access_point: 'AP',
  segment: 'Nhóm khách', care_message: 'Tin chăm sóc khách', care_rule: 'Tin tự động', api_key: 'Khóa API', webhook: 'Webhook', creative: 'Trang quảng cáo', campaign: 'Chiến dịch', asset: 'Ảnh, video', voucher_batch: 'Lô voucher', voucher: 'Voucher', guest: 'Khách', report: 'Báo cáo', settings: 'Cấu hình' };
export function Audit({ me }: Props) {
  const platform = !me.tenant_id;
  const resources = Object.entries(RESOURCES).filter(([k]) => !platform || ['tenant', 'license', 'user', 'access_group'].includes(k));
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
