import type { WorkerRequest, WorkerResponse } from './messages';
import SolveWorker from './solve.worker?worker';

type Answer<T extends WorkerRequest['type']> = Extract<
  WorkerResponse,
  { type: T extends 'demo' ? 'demo' : 'solved' }
>;

/** Schickt eine Aufgabe an den Hintergrund-Rechner. Abbruch über `signal`. */
export function runJob<R extends WorkerRequest>(
  request: R,
  signal: AbortSignal,
  onProgress: (fraction: number) => void = () => {},
): Promise<Answer<R['type']>> {
  return new Promise((resolve, reject) => {
    const worker = new SolveWorker();
    const stop = () => {
      worker.terminate();
      signal.removeEventListener('abort', abort);
    };
    const abort = () => {
      stop();
      reject(signal.reason);
    };
    signal.addEventListener('abort', abort);
    worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
      if (data.type === 'progress') return onProgress(data.fraction);
      stop();
      if (data.type === 'error') reject(new Error(data.message));
      else resolve(data as Answer<R['type']>);
    };
    worker.onerror = (event) => {
      stop();
      reject(new Error(event.message || 'Der Hintergrund-Rechner ist abgestürzt.'));
    };
    worker.postMessage(request);
  });
}
