import type { Figure } from '../worker/messages';
import { loadImage, toCanvas, toJpeg, toThumbnail } from './images';
import type { Project, ProjectPhoto } from './project';

/** Alles außer den großen Bilddaten */
type ProjectRecord = Omit<Project, 'photos' | 'ambient' | 'figure'> & {
  photos: Omit<ProjectPhoto, 'rgba'>[];
  thumbnail: Blob;
};

interface PhotoRecord {
  id: string;
  photos: Blob[];
  ambient: Blob | null;
}

/** Normalen als 16-Bit-Zahlen, halb so groß wie im Arbeitsspeicher */
type FigureRecord = Omit<Figure, 'normals'> & { id: string; normals: Int16Array };

export type ProjectSummary = Pick<Project, 'id' | 'name' | 'updatedAt'> & { thumbnail: Blob; done: boolean };

const STORES = ['projects', 'photos', 'figures'] as const;
type StoreName = (typeof STORES)[number];

let database: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('licht-simulator', 1);
    request.onupgradeneeded = () => {
      for (const name of STORES) request.result.createObjectStore(name, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      database = null;
      reject(request.error);
    };
  });
  return database;
}

const result = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

async function write(action: (store: (name: StoreName) => IDBObjectStore) => void): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORES, 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => {
      const full = transaction.error?.name === 'QuotaExceededError';
      reject(full ? new Error('Der Speicher auf dem Handy ist voll.') : transaction.error);
    };
    action((name) => transaction.objectStore(name));
  });
}

let enabled = true;
/** Für die Einbettung in eine andere App, die Ergebnisse selbst speichert */
export function turnStorageOff(): void {
  enabled = false;
}

/** Speichert ein Projekt. Die Fotos nur bei Bedarf, weil sie groß sind. */
export async function saveProject(project: Project, withPhotos = false): Promise<void> {
  project.updatedAt = Date.now();
  if (!enabled) return;
  const { photos, ambient, figure, ...rest } = project;
  const { width, height, id } = project;
  const thumbnail = await toJpeg(toThumbnail(photos[0].rgba, width, height), 0.85);
  const record: ProjectRecord = { ...rest, thumbnail, photos: photos.map(({ rgba: _, ...photo }) => photo) };

  let photoRecord: PhotoRecord | null = null;
  if (withPhotos) {
    const encode = (rgba: Uint8ClampedArray) => toJpeg(toCanvas(rgba, width, height));
    const blobs: Blob[] = [];
    for (const photo of photos) blobs.push(await encode(photo.rgba));
    photoRecord = { id, photos: blobs, ambient: ambient && (await encode(ambient)) };
  }

  await write((store) => {
    store('projects').put(record);
    if (photoRecord) store('photos').put(photoRecord);
    if (figure) {
      const normals = Int16Array.from(figure.normals, (v) => Math.round(v * 32767));
      store('figures').put({ ...figure, id, normals } satisfies FigureRecord);
    } else {
      store('figures').delete(id);
    }
  });
}

export async function loadProject(id: string): Promise<Project | null> {
  const db = await open();
  const transaction = db.transaction(STORES);
  const [record, photoRecord, figureRecord] = await Promise.all([
    result<ProjectRecord | undefined>(transaction.objectStore('projects').get(id)),
    result<PhotoRecord | undefined>(transaction.objectStore('photos').get(id)),
    result<FigureRecord | undefined>(transaction.objectStore('figures').get(id)),
  ]);
  if (!record || !photoRecord) return null;
  const { thumbnail: _, ...rest } = record;
  const photos: ProjectPhoto[] = [];
  for (const [i, blob] of photoRecord.photos.entries()) {
    photos.push({ ...record.photos[i], rgba: (await loadImage(blob)).rgba });
  }
  return {
    ...rest,
    photos,
    ambient: photoRecord.ambient && (await loadImage(photoRecord.ambient)).rgba,
    figure: figureRecord
      ? {
          width: figureRecord.width,
          height: figureRecord.height,
          albedoImage: figureRecord.albedoImage,
          normals: Float32Array.from(figureRecord.normals, (v) => v / 32767),
        }
      : null,
  };
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const db = await open();
  const transaction = db.transaction(['projects', 'figures']);
  const [records, finished] = await Promise.all([
    result<ProjectRecord[]>(transaction.objectStore('projects').getAll()),
    result(transaction.objectStore('figures').getAllKeys()),
  ]);
  return records
    .map(({ id, name, updatedAt, thumbnail }) => ({ id, name, updatedAt, thumbnail, done: finished.includes(id) }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteProject(id: string): Promise<void> {
  await write((store) => STORES.forEach((name) => store(name).delete(id)));
}
