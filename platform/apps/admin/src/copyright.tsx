// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { useState } from 'react';
import { Dialog } from './ui';

/** Máy chủ kiểm tra dòng này trong bản dựng, sửa hoặc gỡ thì phần mềm không khởi động. */
export const NOTICE = '© 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Trung tâm Kinh doanh Giải pháp, Viễn thông Đắk Lắk. Bảo lưu mọi quyền.';
/** Điền lúc dựng, xem vite.config.ts. */
declare const APP_VERSION: string, APP_DATE: string;
const FACTS = [
  ['Tên phần mềm', 'WiFi Marketing'], ['Phiên bản', APP_VERSION], ['Cập nhật', APP_DATE],
  ['Tác giả', 'Nguyễn Văn Phước'], ['Đơn vị', 'Nhóm Tổng hợp, Trung tâm Kinh doanh Giải pháp, Viễn thông Đắk Lắk'],
];

/** Thanh dưới cùng của mọi trang quản trị, kể cả trang đăng nhập. */
export function InfoBar() {
  const [open, setOpen] = useState(false);
  return <>
    <footer className="infobar noprint">
      <span><strong>WiFi Marketing</strong> phiên bản {APP_VERSION}</span>
      <span>Tác giả: <strong>Nguyễn Văn Phước</strong></span>
      <span className="unit">Trung tâm Kinh doanh Giải pháp, Viễn thông Đắk Lắk</span>
      <span className="rights">© 2026. Bảo lưu mọi quyền</span>
      <button type="button" onClick={() => setOpen(true)}>Thông tin phần mềm</button>
    </footer>
    {open && <Dialog title="Thông tin phần mềm" onClose={() => setOpen(false)}><div className="form">
      <dl className="about">{FACTS.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <p>{NOTICE}</p>
      <p className="muted">Không được sao chép, sửa đổi, phân phối hoặc cài đặt cho bên khác khi chưa có văn bản đồng ý của chủ sở hữu quyền.</p>
    </div></Dialog>}
  </>;
}
