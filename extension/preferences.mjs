import { GROUPS } from './groups.mjs';
const enums = {
  goal: ['preserve', 'income', 'growth', 'explore'], horizon: ['short', 'medium', 'long'],
  risk: ['accept', 'no', 'unknown'], group: Object.keys(GROUPS), currency: ['RUB','CNY','USD','EUR','OTHER'], risk_loss_currency: ['RUB','CNY','USD','EUR','OTHER'],
  liquidity: ['anytime','by_date','flexible','unknown'], income_mode: ['payouts','capital_growth','unknown'],
};
const ranges = { amount: [0.01,1e15], horizon_months: [0.01,1200], risk_loss_percent: [0,100], risk_loss_amount: [0,1e15] };
const flags = ['hard_loss_limit'];
const clean = v => typeof v === 'string' && v.trim() && v.length <= 100 && !/[<>\x00-\x1f\x7f]/.test(v);
export function validPreferenceField(key, value) {
  if (enums[key]) return enums[key].includes(value);
  if (ranges[key]) return typeof value === 'number' && Number.isFinite(value) && value >= ranges[key][0] && value <= ranges[key][1];
  if (flags.includes(key)) return typeof value === 'boolean';
  if (key === 'holdings') return Array.isArray(value) && value.length <= 30 && value.every(h => h && typeof h === 'object' && !Array.isArray(h) && clean(h.query) && Object.keys(h).every(k => ['query','amount','currency','replace_query','remove'].includes(k)) && (h.amount == null || validPreferenceField('amount',h.amount)) && (h.currency == null || enums.currency.includes(h.currency)) && (h.replace_query == null || clean(h.replace_query)) && (h.remove == null || typeof h.remove === 'boolean'));
  return false;
}
export function validPreferences(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return mergePreferences({}, Object.fromEntries(Object.entries(value).filter(([k,v]) => validPreferenceField(k,v))));
}
export function decodePreference(key, raw) {
  let value = raw;
  if (ranges[key] || flags.includes(key) || key === 'holdings') {
    try { value = JSON.parse(raw); } catch { throw new Error('Некорректные условия.'); }
  }
  if (!validPreferenceField(key,value)) throw new Error('Некорректные условия.');
  return value;
}
export function mergePreferences(previous, patch) {
  const next = { ...previous, ...patch };
  if (Object.hasOwn(patch,'horizon_months')) next.horizon = patch.horizon_months <= 3 ? 'short' : patch.horizon_months <= 12 ? 'medium' : 'long';
  else if (Object.hasOwn(patch,'horizon') && patch.horizon !== previous.horizon) delete next.horizon_months;
  if (patch.risk === 'no' || patch.risk === 'unknown') { delete next.risk_loss_percent; delete next.risk_loss_amount; delete next.risk_loss_currency; }
  else if (Object.hasOwn(patch,'risk_loss_percent') || Object.hasOwn(patch,'risk_loss_amount')) {
    if (patch.risk_loss_percent === 0 || patch.risk_loss_amount === 0) { next.risk = 'no'; delete next.risk_loss_percent; delete next.risk_loss_amount; delete next.risk_loss_currency; }
    else { next.risk = 'accept'; if (!Object.hasOwn(patch,'risk_loss_percent')) delete next.risk_loss_percent; if (!Object.hasOwn(patch,'risk_loss_amount')) { delete next.risk_loss_amount; delete next.risk_loss_currency; } }
  }
  if (patch.holdings?.length) {
    const holdings = new Map((previous.holdings || []).map(h => [h.query.toLocaleLowerCase('ru'),h]));
    for (const h of patch.holdings) {
      if (h.replace_query) holdings.delete(h.replace_query.toLocaleLowerCase('ru'));
      const key = h.query.toLocaleLowerCase('ru');
      if (h.remove) { holdings.delete(key); continue; }
      const { replace_query, remove, ...value } = h;
      holdings.set(key, { ...holdings.get(key), ...value });
    }
    next.holdings = [...holdings.values()];
  }
  return next;
}
// Не принимаем числа, отсутствующие в сообщении: модель не назначает сумму и убыток сама.
function numericEvidence(text, unit = 'all') {
  const words = { один:1, одна:1, два:2, две:2, три:3, четыре:4, пять:5, шесть:6, десять:10, двенадцать:12 };
  const normalized = text.toLowerCase().replace(/\bполгода\b/gu,'6 месяцев').replace(/(?<![а-яё])полгода(?![а-яё])/gu,'6 месяцев').replace(/(?<![а-яё])(один|одна|два|две|три|четыре|пять|шесть|десять|двенадцать)(?![а-яё])/gu,m=>String(words[m]));
  const values = new Set();
  for (const m of normalized.matchAll(/\d(?:[\d\s\u00a0]*\d)?(?:[.,]\d+)?/g)) {
    const n = Number(m[0].replace(/[\s\u00a0]/g,'').replace(',','.')); const after = normalized.slice(m.index+m[0].length).trimStart();
    const scale = /^(тыс|тысяч)/.test(after) ? 1000 : /^(млн|миллион)/.test(after) ? 1e6 : 1;
    if (unit === 'money') {
      if (scale > 1 || /^(руб|₽|юан|доллар|евро|RUB|CNY|USD|EUR)/i.test(after)) values.add(n*scale);
    } else if (unit === 'percent') {
      if (/^(%|процент)/.test(after)) values.add(n);
    } else {
      values.add(n); values.add(n*scale);
      if (/^(год|года|лет)/.test(after)) values.add(n*12);
      if (/^(недел)/.test(after)) values.add(n*7/30);
    }
  }
  if (unit === 'all' && /(?<![а-яё])год(?![а-яё])/u.test(normalized)) values.add(12);
  return values;
}
export function checkPreferenceEvidence(patch, text, previous = {}) {
  const explicitGroups = {
    money_rub: /денежн.*(руб|rub)/i, money_cny: /денежн.*(юан|cny)/i,
    government_bonds:/гособлиг|государствен.*облиг/i, mixed_government_corporate:/гос.*корп|корп.*гос/i,
    corporate_floating:/плавающ|флоутер|флоатер/i, corporate_fixed:/фиксирован.*купон/i,
    corporate_lower_grade:/ниже.*аа|низк.*кредит/i, foreign_bonds:/валютн.*облиг|облиг.*(иностран|валют)/i,
    stocks_growth:/акци.*(рост|смешан)|крупн.*(рост|смешан)/i, stocks_value:/стоимост/i,
    stocks_mid:/средн.*(капитал|компан)/i, stocks_small:/мал.*(капитал|компан)/i,
    mixed_conservative:/смешан.*консерватив|консерватив.*смешан/i,
    mixed_moderate:/смешан.*умерен|умерен.*смешан/i, mixed_aggressive:/смешан.*агрессив|агрессив.*смешан/i,
    metals:/золот|драгметал|товарн/i,
  };
  if (patch.group && patch.group !== previous.group && !explicitGroups[patch.group].test(text)) throw new Error('Уточните явно названную группу: её нельзя выбирать только из суммы или процента риска.');
  if (patch.risk === 'no' && previous.risk !== 'no' && !/не готов|не хочу|никак.*убыт|без.*потерь|0\s*(%|процент)/i.test(text)) throw new Error('Уточните, готовы ли вы обсуждать возможное снижение стоимости.');
  if (patch.risk_loss_percent != null && patch.risk_loss_percent !== previous.risk_loss_percent && !numericEvidence(text,'percent').has(patch.risk_loss_percent)) throw new Error('Уточните допустимое снижение в процентах или в сумме с валютой.');
  if (patch.risk_loss_amount != null && patch.risk_loss_amount !== previous.risk_loss_amount && !numericEvidence(text,'money').has(patch.risk_loss_amount)) throw new Error('Уточните сумму допустимого снижения и её валюту; она не вычисляется из процента.');
  const numbers = numericEvidence(text);
  if (patch.hard_loss_limit === true && !previous.hard_loss_limit && !/гарант|ж[её]стк|строг|не более|не больше|предел|максимум/i.test(text)) throw new Error('Уточните: вы обсуждаете возможное снижение или требуете гарантировать предел потери?');
  for (const key of Object.keys(ranges)) if (Object.hasOwn(patch,key) && patch[key] !== previous[key] && !numbers.has(patch[key])) throw new Error('Не удалось подтвердить число в условиях. Уточните сумму, срок или допустимый убыток.');
  const currencyWords = { RUB: /руб|₽|\brub\b/i, CNY:/юан|\bcny\b/i, USD:/доллар|\busd\b|\$/i, EUR:/евро|\beur\b|€/i, OTHER:/валют|друг|франк|фунт|иен|йен|тенге|дирхам|\b(chf|gbp|jpy|kzt|aed)\b/i };
  for (const key of ['currency','risk_loss_currency']) if (patch[key] && patch[key] !== previous[key] && !currencyWords[patch[key]].test(text)) throw new Error('Уточните валюту будущих трат или допустимого снижения: рубли, юани или другую.');
  for (const h of patch.holdings || []) {
    if (h.replace_query && !previous.holdings?.some(old=>old.query.toLowerCase()===h.replace_query.toLowerCase())) throw new Error('Уточните, какой имеющийся фонд вы исправляете.');
    if (h.remove && !/убери|удали|продал|не держ|не владе/i.test(text)) throw new Error('Уточните, какой имеющийся фонд нужно убрать.');
    if (!text.toLocaleLowerCase('ru').includes(h.query.toLocaleLowerCase('ru')) && !previous.holdings?.some(old=>old.query.toLowerCase()===h.query.toLowerCase())) throw new Error('Уточните название или тикер имеющегося фонда.');
    if (h.currency && !currencyWords[h.currency].test(text) && !previous.holdings?.some(old=>old.query===h.query&&old.currency===h.currency)) throw new Error('Уточните валюту суммы в имеющемся фонде.');
    if (h.amount != null && !numbers.has(h.amount) && !previous.holdings?.some(old=>old.query===h.query&&old.amount===h.amount)) throw new Error('Уточните сумму в имеющемся фонде.');
  }
  if (patch.holdings?.length === 0 && !/нет|не держ|не владе|ничего|продал[аи]? все/i.test(text)) throw new Error('Уточните, есть ли у вас уже фонды.');
  return mergePreferences(previous,patch);
}
export function nextStep(state) {
  if (state.risk === 'no' || state.hard_loss_limit) return null;
  if (!state.goal) return 'Какая у вас цель: сохранить деньги, получать выплаты или растить капитал?';
  if (!state.amount) return 'Какую сумму вы хотите рассмотреть? Это нужно для проверки доступности и расходов.';
  if (!state.horizon || !state.horizon_months) return 'Через сколько месяцев или лет вам могут понадобиться деньги?';
  if (!state.currency) return 'В какой валюте понадобятся деньги: рубли, юани или другой?';
  if (!state.risk || state.risk === 'unknown' || (state.risk_loss_percent == null && state.risk_loss_amount == null)) return 'Какое временное снижение вы готовы обсуждать — в рублях или процентах? Это не гарантированный предел будущего убытка. Если не готовы ни к какому снижению, так и скажите.';
  if (state.risk_loss_amount != null && !state.risk_loss_currency) return 'В какой валюте вы указали сумму допустимого снижения?';
  if (!state.liquidity || state.liquidity === 'unknown') return 'Нужен ли доступ к деньгам в любой момент, к указанной дате или вы можете отложить выход?';
  if (state.goal === 'income' && (!state.income_mode || state.income_mode === 'unknown')) return 'Вам нужны выплаты на счёт или рост стоимости пая?';
  return null;
}
export const preferenceProperties = {
  ...Object.fromEntries(Object.entries(enums).map(([key,values])=>[key,{type:'string',enum:values}])),
  amount:{type:'number',description:'Явно указанная сумма, в единицах валюты, не в тысячах'},
  horizon_months:{type:'number',description:'Явно названный срок в месяцах; для диапазона 2–3 месяца передай 3'},
  risk_loss_percent:{type:'number',description:'Сообщённый пользователем процент допустимого снижения, не гарантия'},
  risk_loss_amount:{type:'number',description:'Сообщённая сумма допустимого снижения'},
  hard_loss_limit:{type:'boolean',description:'true только при требовании гарантировать верхнюю границу убытка; false при явном отказе от требования'},
  holdings:{type:'array',description:'Только названные имеющиеся фонды; [] только при явном отсутствии. Для исправления передавай только исправляемые позиции.',items:{type:'object',properties:{query:{type:'string'},replace_query:{type:'string',description:'Прежнее название уточняемой позиции, только из сохранённых holdings'},remove:{type:'boolean',description:'true только при явном удалении названной позиции'},amount:{type:['number','null']},currency:{type:'string',enum:enums.currency}},required:['query'],additionalProperties:false}},
};
