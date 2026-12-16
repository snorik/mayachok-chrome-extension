export const GROUPS = {
  money_rub: 'Фонд денежного рынка — RUB',
  money_cny: 'Фонд денежного рынка — CNY',
  government_bonds: 'Фонд облигаций Гособлигации',
  mixed_government_corporate: 'Фонд облигаций Смешанные: гос + корп',
  corporate_floating: 'Фонд облигаций Corporate High Grade Floating/Mixed',
  corporate_fixed: 'Фонд облигаций Corporate High Grade Mostly Fixed',
  corporate_lower_grade: 'Фонд облигаций Corporate Other Credit',
  foreign_bonds: 'Фонд облигаций — валютные',
  stocks_growth: 'Фонд акций Large-Blend/Growth',
  stocks_value: 'Фонд акций Large-Value',
  stocks_mid: 'Фонд акций Mid',
  stocks_small: 'Фонд акций Small',
  mixed_conservative: 'Смешанные фонды — консервативные',
  mixed_moderate: 'Смешанные фонды — умеренные',
  mixed_aggressive: 'Смешанные фонды — агрессивные',
  metals: 'Товарный фонд',
};
export const isGroupKey = (key: string): key is keyof typeof GROUPS => Object.hasOwn(GROUPS, key);
export const isComparableGroup = (group: unknown): group is string =>
  typeof group === 'string' && Object.values(GROUPS).includes(group);
