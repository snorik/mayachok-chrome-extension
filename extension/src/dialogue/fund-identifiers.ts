// Проверяем, что ссылки модели не противоречат дословно указанным идентификаторам.
export function isIdentifier(value: string) {
  const latin = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  return (
    value.length >= 2 &&
    value.length <= 12 &&
    latin.includes(value[0]) &&
    Array.from(value).every((ch) => (latin + '0123456789').includes(ch))
  );
}

export function quotedNames(text: string) {
  const names: string[] = [];
  for (let i = 0; i < text.length; i++) {
    const closing = text[i] === '«' ? '»' : text[i] === '"' ? '"' : null;
    if (!closing) continue;
    const end = text.indexOf(closing, i + 1);
    if (end < 0) break;
    const name = text.slice(i + 1, end).trim();
    if (name) names.push(name);
    i = end;
  }
  return names;
}

const segmenter = new Intl.Segmenter('ru', { granularity: 'word' });
export function fundWords(value: string) {
  return Array.from(segmenter.segment(value))
    .filter((s) => s.isWordLike)
    .map((s) => s.segment);
}
