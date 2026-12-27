// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { KeyboardEvent, useRef, useState } from 'react';
import { Row } from './api';
import { AssetPicker } from './creatives';
import { Notice, num } from './ui';

const TABS: [string, string][] = [['html', 'HTML'], ['css', 'CSS'], ['js', 'JavaScript']];
const MAX = 40_000;

/** Ô soạn mã cho trang tự viết. Mã chạy trong khung cách ly, xem public/code.html. */
export function CodeFields({ b, set }: { b: Row; set: (o: Row) => void }) {
  const [tab, setTab] = useState('html');
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const value: string = b[tab];
  /** Chèn vào chỗ con trỏ, giữ được lệnh hoàn tác của trình duyệt. */
  const insert = (text: string) => { box.current!.focus(); if (!document.execCommand('insertText', false, text)) set({ [tab]: value + text }); };
  // Tab để lùi dòng. Bấm Esc trước thì Tab lại chuyển sang ô kế tiếp như thường, cho người dùng bàn phím.
  const leaving = useRef(false);
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { leaving.current = true; return; }
    if (e.key === 'Tab' && !e.shiftKey && !leaving.current) { e.preventDefault(); insert('  '); }
    leaving.current = false;
  };
  const read = async (f?: File) => {
    if (!f) return;
    const text = await f.text();
    file.current!.value = '';
    if (text.length > MAX) return setError(`Tệp có ${num(text.length)} ký tự, tối đa ${num(MAX)}. Ảnh hãy đưa vào thư viện thay vì nhúng thẳng vào mã.`);
    setError('');
    set({ html: text, css: '', js: '' });
    setTab('html');
  };
  const connects = /data-wifi\s*=\s*["']?connect/.test(b.html);
  return <div className="code-edit">
    <div className="segments" role="group" aria-label="Loại mã">{TABS.map(([k, t]) => <button key={k} type="button" aria-pressed={k === tab} onClick={() => setTab(k)}>{t}</button>)}</div>
    <textarea ref={box} key={tab} aria-label={`Mã ${TABS.find(([k]) => k === tab)![1]}`} rows={16} wrap="off" spellCheck={false} autoCapitalize="off" autoCorrect="off" maxLength={MAX} value={value} onKeyDown={key} onChange={(e) => set({ [tab]: e.target.value })} />
    <div className="buttons">{tab !== 'js' && <button type="button" className="quiet" onClick={() => setPicking(true)}>Chèn ảnh</button>}
      {tab === 'html' && !connects && <button type="button" className="quiet" onClick={() => insert('<button data-wifi="connect">Kết nối Internet</button>')}>Chèn nút kết nối</button>}
      <button type="button" className="quiet" onClick={() => file.current!.click()}>Mở tệp HTML</button><input ref={file} type="file" accept=".html,.htm,text/html" hidden onChange={(e) => read(e.target.files?.[0])} /></div>
    {error && <Notice kind="error">{error}</Notice>}
    <p className="muted">{connects ? 'Nút kết nối chuẩn tự ẩn khi nút trong mã hiện ra.' : 'Mã chưa có nút kết nối, nên khách dùng khối kết nối bên dưới.'}</p>
    <details><summary>Cách viết mã</summary><ul>
      <li><code>data-wifi="connect"</code> trên nút nào thì bấm nút đó là vào mạng.</li>
      <li>Liên kết <code>&lt;a href="https://…"&gt;</code> mở ở tab mới và được tính vào báo cáo.</li>
      <li>Trong JavaScript có <code>WiFi.connect()</code>, <code>WiFi.open(url)</code>, <code>WiFi.place</code> (tên địa điểm), <code>WiFi.returning</code> (khách quay lại), <code>WiFi.lang</code>.</li>
      <li><code>var(--accent)</code> là màu nút của trang.</li>
      <li>Mã không gọi được ra ngoài, vì khách chưa có mạng: ảnh lấy từ thư viện, CSS và JavaScript viết thẳng vào đây.</li>
      <li>Thông tin gõ vào ô trong mã không được lưu. Muốn hỏi khách thì thêm khối Khảo sát.</li></ul></details>
    {picking && <AssetPicker kind="image" onClose={() => setPicking(false)} onPick={(id) => { setPicking(false); setTimeout(() => insert(tab === 'css' ? `url(/media/${id}/960)` : `<img src="/media/${id}/960" alt="">`)); }} />}
  </div>;
}
