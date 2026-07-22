import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { obfuscatorPlugin } from './electron-vite-obfuscator'

export default defineConfig({
  main: {
    plugins: [
      externalizeDepsPlugin({
        exclude: ['uuid', 'zod', 'msmc']
      }),
      obfuscatorPlugin()
    ]
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    plugins: [react()]
  }
})
