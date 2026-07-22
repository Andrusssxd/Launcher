import { create } from 'zustand'
import type { AuthSession } from '../../../shared/types'

/**
 * Simplified UI-facing auth states for the MSMC flow.
 * - unauthenticated: login screen shown
 * - authenticating: BrowserWindow is open (spinner)
 * - authenticated: session active
 * - error: login failed
 */
export type AuthUiState = 'unauthenticated' | 'authenticating' | 'authenticated' | 'error'

export interface AuthState {
  /** Current UI-facing auth state. */
  uiState: AuthUiState
  /** The active auth session (null when not authenticated). */
  session: AuthSession | null
  /** Error message when in error state. */
  error: string | null

  // ─── Actions ─────────────────────────────────────────────
  setSession: (session: AuthSession | null) => void
  setUiState: (state: AuthUiState) => void
  setError: (error: string | null) => void
  reset: () => void
}

const initialState = {
  uiState: 'unauthenticated' as AuthUiState,
  session: null as AuthSession | null,
  error: null as string | null
}

export const useAuthStore = create<AuthState>()((set) => ({
  ...initialState,

  setSession: (session) => set({ session, uiState: session ? 'authenticated' : 'unauthenticated' }),
  setUiState: (uiState) => set({ uiState }),
  setError: (error) => set({ error, uiState: error ? 'error' : 'unauthenticated' }),
  reset: () => set(initialState)
}))
