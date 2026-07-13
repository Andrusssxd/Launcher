import { Client } from 'discord-rpc'

// Default is for the packaged app (no .env available).
// In dev mode, .env overrides via process.env.
const CLIENT_ID = process.env.DISCORD_CLIENT_ID || '1525682027565678602'

let rpc: Client | null = null
let ready = false

/**
 * Initialize Discord RPC connection.
 * Call once on app startup. Silently fails if Discord is not running.
 */
export async function initDiscord(): Promise<void> {
  try {
    rpc = new Client({ transport: 'ipc' })
    rpc.on('ready', () => {
      ready = true
      console.log('[Discord] Connected')
      setLauncherActivity()
    })
    await rpc.login({ clientId: CLIENT_ID })
  } catch {
    console.warn('[Discord] Not connected (Discord may not be running)')
    rpc = null
    ready = false
  }
}

/**
 * "Jugando a OptoLauncher" — Visualizando el menú de inicio...
 */
export function setLauncherActivity(): void {
  if (!rpc || !ready) return
  try {
    rpc.setActivity({
      details: 'Jugando a OptoLauncher',
      state: 'Visualizando el menú de inicio...',
      largeImageKey: 'logo',
      largeImageText: 'OptoLauncher',
      instance: false
    })
  } catch (err) {
    console.warn('[Discord] Failed to set launcher activity:', err)
  }
}

/**
 * "Jugando a [modpack name]" with version as state.
 */
export function setModpackActivity(modpackName: string, version?: string): void {
  if (!rpc || !ready) return
  try {
    rpc.setActivity({
      details: `Jugando a ${modpackName}`,
      state: version || modpackName,
      largeImageKey: 'logo',
      largeImageText: modpackName,
      instance: false
    })
  } catch (err) {
    console.warn('[Discord] Failed to set modpack activity:', err)
  }
}

/**
 * Clear modpack activity — reverts to launcher idle.
 */
export function clearModpackActivity(): void {
  setLauncherActivity()
}

/**
 * Disconnect from Discord. Call on app quit.
 */
export function destroyDiscord(): void {
  if (rpc) {
    rpc.destroy().catch(() => {})
    rpc = null
    ready = false
  }
}
