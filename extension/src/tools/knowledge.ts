import { isRecord } from '../validation';

const base = 'https://finmayak.com/learn';
export const articleUrls = [
  'pif-i-bpif',
  'kak-sravnivat-fondy',
  'dohodnost',
  'vyplaty',
  'raskhody',
  'rejting',
  'fondy-obligaciy',
  'fondy-denezhnogo-rynka',
  'fondy-zolota',
].map((slug) => base + '/' + slug);

function excerpt(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= 900 &&
    !/[<>\p{Cc}\p{Cf}]|https?:|www\./iu.test(value)
  );
}

const stop = new Set(
  'устроены устроен найти найди покажи расскажи статью статьи материал материалы справку справке базе знаний финмаяка финмаяк такое фонд фонды фонда фондов фондах фонде меня можно нужно какие есть про как что чем для это мне'.split(
    ' ',
  ),
);
function terms(text: string) {
  return (
    text
      .toLowerCase()
      .replaceAll('ё', 'е')
      .match(/[а-яa-z]{3,}/gu) ?? []
  )
    .filter((word) => !stop.has(word))
    .map((word) => word.slice(0, 6));
}

export function knowledgeReport(question: string, data: Record<string, unknown>) {
  const articles = new Map<string, string>();
  const docs: { url: string; title: string; text: string; words: string[] }[] = [];
  function add(url: string, title: string, text: string) {
    docs.push({ url, title, text, words: [...terms(title), ...terms(title), ...terms(text)] });
  }
  if (Array.isArray(data.articles))
    for (const item of data.articles.slice(0, 100)) {
      if (!isRecord(item) || typeof item.slug !== 'string' || !excerpt(item.title) || !excerpt(item.description))
        continue;
      const url = base + '/' + item.slug;
      if (!articleUrls.includes(url)) continue;
      articles.set(item.slug, url);
      add(url, item.title, item.description);
    }
  if (!articles.size) throw new Error('Уточните запрос. Не удалось проверить базу знаний ФинМаяка.');
  if (Array.isArray(data.faq))
    for (const item of data.faq.slice(0, 300)) {
      if (!isRecord(item) || typeof item.articleSlug !== 'string' || !excerpt(item.question) || !excerpt(item.answer))
        continue;
      const url = articles.get(item.articleSlug);
      if (url) add(url, item.question, item.answer);
    }
  // BM25 по фрагментам текущего раздела. Запрос не покидает устройство.
  const average = docs.reduce((sum, d) => sum + d.words.length, 0) / docs.length || 1;
  const scores = docs.map(() => 0);
  for (const term of new Set(terms(question))) {
    const counts = docs.map((d) => d.words.filter((word) => word === term).length);
    const df = counts.filter(Boolean).length;
    const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
    counts.forEach((tf, i) => {
      scores[i] += (idf * tf * 2.2) / (tf + 1.2 * (0.25 + (0.75 * docs[i].words.length) / average));
    });
  }
  const best = scores.indexOf(Math.max(...scores));
  if (!scores[best])
    return { answer: 'В базе знаний нет точного совпадения. Попробуйте уточнить тему.\n' + base, links: [base] };
  const { title, text, url } = docs[best];
  return { excerpt: text, answer: title + '\n\n«' + text + '»\n\nИсточник: ' + url, links: [url] };
}
