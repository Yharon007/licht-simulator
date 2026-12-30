import { applyShift, checkAlignment, findShifts } from '../core/align';
import { brightestImage, suggestMask } from '../core/mask';
import { albedoToImage, solve } from '../core/photometric';
import { DEMO_LIGHTS, demoAlbedo, renderSphere } from '../core/synthetic';
import type { JobName, Jobs, WorkerResponse } from './messages';

type Progress = (fraction: number) => void;

const jobs: { [N in JobName]: (input: Jobs[N]['input'], progress: Progress) => Jobs[N]['output'] } = {
  demo: () => renderSphere({ size: 640, lights: DEMO_LIGHTS, albedoAt: demoAlbedo }),

  align({ images, width, height }, progress) {
    const result = findShifts(images, width, height, progress);
    return {
      images: images.map((image, i) => applyShift(image, width, height, result.shifts[i])),
      warnings: checkAlignment(result, width, height),
    };
  },

  mask({ images, width, height, ball, suggest }) {
    const brightest = brightestImage(images);
    return { brightest, mask: suggest ? suggestMask(brightest, width, height, ball) : null };
  },

  solve(input, progress) {
    const result = solve(input, progress);
    const { width, height, normals } = result;
    return { width, height, normals, albedoImage: albedoToImage(result, input.mask) };
  },
};

const post = (message: WorkerResponse) => self.postMessage(message);

self.onmessage = ({ data }: MessageEvent<{ name: JobName; input: never }>) => {
  try {
    const output = jobs[data.name](data.input, (fraction) => post({ type: 'progress', fraction }));
    post({ type: 'done', output });
  } catch (error) {
    post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
