// Исполняется только вручную в DevTools панели. История пользователя не читается и не изменяется.
import { evaluate } from './run';
import { smoke, variations, auditScenarios, continuity } from './scenarios';
import type { QuestionContext } from '../../src/application/context';
import { isFinmayak } from '../../src/browser/site-context';

export async function run(
  start = 0,
  count = smoke.length,
  progress?: (completed: number, requests: number, failed: string[]) => void,
) {
  const active = async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  const tab = await active();
  const requireSite = async () => {
    const current = await active();
    if (!isFinmayak(current?.url) || current?.id !== tab.id || current.url !== tab.url)
      throw Error('Вкладка изменилась');
  };
  const cache = new Map<string, Awaited<ReturnType<QuestionContext['generator']>>>();
  let requests = 0;
  const generator: QuestionContext['generator'] = async (prompt, options) => {
    const key = JSON.stringify([prompt, options]);
    if (cache.has(key)) return structuredClone(cache.get(key));
    requests++;
    const response = await chrome.runtime.sendMessage({
      target: 'coordinator',
      action: 'generate',
      tabId: tab.id,
      prompt,
      options: { ...options, progressId: crypto.randomUUID() },
    });
    if (response.error) throw Error(response.error);
    if ('tools' in options && options.tools[0]?.function.name === 'interpret_turn')
      cache.set(key, structuredClone(response.result));
    return response.result;
  };
  const reports = [];
  for (const scenario of [...smoke, ...variations(), ...auditScenarios, ...continuity].slice(start, start + count)) {
    await requireSite();
    reports.push(await evaluate(scenario, { generator, requireSite, siteUrl: tab.url ?? null }));
    progress?.(
      reports.length,
      requests,
      reports.filter((r) => !r.pass).map((r) => r.name),
    );
  }
  return reports;
}
Object.assign(globalThis, { evaluateMayachok: run });
