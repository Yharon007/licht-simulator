import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  // Relative Pfade: läuft unter jeder Adresse, auch in einem Unterordner
  base: './',
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png,jpg,woff2}'] },
      manifest: {
        name: 'Licht-Simulator',
        short_name: 'Licht-Sim',
        description: 'Sehen, wo beim Bemalen Highlights und Schatten hinkommen.',
        lang: 'de',
        display: 'standalone',
        start_url: './',
        scope: './',
        background_color: '#262626',
        theme_color: '#262626',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
});
