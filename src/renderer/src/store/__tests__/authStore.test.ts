import { describe, it, expect, beforeEach } from 'vitest'
import { useAuthStore } from '../authStore'
import type { AuthSession } from '../../../../shared/types'

function mockPremiumSession(overrides?: Partial<AuthSession>): AuthSession {
  return {
    provider: 'microsoft',
    username: 'TestPlayer',
    uuid: '550e8400-e29b-41d4-a716-446655440000',
    accessToken: 'token-abc',
    refreshToken: 'refresh-xyz',
    expiresAt: Date.now() + 3600000,
    skin: null,
    skinHeadUrl: 'https://mc-heads.net/avatar/550e8400-e29b-41d4-a716-446655440000',
    ...overrides,
  } as AuthSession
}

describe('authStore', () => {
  beforeEach(() => {
    useAuthStore.getState().reset()
  })

  it('starts unauthenticated', () => {
    const state = useAuthStore.getState()

    expect(state.uiState).toBe('unauthenticated')
    expect(state.session).toBeNull()
    expect(state.error).toBeNull()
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

  it('sets error and transitions to error state', () => {
    useAuthStore.getState().setError('Session expired')

    const state = useAuthStore.getState()
    expect(state.error).toBe('Session expired')
    expect(state.uiState).toBe('error')
  })

  it('clears error and returns to unauthenticated', () => {
    useAuthStore.getState().setError('Session expired')
    useAuthStore.getState().setError(null)

    expect(useAuthStore.getState().uiState).toBe('unauthenticated')
    expect(useAuthStore.getState().error).toBeNull()
  })

  it('resets to initial state', () => {
    useAuthStore.getState().setSession(mockPremiumSession())
    useAuthStore.getState().setError('Something went wrong')

    useAuthStore.getState().reset()

    const state = useAuthStore.getState()
    expect(state.uiState).toBe('unauthenticated')
    expect(state.session).toBeNull()
    expect(state.error).toBeNull()
  })

  it('setUiState transitions correctly', () => {
    useAuthStore.getState().setUiState('authenticating')
    expect(useAuthStore.getState().uiState).toBe('authenticating')

    useAuthStore.getState().setUiState('unauthenticated')
    expect(useAuthStore.getState().uiState).toBe('unauthenticated')
  })
})
