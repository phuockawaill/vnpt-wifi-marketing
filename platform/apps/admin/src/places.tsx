// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router';
import { Row } from './api';
import { can, useLoad, User } from './pages';
import { fmtTime, Notice, num, Page, Tag } from './ui';

// Phần vẽ bản đồ khá nặng nên chỉ tải khi cần.
const PlacesMap = lazy(() => import('./map'));
const PickMap = lazy(() => import('./map').then((m) => ({ default: m.PickMap })));
/** Tình trạng một địa điểm: màu của nhãn, chữ, màu chấm trên bản đồ. */
export const PLACE_STATE: Record<string, ['' | 'ok' | 'warn' | 'bad', string, string]> = {
  ok: ['ok', 'Đang hoạt động', '#17683a'], part: ['warn', 'Một số AP im lặng', '#b86e00'], down: ['bad', 'Mất tín hiệu', '#a3201c'], new: ['', 'Chưa có khách', '#56677c'],
};

const URGENT = ['down', 'part', 'ok', 'new'];

export function PlaceTable({ rows }: { rows: Row[] }) {
  return <div className="table"><table><thead><tr><th>Địa điểm</th><th>Tình trạng</th><th className="right">AP hoạt động</th><th className="right">Kết nối 7 ngày</th><th>Khách gần nhất</th></tr></thead>
    <tbody>{rows.map((p) => <tr key={p.id}><td><span className="strong">{p.name}</span><small>{[p.address, p.ward].filter(Boolean).join(', ')}</small></td><td><Tag kind={PLACE_STATE[p.state]![0]}>{PLACE_STATE[p.state]![1]}</Tag></td>
      <td className="right">{num(p.aps_on)} / {num(p.aps)}</td><td className="right">{num(p.connections)}</td><td>{fmtTime(p.last_seen_at)}</td></tr>)}</tbody></table></div>;
}

export function PlacesOnMap({ me }: { me: User }) {
  const { data, error } = useLoad<{ data: Row[]; tiles: Row }>('/locations/status');
  const [state, setState] = useState('');
  if (error) return <Page title="Bản đồ WiFi"><Notice kind="error">{error}</Notice></Page>;
  if (!data) return <Page title="Bản đồ WiFi"><p className="muted">Đang tải…</p></Page>;
  const rows = data.data.filter((p) => !state || p.state === state).sort((a, b) => URGENT.indexOf(a.state) - URGENT.indexOf(b.state));
  const lost = data.data.filter((p) => p.lat === null).length;
  return <Page title="Bản đồ WiFi">
    <div className="segments legend" role="group" aria-label="Tình trạng"><button type="button" aria-pressed={!state} onClick={() => setState('')}>Tất cả {num(data.data.length)}</button>
      {Object.keys(PLACE_STATE).map((k) => <button key={k} type="button" aria-pressed={state === k} onClick={() => setState(k)}><i style={{ background: PLACE_STATE[k]![2] }} />{PLACE_STATE[k]![1]} {num(data.data.filter((p) => p.state === k).length)}</button>)}</div>
    {lost > 0 && <Notice kind="warn">{num(lost)} địa điểm chưa có tọa độ nên chưa hiện trên bản đồ.{can(me, 'location:write') && <> Mở <Link to="/locations">Địa điểm</Link>, bấm Sửa rồi chọn vị trí.</>}</Notice>}
    <MapOf places={rows} tiles={data.tiles} />
    <p className="muted">Phóng gần một điểm phát để thấy từng AP, là các chấm vàng.</p>
    {rows.length ? <PlaceTable rows={rows} /> : <div className="empty">Không có địa điểm nào.</div>}
  </Page>;
}
export const MapOf = ({ places, tiles }: { places: Row[]; tiles: Row }) => <Suspense fallback={<div className="map" />}><PlacesMap places={places} tiles={tiles} /></Suspense>;

/** Ô tọa độ: gõ tay, bấm trên bản đồ, hoặc lấy vị trí đang đứng. */
export function Position({ value, set }: { value: Row; set: (v: Row) => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const box = (key: 'lat' | 'lng', label: string) => <input type="number" step="any" aria-label={label} placeholder={label} value={value[key] ?? ''} onChange={(e) => set({ ...value, [key]: e.target.value === '' ? null : Number(e.target.value) })} />;
  const here = () => navigator.geolocation?.getCurrentPosition((p) => { setError(''); set({ lat: Number(p.coords.latitude.toFixed(6)), lng: Number(p.coords.longitude.toFixed(6)) }); },
    (e) => setError(e.code === 1 ? 'Trình duyệt chưa cho phép lấy vị trí.' : 'Chưa lấy được vị trí.'), { enableHighAccuracy: true, timeout: 15_000 });
  return <div className="position"><div className="rule">{box('lat', 'Vĩ độ')}{box('lng', 'Kinh độ')}</div>
    <div className="buttons"><button type="button" className="link" onClick={() => setOpen(!open)}>{open ? 'Đóng bản đồ' : 'Chọn trên bản đồ'}</button><button type="button" className="link" onClick={here}>Dùng vị trí đang đứng</button></div>
    {error && <p className="bad">{error}</p>}{open && <Suspense fallback={<div className="map small" />}><PickMap value={value} set={set} /></Suspense>}</div>;
}
