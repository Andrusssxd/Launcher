import { describe, it, expect, beforeEach } from 'vitest'
import { useAuthStore } from '../authStore'
import type { AuthSession, AppErrorJson } from '../../../../shared/types'

function mockPremiumSession(overrides?: Partial<AuthSession>): AuthSession {
  return {
    provider: 'microsoft',
    username: 'TestPlayer',
    uuid: '550e8400-e29b-41d4-a716-446655440000',
    accessToken: 'token-abc',
    refreshToken: 'refresh-xyz',
    expiresAt: Date.now() + 3600000,
    skin: null,
    ...overrides,
  } as AuthSession
}

describe('authStore', () => {
  beforeEach(() => {
    useAuthStore.getState().reset()
  })

  it('starts unauthenticated with offline mode off and default username', () => {
    const state = useAuthStore.getState()

    expect(state.uiState).toBe('unauthenticated')
    expect(state.session).toBeNull()
    expect(state.offlineMode).toBe(false)
    expect(state.offlineUsername).toBe('Player')
  })

  it('sets the session and transitions to authenticated', () => {
    const session = mockPremiumSession()

    useAuthStore.getState().setSession(session)

    const state = useAuthStore.getState()
    expect(state.session).toEqual(session)
    expect(state.uiState).toBe('authenticated')
  })

  it('clears the session and transitions to unauthenticated', () => {
    useAuthStore.getState().setSession(mockPremiumSession())
    useAuthStore.getState().setSession(null)

    const state = useAuthStore.getState()
    expect(state.session).toBeNull()
    expect(state.uiState).toBe('unauthenticated')
  })

  it('sets device code and transitions to device-code state', () => {
    const code = { userCode: 'ABC123', verificationUri: 'https://microsoft.com/link', expiresIn: 900 }

    useAuthStore.getState().setDeviceCode(code)

    const state = useAuthStore.getState()
    expect(state.deviceCode).toEqual(code)
    expect(state.uiState).toBe('device-code')
  })

  it('sets error and transitions to error state', () => {
    const error: AppErrorJson = {
      code: 'AUTH_TOKEN_REFRESH_FAILED',
      userMessage: 'Session expired',
      recoverable: true,
    }

    useAuthStore.getState().setError(error)

    const state = useAuthStore.getState()
    expect(state.error).toEqual(error)
    expect(state.uiState).toBe('error')
  })

  it('clears error and returns to unauthenticated', () => {
    useAuthStore.getState().setError({
      code: 'AUTH_TOKEN_REFRESH_FAILED',
      userMessage: 'x',
      recoverable: true,
    })
    useAuthStore.getState().setError(null)

    expect(useAuthStore.getState().uiState).toBe('unauthenticated')
    expect(useAuthStore.getState().error).toBeNull()
  })

  it('toggles offline mode', () => {
    useAuthStore.getState().setOfflineMode(true)
    expect(useAuthStore.getState().offlineMode).toBe(true)

    useAuthStore.getState().setOfflineMode(false)
    expect(useAuthStore.getState().offlineMode).toBe(false)
  })

  it('sets offline username', () => {
    useAuthStore.getState().setOfflineUsername('CraftMaster')
    expect(useAuthStore.getState().offlineUsername).toBe('CraftMaster')
  })

  it('sets auth step', () => {
    useAuthStore.getState().setAuthStep('xbl')
    expect(useAuthStore.getState().authStep).toBe('xbl')

    useAuthStore.getState().setAuthStep('mc')
    expect(useAuthStore.getState().authStep).toBe('mc')
  })

  it('resets to initial state', () => {
    useAuthStore.getState().setSession(mockPremiumSession())
    useAuthStore.getState().setOfflineMode(true)
    useAuthStore.getState().setOfflineUsername('Bob')

    useAuthStore.getState().reset()

    const state = useAuthStore.getState()
    expect(state.uiState).toBe('unauthenticated')
    expect(state.session).toBeNull()
    expect(state.offlineMode).toBe(false)
    expect(state.offlineUsername).toBe('Player')
  })
})
