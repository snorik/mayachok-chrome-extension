import { test, expect } from 'vitest';
import { webLlmProgress } from '../../src/runtime/model-progress.ts';

test('этапы WebLLM не выдаются за общий непрерывный процент', () => {
  expect(webLlmProgress({ text: 'Fetching param cache[1/30]:', progress: 0.93 })).toEqual({
    stage: 'fetch',
    percent: 93,
  });
  expect(webLlmProgress({ text: 'Loading model from cache[1/30]:', progress: 0.12 })).toEqual({
    stage: 'restore',
    percent: 12,
  });
  expect(webLlmProgress({ text: 'Loading GPU shader modules[1/10]:', progress: 0.4 })).toEqual({
    stage: 'shaders',
    percent: 40,
  });
  expect(webLlmProgress({ text: 'Unknown stage', progress: 0.5 })).toEqual({ stage: 'prepare', percent: null });
  expect(webLlmProgress({ text: 'Loading model from cache[1/30]:', progress: 2 })).toEqual({
    stage: 'restore',
    percent: null,
  });
});
