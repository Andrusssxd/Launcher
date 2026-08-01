import { createHash } from 'node:crypto'
import { Auth } from 'msmc'
import type { AuthSession, PremiumSession, OfflineSession } from '../../shared/types'
import { AppError, ErrorCode } from '../../shared/errors'
import { setToken, getToken, deleteToken, getConfig, setConfig } from '../store/configStore'

// ─── MSMC data key ──────────────────────────────────────

const MSMC_DATA_KEY = 'msmc_data'

// ─── State ──────────────────────────────────────────────

let currentSession: AuthSession | null = null

// ─── Offline Mode ────────────────────────────────────────

/**
 * Create an offline-mode UUID from a username.
 *
 * Java's `UUID.nameUUIDFromBytes()` uses MD5 of
 * `"OfflinePlayer:" + username` with version/variant bit-twiddling.
 * Built-in `uuid.v3()` cannot produce this because its namespace
 * must be a UUID string, not an arbitrary domain string.
 */
export function createOfflineUUID(username: string): string {
  const data = `OfflinePlayer:${username}`
  const hash = createHash('md5').update(data, 'utf8').digest()

  // Set version to 3 (0x30) at byte 6
  hash[6] = (hash[6] & 0x0f) | 0x30
  // Set variant to 1 (0x80) at byte 8
  hash[8] = (hash[8] & 0x3f) | 0x80

  return (
    hash.toString('hex', 0, 4) +
    '-' +
    hash.toString('hex', 4, 6) +
    '-' +
    hash.toString('hex', 6, 8) +
    '-' +
    hash.toString('hex', 8, 10) +
    '-' +
    hash.toString('hex', 10, 16)
  )
}

/**
 * Create an offline session for users without a Microsoft account.
 */
export function createOfflineSession(username: string): OfflineSession {
  // Persist username so the launcher remembers it on restart
  setConfig('offlineUsername', username)
  return {
    provider: 'offline',
    username,
    uuid: createOfflineUUID(username),
    accessToken: createOfflineUUID(username),
    expiresAt: Date.now() + 365 * 24 * 60 * 60 * 1000, // 1 year
    skin: null
  }
}

// ─── Microsoft Login (MSMC) ──────────────────────────────

function buildSkinHeadUrl(uuid: string): string {
  return `https://mc-heads.net/avatar/${uuid}`
}

function buildSessionFromMc(mc: import('msmc').Minecraft): PremiumSession {
  const profile = mc.profile
  if (!profile) {
    throw new AppError(
      ErrorCode.AUTH_LOGIN_FAILED,
      'No se pudo obtener el perfil de Minecraft.',
      true
    )
  }

  return {
    provider: 'microsoft',
    username: profile.name,
    uuid: profile.id,
    accessToken: mc.mcToken,
    refreshToken: mc.refreshTkn,
    expiresAt: Date.now() + mc.exp * 1000,
    skin: null,
    skinHeadUrl: buildSkinHeadUrl(profile.id)
  }
}

/**
 * Start Microsoft login via MSMC with an Electron BrowserWindow.
 *
 * Opens an 800×600 window, runs MSMC auth, closes the window on
 * completion, and returns the PremiumSession directly.
 */
export async function startMicrosoftLogin(): Promise<PremiumSession> {
  const xboxManager = new Auth('select_account')

  try {
    const xbox = await xboxManager.launch('electron', { width: 800, height: 600 })
    if (!xbox) {
      throw new AppError(
        ErrorCode.AUTH_LOGIN_FAILED,
        'No se pudo iniciar sesión con Microsoft. La ventana se cerró sin completar la autenticación.',
        true
      )
    }

    const mc = await xbox.getMinecraft()
    if (!mc) {
      throw new AppError(
        ErrorCode.AUTH_LOGIN_FAILED,
        'Esta cuenta no tiene Minecraft Java Edition.',
        true
      )
    }

    const session = buildSessionFromMc(mc)

    // Persist MSMC refresh data (saved from Xbox)
    const savedData = xbox.save()
    if (savedData) {
      setToken(MSMC_DATA_KEY, savedData)
    }

    currentSession = session
    return session
  } catch (err: unknown) {
    if (err instanceof AppError) throw err
    const message = err instanceof Error ? err.message : 'Error desconocido durante la autenticación'
    console.error('[MSMC] Login error:', err)
    throw new AppError(ErrorCode.AUTH_LOGIN_FAILED, message, true)
  }
}

// ─── Token Refresh ──────────────────────────────────────

/**
 * Refresh the Microsoft session using MSMC's stored data blob.
 * Returns the updated session or null if refresh fails.
 */
export async function refreshMicrosoftToken(): Promise<PremiumSession | null> {
  try {
    const savedData = getToken(MSMC_DATA_KEY)
    if (!savedData) return null

    // Restore MSMC auth state from saved refresh data
    const auth = new Auth('select_account')
    const xbox = await auth.refresh(savedData)
    if (!xbox) {
      deleteToken(MSMC_DATA_KEY)
      return null
    }

    const mc = await xbox.getMinecraft()
    if (!mc) {
      deleteToken(MSMC_DATA_KEY)
      return null
    }

    const session = buildSessionFromMc(mc)

    // Re-persist refreshed data
    const newSavedData = xbox.save()
    if (newSavedData) {
      setToken(MSMC_DATA_KEY, newSavedData)
    }

    currentSession = session
    return session
  } catch {
    deleteToken(MSMC_DATA_KEY)
    return null
  }
}

// ─── Session Management ─────────────────────────────────

/**
 * Set the current session in memory.
 */
export function setSession(session: AuthSession): void {
  currentSession = session
}

/**
 * Get the current session from memory.
 */
export function getSession(): AuthSession | null {
  return currentSession ? { ...currentSession } : null
}

/**
 * Log out — clear session and stored tokens.
 */
export function logout(): void {
  currentSession = null
  deleteToken(MSMC_DATA_KEY)
  setConfig('offlineUsername', 'Player')
}

/**
 * Initialize auth on app startup.
 *
 * Tries to restore a previous session from encrypted storage.
 */
export async function initializeAuth(): Promise<void> {
  // Try Microsoft refresh first
  const savedData = getToken(MSMC_DATA_KEY)
  if (savedData) {
    const refreshed = await refreshMicrosoftToken()
    if (refreshed) {
      currentSession = refreshed
      return
    }
  }

  // No Microsoft token — try restoring offline session from settings
  const offlineUsername = getConfig('offlineUsername')
  if (offlineUsername && offlineUsername !== 'Player') {
    currentSession = createOfflineSession(offlineUsername)
    return
  }

  // No valid stored session
  currentSession = null
}
