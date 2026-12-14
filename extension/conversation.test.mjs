import { test, expect } from 'bun:test';
import { simpleInvestmentAmount, isCombinedFundResearch } from './conversation.mjs';

test('простой запрос сохраняет только явно названную сумму', () => {
  expect(simpleInvestmentAmount('У меня есть 50к рублей, куда вложить?')).toBe(50000);
  expect(simpleInvestmentAmount('100 000 рублей — куда инвестировать?')).toBe(100000);
  expect(simpleInvestmentAmount('50к рублей на год, куда вложить?')).toBeNull();
  expect(simpleInvestmentAmount('50к рублей в LQDT, куда вложить?')).toBeNull();
  expect(simpleInvestmentAmount('50% рублей, куда вложить?')).toBeNull();
});
test('составной запрос сохраняет явно названную сумму и не скрывает дополнительные действия',()=>{
 expect(isCombinedFundResearch('Найди похожие на этот фонд, сравни расходы и посчитай результат на 100 тысячах за прошлый год')).toBe(true);
 expect(isCombinedFundResearch('Найди похожие на этот фонд, сравни расходы и посчитай результат на 50к рублей за прошлый год')).toBe(true);
 expect(isCombinedFundResearch('Найди похожие на этот фонд, сравни расходы и посчитай результат на 50к рублей за прошлый год и покажи выплаты')).toBe(false);
});
