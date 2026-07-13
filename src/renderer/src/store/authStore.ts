import { create } from 'zustand'
import type { AuthSession, AppErrorJson } from '../../../shared/types'

/**
 * Auth state machine states for the UI.
 */
export type AuthUiState =
  | 'unauthenticated'
  | 'authenticating'
  | 'device-code'
  | 'polling'
  | 'authenticated'
  | 'error'

export interface AuthState {
  /** Current UI-facing auth state. */
  uiState: AuthUiState
  /** The active auth session (null when not authenticated). */
  session: AuthSession | null
  /** Device code data shown during device-code flow. */
  deviceCode: { userCode: string; verificationUri: string; expiresIn: number } | null
  /** Current auth progress step. */
  authStep: 'xbl' | 'xsts' | 'mc' | 'profile' | null
  /** Error data when in error state. */
  error: AppErrorJson | null
  /** Whether offline mode toggle is active. */
  offlineMode: boolean
  /** Offline username input. */
  offlineUsername: string

  // ─── Actions ─────────────────────────────────────────────
  setSession: (session: AuthSession | null) => void
  setUiState: (state: AuthUiState) => void
  setDeviceCode: (code: { userCode: string; verificationUri: string; expiresIn: number } | null) => void
  setAuthStep: (step: 'xbl' | 'xsts' | 'mc' | 'profile' | null) => void
  setError: (error: AppErrorJson | null) => void
  setOfflineMode: (enabled: boolean) => void
  setOfflineUsername: (username: string) => void
  reset: () => void
}

const initialState = {
  uiState: 'unauthenticated' as AuthUiState,
  session: null as AuthSession | null,
  deviceCode: null as { userCode: string; verificationUri: string; expiresIn: number } | null,
  authStep: null as 'xbl' | 'xsts' | 'mc' | 'profile' | null,
  error: null as AppErrorJson | null,
  offlineMode: false,
  offlineUsername: 'Player'
}

export const useAuthStore = create<AuthState>()((set) => ({
  ...initialState,

  setSession: (session) => set({ session, uiState: session ? 'authenticated' : 'unauthenticated' }),
  setUiState: (uiState) => set({ uiState }),
  setDeviceCode: (deviceCode) => set({ deviceCode, uiState: deviceCode ? 'device-code' : 'unauthenticated' }),
  setAuthStep: (authStep) => set({ authStep }),
  setError: (error) => set({ error, uiState: error ? 'error' : 'unauthenticated' }),
  setOfflineMode: (offlineMode) => set({ offlineMode }),
  setOfflineUsername: (offlineUsername) => set({ offlineUsername }),
  reset: () => set(initialState)
}))
