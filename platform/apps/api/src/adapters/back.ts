import { config } from '../config.js';

/** Trang báo đã vào mạng, để thiết bị đưa khách về sau khi mở mạng. Trang này nhớ nơi khách cần tới tiếp theo. */
export const connectedUrl = (networkKey: string) => `${config.PUBLIC_URL}/p/${encodeURIComponent(networkKey)}?wifi=connected`;
