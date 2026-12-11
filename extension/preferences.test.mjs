import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validPreferences,decodePreference,mergePreferences,checkPreferenceEvidence,nextStep} from './preferences.mjs';
import {parseToolCall} from './intent.mjs';
const base={goal:'preserve',amount:100000,horizon_months:3,horizon:'short',currency:'RUB',risk:'accept',risk_loss_percent:1,liquidity:'by_date'};
test('Строгие аргументы чисел, массива вложений и неизвестных полей',()=>{
 for(const [k,v] of [['amount','-1'],['amount','null'],['amount','"100000"'],['risk_loss_percent','101'],['horizon_months','0'],['holdings','[{"query":"LQDT","command":"x"}]'],['unknown','true']]) assert.throws(()=>decodePreference(k,v));
 assert.deepEqual(decodePreference('holdings','[{"query":"LQDT","amount":100000}]'),[{query:'LQDT',amount:100000}]);
 assert.deepEqual(parseToolCall('<tool_call><function=update_preferences><parameter=amount>100000</parameter><parameter=holdings>[{"query":"LQDT","amount":null}]</parameter></function></tool_call>').params,{amount:100000,holdings:[{query:'LQDT',amount:null}]});
});
test('Суммы в тысячах, годы и количественный риск подтверждаются сообщением',()=>{
 const p=checkPreferenceEvidence({amount:300000,horizon_months:24,risk_loss_percent:10},'Есть 300 тысяч на два года, готов к снижению на 10%');
 assert.equal(p.amount,300000);assert.equal(p.horizon,'long');assert.equal(p.risk,'accept');assert.equal(p.risk_loss_percent,10);
 assert.throws(()=>checkPreferenceEvidence({amount:500000},'Есть 300 тысяч'));
 assert.throws(()=>checkPreferenceEvidence({currency:'RUB'},'Есть 300 тысяч'));
 assert.equal(checkPreferenceEvidence({horizon_months:6},'Деньги на полгода').horizon_months,6);
});
test('Исправление срока сохраняет сумму и валюту, отказ от риска сбрасывает старый допуск',()=>{
 const p=checkPreferenceEvidence({horizon_months:2},'Нет, срок два месяца',base);
 assert.equal(p.amount,100000);assert.equal(p.currency,'RUB');assert.equal(p.horizon_months,2);
 const no=checkPreferenceEvidence({risk:'no'},'Теперь не готов к убытку',p);
 assert.equal(no.risk_loss_percent,undefined);assert.equal(no.risk,'no');assert.equal(no.horizon_months,2);
 assert.equal(mergePreferences(base,{risk_loss_percent:0}).risk,'no');
});
test('Неполный профиль требует только недостающее, количественный риск не угадывается',()=>{
 assert.equal(nextStep(base),null);
 assert.match(nextStep({...base,currency:undefined}),/валют/);
 assert.match(nextStep({...base,risk:'unknown'}),/процентах/);
 assert.match(nextStep({...base,risk_loss_percent:undefined}),/процентах/);
 assert.match(nextStep({...base,liquidity:undefined}),/доступ/);
 assert.equal(nextStep({...base,risk:'no'}),null);
});
test('Имеющиеся фонды с суммами сохраняются, уточнение заменяет неоднозначную позицию',()=>{
 let p=checkPreferenceEvidence({holdings:[{query:'LQDT',amount:100000},{query:'фонд российских акций',amount:null}]},'В LQDT 100 тысяч и есть фонд российских акций');
 p=checkPreferenceEvidence({holdings:[{query:'FMSA',replace_query:'фонд российских акций',amount:200000}]},'Фонд российских акций — FMSA, в нём 200 тысяч',p);
 assert.deepEqual(p.holdings,[{query:'LQDT',amount:100000},{query:'FMSA',amount:200000}]);
 p=checkPreferenceEvidence({holdings:[{query:'LQDT',remove:true}]},'Убери LQDT, продал его',p);
 assert.deepEqual(p.holdings,[{query:'FMSA',amount:200000}]);
 assert.throws(()=>checkPreferenceEvidence({holdings:[{query:'UNKNOWN'}]},'У меня есть LQDT'));
 assert.throws(()=>checkPreferenceEvidence({holdings:[]},'Подбери фонд',p));
});
test('Локальные данные валидируются при восстановлении',()=>{
 assert.deepEqual(validPreferences({amount:'1000',currency:'RUB',command:'delete',risk:'accept',risk_loss_percent:0}),{currency:'RUB',risk:'no'});
});
test('Валюта суммы риска не подменяется валютой будущих трат',()=>{
 const p=checkPreferenceEvidence({risk_loss_amount:1000,risk_loss_currency:'RUB'},'Готов обсуждать 1000 рублей убытка',{...base,currency:'CNY'});
 assert.equal(p.currency,'CNY');assert.equal(p.risk_loss_currency,'RUB');
 assert.match(nextStep({...base,risk_loss_percent:undefined,risk_loss_amount:1000}),/валют/);
 const no=mergePreferences(p,{risk:'no'});assert.equal(no.risk_loss_currency,undefined);
});
test('Модель не назначает группу и не превращает проценты в выдуманную сумму риска',()=>{
 assert.throws(()=>checkPreferenceEvidence({group:'money_rub'},'Подбери фонд: 100000 рублей на 3 месяца'));
 assert.throws(()=>checkPreferenceEvidence({risk:'no'},'Готов к снижению на 1%'));
 assert.throws(()=>checkPreferenceEvidence({risk_loss_amount:1},'Есть 100000 рублей, готов к снижению на 1%'));
 assert.throws(()=>checkPreferenceEvidence({risk_loss_percent:3},'На 3 месяца, готов к снижению на 1%'));
});
test('Неизвестный точный срок не считается коротким только из условной метки',()=>{
 assert.match(nextStep({...base,horizon_months:undefined}),/сколько месяцев/);
});
