// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { readFile, stat, statfs } from 'node:fs/promises';
import http from 'node:http';
import tls from 'node:tls';
import { config } from './config.js';
import { mailReady, sendMail } from './mail.js';
import { alertText, step, type State } from './monitor-state.js';

/*
 * Chạy thành tiến trình riêng trên máy chủ thật (container "canh-bao"), nên vẫn báo được khi ứng dụng hay cơ sở dữ liệu dừng.
 *   node dist/monitor.js        kiểm tra mỗi phút, báo khi hỏng và khi đã ổn lại
 *   node dist/monitor.js thu    gửi một tin thử tới mọi nơi nhận
 *   node dist/monitor.js zalo   in chat_id của người vừa nhắn cho bot Zalo
 * Cả máy chủ dừng thì tiến trình này cũng dừng: cần thêm một dịch vụ theo dõi từ bên ngoài.
 */
const domain = new URL(config.PUBLIC_URL).hostname;
const BACKUP_DIR = '/sao-luu';
const TIMEOUT = 10_000;

async function zalo(method: string, body: object) {
  const res = await fetch(`https://bot-api.zaloplatforms.com/bot${config.ZALO_BOT_TOKEN}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(40_000),
  });
  const data = await res.json() as { ok?: boolean; description?: string; result?: unknown };
  if (!data.ok) throw new Error(data.description ?? `HTTP ${res.status}`);
  return data.result;
}

const list = (v: string) => v.split(',').map((s) => s.trim()).filter(Boolean);
const targets: { to: string; send: (title: string, text: string) => Promise<unknown> }[] = [
  ...(mailReady ? list(config.ALERT_EMAILS) : []).map((to) => ({ to, send: (title: string, text: string) => sendMail(to, title, text) })),
  ...(config.ZALO_BOT_TOKEN ? list(config.ZALO_CHAT_IDS) : []).map((id) => ({
    to: `Zalo ${id}`, send: (title: string, text: string) => zalo('sendMessage', { chat_id: id, text: `${title}\n\n${text}`.slice(0, 2000) }),
  })),
];

/** Máy chủ thư treo thì không được giữ cả vòng kiểm tra đứng chờ. */
const within = (ms: number, job: Promise<unknown>) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('quá thời gian chờ')), ms);
  job.then(resolve, reject).finally(() => clearTimeout(timer));
});

/** Trả về true khi ít nhất một nơi đã nhận, hoặc khi chưa khai nơi nhận nào (chỉ ghi nhật ký). */
async function notify(title: string, text: string) {
  console.log(`${title}\n${text}`);
  const sent = await Promise.all(targets.map((t) => within(45_000, t.send(title, text)).then(() => true, (e: Error) => {
    console.error(`Không gửi được cảnh báo tới ${t.to}: ${e.message}`);
    return false;
  })));
  return !targets.length || sent.some(Boolean);
}

async function checkApp() {
  const res = await fetch('http://app:8080/healthz', { signal: AbortSignal.timeout(TIMEOUT) }).catch(() => null);
  if (!res) return 'Ứng dụng không trả lời. Khách không mở được trang chào.';
  if (!res.ok) return 'Ứng dụng đang chạy nhưng không dùng được cơ sở dữ liệu.';
}

/** Hỏi thẳng Caddy bằng tên miền thật, vì nhiều máy chủ không tự gọi được địa chỉ công khai của chính mình. */
const checkHttps = () => new Promise<string | undefined>((resolve) => {
  const socket = tls.connect({ host: 'caddy', port: 443, servername: domain, timeout: TIMEOUT }, () => {
    const days = Math.floor((Date.parse(socket.getPeerCertificate().valid_to) - Date.now()) / 86_400_000);
    socket.destroy();
    resolve(days < 14 ? `Chứng chỉ HTTPS của ${domain} còn ${days} ngày mà chưa tự gia hạn.` : undefined);
  });
  const bad = (why: string) => { socket.destroy(); resolve(`Không mở được HTTPS của ${domain}: ${why}.`); };
  socket.on('error', (e) => bad(e.message));
  socket.on('timeout', () => bad('quá thời gian chờ'));
});

/** AP Ruijie có thể gọi /wifidog/ qua HTTP, nên đường dẫn này không được chuyển hướng. */
const checkWifidog = () => new Promise<string | undefined>((resolve) => {
  const bad = 'Thiết bị WiFi không gọi được máy chủ qua HTTP cổng 80 (/wifidog/).';
  const req = http.get({ host: 'caddy', port: 80, path: '/wifidog/kiem-tra/ping', headers: { Host: domain }, timeout: TIMEOUT }, (res) => {
    res.resume();
    resolve(res.statusCode === 200 ? undefined : bad);
  });
  req.on('timeout', () => req.destroy(new Error('timeout')));
  req.on('error', () => resolve(bad));
});

async function checkDisk() {
  const d = await statfs(BACKUP_DIR);
  const free = Math.round((d.bavail / d.blocks) * 100);
  if (free < 15) return `Ổ đĩa máy chủ chỉ còn trống ${free}%.`;
}

const started = Date.now();
async function checkBackup() {
  const raw = await readFile(`${BACKUP_DIR}/trang-thai.json`, 'utf8').catch(() => null);
  // Máy chủ mới cài cần vài phút để có bản đầu tiên.
  if (!raw) return Date.now() - started > 30 * 60_000 ? 'Chưa có bản sao lưu nào.' : undefined;
  const s = JSON.parse(raw) as { ok: boolean; at: string; note: string };
  if (!s.ok) return `Lần sao lưu gần nhất bị lỗi: ${s.note}.`;
  const hours = Math.floor((Date.now() - Date.parse(s.at)) / 3600_000);
  if (hours >= 27) return `Đã ${hours} giờ chưa có bản sao lưu mới.`;
}

/** Hai file này chỉ có khi máy chủ bật tự cập nhật (may-chu/wifi.sh tu-cap-nhat bat). */
async function checkUpdate() {
  const seen = await stat(`${BACKUP_DIR}/github-da-xem`).catch(() => null);
  if (!seen) return;
  const s = JSON.parse(await readFile(`${BACKUP_DIR}/cap-nhat.json`, 'utf8')) as { ok: boolean; note: string };
  if (!s.ok) return `${s.note}.`;
  const hours = Math.floor((Date.now() - seen.mtimeMs) / 3600_000);
  if (hours >= 24) return `Đã ${hours} giờ máy chủ không hỏi được GitHub để tự cập nhật.`;
}

const checks: Record<string, () => Promise<string | undefined>> = {
  'ứng dụng': checkApp, HTTPS: checkHttps, 'thiết bị WiFi': checkWifidog, 'ổ đĩa': checkDisk, 'sao lưu': checkBackup, 'tự cập nhật': checkUpdate,
};

async function sendTest() {
  if (!targets.length) {
    console.error('Chưa có nơi nhận cảnh báo. Cần SMTP_URL và ALERT_EMAILS, hoặc ZALO_BOT_TOKEN và ZALO_CHAT_IDS trong file .env.');
    return false;
  }
  return notify(`[Thử] Cảnh báo WiFi Marketing ${domain}`, 'Nhận được tin này nghĩa là kênh cảnh báo đã hoạt động.');
}

async function findZaloChat() {
  if (!config.ZALO_BOT_TOKEN) {
    console.error('Chưa có ZALO_BOT_TOKEN trong file .env.');
    return false;
  }
  console.log('Hãy nhắn một tin bất kỳ cho bot trên Zalo. Đang chờ 30 giây...');
  const result = await zalo('getUpdates', { timeout: 30 });
  const chats = new Set([result].flat().map((u: any) => u?.message?.chat?.id).filter(Boolean));
  console.log(chats.size ? `ZALO_CHAT_IDS=${[...chats].join(',')}` : `Chưa thấy tin nhắn nào. Zalo trả về: ${JSON.stringify(result)}`);
  return chats.size > 0;
}

function watch() {
  if (!targets.length) console.warn('Chưa có nơi nhận cảnh báo, nên chỉ ghi vào nhật ký.');
  let states = new Map<string, State>();
  const round = async () => {
    const problems = await Promise.all(Object.entries(checks).map(async ([name, check]) =>
      [name, await check().catch((e: Error) => `Không kiểm tra được mục ${name}: ${e.message}`)] as const));
    const { down, up, next } = step(states, problems, Date.now());
    const message = alertText(domain, down, up);
    // Gửi không được thì giữ trạng thái cũ để vòng sau gửi lại.
    if (!message || await notify(message.title, message.text)) states = next;
  };
  const loop = async () => {
    await round().catch((e: Error) => console.error('Vòng kiểm tra lỗi:', e.message));
    setTimeout(loop, 60_000);
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => process.exit(0));
  void loop();
}

const commands: Record<string, () => Promise<boolean>> = { thu: sendTest, zalo: findZaloChat };
const command = process.argv[2];
if (command) {
  const ok = await commands[command]?.().catch((e: Error) => { console.error(e.message); return false; });
  process.exit(ok ? 0 : 1);
}
watch();
