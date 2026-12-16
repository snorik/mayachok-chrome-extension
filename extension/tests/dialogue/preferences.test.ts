import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  validPreferences,
  decodePreference,
  mergePreferences,
  checkPreferenceEvidence,
  nextStep,
  numericEvidence,
} from '../../src/dialogue/preferences.ts';
import { parseToolCall } from '../../src/dialogue/intent.ts';
const base = {
  goal: 'preserve',
  amount: 100000,
  horizon_months: 3,
  horizon: 'short',
  currency: 'RUB',
  risk: 'accept',
  risk_loss_percent: 1,
  liquidity: 'by_date',
};
test('явное падение на проценты подтверждает риск, падение ставок — нет', () => {
  const next = checkPreferenceEvidence(
    { risk: 'accept', risk_loss_percent: 10 },
    'Могу пережить временное падение на 10%.',
  );
  assert.equal(next.risk, 'accept');
  assert.equal(next.risk_loss_percent, 10);
  assert.throws(() =>
    checkPreferenceEvidence({ risk: 'accept', risk_loss_percent: 10 }, 'Готов к падению ставок на 10%.'),
  );
  assert.throws(() =>
    checkPreferenceEvidence({ risk: 'accept', risk_loss_percent: 10 }, 'Не готов пережить падение на 10%.'),
  );
});
test('склонение числительного подтверждает исправленный срок', () => {
  const next = checkPreferenceEvidence({ horizon_months: 3 }, 'Нет, срок до трёх месяцев', {
    ...base,
    horizon_months: 24,
    horizon: 'long',
  });
  assert.equal(next.horizon_months, 3);
  assert.equal(next.amount, 100000);
});
test('Сумма 50к подтверждается как 50 тысяч без выдуманных условий', () => {
  const question = 'У меня есть 50к рублей, куда вложить?';
  assert.deepEqual(checkPreferenceEvidence({ amount: 50000 }, question), { amount: 50000 });
  assert.throws(() => checkPreferenceEvidence({ amount: 50 }, question));
  assert.throws(() => checkPreferenceEvidence({ goal: 'preserve' }, question));
  assert.equal(numericEvidence('срок 3 к концу месяца', 'money').size, 0);
  assert.ok(numericEvidence('50к, куда вложить?', 'money').has(50000));
});
test('Строгие аргументы чисел, массива вложений и неизвестных полей', () => {
  for (const [k, v] of [
    ['amount', '-1'],
    ['amount', 'null'],
    ['amount', '"100000"'],
    ['risk_loss_percent', '101'],
    ['horizon_months', '0'],
    ['holdings', '[{"query":"LQDT","command":"x"}]'],
    ['unknown', 'true'],
  ])
    assert.throws(() => decodePreference(k, v));
  assert.deepEqual(decodePreference('holdings', '[{"query":"LQDT","amount":100000}]'), [
    { query: 'LQDT', amount: 100000 },
  ]);
  assert.deepEqual(
    parseToolCall(
      '<tool_call><function=update_preferences><parameter=amount>100000</parameter><parameter=holdings>[{"query":"LQDT","amount":null}]</parameter></function></tool_call>',
    ).params,
    { amount: 100000, holdings: [{ query: 'LQDT', amount: null }] },
  );
});
test('Суммы в тысячах, годы и количественный риск подтверждаются сообщением', () => {
  const p = checkPreferenceEvidence(
    { amount: 300000, horizon_months: 24, risk_loss_percent: 10 },
    'Есть 300 тысяч на два года, готов к снижению на 10%',
  );
  assert.equal(p.amount, 300000);
  assert.equal(p.horizon, 'long');
  assert.equal(p.risk, 'accept');
  assert.equal(p.risk_loss_percent, 10);
  assert.throws(() => checkPreferenceEvidence({ amount: 500000 }, 'Есть 300 тысяч'));
  assert.throws(() => checkPreferenceEvidence({ currency: 'RUB' }, 'Есть 300 тысяч'));
  assert.equal(checkPreferenceEvidence({ horizon_months: 6 }, 'Деньги на полгода').horizon_months, 6);
});
test('Исправление срока сохраняет сумму и валюту, отказ от риска сбрасывает старый допуск', () => {
  const p = checkPreferenceEvidence({ horizon_months: 2 }, 'Нет, срок два месяца', base);
  assert.equal(p.amount, 100000);
  assert.equal(p.currency, 'RUB');
  assert.equal(p.horizon_months, 2);
  const no = checkPreferenceEvidence({ risk: 'no' }, 'Теперь не готов к убытку', p);
  assert.equal(no.risk_loss_percent, undefined);
  assert.equal(no.risk, 'no');
  assert.equal(no.horizon_months, 2);
  assert.equal(mergePreferences(base, { risk_loss_percent: 0 }).risk, 'no');
});
test('Диапазон срока сохраняется с обеими границами и заменяется исправлением', () => {
  const text = 'Есть 100 000 рублей на 2–3 месяца, хочу сохранить деньги';
  const p = checkPreferenceEvidence({ horizon_months: 3 }, text, base);
  assert.equal(p.horizon_min_months, 2);
  assert.equal(p.horizon_months, 3);
  assert.equal(p.horizon, 'short');
  assert.equal(validPreferences(p).horizon_min_months, 2);
  const lower = checkPreferenceEvidence({ horizon_months: 2 }, text, base);
  assert.equal(lower.horizon_min_months, 2);
  assert.equal(lower.horizon_months, 3);
  assert.throws(() => checkPreferenceEvidence({ horizon_months: 4 }, text, base), /диапазон/);
  assert.throws(() => checkPreferenceEvidence({ horizon_min_months: 2 }, text, base), /Границы/);
  const changed = checkPreferenceEvidence({ horizon_months: 6 }, 'Нет, срок шесть месяцев', p);
  assert.equal(changed.horizon_min_months, undefined);
  assert.equal(changed.horizon_months, 6);
  assert.equal(changed.amount, base.amount);
  const cross = checkPreferenceEvidence({ horizon_months: 6 }, 'Деньги нужны через 2–6 месяцев');
  assert.equal(cross.horizon, 'short');
  assert.equal(cross.horizon_min_months, 2);
  const years = checkPreferenceEvidence({ horizon_months: 36 }, 'Срок от 2 до 3 лет');
  assert.equal(years.horizon_min_months, 24);
  assert.equal(years.horizon_months, 36);
  assert.equal(validPreferences({ horizon_months: 3, horizon_min_months: 5 }).horizon_min_months, undefined);
});
test('Неполный профиль требует только недостающее, количественный риск не угадывается', () => {
  assert.equal(nextStep(base), null);
  assert.match(nextStep({ ...base, currency: undefined }) ?? '', /валют/);
  assert.match(nextStep({ ...base, risk: 'unknown' }) ?? '', /процентах/);
  assert.match(nextStep({ ...base, risk_loss_percent: undefined }) ?? '', /процентах/);
  assert.match(nextStep({ ...base, liquidity: undefined }) ?? '', /доступ/);
  assert.equal(nextStep({ ...base, risk: 'no' }), null);
});
test('Имеющиеся фонды с суммами сохраняются, уточнение заменяет неоднозначную позицию', () => {
  let p = checkPreferenceEvidence(
    {
      holdings: [
        { query: 'LQDT', amount: 100000 },
        { query: 'фонд российских акций', amount: null },
      ],
    },
    'В LQDT 100 тысяч и есть фонд российских акций',
  );
  p = checkPreferenceEvidence(
    { holdings: [{ query: 'FMSA', replace_query: 'фонд российских акций', amount: 200000 }] },
    'Фонд российских акций — FMSA, в нём 200 тысяч',
    p,
  );
  assert.deepEqual(p.holdings, [
    { query: 'LQDT', amount: 100000 },
    { query: 'FMSA', amount: 200000 },
  ]);
  p = checkPreferenceEvidence({ holdings: [{ query: 'LQDT', remove: true }] }, 'Убери LQDT, продал его', p);
  assert.deepEqual(p.holdings, [{ query: 'FMSA', amount: 200000 }]);
  assert.throws(() => checkPreferenceEvidence({ holdings: [{ query: 'UNKNOWN' }] }, 'У меня есть LQDT'));
  assert.throws(() => checkPreferenceEvidence({ holdings: [{ query: 'LQDT' }] }, 'У меня нет LQDT'), /есть ли/);
  assert.throws(() => checkPreferenceEvidence({ holdings: [] }, 'Подбери фонд', p));
});
test('суммы двух вложений нельзя переставить между фондами', () => {
  const text = 'У меня 100000 рублей в LQDT и 200000 рублей в SBMM';
  const holdings = [
    { query: 'LQDT', amount: 100000, currency: 'RUB' },
    { query: 'SBMM', amount: 200000, currency: 'RUB' },
  ];
  assert.deepEqual(checkPreferenceEvidence({ holdings }, text).holdings, holdings);
  assert.throws(
    () =>
      checkPreferenceEvidence(
        {
          holdings: [
            { ...holdings[0], amount: 200000 },
            { ...holdings[1], amount: 100000 },
          ],
        },
        text,
      ),
    /какая сумма/,
  );
  assert.throws(
    () => checkPreferenceEvidence({ holdings: [{ query: 'LQDT', amount: 100 }] }, 'В LQDT 100 тысяч рублей'),
    /какая сумма/,
  );
  assert.throws(
    () =>
      checkPreferenceEvidence(
        { holdings: [{ query: 'LQDT', amount: 1 }] },
        'В LQDT 100 тысяч рублей, готов к потере 1%',
      ),
    /какая сумма/,
  );
  assert.throws(
    () =>
      checkPreferenceEvidence({ holdings: [{ query: 'SBMM', amount: 200000 }] }, 'LQDT и SBMM, сумма 200000 рублей', {
        holdings: [{ query: 'LQDT' }, { query: 'SBMM' }],
      }),
    /какая сумма/,
  );
  assert.equal(
    checkPreferenceEvidence({ holdings: [{ query: 'LQDT', amount: 200000 }] }, '200 тысяч рублей', {
      holdings: [{ query: 'LQDT' }],
    }).holdings?.[0].amount,
    200000,
  );
  assert.equal(
    checkPreferenceEvidence({ holdings: [{ query: 'FUND', amount: 200000, currency: 'CNY' }] }, '200 тысяч юаней', {
      holdings: [{ query: 'FUND' }],
    }).holdings?.[0].currency,
    'CNY',
  );
  const mixed = 'У меня 100000 рублей в LQDT и 200000 долларов в SBMM';
  const mixedHoldings = [
    { query: 'LQDT', amount: 100000, currency: 'RUB' },
    { query: 'SBMM', amount: 200000, currency: 'USD' },
  ];
  assert.deepEqual(checkPreferenceEvidence({ holdings: mixedHoldings }, mixed).holdings, mixedHoldings);
  assert.throws(
    () =>
      checkPreferenceEvidence(
        {
          holdings: [
            { ...mixedHoldings[0], currency: 'USD' },
            { ...mixedHoldings[1], currency: 'RUB' },
          ],
        },
        mixed,
      ),
    /валют/,
  );
  assert.throws(
    () =>
      checkPreferenceEvidence({ holdings: [{ query: 'LQDT', currency: 'CNY' }] }, 'Пересчитай сумму в юанях', {
        holdings: [{ query: 'LQDT', currency: 'RUB' }],
      }),
    /валют/,
  );
  assert.throws(
    () =>
      checkPreferenceEvidence(
        { holdings: [{ query: 'Юаневый фонд', amount: 100000, currency: 'CNY' }] },
        'У меня 100 тысяч рублей в Юаневый фонд',
      ),
    /валют/,
  );
  assert.throws(
    () => checkPreferenceEvidence({ holdings: [{ query: 'FUND123', amount: 123 }] }, 'У меня есть FUND123'),
    /какая сумма/,
  );
  assert.throws(
    () =>
      checkPreferenceEvidence(
        { holdings: [{ query: 'LQDT', amount: 100000, currency: 'RUB' }] },
        'Сколько стоят 100000 рублей в LQDT?',
      ),
    /владеете/,
  );
  assert.throws(
    () =>
      checkPreferenceEvidence(
        { holdings: [{ query: 'LQDT', amount: 100000, currency: 'RUB' }] },
        'У меня есть 100000 рублей, хочу купить LQDT на 100000 рублей.',
      ),
    /владеете/,
  );
});
test('Локальные данные валидируются при восстановлении', () => {
  assert.deepEqual(
    validPreferences({ amount: '1000', currency: 'RUB', command: 'delete', risk: 'accept', risk_loss_percent: 0 }),
    { currency: 'RUB', risk: 'no' },
  );
});
test('Валюта суммы риска не подменяется валютой будущих трат', () => {
  const p = checkPreferenceEvidence(
    { risk_loss_amount: 1000, risk_loss_currency: 'RUB' },
    'Готов обсуждать 1000 рублей убытка',
    { ...base, currency: 'CNY' },
  );
  assert.equal(p.currency, 'CNY');
  assert.equal(p.risk_loss_currency, 'RUB');
  assert.match(nextStep({ ...base, risk_loss_percent: undefined, risk_loss_amount: 1000 }) ?? '', /валют/);
  const no = mergePreferences(p, { risk: 'no' });
  assert.equal(no.risk_loss_currency, undefined);
});
test('Модель не назначает группу и не превращает проценты в выдуманную сумму риска', () => {
  assert.throws(() => checkPreferenceEvidence({ group: 'money_rub' }, 'Подбери фонд: 100000 рублей на 3 месяца'));
  assert.throws(() => checkPreferenceEvidence({ risk: 'no' }, 'Готов к снижению на 1%'));
  assert.throws(() => checkPreferenceEvidence({ risk_loss_amount: 1 }, 'Есть 100000 рублей, готов к снижению на 1%'));
  assert.throws(() => checkPreferenceEvidence({ risk_loss_percent: 3 }, 'На 3 месяца, готов к снижению на 1%'));
});
test('Готовность к риску нельзя вывести из цели сохранить деньги или отрицания', () => {
  assert.throws(() =>
    checkPreferenceEvidence({ risk: 'accept' }, 'Есть 100 000 рублей на 2–3 месяца, хочу сохранить деньги'),
  );
  assert.throws(() => checkPreferenceEvidence({ risk: 'accept' }, 'Теперь не готов к убытку', base));
  assert.equal(checkPreferenceEvidence({ risk: 'accept' }, 'Готов к временному снижению').risk, 'accept');
  assert.equal(checkPreferenceEvidence({ risk: 'accept' }, 'Сумма 100000 рублей', base).risk, 'accept');
  assert.throws(() => checkPreferenceEvidence({ risk_loss_percent: 10 }, 'Доходность фонда составила 10%'));
  assert.throws(() =>
    checkPreferenceEvidence({ risk_loss_percent: 10 }, 'Не готов к убытку, а доходность раньше была 10%'),
  );
  assert.throws(
    () =>
      checkPreferenceEvidence(
        { risk: 'accept', risk_loss_amount: 100000, risk_loss_currency: 'RUB' },
        'Есть 100000 рублей на три месяца, готов к небольшому убытку',
      ),
    /какая сумма/,
  );
  assert.throws(
    () => checkPreferenceEvidence({ risk: 'accept', risk_loss_percent: 10 }, 'Доходность была 10% и готов к убытку'),
    /какой процент/,
  );
  assert.throws(
    () =>
      checkPreferenceEvidence(
        { risk: 'accept', risk_loss_amount: 10000, risk_loss_currency: 'RUB' },
        'Есть 100000 рублей, готов к убытку 10 тысяч',
      ),
    /валют/,
  );
});
test('цель, доступность денег и способ дохода не выводятся из суммы и срока', () => {
  const text = 'Хочу подобрать фонд: 100 тысяч рублей на три месяца, готов к небольшому убытку.';
  assert.throws(() => checkPreferenceEvidence({ goal: 'preserve' }, text), /цель/);
  assert.throws(() => checkPreferenceEvidence({ goal: 'income' }, 'Доходность фонда была 10%'), /цель/);
  assert.throws(
    () => checkPreferenceEvidence({ hard_loss_limit: false }, 'Готов к небольшому убытку'),
    /гарантированный/,
  );
  assert.throws(() => checkPreferenceEvidence({ risk: 'unknown' }, 'Готов к небольшому убытку'), /отношение/);
  assert.throws(() => checkPreferenceEvidence({ liquidity: 'by_date' }, text), /доступ/);
  assert.throws(() => checkPreferenceEvidence({ income_mode: 'unknown' }, text), /выплаты/);
  assert.throws(() => checkPreferenceEvidence({ horizon: 'long', horizon_months: 3 }, text), /срок/);
  assert.equal(checkPreferenceEvidence({ goal: 'preserve' }, 'Хочу сохранить деньги').goal, 'preserve');
  assert.equal(
    checkPreferenceEvidence({ liquidity: 'anytime' }, 'Деньги могут понадобиться в любой момент').liquidity,
    'anytime',
  );
  assert.equal(
    checkPreferenceEvidence({ liquidity: 'by_date' }, 'Деньги нужны к указанной дате.').liquidity,
    'by_date',
  );
  assert.throws(() => checkPreferenceEvidence({ amount: 1 }, 'Готов к временному снижению на 1%.', base), /проценты/);
  assert.throws(() => checkPreferenceEvidence({ horizon_months: 3 }, 'Готов к убытку 3%'), /срок/);
  assert.equal(checkPreferenceEvidence({ amount: 100000 }, '100000').amount, 100000);
});
test('Неизвестный точный срок не считается коротким только из условной метки', () => {
  assert.match(nextStep({ ...base, horizon_months: undefined }) ?? '', /сколько месяцев/);
});

import { standaloneHorizon } from '../../src/dialogue/preferences.ts';

test('уточнения и короткие сроки используют общий словарь числительных', () => {
  for (const [direct, inflected, n] of [
    ['семь', 'семи', 7],
    ['восемь', 'восьми', 8],
    ['девять', 'девяти', 9],
    ['одиннадцать', 'одиннадцати', 11],
  ]) {
    assert.equal(standaloneHorizon('через ' + direct + ' месяцев', true), n);
    assert.equal(standaloneHorizon('срок до ' + inflected + ' месяцев', false), n);
  }
  for (const text of ['не через год', 'на два года или три', 'через год и что такое пай', '0 месяцев', '1201 месяц'])
    assert.equal(standaloneHorizon(text, true), null);
  assert.equal(standaloneHorizon('два месяца', false), null);
});
