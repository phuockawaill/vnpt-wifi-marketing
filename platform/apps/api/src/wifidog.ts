// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { Controller, Get, Param, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { noteCall } from './adapters/heard.js';
import { tokenAllows } from './adapters/ruijie-cloud.js';
import { noteAlive, noteUsage } from './device-log.js';
import { Public } from './http.js';
import { findNetwork } from './portal-cache.js';

const text = (v: unknown) => (typeof v === 'string' ? v : '');

/** Các địa chỉ mà AP theo chuẩn WiFiDog gọi tới. AP tự nối /login, /auth, /ping, /portal vào địa chỉ cổng khách. */
@Public()
@Controller('wifidog/:key')
export class WifidogController {
  /** Trình duyệt của khách, do AP chuyển tới. Giữ nguyên tham số rồi mở trang chào như mọi hãng khác. */
  @Get(['', 'login'])
  async login(@Param('key') key: string, @Query() q: Record<string, unknown>, @Req() req: Request, @Res() res: Response) {
    if (q.gw_id && await findNetwork(key)) noteCall(key, 'login', `gw_id ${text(q.gw_id)}${q.apmac ? `, MAC ${text(q.apmac)}` : ''}`);
    const at = req.originalUrl.indexOf('?');
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, `/p/${encodeURIComponent(key)}${at < 0 ? '' : req.originalUrl.slice(at)}`);
  }

  /** AP hỏi khách có được dùng mạng không, lúc đăng nhập và định kỳ sau đó. */
  @Get('auth')
  async auth(@Param('key') key: string, @Query() q: Record<string, unknown>, @Res() res: Response) {
    const down = Math.max(0, Number(q.incoming) || 0), up = Math.max(0, Number(q.outgoing) || 0);
    const ok = tokenAllows(key, q.mac, q.token, down + up);
    // Chỉ ghi nhận khi mã đúng, để người ngoài không làm sai kết quả kiểm tra.
    if (ok) {
      noteCall(key, 'auth', `gw_id ${text(q.gw_id)}`);
      // AP không phải chờ phần ghi số liệu này.
      void findNetwork(key).then((n) => {
        if (!n) return;
        if (q.gw_id) noteAlive(n as { id: string; tenant_id: string }, q.gw_id);
        noteUsage(n as { id: string; tenant_id: string }, text(q.token), { seconds: 0, down, up, ended: q.stage === 'logout' });
      }, () => {});
    }
    res.setHeader('Cache-Control', 'no-store');
    res.type('text/plain').send(`Auth: ${ok ? 1 : 0}\n`);
  }

  @Get('ping')
  async ping(@Param('key') key: string, @Query() q: Record<string, unknown>, @Res() res: Response) {
    // Mạng đã xóa hay CSDL lỗi vẫn trả lời, để AP không coi máy chủ là hỏng.
    const n = await findNetwork(key).catch(() => null);
    if (n) {
      noteCall(key, 'ping', `gw_id ${text(q.gw_id)}`);
      noteAlive(n as { id: string; tenant_id: string }, q.gw_id);
    }
    res.type('text/plain').send('Pong');
  }

  /** AP đã mở mạng. */
  @Get('portal')
  done(@Param('key') key: string, @Res() res: Response) {
    res.redirect(302, `/p/${encodeURIComponent(key)}?wifi=connected`);
  }

  /** AP báo bị từ chối, ví dụ mã đã hết hạn. */
  @Get(['gw_message', 'gw_message.php'])
  denied(@Param('key') key: string, @Res() res: Response) {
    res.redirect(302, `/p/${encodeURIComponent(key)}?wifi=denied`);
  }
}
