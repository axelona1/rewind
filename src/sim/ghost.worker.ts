/**
 * Headless ghost simulation worker (P0 placeholder).
 * Ghost runs will execute here without touching the DOM.
 */
interface WorkerScope {
  onmessage: ((event: MessageEvent<{ type?: string }>) => void) | null;
  postMessage(message: unknown): void;
}

const workerScope = self as unknown as WorkerScope;

workerScope.onmessage = (event) => {
  if (event.data?.type === 'ping') {
    workerScope.postMessage({ type: 'pong' });
  }
};

export {};
