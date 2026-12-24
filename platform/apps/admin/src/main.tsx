import { ReactNode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router';
import { api, ApiError, getTenant, login, logout, refresh, Row, setSignedOut, setTenant } from './api';
import { CreativeEditor, Creatives } from './creatives';
import { Dashboard } from './dashboard';
import { Campaigns, Guests, PrintVouchers, Segments, Settings, Vouchers } from './marketing';
import { Care } from './care';
import { CareRules } from './care-rules';
import { Integrations } from './integrations';
import { SystemHome } from './system';
import { OperateHome } from './operate';
import { Loyalty } from './loyalty';
import { BrandHome, isPartner, OwnerHome } from './partner';
import { PlacesOnMap } from './places';
import { OrderPage, Orders, Packages, Revenue } from './sales';
import { AccessPoints, Audit, Locations, Networks, roleOf, Tenants, User } from './pages';
import { AccessGroups, Users } from './users';
import { TwoFactor } from './two-factor';
import { Dialog, Form, messageOf, Notice, Tag } from './ui';
import './style.css';

const Mark = () => <svg className="mark" viewBox="0 0 48 48" aria-hidden="true"><path d="M6 19a26 26 0 0 1 36 0M12.5 26a17 17 0 0 1 23 0M19 33a8 8 0 0 1 10 0" /><circle cx="24" cy="39" r="2.6" /></svg>;
const Gate = ({ title, logo, children }: { title: string; logo?: string | null; children: ReactNode }) => <main className="gate">{logo ? <img className="logo" src={`/media/${logo}/480`} alt="" /> : <Mark />}<h1>{title}</h1>{children}</main>;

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
/** Ba vai trò làm việc. Mục nào thiếu quyền thì không hiện và không có đường dẫn. */
type Area = 'system' | 'operate' | 'business';
const AREAS: Record<Area, { name: string; about: string }> = {
  system: { name: 'Hệ thống', about: 'Quản lý chung mọi đơn vị, license, tài khoản hệ thống' },
  operate: { name: 'Vận hành', about: 'Điểm phát WiFi, thiết bị, người dùng, cấu hình của đơn vị' },
  business: { name: 'Khai thác', about: 'Quảng cáo, đơn hàng, khách hàng, báo cáo của đơn vị' },
};
const MENUS: Record<Area, Menu> = {
  system: [
    ['', [['/', 'Tổng quan hệ thống', 'system:read']]],
    ['Quản lý', [['/tenants', 'Đơn vị và license', 'tenant:read'], ['/users', 'Tài khoản hệ thống', 'user:read'], ['/access-groups', 'Nhóm quyền', 'user:write'], ['/audit', 'Nhật ký hệ thống', 'audit:read']]],
  ],
  operate: [
    ['', [['/operate', 'Tổng quan vận hành', 'location:read']]],
    ['Điểm phát WiFi', [['/map', 'Bản đồ WiFi', 'location:read'], ['/locations', 'Địa điểm', 'location:read'], ['/access-points', 'Thiết bị phát (AP)', 'location:read'], ['/networks', 'Wifi Network', 'network:read']]],
    ['Quản trị đơn vị', [['/users', 'Người dùng', 'user:read'], ['/access-groups', 'Nhóm quyền', 'user:write'], ['/settings', 'Cấu hình', 'settings:write'], ['/integrations', 'Kết nối phần mềm', 'integration:write'], ['/audit', 'Nhật ký', 'audit:read']]],
  ],
  business: [
    ['', [['/', 'Tổng quan khai thác', 'report:read']]],
    ['Quảng cáo', [['/campaigns', 'Chiến dịch', 'campaign:read'], ['/creatives', 'Trang quảng cáo', 'creative:read'], ['/vouchers', 'Voucher', 'voucher:read']]],
    ['Kinh doanh', [['/orders', 'Đơn quảng cáo', 'order:read'], ['/packages', 'Gói quảng cáo', 'order:write'], ['/revenue', 'Đối soát', 'revenue:read']]],
    ['Khách hàng', [['/loyalty', 'Khách quay lại', 'guest:read'], ['/guests', 'Danh sách khách', 'guest:read'], ['/segments', 'Nhóm khách', 'guest:read'], ['/care', 'Gửi tin', 'care:write'], ['/care-rules', 'Tin tự động', 'care:write']]],
  ],
};
const REPORT: Menu[number] = ['Báo cáo', [['/', 'Báo cáo kết nối', 'report:read']]];
/** Chủ địa điểm và nhà quảng cáo có một trang đầu riêng và không chia vai trò. */
const PARTNER: Menu = [['', [['/', 'Tổng quan', 'report:read'], ['/reports', 'Báo cáo chi tiết', 'report:read']]], ...MENUS.business.slice(1), MENUS.operate[1]!];

const allowed = (menu: Menu, has: (p: string) => boolean): Menu => menu.map(([title, links]) => [title, links.filter((l) => has(l[2]))] as Menu[number]).filter(([, links]) => links.length > 0);
/** Các vai trò trong đơn vị mà tài khoản này làm được, kèm menu. */
function unitAreas(me: User, has: (p: string) => boolean): [Area, Menu][] {
  if (isPartner(me)) return [['business', allowed(PARTNER, has)]];
  const operate = allowed(MENUS.operate, has), business = allowed(MENUS.business, has);
  // Chỉ có trang báo cáo thì chưa thành một vai trò: đưa báo cáo vào menu Vận hành.
  if (operate.length && business.flatMap(([, l]) => l).every(([to]) => to === '/')) return [['operate', [...operate, ...allowed([REPORT], has)]]];
  return ([['operate', operate], ['business', business]] as [Area, Menu][]).filter(([, menu]) => menu.length);
}
const under = (path: string, to: string) => (to === '/' ? path === '/' : path === to || path.startsWith(`${to}/`));

function Shell({ me, onSwitch, onSignOut, onBrand }: { me: User; onBrand: () => void; onSwitch: (tenant: string) => Promise<void>; onSignOut: () => void }) {
  const system = !me.tenant_id;
  const [tenants, setTenants] = useState<Row[]>([]);
  const [account, setAccount] = useState(false);
  const [menu, setMenu] = useState(false);
  const [error, setError] = useState('');
  /** Đang chọn đơn vị để vào làm vai trò này. */
  const [ask, setAsk] = useState<Area | null>(null);
  const navigate = useNavigate();
  const loadTenants = useCallback(() => { if (me.platform) api<{ data: Row[] }>('GET', '/me/units').then((r) => setTenants(r.data), (e) => setError(messageOf(e))); }, [me.platform]);
  useEffect(loadTenants, [loadTenants]);
  useEffect(() => {
    const on = (e: Event) => setError((e as CustomEvent).detail);
    window.addEventListener('app-error', on);
    return () => window.removeEventListener('app-error', on);
  }, []);
  const { pathname } = useLocation();
  const has = (p: string) => me.permissions.includes(p);
  const mine: [Area, Menu][] = system ? [['system', allowed(MENUS.system, has)]] : unitAreas(me, has);
  // Vai trò trong đơn vị đi theo trang đang mở, nên bấm liên kết sang việc của vai trò kia thì menu đổi theo.
  const [area, groups] = mine.find(([, menu]) => menu.some(([, links]) => links.some(([to]) => under(pathname, to)))) ?? mine[0]!;
  const first = (a: Area) => mine.find(([x]) => x === a)?.[1][0]?.[1][0]?.[0] ?? '/';
  const enter = (id: string, to: string) => { onSwitch(id).then(() => navigate(to), (e) => setError(messageOf(e))); };
  /** Vào đơn vị khác thì giữ nguyên vai trò đang làm. */
  const go = (id: string, as: Area = area) => enter(id, as === 'operate' ? '/operate' : '/');
  /** Vai trò chọn được. Ở khu hệ thống chưa biết quyền trong đơn vị nên máy chủ trả sẵn trong unit_permissions. */
  const inUnit = system ? unitAreas(me, (p) => me.unit_permissions.includes(p)).map(([a]) => a) : mine.map(([a]) => a);
  const roles: Area[] = [...(me.can_system ? ['system' as const] : []), ...(!system || tenants.length || me.role === 'super_admin' ? inUnit : [])];
  const take = (to: Area) => {
    if (to === area) return;
    setMenu(false);
    if (to === 'system') return enter('', '/');
    if (!system) return void navigate(first(to));
    // Về đơn vị vừa làm việc; có nhiều đơn vị mà chưa vào đâu thì hỏi.
    const unit = tenants.find((t) => t.id === sessionStorage.getItem('last-tenant')) ?? (tenants.length === 1 ? tenants[0] : undefined);
    if (unit) go(unit.id, to);
    else setAsk(to);
  };
  const pages: Record<string, ReactNode> = system
    ? { '/': <SystemHome onChoose={go} units={tenants} tenants={has('tenant:read')} />, '/tenants': <Tenants me={me} units={tenants} onChoose={go} onChanged={loadTenants} />, '/users': <Users me={me} units={tenants} />, '/access-groups': <AccessGroups me={me} />, '/audit': <Audit me={me} /> }
    : {
      '/': me.role === 'brand' ? <BrandHome /> : me.role === 'location_owner' ? <OwnerHome /> : <Dashboard me={me} />, '/reports': <Dashboard me={me} />,
      '/orders': <Orders me={me} />, '/packages': <Packages />, '/revenue': <Revenue me={me} />, '/map': <PlacesOnMap me={me} />, '/campaigns': <Campaigns me={me} />, '/creatives': <Creatives me={me} />, '/vouchers': <Vouchers me={me} />,
      '/guests': <Guests me={me} />, '/segments': <Segments me={me} />, '/care': <Care />, '/care-rules': <CareRules />, '/loyalty': <Loyalty me={me} />, '/locations': <Locations me={me} />, '/access-points': <AccessPoints me={me} />,
      '/networks': <Networks me={me} />, '/operate': <OperateHome me={me} />, '/users': <Users me={me} units={[]} />, '/access-groups': <AccessGroups me={me} />, '/settings': <Settings onBrand={onBrand} />, '/integrations': <Integrations me={me} />, '/audit': <Audit me={me} />,
    };
  const shown = mine.flatMap(([, menu]) => menu.flatMap(([, links]) => links));
  return (
    <div className={`shell ${roles.length > 1 || system ? area : ''}`}>
      <nav aria-label="Chính" className={menu ? 'open' : ''}>
        <div className="brand">{me.brand_logo ? <img src={`/media/${me.brand_logo}/480`} alt="" /> : <Mark />}<span>{me.brand_name || 'WiFi Marketing'}</span><button type="button" className="quiet toggle" aria-expanded={menu} onClick={() => setMenu(!menu)}>{menu ? 'Đóng' : 'Menu'}</button></div>
        {roles.length > 1 && <div className="role"><span>Vai trò đang dùng</span><div className="areas" role="group" aria-label="Chuyển vai trò">{roles.map((r) => <button key={r} type="button" aria-pressed={r === area} title={AREAS[r].about} onClick={() => take(r)}>{AREAS[r].name}</button>)}</div></div>}
        {system ? <p className="tenant">Quản lý chung mọi đơn vị</p>
          : me.platform && (me.can_system || tenants.length > 1) ? <label className="tenant">Đơn vị đang làm việc<select value={me.tenant_id!} onChange={(e) => go(e.target.value)}>{!tenants.some((t) => t.id === me.tenant_id) && <option value={me.tenant_id!}>{me.tenant_name}</option>}{tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
            : <p className="tenant">{me.tenant_name}</p>}
        <div className="links">{groups.map(([title, links]) => <section key={title}>{title && <h2>{title}</h2>}
          <ul>{links.map(([to, label]) => <li key={to}><NavLink to={to} end={to === '/'} onClick={() => setMenu(false)}>{label}</NavLink></li>)}</ul></section>)}</div>
        <button className="me" onClick={() => setAccount(true)}><span>{me.full_name}</span><small>{roleOf(me)}</small></button>
      </nav>
      <main>
        {error && <Notice kind="error">{error} <button className="link" onClick={() => setError('')}>Đóng</button></Notice>}
        <Routes>{shown.map(([to]) => <Route key={to} path={to} element={pages[to]} />)}
          {!system && has('creative:read') && <Route path="/creatives/:id" element={<CreativeEditor me={me} />} />}
          {!system && has('order:read') && <Route path="/orders/:id" element={<OrderPage me={me} />} />}
          {!system && has('voucher:read') && <Route path="/vouchers/:id/print" element={<PrintVouchers />} />}
          <Route path="*" element={<Navigate to={shown[0]![0]} replace />} /></Routes>
      </main>
      {account && <Account me={me} roles={roles} area={area} onTake={take} onClose={() => setAccount(false)} onSignOut={onSignOut} />}
      {ask && <Dialog title={`${AREAS[ask].name}: chọn đơn vị`} onClose={() => setAsk(null)}><div className="form">{tenants.length ? <ul className="choose">{tenants.map((t) => <li key={t.id}><button type="button" className="quiet" onClick={() => go(t.id, ask)}>{t.name}</button></li>)}</ul>
        : <p>Chưa có đơn vị nào. Hãy thêm đơn vị ở mục Đơn vị và license.</p>}</div></Dialog>}
    </div>
  );
}
function Account({ me, roles, area, onTake, onClose, onSignOut }: { me: User; roles: Area[]; area: Area; onTake: (a: Area) => void; onClose: () => void; onSignOut: () => void }) {
  const [done, setDone] = useState(false);
  return <Dialog title="Tài khoản của bạn" onClose={onClose}>
    <div className="form"><p>{me.full_name}<br /><span className="muted">{me.email}</span></p>
      <div className="buttons"><button className="quiet" onClick={() => logout().then(onSignOut)}>Đăng xuất</button><button className="quiet" onClick={() => logout(true).then(onSignOut)}>Đăng xuất mọi thiết bị</button></div>
      {roles.length > 1 && <><h3>Chuyển vai trò</h3><ul className="choose">{roles.map((r) => <li key={r}><button type="button" className="quiet" aria-pressed={r === area} onClick={() => { onClose(); onTake(r); }}>{AREAS[r].name}{r === area && <Tag kind="ok">Đang dùng</Tag>}<small>{AREAS[r].about}</small></button></li>)}</ul></>}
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
  <BrowserRouter basename="/admin"><Routes><Route path="/reset" element={<Reset />} /><Route path="*" element={<App />} /></Routes></BrowserRouter>,
);
