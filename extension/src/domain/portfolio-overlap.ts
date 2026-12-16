import type { FundDetails } from '../browser/fund-details';
// Сопоставляем только одинаковые раскрытые имена эмитентов, а не выпуски ценных бумаг.
const keyOf = (value: unknown) =>
  String(value ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase('ru')
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim();
const isIssuer = (value: string | null): value is string => /общество|компани|банк|министерств/i.test(value ?? '');

export function disclosedIssuerOverlap(details: FundDetails[]) {
  if (!Array.isArray(details) || details.length < 2) throw new TypeError('Для сопоставления нужны хотя бы два фонда');
  const seen = new Set<number>();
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
  type Position = Pick<FundDetails['holdings']['positions'][number], 'type' | 'weightPercent'>;
  const issuers = new Map<string, { name: string; funds: Map<number, Position[]> }>();
  for (const fund of funds)
    for (const position of fund.positions) {
      if (!isIssuer(position.legalName) || !/акци|облигац|ценн[а-яё]*\s+бумаг/i.test(position.type ?? '')) continue;
      const key = keyOf(position.legalName);
      let issuer = issuers.get(key);
      if (!issuer) {
        issuer = { name: position.legalName, funds: new Map<number, Position[]>() };
        issuers.set(key, issuer);
      }
      const positions = issuer.funds.get(fund.id) ?? [];
      positions.push({ type: position.type, weightPercent: position.weightPercent });
      issuer.funds.set(fund.id, positions);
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

export function describeIssuerOverlap(result: ReturnType<typeof disclosedIssuerOverlap>) {
  const pct = (value: number | null) =>
    value == null ? 'неизвестно' : `${value.toLocaleString('ru-RU', { maximumFractionDigits: 2 })}%`;
  const byId = new Map<number, { name: string }>(result.funds.map((f) => [f.id, f]));
  const coverage = result.funds
    .map((f) => `${f.name}: состав на ${f.asOf || 'неизвестную дату'}, раскрыто ${pct(f.coveragePercent)}; ${f.source}`)
    .join('\n');
  const matches = result.overlaps.length
    ? result.overlaps
        .map(
          (item) =>
            `${item.name}: ${item.funds.map((f) => `${byId.get(f.id)!.name} (${f.positions.map((p) => `${p.type || 'тип неизвестен'}: ${pct(p.weightPercent)}`).join(', ')})`).join('; ')}.`,
        )
        .join('\n')
    : 'Среди распознанных названий организаций совпадений не найдено.';
  return `Сопоставление раскрытых составов:\n${coverage}\n${matches}\n${result.limitation}`;
}
