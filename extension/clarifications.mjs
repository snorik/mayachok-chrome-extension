const labels = {
  goal:'цель', amount:'сумму', currency:'валюту будущих трат', horizon:'срок', horizon_months:'срок',
  liquidity:'доступ к деньгам', income_mode:'способ получения дохода', group:'группу фондов',
  risk:'отношение к риску', risk_loss_percent:'допустимое снижение', risk_loss_amount:'сумму возможного снижения',
  risk_loss_currency:'валюту возможного снижения', hard_loss_limit:'требование к пределу потерь',
  holdings:'имеющиеся фонды', 'holdings.amount':'сумму имеющегося вложения', 'holdings.currency':'валюту имеющегося вложения',
};
export function describeClarifications(fields) {
  if (!Array.isArray(fields) || !fields.length) return '';
  const names = [...new Set(fields.map(field => labels[field]).filter(Boolean))];
  return names.length ? `Не удалось подтвердить ${names.join(', ')}; уточните, пожалуйста. Остальные подтверждённые условия сохранены.` : 'Часть условий не удалось подтвердить; уточните их, пожалуйста. Остальные подтверждённые условия сохранены.';
}
