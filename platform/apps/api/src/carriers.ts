// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
/**
 * Nhận ra nhà mạng theo đầu số. Thuê bao đã chuyển mạng giữ số vẫn mang đầu số cũ, nên cách này nhầm với một phần khách;
 * muốn chắc chắn phải tra cứu ở nhà mạng, và chỉ cần thay hàm isCarrier.
 */
export const CARRIERS = { vinaphone: { name: 'Vinaphone', prefixes: ['081', '082', '083', '084', '085', '088', '091', '094'] } } as const;
export type Carrier = keyof typeof CARRIERS;
/** `phone` là 0912… hoặc +84912…; chỉ cần ba số đầu. */
export const isCarrier = (carrier: Carrier, phone: string) => (CARRIERS[carrier].prefixes as readonly string[]).includes(phone.replace(/^\+84/, '0').slice(0, 3));
