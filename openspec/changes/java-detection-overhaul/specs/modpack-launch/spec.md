# Modpack Launch Specification (Delta) — Java Detection Overhaul

Delta against `openspec/specs/modpack-launch/spec.md`. Only changes relative to the base spec are documented below. All unchanged requirements, scenarios, data models, IPC channels, error codes, and acceptance criteria remain in effect.

---

## MODIFIED Requirements

### Requirement: Java Version Resolution (No Auto-Download)

The system SHALL resolve the Java version declared in `ModpackMeta.javaVersion` via JavaManager detection (PATH, Registry, LOCALAPPDATA, JAVA_HOME, cache). The system SHALL NOT automatically download missing Java runtimes.

(Previously: JavaManager would download Eclipse Temurin automatically if the required version was not installed. Java auto-download is DEFERRED per change scope.)

#### Scenario: Required Java version found — proceed normally

- GIVEN modpack specifies `javaVersion: 21`
- AND JavaManager detects Java 21 at a known location
- WHEN launch runs
- THEN the system SHALL use that Java path
- AND SHALL proceed to launch without any dialog intervention
- AND SHALL NOT show a warning

#### Scenario: Different Java version found — warning dialog

- GIVEN modpack specifies `javaVersion: 21`
- AND no Java 21 is detected
- BUT a different Java version IS detected (e.g., Java 17 at `/path/to/java17` with vendor `Eclipse Temurin`)
- WHEN launch runs
- THEN the system SHALL show a warning dialog with:
  - Required version: **21**
  - Found version: **17**
  - Vendor: **Eclipse Temurin**
  - Source path: **/path/to/java17**
  - "Continue Anyway" button — proceeds with found Java
  - "Browse..." button — opens native file dialog for manual selection
  - "Cancel" button — aborts launch (returns to idle)
- AND the dialog SHALL NOT block the launch pipeline — user choice is respected

#### Scenario: No Java detected at all — warning dialog

- GIVEN modpack specifies `javaVersion: 21`
- AND JavaManager finds NO Java installation on the system
- WHEN launch runs
- THEN the system SHALL show a warning dialog with:
  - Message: **No Java installation found**
  - "Browse..." button — locate Java manually
  - "Cancel" button — aborts launch
- AND SHALL NOT attempt automatic download
- AND SHALL NOT throw a blocking error

#### Scenario: User clicks "Continue Anyway"

- GIVEN the Java version mismatch warning dialog is shown
- WHEN user clicks "Continue Anyway"
- THEN the system SHALL proceed with the currently found Java version
- AND emit `launch:status` with `preparing` state
- AND SHALL NOT emit `MODPACK_JAVA_VERSION_MISMATCH` as an error
- AND the launch SHALL proceed normally (classpath, game args, JVM args, spawn)

#### Scenario: User clicks "Browse..." on warning dialog

- GIVEN the Java warning dialog is shown
- WHEN user clicks "Browse..."
- THEN the system SHALL open a native file dialog (filtered to `java.exe` / `java`)
- AND on selection (user picks a file):
  - Save the chosen path to config as `javaPath`
  - Use that Java executable for this launch
  - Proceed with launch preparation
- AND on cancel (user closes dialog without selection):
  - Return to the warning dialog
  - The launch is still pending user choice (not cancelled)

#### Scenario: User clicks "Cancel" on warning dialog

- GIVEN the Java warning dialog is shown
- WHEN user clicks "Cancel"
- THEN the system SHALL abort the launch
- AND emit `launch:cancelled`
- AND state SHALL return to `idle`
- AND SHALL NOT emit any error (user-initiated cancellation is not an error)

---

### Requirement: Warning Dialog Shows Java Details

The warning dialog SHALL display detailed information about the detected Java installation to help the user make an informed decision.

#### Scenario: Full Java details in version mismatch dialog

- GIVEN a Java version mismatch is detected
- WHEN the warning dialog is shown
- THEN the dialog SHALL display:
  - **Required Java version**: from `ModpackMeta.javaVersion`
  - **Detected Java version**: major version number from `java -version`
  - **Vendor**: OpenJDK / Eclipse Temurin / Oracle / Microsoft / etc.
  - **Source**: How Java was found (PATH, Registry, LOCALAPPDATA, JAVA_HOME, cache, manual)
  - **Path**: Full filesystem path to the Java executable
- AND the layout SHALL be readable at a glance (grouped, labelled)

#### Scenario: Minimal details when no Java found

- GIVEN no Java installation is detected
- WHEN the warning dialog is shown
- THEN the dialog SHALL display:
  - **Required Java version**: from `ModpackMeta.javaVersion`
  - **Detected**: None
  - **Action prompt**: "No Java installation was found on your system. Browse to locate java.exe manually."
- AND SHALL NOT show vendor/source/path (none available)

---

## REMOVED Requirements

### Requirement: Java Auto-Download (Deferred)

(Reason: Java auto-download is deferred to a future change. Per user requirement, library download changes are left untouched and Java download is explicitly out of scope.)

Scenarios removed from base spec:
- "Required Java version missing — auto-download"
- "Java download fails"

### Requirement: JAVA_DOWNLOAD_FAILED Error Code

(Reason: The error code `JAVA_DOWNLOAD_FAILED` is no longer emitted because auto-download is not attempted. Removed from error code table.)

---

## Error Codes (Modified)

### Removed

| Code | Reason |
|------|--------|
| `JAVA_DOWNLOAD_FAILED` | Auto-download deferred — no download, no failure |

### Modified Behavior

| Code | Old Behavior | New Behavior |
|------|-------------|--------------|
| `MODPACK_JAVA_VERSION_MISMATCH` | Blocking error — launch aborted, error emitted | Informational warning — emitted as a warning event (optional), NEVER blocks launch. Dialog shows user options instead. |

---

## Data Models (Delta)

### JavaWarningDialogResult (New)

```typescript
interface JavaWarningDialogResult {
  action: 'continue' | 'cancel';
  source: {
    requiredVersion: number;      // From ModpackMeta.javaVersion
    foundVersion: number | null;  // Detected major version, null if none
    vendor: string | null;        // Java vendor string
    detectionSource: string | null; // 'path' | 'registry' | 'localappdata' | 'java_home' | 'cache' | 'manual' | null
    path: string | null;          // Full path to java executable
  };
  manualSelection?: string;       // Present if user chose "Browse..." and picked a file
}
```

---

## Preload / IPC (Delta)

### New IPC Channels

| Channel | Direction | Payload | Description |
|---------|-----------|---------|-------------|
| `java:show-warning-dialog` | Main → Renderer (invoke) | `JavaWarningDialogResult['source']` | Shows the Java version warning dialog, returns `JavaWarningDialogResult` |
| `launch:play-modpack` | Modified | Now accepts `overrides.javaPath?: string` | Existing channel extended with optional manual path override |
| `java:select-path` | Shared with config spec | See configuration delta | Same native file dialog, reusable |

### Preload Exposure

```typescript
showJavaWarning: (source: JavaWarningDialogResult['source']) => Promise<JavaWarningDialogResult>
```

---

## Non-Functional Requirements (Delta)

### Updated

- **Performance**: Java resolution SHOULD complete in <500ms when cache is fresh (was: <3s for full detection + optional download)
- **Performance**: Warning dialog SHOULD appear within 200ms of detection completing
- **Reliability**: Warning dialog is renderer-side (non-blocking main process). The main process awaits the dialog result without blocking IPC.

### Removed

- Auto-download reliability constraints (deferred)
- Eclipse Temurin API dependency (no download, no API call)

---

## Acceptance Criteria (Delta)

- [ ] Java version requirement sourced from `ModpackMeta.javaVersion` at launch time
- [ ] No automatic Java download attempted — **zero code paths download Java**
- [ ] Library download code paths remain completely untouched
- [ ] Warning dialog shown when required Java version is not found
- [ ] Warning dialog shows: required version, found version, vendor, detection source, path
- [ ] "Continue Anyway" lets user proceed with any available Java
- [ ] "Browse..." opens native file dialog, saves selection to config, proceeds
- [ ] "Cancel" aborts launch cleanly (state returns to idle, no error)
- [ ] `JAVA_DOWNLOAD_FAILED` error code removed from spec and code
- [ ] `MODPACK_JAVA_VERSION_MISMATCH` no longer blocks launch (warning only)
- [ ] Warning dialog details: version, vendor, source, path displayed
- [ ] All existing modpack-launch scenarios (classpath, game args, JVM args, natives, state machine, cancellation) remain valid and pass
