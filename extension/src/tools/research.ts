import { knowledgeReport } from './knowledge';
import type { SiteRequest } from '../browser/site-operation';
import { isRecord, isUnknownArray, isStringArray } from '../validation';
import { action } from './local-tools.ts';
import { fetchFundGroups } from './groups-tool.ts';
import { explainFundTerm } from './education-tool.ts';

export const researchTool = action(
  'research_site',
  'Лидеры по притоку, потоки рынка за 1, 3 или 12 месяцев, концентрация УК, карта доходностей, статистика конкретной группы, поиск по справке или методологии ФинМаяка.',
);
const origin = 'https://finmayak.com';
function fail(): never {
  throw new Error('Не удалось подтвердить формат, период или охват данных ФинМаяка.');
}
const fmt = (n: unknown) =>
  n === null
    ? 'нет данных'
    : typeof n === 'number' && Number.isFinite(n)
      ? n.toLocaleString('ru-RU', { maximumFractionDigits: 2 })
      : fail();
const label = (s: unknown) =>
  typeof s === 'string' && s.trim() && s.length <= 250 && !/[<>\n]|https?:/i.test(s) ? s : fail();
function date(d: unknown) {
  if (typeof d !== 'string') fail();
  if (!/^\d{4}-\d\d-\d\d$/.test(d) || !Number.isFinite(Date.parse(d)) || new Date(d).toISOString().slice(0, 10) !== d)
    fail();
  return d;
}
function list<T>(rows: T[], format: (row: T) => string) {
  if (!Array.isArray(rows)) fail();
  if (!rows.length) return 'Нет данных.';
  return (
    `Первые ${Math.min(5, rows.length)} из ${rows.length} строк раздела (охват ограничен).\n` +
    rows.slice(0, 5).map(format).join('\n')
  );
}
type PageComponent = 'market/index' | 'leaders/show' | 'groups/show' | 'methodology' | 'learn/index';
type Props = Record<string, unknown>;
function records(value: unknown): value is Props[] {
  return isUnknownArray(value) && value.every(isRecord);
}
function rankedFunds(value: unknown): value is { name: string; value: number }[] {
  return (
    records(value) &&
    value.every((row) => typeof row.name === 'string' && typeof row.value === 'number' && Number.isFinite(row.value))
  );
}
async function page(ctx: SiteRequest, path: string, component: PageComponent) {
  await ctx.ensureSite();
  const response = await (ctx.fetchPage || fetch)(origin + path, {
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal: ctx.signal,
  });
  if (!response.ok || response.url !== origin + path) fail();
  const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
  await ctx.ensureSite();
  if (ctx.signal?.aborted) fail();
  let data: unknown;
  try {
    data = JSON.parse(doc.querySelector('script[data-page]')?.textContent || '');
  } catch {
    fail();
  }
  if (!isRecord(data) || data.component !== component || !isRecord(data.props) || data.props.unavailable) fail();
  // Поля конкретной страницы проверяются в соответствующем отчёте.
  return data.props;
}
export function marketRows(p: Props, topic: string, n: number) {
  const d = date(p.asOf);
  if (topic === 'concentration') {
    if (!isRecord(p.concentration)) fail();
    const { top5Share: five, top10Share: ten } = p.concentration;
    if (
      typeof five !== 'number' ||
      typeof ten !== 'number' ||
      ![five, ten].every((v) => Number.isFinite(v) && v >= 0 && v <= 100) ||
      five > ten
    )
      fail();
    return `Доля СЧА рынка у крупнейших УК на ${d}. Топ-5 — ${fmt(five)}%, топ-10 — ${fmt(ten)}%.`;
  }
  if (topic === 'flows') {
    if (
      ![1, 3, 12].includes(n) ||
      !isRecord(p.flows) ||
      !records(p.flows.table) ||
      !isStringArray(p.flows.months) ||
      p.flows.months.at(-1) !== d.slice(0, 7)
    )
      fail();
    return (
      `Чистые потоки по группам за ${n} мес. по ${d}, млрд ₽. ` +
      list(p.flows.table, (r) => label(r.label) + ' — ' + fmt(r[`m${n}`]))
    );
  }
  const h = p.returnsHeatmap;
  if (
    topic !== 'map' ||
    !isRecord(h) ||
    !records(h.rows) ||
    !isUnknownArray(h.years) ||
    !h.years.includes(n) ||
    h.lastMonth !== d.slice(0, 7)
  )
    fail();
  const years = h.years;
  return (
    `Карта доходностей классов за ${n}, % (данные по ${d}). ` +
    list(
      h.rows.filter((r) => r.level === 'class'),
      (r) => {
        if (!isUnknownArray(r.cells) || r.cells.length !== years.length) fail();
        return label(r.label) + ' — ' + fmt(r.cells[years.indexOf(n)]);
      },
    )
  );
}
export function leaders(p: Props, n: number, klass: string) {
  if (
    ![1, 12].includes(n) ||
    !['all', 'bond', 'equity', 'mm'].includes(klass) ||
    !isRecord(p.card) ||
    p.card.key !== 'flows' ||
    p.card.unit !== 'rub' ||
    p.period !== n + 'm' ||
    p.pole !== 'top' ||
    p.klass !== klass ||
    !rankedFunds(p.rows)
  )
    fail();
  if (p.rows.some((r, i, rows) => i > 0 && r.value > rows[i - 1].value)) fail();
  return (
    `Приток за ${n} мес. по ${date(p.as_of)}, ₽. Выборка сайта — ${p.rows.length} строк. ` +
    list(
      p.rows.filter((r) => r.value > 0),
      (r) => label(r.name) + ' — ' + fmt(r.value),
    ) +
    ' Доля в потоке рынка неизвестна без независимого сопоставимого итога.'
  );
}
export function groupReport(p: Props, slug: string) {
  const s = p.stats;
  if (
    !isRecord(p.group) ||
    p.group.slug !== slug ||
    !isRecord(s) ||
    typeof s.total !== 'number' ||
    typeof s.rated !== 'number' ||
    !Number.isSafeInteger(s.total) ||
    !Number.isSafeInteger(s.rated) ||
    s.rated < 0 ||
    s.rated > s.total
  )
    fail();
  if (p.rankings != null && !isRecord(p.rankings)) fail();
  const lists = p.rankings?.lists;
  if (lists != null && !records(lists)) fail();
  const ter = lists?.find((x) => x.key === 'ter' && x.unit === 'pct');
  const intro = `${label(p.group.title)}. На ${date(s.ratingAsOf)} фондов ${s.total}, с рейтингом ${s.rated}. `;
  if (!ter) return intro + 'Список расходов недоступен.';
  if (
    !rankedFunds(ter.rows) ||
    ter.rows.length > s.total ||
    ter.rows.some((r, i, rows) => r.value < 0 || (i > 0 && r.value < rows[i - 1].value))
  )
    fail();
  return (
    intro +
    `Самые низкие фактические расходы за 12 месяцев по ${date(ter.asOf)}, % средней СЧА. ` +
    list(ter.rows, (r) => label(r.name) + ' — ' + fmt(r.value))
  );
}
const result = (answer: string, path: string) => ({
  answer: answer + '\nИсточник: ' + origin + path + '\nНе является инвестиционной рекомендацией',
  links: [origin + path],
});

// Из внешнего текста не строим ни ответ, ни адрес. Проверяем наличие
// подходящей статьи из локального словаря или опорных данных методологии.
export function helpReport(q: string, p: Props) {
  if (/рейтинг|зв[её]зд|mrar/.test(q)) {
    if (
      !records(p.faq) ||
      !p.faq.some(
        (x) =>
          x?.anchor === 'formula-mrar' &&
          typeof x.answer === 'string' &&
          /RUONIA/.test(x.answer) &&
          /риск/.test(x.answer),
      )
    )
      fail();
    return result(
      'По методологии ФинМаяка месячные результаты сопоставляют с RUONIA и учитывают риск. Места в группе взвешивают по доступным периодам и переводят итог в звёзды. Пояснение Маячка — это не прогноз.',
      '/methodology',
    );
  }
  if (!records(p.articles)) fail();
  for (const topic of ['fees', 'returns', 'risk', 'payouts', 'pif', 'unit', 'nav']) {
    let answer: string;
    try {
      answer = explainFundTerm({ topic }, 'Объясни ' + q);
    } catch {
      continue;
    }
    const url = answer.match(/https:\/\/finmayak\.com\/learn\/[a-z0-9-]+/u)?.[0];
    if (url && p.articles.some((a) => typeof a?.slug === 'string' && origin + '/learn/' + a.slug === url))
      return { answer, links: [url] };
  }
  return result('В проверенных материалах подходящая тема не найдена.', '/learn');
}

export async function research(ctx: SiteRequest, question: string) {
  const q = question.toLowerCase();
  if (/справк|методолог|как.*рейтинг/.test(q)) {
    return helpReport(
      q,
      /рейтинг|зв[её]зд|mrar/.test(q)
        ? await page(ctx, '/methodology', 'methodology')
        : await page(ctx, '/learn', 'learn/index'),
    );
  }
  if (/статистик.*групп|рейтинг.*групп/.test(q)) {
    const groups = await fetchFundGroups(ctx);
    const matches = groups.categories
      .flatMap((c) => c.children)
      .filter((x) => x.url && q.includes(x.title.toLowerCase()));
    if (matches.length !== 1) throw new Error('Назовите одну группу точно как на странице групп ФинМаяка.');
    const path = '/groups/' + matches[0].slug;
    return result(groupReport(await page(ctx, path, 'groups/show'), matches[0].slug), path);
  }
  if (/карт.*доходност|концентрац/.test(q)) {
    const p = await page(ctx, '/market', 'market/index');
    if (typeof p.asOf !== 'string') fail();
    return result(
      marketRows(
        p,
        /концентрац/.test(q) ? 'concentration' : 'map',
        Number(q.match(/\b20\d\d\b/)?.[0] || p.asOf.slice(0, 4)),
      ),
      '/market',
    );
  }
  if (!/поток|приток|отток/.test(q)) throw new Error('Уточните раздел рынка.');
  const period = q.match(/за (1|3|12) мес|за (месяц|год)/);
  if (!period || /за месяц[а-я]|за год[а-я]|отток/.test(q))
    throw new Error('Уточните период чистого потока или притока. Отдельная выборка оттока не подтверждена.');
  const n = Number(period[1] || (period[2] === 'год' ? 12 : 1));
  if (/лид|топ|крупнейш/.test(q)) {
    if (n === 3) throw new Error('Лидеры доступны за месяц или год.');
    const [klass, title] = /облигац/.test(q)
      ? ['bond', 'Облигации']
      : /акци/.test(q)
        ? ['equity', 'Акции']
        : /денежн/.test(q)
          ? ['mm', 'Денежный рынок']
          : ['all', 'Все классы'];
    const path = '/leaders/flows?period=' + n + 'm&class=' + klass;
    return result(title + '. ' + leaders(await page(ctx, path, 'leaders/show'), n, klass), '/leaders/flows');
  }
  return result(marketRows(await page(ctx, '/market', 'market/index'), 'flows', n), '/market');
}

export async function searchKnowledge(ctx: SiteRequest, question: string) {
  return knowledgeReport(question, await page(ctx, '/learn', 'learn/index'));
}
