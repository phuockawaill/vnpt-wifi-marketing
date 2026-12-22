/** Nhà cung cấp tin nhắn SMS brandname hoặc Zalo ZNS. Thêm nhà cung cấp = thêm một mục vào CHANNELS. */
export interface MessageChannel {
  id: string;
  name: string;
  /** Trả về mã để hiện ngay trên màn hình khách; chỉ kênh giả lập được làm vậy. */
  sendCode(kind: 'sms' | 'zalo', phone: string, code: string): Promise<{ preview?: string }>;
}
export const CHANNELS: MessageChannel[] = [
  {
    id: 'simulator', name: 'Giả lập: hiện mã trên màn hình, không gửi tin thật',
    sendCode: async (_kind, _phone, code) => ({ preview: code }),
  },
];
export const channelOf = (id: string) => CHANNELS.find((c) => c.id === id);
