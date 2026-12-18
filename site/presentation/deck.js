const $ = (selector) => document.querySelector(selector);
const memory = [
  ["«Ликвидность»", "Какие расходы у фонда «Ликвидность»?", "4 кандидата", "Ждём выбор фонда"],
  ["Выбор", "LQDT", "Фонд → LQDT", "Тема → расходы"],
  ["Местоимение", "А во что он вкладывает деньги?", "Он → LQDT", "Тема → состав"],
  ["Упрощение", "А если простыми словами?", "Тема → состав LQDT", "Меняется только объяснение"],
];
const trust = [
  [
    "Список",
    "Покажи два фонда денежного рынка в рублях",
    "Каталог → AMNR и MONY",
    "Сохраняем обе позиции и их идентификаторы.",
  ],
  [
    "Ссылка",
    "У какого из них меньше расходы?",
    "«Из них» → 237 и 277",
    "Получаем обе карточки. Сравниваем фактические расходы на одну дату.",
  ],
  [
    "Сравнение",
    "У какого из них меньше расходы?",
    "Меньше у AMNR",
    "На 1 октября 2026 года. Нажмите на тикер, чтобы открыть источник.",
  ],
  [
    "Граница",
    "А что в его составе?",
    "Какой фонд вы имеете в виду?",
    "Два кандидата требуют уточнения. Без значения или общей даты код не назовёт минимум расходов.",
  ],
];
function evidence(i) {
  const [, q, title, comment] = trust[i];
  return (
    phases(trust, i) +
    `<div class="split reveal"><div><h3>«${q}»</h3><strong>${title}</strong><p>${comment}</p></div>
 <div class="bars">${["AMNR", "MONY"].map((name, k) => `<div><a href="https://finmayak.com/funds/${k ? 277 : 237}" target="_blank" rel="noopener">${name} ↗</a> ${i === 2 ? (k ? "0,59" : "0,28") + "%" : i === 1 ? "01.10.2026" : i === 3 ? "?" : "№ " + (k + 1)}<i style="--size:${i === 2 && !k ? 47.46 : 100}%"></i></div>`).join("")}<small>${["Денежный рынок · RUB", "Дата раскрытия расходов", "Фактические расходы, % в год", "Отдельный пример после списка"][i]}</small></div></div>`
  );
}
const slides = [
  [
    "Эксперимент · 0.2.7",
    1,
    "0:00 · Сформулируйте гипотезу. Можно ли оставить весь разговор в браузере?",
    () => `
 <div class="cover"><div><small>Chrome · ФинМаяк</small><h1>Маячок</h1><h3>Можно ли доверить <em>локальной модели</em> разговор о деньгах?</h3><p>AI-ассистент для исследования фондов</p></div><img src="coast.svg" alt="Маяк на скалистом берегу"></div>`,
  ],
  [
    "Вопрос пользователя",
    1,
    "0:18 · Прочитайте вопрос вслух. Что значит «из них» и можно ли сравнить эти цифры?",
    () => `
 <div class="split intro"><div><small>После списка фондов</small><h2>«У какого <em>из них</em> меньше расходы?»</h2><p>Нужно найти обе карточки, понять показатель и сверить даты.</p></div><figure><img src="panel.png" alt="Интерфейс расширения с введённым вопросом"><figcaption>Панель 0.2.7 · пример ввода</figcaption></figure></div>`,
  ],
  [
    "Границы системы",
    1,
    "0:36 · Покажите, что уходит в сеть. Напомните о памяти и коротком контексте.",
    () => `
 <h2>Диалог остаётся <em>в Chrome</em></h2>
 <div class="boundary"><div><small>Устройство пользователя · MV3</small><h3>Боковая панель</h3>История и профиль<hr><h3>Локальная модель</h3>WebGPU · shader-f16</div><div class="network"><small>Внешние источники</small><b>← Hugging Face</b>Веса при загрузке<b>↔ ФинМаяк</b>Адреса страниц и данные фондов</div></div>
 <p>Ограничения — память устройства, скорость и объём контекста.</p>`,
  ],
  [
    "Поиск модели",
    2,
    "0:58 · Сначала кандидаты и сбой Ru-Jev. Шаг → результат Qwen. Это малая синтетическая проба.",
    (i) => `
 <h2>${i ? "Почему <em>Qwen3.5-4B?</em>" : "Кто поймёт <em>всю задачу?</em>"}</h2>
 <div class="split lab"><div>${models.map(([name, n], k) => `<div class="score ${k === 4 ? "winner" : ""}"><span>${name}</span><i style="--size:${(n / 16) * 100}%"></i><b>${n}/16</b></div>`).join("")}<small>Точное совпадение набора действий · синтетика</small></div>
 <div class="reveal">${i ? "<h3>Одна модель</h3>WebLLM · WebGPU · q4f16_1<p>И выбор задачи, и извлечение полей. Даже здесь 7 несовпадений из 16.</p>" : "<h3>За рамками графика</h3><p>Ru-Jev прошла пробу на CPU. В Chrome процесс завершился при загрузке.</p><p>Kai изучил только по описанию файлов.</p>"}</div></div>`,
  ],
  [
    "Эволюция",
    historySteps.length,
    "1:25 · Переключайте пять подходов. От вызова через классификацию и два этапа к смыслу и сессии.",
    evolution,
  ],
  [
    "Путь запроса",
    route.length,
    "2:05 · По шагу на узел. Назовите границу между смыслом и действием. Уточнения могут миновать модель.",
    diagram,
  ],
  [
    "Проверка чисел · реконструкция",
    trust.length,
    "2:39 · От списка к карточкам и расходам. Последний шаг показывает отдельный случай неоднозначности.",
    evidence,
  ],
  [
    "Память · реконструкция",
    memory.length,
    "3:07 · Покажите, какое поле меняется. Последний шаг взят из соседнего сценария.",
    (i) => `
 <h2>Что означает <em>«он»?</em></h2>${phases(memory, i)}
 <div class="split reveal"><h3>«${memory[i][1]}»</h3><div class="state"><small>Состояние сессии</small><b>${memory[i][2]}</b>${memory[i][3]}</div></div>
 <p>Раньше просьба упростить ответ могла вызвать объяснение слова «пай».</p>`,
  ],
  [
    "Проверка результата",
    1,
    "3:28 · 48 вызовов на 35 реплик с генерацией. Замеры одного прогона, не оценка точности.",
    () => `
 <h2>Когда модель <em>не нужна</em></h2>
 <div class="split results"><div><small>Реальный Chrome · 28 диалогов</small><h1>64 <em>из 99</em></h1>реплик без генерации<div class="ratio"></div>На остальные 35 — 48 вызовов</div>
 <div><h3>332 теста</h3>Включая 288 комбинаций с имитацией модели<hr><h3>≈ 2,38 ГБ</h3>Кэш модели в отдельном замере</div></div>
 <p>Прогретый Chrome, диалог № 1 · список 4,317 с → расходы 1,383 с</p>`,
  ],
  [
    "Итог",
    1,
    "3:47 · Модель понимает, код проверяет. Следующий шаг — разные устройства и независимые диалоги.",
    () => `
 <div class="cover end"><div><h2>Модель понимает.<br><em>Код проверяет.</em></h2><p>Дальше — испытания на разных устройствах и независимых диалогах.</p>
 <div class="links"><a href="../index.html">Проект</a><a href="../index.html#install">Установка</a><a href="${repo}">GitHub ↗</a></div></div><img src="coast.svg" alt=""></div>`,
  ],
];
let index, step, start;
const main = $("main");
const pad = (n) => String(n).padStart(2, "0");
function go(n, s = 0) {
  if (!slides[n]) return;
  const [title, count, note, render] = slides[n];
  s = Math.max(0, Math.min(count - 1, s));
  const changed = n !== index;
  const backwards = n < index || (!changed && s < step);
  const focused = document.activeElement.dataset.step;
  index = n;
  step = s;
  history.replaceState(null, "", "#" + (n + 1) + (s ? "." + (s + 1) : ""));
  $("#stage").classList.toggle("dark", [2, 5, 8].includes(n));
  $("#chapter").textContent = title;
  $("#counter").textContent =
    pad(n + 1) + " / 10" + (count > 1 ? " · " + (s + 1) + "/" + count : "");
  $("aside p").textContent = note;
  $("#back").disabled = !n && !s;
  $("#next").disabled = n === slides.length - 1;
  $("nav").innerHTML = slides
    .map(
      ([t], i) =>
        `<a href="#${i + 1}" aria-label="${t}" ${i === n ? 'aria-current="page"' : ""} class="${i <= n ? "filled" : ""}"></a>`,
    )
    .join("");
  main.style.setProperty("--shift", backwards ? "-1.3em" : "1.3em");
  main.innerHTML = '<section class="' + (changed ? "enter" : "") + '">' + render(s) + "</section>";
  if (focused !== undefined && !changed)
    main.querySelector("[aria-pressed=true]")?.focus({ preventScroll: true });
  if (changed) window.scrollTo(0, 0);
}
function move(d) {
  if (step + d < 0) go(index - 1, slides[index - 1]?.[1] - 1);
  else if (step + d >= slides[index][1]) go(index + 1);
  else go(index, step + d);
}
function readHash() {
  const [, n, s] = location.hash.match(/^#(10|[1-9])(?:\.(\d+))?$/) || [];
  go((n || 1) - 1, (s || 1) - 1);
}
window.onhashchange = readHash;
$("#next").onclick = () => move(1);
$("#back").onclick = () => move(-1);
main.onclick = (e) => {
  const b = e.target.closest("[data-step]");
  if (b) go(index, +b.dataset.step);
  else if (!e.target.closest("a,button") && !window.getSelection().toString()) move(1);
};
$("#full").onclick = () =>
  document.fullscreenElement
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen();
function tick() {
  const t = Math.floor((Date.now() - start) / 1000);
  $("time").textContent = pad(Math.floor(t / 60)) + ":" + pad(t % 60);
}
$("#reset").onclick = () => {
  start = Date.now();
  tick();
};
$("#notes").onclick = $("#close").onclick = () => {
  if (!start) $("#reset").click();
  $("aside").hidden = !$("aside").hidden;
};
setInterval(() => {
  if (start) tick();
}, 1000);
document.onkeydown = (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (["ArrowRight", "ArrowLeft", " "].includes(e.key)) {
    e.preventDefault();
    move(e.key === "ArrowLeft" ? -1 : 1);
  }
  if (e.code === "KeyF") $("#full").click();
  if (e.code === "KeyN") $("#notes").click();
  if (e.key === "Escape") $("aside").hidden = true;
  if (e.key === "Home") go(0);
  if (e.key === "End") go(9);
};
readHash();
