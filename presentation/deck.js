const $ = (selector) => document.querySelector(selector);
const slides = [
  {
    title: "Локальный чат",
    note: "Это личный технический эксперимент. Мне было интересно запустить модель прямо в расширении Chrome и связать её с данными ФинМаяка.",
    html: `
      <div class="cover">
        <div>
          <h1>Маячок</h1>
          <h3>Локальный чат о фондах</h3>
          <p>Мне было интересно запустить агента прямо в расширении Chrome.</p>
          <dl class="engine">
            <dt>Движок</dt><dd>WebLLM через WebGPU</dd>
            <dt>Модель</dt><dd>Qwen3.5-4B</dd>
          </dl>
        </div>
        <img src="coast.svg" alt="Маяк на скалистом берегу">
      </div>`,
  },
  {
    title: "Как работает агент",
    note: "Если пользователь выбирает фонд из списка, код уже знает, какую задачу продолжить. Для свободного вопроса Qwen возвращает описание задачи в JSON. Инструменты вызывает код расширения.",
    html: `
      <h2>Как работает агент</h2>
      <dl class="algorithm">
        <dt>Контекст</dt><dd>Агент проверяет, можно ли понять вопрос по истории чата.</dd>
        <dt>Разбор</dt><dd>Если контекста мало, <strong>Qwen</strong> возвращает задачу и параметры в JSON.</dd>
        <dt>Выполнение</dt><dd>Код проверяет параметры, выбирает инструмент и при необходимости запрашивает данные ФинМаяка.</dd>
        <dt>Ответ</dt><dd>Агент проверяет результат и обновляет контекст. Если данных мало, задаёт уточняющий вопрос.</dd>
      </dl>`,
  },
];
let index, start;
const main = $("main");
const pad = (n) => String(n).padStart(2, "0");
function go(n) {
  if (!slides[n]) return;
  const { note, html } = slides[n];
  main.style.setProperty("--shift", n < index ? "-1.3em" : "1.3em");
  index = n;
  history.replaceState(null, "", "#" + (n + 1));
  $("#stage").classList.toggle("dark", n === 1);
  $("aside p").textContent = note;
  $("#back").disabled = n === 0;
  $("#next").disabled = n === slides.length - 1;
  $("nav").innerHTML = slides
    .map(({ title }, i) =>
      `<a href="#${i + 1}" aria-label="${title}" ${i === n ? 'aria-current="page"' : ""} class="${i <= n ? "filled" : ""}"></a>`,
    )
    .join("");
  main.innerHTML = `<section class="enter">${html}</section>`;
  window.scrollTo(0, 0);
}
function move(d) {
  go(index + d);
}
function readHash() {
  const n = Number(location.hash.slice(1)) - 1;
  go(slides[n] ? n : 0);
}
window.onhashchange = readHash;
$("#next").onclick = () => move(1);
$("#back").onclick = () => move(-1);
main.onclick = () => {
  if (!window.getSelection().toString()) move(1);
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
  if (e.key === "End") go(slides.length - 1);
};
readHash();
