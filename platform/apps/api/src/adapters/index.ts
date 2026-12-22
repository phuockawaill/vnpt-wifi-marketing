import { simulator } from './simulator.js';
import type { ControllerAdapter } from './types.js';

export * from './types.js';
export const adapters = new Map<string, ControllerAdapter>([simulator].map((a) => [a.id, a]));
