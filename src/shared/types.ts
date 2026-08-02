// ─── Auth ──────────────────────────────────────────────

export type AuthProvider = 'microsoft' | 'offline'

export interface SkinData {
  url: string
  model: 'default' | 'slim'
  source: 'mojang' | 'elyby' | 'local'
  /** Optional cape texture URL (Ely.by resolution only). */
  capeUrl?: string
}

/**
 * Result of resolving a skin for a username through the Ely.by skin system.
 * `status: 'ok'` carries texture URLs and (when cached) local paths.
 */
export interface ElybyResolveResult {
  status: 'ok' | 'not_found' | 'error'
  username: string
  model: 'wide' | 'slim'
  /** Remote skin texture URL (Ely.by metadata or the PNG fallback endpoint). */
  skinUrl?: string
  /** Local file URL of the cached skin texture, for offline renderer previews. */
  skinDataUrl?: string
  /** Remote cape texture URL; null when the profile has no cape. */
  capeUrl?: string | null
  /** Head avatar URL for UI. */
  headUrl?: string
  /** Absolute path of the cached skin PNG (used for game injection). */
  cachePath?: string
  /** Absolute path of the cached cape PNG (used for game injection). */
  capeCachePath?: string
  error?: AppErrorJson
}

export interface PremiumSession {
  provider: 'microsoft'
  username: string
  uuid: string
  accessToken: string
  refreshToken: string
  expiresAt: number
  skin: SkinData | null
  skinHeadUrl: string
}

export interface OfflineSession {
  provider: 'offline'
  username: string
  uuid: string
  accessToken: string
  expiresAt: number
  skin: SkinData | null
  /** Offline accounts have no real skin; present only for UI type symmetry with PremiumSession. */
  skinHeadUrl?: string
}

export type AuthSession = PremiumSession | OfflineSession

// ─── Java ──────────────────────────────────────────────

export interface JavaInstallation {
  path: string
  version: number
  architecture: string
  vendor: string
  isDefault: boolean
}

// ─── Modpack ───────────────────────────────────────────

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
  /** Optional banner image URL shown on the card header. Falls back to a local banner.jpg. */
  banner?: string
  description: string
  fileSize: number
  sha256: string
  zipName?: string
  /**
   * Pack format version. `undefined`/`1` = legacy (bundled libraries/ +
   * hand-assembled assets). `2` = v2: only creative content, the launcher
   * resolves libraries/assets into a version-scoped cache at install time.
   */
  formatVersion?: number
  /** Loader name, e.g. 'fabric'. */
  loader?: string
  /** Optional loader version, e.g. '0.16.10'. When set the loader jar is fetched at install. */
  loaderVersion?: string
}

export type ModpackStatus =
  | 'not_downloaded'
  | 'downloading'
  | 'decrypting'
  | 'extracting'
  | 'ready'
  | 'error'

export interface ModpackEntry {
  meta: ModpackMeta
  status: ModpackStatus
  installedVersion: string | null
  error?: string
}

export interface ModpackUpdateInfo {
  id: string
  installedVersion: string
  latestVersion: string
  code: string
  repoOwner: string
  repoName: string
}

export interface PendingModpack {
  meta: ModpackMeta
  code: string
  repoOwner: string
  repoName: string
}

export interface ObfuscationProgress {
  layer: 'download' | 'decrypt' | 'hash' | 'extract' | 'ramdisk' | 'launch' | 'cleanup'
  progress: number
  message: string
  /** Additive (D5) — populated by the monotonic launch pipeline emitter. */
  total?: number
  completed?: number
  stage?: LaunchProgressStage
  /** Populated by install/update progress events so a reloaded renderer can re-attach to the install. */
  modpackId?: string
}

/**
 * Monotonic launch pipeline stages (D3).
 * Each stage carries a floor percentage in `LAUNCH_STAGE_MIN` so progress
 * can only move forward across the whole launch.
 */
export type LaunchProgressStage =
  | 'preparing_modpack'
  | 'manifest'
  | 'asset_index'
  | 'asset_objects'
  | 'assets_verify'
  | 'libraries'
  | 'classpath'
  | 'natives'
  | 'spawn'

// ─── Launch ────────────────────────────────────────────

export interface LaunchConfig {
  modpackId: string
  javaPath?: string
  memory: number
  jvmArgs: string[]
  gameDir?: string
  useRamDisk: boolean
}

export interface LaunchHandle {
  pid: number
  exitCode: Promise<number | null>
  cancel: () => void
}

export type LaunchState =
  | { status: 'idle' }
  | { status: 'preparing' }
  | { status: 'preparing_modpack' }
  | { status: 'checking_java' }
  | { status: 'building_classpath' }
  | { status: 'downloading_version' }
  | { status: 'downloading_assets' }
  | { status: 'installing_libraries' }
  | { status: 'downloading_java' }
  | { status: 'obfuscating'; progress: ObfuscationProgress }
  | { status: 'launching' }
  | { status: 'playing'; pid: number }
  | { status: 'cleanup' }
  | { status: 'error'; error: AppErrorJson }

/** One line of Minecraft launcher/game output streamed over LAUNCH_LOG (D5). */
export interface LaunchLogLine {
  line: string
  level: 'stdout' | 'stderr'
}

// ─── Version (kept as legacy types for LaunchPipeline compatibility) ──

export interface VersionManifest {
  latest: { release: string; snapshot: string }
  versions: Array<{
    id: string
    type: 'release' | 'snapshot' | 'old_beta' | 'old_alpha'
    url: string
    time: string
    releaseTime: string
  }>
}

export interface ResolvedVersion {
  id: string
  type: string
  mainClass: string
  minecraftArguments?: string
  arguments?: {
    game: Array<string | Record<string, unknown>>
    jvm: Array<string | Record<string, unknown>>
  }
  libraries: Library[]
  assetIndex: {
    id: string
    url: string
    sha1: string
    size: number
    totalSize: number
  }
  assets: Asset[]
  clientJar: string
  javaVersion: { component: string; majorVersion: number }
  complianceLevel?: number
  releaseTime: string
}

export interface Library {
  name: string
  downloads: {
    artifact?: {
      path: string
      url: string
      sha1: string
      size: number
    }
    classifiers?: Record<
      string,
      { path: string; url: string; sha1: string; size: number }
    >
  }
  rules?: LibraryRule[]
  natives?: Record<string, string>
  extract?: { exclude?: string[] }
}

export interface LibraryRule {
  action: 'allow' | 'disallow'
  os?: {
    name?: string
    arch?: string
    version?: string
  }
}

export interface Asset {
  hash: string
  size: number
}

// ─── Progress ──────────────────────────────────────────

export interface DownloadProgress {
  stage: string
  total: number
  completed: number
  current: string
  speedBytesPerSec: number
}

// ─── Auto-update ───────────────────────────────────────

export interface UpdateInfo {
  version: string
  releaseDate: string
  releaseNotes: string
  isMandatory: boolean
}

export interface UpdateCheckResponse {
  currentVersion: string
  update: UpdateInfo | null
}

// ─── App Settings ──────────────────────────────────────

export type DetectionSource =
  | 'cache'
  | 'javaPath'
  | 'manual'
  | 'JAVA_HOME'
  | 'registry'
  | 'path'
  | 'well-known'
  | 'none'

export interface JavaWarningDialogResult {
  action: 'continue' | 'cancel'
  source: {
    requiredVersion: number
    foundVersion: number | null
    vendor: string | null
    detectionSource: DetectionSource | null
    path: string | null
  }
  manualSelection?: string
}

export interface AppSettings {
  javaPath: string | null
  detectedJavaPath: string | null
  gameDir: string
  memory: number
  jvmArgs: string[]
  offlineUsername: string
  theme: 'light' | 'dark' | 'system'
  modpacksDir: string
  useRamDisk: boolean
  ramDiskSize: number
  autoCleanup: boolean
  lastModpackId: string | null
  skippedUpdateVersion: string | null
  creatorUsername: string
  skinPath: string | null
  skinModel: 'wide' | 'slim'
  /**
   * Per-account Ely.by username used to resolve skins for offline sessions.
   * When null/empty, the offline session username is used instead.
   */
  elybyUsername: string | null
  githubRepoOwner: string
  githubRepoName: string
}

// ─── Window ─────────────────────────────────────────────

export interface WindowErrorPayload {
  code: string
  message: string
}

// ─── Serialisable AppError (IPC-safe) ──────────────────

export interface AppErrorJson {
  code: string
  userMessage: string
  recoverable: boolean
  details?: Record<string, unknown>
}

// ─── Library Verification ───────────────────────────────

export interface LibraryVerifyResult {
  verified: number
  redownloaded: number
  failed: number
}
