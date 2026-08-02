/**
 * electron-vite obfuscation plugin using javascript-obfuscator.
 *
 * Obfuscates main + preload output JS files in production builds.
 * Runs after bundle is written via the closeBundle hook.
 */

import javascriptObfuscator from 'javascript-obfuscator'
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'fs'
import { resolve, join, relative } from 'path'

const { obfuscate } = javascriptObfuscator

function walkJsFiles(dir: string): string[] {
  const results: string[] = []
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        results.push(...walkJsFiles(full))
      } else if (entry.name.endsWith('.js')) {
        results.push(full)
      }
    }
  } catch { /* dir may not exist yet */ }
  return results
}

export function obfuscatorPlugin(): {
  name: string
  apply: 'build'
  closeBundle(this: { meta?: { rollupVersion?: string } }): void
} {
  return {
    name: 'electron-obfuscator',
    apply: 'build',

    closeBundle() {
      const outDir = resolve('out/main')

      if (!existsSync(outDir)) return

      const jsFiles = walkJsFiles(outDir)

      if (jsFiles.length === 0) {
        console.log('  [obfuscator] No JS files found in out/main/')
        return
      }

      console.log(`  [obfuscator] Obfuscating ${jsFiles.length} file(s)...`)

      for (const file of jsFiles) {
        try {
          const code = readFileSync(file, 'utf-8')
          const rel = relative(resolve('.'), file)

          const result = obfuscate(code, {
            compact: true,
            controlFlowFlattening: true,
            controlFlowFlatteningThreshold: 0.3,
            deadCodeInjection: false,
            debugProtection: false,
            disableConsoleOutput: false,
            identifierNamesGenerator: 'hexadecimal',
            numbersToExpressions: true,
            renameGlobals: false,
            selfDefending: false,
            simplify: true,
            splitStrings: false,
            splitStringsChunkLength: 10,
            stringArray: true,
            stringArrayCallsTransform: true,
            stringArrayCallsTransformThreshold: 0.5,
            stringArrayEncoding: ['base64'],
            stringArrayIndexShift: true,
            stringArrayRotate: true,
            stringArrayShuffle: true,
            stringArrayWrappersCount: 1,
            stringArrayWrappersChainedCalls: true,
            stringArrayWrappersParametersMaxCount: 2,
            stringArrayWrappersType: 'function',
            stringArrayThreshold: 0.5,
            transformObjectKeys: false,
            unicodeEscapeSequence: false
          })

          writeFileSync(file, result.getObfuscatedCode())
          console.log(`  [obfuscator] ✓ ${rel}`)
        } catch (err) {
          console.warn(`  [obfuscator] ✗ ${relative(resolve('.'), file)}: ${(err as Error).message}`)
        }
      }
    }
  }
}
