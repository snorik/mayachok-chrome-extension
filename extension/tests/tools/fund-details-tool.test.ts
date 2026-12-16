import { makeFund } from '../fixtures/fund';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  resolveDetailsFund,
  resolveMentionedFund,
  describeFundDetails,
  describePayoutTerms,
  describeSimpleFundDetails,
} from '../../src/tools/fund-details-tool.ts';
import { normalizeFundDetails } from '../../src/browser/fund-details.ts';
const funds = [
  { id: 143, name: 'Ликвидность', ticker: 'LQDT', isin: 'RU000A1014L8', url: 'https://finmayak.com/funds/143' },
  { id: 1, name: 'Другая ликвидность', ticker: 'OTHER', url: 'https://finmayak.com/funds/1' },
].map(makeFund);
test('Точное совпадение, отсутствие и неоднозначность фонда', () => {
  assert.equal(resolveDetailsFund(funds, 'lqdt').fund?.id, 143);
  assert.equal(resolveDetailsFund(funds, 'RU000A1014L8').fund?.id, 143);
  assert.equal(resolveDetailsFund(funds, 'Ликвидность').fund?.id, 143);
  assert.equal(resolveDetailsFund(funds, 'ликвид').fund, null);
  assert.match(resolveDetailsFund(funds, 'ликвид').message ?? '', /Уточните/);
  assert.match(resolveDetailsFund(funds, 'NOTFOUND').message ?? '', /не найден/);
  const generic = [{ id: 9, name: 'ОПИФ «Первая – Фонд российских акций»', url: 'https://finmayak.com/funds/9' }].map(
    makeFund,
  );
  assert.match(resolveDetailsFund(generic, 'фонд российских акций').message ?? '', /описание категории/);
});
test('фонд подтверждается сообщением или однозначным проверенным контекстом', () => {
  assert.equal(resolveMentionedFund(funds, 'LQDT', 'Расскажи о LQDT').fund?.id, 143);
  assert.throws(() => resolveMentionedFund(funds, 'LQDT', 'Расскажи о фонде SBMM'));
  assert.equal(
    resolveMentionedFund(funds, 'LQDT', 'Какой состав у этого фонда?', { siteUrl: 'https://finmayak.com/funds/143' })
      .fund?.id,
    143,
  );
  assert.equal(
    resolveMentionedFund(funds, 'LQDT', 'Какие расходы у него?', { contextFunds: [funds[0]] }).fund?.id,
    143,
  );
  assert.throws(() =>
    resolveMentionedFund(funds, 'OTHER', 'Какой состав у этого фонда?', { siteUrl: 'https://finmayak.com/funds/143' }),
  );
  assert.throws(() =>
    resolveMentionedFund(funds, 'LQDT', 'Какой состав у этого фонда?', {
      siteUrl: 'https://finmayak.com.evil.test/funds/143',
    }),
  );
  assert.throws(() => resolveMentionedFund(funds, 'LQDT', 'Какой состав у этого фонда?', { contextFunds: funds }));
});
test('условия выплат сохраняют неизвестность, источник и неполноту истории', () => {
  const d = normalizeFundDetails({ component: 'funds/show', props: { fund: { id: 143, full_name: 'Фонд' } } }, 143);
  const missing = describePayoutTerms(d);
  assert.match(missing, /условиях отсутствуют/);
  assert.match(missing, /учёт выплат.*неизвестен/);
  assert.match(missing, /нельзя делить на 12/);
  assert.match(missing, /https:\/\/finmayak.com\/funds\/143/);
  d.returnsIncludePayouts = true;
  d.payoutCaveat = true;
  d.payoutTerms.value = 'предусмотрено';
  const included = describePayoutTerms(d);
  assert.match(included, /известные выплаты включены/);
  assert.match(included, /предупреждение о неполной истории/);
  assert.match(included, /не гарантируют будущую сумму или периодичность/);
  assert.throws(() => describePayoutTerms({ ...d, url: 'https://example.com/' }));
});
test('краткий разбор использует проверенные поля и явно показывает неполное раскрытие', () => {
  const d = normalizeFundDetails({ component: 'funds/show', props: { fund: { id: 143, full_name: 'Фонд' } } }, 143);
  d.holdings = {
    ...d.holdings,
    asOf: '2026-12-01',
    coveragePercent: 40,
    positions: [
      { name: 'А', legalName: null, type: null, weightPercent: 20 },
      { name: 'Б', legalName: null, type: null, weightPercent: 10 },
      { name: 'В', legalName: null, type: null, weightPercent: 5 },
      { name: 'Г', legalName: null, type: null, weightPercent: 5 },
    ],
  };
  const text = describeSimpleFundDetails(d);
  assert.match(text, /раскрыто 40% состава/);
  assert.match(text, /Показаны не более трёх позиций/);
  assert.doesNotMatch(text, /Г — 5%/);
  assert.match(text, /Фактические расходы: нет данных/);
  assert.match(text, /стоимость пая может снижаться/i);
  assert.throws(() => describeSimpleFundDetails({ ...d, url: 'https://example.com' }));
  d.holdings.positions = [{ name: 'НП, Сделка №123', legalName: null, type: null, weightPercent: 20 }];
  const technical = describeSimpleFundDetails(d);
  assert.match(technical, /техническими названиями/);
  assert.doesNotMatch(technical, /№123/);
});
test('Структурированный результат сохраняет неизвестные данные и не выдумывает числа или якоря', () => {
  const d = normalizeFundDetails(
    { component: 'funds/show', props: { fund: { id: 143, full_name: 'Ликвидность' } } },
    143,
  );
  const answer = describeFundDetails(d);
  assert.match(answer, /Показатели риска недоступны/);
  assert.match(answer, /Полнота месячной истории выплат не подтверждена/);
  assert.match(answer, /Не является инвестиционной рекомендацией/);
  assert.match(answer, /https:\/\/finmayak.com\/funds\/143/);
  assert.doesNotMatch(answer, /undefined|NaN|#holdings|#costs/);
});
test('ссылки на разделы выдаются только для обнаруженных разделов', () => {
  const d = normalizeFundDetails({ component: 'funds/show', props: { fund: { id: 143, full_name: 'Фонд' } } }, 143);
  Object.assign(d, { sections: ['costs', 'holdings'] });
  const answer = describeFundDetails(d);
  assert.match(answer, /https:\/\/finmayak\.com\/funds\/143#costs/);
  assert.match(answer, /https:\/\/finmayak\.com\/funds\/143#holdings/);
  assert.doesNotMatch(answer, /#mrar/);
});
test('длинные ряды показываются только по запросу соответствующей истории', () => {
  const p = {
    component: 'funds/show',
    props: {
      fund: { id: 143, full_name: 'Фонд' },
      priceHistory: [{ as_of_date: '2026-01-01', price: 2, source: 'moex' }],
      flows: [{ month: '2026-01', flow: 100 }],
      ratings: [{ as_of_date: '2026-01-31', stars_overall: 4 }],
    },
  };
  const d = normalizeFundDetails(p, 143);
  const ordinary = describeFundDetails(d, { question: 'Какие расходы?' });
  assert.doesNotMatch(ordinary, /Цена пая: 2 ₽/);
  assert.doesNotMatch(ordinary, /Приток и отток средств пайщиков/);
  assert.doesNotMatch(ordinary, /Месячных наблюдений/);
  assert.match(ordinary, /Фактические расходы/);
  assert.match(describeFundDetails(d, { question: 'Расходы и риски?' }), /Показатели риска недоступны/);
  assert.match(describeFundDetails(d, { question: 'Покажи историю цены пая' }), /Цена пая: 2 ₽/);
  assert.match(describeFundDetails(d, { question: 'Покажи приток средств' }), /Приток и отток средств пайщиков/);
  assert.match(describeFundDetails(d, { question: 'История рейтинга' }), /История оценки:/);
});
test('условия приобретения и погашения не выдаются за возможность выхода', () => {
  const d = normalizeFundDetails(
    {
      component: 'funds/show',
      props: {
        fund: { id: 143, full_name: 'Фонд', surcharge_text: 'не предусмотрено', discount_text: 'не предусмотрено' },
      },
    },
    143,
  );
  const answer = describeFundDetails(d, { question: 'Если выйду через три месяца?' });
  assert.match(answer, /Надбавка при приобретении пая: не предусмотрено/);
  assert.match(answer, /Скидка при погашении пая: не предусмотрено/);
  assert.match(answer, /не определяют сроки продажи/);
  assert.doesNotMatch(answer, /Выход: не предусмотрено/);
  d.limitFeePercent.value = 0.29;
  assert.match(describeFundDetails(d, { question: 'Какие расходы?' }), /Предельные расходы: 0,29/);
});
