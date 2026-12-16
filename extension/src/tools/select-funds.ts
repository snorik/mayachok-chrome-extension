import type { Fund } from '../domain/fund';
import { withoutThinking } from '../dialogue/intent.ts';

export const selectFundsTool = {
  type: 'function',
  function: {
    name: 'select_funds',
    description:
      'Выбрать до трёх фондов из переданных проверенных кандидатов по цели и их показателям. Используй только идентификаторы из данных. Это сравнение, не индивидуальная рекомендация.',
    parameters: {
      type: 'object',
      properties: {
        first: { type: 'integer', description: 'Идентификатор первого выбранного фонда из данных' },
        second: { type: 'integer', description: 'Идентификатор второго выбранного фонда из данных' },
        third: { type: 'integer', description: 'Идентификатор третьего выбранного фонда из данных' },
      },
      required: ['first'],
    },
  },
};

export function parseSelection(text: string | undefined, candidates: Fund[]): Fund[] {
  if (typeof text !== 'string' || !Array.isArray(candidates)) throw new Error('Не удалось проверить выбор модели.');
  text = withoutThinking(text);
  const outer = /^\s*<tool_call>\s*<function=select_funds>\s*([\s\S]*?)\s*<\/function>\s*<\/tool_call>\s*$/.exec(text);
  if (!outer) throw new Error('Не удалось проверить выбор модели.');
  const params: Record<string, number> = {};
  let rest = outer[1].trim();
  while (rest) {
    const match = /^<parameter=(first|second|third)>\s*([1-9]\d{0,14})\s*<\/parameter>\s*/.exec(rest);
    if (!match || Object.hasOwn(params, match[1])) throw new Error('Не удалось проверить выбор модели.');
    const id = Number(match[2]);
    if (!Number.isSafeInteger(id) || !candidates.some((fund) => fund.id === id) || Object.values(params).includes(id))
      throw new Error('Не удалось проверить выбор модели.');
    params[match[1]] = id;
    rest = rest.slice(match[0].length);
  }
  if (!params.first || (params.third && !params.second)) throw new Error('Не удалось проверить выбор модели.');
  return ['first', 'second', 'third']
    .filter((key) => params[key])
    .map((key) => candidates.find((fund) => fund.id === params[key]))
    .filter((fund) => fund !== undefined);
}
