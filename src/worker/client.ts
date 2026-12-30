import type { JobName, Jobs, WorkerResponse } from './messages';
import SolveWorker from './solve.worker?worker';

/** Schickt eine Aufgabe an den Hintergrund-Rechner. Abbruch über `signal`. */
export function runJob<N extends JobName>(
  name: N,
  input: Jobs[N]['input'],
  signal: AbortSignal,
  onProgress: (fraction: number) => void = () => {},
): Promise<Jobs[N]['output']> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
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
      else resolve(data.output as Jobs[N]['output']);
    };
    worker.onerror = (event) => {
      stop();
      reject(new Error(event.message || 'Der Hintergrund-Rechner ist abgestürzt.'));
    };
    worker.postMessage({ name, input });
  });
}
