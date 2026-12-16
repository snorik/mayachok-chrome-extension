// Сопоставляем только одинаковые раскрытые имена эмитентов, а не выпуски ценных бумаг.
const keyOf = (value) =>
  String(value ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase('ru')
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim();
const isIssuer = (value) => /общество|компани|банк|министерств/i.test(value ?? '');

export function disclosedIssuerOverlap(details) {
  if (!Array.isArray(details) || details.length < 2) throw new TypeError('Для сопоставления нужны хотя бы два фонда');
  const seen = new Set();
  const funds = details.map((d) => {
    if (
      !d ||
      !Number.isSafeInteger(d.id) ||
      d.id < 1 ||
      seen.has(d.id) ||
      d.url !== `https://finmayak.com/funds/${d.id}` ||
      !Array.isArray(d.holdings?.positions)
    )
      throw new TypeError('Нужны проверенные подробности разных фондов');
    seen.add(d.id);
    return {
      id: d.id,
      name: d.name,
      source: d.url,
      asOf: d.holdings.asOf,
      coveragePercent: d.holdings.coveragePercent,
      positions: d.holdings.positions,
    };
  });
  const issuers = new Map();
  for (const fund of funds)
    for (const position of fund.positions) {
      if (!isIssuer(position.legalName) || !/акци|облигац|ценн[а-яё]*\s+бумаг/i.test(position.type ?? '')) continue;
      const key = keyOf(position.legalName);
      if (!issuers.has(key)) issuers.set(key, { name: position.legalName, funds: new Map() });
      const rows = issuers.get(key).funds;
      if (!rows.has(fund.id)) rows.set(fund.id, []);
      rows.get(fund.id).push({ type: position.type, weightPercent: position.weightPercent });
    }
  return {
    funds: funds.map(({ positions, ...rest }) => rest),
    overlaps: [...issuers.values()]
      .filter((item) => item.funds.size >= 2)
      .map((item) => ({ name: item.name, funds: [...item.funds].map(([id, positions]) => ({ id, positions })) })),
    limitation:
      'Сопоставлены только одинаковые имена, распознанные как названия организаций. Совпадение имени эмитента не доказывает совпадение выпуска. Проверена только раскрытая часть составов на указанные даты; отсутствие совпадений не доказывает диверсификацию.',
  };
}

export function describeIssuerOverlap(result) {
  const pct = (value) =>
    value == null ? 'неизвестно' : `${value.toLocaleString('ru-RU', { maximumFractionDigits: 2 })}%`;
  const byId = new Map<number, { name: string }>(result.funds.map((f) => [f.id, f]));
  const coverage = result.funds
    .map((f) => `${f.name}: состав на ${f.asOf || 'неизвестную дату'}, раскрыто ${pct(f.coveragePercent)}; ${f.source}`)
    .join('\n');
  const matches = result.overlaps.length
    ? result.overlaps
        .map(
          (item) =>
            `${item.name}: ${item.funds.map((f) => `${byId.get(f.id).name} (${f.positions.map((p) => `${p.type || 'тип неизвестен'}: ${pct(p.weightPercent)}`).join(', ')})`).join('; ')}.`,
        )
        .join('\n')
    : 'Среди распознанных названий организаций совпадений не найдено.';
  return `Сопоставление раскрытых составов:\n${coverage}\n${matches}\n${result.limitation}`;
}
