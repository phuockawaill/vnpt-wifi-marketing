// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
export interface State { fails: number; alertedAt: number | null; problem: string }

/** Lỗi 3 phút liền mới báo, để lúc cập nhật phần mềm không báo nhầm. Còn lỗi thì 6 giờ nhắc lại một lần. */
const FAILS = 3;
const REPEAT = 6 * 3600_000;

export function step(states: ReadonlyMap<string, State>, results: readonly (readonly [string, string | undefined])[], now: number) {
  const down: string[] = [], up: string[] = [];
  const next = new Map<string, State>();
  for (const [name, problem] of results) {
    const old = states.get(name) ?? { fails: 0, alertedAt: null, problem: '' };
    if (!problem) {
      if (old.alertedAt !== null) up.push(old.problem);
      next.set(name, { fails: 0, alertedAt: null, problem: '' });
      continue;
    }
    const fails = old.fails + 1;
    const due = fails >= FAILS && (old.alertedAt === null || now - old.alertedAt >= REPEAT);
    if (due) down.push(problem);
    next.set(name, { fails, alertedAt: due ? now : old.alertedAt, problem });
  }
  return { down, up, next };
}

export function alertText(domain: string, down: string[], up: string[]) {
  if (!down.length && !up.length) return null;
  return {
    title: `[${down.length ? 'Lỗi' : 'Đã ổn'}] WiFi Marketing ${domain}`,
    text: [...down.map((p) => `- ${p}`), ...(up.length ? ['Đã hết lỗi:', ...up.map((p) => `- ${p}`)] : [])].join('\n'),
  };
}
