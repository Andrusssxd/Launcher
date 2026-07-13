# Design: Modpack Redesign — Convert vanilla launcher to modpack-only

## Technical Approach

Strip all vanilla Minecraft infrastructure (version manifest, asset index, library resolution, Fabric installer, skin system, offline auth). Replace with a curated modpack delivery system: download AES-obfuscated ZIPs from a remote index, run a 7-layer obfuscation pipeline, then launch via simplified classpath from extracted modpack dir. Renderer becomes a post-login modpack grid.

## Architecture Decisions

### Decision: Service architecture pattern

| Option | Tradeoff | Decision |
|--------|----------|----------|
| Classes (instantiated) | Testable DI but diverges from existing module-level pattern | **Rejected** |
| Module-level functions + module state | Matches existing AuthService, LaunchPipeline, JavaManager exactly | **Adopted** |

Keep the existing pattern: each service is a module with exported functions and private module-level state. No DI, no classes.

### Decision: Static obfuscation key origin

| Option | Tradeoff | Decision |
|--------|----------|----------|
| Electron safeStorage + HKDF | Ties key to user machine — cannot decrypt modpack ZIPs across machines | **Rejected** |
| Build-time binary constant | Deterministic, machine-independent, trivially extracted but adequate for obfuscation | **Adopted** |

The key is a compile-time constant (obfuscated in binary). Document: this is NOT a security boundary — it is obfuscation layer 2 of 7.

### Decision: Zip Slip protection strategy

| Option | Tradeoff | Decision |
|--------|----------|----------|
| Use `yauzl` (strict mode) | No streaming extract, memory overhead for large ZIPs | **Rejected** |
| `adm-zip` + manual path validation | Streaming capable, validate each entry path against target root | **Adopted** |

Validate every extracted entry: `path.resolve(extractDir, entryPath)` must start with `path.resolve(extractDir)`. Reject and abort on violation.

### Decision: RAM disk approach

| Option | Tradeoff | Decision |
|--------|----------|----------|
| Windows `imdisk` (kernel driver) | Requires admin, unpredictable availability | **Rejected** |
| Windows `subst` (virtual drive) | No actual RAM speed, user-visible drive letter | **Rejected** |
| Graceful fallback temp dir | Works everywhere, no admin needed, slightly slower reads | **Adopted** |

RAM disk is an *optional* layer — if available (`imdisk` or `fsutil`), use it; if not, fall back to `os.tmpdir()`. Always log the decision.

## Data Flow

### Auth flow (simplified, MS OAuth only)

```
Renderer                    Main                         Azure AD
   │                          │                             │
   ├─ auth:login(microsoft) ──┤                             │
   │                          ├── POST /devicecode ────────►│
   │                          │◄── {user_code, uri} ───────┤
   │◄─ auth:device-code ──────┤                             │
   │                          │  [user opens uri, enters code]
   │                          ├── POLL /token ────────────►│
   │                          │◄── {access_token} ─────────┤
   │                          ├── XBL ──► XSTS ──► MC ────►│
   │◄─ auth:complete ────────┤                             │
```

### Modpack install flow

```
Renderer          Main                           Remote
   │                │                               │
   ├─ modpack:install(id) ─┤                       │
   │                       ├── GET index.json ────►│
   │                       │◄── modpack list ──────┤
   │                       │  [find modpack URL]   │
   │                       ├── GET modpack.zip ───►│
   │◄─ modpack:progress ───┤  (stream)             │
   │                       │  decrypt AES-256-GCM  │
   │                       │  hash-rename non-.jar │
   │                       │  extract (Zip Slip)   │
   │◄─ modpack:progress ───┤                       │
   │◄─ modpack:installed ──┤                       │
```

### Modpack launch flow

```
Renderer          Main                          Java
   │                │                            │
   ├─ modpack:launch(id) ─┤                     │
   │                       │  verify installed   │
   │                       │  detect Java        │
   │                       │  copy to RAM disk?  │
   │                       │  build classpath    │
   │                       ├── spawn java ──────►│
   │◄─ launch:status ──────┤                     │
   │◄─ launch:log ─────────┤  stdout/stderr ────►│
   │◄─ launch:status ──────┤  exit → cleanup ───►│
```

## File Changes

| File | Action | Description |
|------|--------|-------------|
| `src/main/services/ModpackManager.ts` | **Create** | Modpack index fetch, download, install, uninstall, verify (~400 LOC) |
| `src/main/services/ObfuscationService.ts` | **Create** | 7-layer obfuscation pipeline (~350 LOC) |
| `src/main/ipc/modpack.ipc.ts` | **Create** | IPC handlers for modpack channels (~60 LOC) |
| `src/renderer/src/components/ModpackListPage.tsx` | **Create** | Post-login modpack grid (~250 LOC) |
| `src/renderer/src/components/ModpackCard.tsx` | **Create** | Individual modpack card (~80 LOC) |
| `src/renderer/src/hooks/useModpacks.ts` | **Create** | Modpack data + launch hook (~120 LOC) |
| `src/renderer/src/store/modpackStore.ts` | **Create** | Zustand store for modpack state (~80 LOC) |
| `src/main/services/VersionManager.ts` | **Delete** | Vanilla version manifest |
| `src/main/services/FabricManager.ts` | **Delete** | Fabric installer logic |
| `src/main/services/SkinService.ts` | **Delete** | Skin fetch/cache |
| `src/main/ipc/version.ipc.ts` | **Delete** | Version IPC handlers |
| `src/main/ipc/skin.ipc.ts` | **Delete** | Skin IPC handlers |
| `src/renderer/src/components/PlayPage.tsx` | **Delete** | Vanilla play page |
| `src/renderer/src/components/ProfileCard.tsx` | **Delete** | Profile card with skin |
| `src/renderer/src/components/DeviceCodeModal.tsx` | **Delete** | Device code modal |
| `src/main/services/LaunchPipeline.ts` | **Modify** | Simplify: remove version resolution, library resolution, asset index; use modpack classpath |
| `src/main/services/AuthService.ts` | **Modify** | Remove offline mode, skin; keep only MS OAuth |
| `src/main/ipc/auth.ipc.ts` | **Modify** | Remove offline login handler |
| `src/main/ipc/launch.ipc.ts` | **Modify** | Accept modpack ID instead of version config |
| `src/main/store/configStore.ts` | **Modify** | New schema: modpackIndexUrl, installDir, ramDiskEnabled; remove fabric/offline settings |
| `src/main/crypto/crypto.ts` | **Modify** | Add `decryptModpack(buffer, key): Buffer` for AES-256-GCM with static key |
| `src/shared/types.ts` | **Modify** | Add ModpackMeta, ModpackStatus, LaunchState (modpack variants); remove VersionManifest, FabricLoader, SkinData |
| `src/shared/ipcChannels.ts` | **Modify** | Add modpack:* channels; remove version:*, skin:* |
| `src/shared/errors.ts` | **Modify** | Add MODPACK_FETCH_FAILED, MODPACK_INSTALL_FAILED, OBFUSCATION_FAILED, ZIP_SLIP_DETECTED |
| `src/preload/index.ts` | **Modify** | Add modpack API; remove versions, skin |
| `src/renderer/src/App.tsx` | **Modify** | Replace tab nav with login → modpack grid flow |
| `src/renderer/src/hooks/*` | **Modify** | Remove useLaunch — merge into useModpacks; keep useAuth, useConfig |
| `src/renderer/src/store/*` | **Modify** | Remove launchStore; update uiStore (no TabId for play); add modpackStore |
| `src/renderer/src/components/*` | **Modify** | Keep LoginPage, SettingsPage, LogConsole, ProgressOverlay, Toast, UpdateNotification |
| `src/renderer/src/components/LoginPage.tsx` | **Modify** | Remove offline mode UI toggle, only MS OAuth button |
| `src/renderer/src/components/SettingsPage.tsx` | **Modify** | Remove version/Fabric settings; add modpack index URL, install dir, RAM disk toggle |
| `src/main/ipc/index.ts` | **Modify** | Remove version/skin IPC registration; add modpack IPC registration |

## Interfaces / Contracts

### ModpackMeta (shared)

```typescript
export interface ModpackMeta {
  id: string
  name: string
  version: string
  mcVersion: string
  mainClass: string
  javaVersion: number
  minMemory: number
  assetsDir: string
  icon: string
  description: string
}
```

### ModpackStatus (shared)

```typescript
export type ModpackStatus =
  | { status: 'not_installed' }
  | { status: 'installed'; version: string; path: string }
  | { status: 'installing'; progress: DownloadProgress }
  | { status: 'error'; error: AppErrorJson }
```

### ModpackIndex (shared)

```typescript
export interface ModpackIndexEntry {
  id: string
  name: string
  version: string
  mcVersion: string
  description: string
  iconUrl: string
  downloadUrl: string
  checksum: string       // SHA-256 of the encrypted ZIP
  size: number
}

export interface ModpackIndex {
  version: number
  modpacks: ModpackIndexEntry[]
}
```

### ObfuscationService interface

```typescript
// ObfuscationService.ts — exported functions

export function obfuscateAndExtract(
  zipPath: string,
  key: Buffer,
  destDir: string,
  options?: { useRamDisk?: boolean }
): Promise<ObfuscationResult>

export interface ObfuscationResult {
  extractDir: string    // Where files were extracted
  classpathDirs: string[]  // Directories containing .jar files for classpath
  mainJar: string | null  // The main modpack JAR if found
  isRamDisk: boolean
  registeredTempDirs: string[]
}
```

### ModpackManager interface

```typescript
// ModpackManager.ts — exported functions

export function fetchIndex(): Promise<ModpackIndex>
export function listInstalled(): Promise<ModpackMeta[]>
export function install(id: string): Promise<void>     // emits progress events via IPC
export function uninstall(id: string): Promise<void>
export function getInstalledPath(id: string): string | null
export function verify(id: string): Promise<boolean>   // checks files exist, checksum
```

### New IPC channels

```typescript
// Request channels (renderer → main invoke)
export const MODPACK_LIST = 'modpack:list'          // () → ModpackMeta[]
export const MODPACK_INSTALL = 'modpack:install'    // { id: string } → void
export const MODPACK_LAUNCH = 'modpack:launch'      // { id: string } → LaunchHandle
export const MODPACK_DELETE = 'modpack:delete'      // { id: string } → void

// Event channels (main → renderer push)
export const MODPACK_PROGRESS = 'modpack:progress'  // DownloadProgress
export const MODPACK_INSTALLED = 'modpack:installed' // { id: string }
export const MODPACK_ERROR = 'modpack:error'        // AppErrorJson
```

### Updated AppSettings schema

```typescript
// Modified in configStore.ts
const appSettingsSchema = z.object({
  javaPath: z.string().nullable().default(null),
  memory: z.number().int().min(512).max(65536).default(4096),
  jvmArgs: z.array(z.string()).default([]),
  theme: z.enum(['light', 'dark', 'system']).default('dark'),
  showAdvancedSettings: z.boolean().default(false),
  skippedUpdateVersion: z.string().nullable().default(null),

  // New modpack settings
  modpackIndexUrl: z.string().default('https://example.com/index.json'),
  installDir: z.string().default(app.getPath('documents') + '/modpacks'),
  ramDiskEnabled: z.boolean().default(false)
})
// Removed: offlineUsername, lastVersion, fabricEnabled, fabricVersion, gameDir
```

### Updated LaunchState

```typescript
export type LaunchState =
  | { status: 'idle' }
  | { status: 'preparing' }
  | { status: 'checking_java' }
  | { status: 'downloading_java'; progress: DownloadProgress }
  | { status: 'obfuscating'; layer: number }
  | { status: 'building_classpath' }
  | { status: 'launching' }
  | { status: 'playing'; pid: number }
  | { status: 'cleanup' }
  | { status: 'error'; error: AppErrorJson }
// Removed: downloading_version, downloading_assets, installing_libraries
```

## State Machines

### Install state machine

```
idle ──→ fetch_index ──→ download_zip ──→ decrypt ──→ hash_rename ──→ extract ──→ verify ──→ installed
                              │               │           │            │                    │
                              └── error ◄─────┴───────────┴────────────┴────────────────────┘
```

### Launch with obfuscation state machine

```
idle ──→ check_java ──→ obfuscating(layer 1) ──→ obfuscating(layer 2) ──→ ... ──→ obfuscating(layer 7)
          │               │                          │                           │
          │               └── copy to RAM disk ──────┘                           │
          │                                                                      │
          └── building_classpath ──→ launching ──→ playing ──→ cleanup ──→ idle
                                                            │
                                                            └── error
```

## Error Handling Strategy

| Error Code | When | Recovery |
|-----------|------|----------|
| `MODPACK_FETCH_FAILED` | Index URL unreachable or invalid JSON | Retry, show toast |
| `MODPACK_INSTALL_FAILED` | Download interruption, corrupt ZIP | Retry download, resume support |
| `OBFUSCATION_FAILED` | Decrypt/rename/extract fails mid-pipeline | Clean partial files, show error |
| `ZIP_SLIP_DETECTED` | Entry path escapes target directory | Abort extract, log paths, show security error |
| `MODPACK_NOT_FOUND` | ID not in index or not installed | Show user-facing error |
| `LAUNCH_SPAWN_FAILED` | Java not found, spawn error | Redirect to Java download |

All services emit errors via `AppError` → `AppErrorJson` over IPC event channels. Renderer stores display the last error in `modpackStore` and shows via `ToastContainer`.

## Security Design — 7-Layer Obfuscation Pipeline

| Layer | Name | What Happens | Why |
|-------|------|-------------|-----|
| 1 | **HTTPS delivery** | Modpack ZIP downloaded over TLS | Prevent MITM replacement |
| 2 | **AES-256-GCM decrypt** | ZIP body decrypted with static key embedded in binary | Obfuscate against casual extraction |
| 3 | **SHA-256 hash rename** | All non-.jar files renamed to their SHA-256 hex hash (preserve extension) | Break file-name-based analysis |
| 4 | **Zip Slip protected extract** | Validate every entry path stays inside target dir | Prevent ZIP path traversal |
| 5 | **Optional RAM disk copy** | Copy extracted modpack to `imdisk` RAM disk (Windows) | Reduce forensic footprint |
| 6 | **Classpath launch** | Launch with `-cp` pointing to extracted + RAM disk dirs | Obfuscate entry point chain |
| 7 | **Cleanup on exit** | `app.on('before-quit')` + process exit handler: delete temp dirs, unmount RAM disk | Remove traces after gameplay |

**Key constraint**: Only non-.jar files are hash-renamed. `.jar` files must keep their original names for Java classpath loading to work.

## Open Questions

None — design is self-contained per proposal scope. All decisions documented with rationale.

## Testing Strategy

| Layer | What to Test | Approach |
|-------|-------------|----------|
| Unit | `decryptModpack()` with valid/corrupt payload | Known-answer tests with static buffer |
| Unit | Zip Slip path validation | Entries with `../`, absolute paths, symlink entries |
| Unit | Hash rename logic | Verify non-.jar renamed, .jar untouched |
| Unit | ModpackManager `verify()` | Missing file, wrong checksum |
| Integration | Full install → launch cycle | Install test modpack ZIP, verify extracted structure |
| Integration | RAM disk setup/teardown (Windows) | `imdisk` install/uninstall cycle |
| Manual | Obfuscation end-to-end | 7-layer pipeline on real modpack ZIP |

**Note**: Project has no CI, no existing test infra. Manual testing is primary. Unit tests target the new services only.
