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
