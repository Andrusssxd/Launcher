# Configuration Specification (Delta) — Java Detection Overhaul

Delta against `openspec/specs/configuration/spec.md`. Only changes relative to the base spec are documented below. All unchanged requirements, scenarios, data models, IPC channels, and acceptance criteria remain in effect.

---

## MODIFIED Requirements

### Requirement: AppSettings Schema — Add detectedJavaPath Cache

The `AppSettings` schema SHALL be extended with an optional `detectedJavaPath` field to persist the last successfully auto-detected Java path across sessions.

(Previously: The schema had `javaPath: string | null` for user-configured manual paths only. No cache existed for auto-detected results — every launch rescanned all detection sources.)

#### Scenario: Cache auto-detected Java path on first detection

- GIVEN JavaManager completes full detection (PATH, Registry, LOCALAPPDATA, JAVA_HOME)
- AND a valid Java installation is found
- WHEN detection finishes
- THEN `detectedJavaPath` SHALL be set in config to the resolved absolute path
- AND the value SHALL be persisted to disk via configStore

#### Scenario: Skip re-scan when cache is fresh

- GIVEN `detectedJavaPath` is non-null and points to an existing file
- WHEN a new launch is requested
- THEN JavaManager SHALL use the cached path directly
- AND SHALL NOT re-run full detection (PATH, Registry, LOCALAPPDATA, JAVA_HOME)
- AND a quick stat check (`fs.exists`) SHALL verify the file still exists

#### Scenario: Cache invalidated on rescan request

- GIVEN `detectedJavaPath` is cached from a previous session
- WHEN user clicks "Rescan Java" (via Settings or IPC)
- THEN `detectedJavaPath` SHALL be cleared
- AND full detection SHALL run again
- AND the new result SHALL replace the cache

#### Scenario: Cache cleared when file no longer exists

- GIVEN `detectedJavaPath` points to a Java executable that was deleted or moved
- WHEN the stat check fails at launch time
- THEN `detectedJavaPath` SHALL be set to `null`
- AND full detection SHALL run (fallback to auto-detection)
- AND the new result SHALL replace the cache if found

#### Scenario: Manual path takes priority over cache

- GIVEN both `javaPath` (user-set manual path) and `detectedJavaPath` (auto-detected) are non-null
- WHEN Java resolution runs
- THEN `javaPath` SHALL take priority
- AND `detectedJavaPath` SHALL be ignored for that resolution
- AND `detectedJavaPath` SHALL NOT be invalidated by the presence of `javaPath`

---

## NEW Requirements

### Requirement: Manual Java Path Picker (Settings UI)

The Settings UI SHALL provide a "Browse..." button that opens a native file dialog for manual Java executable selection.

#### Scenario: Browse and select Java executable

- GIVEN user is on Settings → Java section
- WHEN user clicks "Browse..."
- THEN the system SHALL open a native file dialog
- AND on Windows, filter to show `java.exe`
- AND on macOS/Linux, filter to show `java` (executable files)
- AND on selection, save the chosen path to config as `javaPath`
- AND display the selected path in the Settings UI

#### Scenario: Clear manual Java path

- GIVEN `javaPath` is set (manual path active)
- WHEN user clicks "Clear" or "Reset to auto-detect"
- THEN `javaPath` SHALL be set to `null` in config
- AND the UI SHALL reflect that auto-detection is active
- AND subsequent launches SHALL use `detectedJavaPath` or auto-detection fallback

#### Scenario: Browse dialog cancelled

- GIVEN the native file dialog is open
- WHEN user cancels (closes dialog without selecting)
- THEN `javaPath` SHALL NOT be modified
- AND the current path (if any) SHALL remain

#### Scenario: Browse and select invalid file

- GIVEN the native file dialog returns a path
- WHEN the selected file is not a valid Java executable (basic validation fails)
- THEN the system SHALL show an error toast: "Selected file is not a valid Java executable"
- AND SHALL NOT update `javaPath`
- AND the previous value (if any) SHALL remain

---

## Data Models (Modified)

### AppSettings Schema (Delta)

```typescript
const appSettingsSchema = z.object({
  // ... all existing fields from base spec (v2 schema) unchanged ...

  // NEW: auto-detection cache
  detectedJavaPath: z.string().nullable().default(null),

  // EXISTING (unchanged): user-configured manual path
  javaPath: z.string().nullable().default(null),

  // ... all other existing fields unchanged ...
});
```

---

## IPC Channels (Delta)

### New Channels

| Channel | Request | Response | Description |
|---------|---------|----------|-------------|
| `java:select-path` | `void` | `{ path: string \| null }` | Opens native file dialog, returns selected path or null on cancel |
| `java:clear-cache` | `void` | `void` | Clears `detectedJavaPath` cache and triggers rescan on next launch |
| `java:rescan` | `void` | `{ path: string \| null; version: number \| null; vendor: string \| null }` | Forces full re-detection, updates cache, returns result |

### Preload API Exposure

The preload bridge SHALL expose:

```typescript
// New methods on the existing API object
selectJavaPath: () => Promise<string | null>
clearJavaCache: () => Promise<void>
rescanJava: () => Promise<{ path: string | null; version: number | null; vendor: string | null }>
```

---

## Acceptance Criteria (Delta)

- [ ] `detectedJavaPath` (nullable string, default null) added to AppSettings schema
- [ ] Auto-detected Java path saved to config after successful detection
- [ ] Cached path reused on subsequent launches (no re-scan)
- [ ] Cache cleared when file no longer exists (stat check fails)
- [ ] Manual `javaPath` takes priority over `detectedJavaPath`
- [ ] "Browse..." button in Settings opens native file dialog
- [ ] Selected path saved as `javaPath`
- [ ] "Clear" button removes manual path (sets `javaPath` to null)
- [ ] Invalid selection shows error toast, does not update path
- [ ] IPC channels `java:select-path`, `java:clear-cache`, `java:rescan` implemented
- [ ] Preload bridge exposes `selectJavaPath`, `clearJavaCache`, `rescanJava`
- [ ] All existing configuration scenarios from base spec remain valid and pass
- [ ] Library download code paths remain completely untouched
