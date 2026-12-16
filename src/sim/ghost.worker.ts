import { simulateGhostSpec, simulateRunGhostSpec } from './ghosts';
import type { GhostWorkerRequest, GhostWorkerResponse } from './types';

interface WorkerScope {
  onmessage: ((event: MessageEvent<GhostWorkerRequest>) => void) | null;
  postMessage(message: GhostWorkerResponse): void;
}

const workerScope = self as unknown as WorkerScope;

workerScope.onmessage = (event) => {
  const data = event.data;
  if (!data || (data.type !== 'simulate' && data.type !== 'simulate-run')) {
    return;
  }

  try {
    const ghosts = data.specs.map((spec) =>
      data.type === 'simulate'
        ? simulateGhostSpec(data.spotId, data.params, spec)
        : simulateRunGhostSpec(data.run, data.params, spec),
    );
    workerScope.postMessage({ type: 'result', jobId: data.jobId, ghosts });
  } catch (error) {
    workerScope.postMessage({
      type: 'error',
      jobId: data.jobId,
      message: error instanceof Error ? error.message : String(error),
    });
  }
};

export {};
