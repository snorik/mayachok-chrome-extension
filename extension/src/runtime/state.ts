export interface ModelProgress {
  stage: 'fetch' | 'restore' | 'shaders' | 'prepare' | 'download' | 'launch';
  percent?: number | null;
  overallLoaded?: number;
  overallTotal?: number;
}

export type ModelState =
  | { phase: 'idle' | 'starting' | 'ready' | 'deleting' | 'paused' }
  | { phase: 'loading'; progress: ModelProgress }
  | { phase: 'error'; error: 'webgpu' | 'resources' | 'interrupted' };

type PanelCall = typeof import('../llm/panel-adapter').generatePanelCall;
export interface RuntimeResults {
  state: ModelState;
  clear: ModelState;
  prepare: ModelState;
  retry: ModelState;
  cancel: boolean;
  generate: Awaited<ReturnType<PanelCall>>;
}
export type RuntimeResponse<T> = { error?: never; result: T } | { error: string; result?: never };
type WorkerAction =
  | { action: 'prepare' | 'state' | 'clear'; retry?: boolean; prompt?: never; options?: never }
  | { action: 'generate'; retry?: never; prompt: Parameters<PanelCall>[1]; options: Parameters<PanelCall>[2] };

export type WorkerRequest = { id: number } & WorkerAction;
export type WorkProgress = { target: 'answer-progress'; progressId: string; stage: 'topic' | 'chat' | 'arguments' };
export type WorkerReply =
  | WorkProgress
  | { state: ModelState }
  | ({ id: number } & RuntimeResponse<ModelState | RuntimeResults['generate']>);
export type ExtensionMessage =
  | WorkProgress
  | { target: 'runtime-state'; state: ModelState }
  | ({ target: 'coordinator' } & (
      | { action: 'state' | 'retry' | 'cancel' | 'clear' }
      | (Extract<WorkerAction, { action: 'generate' }> & { tabId: number })
    ))
  | ({ target: 'model-runtime' } & (WorkerAction | { action: 'cancel' }));
