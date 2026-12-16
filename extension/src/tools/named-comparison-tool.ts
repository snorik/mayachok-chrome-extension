import type { FundDetails } from '../browser/fund-details';
import type { AnalyticsWindows } from '../browser/fund-details';
const ORIGIN = 'https://finmayak.com';
const clean = (value: unknown) =>
  String(value ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase('ru')
    .replace(/ё/g, 'е')
    .trim();
export const namedComparisonTool = {
  type: 'function',
  function: {
    name: 'compare_named_funds',
    description:
      'Описательно сравнить от двух до трёх явно названных фондов по доступным данным: доходности, расходы, СЧА, риск и рейтинг. Не выдумывай названия и не объявляй победителя между разными группами.',
    parameters: {
      type: 'object',
      properties: {
        first_query: { type: 'string' },
        second_query: { type: 'string' },
        third_query: { type: 'string', description: 'Третий фонд только если он явно назван' },
      },
      required: ['first_query', 'second_query'],
      additionalProperties: false,
    },
  },
};
export const overlapTool = {
  type: 'function',
  function: {
    name: 'compare_fund_holdings',
    description:
      'Проверить общих эмитентов и пересечения раскрытых составов двух или трёх явно названных фондов; это не доказывает совпадение выпуска и полную диверсификацию.',
    parameters: namedComparisonTool.function.parameters,
  },
};

export function validateOverlapCall(params: Record<string, unknown>, question: string) {
  if (typeof question !== 'string' || !/общ|пересеч|совпад|состав|дублир|одинаков|диверсифиц/iu.test(question))
    throw new Error('Уточните, хотите ли вы проверить пересечения состава фондов.');
  return validateNamedComparison(params, question);
}

export function validateNamedComparison(params: Record<string, unknown>, question: string) {
  if (
    !params ||
    Object.keys(params).some((key) => !['first_query', 'second_query', 'third_query'].includes(key)) ||
    typeof params.first_query !== 'string' ||
    typeof params.second_query !== 'string' ||
    typeof question !== 'string'
  )
    throw new Error('Уточните от двух до трёх фондов для сравнения.');
  if (Object.hasOwn(params, 'third_query') && typeof params.third_query !== 'string')
    throw new Error('Уточните от двух до трёх фондов для сравнения.');
  const queries = [
    params.first_query,
    params.second_query,
    ...(typeof params.third_query === 'string' && params.third_query.trim() ? [params.third_query] : []),
  ];
  if (
    queries.some((q) => typeof q !== 'string' || !clean(q) || q.length > 100 || !clean(question).includes(clean(q))) ||
    new Set(queries.map(clean)).size !== queries.length
  )
    throw new Error('Уточните от двух до трёх фондов для сравнения.');
  const tickers = [
    ...new Set(
      (question.match(/(?<![A-Za-z0-9])[A-Z]{2,6}(?![A-Za-z0-9])/g) || []).filter(
        (ticker) => !['RUB', 'USD', 'EUR', 'CNY', 'ISIN'].includes(ticker),
      ),
    ),
  ];
  if (tickers.some((ticker) => !queries.some((q) => clean(q) === clean(ticker))))
    throw new Error('Уточните все названные фонды для сравнения.');
  return queries;
}

export function describeNamedComparison(details: FundDetails[]) {
  if (
    !Array.isArray(details) ||
    details.length < 2 ||
    details.length > 3 ||
    new Set(details.map((d) => d?.id)).size !== details.length ||
    details.some(
      (d) =>
        !Number.isSafeInteger(d?.id) || d.id <= 0 || d.url !== `${ORIGIN}/funds/${d.id}` || !Array.isArray(d.returns),
    )
  )
    throw new Error('Нужны свежие подробности разных фондов.');
  const percent = (value: number | boolean | null | undefined) =>
    typeof value !== 'number'
      ? 'нет данных'
      : `${(value * 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 })}%`;
  const fmt = (value: number | null) =>
    value == null ? 'нет данных' : value.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  const comparable = details.every((d) => d.group && d.group === details[0].group);
  const intro = comparable
    ? `Фонды относятся к одной указанной группе: ${details[0].group}.`
    : 'Группы фондов различаются или не указаны: сравнение описательное, общего победителя нет.';
  const rows = details.map((d) => {
    const annual = d.returns.find((row) => row.period === '1y');
    const rating = [...(d.ratings || [])].sort((a, b) => (b.asOf || '').localeCompare(a.asOf || ''))[0];
    const payouts =
      d.returnsIncludePayouts === true
        ? 'известные выплаты учтены'
        : d.returnsIncludePayouts === false
          ? 'выплаты в показателе не учтены'
          : 'учёт выплат неизвестен';
    const windows: AnalyticsWindows = d.analytics?.value?.windows || {};
    const risks =
      Object.entries(windows)
        .map(
          ([months, risk]) =>
            `${months} мес.: волатильность ${percent(risk.volatility)}, максимальная месячная просадка ${percent(risk.max_drawdown)}`,
        )
        .join('; ') || 'нет данных';
    return `${d.name}\nГруппа: ${d.group || 'неизвестна'}. Доходность за год: ${percent(annual?.fraction)}; период ${annual?.startDate || 'начало неизвестно'} — ${annual?.asOf || 'дата неизвестна'}, источник цены: ${annual?.priceSource || 'неизвестен'}; ${payouts}${d.payoutCaveat ? ', есть предупреждение о неполноте истории выплат' : ''}. Фактические расходы: ${d.actualFeePercent?.value == null ? 'нет данных' : `${fmt(d.actualFeePercent.value)}% в год`}, на ${d.actualFeePercent?.asOf || 'неизвестную дату'}. СЧА: ${d.latestNav?.nav == null ? 'нет данных' : `${fmt(d.latestNav.nav)} ₽`}, на ${d.latestNav?.asOf || 'неизвестную дату'}. Риск на ${d.analytics?.asOf || 'неизвестную дату'}: ${risks}. История рейтинга: ${rating?.stars == null ? 'нет данных' : `${rating.stars} из 5 на ${rating.asOf || 'неизвестную дату'}, дивизион: ${rating.division === 'young' ? 'молодые фонды' : rating.division === 'main' ? 'основной' : 'неизвестен'}`}. ${d.url}`;
  });
  return [
    intro,
    ...rows,
    'Даты, периоды и окна риска могут различаться; их нельзя автоматически сопоставлять. Звёзды разных групп и дивизионов не составляют общий рейтинг. Прошлая доходность не гарантирует будущую, месячная просадка не отражает внутримесячные движения. Налоги и внешние расходы неизвестны; расходы фонда, уже отражённые в доходности, повторно не вычитаются.',
    'Не является инвестиционной рекомендацией',
  ].join('\n\n');
}
