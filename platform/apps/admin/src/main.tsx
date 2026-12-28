// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { CSSProperties, ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router';
import { api, ApiError, getTenant, login, logout, refresh, Row, setSignedOut, setTenant } from './api';
import { CreativeEditor, Creatives } from './creatives';
import { InfoBar } from './copyright';
import { Reports } from './dashboard';
import { UnitHome } from './home';
import { Campaigns, Guests, PrintVouchers, Segments, Settings, Vouchers } from './marketing';
import { Care } from './care';
import { CustomerPage, Customers } from './customers';
import { CareRules } from './care-rules';
import { Incidents } from './incidents';
import { Readiness } from './readiness';
import { Integrations } from './integrations';
import { QuickSearch } from './search';
import { SystemHome } from './system';
import { Loyalty } from './loyalty';
import { Surveys } from './surveys';
import { BrandHome, isPartner, OwnerHome } from './partner';
import { PlacesOnMap } from './places';
import { OrderPage, Orders, Packages, Revenue } from './sales';
import { AccessPoints, Audit, Locations, Networks, roleOf, Tenants, User } from './pages';
import { AccessGroups, Users } from './users';
import { TwoFactor } from './two-factor';
import { Dialog, Form, messageOf, Notice, Safe, Tag } from './ui';
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import './style.css';

const Mark = () => <svg className="mark" viewBox="0 0 48 48" aria-hidden="true"><path d="M6 19a26 26 0 0 1 36 0M12.5 26a17 17 0 0 1 23 0M19 33a8 8 0 0 1 10 0" /><circle cx="24" cy="39" r="2.6" /></svg>;
const Gate = ({ title, logo, children }: { title: string; logo?: string | null; children: ReactNode }) => <div className="door">
  <aside><Mark /><p className="name">WiFi Marketing</p><p>Quản lý điểm phát WiFi, chiến dịch quảng cáo và khách hàng trong một nơi.</p><svg className="waves" viewBox="0 0 400 400" aria-hidden="true">{[60, 120, 180, 240, 300].map((r) => <circle key={r} cx="400" cy="400" r={r} />)}</svg></aside>
  <main className="gate">{logo ? <img className="logo" src={`/media/${logo}/480`} alt="" /> : <Mark />}<h1>{title}</h1>{children}</main></div>;

function Login({ onDone }: { onDone: () => void }) {
  const [forgot, setForgot] = useState(false);
  const [sent, setSent] = useState('');
  const [first, setFirst] = useState<Row | null>(null);
  const [brand, setBrand] = useState<Row>({ name: '', logo: null });
  // Mở từ tên miền riêng thì trang đăng nhập mang tên và logo của đơn vị.
  useEffect(() => { fetch('/portal/v1/brand').then((r) => r.json()).then((b) => b.name && setBrand(b), () => {}); }, []);
  if (first) return <Gate title="Nhập mã xác thực"><Form key="code" fields={[{ name: 'code', label: 'Mã trong ứng dụng xác thực', code: true, required: true, help: 'Mất điện thoại thì nhập một mã dự phòng.' }]} initial={{}} submitLabel="Đăng nhập" submit={(v) => login(first.login, first.password, v.code).then(onDone)} />
    <button className="link" onClick={() => setFirst(null)}>Quay lại đăng nhập</button></Gate>;
  if (forgot) return <Gate title="Quên mật khẩu">{sent ? <Notice kind="ok">{sent}</Notice> : <Form key="forgot" fields={[{ name: 'email', label: 'Email của tài khoản', type: 'email', required: true }]} initial={{}} submitLabel="Gửi liên kết đặt lại" submit={(v) => api('POST', '/auth/password/forgot', v).then((r) => setSent(r.message))} />}
    <button className="link" onClick={() => { setForgot(false); setSent(''); }}>Quay lại đăng nhập</button></Gate>;
  return <Gate title={brand.name || 'WiFi Marketing'} logo={brand.logo}><Form key="login" fields={[{ name: 'login', label: 'Tên đăng nhập hoặc email', required: true }, { name: 'password', label: 'Mật khẩu', type: 'password', required: true }]} initial={{ login: '', password: '' }} submitLabel="Đăng nhập" submit={(v) => login(v.login, v.password).then(onDone, (e) => { if (e instanceof ApiError && e.code === 'CODE_REQUIRED') setFirst(v); else throw e; })} />
    <button className="link" onClick={() => setForgot(true)}>Quên mật khẩu?</button></Gate>;
}
function Reset() {
  const [token] = useState(() => location.hash.slice(1));
  const [done, setDone] = useState(false);
  useEffect(() => history.replaceState(null, '', location.pathname), []); // không để mã nằm lại trên thanh địa chỉ
  return <Gate title="Đặt mật khẩu mới">{done ? <Notice kind="ok">Đã đổi mật khẩu.</Notice> : <Form fields={[{ name: 'password', label: 'Mật khẩu mới', type: 'password', required: true, help: 'Ít nhất 10 ký tự, có chữ và số.' }]} initial={{}} submitLabel="Đổi mật khẩu" submit={(v) => api('POST', '/auth/password/reset', { ...v, token }).then(() => setDone(true))} />}
    <a href="/admin/">Về trang đăng nhập</a></Gate>;
}

type Menu = [string, [string, string, string][]][];
/** Màu và biểu tượng của từng phân hệ. Phân hệ nằm ở thanh bên trái, các mục của phân hệ đang mở nằm ở thanh trên cùng. */
const PARTS: Record<string, [string, ReactNode]> = {
  'Tổng quan': ['#0a7d55', <path d="M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-6h4v6" />],
  'Quảng cáo': ['#d1440c', <path d="M4 10v4h3l7 4V6l-7 4zM17.5 9a4 4 0 0 1 0 6M8 14l1 5" />],
  'Kinh doanh': ['#8440c4', <path d="M4 20h16M6 16v-4M11 16V8M16 16V5" />],
  'Khách hàng': ['#cc2f68', <path d="M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19a6 6 0 0 1 12 0M16 5.5a3 3 0 0 1 0 5M17.5 14a6 6 0 0 1 3.5 5" />],
  'Điểm phát WiFi': ['#1769c2', <path d="M4 10a12 12 0 0 1 16 0M7.5 14a7 7 0 0 1 9 0M12 18.5v.01" />],
  'Quản trị đơn vị': ['#0b7285', <path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5" />],
  'Quản lý': ['#9a5b00', <path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z" />],
};
/** Hai mảng việc. Mục nào thiếu quyền thì không hiện và không có đường dẫn. */
type Area = 'admin' | 'work';
const AREAS: Record<Area, string> = { admin: 'Quản trị', work: 'Vận hành khai thác' };
const SYSTEM_MENU: Menu = [
  ['Tổng quan', [['/', 'Tổng quan hệ thống', 'system:read']]],
  ['Quản lý', [['/tenants', 'Đơn vị và license', 'tenant:read'], ['/users', 'Tài khoản hệ thống', 'user:read'], ['/access-groups', 'Nhóm quyền', 'user:write'], ['/audit', 'Nhật ký hệ thống', 'audit:read']]],
];
const WORK_MENU: Menu = [
  ['Tổng quan', [['/', 'Tổng quan', 'report:read'], ['/reports', 'Báo cáo chi tiết', 'report:read']]],
  ['Quảng cáo', [['/campaigns', 'Chiến dịch', 'campaign:read'], ['/creatives', 'Trang quảng cáo', 'creative:read'], ['/surveys', 'Kết quả khảo sát', 'guest:read'], ['/vouchers', 'Voucher', 'voucher:read']]],
  ['Kinh doanh', [['/orders', 'Đơn quảng cáo', 'order:read'], ['/customers', 'Khách hàng quảng cáo', 'customer:read'], ['/packages', 'Gói quảng cáo', 'order:write'], ['/revenue', 'Đối soát', 'revenue:read']]],
  ['Khách hàng', [['/loyalty', 'Khách quay lại', 'guest:read'], ['/guests', 'Danh sách khách', 'guest:read'], ['/segments', 'Nhóm khách', 'guest:read'], ['/care', 'Gửi tin', 'care:write'], ['/care-rules', 'Tin tự động', 'care:write']]],
  ['Điểm phát WiFi', [['/incidents', 'Sự cố', 'location:read'], ['/map', 'Bản đồ WiFi', 'location:read'], ['/locations', 'Địa điểm', 'location:read'], ['/access-points', 'Thiết bị phát (AP)', 'location:read'], ['/networks', 'Wifi Network', 'network:read'], ['/readiness', 'Sẵn sàng vận hành', 'network:read']]],
];
const UNIT_ADMIN_MENU: Menu = [['Quản trị đơn vị', [['/users', 'Người dùng', 'user:read'], ['/access-groups', 'Nhóm quyền', 'user:write'], ['/settings', 'Cấu hình', 'settings:write'], ['/integrations', 'Kết nối phần mềm', 'integration:write'], ['/audit', 'Nhật ký', 'audit:read']]]];

/** Các mảng của tài khoản này ở nơi đang làm việc, kèm menu. */
function areasOf(me: User): [Area, Menu][] {
  const menus: [Area, Menu][] = !me.tenant_id ? [['admin', SYSTEM_MENU]]
    : isPartner(me) ? [['work', WORK_MENU]]
    // Quản trị đơn vị đổi được giữa hai mảng. Người khác, kể cả Super Admin đang vào đơn vị, thấy mọi mục của đơn vị trong một menu.
    : me.role === 'tenant_admin' && !me.platform ? [['work', WORK_MENU], ['admin', UNIT_ADMIN_MENU]]
    : [['work', [...WORK_MENU, ...UNIT_ADMIN_MENU]]];
  return menus.map(([area, menu]) => [area, menu.map(([title, links]) => [title, links.filter((l) => me.permissions.includes(l[2]))] as Menu[number]).filter(([, links]) => links.length > 0)]);
}
const under = (path: string, to: string) => (to === '/' ? path === '/' : path === to || path.startsWith(`${to}/`));

function Shell({ me, onSwitch, onSignOut, onBrand }: { me: User; onBrand: () => void; onSwitch: (tenant: string) => Promise<void>; onSignOut: () => void }) {
  const system = !me.tenant_id;
  const [tenants, setTenants] = useState<Row[]>([]);
  const [account, setAccount] = useState(false);
  const [menu, setMenu] = useState(false);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState(false);
  const [finding, setFinding] = useState(false);
  const navigate = useNavigate();
  const loadTenants = useCallback(() => { if (me.platform) api<{ data: Row[] }>('GET', '/me/units').then((r) => setTenants(r.data), (e) => setError(messageOf(e))); }, [me.platform]);
  useEffect(loadTenants, [loadTenants]);
  useEffect(() => {
    const on = (e: Event) => setError((e as CustomEvent).detail);
    window.addEventListener('app-error', on);
    return () => window.removeEventListener('app-error', on);
  }, []);
  const quick = !system && !isPartner(me);
  useEffect(() => {
    if (!quick) return;
    const on = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) { e.preventDefault(); setFinding(true); } };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [quick]);
  const { pathname } = useLocation();
  const has = (p: string) => me.permissions.includes(p);
  const mine = areasOf(me);
  // Mảng đi theo trang đang mở, nên bấm liên kết sang mảng kia thì menu đổi theo.
  const [area, groups] = mine.find(([, menu]) => menu.some(([, links]) => links.some(([to]) => under(pathname, to)))) ?? mine[0]!;
  const part = groups.find(([, links]) => links.some(([to]) => under(pathname, to)));
  const go = (id: string) => { onSwitch(id).then(() => navigate('/'), (e) => setError(messageOf(e))); };
  /** Tài khoản nền tảng: Quản trị là khu hệ thống, Vận hành khai thác là một đơn vị. */
  const roles: Area[] = !me.platform ? mine.map(([a]) => a) : [...(me.can_system ? ['admin' as const] : []), ...(!system || tenants.length || me.role === 'super_admin' ? ['work' as const] : [])];
  const take = (to: Area) => {
    if (to === area) return;
    setMenu(false);
    if (!me.platform) return void navigate(mine.find(([a]) => a === to)![1][0]![1][0]![0]);
    if (to === 'admin') return go('');
    // Về đơn vị vừa làm việc; có nhiều đơn vị mà chưa vào đâu thì hỏi.
    const unit = tenants.find((t) => t.id === sessionStorage.getItem('last-tenant')) ?? (tenants.length === 1 ? tenants[0] : undefined);
    if (unit) go(unit.id);
    else setAsk(true);
  };
  const pages: Record<string, ReactNode> = system
    ? { '/': <SystemHome onChoose={go} units={tenants} tenants={has('tenant:read')} />, '/tenants': <Tenants me={me} units={tenants} onChoose={go} onChanged={loadTenants} />, '/users': <Users me={me} units={tenants} />, '/access-groups': <AccessGroups me={me} />, '/audit': <Audit me={me} /> }
    : {
      '/': me.role === 'brand' ? <BrandHome /> : me.role === 'location_owner' ? <OwnerHome /> : <UnitHome me={me} />, '/reports': <Reports me={me} />,
      '/orders': <Orders me={me} />, '/customers': <Customers me={me} />, '/packages': <Packages />, '/revenue': <Revenue me={me} />, '/map': <PlacesOnMap me={me} />, '/campaigns': <Campaigns me={me} />, '/creatives': <Creatives me={me} />, '/vouchers': <Vouchers me={me} />,
      '/surveys': <Surveys me={me} />, '/guests': <Guests me={me} />, '/segments': <Segments me={me} />, '/care': <Care />, '/care-rules': <CareRules />, '/loyalty': <Loyalty me={me} />, '/locations': <Locations me={me} />, '/access-points': <AccessPoints me={me} />,
      '/networks': <Networks me={me} />, '/incidents': <Incidents me={me} />, '/readiness': <Readiness me={me} />, '/users': <Users me={me} units={[]} />, '/access-groups': <AccessGroups me={me} />, '/settings': <Settings onBrand={onBrand} />, '/integrations': <Integrations me={me} />, '/audit': <Audit me={me} />,
    };
  const shown = mine.flatMap(([, menu]) => menu.flatMap(([, links]) => links));
  return (
    <div className={`shell${area === 'admin' ? ' system' : ''}`}>
      <nav aria-label="Chính" className={menu ? 'open' : ''}>
        <div className="brand">{me.brand_logo ? <img src={`/media/${me.brand_logo}/480`} alt="" /> : <Mark />}<span>{me.brand_name || 'WiFi Marketing'}</span><button type="button" className="quiet toggle" aria-expanded={menu} onClick={() => setMenu(!menu)}>{menu ? 'Đóng' : 'Menu'}</button></div>
        {roles.length > 1 && <p className="role">{AREAS[area]}</p>}
        {quick && <button type="button" className="quiet find" onClick={() => { setMenu(false); setFinding(true); }}>Tìm nhanh<kbd>Ctrl K</kbd></button>}
        <ul className="links">{groups.map(([title, links]) => <li key={title}><Link to={links[0]![0]} className={`group${title === part?.[0] ? ' active' : ''}`} aria-current={title === part?.[0] ? 'true' : undefined} style={{ '--part': PARTS[title]![0] } as CSSProperties} onClick={() => setMenu(false)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">{PARTS[title]![1]}</svg>{title}</Link></li>)}</ul>
        {system ? <p className="tenant">Quản lý chung mọi đơn vị</p>
          : me.platform && (me.can_system || tenants.length > 1) ? <label className="tenant">Đơn vị đang làm việc<select value={me.tenant_id!} onChange={(e) => go(e.target.value)}>{!tenants.some((t) => t.id === me.tenant_id) && <option value={me.tenant_id!}>{me.tenant_name}</option>}{tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
            : <p className="tenant">{me.tenant_name}</p>}
        <button className="me" onClick={() => setAccount(true)}><span>{me.full_name}</span><small>{roles.length > 1 ? 'Tài khoản, đổi vai trò' : roleOf(me)}</small></button>
      </nav>
      <main>
        {part && part[1].length > 1 && <SubMenu title={part[0]} links={part[1]} path={pathname} />}
        {error && <Notice kind="error">{error} <button className="link" onClick={() => setError('')}>Đóng</button></Notice>}
        <Safe key={pathname}><Routes>{shown.map(([to]) => <Route key={to} path={to} element={pages[to]} />)}
          {!system && has('creative:read') && <Route path="/creatives/:id" element={<CreativeEditor me={me} />} />}
          {!system && has('customer:read') && <Route path="/customers/:id" element={<CustomerPage me={me} />} />}
          {!system && has('order:read') && <Route path="/orders/:id" element={<OrderPage me={me} />} />}
          {!system && has('voucher:read') && <Route path="/vouchers/:id/print" element={<PrintVouchers />} />}
          <Route path="*" element={<Navigate to={shown[0]![0]} replace />} /></Routes></Safe>
      </main>
      {account && <Account me={me} roles={roles} area={area} onTake={take} onClose={() => setAccount(false)} onSignOut={onSignOut} />}
      {finding && <QuickSearch pages={shown.map(([to, label]) => [to, label])} onClose={() => setFinding(false)} />}
      {ask && <Dialog title="Chọn đơn vị" onClose={() => setAsk(false)}><div className="form">{tenants.length ? <ul className="choose">{tenants.map((t) => <li key={t.id}><button type="button" className="quiet" onClick={() => go(t.id)}>{t.name}</button></li>)}</ul>
        : <p>Chưa có đơn vị nào. Hãy thêm đơn vị ở mục Đơn vị và license.</p>}</div></Dialog>}
    </div>
  );
}
/** Các mục của phân hệ đang mở, nằm ở thanh trên cùng. */
function SubMenu({ title, links, path }: { title: string; links: Menu[number][1]; path: string }) {
  const ref = useRef<HTMLElement>(null);
  // Màn hình hẹp thì thanh cuộn ngang, nên đưa mục đang mở vào tầm nhìn.
  useEffect(() => { const on = ref.current?.querySelector<HTMLElement>('.active'); if (on) ref.current!.scrollLeft = on.offsetLeft - 60; }, [path]);
  return <nav ref={ref} className="submenu noprint" aria-label={title} style={{ '--part': PARTS[title]![0] } as CSSProperties}>
    {links.map(([to, label]) => <NavLink key={to} to={to} end={to === '/'}>{label}</NavLink>)}</nav>;
}
function Account({ me, roles, area, onTake, onClose, onSignOut }: { me: User; roles: Area[]; area: Area; onTake: (a: Area) => void; onClose: () => void; onSignOut: () => void }) {
  const [done, setDone] = useState(false);
  return <Dialog title="Tài khoản của bạn" onClose={onClose}>
    <div className="form"><p>{me.full_name}, {roleOf(me)}<br /><span className="muted">{me.email}</span></p>
      <div className="buttons"><button className="quiet" onClick={() => logout().then(onSignOut)}>Đăng xuất</button><button className="quiet" onClick={() => logout(true).then(onSignOut)}>Đăng xuất mọi thiết bị</button></div>
      {roles.length > 1 && <><h3>Chuyển vai trò</h3><ul className="choose">{roles.map((r) => <li key={r}><button type="button" className="quiet" aria-pressed={r === area} onClick={() => { onClose(); onTake(r); }}>{AREAS[r]}{r === area && <Tag kind="ok">Đang dùng</Tag>}</button></li>)}</ul></>}
      <h3>Đổi mật khẩu</h3></div>
    {done ? <div className="form"><Notice kind="ok">Đã đổi mật khẩu. Các thiết bị khác đã bị đăng xuất.</Notice></div>
      : <Form fields={[{ name: 'current', label: 'Mật khẩu hiện tại', type: 'password', required: true }, { name: 'password', label: 'Mật khẩu mới', type: 'password', required: true, help: 'Ít nhất 10 ký tự, có chữ và số.' }]} initial={{}} submitLabel="Đổi mật khẩu" submit={(v) => api('POST', '/me/password', v).then(() => setDone(true))} />}
    <TwoFactor />
  </Dialog>;
}

function App() {
  const [me, setMe] = useState<User | null | undefined>(undefined);
  const [error, setError] = useState('');
  const change = useCallback(async (tenant: string) => {
    const before = getTenant();
    setTenant(tenant);
    try {
      if (tenant) await api('POST', '/me/enter');
      const next = await api<User>('GET', '/me');
      if (tenant) sessionStorage.setItem('last-tenant', tenant);
      setMe(next);
    } catch (e) {
      setTenant(before);
      throw e;
    }
  }, []);
  const load = useCallback(async () => {
    const next = await api<User>('GET', '/me').catch((e) => {
      // Đơn vị chọn lần trước đã bị xóa, hoặc không còn được vào, thì về khu quản trị hệ thống.
      if (!(e instanceof ApiError) || e.code !== 'BAD_TENANT') throw e;
      setTenant('');
      return api<User>('GET', '/me');
    });
    // Nhân viên không có việc ở khu hệ thống thì vào thẳng đơn vị của mình.
    if (next.platform && !next.tenant_id && !next.can_system) {
      const [first] = (await api<{ data: Row[] }>('GET', '/me/units')).data;
      if (first) return change(first.id);
    }
    setMe(next);
  }, [change]);
  const start = useCallback(() => {
    setError('');
    refresh().then((ok) => (ok ? load() : setMe(null))).catch((e) => setError(messageOf(e)));
  }, [load]);
  useEffect(() => { setSignedOut(() => setMe(null)); start(); }, [start]);
  if (error) return <Gate title="WiFi Marketing"><Notice kind="error">{error}</Notice><button onClick={start}>Thử lại</button></Gate>;
  if (me === undefined) return null;
  if (me && !me.permissions.length) return <Gate title="Chưa có quyền"><Notice kind="warn">Tài khoản chưa được giao đơn vị hoặc quyền nào. Hãy liên hệ người quản trị.</Notice><button onClick={() => { void logout().then(() => setMe(null)); }}>Đăng xuất</button></Gate>;
  // key: đổi khu hay đổi đơn vị thì dựng lại từ đầu, không giữ dữ liệu cũ trên màn hình.
  return me ? <Shell key={`${me.id}/${me.tenant_id}`} me={me} onBrand={() => { void load(); }} onSwitch={change} onSignOut={() => setMe(null)} /> : <Login onDone={() => { load().catch((e) => setError(messageOf(e))); }} />;
}
createRoot(document.getElementById('root')!).render(
  <BrowserRouter basename="/admin"><Routes><Route path="/reset" element={<Reset />} /><Route path="*" element={<App />} /></Routes><InfoBar /></BrowserRouter>,
);
