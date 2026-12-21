import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

const fontCache = (name: string, urlPattern: RegExp) => ({
  urlPattern,
  handler: 'CacheFirst' as const,
  options: { cacheName: name, expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 }, cacheableResponse: { statuses: [0, 200] } },
})

// GitHub Pages에서는 https://<계정>.github.io/<저장소>/ 아래에서 열린다. 배포 워크플로가 vite build --base로 넘기고,
// 매니페스트의 start_url·scope는 비워 두면 플러그인이 그 base를 쓴다
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      manifest: {
        name: '바로서가',
        short_name: '바로서가',
        description: '칸별 스캔으로 잘못 꽂힌 책을 찾는 서가정리 앱',
        display: 'standalone',
        theme_color: '#153974',
        background_color: '#F6F7FB',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,webmanifest,woff2}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        navigateFallbackDenylist: [/\/guide\//],
        runtimeCaching: [
          fontCache('google-fonts', /^https:\/\/fonts\.googleapis\.com\/.*/i),
          fontCache('gstatic-fonts', /^https:\/\/fonts\.gstatic\.com\/.*/i),
        ],
      },
    }),
  ],
  build: {
    rollupOptions: {
      input: { main: 'index.html', guide: 'guide/index.html' },
    },
  },
})
