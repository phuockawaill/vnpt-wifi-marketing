// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef, useState } from 'react';
import { Row } from './api';
import { useLoad } from './pages';
import { PLACE_STATE } from './places';
import { fmtTime, num } from './ui';

const VIETNAM: L.LatLngBoundsLiteral = [[8.4, 102.1], [23.4, 109.5]];
/** Nền bản đồ quốc tế ghi tên hai quần đảo không đúng, nên phần mềm tự ghi thêm. */
const ISLANDS: [number, number, string][] = [[16.5, 112, 'Quần đảo Hoàng Sa (Việt Nam)'], [9.6, 113.4, 'Quần đảo Trường Sa (Việt Nam)']];

/** Ranh giới tỉnh Đắk Lắk và các phường, xã từ 01/07/2025. */
interface Borders { province: GeoJSON.GeometryObject; wards: GeoJSON.FeatureCollection }
let borders: Promise<Borders> | undefined;
const loadBorders = () => (borders ??= fetch('/static/dak-lak.json').then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })).catch((e) => { borders = undefined; throw e; });
const BORDER_CREDIT = 'Ranh giới: <a href="https://sapnhap.bando.com.vn" target="_blank" rel="noreferrer">sapnhap.bando.com.vn</a>';

/** Viền tỉnh đậm, viền phường xã mờ. Nằm dưới các chấm địa điểm nên không che và không cản bấm. */
function drawBorders(map: L.Map, data: Borders, hover: boolean) {
  map.createPane('borders').style.zIndex = '350';
  const draw = (g: GeoJSON.GeoJsonObject, style: L.PathOptions, interactive = false) => L.geoJSON(g, { pane: 'borders', interactive, style: { fill: interactive, fillOpacity: 0, lineJoin: 'round', ...style }, attribution: BORDER_CREDIT } as L.GeoJSONOptions).addTo(map);
  const wards = draw(data.wards, { color: '#8a2433', weight: 1, opacity: 0.55 }, hover);
  if (hover) wards.eachLayer((l) => l.bindTooltip(document.createTextNode((l as L.GeoJSON & { feature: GeoJSON.Feature }).feature.properties!.name) as unknown as HTMLElement, { sticky: true })
    .on('mouseover', () => (l as L.Path).setStyle({ fillOpacity: 0.08 })).on('mouseout', () => (l as L.Path).setStyle({ fillOpacity: 0 })));
  draw(data.province, { color: '#fff', weight: 7, opacity: 0.85 });
  return draw(data.province, { color: '#c0182b', weight: 3.5, opacity: 1 }).getBounds();
}

declare global { interface Window { googleMapsReady?: () => void; gm_authFailure?: () => void } }
let google: Promise<void> | undefined;
/** Google đã từ chối một lần thì các bản đồ mở sau dùng luôn nền dự phòng, đến khi tải lại trang. */
let refused = false;
/** Tải thư viện chính thức của Google. Khóa sai, hết hạn mức hoặc chưa bật thanh toán thì Google gọi gm_authFailure. */
const loadGoogle = (key: string) => (google ??= new Promise<void>((done, fail) => {
  window.googleMapsReady = done;
  const script = document.createElement('script');
  script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&language=vi&region=VN&loading=async&callback=googleMapsReady`;
  // Khóa Google giới hạn theo tên miền nên Google cần biết trang nào đang gọi.
  script.referrerPolicy = 'strict-origin-when-cross-origin';
  script.onerror = () => fail(new Error('Không tải được Google Maps'));
  document.head.append(script);
}));

/** Phần nối Google Maps vào Leaflet tìm Leaflet ở biến toàn cục L. */
const googleLayer = () => { (window as unknown as { L: typeof L }).L = L; return import('leaflet.gridlayer.googlemutant'); };

function open(box: HTMLElement, tiles: Row, hover = false) {
  const map = L.map(box, { zoomControl: false }).fitBounds(VIETNAM);
  L.control.zoom({ zoomInTitle: 'Phóng to', zoomOutTitle: 'Thu nhỏ' }).addTo(map);
  map.attributionControl.setPrefix(false);
  let live = true;
  map.on('unload', () => { live = false; });
  const credit = Object.assign(document.createElement('a'), { href: tiles.credit_url, target: '_blank', rel: 'noreferrer', textContent: tiles.credit });
  // Máy chủ bản đồ cần biết trang nào đang gọi; trang quản trị mặc định không gửi thông tin này.
  const plain = L.tileLayer(tiles.url, { maxZoom: 19, attribution: credit.outerHTML, referrerPolicy: 'strict-origin-when-cross-origin' });
  const sorry = () => { plain.addTo(map); map.attributionControl.addAttribution('Google Maps chưa dùng được, đang dùng nền dự phòng'); };
  if (tiles.google && refused) sorry();
  else if (tiles.google) {
    let shown: L.Control.Layers | undefined;
    const kinds: Record<string, L.Layer> = {};
    // Google không chạy được thì vẫn phải có bản đồ để dùng.
    const back = (why: string) => {
      refused = true;
      console.error(why);
      if (!live) return;
      shown?.remove();
      for (const l of Object.values(kinds)) l.remove();
      sorry();
    };
    window.gm_authFailure = () => back('Google từ chối khóa bản đồ: kiểm tra khóa, tên miền được phép và thanh toán');
    Promise.all([loadGoogle(tiles.google), googleLayer()]).then(() => {
      if (!live) return;
      kinds['Bản đồ'] = L.gridLayer.googleMutant({ type: 'roadmap', maxZoom: 20 });
      kinds['Vệ tinh'] = L.gridLayer.googleMutant({ type: 'hybrid', maxZoom: 20 });
      kinds['Bản đồ'].addTo(map);
      shown = L.control.layers(kinds, undefined, { collapsed: false }).addTo(map);
    }).catch((e) => back(e.message));
  } else plain.addTo(map);
  for (const [lat, lng, text] of ISLANDS) L.marker([lat, lng], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'island', html: text, iconSize: [110, 32] }) }).addTo(map);
  // Thiếu ranh giới thì bản đồ vẫn dùng được.
  const area = loadBorders().then((b) => (live ? drawBorders(map, b, hover) : null)).catch((e) => { console.error('Không tải được ranh giới:', e.message); return null; });
  return { map, area };
}

export default function PlacesMap({ places, tiles }: { places: Row[]; tiles: Row }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const { map, area } = open(box.current!, tiles, true);
    const at = places.filter((p) => p.lat !== null);
    for (const p of at) {
      const card = document.createElement('div');
      const line = (tag: string, text: string) => card.appendChild(document.createElement(tag)).textContent = text;
      line('strong', p.name);
      line('div', [p.address, p.ward, p.province].filter(Boolean).join(', '));
      line('div', `${PLACE_STATE[p.state]![1]}, ${num(p.aps_on)} trên ${num(p.aps)} AP`);
      line('div', `${num(p.connections)} lượt kết nối trong 7 ngày`);
      if (p.last_seen_at) line('div', `Khách gần nhất ${fmtTime(p.last_seen_at)}`);
      L.circleMarker([p.lat, p.lng], { radius: 9, color: '#fff', weight: 2, fillColor: PLACE_STATE[p.state]![2], fillOpacity: 1 }).bindPopup(card).bindTooltip(document.createTextNode(p.name) as unknown as HTMLElement).addTo(map);
    }
    // AP chỉ hiện khi phóng gần, vì các AP của một điểm phát cách nhau vài chục mét.
    const aps = L.layerGroup();
    for (const p of places) for (const a of p.points as Row[]) {
      L.circleMarker([a.lat, a.lng], { radius: 6, color: '#14263d', weight: 2, fillColor: '#ffd24d', fillOpacity: 1 }).bindTooltip(document.createTextNode(`${a.name}, ${p.name}`) as unknown as HTMLElement).addTo(aps);
    }
    const near = () => { if (map.getZoom() >= 15) aps.addTo(map); else aps.remove(); };
    map.on('zoomend', near);
    if (at.length) map.fitBounds(L.latLngBounds(at.map((p) => [p.lat, p.lng])), { padding: [40, 40], maxZoom: 15, animate: false });
    near();
    // Mọi địa điểm đều trong tỉnh thì mở ra thấy trọn tỉnh, trừ khi người xem đã tự phóng hoặc kéo.
    let moved = false;
    map.once('mousedown wheel touchstart', () => { moved = true; });
    area.then((b) => { if (b && !moved && at.every((p) => b.contains([p.lat, p.lng]))) map.fitBounds(b, { padding: [12, 12], animate: false }); });
    return () => { map.remove(); };
  }, [places, tiles]);
  return <div ref={box} className="map" role="region" aria-label="Bản đồ địa điểm. Danh sách ở bảng bên dưới." />;
}

/** Bấm lên bản đồ để đặt tọa độ. */
export function PickMap({ value, set }: { value: Row; set: (v: Row) => void }) {
  const { data } = useLoad<Row>('/locations/status');
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const pin = useRef<L.CircleMarker | null>(null);
  const [save] = useState(() => ({ set }));
  save.set = set;
  useEffect(() => {
    if (!data) return;
    const m = (map.current = open(box.current!, data.tiles).map);
    m.on('click', (e) => save.set({ lat: Number(e.latlng.lat.toFixed(6)), lng: Number(e.latlng.wrap().lng.toFixed(6)) }));
    const near = data.data.filter((p: Row) => p.lat !== null);
    if (near.length) m.fitBounds(L.latLngBounds(near.map((p: Row) => [p.lat, p.lng])), { padding: [20, 20], maxZoom: 14 });
    return () => { m.remove(); map.current = pin.current = null; };
  }, [data, save]);
  const { lat, lng } = value;
  useEffect(() => {
    if (!map.current) return;
    pin.current?.remove();
    pin.current = null;
    if (typeof lat !== 'number' || typeof lng !== 'number' || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
    pin.current = L.circleMarker([lat, lng], { radius: 9, color: '#fff', weight: 2, fillColor: '#1757ac', fillOpacity: 1 }).addTo(map.current);
    if (!map.current.getBounds().contains([lat, lng]) || map.current.getZoom() < 10) map.current.setView([lat, lng], Math.max(15, map.current.getZoom()));
  }, [lat, lng, data]);
  return <div ref={box} className="map small" role="application" aria-label="Bản đồ, bấm để đặt vị trí" />;
}
