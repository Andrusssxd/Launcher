import 'dotenv/config'
import { app, BrowserWindow, shell, Menu } from 'electron'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import { registerAllIpcHandlers } from './ipc'
import { initUpdater } from './services/UpdaterService'
import { initDiscord, destroyDiscord } from './services/DiscordService'
import { createManagedWindow, WINDOW_ERROR_REASONS } from './services/windowManager'
import { WINDOW_ERROR } from '../shared/ipcChannels'

// Suppress GPU process crashes on Windows (Electron/Chromium GPU sandbox issues)
app.commandLine.appendSwitch('disable-gpu-sandbox')
// The launcher UI is lightweight and the game runs in its own process, so
// hardware acceleration only adds crash risk on this env — disable it.
app.disableHardwareAcceleration()

const APP_ICON = join(__dirname, '../../build/icon.ico')

// User-facing messages for errors surfaced by the managed window
const WINDOW_ERROR_MESSAGES: Record<string, string> = {
  [WINDOW_ERROR_REASONS.LOAD_FAILED]: 'The launcher window failed to load.',
  [WINDOW_ERROR_REASONS.RENDER_PROCESS_GONE]: 'The launcher window crashed and was reopened.'
}

// Remove the default Electron menu bar (File, Edit, View, Window, Help)
Menu.setApplicationMenu(null)

let mainWindow: BrowserWindow | null = null

function createWindow(): void {
  // Set Content-Security-Policy dynamically (relaxed in dev, strict in prod)
  const csp = is.dev
    ? "default-src 'self'; script-src 'self' http://localhost:* 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' https: data:; media-src 'self'; connect-src 'self' ws://localhost:* http://localhost:* https:; font-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com"
    : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' https: data:; media-src 'self'; connect-src 'self' https:; font-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com"

  const managed = createManagedWindow(
    { createBrowserWindow: (opts) => new BrowserWindow(opts) },
    {
      width: 1200,
      height: 800,
      title: 'OptoLauncher',
      icon: APP_ICON,
      show: false,
      titleBarStyle: 'hidden',
      titleBarOverlay: {
        color: '#14141a',
        symbolColor: '#a0a0a8',
        height: 32
      },
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false
      }
    }
  )

  mainWindow = managed.win

  // Surface window lifecycle errors to the renderer as a toast (D2)
  managed.surfaceError = (reason: string) => {
    mainWindow?.webContents.send(WINDOW_ERROR, {
      code: reason,
      message: WINDOW_ERROR_MESSAGES[reason] ?? 'The launcher window could not be displayed.'
    })
  }

  // Apply CSP only to the main window, NOT to MSMC's login BrowserWindow
  mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    if (!mainWindow || details.webContentsId !== mainWindow.webContents.id) {
      callback({ responseHeaders: details.responseHeaders })
      return
    }
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [csp]
      }
    })
  })

  // Open DevTools in dev mode to see errors
  if (is.dev) {
    mainWindow.webContents.openDevTools()
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // Open external links in the default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  // Load the renderer
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  registerAllIpcHandlers()
  createWindow()

  // Start update check after a brief delay to let the UI settle
  initUpdater()

  // Connect to Discord Rich Presence (silently fails if Discord not running)
  initDiscord()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  destroyDiscord()
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
