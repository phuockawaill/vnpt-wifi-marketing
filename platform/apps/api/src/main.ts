// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import 'reflect-metadata';
import { Controller, Get, Module, Redirect } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { AccessGroupController } from './access-groups.js';
import { AccessPointController } from './access-points.js';
import { AssetController } from './assets.js';
import { DomainController, DomainPublicController } from './domains.js';
import { AttentionController } from './attention.js';
import { AuthController } from './auth.js';
import { TwoFactorController } from './two-factor.js';
import { ensureFirstAdmin } from './bootstrap-admin.js';
import { CampaignController } from './campaigns.js';
import { startDeviceLog } from './device-log.js';
import { ReadinessController } from './readiness.js';
import { config, isHttps } from './config.js';
import { CreativeController } from './creatives.js';
import { asSystem, migrate, pool } from './db.js';
import { seedDemo, seedPositionsDemo } from './demo.js';
import { seedMarketingDemo } from './demo-marketing.js';
import { events } from './events.js';
import { GuestController } from './guests.js';
import { SurveyController } from './surveys.js';
import { AuthGuard, ProblemFilter, Public } from './http.js';
import { startJobs } from './jobs.js';
import { LocationController } from './locations.js';
import { NetworkController } from './networks.js';
import { CustomerController } from './customers.js';
import { OrderController } from './orders.js';
import { PortalController } from './portal.js';
import { PrivacyController } from './privacy.js';
import { startRadius } from './radius.js';
import { DashboardController } from './dashboard.js';
import { IncidentController } from './incidents.js';
import { SearchController } from './search.js';
import { ReportController } from './reports.js';
import { RevenueController } from './revenue.js';
import { SettingsController } from './settings.js';
import { ShareController, SharedController } from './shares.js';
import { checkCopyright } from './copyright.js';
import { ReportMailController } from './report-mail.js';
import { SocialController } from './social.js';
import { CareRuleController } from './care-rules.js';
import { LoyaltyController } from './loyalty.js';
import { CareController, StopController } from './care.js';
import { SegmentController } from './segments.js';
import { ApiKeyController } from './api-keys.js';
import { WebhookController } from './webhooks.js';
import { SystemController } from './system.js';
import { TenantController } from './tenants.js';
import { PartnerController, UserController } from './users.js';
import { WifidogController } from './wifidog.js';
import { VoucherController } from './vouchers.js';

@Public()
@Controller()
class RootController {
  @Get() @Redirect('/admin/') root() {}
  @Get('healthz') async health() {
    await asSystem((tx) => tx.one('SELECT 1'));
    return { status: 'ok' };
  }
}

@Module({
  controllers: [RootController, AuthController, TwoFactorController, SystemController, TenantController, UserController, PartnerController, AccessGroupController, NetworkController, ReadinessController, LocationController,
    AccessPointController, DashboardController, IncidentController, SearchController, ReportController, PortalController, WifidogController, PrivacyController, AssetController, CreativeController, CampaignController,
    GuestController, SurveyController, VoucherController, DomainController, DomainPublicController, SettingsController, ShareController, SharedController, AttentionController,
    SocialController, CareController, CareRuleController, LoyaltyController, StopController, SegmentController, CustomerController, OrderController, RevenueController, ReportMailController, ApiKeyController, WebhookController],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }, { provide: APP_FILTER, useClass: ProblemFilter }],
})
class AppModule {}

const root = path.join(import.meta.dirname, '..');
const admin = path.join(root, '..', 'admin', 'dist');
checkCopyright(path.join(root, '..', '..', 'LICENSE'), admin);
await migrate();
await ensureFirstAdmin();
if (config.DEMO_PASSWORD && await seedDemo(config.DEMO_PASSWORD)) console.log('Đã nạp dữ liệu giả, tài khoản: demo và demo-chu');
if (config.DEMO_PASSWORD && await seedMarketingDemo(config.DEMO_PASSWORD)) console.log('Đã nạp chiến dịch, voucher và khách giả, tài khoản: demo-nhanhang');
if (config.DEMO_PASSWORD && await seedPositionsDemo()) console.log('Đã gắn tọa độ và thêm điểm du lịch cho dữ liệu giả');

const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn'] });
app.set('trust proxy', config.TRUST_PROXY);
app.disable('x-powered-by');
app.useBodyParser('json', { limit: '200kb' });
app.use(cookieParser());
// Có AP nối thừa dấu gạch chéo khi địa chỉ cổng khách khai báo kết thúc bằng "/".
app.use((req: Request, _res: Response, next: NextFunction) => {
  if (req.url.startsWith('/wifidog/')) req.url = req.url.replace(/^[^?]+/, (p) => p.replace(/\/{2,}/g, '/'));
  next();
});
/** Nguồn mà Google Maps cần, chỉ mở ở trang quản trị và chỉ khi có khóa. */
const GOOGLE_CSP = {
  img: ' https://*.googleapis.com https://*.gstatic.com', style: ' https://fonts.googleapis.com',
  rest: " script-src 'self' https://maps.googleapis.com; connect-src 'self' https://*.googleapis.com https://*.gstatic.com data: blob:; font-src 'self' https://fonts.gstatic.com; worker-src blob:;",
};
/** Khung chạy mã do đơn vị tự viết: không có nguồn gốc, không gọi ra ngoài được, chỉ xem được ảnh trong thư viện. */
const codeCsp = (req: Request) => {
  const host = req.get('host') ?? '', own = /^[\w.:[\]-]+$/.test(host) ? ` ${req.protocol}://${host}` : '';
  return `sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self'${own} data:; media-src 'self'${own}; font-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'`;
};
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), payment=(), usb=(), geolocation=(self)');
  res.setHeader('X-Copyright', '(c) 2026 Nguyen Van Phuoc, Vien thong Dak Lak');
  // Ảnh nền bản đồ chỉ dùng ở trang quản trị.
  const images = req.path.startsWith('/admin') ? ` ${new URL(config.MAP_TILES).origin}` : '';
  const google = req.path.startsWith('/admin') && config.GOOGLE_MAPS_KEY ? GOOGLE_CSP : null;
  // Không đặt form-action: một số hãng cần trình duyệt gửi form thẳng tới router.
  res.setHeader('Content-Security-Policy', req.path === '/static/code.html' ? codeCsp(req) :
    `default-src 'self'; img-src 'self' data:${images}${google?.img ?? ''}; style-src 'self' 'unsafe-inline'${google?.style ?? ''};${google?.rest ?? ''} frame-ancestors ${req.path === '/static/preview.html' ? "'self'" : "'none'"}; base-uri 'none'; object-src 'none'`);
  if (isHttps) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  if (req.path.startsWith('/api/') || req.path.startsWith('/portal/')) res.setHeader('Cache-Control', 'no-store');
  next();
});

// Tên các tệp này không đổi giữa hai bản, nên trình duyệt phải hỏi lại mỗi lần (chưa đổi thì nhận 304). Giữ bản cũ thì trang mới hiện sai hoặc trống.
app.useStaticAssets(path.join(root, 'public'), { prefix: '/static/', setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') });
if (existsSync(admin)) {
  app.useStaticAssets(admin, { prefix: '/admin/', index: false, setHeaders: (res, file) => {
    // Tên file trong assets có mã băm nên lưu lâu được.
    if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } });
  app.use('/admin', (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' || path.extname(req.path)) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(admin, 'index.html'));
  });
}

await app.listen(config.PORT);
const stopDeviceLog = await startDeviceLog();
const stopJobs = startJobs();
const stopRadius = startRadius();
console.log(`WiFi Marketing đang chạy: ${config.PUBLIC_URL}/admin/`);

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    stopJobs();
    stopRadius();
    await app.close();
    await events.stop(); // ghi nốt sự kiện còn trong hàng đợi
    await stopDeviceLog();
    await pool.end();
    process.exit(0);
  });
}
