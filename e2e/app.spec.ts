import { _electron as electron, type ElectronApplication, type Page } from 'playwright'
import { test, expect } from '@playwright/test'
import path from 'path'
import fs from 'fs'
import os from 'os'

const MAIN_ENTRY = path.join(__dirname, '..', 'out', 'main', 'index.js')

/**
 * Launch the Electron app with a unique temp user-data-dir for test isolation.
 * Prevents state leakage (config, session) between test runs.
 */
async function launchApp(): Promise<{ app: ElectronApplication; window: Page }> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'optolauncher-e2e-'))

  const args = [
    MAIN_ENTRY,
    `--user-data-dir=${tempDir}`,
  ]
  if (process.env.CI) {
    args.unshift('--no-sandbox')
  }

  const app = await electron.launch({ args })

  // Poll for the main renderer window (file:// URL, not devtools)
  const startTime = Date.now()
  let window: Page | null = null

  while (Date.now() - startTime < 15000) {
    const windows = app.windows()
    for (const w of windows) {
      try {
        const url = w.url()
        if (url.startsWith('file://') && !url.includes('devtools')) {
          window = w
          break
        }
      } catch { /* not ready */ }
    }
    if (window) break
    await new Promise((r) => setTimeout(r, 300))
  }

  if (!window) {
    throw new Error('Main renderer window did not appear within 15 seconds')
  }

  // Close DevTools windows
  for (const w of app.windows()) {
    try {
      const url = w.url()
      if (w !== window && (url.includes('devtools') || url === 'about:blank')) {
        await w.close().catch(() => {})
      }
    } catch { /* ignore */ }
  }

  await window.waitForLoadState('domcontentloaded')
  return { app, window }
}

/**
 * Log in via offline mode and wait for sidebar.
 */
async function loginOffline(window: Page, username = 'TestPlayer'): Promise<void> {
  await window.getByPlaceholder('Nombre de usuario').fill(username)
  await window.getByRole('button', { name: 'Jugar sin conexión' }).click()
  await expect(window.locator('.sidebar')).toBeVisible({ timeout: 15000 })
}

test.describe('OptoLauncher E2E', () => {
  test('login page shows welcome text and auth controls', async () => {
    const { app, window } = await launchApp()

    await expect(window.getByText('Bienvenido')).toBeVisible({ timeout: 10000 })
    await expect(
      window.getByRole('button', { name: 'Iniciar sesión con Microsoft' })
    ).toBeVisible()
    await expect(window.getByPlaceholder('Nombre de usuario')).toBeVisible()

    const playBtn = window.getByRole('button', { name: 'Jugar sin conexión' })
    await expect(playBtn).toBeVisible()
    await expect(playBtn).toBeDisabled()

    await app.close()
  })

  test('typing username enables the play button', async () => {
    const { app, window } = await launchApp()

    const input = window.getByPlaceholder('Nombre de usuario')
    const playBtn = window.getByRole('button', { name: 'Jugar sin conexión' })

    await expect(playBtn).toBeDisabled()
    await input.fill('TestPlayer')
    await expect(playBtn).toBeEnabled()
    await input.fill('')
    await expect(playBtn).toBeDisabled()

    await app.close()
  })

  test('offline login navigates to modpacks', async () => {
    const { app, window } = await launchApp()
    await loginOffline(window)

    await expect(
      window.getByTitle('Todos los packs')
    ).toBeVisible({ timeout: 10000 })

    await app.close()
  })

  test('settings panel opens when settings button is clicked', async () => {
    const { app, window } = await launchApp()
    await loginOffline(window)

    await window.getByTitle('Configuración').click()
    await expect(window.locator('h2')).toContainText('Configuración', { timeout: 10000 })

    await app.close()
  })

  test('settings panel: go back returns to modpacks', async () => {
    const { app, window } = await launchApp()
    await loginOffline(window)

    // Open settings
    await window.getByTitle('Configuración').click()
    await expect(window.locator('h2')).toContainText('Configuración', { timeout: 10000 })

    // Go back
    await window.getByRole('button', { name: 'Volver' }).click()
    await expect(window.locator('.sidebar')).toBeVisible()
    // Settings heading should no longer be visible
    await expect(window.getByRole('heading', { name: 'Configuración' })).not.toBeVisible({ timeout: 5000 })

    await app.close()
  })

  test('logout returns to login page', async () => {
    const { app, window } = await launchApp()
    await loginOffline(window)

    await window.getByTitle('Cerrar sesión').click()
    await expect(window.getByText('Bienvenido')).toBeVisible({ timeout: 10000 })

    await app.close()
  })

  test('install modpack by code: Extremo23564 (full flow)', async () => {
    test.setTimeout(300000) // 5 min — download + extract can be slow

    const { app, window } = await launchApp()
    await loginOffline(window)

    // Step 1: Configure GitHub repo in settings
    await window.getByTitle('Configuración').click()
    await expect(window.locator('h2')).toContainText('Configuración', { timeout: 10000 })

    await window.evaluate(async () => {
      await (window as any).api.settings.set({
        githubRepoOwner: 'Andrusssxd',
        githubRepoName: 'Hcmodpack',
      })
    })

    await window.getByRole('button', { name: 'Volver' }).click()
    await expect(window.locator('.sidebar')).toBeVisible()

    // Step 2: Open code dialog and fetch manifest
    await window.getByTitle('Añadir instancia').click()
    await expect(window.getByText('Añadir por código')).toBeVisible({ timeout: 5000 })
    await expect(window.getByText('Andrusssxd/Hcmodpack')).toBeVisible({ timeout: 3000 })

    await window.getByPlaceholder('pack1').fill('Extremo23564')
    await window.getByRole('button', { name: 'Aceptar' }).click()

    // Step 3: Verify pending modpack appears
    await expect(window.getByText('No instalado')).toBeVisible({ timeout: 20000 })

    // Step 4: Click Install and wait for completion
    await window.getByRole('button', { name: 'Instalar' }).click()

    // The card status changes through: Descargando → Extrayendo → Listo
    // Wait for the final "Listo" badge (timeout is generous for large downloads)
    await expect(window.getByText('Listo')).toBeVisible({ timeout: 240000 })

    await app.close()
  })
})
