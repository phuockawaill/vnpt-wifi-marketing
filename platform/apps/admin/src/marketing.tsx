// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import QRCode from 'qrcode';
import { Brand, Domain } from './brand';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, download, Row } from './api';
import { customerField } from './customers';
import { Contents, Days, hasPlan, Hours, Places, TARGETS, Where } from './contents';
import { alertError, can, Share, useLoad, User } from './pages';
import { isWifi, Limits, Networks, plansToSave, wifiError, wifiOf, wifiTargets } from './network-campaigns';
import { Confirm, Dialog, Field, fmtDate, fmtTime, Form, List, messageOf, More, Notice, num, Page, Tag, useList } from './ui';

type Props = { me: User };
const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%` : '');

// ---- Chiến dịch
export const STATES: Record<string, ['' | 'ok' | 'warn' | 'bad', string]> = {
  draft: ['', 'Nháp'], scheduled: ['warn', 'Đã lên lịch'], running: ['ok', 'Đang chạy'], paused: ['warn', 'Tạm dừng'], completed: ['', 'Đạt KPI'], expired: ['', 'Hết hạn'],
};

type Kind = 'text' | 'number' | 'flag' | 'campaign' | 'location' | 'segment';
const CRITERIA: Record<string, { name: string; kind: Kind; options?: string[] | Record<string, string> }> = {
  os: { name: 'Hệ điều hành', kind: 'text', options: ['Android', 'iOS', 'Windows', 'macOS', 'Linux', 'Khác'] },
  device_type: { name: 'Loại thiết bị', kind: 'text', options: { phone: 'Điện thoại', tablet: 'Máy tính bảng', desktop: 'Máy tính' } },
  browser: { name: 'Trình duyệt', kind: 'text', options: ['Chrome', 'Safari', 'Edge', 'Firefox', 'Samsung Internet', 'Khác'] },
  returning: { name: 'Khách quay lại', kind: 'flag' }, visits_total: { name: 'Tổng số lượt ghé', kind: 'number' }, visits_30d: { name: 'Lượt ghé 30 ngày qua', kind: 'number' },
  gender: { name: 'Giới tính', kind: 'text', options: { male: 'Nam', female: 'Nữ', other: 'Khác' } }, age: { name: 'Tuổi', kind: 'number' }, has_phone: { name: 'Đã có số điện thoại', kind: 'flag' }, has_email: { name: 'Đã có email', kind: 'flag' }, social: { name: 'Đã đăng nhập bằng', kind: 'text', options: { google: 'Google', facebook: 'Facebook', zalo: 'Zalo' } },
  hour: { name: 'Giờ trong ngày', kind: 'number' }, weekday: { name: 'Thứ (1 là thứ Hai)', kind: 'number' }, used_voucher: { name: 'Đã dùng voucher', kind: 'flag' },
  seen: { name: 'Đã xem chiến dịch', kind: 'campaign' }, clicked: { name: 'Đã bấm chiến dịch', kind: 'campaign' }, locations: { name: 'Đã ghé địa điểm', kind: 'location' }, segment: { name: 'Thuộc nhóm khách đã lưu', kind: 'segment' },
};
const CMP: Record<string, string> = { '=': 'là', '!=': 'không là', '>': 'lớn hơn', '<': 'nhỏ hơn', between: 'trong khoảng' };
interface Choices { campaigns: Row[]; locations: Row[]; segments?: Row[] }
/** Nhóm khách không dùng được giờ, thứ và nhóm khác; nơi chưa có nhóm nào thì ẩn tiêu chí nhóm. */
const usableHere = (field: string, c: Choices) => (c.segments ? field !== 'segment' || c.segments.length > 0 : !['hour', 'weekday', 'segment'].includes(field));
const optionsOf = (field: string, c: Choices): [string, string][] => {
  const k = CRITERIA[field]!;
  if (k.kind === 'campaign' || k.kind === 'location' || k.kind === 'segment') return (k.kind === 'campaign' ? c.campaigns : k.kind === 'location' ? c.locations : c.segments ?? []).map((x) => [x.id, x.name]);
  return Array.isArray(k.options) ? k.options.map((x) => [x, x]) : Object.entries(k.options ?? {});
};
const fresh = (field: string, c: Choices): Row => { const k = CRITERIA[field]!.kind; return { field, cmp: '=', value: k === 'number' ? 1 : k === 'flag' ? true : optionsOf(field, c)[0]?.[0] ?? '' }; };

function Rules({ value, set, remove, choices, depth = 1 }: { value: Row; set: (v: Row) => void; remove?: () => void; choices: Choices; depth?: number }) {
  const put = (i: number, r: Row) => set({ ...value, rules: value.rules.map((x: Row, k: number) => (k === i ? r : x)) });
  const drop = (i: number) => { const rules = value.rules.filter((_: Row, k: number) => k !== i); if (rules.length || !remove) set({ ...value, rules }); else remove(); };
  return <div className="rules">
    <div className="row"><select aria-label="Cách ghép điều kiện" value={value.op} onChange={(e) => set({ ...value, op: e.target.value })}><option value="and">Khớp tất cả điều kiện</option><option value="or">Khớp ít nhất một điều kiện</option></select>{remove && <button type="button" className="link" onClick={remove}>Xóa nhóm</button>}</div>
    {value.rules.map((r: Row, i: number) => r.op ? <Rules key={i} value={r} set={(x) => put(i, x)} remove={() => drop(i)} choices={choices} depth={depth + 1} />
      : <div key={i} className="rule">
        <select aria-label="Tiêu chí" value={r.field} onChange={(e) => put(i, fresh(e.target.value, choices))}>{Object.entries(CRITERIA).filter(([k]) => k === r.field || usableHere(k, choices)).map(([k, c]) => <option key={k} value={k}>{c.name}</option>)}</select>
        {CRITERIA[r.field]!.kind === 'flag' ? <select aria-label="Giá trị" value={String(r.value)} onChange={(e) => put(i, { ...r, value: e.target.value === 'true' })}><option value="true">có</option><option value="false">không</option></select> : <>
          <select aria-label="So sánh" value={r.cmp} onChange={(e) => put(i, { ...r, cmp: e.target.value, to: e.target.value === 'between' ? r.to ?? r.value : undefined })}>{Object.entries(CMP).filter(([k]) => CRITERIA[r.field]!.kind === 'number' || k === '=' || k === '!=').map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
          {CRITERIA[r.field]!.kind === 'number' ? <><input aria-label="Giá trị" type="number" value={r.value} onChange={(e) => put(i, { ...r, value: Number(e.target.value) })} />{r.cmp === 'between' && <input aria-label="Đến" type="number" value={r.to} onChange={(e) => put(i, { ...r, to: Number(e.target.value) })} />}</>
            : <select aria-label="Giá trị" value={r.value} onChange={(e) => put(i, { ...r, value: e.target.value })}>{optionsOf(r.field, choices).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>}</>}
        <button type="button" className="icon" aria-label="Xóa điều kiện" onClick={() => drop(i)}>✕</button></div>)}
    <div className="buttons"><button type="button" className="link" onClick={() => set({ ...value, rules: [...value.rules, fresh('os', choices)] })}>Thêm điều kiện</button>
      {depth < 3 && <button type="button" className="link" onClick={() => set({ ...value, rules: [...value.rules, { op: 'or', rules: [fresh('returning', choices)] }] })}>Thêm nhóm</button>}</div>
  </div>;
}

function useCampaignChoices() {
  const a = useLoad<{ data: Row[] }>('/creatives?usable=1&limit=200'), b = useLoad<{ data: Row[] }>('/locations?limit=200'), c = useLoad<{ data: Row[] }>('/networks?limit=200'),
    d = useLoad<{ data: Row[] }>('/location-categories'), e = useLoad<{ data: Row[] }>('/campaigns?limit=200'), f = useLoad<{ data: Row[] }>('/segments?limit=200');
  const error = a.error || b.error || c.error || d.error || e.error || f.error;
  return { error, ready: a.data && b.data && c.data && d.data && e.data && f.data ? { creatives: a.data.data, locations: b.data.data, networks: c.data.data, categories: d.data.data, campaigns: e.data.data, segments: f.data.data } : null };
}
export function CampaignForm({ me, initial, onDone, onClose }: { me: User; initial: Row; onDone: (saved: Row) => void; onClose: () => void }) {
  const { ready, error } = useCampaignChoices();
  const [made, setMade] = useState<Row[]>([]);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!ready) return <p className="form muted">Đang tải…</p>;
  const wards = [...new Set(ready.locations.map((l) => l.ward).filter(Boolean))] as string[];
  const places: Places = {
    location: ready.locations.map((l) => [l.id, l.name]), network: ready.networks.map((n) => [n.id, n.name]), category: ready.categories.map((c) => [c.id, c.name]), ward: wards.map((w) => [w, w]),
    // AP đã xóa mà chiến dịch còn chọn: hiện ra để người dùng bỏ đi, vì bỏ hết nơi thì chiến dịch lại chạy ở mọi nơi.
    ap: initial.targets.filter((g: Row) => g.type === 'ap' && !g.network_id).map((g: Row) => [g.target, 'AP đã xóa']),
  };
  // Trang đang dùng nhưng đã lưu trữ hoặc mất duyệt: vẫn hiện tên, không cho chọn mới.
  const pages = [...ready.creatives, ...made, ...(initial.creatives ?? []).filter((c: Row) => !ready.creatives.some((x) => x.id === c.creative_id)).map((c: Row) => ({ id: c.creative_id, name: `${c.name} (chưa dùng được)`, kinds: [], blocked: true }))];
  const fields = (now: Row): Field[] => [
    { name: 'name', label: 'Tên chiến dịch', required: true },
    ...(can(me, 'customer:read') ? [customerField(me, { fill: (c, x) => (c.brand_user_id && !x.brand_user_id ? { brand_user_id: c.brand_user_id, brand_name: c.brand_name ?? '' } : {}) })] : []),
    { name: 'creatives', label: 'Nội dung', type: 'custom', help: now.creatives.length ? undefined : 'Một chiến dịch có thể có nhiều nội dung, mỗi nội dung một kiểu, chạy ở giờ và điểm WiFi khác nhau.', render: (v: Row[], set) =>
      <Contents value={v} set={set} pages={pages} places={places} hours={now.day_parts} split={now.split} onCreate={(p) => setMade((old) => [...old, p])} /> },
    ...(now.creatives.length > 1 && !now.creatives.some(hasPlan) ? [{ name: 'split', label: 'Cách chia nội dung', type: 'select' as const, required: true, options: Object.entries(SPLITS).map(([value, x]) => ({ value, label: x[0] })), help: SPLITS[now.split]![1] }] : []),
    { name: 'starts_on', label: 'Từ ngày', type: 'date', required: true, half: true }, { name: 'ends_on', label: 'Đến hết ngày', type: 'date', required: true, half: true },
    { name: 'wifi', label: 'Chạy ở mạng WiFi nào', type: 'custom', help: now.wifi.picked.length ? undefined : now.targets.length ? 'Chỉ chạy ở các nơi đã chọn trong "Tùy chọn thêm".' : 'Chưa chọn mạng nào thì chạy ở mọi mạng WiFi.', render: (v, set) => <Networks value={v} set={set} networks={ready.networks} /> },
    { name: 'targets', label: 'Chọn theo địa điểm, loại hoặc khu vực', extra: true, section: 'Nơi khác', type: 'custom', help: now.wifi.picked.length ? 'Chạy thêm ở các nơi này, ngoài các mạng WiFi đã chọn ở trên.' : 'Chọn theo loại hoặc xã phường thì địa điểm thêm sau cũng được áp dụng.', render: (v: Row[], set) => <Where value={v} set={set} places={{ ...places, network: [] }} limits /> },
    { name: 'audience', extra: true, label: 'Ai được xem', type: 'custom', section: 'Đối tượng', render: (v: Row | null, set) => v ? <Rules value={v} set={set} remove={() => set(null)} choices={ready} /> : <><p className="muted">Mọi khách.</p><button type="button" className="link" onClick={() => set({ op: 'and', rules: [fresh('os', ready)] })}>Chỉ hiện cho một nhóm khách</button></> },
    { name: 'weekdays', label: 'Ngày trong tuần', extra: true, section: 'Ngày và giờ', type: 'custom', render: (v: number[], set) => <Days value={v} set={set} /> },
    { name: 'day_parts', label: 'Khung giờ', extra: true, type: 'custom', help: 'Không có khung nào thì chạy cả ngày. Nhập 24:00 cho cuối ngày.', render: (v: Row[], set) => <Hours value={v} set={set} /> },
    { name: 'kpi_total', extra: true, label: 'Tổng lượt bấm tối đa', section: 'Giới hạn và ưu tiên', type: 'number', half: true, help: '0 = không giới hạn.' }, { name: 'kpi_daily', extra: true, label: 'Lượt bấm tối đa mỗi ngày', type: 'number', half: true, help: '0 = không giới hạn.' },
    { name: 'priority', extra: true, label: 'Ưu tiên (1 đến 10)', type: 'number', required: true, half: true, help: 'Số lớn được chọn trước.' }, { name: 'freq_cap_daily', extra: true, label: 'Mỗi khách xem tối đa mỗi ngày', type: 'number', half: true, help: '0 = không giới hạn.' },
    { name: 'session_limits', extra: true, section: 'Phiên của khách vào bằng chiến dịch này', label: 'Thời gian, tốc độ, dung lượng', type: 'custom', help: 'Để trống thì theo sóng, địa điểm và Wifi Network.', render: (x: Row, set) => <Limits value={x} set={set} /> },
    { name: 'brand_user_id', extra: true, section: 'Khác', label: 'Nhà quảng cáo', type: 'picker', source: '/partners?role=brand', labelFrom: 'brand_name', help: 'Tài khoản này xem được số liệu của chiến dịch.' },
    { name: 'landing_url', extra: true, label: 'Trang mở sau khi kết nối', help: 'Để trống thì dùng cấu hình của địa điểm.' },
    { name: 'pixel_partner', extra: true, label: 'Tên đối tác', section: 'Pixel theo dõi của bên thứ ba', help: 'Khách đọc tên này khi được hỏi. Pixel chỉ chạy với khách đánh dấu cho phép, nên số của đối tác thấp hơn số trong báo cáo.' },
    { name: 'pixel_impression', extra: true, label: 'Địa chỉ gọi khi khách xem' }, { name: 'pixel_click', extra: true, label: 'Địa chỉ gọi khi khách kết nối', help: 'Bắt đầu bằng https://. Biến dùng được: {campaign_id}, {location_id}, {ts}.' },
  ];
  const v: Row = { ...initial, split: initial.split ?? 'rotate', creatives: initial.creatives ?? [], targets: initial.targets.filter((g: Row) => !isWifi(g)), session_limits: initial.session_limits ?? {}, wifi: wifiOf(initial.targets, initial.plans ?? []) };
  // Sửa chiến dịch đã đặt gì trong phần ít dùng thì mở sẵn, để không ai tưởng là chưa đặt.
  const customised = !!(v.targets.length || v.audience || v.day_parts?.length || v.weekdays?.length < 7 || v.kpi_total || v.kpi_daily || v.freq_cap_daily || v.priority !== 5 || v.brand_user_id || v.landing_url || v.pixel_partner || Object.keys(v.session_limits).length);
  return <Form fields={fields} extraOpen={customised} initial={v} onCancel={onClose} submit={async (x) => {
    const missing = wifiError(x.wifi);
    if (missing) throw new Error(missing);
    onDone(await api<Row>(x.id ? 'PATCH' : 'POST', `/campaigns${x.id ? `/${x.id}` : ''}`, {
    ...x, wifi: undefined, targets: [...wifiTargets(x.wifi), ...x.targets], networks: plansToSave(x.wifi.plans, x.wifi.picked), split: x.creatives.length > 1 && !x.creatives.some(hasPlan) ? x.split : 'rotate', kpi_total: x.kpi_total ?? 0, kpi_daily: x.kpi_daily ?? 0, freq_cap_daily: x.freq_cap_daily ?? 0, creatives: x.creatives.map(({ name: _, approved: _a, ...c }: Row) => c) }));
  }} />;
}

const SPLITS: Record<string, [string, string]> = {
  rotate: ['Luân phiên', 'Mỗi lượt xem chọn một trang theo trọng số, khách quay lại có thể thấy trang khác.'],
  test: ['Thử nghiệm A/B, giữ nguyên tỉ lệ', 'Mỗi thiết bị chỉ thấy một trang. Khách được chia theo trọng số cho tới khi bạn chọn trang tốt hơn.'],
  auto: ['Thử nghiệm A/B, tự dồn khách', 'Mỗi trang có đủ 100 thiết bị xem thì khách mới được dồn dần cho trang có tỉ lệ bấm cao hơn.'],
};
function Experiment({ campaign, write, onDone }: { campaign: Row; write: boolean; onDone: () => void }) {
  const { data, error } = useLoad<Row>(`/campaigns/${campaign.id}/experiment`);
  const [pick, setPick] = useState<Row | null>(null);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!data) return <p className="form muted">Đang tải…</p>;
  const lead = data.variants.find((x: Row) => x.creative_id === data.winner);
  return <div className="form">
    {data.status === 'winner' ? <Notice kind="ok">"{lead.name}" có tỉ lệ bấm cao nhất, khả năng đúng {pct(lead.chance, 1)}.</Notice>
      : data.status === 'close' ? <Notice>Các trang chưa chênh nhau đủ rõ. Hãy để chạy thêm.</Notice>
        : <Notice>Đang thu thập số liệu. Mỗi trang cần ít nhất {num(data.min_devices)} thiết bị xem thì mới kết luận.</Notice>}
    <div className="table"><table><thead><tr><th>Trang quảng cáo</th><th className="right">Đang chia</th><th className="right">Bấm / xem</th><th className="right">Tỉ lệ bấm</th><th className="right">Khả năng tốt nhất</th>{write && <th><span className="sr">Thao tác</span></th>}</tr></thead>
      <tbody>{data.variants.map((x: Row) => <tr key={x.creative_id}><td className="strong">{x.name}</td><td className="right">{pct(x.share, 1)}</td><td className="right">{num(x.clicked)} / {num(x.devices)}</td><td className="right">{pct(x.clicked, x.devices)}</td>
        <td className="right">{data.status === 'collecting' ? 'Chưa đủ số liệu' : pct(x.chance, 1)}</td>{write && <td className="actions"><button className="link" onClick={() => setPick(x)}>Dùng trang này</button></td>}</tr>)}</tbody></table></div>
    <p className="muted">{data.since ? `Tính theo thiết bị, từ ${fmtTime(data.since)}. ` : 'Thử nghiệm bắt đầu khi chiến dịch chạy. '}Nên chạy đủ một tuần, vì khách ngày thường và cuối tuần có thể khác nhau. Đổi danh sách trang hoặc duyệt nội dung mới thì số liệu tính lại từ đầu.</p>
    {pick && <Confirm title="Kết thúc thử nghiệm" text={`Từ giờ chiến dịch chỉ hiện "${pick.name}". Các trang còn lại không bị xóa.`} action="Dùng trang này" onClose={() => setPick(null)} run={() => api('POST', `/campaigns/${campaign.id}/winner`, { creative_id: pick.creative_id }).then(onDone)} />}
  </div>;
}

export function newCampaign(targets: Row[] = []): Row {
  const iso = (n: number) => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000 + n * 86_400_000).toISOString().slice(0, 10);
  return { starts_on: iso(0), ends_on: iso(30), weekdays: [1, 2, 3, 4, 5, 6, 7], day_parts: [], targets, priority: 5, kpi_total: 0, kpi_daily: 0, freq_cap_daily: 0, audience: null };
}
const BULK: Record<string, string> = { start: 'Đã chạy', pause: 'Đã tạm dừng', extend: 'Đã đổi ngày kết thúc của' };
export function Campaigns({ me }: Props) {
  const [params, setParams] = useSearchParams();
  const [state, setState] = useState(params.get('status') ?? '');
  const [share, setShare] = useState<Row | null>(null);
  const [results, setResults] = useState<Row | null>(null);
  const [why, setWhy] = useState<Row | null>(null);
  const [customer, setCustomer] = useState('');
  const customers = useLoad<{ data: Row[] }>(can(me, 'customer:read') ? '/ad-customers?limit=200' : '');
  const [made, setMade] = useState<Row | null>(null);
  const navigate = useNavigate();
  const surveys = useLoad<{ data: Row[] }>(can(me, 'guest:read') ? '/surveys' : '');
  const surveyOf = (c: Row) => c.creatives.find((x: Row) => surveys.data?.data.some((s) => s.id === x.creative_id));
  const list = useList('/campaigns', `${state && `&status=${state}`}${customer && `&customer_id=${customer}`}`, true);
  const [picked, setPicked] = useState<string[]>([]);
  const [extending, setExtending] = useState(false);
  const [report, setReport] = useState<Row | null>(null);
  // Đổi bộ lọc hay chữ tìm thì bỏ chọn, để không làm nhầm với dòng đã khuất.
  useEffect(() => setPicked([]), [state, customer, list.q]);
  const asked = params.get('q');
  useEffect(() => { if (asked) { setState(''); setCustomer(''); } }, [asked]);
  const [edit, setEdit] = useState<Row | null>(null);
  const [remove, setRemove] = useState<Row | null>(null);
  const write = can(me, 'campaign:write');
  // Mở từ danh sách Wifi Network: sửa một chiến dịch, hoặc tạo chiến dịch cho mạng đó.
  // Mở từ đơn hàng hoặc trang khách hàng thì điền sẵn; tạo xong thì gắn vào dòng của đơn.
  const editId = params.get('edit'), network = params.get('network'), fresh = params.get('new');
  useEffect(() => {
    if (!write) return;
    if (editId) api<Row>('GET', `/campaigns/${editId}`).then(setEdit, alertError);
    else if (network) setEdit(newCampaign([{ type: 'network', target: network, kpi_daily: 0 }]));
    else if (fresh) startFrom(params.get('customer'), params.get('order'), params.get('item')).catch(alertError);
    if (editId || network || fresh) setParams({}, { replace: true });
  }, [editId, network, fresh]);
  const startFrom = async (customerId: string | null, order: string | null, item: string | null) => {
    const o = order ? await api<Row>('GET', `/ad-orders/${order}`) : null, line = o?.items.find((i: Row) => i.id === item);
    const c = customerId ? await api<Row>('GET', `/ad-customers/${customerId}`) : o && { id: o.customer_id, name: o.customer_name, brand_user_id: o.brand_user_id, brand_name: o.brand_name };
    setEdit({ ...newCampaign(), ...(c && { customer_id: c.id, customer_name: c.name, brand_user_id: c.brand_user_id, brand_name: c.brand_name }),
      ...(line && { name: line.name, kpi_total: line.pricing === 'cpc' ? line.quantity : 0, forOrder: { id: order, item, code: o!.code } }) });
  };
  const sell = can(me, 'order:write');
  const saved = async (c: Row) => {
    const link = edit?.forOrder, isNew = !edit?.id;
    done();
    if (link) await api('PUT', `/ad-orders/${link.id}/campaigns`, { links: [{ item_id: link.item, campaign_id: c.id }] }).then(() => navigate(`/orders/${link.id}`), alertError);
    else if (isNew && sell) setMade(c);
  };
  const done = () => { setEdit(null); customers.reload(); setRemove(null); list.reload(); };
  const bulk = (action: string, ends_on?: string) => api<Row>('POST', '/campaigns/bulk', { ids: picked, action, ends_on }).then((r) => { setReport({ action, ...r }); setPicked([]); setExtending(false); list.reload(); });
  const act = (c: Row, what: string) => api('POST', `/campaigns/${c.id}/${what}`).then(list.reload, alertError);
  const kpi = (n: number, max: number, unit: string) => max ? <div className="kpi"><span>{num(n)} / {num(max)} {unit}</span><i><b style={{ width: `${Math.min(100, (n / max) * 100)}%` }} /></i></div> : null;
  return (
    <Page title="Chiến dịch" intro={write ? 'Chọn trang nào hiện ở đâu, lúc nào, cho ai. Thay đổi có hiệu lực ngay ở cổng khách.' : undefined}
      actions={write && <button onClick={() => setEdit(newCampaign())}>Tạo chiến dịch</button>}>
      {made && <Notice kind="ok">Đã tạo chiến dịch "{made.name}". <button className="link" onClick={() => navigate(`/orders?campaigns=${made.id}`)}>Tạo đơn hàng</button> <button className="link" onClick={() => setMade(null)}>Đóng</button></Notice>}
      {report && <Notice kind={report.failed.length ? 'warn' : 'ok'}>{BULK[report.action]} {num(report.done)} chiến dịch.{report.failed.length > 0 && <> Chưa làm được {num(report.failed.length)}: {report.failed.map((f: Row) => `${f.name} (${f.reason})`).join('; ')}.</>} <button className="link" onClick={() => setReport(null)}>Đóng</button></Notice>}
      {picked.length > 0 && <div className="bulk" role="region" aria-label="Việc với các chiến dịch đã chọn"><strong>Đã chọn {num(picked.length)}</strong><button onClick={() => bulk('start').catch(alertError)}>Chạy</button><button onClick={() => bulk('pause').catch(alertError)}>Tạm dừng</button><button onClick={() => setExtending(true)}>Đổi ngày kết thúc</button>{sell && <button onClick={() => navigate(`/orders?campaigns=${picked.join(',')}`)}>Tạo đơn hàng</button>}<button className="link" onClick={() => setPicked([])}>Bỏ chọn</button></div>}
      <List list={list} filters={<>{!!customers.data?.data.length && <label className="inline">Khách hàng <select value={customer} onChange={(e) => setCustomer(e.target.value)}><option value="">Tất cả</option>{customers.data.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}<label className="inline">Trạng thái <select value={state} onChange={(e) => setState(e.target.value)}><option value="">Tất cả</option>{Object.entries(STATES).map(([k, v]) => <option key={k} value={k}>{v[1]}</option>)}</select></label></>} pick={write ? { ids: picked, set: setPicked } : undefined} search={me.role === 'location_owner' ? 'Tìm theo tên' : 'Tìm theo tên, khách hàng'} empty={customer || state ? 'Không có chiến dịch nào khớp bộ lọc.' : write ? 'Chưa có chiến dịch nào. Khách đang thấy trang kết nối mặc định.' : 'Chưa có chiến dịch nào dành cho bạn.'}
        columns={[
          { label: 'Tên', cell: (c) => <><span className="strong">{c.name}</span><small>{c.creatives.map((x: Row) => x.name).join(', ')}</small></> },
          ...(me.role === 'location_owner' ? [] : [{ label: 'Khách hàng', cell: (c: Row) => <>{!c.customer_id ? <span className="muted">Chưa gán</span> : can(me, 'customer:read') ? <Link to={`/customers/${c.customer_id}`}>{c.customer_name}</Link> : c.customer_name}
            {c.ad_order ? <small><Link to={`/orders/${c.ad_order.id}`}>{c.ad_order.code}</Link></small> : sell && <small><Link to={`/orders?campaigns=${c.id}`}>Tạo đơn hàng</Link></small>}</> }]),
          { label: 'Trạng thái', cell: (c) => <><Tag kind={STATES[c.state]![0]}>{STATES[c.state]![1]}</Tag><small><button className="link nowrap" onClick={() => setWhy(c)}>Vì sao chưa hiện?</button></small></> },
          { label: 'Lịch', cell: (c) => <>{fmtDate(c.starts_on)} đến {fmtDate(c.ends_on)}<small>{c.day_parts.map((p: Row) => `${p.from}–${p.to}`).join(', ')}</small></> },
          { label: 'Xem', right: true, cell: (c) => num(c.impressions) },
          { label: 'Bấm', right: true, cell: (c) => <>{num(c.clicks)}<small>{pct(c.clicks, c.impressions)}</small></> },
          { label: 'KPI', cell: (c) => c.kpi_total || c.kpi_daily ? <>{kpi(c.clicks_today, c.kpi_daily, 'hôm nay')}{kpi(c.clicks, c.kpi_total, 'tổng')}</> : <span className="muted">Không giới hạn</span> },
        ]}
        actions={me.role === 'location_owner' ? undefined : (c) => <>{write && (c.status === 'active' ? <button className="link" onClick={() => act(c, 'pause')}>Tạm dừng</button> : <button className="link" onClick={() => act(c, 'start')}>Chạy</button>)}{write && <button className="link" onClick={() => setEdit(c)}>Sửa</button>}
          <More label={c.name} items={[surveyOf(c) && ['Kết quả khảo sát', () => navigate(`/surveys?page=${surveyOf(c).creative_id}`)], c.split !== 'rotate' && ['Kết quả A/B', () => setResults(c)], ['Chia sẻ báo cáo', () => setShare(c)], write && ['Nhân bản', () => act(c, 'clone')], write && c.status !== 'active' && ['Xóa', () => setRemove(c)]]} /></>} />
      {extending && <Dialog title={`Đổi ngày kết thúc của ${num(picked.length)} chiến dịch`} onClose={() => setExtending(false)}><Form initial={{}} onCancel={() => setExtending(false)} fields={[{ name: 'ends_on', label: 'Ngày kết thúc mới', type: 'date', required: true }]} submit={(v) => bulk('extend', v.ends_on)} /></Dialog>}
      {why && <Dialog title={`Vì sao chưa hiện? ${why.name}`} onClose={() => setWhy(null)}><Why campaign={why} write={write} onEdit={() => { setEdit(why); setWhy(null); }} onStart={() => { setWhy(null); act(why, 'start'); }} /></Dialog>}
      {share && <Dialog title={`Chia sẻ báo cáo: ${share.name}`} onClose={() => setShare(null)}><Share kind="campaign" id={share.id} /></Dialog>}
      {results && <Dialog title={`Kết quả A/B: ${results.name}`} onClose={() => setResults(null)} wide><Experiment campaign={results} write={write} onDone={() => { setResults(null); list.reload(); }} /></Dialog>}
      {edit && <Dialog title={edit.id ? 'Sửa chiến dịch' : 'Tạo chiến dịch'} onClose={() => setEdit(null)} wide><CampaignForm me={me} initial={edit} onDone={(c) => { void saved(c); }} onClose={() => setEdit(null)} /></Dialog>}
      {remove && <Confirm title="Xóa chiến dịch" text={`Xóa "${remove.name}"? Số liệu đã có vẫn được giữ trong báo cáo.`} action="Xóa" onClose={() => setRemove(null)} run={() => api('DELETE', `/campaigns/${remove.id}`).then(done)} />}
    </Page>
  );
}

const WHY_TITLE: Record<string, ['error' | 'warn' | 'ok', string]> = { off: ['error', 'Lúc này không khách nào thấy chiến dịch.'], partly: ['warn', 'Chiến dịch đang hiện, nhưng không phải với mọi khách.'], on: ['ok', 'Chiến dịch đang hiện bình thường.'] };
const WHY_LEVEL: Record<string, ['' | 'warn' | 'bad', string]> = { stop: ['bad', 'Đang chặn'], part: ['warn', 'Một phần'], note: ['', 'Lưu ý'] };
function Why({ campaign, write, onEdit, onStart }: { campaign: Row; write: boolean; onEdit: () => void; onStart: () => void }) {
  const { data, error, reload } = useLoad<Row>(`/campaigns/${campaign.id}/why`);
  if (error) return <div className="form"><Notice kind="error">{error} <button className="link" onClick={reload}>Thử lại</button></Notice></div>;
  if (!data) return <p className="muted form">Đang kiểm tra…</p>;
  const fix = (r: Row) => !write || !r.fix ? null
    : r.fix === 'start' ? <button className="link" onClick={onStart}>Chạy</button>
      : r.fix === 'creatives' ? <Link to="/creatives">Mở Trang quảng cáo</Link>
        : r.fix === 'locations' ? <Link to="/locations">Mở Địa điểm</Link>
          : <button className="link" onClick={onEdit}>{r.fix === 'priority' ? 'Đổi mức ưu tiên' : 'Sửa chiến dịch'}</button>;
  const [kind, title] = WHY_TITLE[data.state]!;
  return (
    <div className="form">
      <Notice kind={kind}>{title}</Notice>
      <ul className="why">{data.reasons.map((r: Row) => <li key={r.text}><Tag kind={WHY_LEVEL[r.level]![0]}>{WHY_LEVEL[r.level]![1]}</Tag><div><p className="strong">{r.text}</p><p className="muted">{r.help}</p>{fix(r)}</div></li>)}</ul>
      <p className="muted">{data.last_shown_at ? `Đã hiện ${num(data.impressions)} lượt, gần nhất lúc ${fmtTime(data.last_shown_at)}.` : 'Chưa có lượt hiện nào.'} Kiểm tra lúc {fmtTime(data.checked_at)}. <button className="link" onClick={reload}>Kiểm tra lại</button></p>
    </div>
  );
}

// ---- Voucher
const VOUCHER: Record<string, ['' | 'ok' | 'warn' | 'bad', string]> = { unused: ['', 'Chưa dùng'], active: ['ok', 'Đang dùng'], expired: ['warn', 'Hết hạn'], revoked: ['bad', 'Thu hồi'] };
const span = (m: number) => (m % 1440 === 0 ? `${m / 1440} ngày` : m % 60 === 0 ? `${m / 60} giờ` : `${m} phút`);
export function Vouchers({ me }: Props) {
  const list = useList('/voucher-batches', '', true);
  const [creating, setCreating] = useState(false);
  const [view, setView] = useState<Row | null>(null);
  const navigate = useNavigate();
  const owner = me.role === 'location_owner';
  const write = can(me, 'voucher:write');
  return (
    <Page title="Voucher" intro="Mã vào WiFi để in và phát cho khách. Trang quảng cáo cần có khối Voucher để khách nhập mã." actions={write && <button onClick={() => setCreating(true)}>Tạo lô voucher</button>}>
      <List list={list} search="Tìm theo tên lô" empty="Chưa có lô voucher nào."
        columns={[
          { label: 'Lô', cell: (b) => <><button className="link strong" onClick={() => setView(b)}>{b.name}</button><small>{b.location_name ?? 'Mọi địa điểm'}</small></> },
          { label: 'Thời lượng', cell: (b) => <>{span(b.duration_min)}<small>{b.expire_from === 'created' ? 'tính từ lúc tạo' : 'tính từ lần dùng đầu'}</small></> },
          { label: 'Thiết bị mỗi mã', right: true, cell: (b) => b.devices_per_code || 'Không giới hạn' },
          { label: 'Chưa dùng', right: true, cell: (b) => num(b.unused) }, { label: 'Đang dùng', right: true, cell: (b) => num(b.active) }, { label: 'Hết hạn', right: true, cell: (b) => num(b.expired) }, { label: 'Thu hồi', right: true, cell: (b) => num(b.revoked) },
        ]} actions={(b) => <button className="link" onClick={() => navigate(`/vouchers/${b.id}/print`)}>In phiếu</button>} />
      {creating && <Dialog title="Tạo lô voucher" onClose={() => setCreating(false)}>
        <Form initial={{ quantity: 50, devices_per_code: 1, duration: '1440', expire_from: 'first_use', length: 8, alphabet: 'mixed', down_kbps: 0, up_kbps: 0, quota_mb: 0 }} submitLabel="Tạo" onCancel={() => setCreating(false)} fields={(v) => [
          { name: 'name', label: 'Tên lô', required: true }, { name: 'location_id', label: 'Địa điểm dùng được', type: 'picker', source: '/locations', labelFrom: 'location_name', required: owner, help: owner ? undefined : 'Để trống thì dùng ở mọi địa điểm.' },
          { name: 'quantity', label: 'Số mã', type: 'number', required: true, half: true }, { name: 'devices_per_code', label: 'Thiết bị mỗi mã', type: 'number', half: true, help: '0 = không giới hạn.' },
          { name: 'duration', label: 'Thời lượng', type: 'select', required: true, half: true, options: [480, 1440, 2880, 5760, 10080].map((m) => ({ value: String(m), label: span(m) })).concat({ value: 'other', label: 'Khác' }) },
          ...(v.duration === 'other' ? [{ name: 'minutes', label: 'Số phút', type: 'number' as const, required: true, half: true }] : []),
          { name: 'expire_from', label: 'Tính từ', type: 'select', required: true, half: true, options: [{ value: 'first_use', label: 'Lần dùng đầu tiên' }, { value: 'created', label: 'Lúc tạo' }] },
          { name: 'ssid', label: 'Tên WiFi (SSID)', help: 'In lên phiếu kèm mã QR để khách vào đúng mạng.' },
          { name: 'prefix', label: 'Tiền tố mã', half: true }, { name: 'length', label: 'Độ dài mã', type: 'number', required: true, half: true },
          { name: 'alphabet', label: 'Kiểu mã', type: 'select', required: true, options: [{ value: 'mixed', label: 'Chữ và số' }, { value: 'number', label: 'Chỉ số' }, { value: 'letter', label: 'Chỉ chữ' }] },
          { name: 'down_kbps', label: 'Tốc độ tải xuống', type: 'number', unit: 'kbps', half: true, help: '0 = theo Wifi Network.' }, { name: 'up_kbps', label: 'Tốc độ tải lên', type: 'number', unit: 'kbps', half: true }, { name: 'quota_mb', label: 'Dung lượng', type: 'number', unit: 'MB', half: true },
        ]} submit={({ duration, minutes, location_name: _, ...v }) => api('POST', '/voucher-batches', { ...v, devices_per_code: v.devices_per_code ?? 0, down_kbps: v.down_kbps ?? 0, up_kbps: v.up_kbps ?? 0, quota_mb: v.quota_mb ?? 0, duration_min: duration === 'other' ? minutes : Number(duration) }).then(() => { setCreating(false); list.reload(); })} /></Dialog>}
      {view && <Dialog title={view.name} onClose={() => { setView(null); list.reload(); }} wide><Codes batch={view} write={write} /></Dialog>}
    </Page>
  );
}
function Codes({ batch, write }: { batch: Row; write: boolean }) {
  const list = useList('/vouchers', `&batch_id=${batch.id}`);
  const [error, setError] = useState('');
  return <div className="form">{error && <Notice kind="error">{error}</Notice>}<List list={list} search="Tìm mã" empty="Lô này không có mã." columns={[
    { label: 'Mã', cell: (v) => <span className="mono">{v.code}</span> }, { label: 'Trạng thái', cell: (v) => <Tag kind={VOUCHER[v.state]![0]}>{VOUCHER[v.state]![1]}</Tag> },
    { label: 'Thiết bị', right: true, cell: (v) => `${v.devices}${v.devices_per_code ? ` / ${v.devices_per_code}` : ''}` }, { label: 'Hết hạn', cell: (v) => fmtTime(v.expires_at) },
  ]} actions={(v) => write && ['unused', 'active'].includes(v.state) && <button className="link" onClick={() => api('POST', `/vouchers/${v.id}/revoke`).then(list.reload, (e) => setError(messageOf(e)))}>Thu hồi</button>} /></div>;
}
export function PrintVouchers() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: batches, error } = useLoad<{ data: Row[] }>('/voucher-batches?limit=200');
  const { data: codes, error: e2 } = useLoad<{ data: Row[] }>(`/vouchers?batch_id=${id}&limit=10000`);
  const [qr, setQr] = useState('');
  const b = batches?.data.find((x) => x.id === id);
  useEffect(() => { if (b?.ssid) QRCode.toDataURL(`WIFI:T:nopass;S:${b.ssid.replace(/([\\;,:"])/g, '\\$1')};;`, { margin: 0, width: 160 }).then(setQr, alertError); }, [b?.ssid]);
  if (error || e2) return <Notice kind="error">{error || e2}</Notice>;
  if (!b || !codes) return <p className="muted">Đang tải…</p>;
  const usable = codes.data.filter((v) => v.state === 'unused');
  const csv = () => {
    const rows = [['Mã', 'Trạng thái', 'Số thiết bị đã dùng', 'Hết hạn'], ...codes.data.map((v) => [v.code, VOUCHER[v.state]![1], v.devices, fmtTime(v.expires_at)])];
    // Dấu BOM để Excel đọc đúng tiếng Việt.
    const url = URL.createObjectURL(new Blob(['\ufeff' + rows.map((r) => r.join(',')).join('\r\n')], { type: 'text/csv' }));
    Object.assign(document.createElement('a'), { href: url, download: 'voucher.csv' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <Page title={`In phiếu: ${b.name}`} intro={`${num(usable.length)} mã chưa dùng. Chọn khổ A4 khi in, hoặc chọn lưu thành PDF.`} actions={<><button className="quiet" onClick={() => navigate('/vouchers')}>Quay lại</button><button className="quiet" onClick={csv}>Tải CSV</button><button onClick={() => window.print()}>In</button></>}>
    <ul className="tickets">{usable.map((v) => <li key={v.id}><div><p>{b.ssid ? <>WiFi: <strong>{b.ssid}</strong></> : 'WiFi'}</p><p className="code">{v.code}</p><p>Dùng trong {span(b.duration_min)}{b.devices_per_code ? `, ${b.devices_per_code} thiết bị` : ''}</p></div>{qr && <img src={qr} alt="Mã QR để vào WiFi" />}</li>)}</ul>
  </Page>;
}

// ---- Khách
const SOURCE: Record<string, string> = { survey: 'Khảo sát', otp: 'Mã điện thoại', google: 'Google', facebook: 'Facebook', zalo: 'Zalo' };
const GENDER: Record<string, string> = { male: 'Nam', female: 'Nữ', other: 'Khác' };
const EVENT: Record<string, string> = { impression: 'Xem trang', click: 'Bấm quảng cáo', auth_success: 'Kết nối thành công', auth_error: 'Thiết bị lỗi', survey_submit: 'Trả lời khảo sát' };
const PURPOSE: Record<string, string> = { wifi: 'cung cấp WiFi', stats: 'thống kê', marketing: 'nhận ưu đãi' };
export function Guests({ me }: Props) {
  const [source, setSource] = useState('');
  const [gender, setGender] = useState('');
  const [params] = useSearchParams();
  const [segment, setSegment] = useState(params.get('segment') ?? '');
  const { data: segments } = useLoad<{ data: Row[] }>('/segments?limit=200');
  const list = useList('/guests', (source && `&source=${source}`) + (gender && `&gender=${gender}`) + (segment && `&segment_id=${segment}`));
  const [view, setView] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  return (
    <Page title="Khách" intro="Khách đã đồng ý chia sẻ thông tin qua khảo sát, mã điện thoại hoặc đăng nhập mạng xã hội." actions={<>{can(me, 'guest:export') && <button className="quiet" onClick={() => setExporting(true)}>Xuất Excel</button>}</>}>
      <List list={list} search="Tìm theo tên hoặc số điện thoại đầy đủ" filters={<div className="filters"><label>Nguồn <select value={source} onChange={(e) => setSource(e.target.value)}><option value="">Tất cả</option>{Object.entries(SOURCE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Giới tính <select value={gender} onChange={(e) => setGender(e.target.value)}><option value="">Tất cả</option>{Object.entries(GENDER).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        {!!segments?.data.length && <label>Nhóm <select value={segment} onChange={(e) => setSegment(e.target.value)}><option value="">Tất cả</option>{segments.data.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}</div>} empty="Chưa có khách nào. Khách xuất hiện ở đây khi trang quảng cáo có khảo sát hoặc xác thực bằng số điện thoại."
        columns={[
          { label: 'Khách', cell: (g) => <><span className="strong">{g.display_name || 'Chưa có tên'}</span><small>{[GENDER[g.gender], g.birth_year && `sinh ${g.birth_year}`].filter(Boolean).join(', ')}</small></> },
          { label: 'Liên hệ', cell: (g) => <>{g.phone_mask}<small>{g.email_mask}</small></> }, { label: 'Nguồn', cell: (g) => SOURCE[g.source] },
          { label: 'Lượt ghé', right: true, cell: (g) => num(g.visits) }, { label: 'Lần cuối', cell: (g) => <>{fmtTime(g.last_seen_at)}<small>{g.last_location}</small></> },
          { label: 'Đồng ý', cell: (g) => g.consented ? <Tag kind="ok">Còn hiệu lực</Tag> : <Tag kind="warn">Đã rút</Tag> },
        ]} actions={can(me, 'guest:write') ? (g) => <button className="link" onClick={() => setView(g.id)}>Chi tiết</button> : undefined} />
      {view && <Dialog title="Chi tiết khách" onClose={() => setView(null)} wide><Guest id={view} onRemoved={() => { setView(null); list.reload(); }} /></Dialog>}
      {exporting && <Dialog title="Xuất dữ liệu khách" onClose={() => setExporting(false)}><Form fields={[{ name: 'reason', label: 'Lý do xuất', type: 'textarea', required: true, help: 'Lý do được ghi vào nhật ký. File chỉ gồm khách đồng ý nhận ưu đãi' + (segment ? `, trong nhóm "${segments?.data.find((s) => s.id === segment)?.name ?? ''}".` : '.') }]} initial={{}} submitLabel="Xuất" onCancel={() => setExporting(false)} submit={(v) => download('/guests/export', 'khach.xlsx', { ...v, segment_id: segment || null }).then(() => setExporting(false))} /></Dialog>}
    </Page>
  );
}
export function Segments({ me }: Props) {
  const list = useList('/segments');
  const navigate = useNavigate();
  const [edit, setEdit] = useState<Row | null>(null);
  const [remove, setRemove] = useState<Row | null>(null);
  const write = can(me, 'guest:write');
  const done = () => { setEdit(null); setRemove(null); list.reload(); };
  return (
    <Page title="Nhóm khách" intro="Lưu một bộ điều kiện để lọc khách, xuất danh sách và nhắm chiến dịch. Khách tự vào hoặc ra khỏi nhóm khi thông tin của họ thay đổi."
      actions={<>{write && <button onClick={() => setEdit({})}>Tạo nhóm</button>}</>}>
      <List list={list} search="Tìm theo tên" empty="Chưa có nhóm nào." columns={[
        { label: 'Tên', cell: (s) => <span className="strong">{s.name}</span> }, { label: 'Chiến dịch đang dùng', right: true, cell: (s) => num(s.campaigns) }, { label: 'Sửa gần nhất', cell: (s) => fmtTime(s.updated_at) },
      ]} actions={(s) => <><button className="link" onClick={() => navigate(`/guests?segment=${s.id}`)}>Xem khách</button>{write && <><button className="link" onClick={() => setEdit(s)}>Sửa</button><button className="link" onClick={() => setRemove(s)}>Xóa</button></>}</>} />
      {edit && <Dialog title={edit.id ? 'Sửa nhóm khách' : 'Tạo nhóm khách'} onClose={() => setEdit(null)} wide><SegmentForm initial={edit} onDone={done} onClose={() => setEdit(null)} /></Dialog>}
      {remove && <Confirm title="Xóa nhóm khách" text={`Xóa nhóm "${remove.name}"? Hồ sơ khách không bị ảnh hưởng.`} action="Xóa" onClose={() => setRemove(null)} run={() => api('DELETE', `/segments/${remove.id}`).then(done)} />}
    </Page>
  );
}
function SegmentForm({ initial, onDone, onClose }: { initial: Row; onDone: () => void; onClose: () => void }) {
  const a = useLoad<{ data: Row[] }>('/campaigns?limit=200'), b = useLoad<{ data: Row[] }>('/locations?limit=200');
  if (a.error || b.error) return <div className="form"><Notice kind="error">{a.error || b.error}</Notice></div>;
  if (!a.data || !b.data) return <p className="form muted">Đang tải…</p>;
  const choices = { campaigns: a.data.data, locations: b.data.data };
  return <Form initial={{ rules: { op: 'and', rules: [{ field: 'visits_total', cmp: '>', value: 1 }] }, ...initial }} onCancel={onClose} fields={[
    { name: 'name', label: 'Tên nhóm', required: true },
    { name: 'rules', label: 'Điều kiện', type: 'custom', render: (v: Row, set) => <><Rules value={v} set={set} choices={choices} /><SegmentSize rules={v} /></> },
  ]} submit={({ name, rules }) => api(initial.id ? 'PATCH' : 'POST', `/segments${initial.id ? `/${initial.id}` : ''}`, { name, rules }).then(onDone)} />;
}
function SegmentSize({ rules }: { rules: Row }) {
  const [text, setText] = useState('');
  const key = JSON.stringify(rules);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => api('POST', '/segments/preview', { rules: JSON.parse(key) }).then(
      (r) => live && setText(`Hiện có ${num(r.guests)} khách khớp, trong đó ${num(r.marketing)} khách đồng ý nhận ưu đãi.`), (e) => live && setText(messageOf(e))), 400);
    return () => { live = false; clearTimeout(t); };
  }, [key]);
  return <p className="muted" role="status">{text}</p>;
}
function Guest({ id, onRemoved }: { id: string; onRemoved: () => void }) {
  const { data: g, error } = useLoad<Row>(`/guests/${id}`);
  const [removing, setRemoving] = useState(false);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!g) return <p className="form muted">Đang tải…</p>;
  const facts: [string, string][] = [['Tên', g.display_name], ['Điện thoại', g.phone], ['Email', g.email], ['Đăng nhập bằng', g.logins.join(', ')], ['Từ chối nhận tin', fmtTime(g.marketing_off_at)], ['Giới tính', GENDER[g.gender] ?? ''], ['Năm sinh', g.birth_year ?? ''], ['Sinh nhật', g.birthday], ['Lần đầu', fmtTime(g.first_seen_at)], ['Lần cuối', fmtTime(g.last_seen_at)]];
  return <div className="form"><p className="muted">Lần xem này đã được ghi vào nhật ký.</p>
    <dl className="facts">{facts.filter((f) => f[1]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    {g.answers.length > 0 && <><h3>Trả lời khảo sát</h3><dl className="facts">{g.answers.map((a: Row) => <div key={a.question + a.answered_at}><dt>{a.question}</dt><dd>{[a.value].flat().join(', ')}</dd></div>)}</dl></>}
    <h3>Lịch sử đồng ý</h3><ul className="lines">{g.consents.map((c: Row) => <li key={c.granted_at}>{fmtTime(c.granted_at)}: {c.purposes.map((p: string) => PURPOSE[p] ?? p).join(', ')} (chính sách bản {c.policy_version}){c.withdrawn_at && <>, đã rút {fmtTime(c.withdrawn_at)}</>}</li>)}</ul>
    {g.messages.length > 0 && <><h3>Tin đã gửi</h3><ul className="lines">{g.messages.map((m: Row) => <li key={m.sent_at}>{fmtTime(m.sent_at)}: {m.name} (qua {m.channel === 'sms' ? 'SMS' : 'Zalo'})</li>)}</ul></>}
    <h3>Dòng thời gian</h3><ul className="lines">{g.timeline.map((e: Row, i: number) => <li key={i}>{fmtTime(e.ts)}: {EVENT[e.type]}{e.location_name && ` tại ${e.location_name}`}{e.campaign_name && `, ${e.campaign_name}`}</li>)}</ul>
    <footer><button className="danger" onClick={() => setRemoving(true)}>Xóa dữ liệu khách</button></footer>
    {removing && <Confirm title="Xóa dữ liệu khách" text="Xóa hẳn thông tin cá nhân của khách này, không khôi phục được. Số liệu tổng vẫn giữ nguyên." action="Xóa" onClose={() => setRemoving(false)} run={() => api('DELETE', `/guests/${id}`).then(onRemoved)} />}
  </div>;
}

// ---- Cấu hình
export function Settings({ onBrand }: { onBrand: () => void }) {
  const { data, error } = useLoad<Row>('/settings');
  const [saved, setSaved] = useState(false);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!data) return <p className="muted">Đang tải…</p>;
  const logins = [{ value: 'off', label: 'Tắt' }, ...data.social_channels.map((c: Row) => ({ value: c.id, label: c.name }))];
  const channels = [{ value: 'off', label: 'Tắt' }, ...data.channels.map((c: Row) => ({ value: c.id, label: c.name }))];
  return <Page title="Cấu hình"><Brand settings={data} onSaved={onBrand} /><Domain />{saved && <Notice kind="ok">Đã lưu.</Notice>}<section className="panel narrow"><h2>Dữ liệu khách và kênh gửi tin</h2><Form initial={data} fields={[
    { name: 'policy', label: 'Chính sách dữ liệu', type: 'textarea', help: `Khách đọc trước khi đồng ý chia sẻ thông tin. ${data.policy_version ? `Đang dùng bản ${data.policy_version}. ` : 'Chưa có chính sách nên chưa dùng được khảo sát và OTP. '}Sửa nội dung sẽ tạo bản mới, bản cũ vẫn được giữ.` },
    { name: 'privacy_contact', label: 'Liên hệ về dữ liệu cá nhân', help: 'Email hoặc số điện thoại hiện trên trang chính sách.' },
    { name: 'incident_email', label: 'Email nhận tin sự cố', type: 'email', help: 'Gửi khi có điểm phát mất kết nối. Để trống là không gửi.' },
    { name: 'retention_months', label: 'Giữ hồ sơ khách không quay lại', type: 'number', required: true, unit: 'tháng', half: true, help: 'Quá thời hạn này hồ sơ tự xóa.' },
    { name: 'otp_sms', label: 'Gửi qua SMS', type: 'select', required: true, options: channels, section: 'SMS và Zalo: mã xác thực, tin chăm sóc khách' }, { name: 'otp_zalo', label: 'Gửi qua Zalo', type: 'select', required: true, options: channels },
    ...['google', 'facebook', 'zalo'].map((k, i): Field => ({ name: `social_${k}`, label: SOURCE[k]!, type: 'select', required: true, options: logins, ...(i ? {} : { section: 'Khách đăng nhập WiFi bằng mạng xã hội', help: 'Chỉ bật giả lập để thử. Khách thật cần ứng dụng đăng ký với từng nhà cung cấp.' }) })),
  ]} submit={({ channels: _a, social_channels: _d, policy_version: _b, policy_at: _c, ...v }) => { setSaved(false); return api('PUT', '/settings', v).then(() => setSaved(true)); }} /></section></Page>;
}
