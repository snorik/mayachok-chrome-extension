import { test, expect } from 'vitest';
import { parseAnonymousHoldings, describeAnonymousHoldings } from '../../src/domain/anonymous-holdings.ts';

test('две неназванные суммы дают только условные доли при неизвестной валюте', () => {
  const holdings = parseAnonymousHoldings('В одном фонде 100 тысяч, в другом 200 тысяч');
  expect.assert(holdings);
  const text = describeAnonymousHoldings(holdings);
  expect(text).toContain('Если обе суммы указаны в одной валюте');
  expect(text).toContain('300 000');
  expect(text).toContain('33,33%');
  expect(text).toContain('66,67%');
  expect(text).not.toContain('₽');
});

test('разные валюты не складываются; лишние действия и некорректные суммы не разбираются', () => {
  const mixed = parseAnonymousHoldings('В одном фонде 100 тысяч рублей, в другом 200 тысяч юаней');
  expect.assert(mixed);
  expect(describeAnonymousHoldings(mixed)).toContain('Валюты различаются');
  expect(parseAnonymousHoldings('В одном фонде 100 тысяч, в другом 200 тысяч и подбери третий')).toBeNull();
  expect(parseAnonymousHoldings('В одном фонде -100 тысяч, в другом 200 тысяч')).toBeNull();
  expect(parseAnonymousHoldings('В одном фонде 10%, в другом 20%')).toBeNull();
});
