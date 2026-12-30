import { defineConfig } from 'vite';

/** Eine lesbare Datei samt Hintergrund-Rechner, ohne eigene Seite */
export default defineConfig({
  publicDir: false,
  plugins: [
    {
      name: 'worker-inline',
      enforce: 'pre',
      transform: (code, id) => (id.endsWith('worker/client.ts') ? code.replace("?worker'", "?worker&inline'") : null),
    },
  ],
  build: {
    outDir: 'dist-embed',
    minify: false,
    lib: { entry: 'src/embed.ts', formats: ['iife'], name: 'Licht', fileName: () => 'licht.js' },
  },
});
