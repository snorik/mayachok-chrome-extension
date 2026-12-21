const $ = (selector) => document.querySelector(selector);
const slides = [
  {
    title: "Маячок для Chrome",
    note: "Откройте боковую панель на ФинМаяке. При первом запуске расширение загружает Qwen и сохраняет файлы в кэше Chrome. Модель работает на устройстве через WebLLM и WebGPU.",
    html: `
      <div class="cover">
        <div>
          <h1>Маячок</h1>
          <h3>Чат о фондах на ФинМаяке</h3>
          <p>В боковой панели Chrome можно подобрать фонды по своим условиям, узнать их состав и сравнить расходы.</p>
          <dl class="engine">
            <dt>Модель</dt><dd>Qwen работает в браузере</dd>
            <dt>Источник</dt><dd>Каталог и карточки фондов</dd>
          </dl>
        </div>
        <img src="coast.svg" alt="Маяк на скалистом берегу">
      </div>`,
  },
  {
    title: "Как Маячок сравнивает фонды",
    note: "Допустим, в чате уже есть список фондов. Модель определяет, что пользователь хочет сравнить расходы. Расширение проверяет, о каких фондах речь, и выполняет сравнение. Если значения совпадают, оно сообщает об этом.",
    html: `
      <h2>«У кого из них расходы ниже?»</h2>
      <dl class="algorithm">
        <dt>Вопрос</dt><dd>Qwen распознаёт просьбу сравнить расходы фондов из предыдущего ответа.</dd>
        <dt>Данные</dt><dd>Расширение заново запрашивает карточки этих фондов на ФинМаяке.</dd>
        <dt>Проверка</dt><dd>Код проверяет, есть ли у всех фондов данные о расходах на одну дату.</dd>
        <dt>Ответ</dt><dd>Маячок показывает, где расходы ниже, или объясняет, почему сравнить их нельзя. К ответу добавляет ссылки на карточки.</dd>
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
