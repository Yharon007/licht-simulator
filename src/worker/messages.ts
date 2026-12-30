import type { Photo, SolveInput } from '../core/types';

export type WorkerRequest = { type: 'demo' } | { type: 'solve'; input: SolveInput };

/** Fertig berechnete Figur, so wie die Licht-Ansicht sie braucht */
export interface Figure {
  width: number;
  height: number;
  normals: Float32Array;
  albedoImage: Uint8Array;
}

export type WorkerResponse =
  | { type: 'demo'; scene: SolveInput & { photos: Photo[]; trueNormals: Float32Array } }
  | { type: 'progress'; fraction: number }
  | { type: 'solved'; figure: Figure }
  | { type: 'error'; message: string };
