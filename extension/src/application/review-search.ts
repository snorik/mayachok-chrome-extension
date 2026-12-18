import type { Agent } from './agent';
import type { QuestionContext } from './context';
import type { FundReference } from '../domain/fund';
import type { Objective } from '../dialogue/contract';
import { followupSize } from '../dialogue/conversation';
import { describeTool } from '../panel/answer-status';

type Review = Pick<QuestionContext, 'question' | 'generator' | 'requireSite' | 'setWork'> & {
  agent: Agent;
  objective?: Objective;
  turns: string[][];
  funds: FundReference[];
  inspect: (funds: FundReference[], overlap: boolean) => Promise<string>;
};
// Поиск решает только часть задачи. Подробности разрешены лишь для объектов из его результата.
export async function reviewSearch({
  agent,
  question,
  objective,
  turns,
  funds,
  generator,
  setWork,
  requireSite,
  inspect,
}: Review) {
  const compare =
    objective === 'compare' || objective === 'overlap' || /сравн|сопостав|отлич|разниц|пересеч/iu.test(question);
  if (!compare && objective !== 'details' && !/состав|внутри|расход|услови|разбер|подроб|риск/iu.test(question)) return;
  if (/не\s+(?:надо\s+|нужно\s+)?(?:сравн|сопостав|разбир|провер)/iu.test(question)) return;
  let reviewed = false,
    count = 0,
    overlap = false,
    answer = '';
  try {
    return await agent.run<'review' | 'inspect', string>('search', {
      limit: 2,
      key: (step) => step,
      next() {
        if (!reviewed) return { run: 'review' };
        if (count && !answer) return { run: 'inspect' };
        return { done: answer };
      },
      async execute(step) {
        if (step === 'inspect') {
          answer = await inspect(funds.slice(0, count), overlap);
          return;
        }
        reviewed = true;
        setWork(describeTool('review'));
        const review = await generator([], {
          review: {
            question,
            turns,
            pending: null,
            count: funds.length,
            available: funds
              .slice(0, 3)
              .map((f) => ({ fee: Number.isFinite(f.actualFeePercent), annual: Number.isFinite(f.return1y) })),
          },
        });
        overlap = review.action === 'overlap';
        count = followupSize(review.action, question, funds.length);
        if (!count && review.action === objective) {
          if (objective === 'details' && funds.length === 1) count = 1;
          if ((objective === 'compare' || objective === 'overlap') && [2, 3].includes(funds.length))
            count = funds.length;
        }
        if (!count && compare)
          answer =
            funds.length < 2
              ? 'Для сравнения нужен ещё один фонд. С каким сравнить?'
              : 'Пока показал только результаты поиска. Какие из них сравнить?';
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Подготовка ответа остановлена')) throw error;
    await requireSite();
    return 'Не удалось завершить дополнительную проверку. Результаты поиска сохранены в этом ответе.';
  }
}
