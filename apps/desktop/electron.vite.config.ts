import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

const shared = resolve(__dirname, '../../packages/shared/src/index.ts')

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ['@game-helper/shared'] })],
    resolve: { alias: { '@game-helper/shared': shared } }
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: ['@game-helper/shared'] })],
    resolve: { alias: { '@game-helper/shared': shared } }
  },
  renderer: {
    resolve: { alias: { '@game-helper/shared': shared } },
    plugins: [react()],
    server: { fs: { allow: [resolve(__dirname, '../..')] } }
  }
})
