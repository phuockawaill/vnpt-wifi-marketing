// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import nodemailer from 'nodemailer';
import { config } from './config.js';

const transport = config.SMTP_URL ? nodemailer.createTransport(config.SMTP_URL) : null;

export const mailReady = !!transport;

/** Khi chưa cấu hình SMTP thì in thư ra màn hình máy chủ, để thử được lúc phát triển. */
export async function sendMail(to: string, subject: string, text: string, more: { html?: string; attachments?: { filename: string; content: Buffer }[] } = {}) {
  if (!transport) return void console.log(`[Thư chưa gửi vì chưa cấu hình SMTP_URL]\nTới: ${to}\n${subject}\n${text}`);
  await transport.sendMail({ from: config.MAIL_FROM, to, subject, text, ...more });
}
