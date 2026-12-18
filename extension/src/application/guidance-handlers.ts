import { nextField, questions, type Field } from '../dialogue/preferences.ts';
import { portfolioGuidance } from '../dialogue/portfolio-guidance.ts';
import { routeCategories, describeGuidance } from '../domain/category-rules.ts';
import { describeTool } from '../panel/answer-status.ts';
import { readSite } from '../browser/site-operation.ts';
import { resolveDetailsFund } from '../tools/fund-details-tool.ts';
import { nextStep, GROUPS } from '../dialogue/intent.ts';
import { compareFunds } from '../domain/comparison.ts';
import { approximateNames, queryFunds, describeFund, checkFundQueryEvidence } from '../domain/fund-query.ts';
import { holdingAllocation } from '../domain/calculations.ts';
import { fundLinks } from '../panel/trusted-links.ts';
import { disclosedIssuerOverlap, describeIssuerOverlap } from '../domain/portfolio-overlap.ts';
import type { Fund, FundReference } from '../domain/fund';
import type { Input, ByName, Observation } from './tool-handler';

export async function handleGetFunds({ context, plan, agent }: Input, call: ByName['get_funds']): Promise<Observation> {
  const { setWork, rejected, question } = context;
  const { preferences } = plan;
  let answer: string | undefined;
  let transient = false;
  let nextSuggestions: FundReference[] = [];
  let searchDone = false;
  let pending: string | null = null;
  let field: Field | null = null;
  if (
    !Object.keys(call.params).length &&
    /куда\s+(?:мне\s+)?(?:влож|инвест)|как\s+(?:мне\s+)?(?:влож|инвест)/iu.test(question)
  ) {
    {
      field = nextField(preferences);
      answer = pending = nextStep(preferences) || 'Какие фонды вы хотите изучить?';
    }
  } else {
    const broadMoney =
      !call.params.group_name &&
      ['money_rub', 'money_cny'].includes(call.params.group ?? '') &&
      /денежн[а-яё]*\s+рын/iu.test(question) &&
      !/руб|₽|юан|\b(?:RUB|CNY)\b/iu.test(question);
    const evidenceParams = broadMoney
      ? Object.fromEntries(Object.entries(call.params).filter(([key]) => key !== 'group'))
      : call.params;
    checkFundQueryEvidence(evidenceParams, question);
    setWork(describeTool('get_funds'));
    const catalog = await agent.evidence.readCatalog();
    transient = true;
    const group = call.params.group ? GROUPS[call.params.group] : call.params.group_name || null;
    const eligible = catalog.filter((f) => !rejected.has(f.id));
    const searchCatalog = broadMoney
      ? eligible.filter((fund) => [GROUPS.money_rub, GROUPS.money_cny].includes(fund.group ?? ''))
      : eligible;
    const result = queryFunds(searchCatalog, {
      group: broadMoney ? null : group,
      query: call.params.query,
      sort: call.params.sort,
    });
    if (!result.funds.length) {
      const close =
        call.params.query && !call.params.sort
          ? approximateNames(
              searchCatalog.filter((f) => broadMoney || !group || f.group === group),
              call.params.query,
            )
          : [];
      nextSuggestions = close.slice(0, 3);
      answer = close.length
        ? [
            'Точного совпадения нет. Вы имели в виду один из этих фондов?',
            ...nextSuggestions.map((f) => f.name + '\n' + f.url),
          ].join('\n\n')
        : 'По этим условиям совпадений в каталоге нет. Какой критерий можно изменить?';
    } else {
      const sortLabels: Record<string, string> = {
        return_1y_desc: 'доходность за год',
        return_2y_desc: 'доходность за два года',
        return_3y_desc: 'доходность за три года',
        return_4y_desc: 'доходность за четыре года',
        fee_asc: 'фактические расходы',
        nav_desc: 'СЧА',
      };
      const basis =
        result.sort === 'name'
          ? 'Порядок по названию, это не рейтинг.'
          : `Сортировка: ${sortLabels[result.sort]}; учтены ${result.funds.length} из ${result.matched} найденных фондов${result.asOf ? ` с одинаковой датой доходности ${result.asOf}` : ' с доступным показателем'}. Сортировка не означает прогноз или рекомендацию.`;
      const count = result.funds.length;
      const displayed = /(?<![а-яё])(?:все|весь)(?![а-яё])|полный\s+список/iu.test(question)
        ? result.funds
        : result.funds.slice(0, 3);
      const noun = { zero: 'фондов', two: 'фонда', one: 'фонд', few: 'фонда', many: 'фондов', other: 'фонда' }[
        new Intl.PluralRules('ru').select(count)
      ];
      const intro = `Актуальный каталог ФинМаяка${broadMoney ? ', фонды денежного рынка в разных валютах' : group ? `, группа: ${group}` : ''}. Найдено ${count} ${noun}.${displayed.length < count ? ` Для начала показываю ${displayed.length}; остальные можно изучить в каталоге.` : ''} ${basis} Прошлая доходность не гарантирует будущую, стоимость пая может снижаться. Даты СЧА и расходов не подтверждены.\nНе является инвестиционной рекомендацией`;
      answer = [intro, ...displayed.map(describeFund)].join('\n\n');
      nextSuggestions = displayed;
      searchDone = true;
    }
  }
  return { answer, transient, nextSuggestions, searchDone, pending, field };
}
export async function handleGuidance({ context, plan, agent }: Input, call: ByName['guidance']): Promise<Observation> {
  const { awaiting, requestedCount, setWork, requireSite, rejected, question } = context;
  const { preferences, calls } = plan;
  let awaitingConfirmation = false;
  let answer: string | undefined;
  let transient = false;
  let nextSuggestions: FundReference[] = [];
  let nextLinks: string[] = [];
  let pending: string | null = null;
  let field: Field | null = null;
  let catalog: Fund[] | null = null;
  let holdingsMessage: string | null = null;
  const resolvedHoldings: Fund[] = [];
  if (preferences.holdings?.length) {
    setWork(describeTool('get_funds'));
    catalog = await agent.evidence.readCatalog();
    for (const holding of preferences.holdings) {
      const resolution = resolveDetailsFund(catalog, holding.query);
      if (!resolution.fund) {
        holdingsMessage = `Для имеющегося фонда «${holding.query}» нужно уточнение. ${resolution.message}`;
        break;
      }
      if (resolvedHoldings.some((f) => f.id === resolution.fund.id)) {
        holdingsMessage = 'Уточните вложения: два названия указывают на один фонд.';
        break;
      }
      resolvedHoldings.push(resolution.fund);
    }
  }
  if (holdingsMessage) {
    answer = holdingsMessage;
    transient = true;
  } else {
    const route = routeCategories(preferences);
    if (route.status === 'explore' && route.groups.length === 1) {
      setWork(describeTool('get_funds'));
      catalog ||= await agent.evidence.readCatalog();
    }
    const guidance = describeGuidance(
      preferences,
      (catalog || []).filter((f) => !rejected.has(f.id)),
      null,
      requestedCount,
    );
    answer = guidance.text;
    if (guidance.route.status === 'clarify' && !preferences.holdings?.length && calls.length === 1) {
      field = nextField(preferences);
      pending = guidance.route.question;
      answer = pending;
    } else if (route.status === 'explore' && route.groups.length > 1) {
      field = 'group';
      pending = questions.group;
      const menu = route.groups.map((name, i) => `${i + 1}. ${name}`).join('\n');
      answer =
        awaiting === 'group' && /зациклил|конкретные фонды/iu.test(question)
          ? (/зациклил/iu.test(question) ? 'Извините за повтор. ' : 'Чтобы показать названия фондов, нужна группа. ') +
            `Пришлите одну цифру из списка выше. Например, «1» означает «${route.groups[0]}».`
          : awaiting === 'group'
            ? `Покажу конкретные фонды по алфавиту. Общего топа нет. Выберите номер группы из списка выше (1–${route.groups.length}).`
            : `Убыток может превысить допустимый для вас уровень. Доступ к деньгам в нужный срок не гарантирован.\n\n${menu}\n\n${pending}`;
    } else if (guidance.funds.length && !preferences.holdings?.length) {
      answer = [
        'Примеры по алфавиту, не рейтинг. Убыток может превысить допустимый уровень. Проверьте расходы и условия выхода.',
        ...guidance.funds.map(describeFund),
        'Не является инвестиционной рекомендацией',
      ].join('\n\n');
    }
    nextSuggestions = guidance.funds;
    const portfolioIdea = portfolioGuidance(resolvedHoldings, preferences);
    if (portfolioIdea) {
      answer += `\n\n${portfolioIdea}`;
      nextLinks.push(...fundLinks(resolvedHoldings), 'https://finmayak.com/groups');
    }
    if (preferences.holdings?.length) {
      const allocation = holdingAllocation(preferences.holdings);
      if (allocation.total !== null) {
        const fmt = (number: number) => number.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
        answer += `\n\nСообщённые вложения: ${fmt(allocation.total)} ${allocation.currency}. ${allocation.rows.map((row) => `${row.name}: ${fmt(row.amount)} ${allocation.currency} (${fmt(row.percent)}%)`).join('; ')}. Округление долей — до двух знаков. ${allocation.limitation}`;
      } else {
        const rows = allocation.rows
          .map(
            (row) =>
              `${row.name}: ${row.amount == null ? 'сумма неизвестна' : `${row.amount.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${row.currency || '(валюта неизвестна)'}`}`,
          )
          .join('; ');
        answer += `\n\nСообщённые вложения: ${rows}. ${allocation.limitation} Это не данные брокерского счёта.`;
      }
    }
    if (resolvedHoldings.length >= 2 && call.holdingsChanged) {
      setWork(describeTool('get_fund_details'));
      try {
        const details = await readSite(async (context) => {
          const rows = [];
          for (const fund of resolvedHoldings) rows.push(await agent.evidence.details({ ...context, id: fund.id }));
          return rows;
        });
        answer += `\n\n${describeIssuerOverlap(disclosedIssuerOverlap(details))}`;
        nextSuggestions = [
          ...new Map([...nextSuggestions, ...resolvedHoldings].map((fund) => [fund.id, fund])).values(),
        ];
        transient = true;
      } catch {
        await requireSite();
        answer += '\n\nНе удалось получить свежие составы фондов, поэтому пересечения не проверены.';
      }
    }
    transient = Boolean(catalog);
    if (
      guidance.comparable &&
      preferences.risk === 'accept' &&
      !preferences.hard_loss_limit &&
      compareFunds(
        (catalog || []).filter((f) => !rejected.has(f.id)),
        route.groups[0],
      ).funds.length >= 2
    ) {
      awaitingConfirmation = true;
      answer +=
        '\n\nЕсли хотите сравнить несколько фондов этой группы на общую дату, ответьте «да». Можно вместо этого задать другой вопрос.';
    }
  }
  return { awaitingConfirmation, answer, transient, nextSuggestions, nextLinks, pending, field };
}
