export default defineNuxtConfig({
  compatibilityDate: '2026-01-01',
  ssr: false,
  devtools: { enabled: false },
  devServer: { port: 8110 },
  telemetry: false,
  app: {
    head: {
      title: 'ScienseFictionWalker — 星間連絡船の湾',
      htmlAttrs: { lang: 'ja' },
      meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1' }],
    },
  },
  vite: { build: { chunkSizeWarningLimit: 1500 }, optimizeDeps: { include: ['three'] } },
})
