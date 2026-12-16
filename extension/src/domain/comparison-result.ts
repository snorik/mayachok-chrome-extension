import { describeFund } from './fund-query.ts';

export function describeComparison({
  comparison,
  selected,
  fallback = undefined,
  alphabetical = false,
  selectionText = null,
}) {
  const returns = selected.map((fund) => fund.return1y);
  const spread =
    returns.length > 1
      ? `Разница годовой доходности между показанными фондами: ${((Math.max(...returns) - Math.min(...returns)) * 100).toFixed(2).replace('.', ',')} п.п. `
      : '';
  const fees = selected.filter((fund) => Number.isFinite(fund.actualFeePercent));
  const feeRange =
    fees.length > 1
      ? `Разница известных фактических расходов: ${(Math.max(...fees.map((fund) => fund.actualFeePercent)) - Math.min(...fees.map((fund) => fund.actualFeePercent))).toFixed(2).replace('.', ',')} п.п. в год; даты расходов неизвестны. `
      : '';
  const selection =
    selectionText ||
    (alphabetical
      ? `Показаны первые ${selected.length} из ${comparison.total} фондов по названию, это не рейтинг.`
      : fallback
        ? `Выбор модели не удалось проверить; показаны первые ${selected.length} из ${comparison.total} фондов по названию, это не рейтинг.`
        : `Модель выбрала ${selected.length} из ${comparison.total} фондов по переданным показателям; это не рейтинг и не гарантия соответствия вашим целям.`);
  const intro = `Сравнение внутри группы на ${comparison.date}. ${selection} ${spread}${feeRange}Годовая доходность не гарантирует будущую и не отражает результат за короткий срок. Стоимость пая может снижаться.\nНе является инвестиционной рекомендацией`;
  const lines = selected.map(describeFund);
  return [intro, ...lines].join('\n\n');
}

export function describeComparisonRisk(details) {
  if (!Array.isArray(details) || !details.length)
    return 'Свежие показатели риска выбранных фондов недоступны; проверить их можно в карточках фондов.';
  const pct = (value) =>
    Number.isFinite(value) ? `${(value * 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 })}%` : 'нет данных';
  const rows = details.map((fund) => {
    const windows = fund.analytics?.value?.windows || {};
    const months = Object.keys(windows)
      .filter((key) => /^[1-9]\d*$/u.test(key))
      .map(Number)
      .sort((a, b) => b - a)[0];
    const risk = months && windows[months];
    return risk
      ? `${fund.name}: окно ${months} мес., дата ${fund.analytics.asOf || 'неизвестна'}; волатильность ${pct(risk.volatility)}, максимальная месячная просадка ${pct(risk.max_drawdown)}. ${fund.url}`
      : `${fund.name}: показатели риска недоступны. ${fund.url}`;
  });
  return [
    'Доступные исторические показатели риска:',
    ...rows,
    'Окна и даты могут различаться; их нельзя автоматически сопоставлять. Месячная просадка не показывает внутримесячные изменения и не ограничивает будущий убыток.',
  ].join('\n');
}

export function selectionRiskFacts(funds, details) {
  return funds.map((fund) => {
    const detail = details.find((item) => item.id === fund.id);
    const windows = detail?.analytics?.value?.windows || {};
    const months =
      Object.keys(windows)
        .filter((key) => /^[1-9]\d*$/u.test(key))
        .map(Number)
        .sort((a, b) => b - a)[0] || null;
    const risk = months ? windows[months] : null;
    const finite = (value) => (Number.isFinite(value) ? value : null);
    return {
      id: fund.id,
      return1y: finite(fund.return1y),
      fee: finite(fund.actualFeePercent),
      nav: finite(fund.nav),
      stars: finite(fund.stars),
      ratingDivision: ['main', 'young'].includes(fund.ratingDivision) ? fund.ratingDivision : null,
      ratingAsOf: fund.ratingAsOf || null,
      riskMonths: months,
      riskAsOf: detail?.analytics?.asOf || null,
      volatility: finite(risk?.volatility),
      maxMonthlyDrawdown: finite(risk?.max_drawdown),
    };
  });
}
