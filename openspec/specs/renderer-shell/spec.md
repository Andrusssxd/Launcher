# Renderer Shell Specification (Delta)

## MODIFIED Requirements

### Requirement: Post-Login Modpack Grid

The system SHALL display a modpack grid immediately after successful authentication, replacing the previous tab-based navigation (Play, Profile, Settings).
(Previously: App.tsx had tabs for PlayPage, ProfileCard, SettingsPage; PlayPage showed version selector and Play button)

#### Scenario: Login flows to ModpackListPage

- GIVEN user completes Microsoft OAuth
- WHEN `auth:complete` event received with session
- THEN App.tsx SHALL set auth state
- AND render ModpackListPage (not tabs)
- AND ModpackListPage SHALL fetch and display modpack grid

#### Scenario: Unauthenticated state shows LoginPage

- GIVEN no valid session on startup
- WHEN app mounts
- THEN App.tsx SHALL render LoginPage
- AND LoginPage SHALL show "Sign in with Microsoft" button and device code display

#### Scenario: Logout returns to LoginPage

- GIVEN user is on ModpackListPage
- WHEN user clicks logout
- THEN AuthService.logout() called
- AND `auth:logout` event emitted
- AND App.tsx SHALL render LoginPage

---

### Requirement: ModpackListPage — Grid of ModpackCard

The system SHALL render installed and available modpacks in a responsive grid.

#### Scenario: Render modpack grid

- GIVEN ModpackListPage mounts
- WHEN modpack list loads
- THEN page SHALL render a CSS grid of ModpackCard components
- EACH card SHALL show: icon, name, version, mcVersion, description, status badge

#### Scenario: Status badges

- GIVEN modpacks with different statuses
- WHEN rendered
- THEN "Available" (not installed) shows "Install" button
- AND "Installed" shows "Play" button + green badge
- AND "Downloading" shows progress bar + "Cancel"
- AND "Installing" shows spinner
- AND "Error" shows red badge + "Retry"

#### Scenario: Responsive layout

- GIVEN viewport width changes
- WHEN grid reflows
- THEN cards SHALL adapt: 1 col (<600px), 2 col (600-900px), 3 col (900-1200px), 4 col (>1200px)

---

### Requirement: ModpackCard — Individual Modpack UI

The system SHALL provide a card component with all modpack metadata and actions.

#### Scenario: Available modpack card

- GIVEN modpack not installed
- WHEN card renders
- THEN show: icon (48x48), name, version, mcVersion badge, description (2 lines clamp), "Install" button

#### Scenario: Installed modpack card

- GIVEN modpack installed
- WHEN card renders
- THEN show: "Play" button (primary), "Uninstall" button (secondary, destructive), green "Installed" badge

#### Scenario: Downloading card

- GIVEN download in progress
- WHEN card renders
- THEN show: progress bar (0-100%), speed, "Cancel" button

#### Scenario: Error state card

- GIVEN modpack error
- WHEN card renders
- THEN show: red error badge, error message (1 line), "Retry" button

---

### Requirement: Modpack Installation Flow from UI

The system SHALL handle install/uninstall via UI actions with progress feedback.

#### Scenario: Install modpack from card

- GIVEN user clicks "Install" on available modpack
- WHEN clicked
- THEN ModpackManager SHALL download via `modpack:download`
- AND UI SHALL show progress via `modpack:download-progress`
- AND on complete, SHALL install via `modpack:install`
- AND UI SHALL show install progress via `modpack:install-progress`
- AND on success, card SHALL update to "Installed" state

#### Scenario: Cancel download from card

- GIVEN download in progress
- WHEN user clicks "Cancel"
- THEN `modpack:cancel-download` invoked
- AND card returns to "Available" state

#### Scenario: Uninstall modpack from card

- GIVEN user clicks "Uninstall" on installed modpack
- WHEN confirmed (inline confirmation)
- THEN `modpack:uninstall` invoked
- AND card returns to "Available" state

---

### Requirement: SettingsPage — Modpack Configuration

The system SHALL provide a SettingsPage with modpack-specific configuration.
(Previously: SettingsPage had Java, Game Dir, Memory, JVM Args, Offline Username, Fabric, Theme, Advanced)

#### Scenario: SettingsPage tabs

- GIVEN user opens SettingsPage
- WHEN rendered
- THEN tabs SHALL be: "General", "Java", "Modpacks", "Advanced"
- AND "General": Theme, Show Advanced Settings
- AND "Java": Java Path, Memory, JVM Args
- AND "Modpacks": Index URL, Fallback URLs, Modpacks Directory, Use RAM Disk, RAM Disk Drive
- AND "Advanced": Skipped Update Version

#### Scenario: Modpacks tab fields

- GIVEN Modpacks tab active
- WHEN rendered
- THEN show: Primary Index URL (HTTPS, required), Fallback URLs (add/remove list), Modpacks Directory (path picker), Use RAM Disk (checkbox, Windows hint), RAM Disk Drive Letter (enabled when RAM disk checked)

---

## REMOVED Requirements

### Requirement: PlayPage with Version Selector

(Reason: Vanilla version management removed; modpacks are the only launchable content)
(Migration: PlayPage component deleted. Launch initiated from ModpackCard "Play" button)

### Requirement: ProfileCard with Skin

(Reason: Skin system removed)
(Migration: ProfileCard component deleted. No profile display in shell)

### Requirement: DeviceCodeModal

(Reason: Device code now displayed inline in LoginPage)
(Migration: DeviceCodeModal component deleted. LoginPage renders userCode/verificationUri directly)

### Requirement: Tab Navigation

(Reason: Single post-login view replaces multi-tab shell)
(Migration: App.tsx no longer renders tabs; renders LoginPage or ModpackListPage directly)

---

## Data Models (Renderer)

### useModpacks Hook State

```typescript
interface ModpackState {
  modpacks: ModpackMeta[];
  statuses: Record<string, ModpackStatus>;
  loading: boolean;
  error: AppErrorJson | null;
  fetchList: () => Promise<void>;
  download: (modpackId: string) => Promise<void>;
  cancelDownload: (modpackId: string) => Promise<void>;
  install: (modpackId: string) => Promise<void>;
  uninstall: (modpackId: string) => Promise<void>;
}
```

### ModpackCard Props

```typescript
interface ModpackCardProps {
  modpack: ModpackMeta;
  status: ModpackStatus;
  onInstall: () => void;
  onPlay: () => void;
  onUninstall: () => void;
  onCancel: () => void;
  onRetry: () => void;
}
```

---

## IPC Channels (Renderer ↔ Main)

### New Channels Used by Renderer

| Channel | Direction | Payload |
|---------|-----------|---------|
| `modpack:list` | Main → Renderer (event) | `ModpackMeta[]` |
| `modpack:download` | Renderer → Main | `{ modpackId }` |
| `modpack:cancel-download` | Renderer → Main | `{ modpackId }` |
| `modpack:install` | Renderer → Main | `{ modpackId }` |
| `modpack:uninstall` | Renderer → Main | `{ modpackId }` |
| `modpack:download-progress` | Main → Renderer (event) | `{ modpackId, progress }` |
| `modpack:install-progress` | Main → Renderer (event) | `{ modpackId, progress }` |
| `modpack:installed` | Main → Renderer (event) | `ModpackMeta` |
| `modpack:uninstalled` | Main → Renderer (event) | `{ modpackId }` |
| `modpack:error` | Main → Renderer (event) | `{ modpackId?, error }` |

### Removed Channels

| Channel | Reason |
|---------|--------|
| `version:list`, `version:resolve` | Vanilla version management removed |
| `skin:resolve` | Skin system removed |
| `auth:login` with `provider: 'offline'` | Offline mode removed |

---

## Non-Functional Requirements

### Performance

- Modpack grid SHOULD virtualize for >50 modpacks (react-window)
- Icons SHOULD lazily load icons
- ModpackListPage SHOULD mount in <200ms after auth complete

### Accessibility

- ModpackCard buttons SHALL have aria-labels
- Progress bars SHALL have role="progressbar" with aria-valuenow
- Focus order: grid navigation via arrow keys
- Color contrast: status badges meet WCAG AA

### UX

- LoginPage: device code copy button, "Open browser" link
- ModpackListPage: pull-to-refresh on mobile, keyboard shortcut `R` to refresh
- SettingsPage: path picker uses OS dialog, RAM disk hint explains Windows admin requirement

---

## Acceptance Criteria

- [ ] App.tsx renders LoginPage when unauthenticated
- [ ] App.tsx renders ModpackListPage when authenticated
- [ ] No tabs, no PlayPage, no ProfileCard, no DeviceCodeModal in component tree
- [ ] ModpackListPage fetches and displays ModpackCard grid
- [ ] ModpackCard shows correct state: Available/Installing/Installed/Downloading/Error
- [ ] Install flow: click Install → download progress → install progress → Installed
- [ ] Play button on Installed card triggers `launch:play-modpack`
- [ ] Uninstall removes modpack and updates card to Available
- [ ] SettingsPage has General/Java/Modpacks/Advanced tabs with correct fields
- [ ] Modpacks tab: index URL, fallback URLs, modpacks dir, RAM disk toggle
- [ ] LoginPage shows device code inline (userCode, verificationUri, copy button)
- [ ] All removed components deleted: PlayPage, ProfileCard, DeviceCodeModal
- [ ] useModpacks hook provides all required actions
- [ ] modpackStore (Zustand) holds modpacks, statuses, loading, error