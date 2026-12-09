import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

function disableViteClientWsPlugin(): Plugin {
  let wsDisabled = false;
  return {
    name: 'disable-vite-client-ws',
    apply: 'serve',
    enforce: 'post',
    configResolved(config) {
      wsDisabled = config.server.hmr === false || config.server.ws === false;
    },
    transform(code, id) {
      if (!wsDisabled) return;
      const cleanId = id.split('?')[0];
      if (cleanId.endsWith('/vite/dist/client/client.mjs') || cleanId.endsWith('/@vite/client')) {
        const next = code.replace(
          /let wsTransport = createWebSocketModuleRunnerTransport\(\{[\s\S]*?\}\);/,
          'let wsTransport = { async connect() {}, async disconnect() {}, send() {} };',
        );
        if (next !== code) {
          return {code: next, map: null};
        }
      }
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      disableViteClientWsPlugin(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.svg', 'favicon-32.png', 'apple-touch-icon.png', 'bk-icon.svg'],
        manifest: {
          id: '/',
          name: 'JOSS & Buku Kunjung DP Jember 1',
          short_name: 'JOSS & BK',
          description: 'Sistem Penjualan Yakult DP Jember 1 dan Buku Kunjung Yakult Lady yang tetap berjalan offline.',
          theme_color: '#0C2D57',
          background_color: '#F4F5F7',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          lang: 'id',
          icons: [
            {src: '/joss-icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any'},
            {src: '/joss-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any'},
            {src: '/joss-icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable'},
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,mjs,css,html,ico,png,svg,woff,woff2}'],
          // Fitur berat jarang dipakai / khusus admin tetap tersedia offline setelah dibuka (lewat runtimeCaching),
          // tanpa memaksa HP level entri mengunduh ~4 MB di awal instalasi PWA.
          globIgnores: [
            '**/pdf.worker*',
            '**/pdf-*.js',
            '**/vendor-xlsx*',
            '**/jspdf*',
            '**/vendor-html2canvas*',
            '**/purify.es*',
            '**/index.es*',
            '**/PresentasiView*',
            '**/ArchiveEditor*',
          ],
          maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
          navigateFallback: 'index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/joss-api\//, /^\/bk-viewer\.html/],
          runtimeCaching: [
            {
              urlPattern: /^\/assets\/.*\.(?:js|mjs|css)$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'app-lazy-assets-cache',
                expiration: {maxEntries: 80, maxAgeSeconds: 60 * 60 * 24 * 30},
                cacheableResponse: {statuses: [0, 200]},
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365},
                cacheableResponse: {statuses: [0, 200]},
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365},
                cacheableResponse: {statuses: [0, 200]},
              },
            },
            {
              urlPattern: /^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|unpkg\.com)\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'cdn-libs-cache',
                expiration: {maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 180},
                cacheableResponse: {statuses: [0, 200]},
              },
            },
            {
              urlPattern: /^https:\/\/tile\.openstreetmap\.org\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'osm-tiles-cache',
                expiration: {maxEntries: 400, maxAgeSeconds: 60 * 60 * 24 * 30},
                cacheableResponse: {statuses: [0, 200]},
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
          type: 'module',
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio environment
      hmr: false,
      ws: false,
      allowedHosts: true,
    },
    build: {
      chunkSizeWarningLimit: 600,
      rollupOptions: {
        input: {
          main: path.resolve(import.meta.dirname, 'index.html'),
          bkViewer: path.resolve(import.meta.dirname, 'bk-viewer.html'),
        },
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (id.includes('react/') || id.includes('react-dom/') || id.includes('scheduler/')) {
                return 'vendor-react';
              }
              if (id.includes('recharts') || id.includes('/d3-') || id.includes('victory-vendor')) {
                return 'vendor-charts';
              }
              if (id.includes('lucide-react')) {
                return 'vendor-lucide';
              }
              if (id.includes('xlsx')) {
                return 'vendor-xlsx';
              }
              if (id.includes('html2canvas')) {
                return 'vendor-html2canvas';
              }
              if (id.includes('motion')) {
                return 'vendor-motion';
              }
              if (id.includes('@supabase')) {
                return 'vendor-supabase';
              }
            }
          },
        },
      },
    },
  };
});
