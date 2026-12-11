import { isComparableGroup } from './groups.mjs';
// Сравниваем только одну группу и один период с одинаковой датой доходности.
export function compareFunds(funds, group) {
  if (!Array.isArray(funds) || typeof group !== 'string' || !group.trim()) {
    throw new Error('Выберите группу фондов.');
  }
  if (!isComparableGroup(group)) return { group, date: null, funds: [], candidates: [], total: 0 };
  const eligible = funds.filter((fund) => fund.group === group && Number.isFinite(fund.return1y) && typeof fund.returnsAsOf === 'string');
  const dates = [...new Set(eligible.map((fund) => fund.returnsAsOf))].sort().reverse();
  const commonDate = dates.find((date) => eligible.filter((fund) => fund.returnsAsOf === date).length >= 2);
  if (!commonDate) return { group, date: null, funds: [] };
  const comparable = eligible.filter((fund) => fund.returnsAsOf === commonDate)
    .sort((a, b) => a.name.localeCompare(b.name, 'ru') || a.id - b.id);
  return { group, date: commonDate, total: comparable.length, funds: comparable.slice(0, 3), candidates: comparable };
}
