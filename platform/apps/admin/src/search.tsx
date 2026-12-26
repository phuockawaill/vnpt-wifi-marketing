// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { api, Row } from './api';
import { Dialog, messageOf, Notice } from './ui';

/** Loại kết quả: tên hiển thị, và nơi mở. */
const KINDS: Record<string, [string, (r: Row) => string]> = {
  campaign: ['Chiến dịch', (r) => `/campaigns?q=${encodeURIComponent(r.name)}`],
  creative: ['Trang quảng cáo', (r) => `/creatives/${r.id}`],
  location: ['Địa điểm', (r) => `/locations?q=${encodeURIComponent(r.name)}`],
  ap: ['AP', (r) => `/access-points?q=${encodeURIComponent(r.name)}`],
  network: ['Wifi Network', (r) => `/networks?q=${encodeURIComponent(r.name)}`],
  customer: ['Khách hàng quảng cáo', (r) => `/customers/${r.id}`],
  order: ['Đơn quảng cáo', (r) => `/orders/${r.id}`],
  voucher: ['Voucher', (r) => `/vouchers?q=${encodeURIComponent(r.name)}`],
};
/** Bỏ dấu, để gõ "chien dich" vẫn ra mục Chiến dịch. */
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();

/** Tìm nhanh từ mọi trang. pages là các mục menu người này mở được. */
export function QuickSearch({ pages, onClose }: { pages: [string, string][]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ q: string; rows: Row[] }>({ q: '', rows: [] });
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const text = q.trim();
  useEffect(() => {
    setError('');
    if (text.length < 2) return;
    let live = true;
    const t = setTimeout(() => api<{ data: Row[] }>('GET', `/search?q=${encodeURIComponent(text)}`).then((r) => live && setFound({ q: text, rows: r.data }), (e) => live && setError(messageOf(e))), 200);
    return () => { live = false; clearTimeout(t); };
  }, [text]);
  const menu = pages.filter(([, label]) => text && plain(label).includes(plain(text))).map(([to, label]) => ({ key: to, to, label, kind: 'Mục', detail: '' }));
  const rows = text.length < 2 ? [] : found.rows.map((r) => ({ key: r.id, to: KINDS[r.type]![1](r), label: r.name, kind: KINDS[r.type]![0], detail: r.detail }));
  const all = [...menu, ...rows];
  const go = (to: string) => { onClose(); navigate(to); };
  return (
    <Dialog title="Tìm nhanh" onClose={onClose}>
      <form className="form quick" onSubmit={(e) => { e.preventDefault(); if (all[0]) go(all[0].to); }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          e.preventDefault();
          const stops = [...e.currentTarget.querySelectorAll<HTMLElement>('input, li button')];
          stops[(stops.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1) + stops.length) % stops.length]?.focus();
        }}>
        <input type="search" data-focus aria-label="Tìm nhanh" placeholder="Chiến dịch, địa điểm, AP, MAC, đơn quảng cáo" value={q} onChange={(e) => setQ(e.target.value)} />
        {error && <Notice kind="error">{error}</Notice>}
        <ul>{all.map((x) => <li key={x.key}><button type="button" className="quiet" onClick={() => go(x.to)}><span>{x.label}{x.detail && <small>{x.detail}</small>}</span><small>{x.kind}</small></button></li>)}</ul>
        {!all.length && !error && <p className="muted">{text.length < 2 ? 'Hãy gõ ít nhất 2 ký tự.' : found.q === text ? 'Không tìm thấy.' : 'Đang tìm…'}</p>}
      </form>
    </Dialog>
  );
}
