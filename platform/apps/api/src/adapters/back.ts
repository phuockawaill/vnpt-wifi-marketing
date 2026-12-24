// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { config } from '../config.js';
import type { RedirectContext } from './types.js';

/** Quay lại đúng tên miền khách đã mở, vì trang nhớ nơi cần tới trong bộ nhớ của trình duyệt theo từng tên miền. Trang báo đã vào mạng, để thiết bị đưa khách về sau khi mở mạng. Trang này nhớ nơi khách cần tới tiếp theo. */
export const connectedUrl = (networkKey: string, ctx: RedirectContext) => `${ctx.base ?? config.PUBLIC_URL}/p/${encodeURIComponent(networkKey)}?wifi=connected`;
