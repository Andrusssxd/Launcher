# Authentication Specification (Delta)

## MODIFIED Requirements

### Requirement: Microsoft OAuth Device Code Flow Only

The system SHALL authenticate users exclusively via Microsoft OAuth device code flow. Offline mode is REMOVED. Skin system is REMOVED.
(Previously: Supported both Microsoft OAuth and offline mode; included skin fetch and profile cache)

The system SHALL implement the full OAuth chain: device code → poll → XBL → XSTS → Minecraft login → profile fetch → ownership check.

#### Scenario: Successful Microsoft login

- GIVEN user is on LoginPage
- WHEN user clicks "Sign in with Microsoft"
- THEN the system SHALL request device code from Azure AD
- AND emit `auth:device-code` with `userCode`, `verificationUri`, `expiresIn`
- AND poll for token every 5 seconds
- AND chain through XBL → XSTS → Minecraft login
- AND check Minecraft ownership (entitlements)
- AND fetch profile (name, UUID)
- AND build `AuthSession` with provider='microsoft', username, uuid, accessToken, refreshToken, expiresAt
- AND store encrypted accessToken and refreshToken
- AND emit `auth:complete` with session
- AND navigate to ModpackListPage

#### Scenario: Login cancelled by user

- GIVEN device code is displayed and polling is active
- WHEN user clicks "Cancel" or closes modal
- THEN the system SHALL stop polling
- AND emit `auth:error` with code `AUTH_CANCELLED`
- AND remain on LoginPage

#### Scenario: Device code expired

- GIVEN polling continues past `expiresIn`
- WHEN token endpoint returns `authorization_pending` until timeout
- THEN the system SHALL emit `auth:error` with code `AUTH_POLL_EXPIRED`
- AND user must restart login flow

#### Scenario: Microsoft account lacks Xbox Live profile

- GIVEN XSTS returns error XErr 2148916233 or 2148916235
- WHEN authentication reaches XSTS step
- THEN the system SHALL emit `auth:error` with code `AUTH_XSTS_FAILED`
- AND user message SHALL instruct to create Xbox profile at xbox.com

#### Scenario: Microsoft account does not own Minecraft Java Edition

- GIVEN entitlements check returns no `game_minecraft` item
- WHEN ownership check runs
- THEN the system SHALL emit `auth:error` with code `AUTH_NOT_OWNER`
- AND user message SHALL state account doesn't own Minecraft Java Edition

#### Scenario: Network error during auth chain

- GIVEN any HTTP request in the chain fails (timeout, DNS, connection refused)
- WHEN the error is caught
- THEN the system SHALL emit `auth:error` with code `NETWORK_ERROR`
- AND user SHALL be able to retry

---

### Requirement: Session Persistence and Restoration

The system SHALL persist encrypted Microsoft tokens and restore session on app startup.
(Previously: Also persisted offline username; included skin in session)

#### Scenario: Restore valid session on startup

- GIVEN encrypted `microsoft_refresh_token` exists in config
- WHEN app initializes
- THEN the system SHALL attempt token refresh
- AND on success, fetch profile to update username/uuid
- AND set current session
- AND emit `auth:complete` (UI navigates directly to ModpackListPage)

#### Scenario: Refresh token expired or invalid

- GIVEN refresh token exists but refresh fails (400/401)
- WHEN startup restore runs
- THEN the system SHALL clear stored tokens
- AND set session to null
- AND show LoginPage

---

### Requirement: Logout

The system SHALL clear session and stored tokens on logout.

#### Scenario: User logs out

- GIVEN user is authenticated
- WHEN user clicks logout
- THEN the system SHALL clear in-memory session
- AND delete `microsoft_access_token` and `microsoft_refresh_token` from config
- AND emit `auth:logout` event
- AND navigate to LoginPage

---

## REMOVED Requirements

### Requirement: Offline Mode Authentication

(Reason: Modpack-only launcher requires Microsoft account ownership verification; offline mode bypasses entitlement check)
(Migration: None — offline mode is fully removed. Users must use Microsoft OAuth.)

### Requirement: Skin Fetch and Profile Customization

(Reason: Skin system removed per scope — modpacks don't use skins)
(Migration: SkinData removed from AuthSession. ProfileCard component removed.)

### Requirement: Device Code Modal

(Reason: Replaced by inline device code display in LoginPage)
(Migration: DeviceCodeModal component removed. LoginPage now shows userCode/verificationUri directly.)

---

## Data Models (Modified)

### AuthSession (Modified)

```typescript
// REMOVED: OfflineSession type
// REMOVED: provider: 'offline' option
// REMOVED: skin field (always null)

export type AuthProvider = 'microsoft';  // ONLY microsoft

export interface AuthSession {          // Renamed from PremiumSession
  provider: 'microsoft';
  username: string;
  uuid: string;                          // Formatted with hyphens
  accessToken: string;
  refreshToken: string;
  expiresAt: number;                     // Unix ms
  // skin: SkinData | null;  // REMOVED
}
```

### AppSettings (Modified)

```typescript
export interface AppSettings {
  // REMOVED: offlineUsername
  // REMOVED: fabricEnabled, fabricVersion
  // REMOVED: lastVersion
  // NEW:
  modpackIndexUrl: string;       // Primary modpack index URL
  modpackIndexFallbackUrls: string[];  // Fallback URLs
  modpacksDir: string;           // Installation directory
  useRamDisk: boolean;           // Enable RAM disk optimization (Windows)
  javaPath: string | null;       // Retained
  gameDir: string;               // Retained (now modpacks root)
  memory: number;                // Retained (default from modpack.json)
  jvmArgs: string[];             // Retained
  theme: 'light' | 'dark' | 'system';  // Retained
  showAdvancedSettings: boolean;       // Retained
  skippedUpdateVersion: string | null; // Retained
}
```

---

## IPC Channels (Modified)

### Request Channels

| Channel | Request Payload | Response Payload | Change |
|---------|-----------------|------------------|--------|
| `auth:login` | `{ provider: 'microsoft' }` | `AuthSession` | Removed `offline` option |
| `auth:logout` | `void` | `void` | Unchanged |
| `auth:refresh` | `void` | `boolean` | Unchanged |

### Event Channels

| Channel | Event Payload | Change |
|---------|---------------|--------|
| `auth:device-code` | `{ userCode, verificationUri, expiresIn }` | Unchanged |
| `auth:polling` | `{ status: 'waiting' \| 'expired' \| 'authenticated' }` | Unchanged |
| `auth:progress` | `{ step: 'xbl' \| 'xsts' \| 'mc' \| 'profile' }` | Unchanged |
| `auth:complete` | `AuthSession` | Session type changed (no skin) |
| `auth:error` | `AppErrorJson` | New error codes |

Removed: `skin:resolve` channel entirely.

---

## Error Codes (Modified)

### Added

| Code | Description |
|------|-------------|
| `MODPACK_INDEX_FETCH_FAILED` | All index URLs failed |

### Removed

| Code | Reason |
|------|--------|
| `AUTH_DEVICE_CODE_FAILED` | Consolidated into generic NETWORK_ERROR |
| `AUTH_POLL_EXPIRED` | Kept (device code expiry) |
| `AUTH_XBL_FAILED` | Kept |
| `AUTH_XSTS_FAILED` | Kept |
| `AUTH_MC_LOGIN_FAILED` | Kept |
| `AUTH_NOT_OWNER` | Kept |
| `AUTH_CANCELLED` | Kept |

---

## Non-Functional Requirements

### Security

- Refresh tokens MUST be encrypted at rest (AES-256-GCM via configStore)
- Access tokens NEVER written to disk (only in memory)
- Client ID MUST be configurable (not hardcoded placeholder)

### UX

- LoginPage SHALL show device code inline (no modal)
- Progress steps SHALL be shown: "Connecting to Xbox Live..." → "Verifying Minecraft ownership..." → "Fetching profile..."
- Error messages SHALL be user-friendly with actionable guidance

---

## Acceptance Criteria

- [ ] `AuthProvider` type is ONLY `'microsoft'` (no `'offline'`)
- [ ] `AuthSession` has no `skin` field
- [ ] `createOfflineSession()` function REMOVED
- [ ] `startMicrosoftLogin()` unchanged but returns session without skin
- [ ] `initializeAuth()` restores only Microsoft sessions
- [ ] `logout()` clears only Microsoft tokens
- [ ] `AUTH_LOGIN` request payload only accepts `{ provider: 'microsoft' }`
- [ ] `SKIN_RESOLVE` channel REMOVED from ipcChannels
- [ ] `SkinData` type REMOVED from shared/types
- [ ] AppSettings schema: removed offlineUsername, fabricEnabled, fabricVersion, lastVersion; added modpackIndexUrl, modpackIndexFallbackUrls, modpacksDir, useRamDisk
- [ ] LoginPage shows device code inline; no DeviceCodeModal
- [ ] ProfileCard component REMOVED