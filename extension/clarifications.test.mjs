import {test, expect} from 'bun:test';
import {describeClarifications} from './clarifications.mjs';
test('неподтверждённые поля объясняются понятными словами без технических имён',()=>{
 expect(describeClarifications(['goal','holdings.amount','goal'])).toContain('цель, сумму имеющегося вложения');
 expect(describeClarifications(['risk_loss_percent'])).not.toContain('risk_loss_percent');
 expect(describeClarifications([])).toBe('');
 expect(describeClarifications(['unexpected'])).toContain('Часть условий');
});
