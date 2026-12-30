import type { Ball, SolveInput } from '../core/types';

/** Fertig berechnete Figur, so wie die Licht-Ansicht sie braucht */
export interface Figure {
  width: number;
  height: number;
  normals: Float32Array;
  albedoImage: Uint8Array;
}

export interface ImageSet {
  width: number;
  height: number;
  images: Uint8ClampedArray[];
}

/** Aufgaben für den Hintergrund-Rechner: was hineingeht und was herauskommt */
export interface Jobs {
  demo: { input: null; output: SolveInput & { trueNormals: Float32Array } };
  align: {
    input: ImageSet;
    output: { images: Uint8ClampedArray[]; warnings: string[] };
  };
  mask: {
    input: ImageSet & { ball: Ball | null; suggest: boolean };
    output: { brightest: Uint8ClampedArray; mask: Uint8Array | null };
  };
  solve: { input: SolveInput; output: Figure };
}

export type JobName = keyof Jobs;

export type WorkerResponse =
  | { type: 'progress'; fraction: number }
  | { type: 'done'; output: Jobs[JobName]['output'] }
  | { type: 'error'; message: string };
