# Modpack Launch Specification

## Purpose

This spec defines the simplified launch pipeline for pre-packaged modpacks. Unlike the vanilla pipeline, there is NO version manifest resolution, NO library download, NO asset index download, and NO Fabric/Forge installer. The modpack ZIP contains everything needed: Minecraft client JAR, mods, loader libraries, config, assets, and a modpack.json with launch metadata.

## Requirements

### Requirement: Launch from Modpack Metadata

The system SHALL read launch configuration exclusively from the installed modpack's modpack.json.

No version resolution, no library resolution, no asset index download.

#### Scenario: Read modpack.json for launch config

- GIVEN an installed modpack with modpack.json at `<installDir>/modpack.json`
- WHEN user clicks "Play" on that modpack
- THEN the system SHALL parse modpack.json
- AND extract: `mainClass`, `javaVersion`, `minMemory`, `assetsDir`
- AND build classpath from `<installDir>/mods/*.jar` + `<installDir>/libraries/**/*.jar`

#### Scenario: Missing or invalid modpack.json

- GIVEN an installed modpack directory without modpack.json or with invalid JSON
- WHEN launch is attempted
- THEN the system SHALL emit `launch:error` with code `MODPACK_MANIFEST_MISSING` or `MODPACK_MANIFEST_INVALID`

---

### Requirement: Java Version Resolution via JavaManager

The system SHALL use JavaManager to detect or download the Java version specified in modpack.json.

If the required version is not installed, JavaManager SHALL download and install it automatically.

#### Scenario: Required Java version already installed

- GIVEN modpack.json specifies `javaVersion: 21`
- AND JavaManager detects Java 21 at `/path/to/java21`
- WHEN launch runs
- THEN the system SHALL use that Java path

#### Scenario: Required Java version missing — auto-download

- GIVEN modpack.json specifies `javaVersion: 21`
- AND no Java 21 is detected
- WHEN launch runs
- THEN JavaManager SHALL download Eclipse Temurin 21
- AND install to app data directory
- AND launch SHALL use the newly installed Java

#### Scenario: Java download fails

- GIVEN Java download fails (network, checksum mismatch)
- WHEN download is attempted
- THEN the system SHALL emit `launch:error` with code `JAVA_DOWNLOAD_FAILED`

---

### Requirement: Classpath Assembly from Modpack Directory

The system SHALL build the Java classpath from the modpack's extracted directory structure.

Structure: `mods/` (mod JARs), `libraries/` (loader + dependency JARs). All .jar files included.

#### Scenario: Build classpath from modpack dirs

- GIVEN installed modpack with `mods/*.jar` and `libraries/**/*.jar`
- WHEN classpath is built
- THEN the system SHALL collect all .jar files recursively from both dirs
- AND join with platform separator (`;` Windows, `:` Unix)
- AND include the Minecraft client JAR if present in root or mods/

#### Scenario: Missing required JARs

- GIVEN modpack.json references a mainClass but required JARs missing from mods/libraries
- WHEN launch runs
- THEN the system SHALL emit `launch:error` with code `MODPACK_MISSING_LIBRARIES`

---

### Requirement: Game Arguments from Modpack Config

The system SHALL pass game arguments to the main class based on modpack.json and auth session.

No version JSON argument templates — modpack defines its own args or uses sensible defaults.

#### Scenario: Use default game arguments

- GIVEN modpack.json does not specify custom gameArgs
- WHEN launch runs
- THEN the system SHALL pass minimal args:
  ```
  --username <username>
  --uuid <uuid-without-dashes>
  --accessToken <accessToken>
  --gameDir <gameDir>
  --assetsDir <assetsDir>
  --assetIndex <mcVersion>
  --version <modpackName>
  --versionType <modpackId>
  --userProperties {}
  --userType msa
  ```

#### Scenario: Custom game arguments from modpack.json

- GIVEN modpack.json contains `gameArgs: ["--customFlag", "value"]`
- WHEN launch runs
- THEN the system SHALL append custom args after defaults

---

### Requirement: JVM Arguments with Whitelist Filtering

The system SHALL apply JVM argument whitelist (existing behavior) to user-configured args and modpack-specified args.

Memory args (`-Xmx`, `-Xms`) derived from modpack.json `minMemory` + config override.

#### Scenario: Build JVM args for modpack launch

- GIVEN modpack.json `minMemory: 4096`, config `memory: 6144`, config `jvmArgs: ["-XX:+UseG1GC"]`
- WHEN JVM args built
- THEN the system SHALL use `-Xms4096m -Xmx6144m` (config wins for max)
- AND include `-Djava.library.path=<nativesDir>` (natives extracted from libraries)
- AND include whitelist-filtered user jvmArgs
- AND include `-Dminecraft.launcher.brand=<modpackId>`
- AND include `-Dminecraft.launcher.version=<modpackVersion>`

#### Scenario: Modpack-specified JVM args

- GIVEN modpack.json contains `jvmArgs: ["-XX:+UnlockExperimentalVMOptions"]`
- WHEN JVM args built
- THEN the system SHALL whitelist-filter modpack jvmArgs and append

---

### Requirement: Natives Extraction

The system SHALL extract native libraries from `libraries/` to a temp natives directory for `-Djava.library.path`.

Only JARs with native classifiers (e.g., `natives-windows`, `natives-linux`) are extracted.

#### Scenario: Extract natives from libraries

- GIVEN modpack libraries include LWJGL natives JARs
- WHEN launch prepares
- THEN the system SHALL find JARs matching `*-natives-<os>.jar`
- AND extract .dll/.so/.dylib to temp natives dir
- AND pass path via `-Djava.library.path`

---

### Requirement: Launch State Machine (Simplified)

The system SHALL emit launch status events through a simplified state machine.

Vanilla states `downloading_version`, `downloading_assets`, `installing_libraries`, `checking_java`, `downloading_java` are REMOVED.

New states: `preparing` → `launching` → `playing` → `cleanup` → `idle` (or `error`).

#### Scenario: Launch state progression

- GIVEN user clicks Play on installed modpack
- WHEN launch starts
- THEN states emitted in order:
  1. `preparing` (parse modpack.json, resolve Java, build classpath)
  2. `launching` (spawn Java process)
  3. `playing` (process running, PID emitted)
  4. `cleanup` (on exit, clean temp dirs)
  5. `idle` (back to ready)

#### Scenario: Launch error state

- GIVEN any error during preparation or spawn
- WHEN error occurs
- THEN state SHALL be `error` with `AppErrorJson`
- AND cleanup SHALL run

---

### Requirement: Launch Cancellation

The system SHALL support cancelling a launch in progress (before or during game run).

#### Scenario: Cancel during preparation

- GIVEN launch is in `preparing` state
- WHEN user clicks Cancel
- THEN the system SHALL abort preparation
- AND emit `launch:cancelled`
- AND state SHALL return to `idle`

#### Scenario: Cancel during game play

- GIVEN game is running (`playing` state)
- WHEN user clicks Cancel
- THEN the system SHALL kill the Java process tree
- AND emit `launch:cancelled`
- AND cleanup SHALL run
- AND state SHALL return to `idle`

---

## Data Models

### ModpackLaunchConfig (New — replaces LaunchConfig)

```typescript
interface ModpackLaunchConfig {
  modpackId: string;              // Modpack identifier
  modpackVersion: string;         // Modpack version
  mainClass: string;              // From modpack.json
  javaVersion: number;            // From modpack.json (e.g., 21)
  minMemory: number;              // From modpack.json (MB)
  gameDir: string;                // <installDir> or config override
  assetsDir: string;              // <installDir>/<assetsDir>
  jvmArgs: string[];              // User config + modpack.json
  gameArgs?: string[];            // Optional from modpack.json
  width?: number;
  height?: number;
  serverIp?: string;
  serverPort?: number;
}
```

### LaunchState (Modified — simplified)

```typescript
type LaunchState =
  | { status: 'idle' }
  | { status: 'preparing' }
  | { status: 'launching' }
  | { status: 'playing'; pid: number }
  | { status: 'cleanup' }
  | { status: 'error'; error: AppErrorJson };
```

Removed states: `downloading_version`, `downloading_assets`, `installing_libraries`, `checking_java`, `downloading_java`, `building_classpath`.

---

## IPC Channels

### Request Channels

| Channel | Request Payload | Response Payload |
|---------|-----------------|------------------|
| `launch:play-modpack` | `{ modpackId: string; overrides?: Partial<ModpackLaunchConfig> }` | `LaunchHandle` |
| `launch:cancel` | `void` | `void` |
| `launch:get-status` | `void` | `LaunchState` |

### Event Channels

| Channel | Event Payload |
|---------|---------------|
| `launch:status` | `LaunchState` |
| `launch:log` | `{ line: string; level: 'stdout' \| 'stderr' }` |
| `launch:error` | `AppErrorJson` |
| `launch:cancelled` | `void` |

Removed channels: `launch:play` (old LaunchConfig), `launch:progress` (no multi-stage progress).

---

## Error Codes (Modpack Launch)

| Code | Description |
|------|-------------|
| `MODPACK_MANIFEST_MISSING` | modpack.json not found |
| `MODPACK_MANIFEST_INVALID` | modpack.json schema validation failed |
| `MODPACK_MISSING_LIBRARIES` | Required JARs not found in mods/libraries |
| `MODPACK_JAVA_VERSION_MISMATCH` | Required Java version unavailable and download failed |
| `MODPACK_MAIN_CLASS_NOT_FOUND` | Main class not on classpath |

---

## Non-Functional Requirements

### Performance

- Launch preparation (parse manifest → resolve Java → build classpath) SHOULD complete in <3s
- No network calls during launch (except Java download if missing)
- Classpath assembly SHOULD use fast glob (Node.js fs.promises)

### Reliability

- JavaManager caches detected installations; re-scan on demand
- Natives extraction uses temp dir registered for cleanup
- Process tree kill on cancel/quit uses `tree-kill` (cross-platform)

### Platform

- Windows: natives are `.dll`, classpath separator `;`
- Linux: natives are `.so`, classpath separator `:`
- macOS: natives are `.dylib`, classpath separator `:`
- Java download: Eclipse Temurin (Adoptium) API

---

## Acceptance Criteria

- [ ] Launch reads modpack.json for mainClass, javaVersion, minMemory, assetsDir
- [ ] JavaManager resolves/downloads required Java version
- [ ] Classpath built from mods/*.jar + libraries/**/*.jar
- [ ] Natives extracted from libraries to temp dir
- [ ] JVM args: memory from modpack.json min + config override, whitelist filtering
- [ ] Game args: defaults + optional modpack.json gameArgs
- [ ] Simplified state machine: idle → preparing → launching → playing → cleanup → idle
- [ ] Cancel kills process tree and cleans up
- [ ] Error codes for manifest, libraries, Java, main class
- [ ] IPC channels: `launch:play-modpack`, `launch:cancel`, events `launch:status`, `launch:log`, `launch:error`
- [ ] Old LaunchConfig, ResolvedVersion, version/skin IPC completely removed
- [ ] No VersionManager, FabricManager, library/asset download code paths remain