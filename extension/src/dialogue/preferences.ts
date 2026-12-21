import type { Schema } from '../llm/types';
import { isRecord } from '../validation';
import { GROUPS } from '../domain/groups.ts';
const enums = {
  goal: ['preserve', 'income', 'growth', 'explore'],
  horizon: ['short', 'medium', 'long'],
  risk_preference: ['low', 'moderate', 'high'],
  risk: ['accept', 'no', 'unknown'],
  group: Object.keys(GROUPS),
  currency: ['RUB', 'CNY', 'USD', 'EUR', 'OTHER'],
  risk_loss_currency: ['RUB', 'CNY', 'USD', 'EUR', 'OTHER'],
  liquidity: ['anytime', 'by_date', 'flexible', 'unknown'],
  income_mode: ['payouts', 'capital_growth', 'unknown'],
};
const ranges = {
  amount: [0.01, 1e15],
  horizon_months: [0.01, 1200],
  horizon_min_months: [0.01, 1200],
  risk_loss_percent: [0, 100],
  risk_loss_amount: [0, 1e15],
};
export interface Holding {
  query: string;
  amount?: number | null;
  currency?: string;
}
export type PreferencePatch = Omit<Preferences, 'holdings'> & {
  holdings?: (Holding & { replace_query?: string; remove?: boolean })[];
};
export type Preferences = Partial<Record<keyof typeof enums, string> & Record<keyof typeof ranges, number>> & {
  hard_loss_limit?: boolean;
  holdings?: Holding[];
};
const isEnum = (key: string): key is keyof typeof enums => Object.hasOwn(enums, key);
const isRange = (key: string): key is keyof typeof ranges => Object.hasOwn(ranges, key);
const flags = ['hard_loss_limit'];
const clean = (v: unknown) => typeof v === 'string' && v.trim() && v.length <= 100 && !/[<>\x00-\x1f\x7f]/.test(v);
export function validPreferenceField(key: string, value: unknown): boolean {
  if (isEnum(key)) return typeof value === 'string' && enums[key].includes(value);
  if (isRange(key))
    return typeof value === 'number' && Number.isFinite(value) && value >= ranges[key][0] && value <= ranges[key][1];
  if (flags.includes(key)) return typeof value === 'boolean';
  if (key === 'holdings')
    return (
      Array.isArray(value) &&
      value.length <= 30 &&
      value.every(
        (h: unknown) =>
          isRecord(h) &&
          clean(h.query) &&
          Object.keys(h).every((k) => ['query', 'amount', 'currency', 'replace_query', 'remove'].includes(k)) &&
          (h.amount == null || h.amount === 0 || validPreferenceField('amount', h.amount)) &&
          (h.currency == null || (typeof h.currency === 'string' && enums.currency.includes(h.currency))) &&
          (h.replace_query == null || clean(h.replace_query)) &&
          (h.remove == null || typeof h.remove === 'boolean'),
      )
    );
  return false;
}
export function validPreferences(value: unknown): Preferences {
  if (!isRecord(value)) return {};
  const fields: PreferencePatch = Object.fromEntries(
    Object.entries(value).filter(([k, v]) => validPreferenceField(k, v)),
  );
  if (!fields.horizon_months || fields.horizon_min_months == null || fields.horizon_min_months >= fields.horizon_months)
    delete fields.horizon_min_months;
  return mergePreferences({}, fields);
}
export function decodePreference(key: string, raw: string) {
  let value: unknown = raw;
  if (isRange(key) || flags.includes(key) || key === 'holdings') {
    try {
      value = JSON.parse(raw);
    } catch {
      throw new Error('Некорректные условия.');
    }
  }
  if (!validPreferenceField(key, value)) throw new Error('Некорректные условия.');
  return value;
}
export function mergePreferences(previous: Preferences, patch: PreferencePatch): Preferences {
  const next = { ...previous, ...patch };
  if (patch.goal && patch.goal !== 'income') delete next.income_mode;
  if (patch.horizon_months != null) {
    if (!Object.hasOwn(patch, 'horizon_min_months')) delete next.horizon_min_months;
    const earliest = next.horizon_min_months ?? patch.horizon_months;
    next.horizon = earliest <= 3 ? 'short' : earliest <= 12 ? 'medium' : 'long';
  } else if (Object.hasOwn(patch, 'horizon') && patch.horizon !== previous.horizon) {
    delete next.horizon_months;
    delete next.horizon_min_months;
  }
  if (patch.risk === 'no' || patch.risk === 'unknown') {
    delete next.risk_loss_percent;
    delete next.risk_loss_amount;
    delete next.risk_loss_currency;
  } else if (Object.hasOwn(patch, 'risk_loss_percent') || Object.hasOwn(patch, 'risk_loss_amount')) {
    if (patch.risk_loss_percent === 0 || patch.risk_loss_amount === 0) {
      next.risk = 'no';
      delete next.risk_loss_percent;
      delete next.risk_loss_amount;
      delete next.risk_loss_currency;
    } else {
      next.risk = 'accept';
      if (!Object.hasOwn(patch, 'risk_loss_percent')) delete next.risk_loss_percent;
      if (!Object.hasOwn(patch, 'risk_loss_amount')) {
        delete next.risk_loss_amount;
        delete next.risk_loss_currency;
      }
    }
  }
  if (patch.holdings?.length) {
    const holdings = new Map<string, Holding>(
      (previous.holdings || []).map((h) => [h.query.toLocaleLowerCase('ru'), h]),
    );
    for (const h of patch.holdings) {
      if (h.replace_query) holdings.delete(h.replace_query.toLocaleLowerCase('ru'));
      const key = h.query.toLocaleLowerCase('ru');
      if (h.remove) {
        holdings.delete(key);
        continue;
      }
      const { replace_query, remove, ...value } = h;
      holdings.set(key, { ...holdings.get(key), ...value });
    }
    next.holdings = [...holdings.values()];
  }
  return next;
}
// Не принимаем числа, отсутствующие в сообщении: модель не назначает сумму и убыток сама.
export function normalizeNumbers(text: string) {
  const words: Record<string, number> = {
    один: 1,
    одна: 1,
    одного: 1,
    два: 2,
    две: 2,
    двух: 2,
    три: 3,
    трёх: 3,
    трех: 3,
    четыре: 4,
    четырёх: 4,
    четырех: 4,
    пять: 5,
    пяти: 5,
    шесть: 6,
    шести: 6,
    семь: 7,
    семи: 7,
    восемь: 8,
    восьми: 8,
    девять: 9,
    девяти: 9,
    одиннадцать: 11,
    одиннадцати: 11,
    десять: 10,
    десяти: 10,
    двенадцать: 12,
    двенадцати: 12,
  };
  return text
    .toLowerCase()
    .replace(/^\s*(?:(?:через|на)\s+)?пар[ау]\s+(лет|месяцев)[.!\s]*$/u, '2 $1')
    .replace(/(?<![а-яё])полгода(?![а-яё])/gu, '6 месяцев')
    .replace(/[а-яё]+/gu, (word) => String(words[word] ?? word));
}

// Распознавание срока и проверка его значения используют один словарь числительных.
export function standaloneHorizon(text: string, awaitingHorizon: boolean) {
  const normalized = normalizeNumbers(text)
    .trim()
    .replace(/[.!?]+$/u, '')
    .trim();
  const duration = normalized.replace(
    /^(?:(?:нет\s*[,—-]?\s*)?срок\s+до|(?:деньги|средства)\s+понадобятся\s+через)\s+/u,
    '',
  );
  if (duration === normalized && !awaitingHorizon) return null;
  const value = duration === normalized ? duration.replace(/^(?:на|через)\s+/u, '') : duration;
  if (!/^(?:год|\d+\s*(?:месяц(?:а|ев)?|мес|года?|лет))$/u.test(value)) return null;
  const [months] = numericEvidence(text, 'months');
  return validPreferenceField('horizon_months', months) ? months : null;
}

// Единица измерения после числа. Исходная цитата модели остаётся без изменений.
function normalizeMoneyUnit(text: string) {
  return (
    text
      .replace(/(\d)\s*т\.?\s*р\.?(?=[\s.,!?;:]|$)/giu, '$1 тыс ₽')
      .replace(/(\d)\s*тыщ(?:а|и|у)?(?=[\s.,!?;:]|$)/giu, '$1 тыс')
      .replace(/(\d)\s*(?:мульон|мильон|лям)(?:а|ов)?(?=[\s.,!?;:]|$)/giu, '$1 млн')
      // «100 к которые…» — сумма, но «100 к концу года» содержит предлог.
      .replace(/(\d)\s+к(?=\s+котор|\s*[,.!?;:]|\s*$)/giu, '$1 тыс')
      .replace(/(\d\s*)р(?=[\s.,!?;:]|$)/giu, '$1₽')
  );
}

export function numericEvidence(text: string, unit: 'all' | 'money' | 'percent' | 'months' = 'all') {
  const normalized = normalizeNumbers(unit === 'money' ? normalizeMoneyUnit(text) : text);
  const values = new Set<number>();
  for (const m of normalized.matchAll(/\d(?:[\d\s\u00a0]*\d)?(?:[.,]\d+)?/g)) {
    const n = Number(m[0].replace(/[\s\u00a0]/g, '').replace(',', '.'));
    const rawAfter = normalized.slice(m.index + m[0].length);
    const after = rawAfter.trimStart();
    const shorthandThousand = /^к(?=\s|руб|₽|[,.!?;:]|$)/u.test(rawAfter) || /^\s+к\s*(?:руб|₽)/u.test(rawAfter);
    const scale = /^(?:тыс|тысяч)/u.test(after) || shorthandThousand ? 1000 : /^(млн|миллион)/.test(after) ? 1e6 : 1;
    if (unit === 'months') {
      if (/^(месяц|мес\.?)/.test(after)) values.add(n);
      else if (/^(год|года|лет)/.test(after)) values.add(n * 12);
    } else if (unit === 'money') {
      if (scale > 1 || /^(руб|₽|юан|доллар|евро|RUB|CNY|USD|EUR)/i.test(after)) values.add(n * scale);
    } else if (unit === 'percent') {
      if (/^(%|процент)/.test(after)) values.add(n);
    } else {
      values.add(n);
      values.add(n * scale);
      if (/^(год|года|лет)/.test(after)) values.add(n * 12);
      if (/^(недел)/.test(after)) values.add((n * 7) / 30);
    }
  }
  if (unit === 'all' && /(?<![а-яё])год(?![а-яё])/u.test(normalized)) values.add(12);
  if (unit === 'months' && /^\s*год[.!\s]*$|(?<![а-яё\d])(?:на|за|через)\s+год(?![а-яё])/u.test(normalized))
    values.add(12);
  return values;
}

// «Падение на 10%» в сообщённых условиях означает снижение; падение ставок
// или другого названного показателя само по себе не подтверждает риск портфеля.
export function hasLossEvidence(text: string) {
  return (
    /убыт|потер|снижен|просад|риск/iu.test(text) ||
    /падени[еяю]\s+(?:на\s+)?\d+(?:[.,]\d+)?\s*(?:%|процент)/iu.test(text)
  );
}
function readHorizonRange(text: string) {
  const range =
    /(?:от\s+)?(\d+(?:[.,]\d+)?)\s*(?:[-–—]|до)\s*(\d+(?:[.,]\d+)?)\s*(месяц[аев]*|мес\.?|лет|год(?:а)?)/iu.exec(text);

  if (range) {
    const factor = /^(год|лет)/iu.test(range[3]) ? 12 : 1;
    const min = Number(range[1].replace(',', '.')) * factor;
    const max = Number(range[2].replace(',', '.')) * factor;
    if (validPreferenceField('horizon_min_months', min) && validPreferenceField('horizon_months', max) && min < max)
      return { min, max, raw: range[0] };
  }
  return null;
}

const currencyWords: Record<string, RegExp> = {
  RUB: /руб|₽|\brub\b/i,
  CNY: /юан|\bcny\b/i,
  USD: /доллар|\busd\b|\$/i,
  EUR: /евро|\beur\b|€/i,
  OTHER: /валют|друг|франк|фунт|иен|йен|тенге|дирхам|\b(chf|gbp|jpy|kzt|aed)\b/i,
};
export function currencyEvidence(input: string) {
  const text = normalizeMoneyUnit(input);
  return Object.keys(currencyWords).filter((key) => key !== 'OTHER' && currencyWords[key].test(text));
}

const explicitGoal: Record<string, RegExp> = {
  preserve: /сохран|сбереч|сбережени|не\s+потерять\s+(?:деньг|капитал)/iu,
  income:
    /(?:хочу|нужен|нужна|нужны|цель|получать|получение)[\s\S]{0,40}(?:доход|выплат|поступлен)|(?:доход|выплат)[\s\S]{0,30}(?:нужен|нужна|нужны|получать)/iu,
  growth:
    /^(?:я\s+)?хочу\s+(?:много|больше)\s+денег[.!\s]*$|(?:хочу|нужен|нужна|цель|стремлюсь)[\s\S]{0,40}(?:рост|растить|выраст|увелич|приумнож)|(?:растить|приумножить)\s+(?:капитал|деньг)/iu,
  explore: /изуч|разобрат|познаком|узнать|ознаком/iu,
};

export function hasGoalEvidence(goal: string, text: string) {
  return Object.hasOwn(explicitGoal, goal) && explicitGoal[goal].test(text);
}

export function checkPreferenceEvidence(
  patch: PreferencePatch,
  text: string,
  previous: Preferences = {},
  awaiting: Field | null = null,
) {
  text = normalizeMoneyUnit(text);
  const lossReply =
    (awaiting === 'risk' || (awaiting === 'risk_loss_currency' && previous.risk_loss_amount != null)) &&
    /^\d[\d ]*(?:[.,]\d+)?\s*(?:%|процент(?:а|ов)?|руб(?:лей|ля|ль)?|₽)$/iu.test(text.trim());
  // Границы извлекаются только из явно указанного диапазона, а не угадываются моделью.
  const horizonRange = readHorizonRange(text);
  if (Object.hasOwn(patch, 'horizon_min_months')) throw new Error('Границы срока должны подтверждаться сообщением.');
  if (horizonRange && patch.horizon_months != null) {
    if (![horizonRange.min, horizonRange.max].includes(patch.horizon_months))
      throw new Error('Уточните диапазон срока: нельзя заменить его неподтверждённым числом.');
    patch = { ...patch, horizon_months: horizonRange.max, horizon_min_months: horizonRange.min };
  }
  const explicitGroups: Record<string, RegExp> = {
    money_rub: /денежн.*(?:руб|rub)|(?:руб|rub).*денежн/i,
    money_cny: /денежн.*(?:юан|cny)|(?:юан|cny).*денежн/i,
    government_bonds: /гособлиг|государствен.*облиг/i,
    mixed_government_corporate: /гос.*корп|корп.*гос/i,
    corporate_floating: /плавающ|флоутер|флоатер/i,
    corporate_fixed: /фиксирован.*купон/i,
    corporate_lower_grade: /ниже.*аа|низк.*кредит/i,
    foreign_bonds: /валютн.*облиг|облиг.*(иностран|валют)/i,
    stocks_growth: /акци.*(рост|смешан)|крупн.*(рост|смешан)/i,
    stocks_value: /стоимост/i,
    stocks_mid: /средн.*(капитал|компан)/i,
    stocks_small: /мал.*(капитал|компан)/i,
    mixed_conservative: /смешан.*консерватив|консерватив.*смешан/i,
    mixed_moderate: /смешан.*умерен|умерен.*смешан/i,
    mixed_aggressive: /смешан.*агрессив|агрессив.*смешан/i,
    metals: /золот|драгметал|товарн/i,
  };
  if (
    patch.group &&
    patch.group !== previous.group &&
    GROUPS[patch.group as keyof typeof GROUPS].toLowerCase() !== text.trim().toLowerCase() &&
    !explicitGroups[patch.group].test(text)
  )
    throw new Error('Уточните явно названную группу: её нельзя выбирать только из суммы или процента риска.');
  if (patch.goal && patch.goal !== previous.goal && !hasGoalEvidence(patch.goal, text))
    throw new Error('Уточните цель: её нельзя определять только по сумме или сроку.');
  const explicitLiquidity: Record<string, RegExp> = {
    anytime:
      /(?:доступ|снять|забрать|вывести|понадоб|нужн)[\s\S]{0,40}(?:любой\s+момент|в\s+любо[ей]|внезап|срочн)|(?:любой\s+момент|в\s+любо[ей])[\s\S]{0,40}(?:доступ|снять|забрать|вывести|деньг)/iu,
    by_date:
      /(?:доступ|снять|забрать|вывести|понадоб|нужн)[\s\S]{0,40}(?:к\s+(?:указанн[а-яё]*\s+)?дат|через|к\s+срок|к\s+концу)|(?:к\s+(?:указанн[а-яё]*\s+)?дат|к\s+срок|к\s+концу)[\s\S]{0,40}(?:доступ|снять|забрать|вывести|деньг)/iu,
    flexible: /(?:могу|готов)[\s\S]{0,35}(?:подожд|отлож|не\s+снимать)|(?:срок|выход)[\s\S]{0,20}(?:гибк|не\s+важ)/iu,
    unknown: /не\s+знаю|не\s+уверен|пока\s+не\s+решил/iu,
  };
  if (patch.liquidity && patch.liquidity !== previous.liquidity && !explicitLiquidity[patch.liquidity]?.test(text))
    throw new Error('Уточните, когда потребуется доступ к деньгам.');
  const explicitIncome: Record<string, RegExp> = {
    payouts: /выплат|получать\s+(?:деньги|доход|проценты)/iu,
    capital_growth: /рост\s+(?:стоимости|пая|капитала)|реинвест/iu,
    unknown: /не\s+знаю|не\s+уверен|пока\s+не\s+решил/iu,
  };
  if (patch.income_mode && patch.income_mode !== previous.income_mode && !explicitIncome[patch.income_mode]?.test(text))
    throw new Error('Уточните, нужны ли выплаты или рост стоимости пая.');
  if (patch.horizon && patch.horizon !== previous.horizon) {
    const earliest = patch.horizon_min_months ?? patch.horizon_months;
    const derived = earliest == null ? null : earliest <= 3 ? 'short' : earliest <= 12 ? 'medium' : 'long';
    const explicit: Record<string, RegExp> = {
      short: /коротк[а-яё]*\s+срок/iu,
      medium: /средн[а-яё]*\s+срок/iu,
      long: /долг[а-яё]*\s+срок/iu,
    };
    if (derived ? patch.horizon !== derived : !explicit[patch.horizon]?.test(text))
      throw new Error('Уточните срок вложения.');
  }
  if (
    patch.risk === 'no' &&
    previous.risk !== 'no' &&
    !/не готов.{0,15}(?:потер|убыт|сниж)|не хочу (?:терять|потерять)|никак.*убыт|без.*потерь|0\s*(%|процент)/i.test(
      text,
    )
  )
    throw new Error('Уточните, готовы ли вы обсуждать возможное снижение стоимости.');
  if (
    patch.risk === 'unknown' &&
    previous.risk !== 'unknown' &&
    !/не\s+знаю|не\s+уверен|сомнева|сомнен|затрудняюсь|пока\s+не\s+решил|боюсь|опасаюсь/iu.test(text)
  )
    throw new Error('Уточните отношение к возможному убытку.');
  if (patch.risk === 'accept') {
    const refusal = /не\s+(?:готов|согласен|хочу|допускаю|принимаю)|без\s+(?:убыт|потер)/i.test(text);
    const willingness =
      /(?:готов|согласен|допускаю|принимаю|могу\s+пережить|могу\s+допустить)/i.test(text) && hasLossEvidence(text);
    if (refusal || (previous.risk !== 'accept' && !willingness))
      throw new Error('Уточните, готовы ли вы обсуждать возможное снижение стоимости.');
  }
  if (
    (patch.risk_loss_percent != null && patch.risk_loss_percent !== previous.risk_loss_percent) ||
    (patch.risk_loss_amount != null && patch.risk_loss_amount !== previous.risk_loss_amount)
  ) {
    if (
      (!lossReply && !hasLossEvidence(text)) ||
      /не\s+(?:готов|согласен|хочу|допускаю|принимаю)|без\s+(?:убыт|потер)/i.test(text)
    )
      throw new Error('Уточните, относится ли эта величина к возможному убытку.');
  }
  if (
    patch.risk_loss_percent != null &&
    patch.risk_loss_percent !== previous.risk_loss_percent &&
    !numericEvidence(text, 'percent').has(patch.risk_loss_percent)
  )
    throw new Error('Уточните допустимое снижение в процентах или в сумме с валютой.');
  if (
    patch.risk_loss_amount != null &&
    patch.risk_loss_amount !== previous.risk_loss_amount &&
    !numericEvidence(text, 'money').has(patch.risk_loss_amount)
  )
    throw new Error('Уточните сумму допустимого снижения и её валюту; она не вычисляется из процента.');
  const lossPercent = patch.risk_loss_percent;
  const lossCurrency = patch.risk_loss_currency;
  const lossAmount = patch.risk_loss_amount;
  const lossSegments = lossReply ? [text] : text.split(/\s+и\s+|[;.!?]|,(?!\d)/iu).filter(hasLossEvidence);
  if (
    lossPercent != null &&
    lossPercent !== previous.risk_loss_percent &&
    !lossSegments.some((segment) => numericEvidence(segment, 'percent').has(lossPercent))
  )
    throw new Error('Уточните, какой процент относится к возможной потере.');
  if (
    lossAmount != null &&
    lossAmount !== previous.risk_loss_amount &&
    !lossSegments.some((segment) => numericEvidence(segment, 'money').has(lossAmount))
  )
    throw new Error('Уточните, какая сумма относится к возможной потере.');
  const numbers = numericEvidence(text);
  if (patch.amount != null && patch.amount !== previous.amount && !numericEvidence(text, 'money').has(patch.amount)) {
    const bareAmount =
      /^\s*(?:сумма\s*[:—-]?\s*)?\d(?:[\d\s\u00a0]*\d)?(?:[.,]\d+)?\s*[.!]?\s*$/iu.test(text) &&
      numbers.has(patch.amount);
    if (!bareAmount) throw new Error('Уточните сумму вложения и её валюту: проценты и срок не являются суммой.');
  }
  if (
    patch.horizon_months != null &&
    patch.horizon_months !== previous.horizon_months &&
    !numericEvidence(text, 'months').has(patch.horizon_months) &&
    !(horizonRange && patch.horizon_months === horizonRange.max)
  )
    throw new Error('Уточните срок вложения в месяцах или годах.');
  if (
    patch.hard_loss_limit === true &&
    !previous.hard_loss_limit &&
    !/гарант|ж[её]стк|строг|не более|не больше|предел|максимум/i.test(text)
  )
    throw new Error('Уточните: вы обсуждаете возможное снижение или требуете гарантировать предел потери?');
  if (
    patch.hard_loss_limit === false &&
    previous.hard_loss_limit !== false &&
    !/(?:не\s+(?:требую|нужна|нужно|прошу)|без)[\s\S]{0,30}(?:гарант|ж[её]стк|предел)/iu.test(text)
  )
    throw new Error('Уточните, требуется ли гарантированный предел потери.');
  for (const key of Object.keys(ranges) as (keyof typeof ranges)[])
    if (key !== 'horizon_min_months' && patch[key] != null && patch[key] !== previous[key] && !numbers.has(patch[key]))
      throw new Error('Не удалось подтвердить число в условиях. Уточните сумму, срок или допустимый убыток.');
  for (const key of ['currency', 'risk_loss_currency'] as const)
    if (patch[key] && patch[key] !== previous[key] && !currencyWords[patch[key]].test(text))
      throw new Error('Уточните валюту будущих трат или допустимого снижения: рубли, юани или другую.');
  if (
    lossCurrency &&
    lossCurrency !== previous.risk_loss_currency &&
    lossAmount != null &&
    !lossSegments.some(
      (segment) => currencyWords[lossCurrency].test(segment) && numericEvidence(segment, 'money').has(lossAmount),
    )
  )
    throw new Error('Уточните валюту суммы возможной потери.');
  for (const h of patch.holdings || []) {
    if (
      h.replace_query &&
      !previous.holdings?.some((old) => old.query.toLowerCase() === h.replace_query?.toLowerCase())
    )
      throw new Error('Уточните, какой имеющийся фонд вы исправляете.');
    if (h.remove && !/убери|удали|продал|не держ|не владе/i.test(text))
      throw new Error('Уточните, какой имеющийся фонд нужно убрать.');
    if (
      !h.remove &&
      text
        .split(/[;.!?]|,(?!\d)/u)
        .some(
          (segment) =>
            segment.toLocaleLowerCase('ru').includes(h.query.toLocaleLowerCase('ru')) &&
            /(?:нет|не\s+держу|не\s+владею|не\s+покупал|не\s+покупала)/iu.test(segment),
        )
    )
      throw new Error('Уточните, есть ли этот фонд в ваших вложениях.');
    if (
      !text.toLocaleLowerCase('ru').includes(h.query.toLocaleLowerCase('ru')) &&
      !previous.holdings?.some((old) => old.query.toLowerCase() === h.query.toLowerCase())
    )
      throw new Error('Уточните название или тикер имеющегося фонда.');
    if (h.currency && !previous.holdings?.some((old) => old.query === h.query && old.currency === h.currency)) {
      const currency = h.currency;
      const own = h.query.toLocaleLowerCase('ru');
      const segments = text.split(/\s+и\s+|[;\n]|,(?=\s)/iu);
      const associatedCurrency = segments.some((segment) => {
        const lower = segment.toLocaleLowerCase('ru');
        const evidence = lower.replace(own, '');
        return (
          lower.includes(own) &&
          currencyWords[currency].test(evidence) &&
          (patch.holdings || []).every((other) => other === h || !lower.includes(other.query.toLocaleLowerCase('ru')))
        );
      });
      const onlyPrevious =
        previous.holdings?.length === 1 && previous.holdings[0].query.toLocaleLowerCase('ru') === own;
      const evidence = text.toLocaleLowerCase('ru').replace(own, '');
      const oneCurrency = Object.values(currencyWords).filter((pattern) => pattern.test(evidence)).length === 1;
      const reference = text.toLocaleLowerCase('ru').includes(own) && /в\s+н[её]м|в\s+этом\s+фонде/i.test(text);
      const currencyOnly =
        onlyPrevious &&
        /^\s*(?:[\d\s.,]+(?:тыс(?:яч[а-яё]*)?\.?|млн|миллион[а-яё]*)?\s*)?(?:руб[а-яё]*|₽|юан[а-яё]*|доллар[а-яё]*|евро|RUB|CNY|USD|EUR)[.!?\s]*$/iu.test(
          text,
        );
      if (
        !associatedCurrency &&
        !(oneCurrency && (currencyOnly || reference) && currencyWords[currency].test(evidence))
      )
        throw new Error('Уточните валюту суммы в каждом имеющемся фонде.');
    }
    if (h.amount != null && !previous.holdings?.some((old) => old.query === h.query && old.amount === h.amount)) {
      if (!numbers.has(h.amount)) throw new Error('Уточните сумму в имеющемся фонде.');
      const amount = h.amount;
      const updates = (patch.holdings ?? []).filter((item) => item.amount != null);
      const segments = text.split(/\s+и\s+|[;\n]|,(?=\s)/iu);
      const own = h.query.toLocaleLowerCase('ru');
      const associated = segments.some((segment) => {
        const lower = segment.toLocaleLowerCase('ru');
        const evidence = lower.replace(own, '');
        const explicitMoney = numericEvidence(evidence, 'money').has(amount);
        const unscaledNumber = !/тыс|миллион|млн|%|процент/i.test(evidence) && numericEvidence(evidence).has(amount);
        return (
          lower.includes(own) &&
          (explicitMoney || unscaledNumber) &&
          updates.every((other) => other === h || !lower.includes(other.query.toLocaleLowerCase('ru')))
        );
      });
      // Единственное число в сообщении может уточнять единственный фонд из предыдущего контекста.
      const explicitlyNamed = text.toLocaleLowerCase('ru').includes(own);
      const onlyPrevious =
        previous.holdings?.length === 1 && previous.holdings[0].query.toLocaleLowerCase('ru') === own;
      const explicitReference = explicitlyNamed && /в\s+н[её]м|в\s+этом\s+фонде/i.test(text);
      const amountOnly =
        onlyPrevious &&
        /^\s*[\d\s.,]+(?:тыс(?:яч[а-яё]*)?\.?|млн|миллион[а-яё]*)?\s*(?:руб[а-яё]*\.?|₽|юан[а-яё]*|доллар[а-яё]*|евро|RUB|CNY|USD|EUR)?[.!?\s]*$/iu.test(
          text,
        );
      const moneyWithoutName = numericEvidence(text.toLocaleLowerCase('ru').replace(own, ''), 'money');
      const single =
        updates.length === 1 &&
        (explicitReference || amountOnly) &&
        moneyWithoutName.size === 1 &&
        moneyWithoutName.has(h.amount);
      if (!associated && !single) throw new Error('Уточните, какая сумма относится к каждому фонду.');
    }
  }
  if (
    patch.holdings?.some(
      (h) =>
        !previous.holdings?.some((old) => old.query.toLocaleLowerCase('ru') === h.query.toLocaleLowerCase('ru')) &&
        !h.replace_query,
    ) &&
    !/у\s+меня|у\s+нас|в\s+портфел|(?:мой|мои|мо[её])\s+(?:фонд|вложени|портфел)|уже\s+(?:есть|держ|куп|влож)|(?:держу|владею|вложил|вложила|купил|купила|имею|есть\s+фонд)/iu.test(
      text,
    )
  )
    throw new Error('Уточните, какими фондами вы уже владеете.');
  if (
    patch.holdings?.some(
      (h) =>
        !previous.holdings?.some((old) => old.query.toLocaleLowerCase('ru') === h.query.toLocaleLowerCase('ru')) &&
        !h.replace_query,
    ) &&
    /(?:хочу|планирую|собираюсь|думаю|могу)\s+(?:купить|вложить|приобрести)/iu.test(text) &&
    !/уже\s+(?:есть|держ|куп|влож)|(?:держу|владею|вложил|вложила|купил|купила)/iu.test(text)
  )
    throw new Error('Уточните, какими фондами вы уже владеете.');
  if (patch.holdings?.length === 0 && !/нет|не держ|не владе|ничего|продал[аи]? все/i.test(text))
    throw new Error('Уточните, есть ли у вас уже фонды.');
  return mergePreferences(previous, patch);
}
export const RISK_QUESTION =
  'Какое временное снижение вы готовы обсуждать — в рублях или процентах? Это не гарантированный предел будущего убытка. Если не готовы ни к какому снижению, так и скажите.';
export const ACCESS_QUESTION =
  'Нужен ли доступ к деньгам в любой момент, к указанной дате или вы можете отложить выход?';
export const GOAL_QUESTION = 'Какая у вас цель: сохранить деньги, получать выплаты или растить капитал?';
export const HORIZON_QUESTION = 'Через сколько месяцев или лет вам могут понадобиться деньги?';

// Один набор вариантов для разворачивания коротких ответов и выбора действия.
export const accessAnswers = [
  { value: 'by_date', full: 'нужен доступ к указанной дате', replies: ['к дате', 'к указанной дате', 'к сроку'] },
  { value: 'anytime', full: 'нужен доступ в любой момент', replies: ['в любой момент', 'в любое время'] },
  { value: 'flexible', full: 'могу отложить выход', replies: ['могу отложить', 'отложить выход'] },
];

export const questions = {
  group: 'В какой группе показать примеры фондов? Напишите номер или полное название.',
  goal: GOAL_QUESTION,
  amount: 'Какую сумму вы хотите рассмотреть? Это нужно для проверки доступности и расходов.',
  horizon: HORIZON_QUESTION,
  currency: 'В какой валюте понадобятся деньги: рубли, юани или другой?',
  risk: RISK_QUESTION,
  risk_loss_currency: 'В какой валюте вы указали сумму допустимого снижения?',
  liquidity: ACCESS_QUESTION,
  income_mode: 'Вам нужны выплаты на счёт или рост стоимости пая?',
};
export type Field = keyof typeof questions;
export function isField(value: unknown): value is Field {
  return typeof value === 'string' && Object.hasOwn(questions, value);
}
export function legacyField(text?: string | null) {
  return (Object.keys(questions) as Field[]).find((field) => questions[field] === text) ?? null;
}
// Условия, влияющие на вывод о соответствии. Ранжируем только незаполненные поля.
// Приоритет можно менять без повторного сбора уже известных значений.
export function missingFields(state: Preferences): Field[] {
  if (state.risk === 'no' || state.hard_loss_limit) return [];
  const missing: Field[] = [];
  if (!state.goal) missing.push('goal');
  if (!state.amount) missing.push('amount');
  if (!state.horizon || !state.horizon_months) missing.push('horizon');
  if (!state.currency) missing.push('currency');
  if (!state.risk || state.risk === 'unknown' || (state.risk_loss_percent == null && state.risk_loss_amount == null))
    missing.push('risk');
  if (state.risk_loss_amount != null && !state.risk_loss_currency) missing.push('risk_loss_currency');
  if (!state.liquidity || state.liquidity === 'unknown') missing.push('liquidity');
  if (state.goal === 'income' && (!state.income_mode || state.income_mode === 'unknown')) missing.push('income_mode');
  return missing;
}
export function nextField(state: Preferences, focus?: unknown): Field | null {
  const missing = missingFields(state);
  if (missing.includes('risk_loss_currency')) return 'risk_loss_currency';
  if (isField(focus) && missing.includes(focus)) return focus;
  return missing[0] ?? null;
}
export function nextStep(state: Preferences) {
  const field = nextField(state);
  return field ? questions[field] : null;
}
export const preferenceProperties: Record<string, Schema> = {
  ...Object.fromEntries(Object.entries(enums).map(([key, values]) => [key, { type: 'string', enum: values }])),
  amount: { type: 'number', description: 'Явно указанная сумма, в единицах валюты, не в тысячах' },
  horizon_months: { type: 'number', description: 'Явно названный срок в месяцах; для диапазона 2–3 месяца передай 3' },
  risk_loss_percent: {
    type: 'number',
    description: 'Сообщённый пользователем процент допустимого снижения, не гарантия',
  },
  risk_loss_amount: { type: 'number', description: 'Сообщённая сумма допустимого снижения' },
  hard_loss_limit: {
    type: 'boolean',
    description:
      'true только при требовании гарантировать верхнюю границу убытка; false при явном отказе от требования',
  },
  holdings: {
    type: 'array',
    description:
      'Только названные имеющиеся фонды; [] только при явном отсутствии. Для исправления передавай только исправляемые позиции.',
    items: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        replace_query: {
          type: 'string',
          description: 'Прежнее название уточняемой позиции, только из сохранённых holdings',
        },
        remove: { type: 'boolean', description: 'true только при явном удалении названной позиции' },
        amount: { type: ['number', 'null'] },
        currency: { type: 'string', enum: enums.currency },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
};

// Разбираем только полностью объяснимую реплику. Остаток (название фонда,
// второе действие, отрицание, неизвестная единица) требует обычного плана.
export function investmentConditions(text: string, previous: Preferences = {}) {
  const values = [...numericEvidence(text, 'money')];
  if (values.length !== 1 || !validPreferenceField('amount', values[0])) return null;
  const patch: Preferences = { amount: values[0] };
  const periods = [...numericEvidence(text, 'months')];
  let rest = normalizeNumbers(text).trim();
  const range = readHorizonRange(text);
  if (range) {
    // Передаём только верхнюю границу. Исполнитель извлекает обе из исходного текста.
    patch.horizon_months = range.max;
    rest = normalizeNumbers(text.replace(range.raw, ' ')).trim();
  } else if (periods.length === 1) {
    patch.horizon_months = periods[0];
    rest = rest.replace(
      /(?<![а-яё\d])(?:на\s+|через\s+)?(?:полгода|\d+\s*(?:месяц(?:а|ев)?|мес\.?|года?|лет)|год)(?![а-яё])/u,
      ' ',
    );
  }
  if (/сохранить|сберечь/u.test(rest)) {
    patch.goal = 'preserve';
    rest = rest.replace(/(?:хочу\s+)?(?:сохранить|сберечь)(?:\s+(?:деньги|капитал))?/u, ' ');
  }
  if (/получать\s+выплаты/u.test(rest)) {
    if (patch.goal) return null;
    patch.goal = 'income';
    patch.income_mode = 'payouts';
    rest = rest.replace(/(?:хочу\s+)?получать\s+выплаты/u, ' ');
  }
  const money =
    /(?<![\d.,-])\d+(?:[ \u00a0]\d{3})*(?:[.,]\d+)?\s*(?:к|тыс(?:яч[а-яё]*)?\.?|млн\.?)?\s*(руб(?:лей|ля|ль)?\.?|₽|rub|юан(?:ь|я|ей)?|cny|доллар(?:а|ов)?|usd|евро|eur)?(?![а-яёa-z\d])/u;
  const match = money.exec(rest);
  if (!match) return null;
  if (match[1])
    patch.currency = /руб|₽|rub/u.test(match[1])
      ? 'RUB'
      : /юан|cny/u.test(match[1])
        ? 'CNY'
        : /евро|eur/u.test(match[1])
          ? 'EUR'
          : 'USD';
  rest = rest
    .replace(money, ' ')
    .replace(/[,!.:;—]/gu, ' ')
    .trim();
  if (/\d/u.test(rest)) return null;
  // После вопроса о риске голая сумма может обозначать размер потери.
  if (
    !rest &&
    previous.amount &&
    !patch.goal &&
    !patch.horizon_months &&
    (previous.holdings?.length || /снижени|потер/iu.test(nextStep(previous) || ''))
  )
    return null;
  const framing =
    /^(?:(?:я|у меня|есть|уже|же|нет|точнее|теперь|всё-таки|давай|сумма|бюджет|на самом деле|и|хочу|планирую|могу|готова?|написал[аи]?|указал[аи]?|говорил[аи]?|вложить|инвестировать|вложу|вложим|вложиться|отложить|исправь|измени|на)(?:\s+|$))+$/u;
  if (rest && !framing.test(rest)) return null;
  try {
    checkPreferenceEvidence(patch, text, previous);
    return patch;
  } catch {
    return null;
  }
}
