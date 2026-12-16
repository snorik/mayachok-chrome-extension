// WebLLM 0.2.89 reports independent progress for fetching, cache loading and shaders.
export function webLlmProgress(item: { text: string; progress: number }): import('./state').ModelProgress {
  const text = typeof item?.text === 'string' ? item.text : '';
  const stage = text.startsWith('Fetching param cache')
    ? 'fetch'
    : text.startsWith('Loading model from cache')
      ? 'restore'
      : text.startsWith('Loading GPU shader modules')
        ? 'shaders'
        : 'prepare';
  const percent =
    stage !== 'prepare' && Number.isFinite(item?.progress) && item.progress >= 0 && item.progress <= 1
      ? Math.round(item.progress * 100)
      : null;
  return { stage, percent };
}
