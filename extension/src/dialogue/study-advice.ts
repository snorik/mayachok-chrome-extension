import type { Preferences } from './preferences';
import type { Fund } from '../domain/fund';
import { routeCategories } from '../domain/category-rules.ts';
import { nextStep } from './preferences.ts';
import { isComparableGroup } from '../domain/groups.ts';

// Пока ответ определяется только условиями пользователя, сеть не нужна.
export function needsStudyFacts(preferences: Preferences) {
  return (
    !nextStep(preferences) && preferences.risk !== 'no' && !preferences.hard_loss_limit && !preferences.holdings?.length
  );
}

// Это порядок изучения проверенных данных, не выбор фонда для покупки.
export function studyAdvice(funds: Fund[], preferences: Preferences) {
  const missing = nextStep(preferences);
  if (missing || preferences.risk === 'no' || preferences.hard_loss_limit)
    return {
      text: `Пока не могу обоснованно выделить фонд для ваших условий. ${missing || 'Условие об отсутствии потерь или гарантированном пределе нельзя подтвердить для фонда.'}`,
      fund: null,
    };
  if (preferences.holdings?.length)
    return {
      text: 'Для совета с учётом уже имеющихся фондов нужно проверить суммы, составы и ограничения раскрытия. Сначала уточним сумму каждого вложения; затем можно сравнить доступные данные.',
      fund: null,
    };
  if (!Array.isArray(funds) || funds.length < 2 || funds.length > 3)
    return {
      text: 'Сначала сравним два или три фонда по свежим данным, чтобы у совета были проверяемые основания.',
      fund: null,
    };
  const group = funds[0]?.group;
  const route = routeCategories(preferences);
  if (!isComparableGroup(group) || !route.groups.includes(group) || funds.some((f) => f.group !== group))
    return {
      text: 'Не могу выделить вариант: группы не сопоставимы или направление ещё не связано с сообщёнными условиями. Можем сначала разобрать различия стратегий.',
      fund: null,
    };
  const date = funds[0].returnsAsOf;
  if (
    !date ||
    !funds.every(
      (f): f is Fund & { actualFeePercent: number } =>
        f.returnsAsOf === date && Number.isFinite(f.return1y) && Number.isFinite(f.actualFeePercent),
    )
  )
    return {
      text: 'Не хватает сопоставимых свежих показателей или расходов всех показанных фондов. Можем открыть их карточки и проверить недостающие данные.',
      fund: null,
    };
  const ordered = [...funds].sort(
    (a, b) => a.actualFeePercent - b.actualFeePercent || a.name.localeCompare(b.name, 'ru'),
  );
  if (ordered[0].actualFeePercent === ordered[1].actualFeePercent)
    return {
      text: 'По доступным расходам нельзя выделить один фонд: у нескольких одинаковый показатель. Сравним их состав, условия входа и выхода и раскрытые риски.',
      fund: null,
    };
  const first = ordered[0];
  if (!Number.isSafeInteger(first.id) || first.id <= 0 || first.url !== `https://finmayak.com/funds/${first.id}`)
    return {
      text: 'Не удалось подтвердить ссылку на фонд. Откройте свежий каталог ФинМаяка для дальнейшего сравнения.',
      fund: null,
    };
  const number = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  return {
    fund: first,
    text: `Для начала изучения среди показанных можно открыть «${first.name}»: его фактические расходы ${number(first.actualFeePercent)}% в год — ниже, чем у остальных показанных фондов. Это узкий критерий, а не вывод, что фонд подходит вам. Даты расходов неизвестны; годовая доходность сопоставлена на ${date} и не прогнозирует результат за ваш срок.\nИсточник: ${first.url}\n\nПеред решением проверьте состав, валюту активов, доступность покупки и условия выхода. Если расходы, ваши сроки или отношение к риску изменятся, вывод нужно пересмотреть. Стоимость пая может снижаться.\nНе является инвестиционной рекомендацией`,
  };
}
