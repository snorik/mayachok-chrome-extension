import { test, expect } from 'bun:test';
import { simpleInvestmentAmount, isCombinedFundResearch, validPendingFundResearch, isAmbiguousFundOrdinal, isFundPageTopicQuestion } from './conversation.mjs';

test('простой запрос сохраняет только явно названную сумму', () => {
  expect(simpleInvestmentAmount('У меня есть 50к рублей, куда вложить?')).toBe(50000);
  expect(simpleInvestmentAmount('100 000 рублей — куда инвестировать?')).toBe(100000);
  expect(simpleInvestmentAmount('50к рублей на год, куда вложить?')).toBeNull();
  expect(simpleInvestmentAmount('50к рублей в LQDT, куда вложить?')).toBeNull();
  expect(simpleInvestmentAmount('50% рублей, куда вложить?')).toBeNull();
});
test('короткий вопрос к открытой карточке не подменяет явно названный фонд', () => {
 expect(isFundPageTopicQuestion('Какие расходы я понесу?')).toBe(true);
 expect(isFundPageTopicQuestion('Если выйду через три месяца?')).toBe(true);
 expect(isFundPageTopicQuestion('Хочу получать выплаты от фонда')).toBe(true);
 expect(isFundPageTopicQuestion('Какие расходы у SBMX?')).toBe(false);
 expect(isFundPageTopicQuestion('Какие расходы я понесу и сравни SBMX?')).toBe(false);
});
test('порядковая ссылка без названия требует уточнения фонда', () => {
 expect(isAmbiguousFundOrdinal('Расскажи о первом фонде')).toBe(true);
 expect(isAmbiguousFundOrdinal('Покажи второй фонд')).toBe(true);
 expect(isAmbiguousFundOrdinal('Расскажи о первом фонде LQDT')).toBe(false);
 expect(isAmbiguousFundOrdinal('Найди похожие и сравни первые два')).toBe(false);
});
test('ожидание исторического уточнения восстанавливается только из исходного запроса', () => {
 const question = 'Найди похожие на этот фонд, сравни расходы и посчитай результат на 100 тысячах за прошлый год';
 expect(validPendingFundResearch(question)).toBe(question);
 expect(validPendingFundResearch('другой запрос')).toBeNull();
 expect(validPendingFundResearch({ question })).toBeNull();
});
test('составной запрос сохраняет явно названную сумму и не скрывает дополнительные действия',()=>{
 expect(isCombinedFundResearch('Найди похожие на этот фонд, сравни расходы и посчитай результат на 100 тысячах за прошлый год')).toBe(true);
 expect(isCombinedFundResearch('Найди похожие на этот фонд, сравни расходы и посчитай результат на 50к рублей за прошлый год')).toBe(true);
 expect(isCombinedFundResearch('Найди похожие на этот фонд, сравни расходы и посчитай результат на 50к рублей за прошлый год и покажи выплаты')).toBe(false);
});
