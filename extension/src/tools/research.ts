import { action } from './local-tools.ts';
import { fetchFundGroups } from './groups-tool.ts';
import { explainFundTerm } from './education-tool.ts';

export const researchTool = action(
  'research_site',
  'Лидеры по притоку, потоки рынка за 1, 3 или 12 месяцев, концентрация УК, карта доходностей, статистика конкретной группы, поиск по справке или методологии ФинМаяка.',
);
const origin = 'https://finmayak.com';
const fail = () => {
  throw new Error('Не удалось подтвердить формат, период или охват данных ФинМаяка.');
};
const fmt = (n) =>
  n === null ? 'нет данных' : Number.isFinite(n) ? n.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) : fail();
const label = (s) => (typeof s === 'string' && s.trim() && s.length <= 250 && !/[<>\n]|https?:/i.test(s) ? s : fail());
function date(d) {
  if (!/^\d{4}-\d\d-\d\d$/.test(d) || !Number.isFinite(Date.parse(d)) || new Date(d).toISOString().slice(0, 10) !== d)
    fail();
  return d;
}
function list(rows, format) {
  if (!Array.isArray(rows)) fail();
  if (!rows.length) return 'Нет данных.';
  return (
    `Первые ${Math.min(5, rows.length)} из ${rows.length} строк раздела (охват ограничен).\n` +
    rows.slice(0, 5).map(format).join('\n')
  );
}
async function page(ctx, path, component) {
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
  let data;
  try {
    data = JSON.parse(doc.querySelector('script[data-page]').textContent);
  } catch {
    fail();
  }
  if (data.component !== component || !data.props || data.props.unavailable) fail();
  return data.props;
}
export function marketRows(p, topic, n) {
  const d = date(p.asOf);
  if (topic === 'concentration') {
    const { top5Share: five, top10Share: ten } = p.concentration || {};
    if (![five, ten].every((v) => Number.isFinite(v) && v >= 0 && v <= 100) || five > ten) fail();
    return `Доля СЧА рынка у крупнейших УК на ${d}. Топ-5 — ${fmt(five)}%, топ-10 — ${fmt(ten)}%.`;
  }
  if (topic === 'flows') {
    if (![1, 3, 12].includes(n) || p.flows?.months?.at(-1) !== d.slice(0, 7)) fail();
    return (
      `Чистые потоки по группам за ${n} мес. по ${d}, млрд ₽. ` +
      list(p.flows.table, (r) => label(r.label) + ' — ' + fmt(r['m' + n]))
    );
  }
  const h = p.returnsHeatmap;
  if (
    topic !== 'map' ||
    !Array.isArray(h?.rows) ||
    !Array.isArray(h?.years) ||
    !h.years.includes(n) ||
    h.lastMonth !== d.slice(0, 7)
  )
    fail();
  return (
    `Карта доходностей классов за ${n}, % (данные по ${d}). ` +
    list(
      h.rows.filter((r) => r.level === 'class'),
      (r) => {
        if (!Array.isArray(r.cells) || r.cells.length !== h.years.length) fail();
        return label(r.label) + ' — ' + fmt(r.cells[h.years.indexOf(n)]);
      },
    )
  );
}
export function leaders(p, n, klass) {
  if (
    ![1, 12].includes(n) ||
    !['all', 'bond', 'equity', 'mm'].includes(klass) ||
    p.card?.key !== 'flows' ||
    p.card.unit !== 'rub' ||
    p.period !== n + 'm' ||
    p.pole !== 'top' ||
    p.klass !== klass ||
    !Array.isArray(p.rows)
  )
    fail();
  if (p.rows.some((r, i) => !Number.isFinite(r.value) || (i && r.value > p.rows[i - 1].value))) fail();
  return (
    `Приток за ${n} мес. по ${date(p.as_of)}, ₽. Выборка сайта — ${p.rows.length} строк. ` +
    list(
      p.rows.filter((r) => r.value > 0),
      (r) => label(r.name) + ' — ' + fmt(r.value),
    ) +
    ' Доля в потоке рынка неизвестна без независимого сопоставимого итога.'
  );
}
export function groupReport(p, slug) {
  const s = p.stats;
  if (
    p.group?.slug !== slug ||
    !Number.isSafeInteger(s?.total) ||
    !Number.isSafeInteger(s.rated) ||
    s.rated < 0 ||
    s.rated > s.total
  )
    fail();
  const ter = p.rankings?.lists?.find((x) => x.key === 'ter' && x.unit === 'pct');
  if (
    ter &&
    (!Array.isArray(ter.rows) ||
      ter.rows.length > s.total ||
      ter.rows.some((r, i) => !Number.isFinite(r.value) || r.value < 0 || (i && r.value < ter.rows[i - 1].value)))
  )
    fail();
  return (
    `${label(p.group.title)}. На ${date(s.ratingAsOf)} фондов ${s.total}, с рейтингом ${s.rated}. ` +
    (ter
      ? `Самые низкие фактические расходы за 12 месяцев по ${date(ter.asOf)}, % средней СЧА. ` +
        list(ter.rows, (r) => label(r.name) + ' — ' + fmt(r.value))
      : 'Список расходов недоступен.')
  );
}
const result = (answer, path) => ({
  answer: answer + '\nИсточник: ' + origin + path + '\nНе является инвестиционной рекомендацией',
  links: [origin + path],
});

// Из внешнего текста не строим ни ответ, ни адрес. Проверяем наличие
// подходящей статьи из локального словаря или опорных данных методологии.
export function helpReport(q, p) {
  if (/рейтинг|зв[её]зд|mrar/.test(q)) {
    if (
      !Array.isArray(p.faq) ||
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
  if (!Array.isArray(p.articles)) fail();
  for (const topic of ['fees', 'returns', 'risk', 'payouts', 'pif', 'unit', 'nav']) {
    let answer;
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

export async function research(ctx, question) {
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
