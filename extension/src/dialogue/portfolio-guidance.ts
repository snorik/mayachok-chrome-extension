import type { Preferences } from './preferences';
import type { Fund } from '../domain/fund';
import { GROUPS } from '../domain/groups.ts';
import { routeCategories } from '../domain/category-rules.ts';

// Направление для изучения основано на свежих группах каталога, не на предположении о составе.
export function portfolioGuidance(funds: Fund[], preferences: Preferences) {
  if (
    !Array.isArray(funds) ||
    funds.length < 2 ||
    preferences.goal !== 'growth' ||
    routeCategories(preferences).status !== 'explore'
  )
    return null;
  if (funds.some((f) => !Number.isSafeInteger(f?.id) || f.id <= 0 || f.url !== `https://finmayak.com/funds/${f.id}`))
    return null;
  const cash = funds.find((f) => [GROUPS.money_rub, GROUPS.money_cny].includes(f.group ?? ''));
  const stocks = funds.find((f) =>
    [GROUPS.stocks_growth, GROUPS.stocks_value, GROUPS.stocks_mid, GROUPS.stocks_small].includes(f.group ?? ''),
  );
  if (!cash || !stocks) return null;
  return `Для начала изучения дополнения можно сравнить облигационные фонды с тем, что у вас уже есть: «${cash.name}» относится к денежному рынку, а «${stocks.name}» — к фондам акций по свежему каталогу. Это разные группы, но без полного состава и сумм нельзя заключить, что новый фонд диверсифицирует портфель или подходит вам. Источники: ${cash.url} ${stocks.url}\n\nУ облигационных стратегий отдельно проверьте состав эмитентов, кредитный риск, чувствительность к ставкам, расходы и сроки выхода. Если ваши суммы, срок, готовность к убытку или доступные составы изменятся, к выбору нужно вернуться. Стоимость паёв может снижаться. Начать можно с обзора групп: https://finmayak.com/groups`;
}
