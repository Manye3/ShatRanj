import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig({
  plugins: [react()],
  build: {
    // Browser-safe, pure helpers shared with the Node service.
    commonjsOptions: { include: [/node_modules/, /server[\\/](utils|training)[\\/]/] },
  },
  resolve: {
    dedupe: ['chess.js'],
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    fs: { allow: [__dirname, path.resolve(__dirname, '../shared')] },
  },
})
