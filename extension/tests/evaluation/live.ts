// Исполняется только вручную в DevTools панели. История пользователя не читается и не изменяется.
import { evaluate } from './run';
import { independent, controls, smoke, auditScenarios, continuity } from './scenarios';
import type { QuestionContext } from '../../src/application/context';
import { isFinmayak } from '../../src/browser/site-context';

export async function run(
  start = 0,
  count = controls.length,
  progress?: (completed: number, requests: number, failed: string[]) => void,
  reopen = true,
  repeats = 3,
) {
  const active = async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  const tab = await active();
  const requireSite = async () => {
    const current = await active();
    if (!isFinmayak(current?.url) || current?.id !== tab.id || current.url !== tab.url)
      throw Error('Вкладка изменилась');
  };
  let requests = 0;
  const generator: QuestionContext['generator'] = async (prompt, options) => {
    requests++;
    const response = await chrome.runtime.sendMessage({
      target: 'coordinator',
      action: 'generate',
      tabId: tab.id,
      prompt,
      options: { ...options, progressId: crypto.randomUUID() },
    });
    if (response.error) throw Error(response.error);

    return response.result;
  };
  const reports = [];
  for (let repeat = 0; repeat < repeats; repeat++)
    for (const scenario of [...controls, ...independent, ...smoke, ...auditScenarios, ...continuity].slice(
      start,
      start + count,
    )) {
      await requireSite();
      reports.push(await evaluate(scenario, { generator, requireSite, siteUrl: tab.url ?? null }, reopen));
      progress?.(
        reports.length,
        requests,
        reports.filter((r) => !r.pass).map((r) => r.name),
      );
    }
  return reports;
}
Object.assign(globalThis, { evaluateMayachok: run });
