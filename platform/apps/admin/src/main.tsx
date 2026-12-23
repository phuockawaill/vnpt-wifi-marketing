import { ReactNode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, NavLink, Route, Routes, useNavigate } from 'react-router';
import { api, ApiError, getTenant, login, logout, refresh, Row, setSignedOut, setTenant } from './api';
import { CreativeEditor, Creatives } from './creatives';
import { Dashboard } from './dashboard';
import { Campaigns, Guests, PrintVouchers, Segments, Settings, Vouchers } from './marketing';
import { Care } from './care';
import { Integrations } from './integrations';
import { AccessPoints, Audit, Locations, Networks, ROLES, Tenants, User, Users } from './pages';
import { TwoFactor } from './two-factor';
import { Dialog, Form, messageOf, Notice } from './ui';
import './style.css';

const Mark = () => <svg className="mark" viewBox="0 0 48 48" aria-hidden="true"><path d="M6 19a26 26 0 0 1 36 0M12.5 26a17 17 0 0 1 23 0M19 33a8 8 0 0 1 10 0" /><circle cx="24" cy="39" r="2.6" /></svg>;
const Gate = ({ title, children }: { title: string; children: ReactNode }) => <main className="gate"><Mark /><h1>{title}</h1>{children}</main>;

function Login({ onDone }: { onDone: () => void }) {
  const [forgot, setForgot] = useState(false);
  const [sent, setSent] = useState('');
  const [first, setFirst] = useState<Row | null>(null);
  if (first) return <Gate title="Nhập mã xác thực"><Form key="code" fields={[{ name: 'code', label: 'Mã trong ứng dụng xác thực', code: true, required: true, help: 'Mất điện thoại thì nhập một mã dự phòng.' }]} initial={{}} submitLabel="Đăng nhập" submit={(v) => login(first.login, first.password, v.code).then(onDone)} />
    <button className="link" onClick={() => setFirst(null)}>Quay lại đăng nhập</button></Gate>;
  if (forgot) return <Gate title="Quên mật khẩu">{sent ? <Notice kind="ok">{sent}</Notice> : <Form key="forgot" fields={[{ name: 'email', label: 'Email của tài khoản', type: 'email', required: true }]} initial={{}} submitLabel="Gửi liên kết đặt lại" submit={(v) => api('POST', '/auth/password/forgot', v).then((r) => setSent(r.message))} />}
    <button className="link" onClick={() => { setForgot(false); setSent(''); }}>Quay lại đăng nhập</button></Gate>;
  return <Gate title="WiFi Marketing"><Form key="login" fields={[{ name: 'login', label: 'Tên đăng nhập hoặc email', required: true }, { name: 'password', label: 'Mật khẩu', type: 'password', required: true }]} initial={{ login: '', password: '' }} submitLabel="Đăng nhập" submit={(v) => login(v.login, v.password).then(onDone, (e) => { if (e instanceof ApiError && e.code === 'CODE_REQUIRED') setFirst(v); else throw e; })} />
    <button className="link" onClick={() => setForgot(true)}>Quên mật khẩu?</button></Gate>;
}
function Reset() {
  const [token] = useState(() => location.hash.slice(1));
  const [done, setDone] = useState(false);
  useEffect(() => history.replaceState(null, '', location.pathname), []); // không để mã nằm lại trên thanh địa chỉ
  return <Gate title="Đặt mật khẩu mới">{done ? <Notice kind="ok">Đã đổi mật khẩu.</Notice> : <Form fields={[{ name: 'password', label: 'Mật khẩu mới', type: 'password', required: true, help: 'Ít nhất 10 ký tự, có chữ và số.' }]} initial={{}} submitLabel="Đổi mật khẩu" submit={(v) => api('POST', '/auth/password/reset', { ...v, token }).then(() => setDone(true))} />}
    <a href="/admin/">Về trang đăng nhập</a></Gate>;
}

function Shell({ me, onSignOut }: { me: User; onSignOut: () => void }) {
  const isSuper = me.role === 'super_admin';
  const [tenant, choose] = useState(isSuper ? getTenant() : me.tenant_id!);
  const [tenants, setTenants] = useState<Row[]>([]);
  const [account, setAccount] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const loadTenants = useCallback(() => { if (isSuper) api<{ data: Row[] }>('GET', '/tenants?limit=200').then((r) => setTenants(r.data), (e) => setError(messageOf(e))); }, [isSuper]);
  useEffect(loadTenants, [loadTenants]);
  useEffect(() => {
    const on = (e: Event) => setError((e as CustomEvent).detail);
    window.addEventListener('app-error', on);
    return () => window.removeEventListener('app-error', on);
  }, []);
  const pick = (id: string) => { setTenant(id); choose(id); navigate(id ? '/' : '/tenants'); };
  const has = (p: string) => me.permissions.includes(p);
  const inTenant = !!tenant;
  const links: [string, string, boolean][] = [
    ['/tenants', 'Đơn vị thuê', isSuper],
    ['/', 'Tổng quan', inTenant && has('report:read')],
    ['/campaigns', 'Chiến dịch', inTenant && has('campaign:read')], ['/creatives', 'Trang quảng cáo', inTenant && has('creative:read')],
    ['/vouchers', 'Voucher', inTenant && has('voucher:read')], ['/guests', 'Khách', inTenant && has('guest:read')],
    ['/locations', 'Địa điểm', inTenant && has('location:read')],
    ['/access-points', 'Thiết bị phát (AP)', inTenant && has('location:read')], ['/networks', 'Wifi Network', inTenant && has('network:read')],
    ['/users', inTenant ? 'Người dùng' : 'Tài khoản Super Admin', has('user:read')], ['/audit', 'Nhật ký', inTenant && has('audit:read')],
    ['/integrations', 'Kết nối phần mềm', inTenant && has('integration:write')], ['/settings', 'Cấu hình', inTenant && has('settings:read')],
  ];
  const shown = links.filter((l) => l[2]);
  const pages: Record<string, ReactNode> = {
    '/': <Dashboard me={me} />, '/campaigns': <Campaigns me={me} />, '/creatives': <Creatives me={me} />, '/vouchers': <Vouchers me={me} />, '/guests': <Guests me={me} />, '/settings': <Settings />, '/integrations': <Integrations />,
    '/locations': <Locations me={me} />, '/access-points': <AccessPoints me={me} />, '/networks': <Networks me={me} />,
    '/users': <Users me={me} tenant={tenant} />, '/audit': <Audit />, '/tenants': <Tenants me={me} onChoose={pick} onChanged={loadTenants} />,
  };
  return (
    <div className="shell">
      <nav aria-label="Chính">
        <div className="brand"><Mark />WiFi Marketing</div>
        {isSuper ? <label className="tenant">Đơn vị đang xem<select value={tenant} onChange={(e) => pick(e.target.value)}><option value="">Toàn nền tảng</option>{tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          : <p className="tenant">{me.tenant_name}</p>}
        <ul>{shown.map(([to, label]) => <li key={to}><NavLink to={to} end={to === '/'}>{label}</NavLink></li>)}</ul>
        <button className="me" onClick={() => setAccount(true)}><span>{me.full_name}</span><small>{ROLES[me.role]}</small></button>
      </nav>
      <main>
        {error && <Notice kind="error">{error} <button className="link" onClick={() => setError('')}>Đóng</button></Notice>}
        {/* key: đổi đơn vị thì dựng lại trang, không giữ dữ liệu của đơn vị trước trên màn hình. */}
        <Routes key={tenant}>{shown.map(([to]) => <Route key={to} path={to} element={pages[to]} />)}
              {inTenant && has('creative:read') && <Route path="/creatives/:id" element={<CreativeEditor me={me} />} />}{inTenant && has('care:write') && <Route path="/care" element={<Care />} />}{inTenant && has('guest:read') && <Route path="/segments" element={<Segments me={me} />} />}{inTenant && has('voucher:read') && <Route path="/vouchers/:id/print" element={<PrintVouchers />} />}<Route path="*" element={<Navigate to={shown[0]![0]} replace />} /></Routes>
      </main>
      {account && <Account me={me} onClose={() => setAccount(false)} onSignOut={onSignOut} />}
    </div>
  );
}
function Account({ me, onClose, onSignOut }: { me: User; onClose: () => void; onSignOut: () => void }) {
  const [done, setDone] = useState(false);
  return <Dialog title="Tài khoản của bạn" onClose={onClose}>
    <div className="form"><p>{me.full_name}<br /><span className="muted">{me.email}</span></p>
      <div className="buttons"><button className="quiet" onClick={() => logout().then(onSignOut)}>Đăng xuất</button><button className="quiet" onClick={() => logout(true).then(onSignOut)}>Đăng xuất mọi thiết bị</button></div><h3>Đổi mật khẩu</h3></div>
    {done ? <div className="form"><Notice kind="ok">Đã đổi mật khẩu. Các thiết bị khác đã bị đăng xuất.</Notice></div>
      : <Form fields={[{ name: 'current', label: 'Mật khẩu hiện tại', type: 'password', required: true }, { name: 'password', label: 'Mật khẩu mới', type: 'password', required: true, help: 'Ít nhất 10 ký tự, có chữ và số.' }]} initial={{}} submitLabel="Đổi mật khẩu" submit={(v) => api('POST', '/me/password', v).then(() => setDone(true))} />}
    <TwoFactor />
  </Dialog>;
}

function App() {
  const [me, setMe] = useState<User | null | undefined>(undefined);
  const [error, setError] = useState('');
  const load = useCallback(() => api<User>('GET', '/me').then(setMe), []);
  const start = useCallback(() => {
    setError('');
    refresh().then((ok) => (ok ? load() : setMe(null))).catch((e) => setError(messageOf(e)));
  }, [load]);
  useEffect(() => { setSignedOut(() => setMe(null)); start(); }, [start]);
  if (error) return <Gate title="WiFi Marketing"><Notice kind="error">{error}</Notice><button onClick={start}>Thử lại</button></Gate>;
  if (me === undefined) return null;
  return me ? <Shell key={me.id} me={me} onSignOut={() => setMe(null)} /> : <Login onDone={() => { load().catch((e) => setError(messageOf(e))); }} />;
}
createRoot(document.getElementById('root')!).render(
  <BrowserRouter basename="/admin"><Routes><Route path="/reset" element={<Reset />} /><Route path="*" element={<App />} /></Routes></BrowserRouter>,
);
