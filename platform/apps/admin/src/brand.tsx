// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { useState } from 'react';
import { api, Row } from './api';
import { Asset } from './creatives';
import { Copy, useLoad } from './pages';
import { Form, fmtTime, messageOf, Notice } from './ui';

/** Tên, logo và màu hiện ở trang chào, trang dữ liệu của khách, trang quản trị và báo giá. */
export function Brand({ settings, onSaved }: { settings: Row; onSaved: () => void }) {
  const [saved, setSaved] = useState(false);
  return <section className="panel narrow"><h2>Thương hiệu</h2>{saved && <Notice kind="ok">Đã lưu.</Notice>}
    <Form initial={settings} fields={[
      { name: 'brand_name', label: 'Tên hiển thị', help: 'Thay cho chữ WiFi Marketing trên trang quản trị của đơn vị.' },
      { name: 'brand_logo', label: 'Logo', type: 'custom', help: 'Nên dùng ảnh PNG nền trong suốt.', render: (v, set) => <Asset label="" kind="image" value={v} set={set} clear={() => set(null)} /> },
      { name: 'brand_accent', label: 'Màu chính', type: 'custom', help: 'Dùng cho nút trên trang kết nối mặc định và khi tạo trang từ mẫu. Chọn màu đủ đậm để đọc được chữ trắng.', render: (v, set) => <input type="color" aria-label="Màu chính" value={v} onChange={(e) => set(e.target.value)} /> },
    ]} submit={(v) => { setSaved(false); return api('PUT', '/settings/brand', { brand_name: v.brand_name, brand_logo: v.brand_logo, brand_accent: v.brand_accent }).then(() => { setSaved(true); onSaved(); }); }} /></section>;
}

export function Domain() {
  const { data, error, reload } = useLoad<Row>('/settings/domain');
  const [result, setResult] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!data) return null;
  const check = () => {
    setBusy(true); setResult(null);
    api('POST', '/settings/domain/check').catch((e) => ({ ok: false, message: messageOf(e) })).then((r) => { setResult(r); reload(); setBusy(false); });
  };
  return <section className="panel narrow"><h2>Tên miền riêng</h2>
    <Form key={data.domain ?? ''} initial={{ domain: data.domain ?? '' }} submitLabel="Lưu tên miền" fields={[{ name: 'domain', label: 'Tên miền cho cổng khách', help: `Ví dụ wifi.congty.vn. Để trống thì dùng ${data.home}.` }]}
      submit={(v) => { setResult(null); return api('PUT', '/settings/domain', v).then(reload); }} />
    {data.domain && <div className="form">
      {data.domain_ok_at ? <Notice kind={data.domain_error ? 'error' : 'ok'}>{data.domain_error || `Đang dùng từ ${fmtTime(data.domain_ok_at)}.`}</Notice> : <>
        <p>Làm theo thứ tự rồi bấm Kiểm tra. Cổng khách vẫn dùng địa chỉ chung cho tới khi kiểm tra đạt.</p>
        <ol className="steps"><li>Ở nơi quản lý tên miền, tạo bản ghi CNAME cho <strong>{data.domain}</strong> trỏ tới:<Copy text={data.home} /></li>
          {data.render ? <li>Bản này chạy trên Render: người quản trị hệ thống thêm tên miền trong mục Custom Domains của dịch vụ trên Render.</li> : <li>Chứng chỉ HTTPS được xin tự động ở lần mở đầu tiên.</li>}
          <li>Bấm Kiểm tra. Bản ghi mới có thể cần vài giờ mới có hiệu lực.</li></ol></>}
      {data.domain_ok_at && !data.domain_error && <p className="muted">Địa chỉ cổng khách đã đổi. Hãy mở Hướng dẫn ở từng Wifi Network và nhập lại địa chỉ mới vào thiết bị. Địa chỉ cũ vẫn chạy.</p>}
      {result && !(result.ok && data.domain_ok_at) && <Notice kind={result.ok ? 'ok' : 'error'}>{result.message}</Notice>}
      <footer><button type="button" className="quiet" disabled={busy} onClick={check}>{busy ? 'Đang kiểm tra…' : 'Kiểm tra'}</button></footer></div>}
  </section>;
}
