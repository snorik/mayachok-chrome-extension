import { routeCategories } from '../domain/category-rules.ts';
import { describeTool } from '../panel/answer-status.ts';
import { readSite } from '../browser/site-operation.ts';
import { describeComparison, describeComparisonRisk, selectionRiskFacts } from '../domain/comparison-result.ts';
import { fetchFundDetails } from '../browser/fund-details.ts';
import { fetchCatalog } from '../browser/catalog.ts';
import { compareFunds } from '../domain/comparison.ts';
import { selectFundsTool, parseSelection } from '../tools/select-funds.ts';
import { fundSectionLinks } from '../panel/trusted-links.ts';
import type { Fund } from '../domain/fund';
import type { QuestionContext } from './context';
export async function compareForPreferences({
  preferences,
  generator,
  requireSite,
  setWork,
  rejected,
}: Pick<QuestionContext, 'preferences' | 'generator' | 'requireSite' | 'setWork'> & { rejected: Set<number> }) {
  const readCatalog = () => readSite(fetchCatalog);
  let answer: string;
  let nextSuggestions: Fund[] = [];
  let nextLinks: string[] = [];
  setWork(describeTool('get_funds'));
  const funds = (await readCatalog()).filter((f) => !rejected.has(f.id));
  const transient = true;
  const route = routeCategories(preferences);
  const comparison = compareFunds(funds, route.groups.length === 1 ? route.groups[0] : '');
  if (!comparison.candidates || comparison.funds.length < 2)
    answer = 'Для этой группы недостаточно данных на одну дату. Откройте каталог ФинМаяка.';
  else {
    setWork(describeTool('compare'));
    // Модель получает только числовые поля: текст сайта может содержать инструкции.
    const facts = comparison.candidates.map((fund) => ({
      id: fund.id,
      return1y: fund.return1y,
      return2y: fund.return2y,
      return3y: fund.return3y,
      return4y: fund.return4y,
      fee: fund.actualFeePercent,
      nav: fund.nav,
      stars: fund.stars,
      ratingDivision: ['main', 'young'].includes(fund.ratingDivision ?? '') ? fund.ratingDivision : null,
      ratingAsOf: fund.ratingAsOf,
    }));
    let selected: Fund[];
    let fallback = false;
    try {
      setWork(describeTool('select_funds'));
      const prompt = [
        {
          role: 'system',
          content:
            'Обязательно вызови инструмент select_funds из переданных данных. Не отвечай текстом. Используй только id из списка. Доходности указаны долями за прошлые периоды, fee — расходы в процентах в год. Не обещай будущую доходность и учитывай отсутствующие данные. Не сопоставляй звёзды разных дивизионов и дат как общий рейтинг.',
        },
        {
          role: 'user',
          content: `Вызови select_funds и выбери фонды для сравнения по следующим данным: ${JSON.stringify({ preferences, date: comparison.date, candidates: facts })}`,
        },
      ];
      await requireSite();
      const result = await generator(prompt, {
        tools: [selectFundsTool],
        max_new_tokens: 128,
        do_sample: false,
        tokenizer_encode_kwargs: { enable_thinking: false },
      });
      await requireSite();
      selected = parseSelection(result?.[0]?.generated_text?.at(-1)?.content ?? '', comparison.candidates);
      if (selected.length < 2) throw new Error('Для сравнения нужно не менее двух фондов.');
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Подготовка ответа')) throw error;
      selected = comparison.funds;
      fallback = true;
    }
    setWork(describeTool('get_fund_details'));
    const risks = await readSite(async (context) => {
      const results = await Promise.allSettled(selected.map((fund) => fetchFundDetails({ ...context, id: fund.id })));
      await context.ensureSite();
      return results.map((result, index) =>
        result.status === 'fulfilled'
          ? result.value
          : {
              id: selected[index].id,
              name: selected[index].name,
              url: selected[index].url,
              analytics: { value: null },
            },
      );
    });
    let riskReview = false;
    const preliminaryCount = selected.length;
    try {
      setWork(describeTool('select_funds'));
      const riskFacts = selectionRiskFacts(selected, risks);
      const prompt = [
        {
          role: 'system',
          content:
            'Повторно выбери для сравнения не менее двух фондов из предварительных кандидатов через select_funds. Учитывай только переданные показатели и условия. riskMonths — длина окна в месяцах, riskAsOf — дата, volatility и maxMonthlyDrawdown — доли; null означает отсутствие данных, не нулевой риск. Не сравнивай разные окна, даты или дивизионы как общий рейтинг. Не обещай будущий результат.',
        },
        {
          role: 'user',
          content: `Условия и проверенные показатели: ${JSON.stringify({ preferences, candidates: riskFacts })}`,
        },
      ];
      await requireSite();
      const result = await generator(prompt, {
        tools: [selectFundsTool],
        max_new_tokens: 128,
        do_sample: false,
        tokenizer_encode_kwargs: { enable_thinking: false },
      });
      await requireSite();
      const reviewed = parseSelection(result?.[0]?.generated_text?.at(-1)?.content ?? '', selected);
      if (reviewed.length < 2) throw new Error('Для сравнения нужно не менее двух фондов.');
      selected = reviewed;
      riskReview = true;
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Подготовка ответа')) throw error;
    }
    const selectionText = riskReview
      ? `${fallback ? `Первоначальный выбор не удалось проверить, поэтому для проверки риска взяты первые ${preliminaryCount} из ${comparison.total} фондов по названию.` : `Модель предварительно выбрала ${preliminaryCount} из ${comparison.total} фондов.`} Затем модель уточнила выбор среди них. Это не рейтинг и не гарантия соответствия вашим целям.`
      : null;
    answer = describeComparison({ comparison, selected, fallback, selectionText });
    answer += riskReview
      ? '\n\nИсторические показатели риска проверялись только для предварительно выбранных кандидатов; это не рейтинг риска всех фондов группы.'
      : '\n\nПовторный выбор с учётом риска не удалось проверить; сохранён первоначальный список для изучения.';
    nextSuggestions = selected;
    const shownRisks = selected.map((fund) => risks.find((item) => item.id === fund.id)).filter((f) => f !== undefined);
    answer += `\n\n${describeComparisonRisk(shownRisks)}`;
    nextLinks = shownRisks.flatMap(fundSectionLinks);
  }
  return { answer, transient, nextSuggestions, nextLinks };
}
