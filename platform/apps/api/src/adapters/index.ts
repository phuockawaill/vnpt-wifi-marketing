// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import { meraki } from './meraki.js';
import { mikrotik } from './mikrotik.js';
import { omada } from './omada.js';
import { aruba, cambium, cisco, coova, fortinet, grandstream, ruckus } from './radius-vendors.js';
import { ruijieCloud, wifidog } from './ruijie-cloud.js';
import { simulator } from './simulator.js';
import type { ControllerAdapter } from './types.js';
import { unifi } from './unifi.js';

export * from './types.js';
export const adapters = new Map<string, ControllerAdapter>(
  [ruijieCloud, unifi, mikrotik, omada, aruba, cisco, meraki, fortinet, ruckus, grandstream, cambium, coova, wifidog, simulator].map((a) => [a.id, a]));
