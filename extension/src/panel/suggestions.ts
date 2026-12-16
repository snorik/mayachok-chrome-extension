// Подсказки — необязательные примеры в placeholder пустого поля; контекст приходит из проверенного результата инструмента.
const START = [
  'Например: что такое фонд денежного рынка?',
  'Например: расскажи о составе и расходах фонда LQDT',
  'Например: покажи фонды денежного рынка в рублях',
  'Например: хочу подобрать фонд по своим условиям',
];
const CONTINUE = [
  'А что внутри этого фонда?',
  'Сравни расходы',
  'Почему ты советуешь этот фонд?',
  'Какие риски у этого фонда?',
];
const safe = (value) =>
  typeof value === 'string' && value.trim() && value.length <= 100 && !/[<>\x00-\x1f\x7f]/.test(value);

export function getHints(funds = [], answered = false) {
  const named = funds
    .filter((f) => Number.isSafeInteger(f?.id) && f.id > 0 && f.url === `https://finmayak.com/funds/${f.id}`)
    .map((f) => [f.ticker, f.isin].find(safe) || [f.name].find(safe))
    .filter(Boolean);
  const names = [...new Set(named)].slice(0, 2);
  if (!names.length) return answered ? [...CONTINUE, ...START] : START;
  const first = names[0];
  return [
    `Например: покажи состав фонда ${first}`,
    `Например: какие расходы и условия выхода у фонда ${first}?`,
    names[1] ? `Например: какие расходы у фонда ${names[1]}?` : CONTINUE[1],
    ...CONTINUE.slice(2),
  ];
}

// Смена без резкого скачка: короткое затухание, если движение не уменьшено.
export function createHintCycle(field, reducedMotion = () => false) {
  let hints = START;
  let index = 0;
  let timer = null;
  let transition = null;
  let pendingText = null;
  const cancelTransition = () => {
    clearTimeout(transition);
    transition = null;
    if (pendingText !== null) field.placeholder = pendingText;
    pendingText = null;
    field.classList.remove('hint-fade');
  };
  field.addEventListener('focus', cancelTransition);
  field.addEventListener('input', cancelTransition);
  const apply = () => {
    const text = hints[index % hints.length];
    cancelTransition();
    if (reducedMotion() || field.value !== '' || document.activeElement === field) {
      field.placeholder = text;
      return;
    }
    pendingText = text;
    field.classList.add('hint-fade');
    transition = setTimeout(() => {
      transition = null;
      field.placeholder = text;
      pendingText = null;
      field.classList.remove('hint-fade');
    }, 120);
  };
  return {
    set(next, { keep = false } = {}) {
      hints = next.length ? next : START;
      if (!keep) index = 0;
      apply();
    },
    next() {
      index++;
      apply();
    },
    start() {
      this.stop();
      timer = setInterval(() => {
        if (field.value === '' && document.activeElement !== field) this.next();
      }, 7000);
    },
    stop() {
      clearInterval(timer);
      timer = null;
      cancelTransition();
    },
  };
}
