import { hasLossEvidence } from './preferences.ts';

const labels: Record<string, string> = {
  goal: 'цель',
  amount: 'сумму',
  currency: 'валюту будущих трат',
  horizon: 'срок',
  horizon_months: 'срок',
  liquidity: 'доступ к деньгам',
  income_mode: 'способ получения дохода',
  group: 'группу фондов',
  risk: 'отношение к риску',
  risk_loss_percent: 'допустимое снижение',
  risk_loss_amount: 'сумму возможного снижения',
  risk_loss_currency: 'валюту возможного снижения',
  hard_loss_limit: 'требование к пределу потерь',
  holdings: 'имеющиеся фонды',
  'holdings.amount': 'сумму имеющегося вложения',
  'holdings.currency': 'валюту имеющегося вложения',
};
export function describeClarifications(fields: string[] | undefined, question: string | null = null) {
  if (!Array.isArray(fields) || !fields.length) return '';
  // Не спрашиваем о темах, которых пользователь явно не затрагивал:
  // модель может ошибочно добавить необязательное поле в вызов инструмента.
  const relevant: Record<string, RegExp> = {
    income_mode: /доход|прибыл|выплат|дивиденд|купон|регуляр|периодич|реинвест/iu,
    liquidity: /доступ|забра|снять|понадоб|продаж|продать|выйти|выход|срочн|дате|момент/iu,
    hard_loss_limit:
      /гарант|предельн|предел|лимит|огранич|защит|нельзя|не\s+допуск|не\s+(?:более|больше|выше)|максим|не.{0,30}(?:убыт|сниж|потер)|потер[а-яё]*\s+больш|строго|худшем\s+случае/iu,
  };
  const riskFragments = typeof question === 'string' ? question.split(/[,;.!?]/u).filter(hasLossEvidence) : [];
  const hasRiskAmount = riskFragments.some(
    (part) =>
      /руб|₽|тысяч|тыс\.?|миллион|млн|юан|доллар|евро|(?<![а-яё])(?:один|одного|два|две|двух|три|трёх|трех|четыре|пять|шесть|десять|сто|двести)(?![а-яё])/iu.test(
        part,
      ) ||
      [...part.matchAll(/\d+(?:[.,]\d+)?/gu)].some(
        (match) => !/^\s*(?:%|процент)/iu.test(part.slice(match.index + match[0].length)),
      ),
  );
  if (riskFragments.some((part) => /\d\s*(?:%|процент)/iu.test(part)) && !hasRiskAmount) {
    relevant.risk_loss_amount = /(?!)/u;
    relevant.risk_loss_currency = /(?!)/u;
  }
  const checked =
    typeof question === 'string'
      ? fields.filter((field) => !Object.hasOwn(relevant, field) || relevant[field].test(question))
      : fields;
  if (!checked.length) return '';
  const names = [...new Set(checked.map((field) => labels[field]).filter(Boolean))];
  return names.length
    ? `Не удалось подтвердить ${names.join(', ')}; уточните, пожалуйста. Остальные подтверждённые условия сохранены.`
    : 'Часть условий не удалось подтвердить; уточните их, пожалуйста. Остальные подтверждённые условия сохранены.';
}
