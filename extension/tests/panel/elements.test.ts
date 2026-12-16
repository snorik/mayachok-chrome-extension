// @vitest-environment happy-dom
import { expect, test } from 'vitest';
import markup from '../../panel.html?raw';

test('Элементы управления соответствуют разметке боковой панели', async () => {
  const page = new DOMParser().parseFromString(markup.slice(markup.indexOf('<body')), 'text/html');
  page.querySelectorAll('script').forEach((script) => script.remove());
  document.body.innerHTML = page.body.innerHTML;
  const { ui } = await import('../../src/panel/elements');
  expect(ui.question.form).toBe(ui.form);
  expect(ui.send.form).toBe(ui.form);
  expect(ui.dialog.contains(ui.clearModel)).toBe(true);
});
