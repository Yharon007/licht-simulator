import { albedoToImage, solve } from '../core/photometric';
import { DEMO_LIGHTS, demoAlbedo, renderSphere } from '../core/synthetic';
import type { WorkerRequest, WorkerResponse } from './messages';

const post = (message: WorkerResponse, transfer: Transferable[] = []) =>
  self.postMessage(message, { transfer });

self.onmessage = ({ data }: MessageEvent<WorkerRequest>) => {
  try {
    if (data.type === 'demo') {
      const scene = renderSphere({ size: 640, lights: DEMO_LIGHTS, albedoAt: demoAlbedo });
      post(
        { type: 'demo', scene },
        scene.photos.map((photo) => photo.rgba.buffer),
      );
      return;
    }
    const result = solve(data.input, (fraction) => post({ type: 'progress', fraction }));
    const albedoImage = albedoToImage(result, data.input.mask);
    const { width, height, normals } = result;
    post({ type: 'solved', figure: { width, height, normals, albedoImage } }, [
      normals.buffer,
      albedoImage.buffer,
    ]);
  } catch (error) {
    post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
