import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { obfuscatorPlugin } from './electron-vite-obfuscator'

export default defineConfig({
  main: {
    plugins: [
      externalizeDepsPlugin({
        // ESM-only packages must be bundled to CJS for the main process.
        // skinview3d is renderer-only today, but listing it here documents
        // the ESM-only constraint (same reason as uuid/zod/msmc).
        exclude: ['uuid', 'zod', 'msmc', 'skinview3d']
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
