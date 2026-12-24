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

function open(box: HTMLElement, tiles: Row) {
  const map = L.map(box, { zoomControl: false }).fitBounds(VIETNAM);
  L.control.zoom({ zoomInTitle: 'Phóng to', zoomOutTitle: 'Thu nhỏ' }).addTo(map);
  map.attributionControl.setPrefix(false);
  const credit = Object.assign(document.createElement('a'), { href: tiles.credit_url, target: '_blank', rel: 'noreferrer', textContent: tiles.credit });
  // Máy chủ bản đồ cần biết trang nào đang gọi; trang quản trị mặc định không gửi thông tin này.
  L.tileLayer(tiles.url, { maxZoom: 19, attribution: credit.outerHTML, referrerPolicy: 'strict-origin-when-cross-origin' }).addTo(map);
  for (const [lat, lng, text] of ISLANDS) L.marker([lat, lng], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'island', html: text, iconSize: [110, 32] }) }).addTo(map);
  return map;
}

export default function PlacesMap({ places, tiles }: { places: Row[]; tiles: Row }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const map = open(box.current!, tiles);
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
    if (at.length) map.fitBounds(L.latLngBounds(at.map((p) => [p.lat, p.lng])), { padding: [40, 40], maxZoom: 15 });
    near();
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
    const m = (map.current = open(box.current!, data.tiles));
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
