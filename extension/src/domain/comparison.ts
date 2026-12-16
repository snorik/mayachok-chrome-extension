import type { Fund } from './fund';
import { isComparableGroup } from './groups.ts';
// Сравниваем только одну группу и один период с одинаковой датой доходности.
export function compareFunds(funds: Fund[], group: string) {
  if (!Array.isArray(funds) || typeof group !== 'string' || !group.trim()) {
    throw new Error('Выберите группу фондов.');
  }
  if (!isComparableGroup(group)) return { group, date: null, funds: [], candidates: [], total: 0 };
  const eligible = funds.filter(
    (fund) => fund.group === group && Number.isFinite(fund.return1y) && typeof fund.returnsAsOf === 'string',
  );
  const dates = [...new Set(eligible.map((fund) => fund.returnsAsOf))].sort().reverse();
  const commonDate = dates.find((date) => eligible.filter((fund) => fund.returnsAsOf === date).length >= 2);
  if (!commonDate) return { group, date: null, funds: [] };
  const comparable = eligible
    .filter((fund) => fund.returnsAsOf === commonDate)
    .sort((a, b) => a.name.localeCompare(b.name, 'ru') || a.id - b.id);
  return { group, date: commonDate, total: comparable.length, funds: comparable.slice(0, 3), candidates: comparable };
}

// «Похожие» здесь означает только общую опубликованную группу; порядок — технический.
export function similarFunds(funds: Fund[], reference: Fund | null | undefined) {
  if (
    !Array.isArray(funds) ||
    !reference ||
    !Number.isSafeInteger(reference.id) ||
    reference.id <= 0 ||
    !isComparableGroup(reference.group)
  )
    return { group: reference?.group || null, date: null, funds: [], candidates: [], total: 0 };
  const comparison = compareFunds(
    funds.filter((fund) => fund.id !== reference.id),
    reference.group,
  );
  const candidates = comparison.candidates || [];
  return { ...comparison, funds: candidates.slice(0, 2), total: candidates.length };
}

// null оставляет свободную реплику модели, пустая строка требует контекста.
export function alternativeQuery(text: string) {
  const match =
    /^(?:(?:покажи|найди|предложи|подбери)(?:те)?\s+)?(?:альтернатив[ауы]?|аналог[аи]?|похожие фонды|фонды,? похожие|что похоже|чем заменить)(?:\s+(?:(?:для|на|к|вместо)\s+)?(?:(?:фонду|фонда|фонд)\s+)?(.{1,100}?))?[.?!]*$/iu.exec(
      text.trim(),
    );
  if (!match) return null;
  const query = (match[1] || '').trim();
  if (/[,;]|\s(?:и сравни|и посчитай|без выплат|с меньш)|^(?:не |кроме )/iu.test(query)) return null;
  return /^(?:ему|него|этого фонда|нему|этому фонду)$/iu.test(query) ? '' : query;
}
