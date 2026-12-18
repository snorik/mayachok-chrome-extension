const trace = [
  [
    "Запрос",
    "«Покажи пару фондов денежного рынка в рублях»",
    "В этом ходе зарегистрирована одна локальная генерация. Модель помогает понять задачу, фактические фонды берутся с сайта.",
  ],
  [
    "Каталог",
    "AMNR → 237 · MONY → 277",
    "Фильтры — денежный рынок и рубли. Панель показывает два фонда. Весь первый ход занял 4,317 с.",
  ],
  [
    "Контекст",
    "«У кого из них комиссия пониже?»",
    "Из предыдущего списка берём оба идентификатора. Для этого продолжения в протоколе нет запросов генерации.",
  ],
  [
    "Карточки",
    "actualFeePercent → value + asOf",
    'На 01.10.2026 у <a href="https://finmayak.com/funds/237">AMNR</a> значение 0,28%, у <a href="https://finmayak.com/funds/277">MONY</a> — 0,59%. Ссылки открывают текущие карточки.',
  ],
  [
    "Результат",
    "min(0,28%, 0,59%) → AMNR",
    "Минимальные фактические расходы у AMNR. Возможны дополнительные расходы при покупке и продаже. Весь второй ход занял 1,383 с. Это не инвестиционная рекомендация.",
  ],
];
function interactive(id, render) {
  const element = document.getElementById(id);
  element.innerHTML = render(0);
  element.onclick = (e) => {
    const button = e.target.closest("button[data-step]");
    if (!button) return;
    element.innerHTML = render(+button.dataset.step);
    element.querySelector("[aria-pressed=true]").focus({ preventScroll: true });
  };
}
interactive("diagram", diagram);
interactive("evolution", evolution);
interactive(
  "walk",
  (i) =>
    phases(trace, i) +
    `<div class="lesson reveal"><h3>${trace[i][1]}</h3><p>${trace[i][2]}</p></div>`,
);
document.querySelector("#trials").innerHTML = [
  ...models.map(([name, n, ...rest]) => [name, n + "/16", ...rest]),
  [
    "Ru-Jev",
    "Вне зачёта",
    "FP32 · ONNX",
    "В Bun на CPU граф выполнился на синтетических токенах. При повторной попытке в Chrome процесс завершился на загрузке. Причина неизвестна.",
  ],
  [
    "Decision 2.0 Kai",
    "Без запуска",
    "Проверка файлов",
    "На момент исследования был опубликован q8. Для эксперимента искали q4f16.",
  ],
]
  .map(
    ([name, n, engine, comment]) =>
      `<div class="candidate"><b>${name} · ${n}<small>${engine}</small></b><p>${comment}</p></div>`,
  )
  .join("");
document.querySelector("#commits").innerHTML = [
  ["50025a3", "Контекст разговора, выбор инструментов и база знаний."],
  ["942663c", "Разделение обработки на два этапа."],
  ["d82a7e5", "История и независимая проверка условий без требования дословной цитаты."],
  ["64e7837", "Управление задачами и проверка результата."],
  ["93545c1", "Продолжение после выбора фонда и исправление единиц."],
  ["732dcb5", "Предмет разговора, проверка фондов и возобновление задач в локальной сессии."],
  ["33e9fbe", "Подготовка выпуска 0.2.7."],
]
  .map(([hash, message]) => `<li><a href="${repo}/commit/${hash}">${hash}</a> · ${message}</li>`)
  .join("");
for (const element of document.querySelectorAll("[data-links]")) {
  element.className = "links";
  element.innerHTML = element.dataset.links
    .split(" ")
    .map((item) => {
      const doc = item.startsWith("!");
      const path = doc
        ? "openspec/changes/local-fund-guide/" + item.slice(1) + ".md"
        : "extension/src/" + item + ".ts";
      return `<a href="${repo}/blob/v0.2.7/${path}">${path.split("/").pop()} ↗</a>`;
    })
    .join("");
}
