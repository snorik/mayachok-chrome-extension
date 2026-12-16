import type { Engine } from '../../src/llm/types';
export const unusedEngine: Engine = {
  chat: {
    completions: {
      create: async () => {
        throw new Error('Вызов модели не ожидался');
      },
    },
  },
};
