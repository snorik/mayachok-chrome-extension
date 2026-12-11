import { isComparableGroup } from './groups.mjs';
const METRICS = {
  return_1y_desc: ['return1y', -1], return_2y_desc: ['return2y', -1],
  return_3y_desc: ['return3y', -1], return_4y_desc: ['return4y', -1],
  fee_asc: ['actualFeePercent', 1], nav_desc: ['nav', -1],
};
const clean = (value) => String(value ?? '').normalize('NFKC').toLocaleLowerCase('ru').replace(/ё/g, 'е').trim();

export function queryFunds(funds, { group, query, sort = 'name' } = {}) {
  if (!Array.isArray(funds) || (sort !== 'name' && !METRICS[sort])) throw new Error('Не удалось обработать параметры поиска.');
  const term = clean(query);
  let matches = funds.filter((fund) => (!group || fund.group === group) && (!term || [fund.name, fund.ticker, fund.isin, fund.manager].some((value) => clean(value).includes(term))));
  const matched = matches.length;
  let asOf = null;
  if (sort !== 'name' && matches.length) {
    const groups = new Set(matches.map((fund) => fund.group));
    if (groups.size !== 1 || groups.has(null) || !isComparableGroup([...groups][0])) throw new Error('Чтобы сравнивать показатели, уточните одну группу фондов: разные группы несопоставимы.');
    const [field, direction] = METRICS[sort];
    matches = matches.filter((fund) => Number.isFinite(fund[field]));
    if (field.startsWith('return')) {
      const dates = [...new Set(matches.map((fund) => fund.returnsAsOf).filter(Boolean))].sort().reverse();
      asOf = dates.find((date) => matches.filter((fund) => fund.returnsAsOf === date).length >= 2) || null;
      if (!asOf) throw new Error('Недостаточно данных о доходности на общую дату для сравнения.');
      matches = matches.filter((fund) => fund.returnsAsOf === asOf);
    }
    matches.sort((a, b) => direction * (a[field] - b[field]) || a.name.localeCompare(b.name, 'ru') || a.id - b.id);
  } else matches.sort((a, b) => a.name.localeCompare(b.name, 'ru') || a.id - b.id);
  return { funds: matches, matched, sort, asOf };
}

const percent = (value, fraction = false) => Number.isFinite(value) ? `${(value * (fraction ? 100 : 1)).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} %` : 'нет данных';
export function describeFund(fund) {
  const returns = [1, 2, 3, 4].map((n) => `${n} ${n === 1 ? 'год' : 'года'}: ${percent(fund[`return${n}y`], true)}`).join('; ');
  const nav = Number.isFinite(fund.nav) ? `${fund.nav.toLocaleString('ru-RU')} ₽` : 'нет данных';
  const fee = Number.isFinite(fund.actualFeePercent) ? `${percent(fund.actualFeePercent)} в год` : 'нет данных';
  return `${fund.name}\nГруппа: ${fund.group || 'не указана'}; тип: ${fund.type || 'не указан'}; УК: ${fund.manager || 'не указана'}; статус: ${fund.status || 'не указан'}.\nТикер: ${fund.ticker || 'нет данных'}; ISIN: ${fund.isin || 'нет данных'}.\nДоходность за период: ${returns}; дата: ${fund.returnsAsOf || 'неизвестна'}.\nФактические расходы: ${fee}, дата неизвестна. Предельная комиссия: ${percent(fund.limitFeePercent)}, дата неизвестна. СЧА: ${nav}, дата неизвестна.\nРейтинг: ${Number.isFinite(fund.stars) ? `${fund.stars} из 5` : 'нет данных'}; дата: ${fund.ratingAsOf || 'неизвестна'}; дивизион: ${fund.ratingDivision || 'неизвестен'}. Звёзды разных групп и дивизионов не составляют общий рейтинг.\n${fund.url}`;
}
