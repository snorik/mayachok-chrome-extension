import { queryFunds } from '../domain/fund-query';
import { expenseReport } from '../tools/expenses-tool';
import type { AnswerFrame } from '../dialogue/subject';
import { Agent, actionKey } from './agent';
import { resolveDetailsFund } from '../tools/fund-details-tool';
import { readSite } from '../browser/site-operation';
import { describeTool } from '../panel/answer-status';
import type { Fund } from '../domain/fund';
import type { FundDetails } from '../browser/fund-details';
import { describeNamedComparison } from '../tools/named-comparison-tool';
import { disclosedIssuerOverlap, describeIssuerOverlap } from '../domain/portfolio-overlap';
import type { Settings } from '../dialogue/workspace';

export type Research = {
  group: string;
  bySize?: boolean;
  count: 1 | 2 | 3;
  operation: 'list' | 'compare' | 'overlap';
  topics?: AnswerFrame['topics'];
  direction?: AnswerFrame['direction'];
};
type Named = { queries: string[]; operation: 'compare' | 'overlap' };
export function siteTools(ensure: Tools['ensure'], setWork: (label: string) => void, agent: Agent): Tools {
  return {
    ensure,
    catalog: () => {
      setWork(describeTool('get_funds'));
      return agent.evidence.readCatalog();
    },
    details: (funds) => {
      setWork(describeTool('get_fund_details'));
      return readSite((context) => Promise.all(funds.map((f) => agent.evidence.details({ ...context, id: f.id }))));
    },
  };
}
interface Tools {
  catalog: () => Promise<Fund[]>;
  details: (funds: Fund[]) => Promise<FundDetails[]>;
  ensure: () => Promise<void>;
}
interface Evidence {
  catalog?: Fund[];
  funds?: Fund[];
  details?: FundDetails[];
  excluded: Set<number>;
}
type Step = 'catalog' | 'select' | 'inspect' | 'finish';
function plan(task: Research | Named, e: Evidence): Step {
  if (!e.catalog) return 'catalog';
  if (!e.funds) return 'select';
  if (task.operation === 'list' || e.funds.length < 2 || e.details) return 'finish';
  return 'inspect';
}
// Один снимок на запрос. Повторять инструмент с теми же входами нельзя.
export async function research(
  task: Research | Named,
  tools: Tools,
  excluded: Set<number>,
  agent = new Agent(tools.ensure),
) {
  if ('queries' in task && (task.queries.length < 2 || task.queries.length > 3))
    throw Error('Для сравнения нужно два или три фонда.');
  const e: Evidence = { excluded: new Set(excluded) };
  const steps: Step[] = [];
  const cards = new Map<number, FundDetails>();
  let message: string | undefined;
  type Report = { steps: Step[]; funds: Fund[]; message?: string; details?: FundDetails[] };
  return agent.run<Exclude<Step, 'finish'>, Report>('research:' + actionKey(task), {
    limit: 5,
    key: (step) => actionKey([step, ...e.excluded]),
    next() {
      if (message) return { done: { steps, funds: [], message } };
      const next = plan(task, e);
      steps.push(next);
      if (next === 'finish') return { done: { steps, funds: e.funds!, details: e.details } };
      return { run: next };
    },
    async execute(next) {
      switch (next) {
        case 'catalog':
          e.catalog = await tools.catalog();
          break;
        case 'select': {
          if ('queries' in task) {
            const selected: Fund[] = [];
            for (const query of task.queries) {
              const resolution = resolveDetailsFund(e.catalog!, query);
              if (!resolution.fund) {
                message = resolution.message;
                return;
              }
              if (selected.some((f) => f.id === resolution.fund!.id)) {
                message = 'Уточните названия. Они указывают на один и тот же фонд.';
                return;
              }
              selected.push(resolution.fund);
            }
            e.funds = selected;
            break;
          }
          const candidates = e.catalog!.filter((f) => f.group === task.group && !e.excluded.has(f.id));
          const unique = [...new Map(candidates.map((f) => [f.id, f])).values()];
          e.funds = queryFunds(unique, { sort: task.bySize ? 'nav_desc' : 'name' }).funds.slice(0, task.count);
          break;
        }
        case 'inspect': {
          const funds = e.funds!;
          const missing = funds.filter((f) => !cards.has(f.id));
          const fetched = await tools.details(missing);
          if (
            fetched.length !== missing.length ||
            fetched.some((d, i) => d.id !== missing[i].id || d.url !== missing[i].url)
          )
            throw Error('Карточки не совпали с каталогом.');
          for (const detail of fetched) cards.set(detail.id, detail);
          const details = funds.map((f) => cards.get(f.id)!);

          const stale = 'group' in task ? details.filter((d) => d.group !== task.group) : [];
          if (stale.length) {
            for (const d of stale) e.excluded.add(d.id);
            delete e.funds;
          } else e.details = details;
          break;
        }
      }
    },
  });
}
export function comparisonReport(
  details: FundDetails[],
  operation: Research['operation'],
  settings: Settings,
  request?: Pick<Research, 'topics' | 'direction'> & { explain?: boolean },
): { body: string; cards: string[]; focusId?: number } {
  if (operation === 'overlap')
    return {
      body: describeIssuerOverlap(disclosedIssuerOverlap(details)) + '\n\nНе является инвестиционной рекомендацией',
      cards: [],
    };
  if (request?.topics?.length === 1 && request.topics[0] === 'costs')
    return { ...expenseReport(details, request.direction, request.explain), cards: [] };
  const full = describeNamedComparison(details);
  if (settings.detail === 'full' || !details.every((d) => d.group && d.group === details[0].group))
    return { body: full, cards: full.split('\n\n').slice(1, 1 + details.length) };
  const annual = details.map((d) => d.returns.find((r) => r.period === '1y'));
  const aligned = annual.every(
    (r, i) =>
      r?.fraction != null &&
      r.startDate &&
      r.startDate === annual[0]?.startDate &&
      r.asOf &&
      r.asOf === annual[0]?.asOf &&
      r.priceSource &&
      r.priceSource === annual[0]?.priceSource &&
      details[i].returnsIncludePayouts != null &&
      details[i].returnsIncludePayouts === details[0].returnsIncludePayouts,
  );
  const pct = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + '%';
  const cards = details.map((d, i) => {
    const fee = d.actualFeePercent;
    const draw = d.analytics?.value?.windows['12']?.max_drawdown;
    return [
      d.name,
      fee?.value != null
        ? 'Расходы ' + pct(fee.value) + ' в год на ' + (fee.asOf ?? 'неизвестную дату')
        : 'Расходы неизвестны',
      aligned ? 'За год ' + pct(annual[i]!.fraction! * 100) : '',
      typeof draw === 'number'
        ? 'Максимальная месячная просадка за 12 мес. ' +
          pct(draw * 100) +
          ' на ' +
          (d.analytics?.asOf ?? 'неизвестную дату')
        : 'Нет данных о просадке за 12 мес.',
      d.url,
    ]
      .filter(Boolean)
      .join('\n');
  });
  const intro = aligned
    ? `За период ${annual[0]!.startDate} — ${annual[0]!.asOf} выплаты ${details[0].returnsIncludePayouts ? 'учтены' : 'не учтены'}.`
    : 'Недостаточно сопоставимых данных о годовой доходности.';
  const charges = details.map((d) => d.actualFeePercent);
  const commonDate = charges.every((f) => f.asOf && f.asOf === charges[0].asOf && f.value != null);
  const fees = charges.map((f) => f.value ?? 0);
  const difference = commonDate
    ? 'Разница между наибольшими и наименьшими расходами — ' +
      (Math.max(...fees) - Math.min(...fees)).toLocaleString('ru-RU', { maximumFractionDigits: 3 }) +
      ' п. п.'
    : '';
  const explanation =
    settings.experience === 'beginner'
      ? 'Просадка показывает, насколько стоимость снижалась от предыдущего пика по месячным данным.'
      : '';
  return {
    body: [
      intro,
      ...cards,
      difference,
      explanation,
      'Даты показателей могут различаться. Прошлая доходность не гарантирует будущую. Не является инвестиционной рекомендацией',
    ]
      .filter(Boolean)
      .join('\n\n'),
    cards,
  };
}
