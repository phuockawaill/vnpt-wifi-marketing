// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { CSSProperties, useState } from 'react';
import { api, Row } from './api';
import { Check } from './creatives';
import { useLoad } from './pages';
import { Dialog, Form } from './ui';

const SIZE: Record<string, number> = { s: 7, m: 8, l: 11, xl: 14 };
/** Hình thu nhỏ của một trang, vẽ gần đúng để chọn mẫu cho nhanh. */
function Mini({ doc }: { doc: Row }) {
  const line = (key: string, className: string, text: string) => <span key={key} className={className}>{text}</span>;
  const draw = (b: Row, i: number) => {
    const k = String(i);
    if (b.type === 'text') return <p key={k} style={{ fontSize: SIZE[b.size], fontWeight: b.bold ? 700 : 400, textAlign: b.align }}>{b.text}</p>;
    if (b.type === 'image') return <img key={k} src={`/media/${b.asset_id}/480`} alt="" style={{ width: `${b.width ?? 100}%` }} />;
    if (b.type === 'code') return <p key={k} className="code">&lt;/&gt;</p>;
    if (b.type === 'countdown') return <p key={k} style={{ fontSize: 13, fontWeight: 700 }}>08:15:30</p>;
    if (b.type === 'survey') return <div key={k} className="ask">{b.questions.map((q: Row) => <p key={q.key}>{q.label}{(q.options.length ? q.options.slice(0, 3) : ['']).map((x: string) => line(x, q.options.length ? 'choice' : 'box', x))}</p>)}{line('go', 'go', b.label)}</div>;
    if (b.type === 'otp' || b.type === 'voucher') return <div key={k} className="ask">{line('in', 'box', b.type === 'otp' ? 'Số điện thoại' : 'Mã voucher')}{line('go', 'go', b.label)}</div>;
    if (b.type === 'social') return <div key={k} className="ask">{b.providers.map((x: string) => line(x, 'go', x[0]!.toUpperCase() + x.slice(1)))}</div>;
    if (b.type === 'connect') return line(k, doc.blocks.some((x: Row) => ['survey', 'otp', 'social', 'voucher'].includes(x.type)) ? 'go plain' : 'go', b.label);
    return b.type === 'link' ? <u key={k} style={{ fontSize: 8 }}>{b.label}</u> : null;
  };
  return <div className="thumb" aria-hidden="true" style={{ background: doc.background, color: doc.text, '--mini': doc.accent } as CSSProperties}>{doc.blocks.map(draw)}</div>;
}

/** Đưa logo lên đầu và đổi màu nút theo thương hiệu của đơn vị. */
const branded = (doc: Row, brand: Row) => ({
  ...doc, accent: brand.brand_accent,
  blocks: [...(brand.brand_logo ? [{ type: 'image', asset_id: brand.brand_logo, alt: brand.brand_name || 'Logo', width: 40, align: 'center', size: 'm', space: 16 }] : []), ...doc.blocks],
});

export function NewCreative({ templates, industries, onDone, onClose }: { templates: Row[]; industries: Row[]; onDone: (c: Row) => void; onClose: () => void }) {
  const { data: brand } = useLoad<Row>('/creatives/brand');
  const [industry, setIndustry] = useState('');
  const [chosen, setChosen] = useState('');
  const [own, setOwn] = useState(true);
  const canBrand = !!brand && (!!brand.brand_logo || !!brand.brand_name);
  const look = (t: Row) => (canBrand && own ? branded(t.document, brand!) : t.document);
  const t = templates.find((x) => x.id === chosen);
  return <Dialog title={t ? 'Đặt tên trang' : 'Chọn mẫu'} onClose={onClose} wide>
    {t ? <><div className="picked"><Mini doc={look(t)} /><div><Form initial={{ name: t.name }} submitLabel="Tạo trang" onCancel={() => setChosen('')}
      fields={[{ name: 'name', label: 'Tên trang', required: true, help: 'Chỉ dùng trong trang quản trị, khách không thấy.' }]}
      submit={(v) => api('POST', '/creatives', { name: v.name, document: look(t) }).then(onDone)}>
      {canBrand && <Check label="Dùng logo và màu của đơn vị" value={own} set={setOwn} />}</Form></div></div></>
      : <div className="form"><button type="button" className="quiet own" onClick={() => setChosen('code')}><span className="strong">Tự viết mã HTML, CSS, JavaScript</span><small>Bắt đầu từ một trang mẫu ngắn, hoặc mở tệp HTML có sẵn.</small></button>
        <div className="segments" role="group" aria-label="Ngành">{[{ id: '', name: 'Tất cả' }, ...industries].map((x) => <button key={x.id} type="button" aria-pressed={x.id === industry} onClick={() => setIndustry(x.id)}>{x.name}</button>)}</div>
        <ul className="gallery">{templates.filter((x) => !industry || x.industry === industry).map((x) => <li key={x.id}><button type="button" onClick={() => setChosen(x.id)}><Mini doc={x.document} /><span className="strong">{x.name}</span><small>{industries.find((i) => i.id === x.industry)?.name}</small></button></li>)}</ul></div>}
  </Dialog>;
}
