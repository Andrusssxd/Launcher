# Launch Pipeline Specification (Delta)

## MODIFIED Requirements

### Requirement: Modpack-Only Launch Pipeline

The LaunchPipeline SHALL be simplified to launch only installed modpacks. All vanilla version resolution, library downloading, asset downloading, and Fabric installation logic is REMOVED.
(Previously: Full pipeline with version manifest fetch, library resolution, asset index download, Fabric installer, classpath building from resolved version)

#### Scenario: Launch installed modpack

- GIVEN user clicks Play on an installed modpack
- WHEN launch:play invoked with ModpackLaunchConfig
- THEN the system SHALL:
  1. Parse modpack.json from installDir
  2. Resolve Java via JavaManager (javaVersion from modpack.json)
  3. Build classpath from installDir/mods/**/*.jar + installDir/libraries/**/*.jar
  4. Extract natives from libraries to temp dir
  5. Build JVM args (memory from modpack.json minMemory + config override)
  6. Build game args from modpack.json + auth session
  7. Spawn Java process
  8. Emit launch:status events (simplified state machine)
  9. Return LaunchHandle

#### Scenario: Modpack manifest missing

- GIVEN launch requested for modpackId
- AND installDir/modpack.json does not exist
- WHEN launch runs
- THEN emit `launch:error` with code `MODPACK_MANIFEST_MISSING`

#### Scenario: Modpack manifest invalid

- GIVEN modpack.json exists but fails zod validation
- WHEN launch runs
- THEN emit `launch:error` with code `MODPACK_MANIFEST_INVALID`

---

### Requirement: Simplified Classpath Assembly

Classpath SHALL be built directly from modpack directory — NO library resolution, NO version JSON, NO client.jar download.
(Previously: buildClasspath() used ResolvedVersion with libraries from version manifest)

#### Scenario: Build classpath from modpack dirs

- GIVEN installed modpack with:
  - `mods/mod1.jar`, `mods/mod2.jar`
  - `libraries/net/fabricmc/fabric-loader/.../fabric-loader.jar`
  - `libraries/org/lwjgl/lwjgl/.../lwjgl-natives-windows.jar`
- WHEN classpath built
- THEN include ALL .jar files from mods/ and libraries/ recursively
- AND extract natives from *-natives-<os>.jar to temp natives dir
- AND join with platform separator

---

### Requirement: Simplified Launch State Machine

Launch state machine SHALL only include states relevant to modpack launch.
(Previously: idle, preparing, downloading_version, downloading_assets, installing_libraries, checking_java, downloading_java, building_classpath, launching, playing, cleanup, error)

#### Scenario: New state progression

- GIVEN modpack launch starts
- THEN states emitted in order:
  1. `preparing` — verify manifest, resolve Java, build classpath
  2. `launching` — spawn process
  3. `playing` — process running, PID known
  4. `cleanup` — process exited, clean temp dirs
  5. `idle` — ready

REMOVED states: `downloading_version`, `downloading_assets`, `installing_libraries`, `checking_java`, `downloading_java`, `building_classpath`

---

### Requirement: Game Arguments from Modpack

Game arguments SHALL be constructed from modpack.json fields and auth session — NO version JSON argument templates.
(Previously: buildGameArgs() used ResolvedVersion.arguments.game or minecraftArguments with token substitution)

#### Scenario: Minimal game args for modpack

- GIVEN modpack.json with mainClass, assetsDir, mcVersion
- AND AuthSession with username, uuid, accessToken
- WHEN game args built
- THEN args include:
  - `--username <username>`
  - `--uuid <uuid-no-dashes>`
  - `--accessToken <accessToken>`
  - `--gameDir <installDir>`
  - `--assetsDir <installDir>/<assetsDir>`
  - `--assetIndex <mcVersion>`
  - `--version <modpackName>`
  - `--versionType <modpackId>`
  - `--userProperties {}`
  - `--userType msa`
  - Any custom `gameArgs` from modpack.json

---

### Requirement: JVM Arguments (Whitelist Retained)

JVM argument whitelist filtering SHALL be retained for user and modpack args.
Memory args derived from modpack.json minMemory (user config can override max).

#### Scenario: JVM args for modpack

- GIVEN modpack.json `minMemory: 4096`, config `memory: 6144`, config `jvmArgs: ["-XX:+UseG1GC"]`
- WHEN JVM args built
- THEN include: `-Xms4096m -Xmx6144m -XX:+UseG1GC`
- AND `-Djava.library.path=<nativesDir>`
- AND `-Dminecraft.launcher.brand=<modpackId>`
- AND `-Dminecraft.launcher.version=<modpackVersion>`

---

## REMOVED Requirements

### Requirement: Version Manifest Resolution

(Reason: Modpacks are pre-packaged; no version manifest needed)
(Migration: VersionManager removed; launch pipeline no longer calls version resolution)

### Requirement: Library Download and Resolution

(Reason: All libraries bundled in modpack ZIP)
(Migration: Library download code removed; classpath built from local files)

### Requirement: Asset Index and Asset Download

(Reason: Assets bundled in modpack ZIP)
(Migration: Asset download code removed)

### Requirement: Fabric Installer Integration

(Reason: Fabric/loader included in modpack)
(Migration: FabricManager removed; no Fabric version resolution)

---

## Data Models (Modified)

### LaunchConfig → ModpackLaunchConfig

```typescript
// REMOVED: version, loaderType, loaderVersion, assetIndex, serverIp, serverPort
// NEW: modpackId, installDir, mainClass, javaVersion, minMemory, assetsDir

interface ModpackLaunchConfig {
  modpackId: string;
  modpackVersion: string;
  installDir: string;           // Path to extracted modpack
  mainClass: string;            // From modpack.json
  javaVersion: number;          // From modpack.json
  minMemory: number;            // From modpack.json (MB)
  assetsDir: string;            // Relative path from installDir (e.g., "assets")
  gameDir: string;              // Usually same as installDir
  jvmArgs: string[];            // User config (whitelist filtered)
  customGameArgs?: string[];    // From modpack.json gameArgs
}
```

### LaunchState (Simplified)

```typescript
type LaunchState =
  | { status: 'idle' }
  | { status: 'preparing' }
  | { status: 'launching' }
  | { status: 'playing'; pid: number }
  | { status: 'cleanup' }
  | { status: 'error'; error: AppErrorJson };
```

---

## IPC Channels (Modified)

### Request Channels

| Channel | Old Payload | New Payload |
|---------|-------------|-------------|
| `launch:play` | `LaunchConfig` (vanilla) | `ModpackLaunchConfig` |
| `launch:cancel` | `void` | `void` |

### Response Channels

| Channel | Payload | Change |
|---------|---------|--------|
| `launch:play` | `LaunchHandle` | Unchanged |

### Event Channels

| Channel | Old Payload | New Payload |
|---------|-------------|-------------|
| `launch:status` | `LaunchState` (full) | `LaunchState` (simplified) |
| `launch:log` | `{ line, level }` | Unchanged |
| `launch:error` | `AppErrorJson` | Unchanged |

REMOVED: `launch:progress` (no download progress in modpack launch)

---

## Error Codes (Modified)

### Added

| Code | Description |
|------|-------------|
| `MODPACK_MANIFEST_MISSING` | modpack.json not found |
| `MODPACK_MANIFEST_INVALID` | modpack.json fails validation |
| `MODPACK_MISSING_LIBRARIES` | Required JARs not in mods/libraries |
| `MODPACK_JAVA_VERSION_MISMATCH` | Required Java not available |

### Removed

| Code | Reason |
|------|--------|
| `MANIFEST_FETCH_FAILED` | Version manifest removed |
| `VERSION_DOWNLOAD_FAILED` | Version download removed |
| `LIBRARY_DOWNLOAD_FAILED` | Library download removed |
| `ASSET_DOWNLOAD_FAILED` | Asset download removed |

---

## Non-Functional Requirements

### Performance

- Classpath building SHOULD use fast glob (node:fs.promises readdir with recursive)
- Java resolution SHOULD complete in <500ms (cached detection)
- Process spawn SHOULD occur within 1s of Play click

### Reliability

- All temp dirs (natives, extraction) registered for cleanup on exit
- Process tree kill on cancel/app quit
- Orphaned temp dirs cleaned on next launch

---

## Acceptance Criteria

- [ ] LaunchPipeline no longer imports VersionManager, FabricManager, ResolvedVersion, VersionManifest
- [ ] launch:play handler accepts ModpackLaunchConfig
- [ ] Classpath built from installDir/mods + installDir/libraries
- [ ] Game args built from modpack.json + auth (no version JSON)
- [ ] Launch state machine: idle → preparing → launching → playing → cleanup → idle
- [ ] Removed states not emitted
- [ ] JavaManager.resolveJava(javaVersion) called
- [ ] Error codes: MODPACK_MANIFEST_MISSING, MODPACK_MANIFEST_INVALID, MODPACK_MISSING_LIBRARIES
- [ ] No library/asset/version download code paths remain
- [ ] LaunchHandle returned with pid and exitCode promise
- [ ] Cancellation kills process tree and cleans up
- [ ] launch:progress event NOT emitted