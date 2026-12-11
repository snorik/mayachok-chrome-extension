import { queryFunds } from './fund-query.mjs';

export function resolveDetailsFund(catalog, query) {
  const matches = queryFunds(catalog, { query }).funds;
  const clean = value => String(value ?? '').normalize('NFKC').toLocaleLowerCase('ru').replace(/ё/g, 'е').trim();
  const exact = matches.filter(f => [f.ticker, f.isin, f.name].some(v => v && clean(v) === clean(query)));
  const candidates = exact.length ? exact : matches;
  if (candidates.length === 1) return { fund: candidates[0] };
  return { fund: null, message: candidates.length ? `Нашлось несколько фондов. Уточните тикер, ISIN или полное название:\n${candidates.map(f => `${f.name} (${f.ticker || f.isin || 'без тикера'})\n${f.url}`).join('\n\n')}` : 'В актуальном каталоге фонд не найден. Уточните тикер, ISIN или название.' };
}

// Ответ собирается из проверенных полей без свободных чисел и ссылок модели.
export function describeFundDetails(d) {
  const text = v => v == null ? 'нет данных' : String(v);
  const fee = d.actualFeePercent.value == null ? 'нет данных' : `${d.actualFeePercent.value.toLocaleString('ru-RU')}% в год`;
  const minimum = d.minimumInvestmentRub.value == null ? 'нет данных' : `${d.minimumInvestmentRub.value.toLocaleString('ru-RU')} ₽`;
  const periods = { '1m':'месяц', '3m':'три месяца', '6m':'полгода', '1y':'год', '2y':'два года', '3y':'три года', '4y':'четыре года', ytd:'период с начала года' };
  const value = f => `${text(f.value)}; дата: ${f.asOf || 'неизвестна'}`;
  const pct = v => v == null ? 'нет данных' : `${(v * 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 })}%`;
  const lines = [d.name, `Стратегия: ${value(d.strategy)}. Бенчмарк правил: ${value(d.benchmark)}.`,
    `Состав на ${d.holdings.asOf || 'неизвестную дату'}; раскрыто: ${d.holdings.coveragePercent == null ? 'неизвестно' : `${d.holdings.coveragePercent}%`}.`,
    ...d.holdings.positions.map(p => `${p.name || 'Название не раскрыто'}: ${p.weightPercent == null ? 'доля неизвестна' : `${p.weightPercent}%`}`),
    `Фактические расходы: ${fee}; дата: ${d.actualFeePercent.asOf || 'неизвестна'}. Предельные расходы: ${value(d.limitFeePercent)} (проценты в год).`,
    `Вознаграждение УК: ${value(d.managementFeeTerms)}. Инфраструктура: ${value(d.infrastructureFeeTerms)}. Прочие расходы: ${value(d.otherExpenseTerms)}.`,
    `Вход: ${value(d.entryTerms)}. Выход: ${value(d.exitTerms)}. Минимальная сумма: ${minimum}; дата неизвестна.`,
    `Выплаты: ${value(d.payoutTerms)}. Учёт известных выплат в доходности: ${d.returnsIncludePayouts === null ? 'неизвестен' : d.returnsIncludePayouts ? 'включены' : 'не включены'}. Полнота месячной истории выплат не подтверждена.`,
    ...(d.payoutCaveat ? ['На сайте есть предупреждение о неполной истории выплат.'] : []),
    `Причина отсутствия рейтинга / статус: ${value(d.ratingStatus)}.`,
    ...d.returns.map(r => `Доходность за ${periods[r.period] || r.period || 'неизвестный период'}: ${pct(r.fraction)}; ${r.startDate || 'начало неизвестно'} — ${r.asOf || 'дата неизвестна'}; источник цены: ${r.priceSource || 'неизвестен'}.`),
    `Месячных наблюдений: ${d.monthlySeries.length}${d.monthlySeries.length ? `, ${d.monthlySeries[0].month} — ${d.monthlySeries.at(-1).month}` : ''}. Пропуски не заполняются.`,
  ];
  if (d.analytics.value) {
    lines.push(`Риск на ${d.analytics.asOf || 'неизвестную дату'}; бенчмарк аналитики: ${d.analytics.value.benchmarkLabel || 'неизвестен'}.`);
    for (const [months, w] of Object.entries(d.analytics.value.windows)) lines.push(`Окно ${months} мес: волатильность ${pct(w.volatility)}, максимальная месячная просадка ${pct(w.max_drawdown)}${w.capm_caveat ? '; на сайте есть оговорка о применимости CAPM' : ''}.`);
  } else lines.push('Показатели риска недоступны.');
  return [...lines, ...d.limitations, 'Прошлая доходность не гарантирует будущую. Расходы фонда, уже включённые в результат, повторно не вычитаются; личные расходы и налоги требуют отдельных данных.', d.url, 'Не является инвестиционной рекомендацией'].join('\n\n');
}
