import { createHash } from 'node:crypto'
import { BrowserWindow } from 'electron'
import {
  AUTH_DEVICE_CODE,
  AUTH_POLLING,
  AUTH_PROGRESS,
  AUTH_COMPLETE,
  AUTH_ERROR
} from '../../shared/ipcChannels'
import type { AuthSession, PremiumSession, OfflineSession, AppErrorJson } from '../../shared/types'
import { AppError, ErrorCode } from '../../shared/errors'
import { setToken, getToken, deleteToken, getConfig, setConfig } from '../store/configStore'

// ─── Constants ──────────────────────────────────────────

const MICROSOFT_CLIENT_ID = process.env.MICROSOFT_CLIENT_ID || ''
const DEVICE_CODE_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode'
const TOKEN_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token'
const XBL_AUTH_URL = 'https://user.auth.xboxlive.com/user/authenticate'
const XSTS_AUTH_URL = 'https://xsts.auth.xboxlive.com/xsts/authorize'
const MC_LOGIN_URL = 'https://api.minecraftservices.com/authentication/login_with_xbox'
const MC_PROFILE_URL = 'https://api.minecraftservices.com/minecraft/profile'
const MC_ENTITLEMENTS_URL = 'https://api.minecraftservices.com/entitlements/mcstore'

const POLL_INTERVAL_MS = 5000
const POLL_TIMEOUT_MS = 15 * 60 * 1000 // 15 minutes

// ─── State ──────────────────────────────────────────────

let currentSession: AuthSession | null = null
let activePollTimer: ReturnType<typeof setInterval> | null = null
let cancelled = false

// ─── Helpers ────────────────────────────────────────────

function getMainWindow(): BrowserWindow {
  const win = BrowserWindow.getAllWindows()[0]
  if (!win) throw new Error('No BrowserWindow available')
  return win
}

function emit(channel: string, data: unknown): void {
  try {
    const win = getMainWindow()
    win.webContents.send(channel, data)
  } catch {
    // Window not available — ignore
  }
}

function emitError(error: AppError): void {
  const json: AppErrorJson = error.toJSON()
  emit(AUTH_ERROR, json)
}

// ─── HTTP Helper (Node 18+ fetch) ───────────────────────

async function httpPost(url: string, body: Record<string, string>): Promise<any> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 30000)

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body).toString(),
      signal: controller.signal
    })

    const text = await res.text()
    let json: Record<string, unknown>
    try {
      json = JSON.parse(text) as Record<string, unknown>
    } catch {
      throw new AppError(
        ErrorCode.NETWORK_ERROR,
        `Failed to parse response from ${url}`,
        false,
        { status: res.status, body: text.slice(0, 500) }
      )
    }

    if (!res.ok) {
      const code = mapHttpError(url, json)
      const msg = (json?.error_description as string) || (json?.error as string) || `HTTP ${res.status}`
      throw new AppError(code, msg, code === ErrorCode.AUTH_POLL_EXPIRED, json)
    }

    return json
  } catch (err: any) {
    if (err instanceof AppError) throw err
    if (err.name === 'AbortError') {
      throw new AppError(ErrorCode.NETWORK_ERROR, 'Request timed out', true)
    }
    throw new AppError(ErrorCode.NETWORK_ERROR, err.message || 'Network error', true)
  } finally {
    clearTimeout(timeout)
  }
}

async function httpGet(url: string, token: string): Promise<any> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 30000)

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json'
      },
      signal: controller.signal
    })

    const text = await res.text()
    let json: any
    try {
      json = JSON.parse(text)
    } catch {
      throw new AppError(
        ErrorCode.NETWORK_ERROR,
        `Failed to parse response from ${url}`,
        false,
        { status: res.status, body: text.slice(0, 500) }
      )
    }

    if (!res.ok) {
      console.error(`[Auth] HTTP ${res.status} from ${url}:`, JSON.stringify(json).slice(0, 500))
      throw new AppError(
        ErrorCode.NETWORK_ERROR,
        `HTTP ${res.status} from ${url}`,
        true,
        json
      )
    }

    return json
  } catch (err: any) {
    if (err instanceof AppError) throw err
    if (err.name === 'AbortError') {
      throw new AppError(ErrorCode.NETWORK_ERROR, 'Request timed out', true)
    }
    throw new AppError(ErrorCode.NETWORK_ERROR, err.message || 'Network error', true)
  } finally {
    clearTimeout(timeout)
  }
}

function mapHttpError(url: string, json: Record<string, unknown>): ErrorCode {
  const error = json?.error as string | undefined
  if (error === 'expired_token' || error === 'authorization_pending') {
    return ErrorCode.AUTH_POLL_EXPIRED
  }
  if (url.includes('devicecode')) return ErrorCode.AUTH_DEVICE_CODE_FAILED
  if (url.includes('xboxlive.com/user/authenticate')) return ErrorCode.AUTH_XBL_FAILED
  if (url.includes('xboxlive.com/xsts')) return ErrorCode.AUTH_XSTS_FAILED
  if (url.includes('login_with_xbox')) return ErrorCode.AUTH_MC_LOGIN_FAILED
  return ErrorCode.NETWORK_ERROR
}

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
    accessToken: createOfflineUUID(username), // Not used by server, but needed for contract
    expiresAt: Date.now() + 365 * 24 * 60 * 60 * 1000, // 1 year
    skin: null
  }
}

// ─── Microsoft OAuth Device Code Flow ────────────────────

/**
 * Initiate Microsoft OAuth device code login.
 *
 * Steps:
 * 1. Request device code from Azure AD
 * 2. Emit the code to renderer (display to user)
 * 3. Poll for token every 5s
 * 4. Chain through XBL → XSTS → Minecraft login → Profile
 * 5. Store encrypted tokens
 * 6. Emit auth:complete with full session
 *
 * The caller should listen for `auth:device-code`, `auth:progress`,
 * `auth:complete`, and `auth:error` events.
 */
export async function startMicrosoftLogin(): Promise<void> {
  cancelled = false

  try {
    // Step 1: Request device code
    const deviceCodeData = await httpPost(DEVICE_CODE_URL, {
      client_id: MICROSOFT_CLIENT_ID,
      scope: 'XboxLive.signin offline_access'
    })

    const { device_code, user_code, verification_uri, expires_in } = deviceCodeData

    // Emit device code to renderer
    emit(AUTH_DEVICE_CODE, {
      userCode: user_code,
      verificationUri: verification_uri,
      expiresIn: expires_in
    })

    // Step 2: Poll for token
    const tokens = await pollForToken(device_code, expires_in * 1000)

    // Step 3: Chain auth through Xbox services
    emit(AUTH_PROGRESS, { step: 'xbl' })
    const xblResponse = await authenticateXBL(tokens.access_token)

    emit(AUTH_PROGRESS, { step: 'xsts' })
    const xstsResponse = await authenticateXSTS(xblResponse.Token)

    emit(AUTH_PROGRESS, { step: 'mc' })
    console.log('[Auth] MC login - xbl uhs:', xblResponse.uhs, 'xsts Token length:', xstsResponse.Token.length)
    const mcResponse = await loginMinecraft(xblResponse.uhs, xstsResponse.Token)
    console.log('[Auth] MC login success')

    // Step 4: Check ownership
    emit(AUTH_PROGRESS, { step: 'profile' })
    await checkOwnership(mcResponse.access_token)

    // Step 5: Fetch profile
    const profile = await fetchProfile(mcResponse.access_token)

    // Step 6: Build session
    const session: PremiumSession = {
      provider: 'microsoft',
      username: profile.name,
      uuid: profile.id,
      accessToken: mcResponse.access_token,
      refreshToken: tokens.refresh_token,
      expiresAt: Date.now() + mcResponse.expires_in * 1000,
      skin: null
    }

    // Step 7: Store encrypted tokens
    setToken('microsoft_access_token', session.accessToken)
    setToken('microsoft_refresh_token', session.refreshToken)

    currentSession = session

    // Step 8: Emit complete
    emit(AUTH_COMPLETE, session)
  } catch (err: any) {
    if (cancelled) {
      const cancelErr = new AppError(
        ErrorCode.AUTH_CANCELLED,
        'Login cancelled by user',
        true
      )
      emitError(cancelErr)
      return
    }

    if (err instanceof AppError) {
      emitError(err)
    } else {
      emitError(
        new AppError(ErrorCode.UNKNOWN, err.message || 'Unknown error during login', false)
      )
    }
  }
}

/**
 * Cancel an in-progress Microsoft login.
 */
export function cancelMicrosoftLogin(): void {
  cancelled = true
  if (activePollTimer) {
    clearInterval(activePollTimer)
    activePollTimer = null
  }
}

// ─── Polling ────────────────────────────────────────────

function pollForToken(
  deviceCode: string,
  expiresInMs: number
): Promise<{ access_token: string; refresh_token: string; expires_in: number }> {
  return new Promise((resolve, reject) => {
    const timeout = Math.min(expiresInMs, POLL_TIMEOUT_MS)
    const startTime = Date.now()
    let timer: ReturnType<typeof setInterval> | null = null

    timer = setInterval(async () => {
      if (cancelled) {
        if (timer) clearInterval(timer)
        reject(
          new AppError(ErrorCode.AUTH_CANCELLED, 'Login cancelled by user', true)
        )
        return
      }

      if (Date.now() - startTime > timeout) {
        if (timer) clearInterval(timer)
        reject(
          new AppError(
            ErrorCode.AUTH_POLL_EXPIRED,
            'Login timed out. Please try again.',
            true
          )
        )
        return
      }

      emit(AUTH_POLLING, { status: 'waiting' })

      try {
        const result = await httpPost(TOKEN_URL, {
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
          client_id: MICROSOFT_CLIENT_ID,
          device_code: deviceCode
        })

        if (result.access_token) {
          if (timer) clearInterval(timer)
          resolve({
            access_token: result.access_token,
            refresh_token: result.refresh_token,
            expires_in: result.expires_in
          })
        }
      } catch (err: any) {
        if (err instanceof AppError && err.code === ErrorCode.AUTH_POLL_EXPIRED) {
          // Still waiting — expected
          return
        }
        // Unexpected error
        if (timer) clearInterval(timer)
        reject(err)
      }
    }, POLL_INTERVAL_MS)

    activePollTimer = timer
  })
}

// ─── Xbox Live Authentication ───────────────────────────

async function authenticateXBL(
  accessToken: string
): Promise<{ Token: string; uhs: string }> {
  const body = {
    Properties: {
      AuthMethod: 'RPS',
      SiteName: 'user.auth.xboxlive.com',
      RpsTicket: `d=${accessToken}`
    },
    RelyingParty: 'http://auth.xboxlive.com',
    TokenType: 'JWT'
  }

  const res = await fetch(XBL_AUTH_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify(body)
  })

  if (!res.ok) {
    const text = await res.text()
    throw new AppError(
      ErrorCode.AUTH_XBL_FAILED,
      'Xbox Live authentication failed',
      true,
      { status: res.status, body: text.slice(0, 500) }
    )
  }

  const json = (await res.json()) as Record<string, unknown>
  const displayClaims = json.DisplayClaims as Record<string, unknown> | undefined
  const xui = displayClaims?.xui as Array<Record<string, unknown>> | undefined
  return {
    Token: json.Token as string,
    uhs: (xui?.[0]?.uhs as string) || ''
  }
}

// ─── XSTS Authentication ────────────────────────────────

async function authenticateXSTS(
  xblToken: string
): Promise<{ Token: string; uhs: string }> {
  const body = {
    Properties: {
      SandboxId: 'RETAIL',
      UserTokens: [xblToken]
    },
    RelyingParty: 'rp://api.minecraftservices.com/',
    TokenType: 'JWT'
  }

  const res = await fetch(XSTS_AUTH_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify(body)
  })

  if (!res.ok) {
    const text = await res.text()
    console.error('[Auth] XSTS failed:', res.status, text)
    const errorJson = JSON.parse(text) as Record<string, unknown>

    // XSTS XErr codes — map to user-friendly messages
    const xerr = errorJson?.XErr as number | undefined
    const xerrMessages: Record<number, string> = {
      2148916233: 'Esta cuenta no tiene perfil de Xbox. Iniciá sesión en xbox.com para crear uno.',
      2148916235: 'Xbox Live no está disponible en tu región.',
      2148916236: 'La cuenta requiere verificación de edad (menor de edad).',
      2148916237: 'La cuenta requiere verificación de edad (menor de edad).',
      2148916238: 'La cuenta infantil necesita estar en un Grupo Familiar de Xbox.'
    }

    if (xerr && xerrMessages[xerr]) {
      throw new AppError(
        ErrorCode.AUTH_XSTS_FAILED,
        xerrMessages[xerr],
        true,
        { xerr }
      )
    }

    throw new AppError(
      ErrorCode.AUTH_XSTS_FAILED,
      'XSTS authentication failed',
      true,
      { status: res.status, body: text.slice(0, 500) }
    )
  }

  const json = (await res.json()) as Record<string, unknown>
  const displayClaims = json.DisplayClaims as Record<string, unknown> | undefined
  const xui = displayClaims?.xui as Array<Record<string, unknown>> | undefined
  return {
    Token: json.Token as string,
    uhs: (xui?.[0]?.uhs as string) || ''
  }
}

// ─── Minecraft Login ────────────────────────────────────

async function loginMinecraft(
  uhs: string,
  xstsToken: string
): Promise<{ access_token: string; expires_in: number }> {
    const identityToken = `XBL3.0 x=${uhs};${xstsToken}`
  console.log('[Auth] MC login - identityToken:', identityToken.slice(0, 30) + '...')
  const body = {
    identityToken
  }

  const res = await fetch(MC_LOGIN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify(body)
  })

  if (!res.ok) {
    const text = await res.text()
    console.error('[Auth] MC login failed:', res.status, text)
    throw new AppError(
      ErrorCode.AUTH_MC_LOGIN_FAILED,
      res.status === 401
        ? 'No se pudo autenticar con Minecraft. Verificá que tu cuenta tenga Minecraft Java Edition.'
        : `Error del servidor de Minecraft (${res.status})`,
      true,
      { status: res.status, body: text.slice(0, 500) }
    )
  }

  return res.json() as Promise<{ access_token: string; expires_in: number }>
}

// ─── Ownership Check ────────────────────────────────────

async function checkOwnership(accessToken: string): Promise<void> {
  console.log('[Auth] Checking ownership at:', MC_ENTITLEMENTS_URL)
  const data = await httpGet(MC_ENTITLEMENTS_URL, accessToken)
  console.log('[Auth] Entitlements response:', JSON.stringify(data).slice(0, 300))

  const items = data?.items || []
  const ownsMinecraft = items.some(
    (item: any) => item.name === 'game_minecraft' || item.namespace === 'minecraft'
  )

  if (!ownsMinecraft) {
    throw new AppError(
      ErrorCode.AUTH_NOT_OWNER,
      'This Microsoft account does not own Minecraft Java Edition.',
      true,
      { entitlements: items }
    )
  }
}

// ─── Profile Fetch ──────────────────────────────────────

async function fetchProfile(
  accessToken: string
): Promise<{ id: string; name: string }> {
  console.log('[Auth] Fetching profile at:', MC_PROFILE_URL)
  const profile = await httpGet(MC_PROFILE_URL, accessToken)
  console.log('[Auth] Profile response:', JSON.stringify(profile).slice(0, 200))
  return profile
}

// ─── Token Refresh ──────────────────────────────────────

/**
 * Refresh the Microsoft access token using the stored refresh token.
 * Returns `true` if successful, `false` if refresh fails.
 */
export async function refreshMicrosoftToken(): Promise<boolean> {
  try {
    const refreshToken = getToken('microsoft_refresh_token')
    if (!refreshToken) return false

    const result = await httpPost(TOKEN_URL, {
      grant_type: 'refresh_token',
      client_id: MICROSOFT_CLIENT_ID,
      refresh_token: refreshToken
    })

    if (currentSession && currentSession.provider === 'microsoft') {
      // Updating existing session
      currentSession.accessToken = result.access_token
      currentSession.refreshToken = result.refresh_token
      currentSession.expiresAt = Date.now() + result.expires_in * 1000
    } else if (result.access_token) {
      // Restoring session from disk (no in-memory session yet)
      currentSession = {
        provider: 'microsoft',
        username: '',
        uuid: '',
        accessToken: result.access_token,
        refreshToken: result.refresh_token,
        expiresAt: Date.now() + result.expires_in * 1000,
        skin: null
      } as PremiumSession
    } else {
      return false
    }

    // Update encrypted storage
    setToken('microsoft_access_token', result.access_token)
    setToken('microsoft_refresh_token', result.refresh_token)

    return true
  } catch {
    return false
  }
}

// ─── Session Management ─────────────────────────────────

/**
 * Get the current session from memory.
 */
export function setSession(session: AuthSession): void {
  currentSession = session
}

export function getSession(): AuthSession | null {
  return currentSession ? { ...currentSession } : null
}

/**
 * Log out — clear session and stored tokens.
 */
export function logout(): void {
  currentSession = null
  deleteToken('microsoft_access_token')
  deleteToken('microsoft_refresh_token')
  setConfig('offlineUsername', 'Player')
}

/**
 * Initialize auth on app startup.
 *
 * Tries to restore a previous session from encrypted storage.
 */
export async function initializeAuth(): Promise<void> {
  // Try Microsoft refresh first
  const refreshToken = getToken('microsoft_refresh_token')
  if (refreshToken) {
    const refreshed = await refreshMicrosoftToken()
    if (refreshed) {
      try {
        const profile = await fetchProfile(currentSession!.accessToken)
        ;(currentSession as PremiumSession).username = profile.name
        ;(currentSession as PremiumSession).uuid = profile.id
      } catch {
        // Profile fetch failed, but session tokens are valid — keep going
      }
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
