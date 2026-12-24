// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
/** Nhà cung cấp tin nhắn SMS brandname hoặc Zalo ZNS. Thêm nhà cung cấp = thêm một mục vào CHANNELS. */
export interface MessageChannel {
  id: string;
  name: string;
  /** Trả về mã để hiện ngay trên màn hình khách; chỉ kênh giả lập được làm vậy. */
  sendCode(kind: 'sms' | 'zalo', phone: string, code: string): Promise<{ preview?: string }>;
  /** Tin chăm sóc khách. Không gửi được thì ném lỗi; `simulated` khi tin không thực sự đi. */
  sendText(kind: 'sms' | 'zalo', phone: string, text: string): Promise<{ simulated?: boolean }>;
}
export const CHANNELS: MessageChannel[] = [
  {
    id: 'simulator', name: 'Giả lập: không gửi tin thật, mã hiện trên màn hình',
    sendCode: async (_kind, _phone, code) => ({ preview: code }),
    sendText: async () => ({ simulated: true }),
  },
];
export const channelOf = (id: string) => CHANNELS.find((c) => c.id === id);
