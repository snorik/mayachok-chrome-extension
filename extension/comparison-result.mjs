import { describeFund } from './fund-query.mjs';

export function describeComparison({ comparison, selected, fallback }) {
        const returns = selected.map((fund) => fund.return1y);
        const spread = returns.length > 1 ? `Разница годовой доходности между показанными фондами: ${((Math.max(...returns) - Math.min(...returns)) * 100).toFixed(2).replace('.', ',')} п.п. ` : '';
        const fees = selected.filter((fund) => Number.isFinite(fund.actualFeePercent));
        const feeRange = fees.length > 1 ? `Разница известных фактических расходов: ${(Math.max(...fees.map((fund) => fund.actualFeePercent)) - Math.min(...fees.map((fund) => fund.actualFeePercent))).toFixed(2).replace('.', ',')} п.п. в год; даты расходов неизвестны. ` : '';
        const selection = fallback ? `Выбор модели не удалось проверить; показаны первые ${selected.length} из ${comparison.total} фондов по названию, это не рейтинг.` : `Модель выбрала ${selected.length} из ${comparison.total} фондов по переданным показателям; это не рейтинг и не гарантия соответствия вашим целям.`;
        const intro = `Сравнение внутри группы на ${comparison.date}. ${selection} ${spread}${feeRange}Годовая доходность не гарантирует будущую и не отражает результат за короткий срок. Стоимость пая может снижаться.\nНе является инвестиционной рекомендацией`;
        const lines = selected.map(describeFund);
        return [intro, ...lines].join('\n\n');
}
