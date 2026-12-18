// Статус на месте будущего ответа: описание реального действия, без технических имён.
const LABELS: Record<string, string> = {
  think: 'Разбираю вопрос…',
  route: 'Выбираю, как ответить…',
  plan: 'Определяю, о каких фондах речь…',
  review: 'Проверяю, достаточно ли данных для ответа…',
  clarify: 'Формулирую уточняющий вопрос…',
  chat: 'Формулирую ответ…',
  arguments: 'Уточняю параметры запроса…',
  topic: 'Определяю тему для поиска в справочнике…',
  update_preferences: 'Проверяю условия…',
  cash_flow: 'Рассчитываю операции…',
  holding_allocation: 'Считаю доли позиций…',
  search_knowledge: 'Ищу материалы в базе знаний ФинМаяка…',
  get_assistant_capabilities: 'Подбираю примеры вопросов…',
  research_site: 'Проверяю раздел ФинМаяка…',
  get_funds: 'Получаю список фондов из каталога…',
  get_market_summary: 'Проверяю данные о рынке фондов…',
  get_fund_groups: 'Проверяю группы фондов…',
  get_company_details: 'Проверяю данные управляющей компании…',
  explain_fund_term: 'Беру объяснение из справочника ФинМаяка…',
  search_payout_terms: 'Проверяю условия выплат в карточках фондов…',
  get_fund_details: 'Проверяю подробности фонда на ФинМаяке…',
  select_funds: 'Выбираю фонды для сравнения…',
  compare: 'Сравниваю показатели фондов…',
  compare_named_funds: 'Сравниваю данные названных фондов…',
  compare_fund_holdings: 'Проверяю пересечения составов…',
  calculate_conditional: 'Рассчитываю по указанным условиям…',
  historical_windows: 'Изучаю исторические периоды…',
  calculate_historical_period: 'Проверяю доходности за выбранный период…',
  calculate_sequence: 'Рассчитываю последовательные изменения…',
  calculate_external_expenses: 'Рассчитываю указанные расходы…',
  prepare: 'Готовлю ответ…',
};
export const UNKNOWN_TOOL_LABEL = 'Делаю дополнительную проверку…';
export const UNKNOWN_TOOL_ANSWER =
  'Это действие я пока не могу выполнить проверенным способом. Могу разобрать названный фонд, найти фонды в каталоге или уточнить условия подбора — напишите, что выбрать. Не является инвестиционной рекомендацией';

export function describeTool(name: unknown) {
  return typeof name === 'string' && Object.hasOwn(LABELS, name) ? LABELS[name] : UNKNOWN_TOOL_LABEL;
}
