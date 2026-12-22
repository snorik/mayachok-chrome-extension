import { Evidence } from './evidence';
// План принадлежит одному запросу. Следующее действие определяется только
// после проверки результата предыдущего. Ошибка не публикует черновик.
export type Next<A, T> = { run: A } | { done: T };
export interface Program<A, T> {
  next: () => Next<A, T>;
  key: (action: A) => string;
  execute: (action: A) => Promise<void>;
  limit: number;
}
export class Agent {
  readonly evidence = new Evidence();
  private remaining = 32;
  private readonly seen = new Set<string>();
  constructor(
    private readonly ensure: () => Promise<void>,
    private readonly observe?: (scope: string, action: unknown) => void,
  ) {}
  async run<A, T>(scope: string, program: Program<A, T>): Promise<T> {
    for (let i = 0; ; i++) {
      await this.ensure();
      const step = program.next();
      if ('done' in step) return step.done;
      const key = scope + '\n' + program.key(step.run);
      if (this.seen.has(key) || i >= program.limit || this.remaining <= 0)
        throw Error('Уточните запрос: не удалось продвинуться к результату. Какое действие выполнить первым?');
      this.seen.add(key);
      this.remaining--;
      this.observe?.(scope, step.run);
      await program.execute(step.run);
    }
  }
}
export function actionKey(value: unknown): string {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
}
