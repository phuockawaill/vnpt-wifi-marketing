// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { useState } from 'react';
import { api, Row } from './api';
import { REPORT_EVERY, ROLES, useLoad, User } from './pages';
import { Confirm, Dialog, Field, fmtTime, Form, List, More, Notice, num, Page, Tag, useList } from './ui';

type Area = 'unit' | 'system';
interface Module { id: string; name: string; levels: ('view' | 'edit')[] }
interface Group { id: string; name: string; area: Area; levels: Record<string, 'view' | 'edit'>; builtin: boolean; members: number }
interface Groups { data: Group[]; modules: Partial<Record<Area, Module[]>> }
const AREAS: Record<Area, string> = { unit: 'Vận hành khai thác', system: 'Quản trị' };
const names = (g: Group, all: Groups, level: string) => all.modules[g.area]!.filter((m) => g.levels[m.id] === level).map((m) => m.name[0]!.toLowerCase() + m.name.slice(1)).join('; ');
/** Nhóm này làm được gì, gói trong một dòng. */
const summary = (g: Group, all: Groups) => [['edit', 'Làm'], ['view', 'Xem']].map(([level, label]) => { const list = names(g, all, level!); return list && `${label}: ${list}`; }).filter(Boolean).join('. ');

function Choices({ value, set, options }: { value: string[]; set: (v: unknown) => void; options: [string, string, string?][] }) {
  return <div className="checks two">{options.map(([id, name, note]) => <label key={id}><input type="checkbox" checked={value.includes(id)} onChange={(e) => set(e.target.checked ? [...value, id] : value.filter((x) => x !== id))} /><span>{name}{note && <small>{note}</small>}</span></label>)}</div>;
}

export function Users({ me, units }: { me: User; units: Row[] }) {
  const list = useList('/users');
  const { data: access } = useLoad<Groups>('/access-groups');
  const [edit, setEdit] = useState<Row | null>(null);
  const [password, setPassword] = useState<Row | null>(null);
  const [off, setOff] = useState<Row | null>(null);
  const platform = !me.tenant_id;
  const roles = platform ? ['staff', 'super_admin'] : ['staff', 'tenant_admin', 'location_owner', 'brand'];
  const done = () => { setEdit(null); setPassword(null); list.reload(); };
  const pass: Field = { name: 'password', label: 'Mật khẩu', type: 'password', required: true, help: 'Ít nhất 10 ký tự, có chữ và số.' };
  const groupsOf = (v: Row) => (access?.data ?? []).filter((g) => (v.groups ?? []).includes(g.id));
  const fields = (creating: boolean) => (v: Row): Field[] => [
    { name: 'full_name', label: 'Họ tên', required: true },
    ...(creating ? [{ name: 'username', label: 'Tên đăng nhập', required: true }] : []),
    { name: 'email', label: 'Email', type: 'email', required: true, half: true, help: 'Dùng để nhận liên kết đặt lại mật khẩu.' },
    { name: 'phone', label: 'Điện thoại', half: true },
    { name: 'role', label: 'Vai trò', type: 'select', required: true, options: roles.map((r) => ({ value: r, label: ROLES[r]! })) },
    ...(v.role === 'staff' ? [{ name: 'groups', label: 'Nhóm quyền', type: 'custom' as const, help: 'Chọn nhiều nhóm thì được gộp quyền. Mục Nhóm quyền ghi rõ từng nhóm làm được gì.', render: (x: string[] = [], set: (v: unknown) => void) =>
      <Choices value={x} set={set} options={(access?.data ?? []).map((g) => platform ? [g.id, g.name, AREAS[g.area]] : [g.id, g.name])} /> }] : []),
    ...(platform && groupsOf(v).some((g) => g.area === 'unit') ? [
      { name: 'reach', label: 'Được vào', type: 'select' as const, required: true, options: [{ value: 'some', label: 'Các đơn vị được chọn' }, { value: 'all', label: 'Mọi đơn vị, kể cả đơn vị thêm sau này' }] },
      ...(v.reach === 'all' ? [] : [{ name: 'unit_ids', label: 'Đơn vị', type: 'custom' as const, render: (x: string[] = [], set: (v: unknown) => void) => <Choices value={x} set={set} options={units.map((t) => [t.id, t.name])} /> }])] : []),
    creating ? pass : { name: 'status', label: 'Trạng thái', type: 'select', required: true, options: [{ value: 'active', label: 'Hoạt động' }, { value: 'locked', label: 'Khóa: đăng xuất ngay và không đăng nhập được' }] },
    ...(creating || platform ? [] : [{ name: 'report_every', label: 'Gửi báo cáo qua email', type: 'select' as const, required: true, options: REPORT_EVERY, help: 'Người này nhận phần số liệu mà họ xem được khi đăng nhập.' }]),
  ];
  return (
    <Page title={platform ? 'Tài khoản hệ thống' : 'Người dùng'} intro={platform ? 'Người làm việc cho cả nền tảng hoặc cho nhiều đơn vị.' : 'Chủ địa điểm chỉ xem được địa điểm được gán cho mình.'}
      actions={<button disabled={!access} onClick={() => setEdit({ role: roles[0], groups: [], unit_ids: [] })}>{platform ? 'Thêm tài khoản' : 'Thêm người dùng'}</button>}>
      <List list={list} search="Tìm theo tên, email" empty="Chưa có người dùng nào."
        columns={[
          { label: 'Họ tên', cell: (u) => <><span className="strong">{u.full_name}</span><small>{u.username}</small></> },
          { label: 'Email', cell: (u) => u.email },
          { label: 'Vai trò', cell: (u) => u.role === 'staff' ? <>{groupsOf(u).map((g) => g.name).join(', ')}{platform && <small>{u.all_units ? 'Mọi đơn vị' : units.filter((t) => u.unit_ids.includes(t.id)).map((t) => t.name).join(', ')}</small>}</> : ROLES[u.role] },
          { label: 'Trạng thái', cell: (u) => <>{u.status === 'locked' ? <Tag kind="bad">Đã khóa</Tag> : u.paused ? <Tag kind="warn">Tạm khóa 15 phút</Tag> : <Tag kind="ok">Hoạt động</Tag>}{u.totp_on && <small>Có hai lớp</small>}</> },
          { label: 'Đăng nhập gần nhất', cell: (u) => fmtTime(u.last_login_at) || 'Chưa đăng nhập' },
        ]}
        actions={(u) => <><button className="link" onClick={() => setEdit(u)}>Sửa</button><More label={u.full_name} items={[u.id !== me.id && ['Đặt mật khẩu', () => setPassword(u)], u.id !== me.id && u.totp_on && ['Tắt hai lớp', () => setOff(u)]]} /></>} />
      {edit && <Dialog title={edit.id ? 'Sửa tài khoản' : 'Thêm tài khoản'} onClose={() => setEdit(null)}>
        <Form fields={fields(!edit.id)} initial={{ ...edit, report_every: edit.report_every || 'off', reach: edit.all_units ? 'all' : 'some' }} onCancel={() => setEdit(null)} submit={({ reach, ...v }) => api(edit.id ? 'PATCH' : 'POST', `/users${edit.id ? `/${edit.id}` : ''}`, { ...v, all_units: reach === 'all', report_every: v.report_every === 'off' ? '' : v.report_every }).then(done)} /></Dialog>}
      {password && <Dialog title={`Đặt mật khẩu cho ${password.full_name}`} onClose={() => setPassword(null)}>
        <Form fields={[{ ...pass, help: 'Người dùng sẽ bị đăng xuất khỏi mọi thiết bị.' }]} initial={{}} onCancel={() => setPassword(null)} submit={(v) => api('POST', `/users/${password.id}/password`, v).then(done)} /></Dialog>}
      {off && <Confirm title="Tắt đăng nhập hai lớp" action="Tắt hai lớp" text={`Chỉ tắt khi ${off.full_name} mất điện thoại và bạn chắc chắn đúng là người đó. Lần đăng nhập sau chỉ cần mật khẩu, mọi thiết bị đang dùng bị đăng xuất.`} run={() => api('POST', `/users/${off.id}/two-factor/disable`).then(() => { setOff(null); list.reload(); })} onClose={() => setOff(null)} />}
    </Page>
  );
}

/** Nhóm có sẵn dùng ngay; nhóm tự tạo cho đúng cách chia việc của từng nơi. */
export function AccessGroups({ me }: { me: User }) {
  const { data, error, reload } = useLoad<Groups>('/access-groups');
  const [edit, setEdit] = useState<Partial<Group> | null>(null);
  const [remove, setRemove] = useState<Group | null>(null);
  const system = !me.tenant_id;
  const done = () => { setEdit(null); setRemove(null); reload(); };
  const fields = (v: Row): Field[] => [
    { name: 'name', label: 'Tên nhóm', required: true },
    ...(system && !edit?.id ? [{ name: 'area', label: 'Thuộc mảng', type: 'select' as const, required: true, options: Object.entries(AREAS).map(([value, label]) => ({ value, label })) }] : []),
    { name: 'levels', label: 'Được làm gì', type: 'custom', render: (x: Group['levels'], set) => <div className="levels">{data!.modules[v.area as Area]!.map((m) => <label key={m.id}><span>{m.name}</span>
      <select value={x[m.id] ?? ''} onChange={(e) => { const { [m.id]: _, ...rest } = x; set(e.target.value ? { ...rest, [m.id]: e.target.value } : rest); }}><option value="">Không</option>{m.levels.map((l) => <option key={l} value={l}>{l === 'view' ? 'Xem' : 'Làm'}</option>)}</select></label>)}</div> },
  ];
  return <Page title="Nhóm quyền" intro="Chọn việc mà mỗi nhóm được xem hoặc được làm, rồi gán nhóm cho tài khoản có vai trò Nhân viên." actions={<button disabled={!data} onClick={() => setEdit({ area: 'unit', levels: {} })}>Tạo nhóm</button>}>
    {error && <Notice kind="error">{error}</Notice>}
    {data && <div className="table"><table><thead><tr><th>Nhóm</th><th>Quyền</th><th className="right">Tài khoản</th><th><span className="sr">Thao tác</span></th></tr></thead>
      <tbody>{data.data.map((g) => <tr key={g.id}><td><span className="strong">{g.name}</span><small>{[system && AREAS[g.area], g.builtin && 'Có sẵn'].filter(Boolean).join(', ')}</small></td><td>{summary(g, data)}</td><td className="right">{num(g.members)}</td>
        <td className="actions">{!g.builtin && <button className="link" onClick={() => setEdit(g)}>Sửa</button>}<button className="link" onClick={() => setEdit({ area: g.area, levels: g.levels, name: `${g.name} (riêng)` })}>Sao chép</button>{!g.builtin && <button className="link" onClick={() => setRemove(g)}>Xóa</button>}</td></tr>)}</tbody></table></div>}
    {edit && <Dialog title={edit.id ? 'Sửa nhóm quyền' : 'Tạo nhóm quyền'} onClose={() => setEdit(null)}><Form fields={fields} initial={edit} onCancel={() => setEdit(null)}
      submit={(v) => api(edit.id ? 'PUT' : 'POST', `/access-groups${edit.id ? `/${edit.id}` : ''}`, { name: v.name, area: v.area, levels: v.levels }).then(done)}>{!!edit.members && <Notice>Thay đổi có hiệu lực ngay với {num(edit.members)} tài khoản đang dùng nhóm này.</Notice>}</Form></Dialog>}
    {remove && <Confirm title="Xóa nhóm quyền" text={`Xóa nhóm "${remove.name}"?`} action="Xóa" onClose={() => setRemove(null)} run={() => api('DELETE', `/access-groups/${remove.id}`).then(done)} />}
  </Page>;
}
