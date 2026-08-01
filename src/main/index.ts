import 'dotenv/config'
import { app, BrowserWindow, shell, Menu } from 'electron'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import { registerAllIpcHandlers } from './ipc'
import { initUpdater } from './services/UpdaterService'
import { initDiscord, destroyDiscord } from './services/DiscordService'

// Suppress GPU process crashes on Windows (Electron/Chromium GPU sandbox issues)
app.commandLine.appendSwitch('disable-gpu-sandbox')

const APP_ICON = join(__dirname, '../../build/icon.ico')

// Remove the default Electron menu bar (File, Edit, View, Window, Help)
Menu.setApplicationMenu(null)

let mainWindow: BrowserWindow | null = null

function createWindow(): void {
  // Set Content-Security-Policy dynamically (relaxed in dev, strict in prod)
  const csp = is.dev
    ? "default-src 'self'; script-src 'self' http://localhost:* 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' https: data:; media-src 'self'; connect-src 'self' ws://localhost:* http://localhost:* https:; font-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com"
    : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' https: data:; media-src 'self'; connect-src 'self' https:; font-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com"

  mainWindow = new BrowserWindow({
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
  })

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

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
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
