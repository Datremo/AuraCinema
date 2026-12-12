import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// No global COOP/COEP headers on purpose: movi-player runs single-threaded
// (Asyncify) WASM and does not need cross-origin isolation, and forcing it
// would break the YouTube IFrame embed.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  optimizeDeps: {
    // movi-player ships a large embedded-WASM bundle; let Vite serve it as-is.
    exclude: ['movi-player'],
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 6000,
  },
})
