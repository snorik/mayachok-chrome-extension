import type { SiteRequest } from '../browser/site-operation';
import type { Fund } from '../domain/fund';
import { queryFunds } from '../domain/fund-query.ts';
import { fetchFundDetails } from '../browser/fund-details.ts';
import { describePayoutTerms } from './fund-details-tool.ts';

const LIMIT = 30;
export const payoutSearchTool = {
  type: 'function',
  function: {
    name: 'search_payout_terms',
    description:
      'Найти доступные условия выплат у фондов, найденных по явно названной пользователем управляющей компании, названию или тикеру. Поиск ограничен 30 карточками, охват обязательно сообщается.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Явно названный пользователем фрагмент управляющей компании, названия или тикер',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
};

export function validatePayoutSearch(params: { query: string }, question: string) {
  if (
    !params ||
    Object.keys(params).join(',') !== 'query' ||
    typeof params.query !== 'string' ||
    !params.query.trim() ||
    params.query.length > 100 ||
    typeof question !== 'string' ||
    !question
      .normalize('NFKC')
      .toLocaleLowerCase('ru')
      .includes(params.query.normalize('NFKC').toLocaleLowerCase('ru')) ||
    !/выплат|периодическ[а-яё]*\s+доход/iu.test(question)
  )
    throw new Error('Уточните название фонда или управляющей компании для поиска условий выплат.');
  return params;
}

export async function searchPayoutTerms(
  context: SiteRequest,
  catalog: Fund[],
  query: string,
  fetchDetails = fetchFundDetails,
) {
  const matches = queryFunds(catalog, { query }).funds;
  const selected = matches.slice(0, LIMIT);
  const details = [];
  let failed = 0;
  for (let start = 0; start < selected.length; start += 4) {
    await context.ensureSite();
    const batch = await Promise.all(
      selected.slice(start, start + 4).map(async (fund) => {
        try {
          return await fetchDetails({ ...context, id: fund.id });
        } catch (error) {
          if (context.signal?.aborted) throw error;
          return null;
        }
      }),
    );
    for (const item of batch)
      if (item) details.push(item);
      else failed++;
  }
  await context.ensureSite();
  const scheduled = details.filter((d) => /^предусмотрено[.!\s]*$/iu.test(d.payoutTerms?.value?.trim() || ''));
  const no = details.filter((d) => /^не\s+предусмотрено[.!\s]*$/iu.test(d.payoutTerms?.value?.trim() || ''));
  return {
    matched: matches.length,
    attempted: selected.length,
    failed,
    uncertain: details.length - scheduled.length - no.length,
    scheduled,
    checked: details,
    noCount: no.length,
  };
}

export function describePayoutSearch(result: Awaited<ReturnType<typeof searchPayoutTerms>>) {
  const summary = `Найдено в каталоге: ${result.matched}; проверено карточек: ${result.attempted - result.failed} из ${result.attempted}; не удалось загрузить: ${result.failed}. ${result.matched > result.attempted ? `Проверены только первые ${result.attempted} по названию; остальные ${result.matched - result.attempted} не проверены, список неполон.` : ''} Выплаты не предусмотрены у ${result.noCount} проверенных фондов. Условия не распознаны или отсутствуют у ${result.uncertain} проверенных фондов.`;
  const single = result.matched === 1 && result.checked?.length === 1 ? result.checked : null;
  const rows = (single || result.scheduled).map((d) => `${d.name}\n${describePayoutTerms(d)}`);
  const examples = (result.checked || [])
    .slice(0, 3)
    .map((d) => `${d.name}: ${d.url}`)
    .join('\n');
  return [
    summary,
    'Условия в правилах не подтверждают объявление или фактическую выплату. Нет проверенного календаря, дат и сумм на пай. Из доходности их вывести нельзя.',
    ...(rows.length
      ? rows
      : [
          'В проверенных карточках не найдено однозначной отметки «предусмотрено». Это не доказывает отсутствия выплат у непроверенных фондов.',
        ]),
    ...(examples
      ? [`Примеры проверенных карточек${result.checked.length > 3 ? ' (показаны первые три)' : ''}:\n${examples}`]
      : []),
    'Каталог: https://finmayak.com/funds',
    'Не является инвестиционной рекомендацией',
  ].join('\n\n');
}
