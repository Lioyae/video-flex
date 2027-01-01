import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'node:path'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      'node:crypto': resolve(import.meta.dirname, 'src/shims/crypto.ts')
    }
  },
  server: {
    port: 5175,
    fs: {
      allow: [resolve(import.meta.dirname, '..')]
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
})
