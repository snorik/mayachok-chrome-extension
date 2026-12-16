import { test, expect } from 'vitest';
import { describeClarifications } from '../../src/dialogue/clarifications.ts';
test('неподтверждённые поля объясняются понятными словами без технических имён', () => {
  expect(describeClarifications(['goal', 'holdings.amount', 'goal'])).toContain('цель, сумму имеющегося вложения');
  expect(describeClarifications(['risk_loss_percent'])).not.toContain('risk_loss_percent');
  expect(describeClarifications([])).toBe('');
  expect(describeClarifications(['unexpected'])).toContain('Часть условий');
});
test('выдуманные необязательные темы не превращаются в ненужные вопросы', () => {
  const question = 'Есть 300 тысяч на два года, готов пережить временное снижение на 10%.';
  expect(describeClarifications(['income_mode', 'liquidity', 'hard_loss_limit'], question)).toBe('');
  expect(describeClarifications(['liquidity'], 'Деньги могут понадобиться раньше.')).toContain('доступ к деньгам');
  expect(describeClarifications(['income_mode'], 'Хочу получать регулярные выплаты.')).toContain(
    'способ получения дохода',
  );
  expect(describeClarifications(['hard_loss_limit'], 'Не хочу потерять больше 10%.')).toContain('пределу потерь');
  expect(describeClarifications(['goal'], question)).toContain('цель');
  expect(describeClarifications(['risk_loss_amount', 'risk_loss_currency'], question)).toBe('');
  expect(describeClarifications(['risk_loss_amount'], 'Готов к убытку до 5000 рублей.')).toContain(
    'сумму возможного снижения',
  );
  expect(describeClarifications(['risk_loss_amount'], 'Готов к потере 10% или 5000.')).toContain(
    'сумму возможного снижения',
  );
  expect(describeClarifications(['risk_loss_amount'], 'Хочу обсудить условия.')).toContain('сумму возможного снижения');
});
