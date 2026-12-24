// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { api, Row } from './api';
import { Copy } from './pages';
import { Dialog, fmtTime, messageOf, Notice } from './ui';

export function Qr({ text, label }: { text: string; label: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => { QRCode.toDataURL(text, { margin: 1, width: 440 }).then(setSrc, () => setSrc('')); }, [text]);
  return src ? <img className="qr" src={src} alt={label} /> : null;
}

/** Mở bản đã lưu trên điện thoại thật, không cần đăng nhập. */
export function PhonePreview({ id, onClose }: { id: string; onClose: () => void }) {
  const [link, setLink] = useState<Row | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api('POST', '/shares', { kind: 'creative', id }).then(setLink, (e) => setError(messageOf(e))); }, [id]);
  return <Dialog title="Xem trên điện thoại" onClose={onClose}><div className="form">
    {error ? <Notice kind="error">{error}</Notice> : !link ? <p className="muted">Đang tạo mã…</p> : <>
      <p>Mở máy ảnh trên điện thoại và quét mã này. Bấm nút trên trang xem thử không kết nối mạng thật.</p>
      <Qr text={link.url} label="Mã QR mở trang xem trước" /><Copy text={link.url} />
      <p className="muted">Ai có mã đều xem được tới {fmtTime(link.expires_at)}. Muốn tắt sớm thì dùng nút Chia sẻ, Thu hồi mọi liên kết.</p></>}
  </div></Dialog>;
}
