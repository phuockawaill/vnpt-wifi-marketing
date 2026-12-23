import { ruijieCloud } from './ruijie-cloud.js';
import { simulator } from './simulator.js';
import type { ControllerAdapter } from './types.js';

export * from './types.js';
export const adapters = new Map<string, ControllerAdapter>([simulator, ruijieCloud].map((a) => [a.id, a]));
