// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
/** Khách nhập dạng DD/MM; lưu dạng MM-DD để so sánh và sắp xếp. Sai thì trả về null. */
export function parseBirthday(raw: unknown): string | null {
  const m = typeof raw === 'string' && /^(\d{1,2})\/(\d{1,2})$/.exec(raw.trim());
  if (!m) return null;
  const [d, mo] = [Number(m[1]), Number(m[2])];
  if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(2024, mo, 0)).getUTCDate()) return null; // 2024 là năm nhuận nên 29/02 hợp lệ
  return `${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
export const showBirthday = (b?: string | null) => (b ? `${b.slice(3)}/${b.slice(0, 2)}` : '');

/** Các ngày sinh cần chúc khi còn `ahead` ngày nữa. Người sinh 29/02 được chúc vào 28/02 của năm không nhuận. */
export function birthdaysOn(today: string, ahead: number): string[] {
  const at = new Date(Date.parse(today) + ahead * 86_400_000);
  const day = at.toISOString().slice(5, 10);
  const leap = new Date(Date.UTC(at.getUTCFullYear(), 2, 0)).getUTCDate() === 29;
  return day === '02-28' && !leap ? [day, '02-29'] : [day];
}
