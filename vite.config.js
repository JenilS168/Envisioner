import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    allowedHosts: [
      '.lhr.life',
      '.lhrtunnel.link',
      '.trycloudflare.com',
      '.loca.lt',
      '.pinggy.link',
      '.pinggy-free.link',
      '.pinggy.net',
    ],
  },
  build: {
    chunkSizeWarningLimit: 750,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('three') || id.includes('@react-three')) return 'vendor-3d';
            if (id.includes('@supabase')) return 'vendor-supabase';
            if (id.includes('lucide-react')) return 'vendor-icons';
            return 'vendor-core';
          }
          return undefined;
        },
      },
    },
  },
  test: {
    // Run in Node — no browser/JSDOM needed for pure geometry + Three.js tests.
    // GLTFExporter's Blob/URL download path is NOT exercised in the test suite
    // (we test the ArrayBuffer directly), so no DOM stub is required.
    environment: 'node',
    include: ['src/__tests__/**/*.test.js'],
  },
})
