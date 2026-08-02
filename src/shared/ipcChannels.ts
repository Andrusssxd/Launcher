import type {
  AuthSession,
  PremiumSession,
  AppSettings,
  AppErrorJson,
  DetectionSource,
  DownloadProgress,
  ElybyResolveResult,
  JavaInstallation,
  JavaWarningDialogResult,
  LaunchConfig,
  LaunchHandle,
  LaunchLogLine,
  LaunchState,
  LibraryVerifyResult,
  ModpackEntry,
  ModpackMeta,
  ModpackUpdateInfo,
  ObfuscationProgress,
  PendingModpack,
  UpdateCheckResponse,
  WindowErrorPayload
} from './types'

/**
 * IPC channel name constants.
 * Each channel maps to its request payload (renderer → main)
 * and response/event payload (main → renderer).
 */

// ─── Auth Channels ─────────────────────────────────────

export const AUTH_LOGIN = 'auth:login'
export const AUTH_LOGOUT = 'auth:logout'
export const AUTH_REFRESH = 'auth:refresh'

export const AUTH_GET_SESSION = 'auth:get-session'

// ─── Launch Channels ───────────────────────────────────

export const LAUNCH_PLAY = 'launch:play'
export const LAUNCH_CANCEL = 'launch:cancel'

export const LAUNCH_STATUS = 'launch:status'
export const LAUNCH_LOG = 'launch:log'
export const LAUNCH_ERROR = 'launch:error'

// ─── Java Channels ─────────────────────────────────────

export const JAVA_DETECT = 'java:detect'
export const JAVA_DOWNLOAD = 'java:download'
export const JAVA_DOWNLOAD_PROGRESS = 'java:download-progress'
export const JAVA_SELECT_PATH = 'java:select-path'
export const JAVA_CLEAR_CACHE = 'java:clear-cache'
export const JAVA_RESCAN = 'java:rescan'
export const JAVA_SHOW_WARNING = 'java:show-warning'
export const JAVA_WARNING_RESPONSE = 'java:warning-response'

// ─── Config Channels ───────────────────────────────────

export const CONFIG_GET = 'config:get'
export const CONFIG_SET = 'config:set'
export const CONFIG_GET_ALL = 'config:getAll'

// ─── Modpack Channels ──────────────────────────────────

export const MODPACK_LIST = 'modpack:list'
export const MODPACK_INSTALL = 'modpack:install'
export const MODPACK_LAUNCH = 'modpack:launch'
export const MODPACK_DELETE = 'modpack:delete'
export const MODPACK_UNLINK = 'modpack:unlink'
export const MODPACK_PROGRESS = 'modpack:progress'
export const MODPACK_INSTALL_BY_CODE = 'modpack:install-by-code'
export const MODPACK_FETCH_MANIFEST = 'modpack:fetch-manifest'
export const MODPACK_SAVE_LOCAL_MANIFEST = 'modpack:save-local-manifest'
export const MODPACK_CHECK_UPDATES = 'modpack:check-updates'
export const MODPACK_UPDATE_BY_CODE = 'modpack:update-by-code'
export const MODPACK_GET_PENDING = 'modpack:get-pending'
export const MODPACK_SET_PENDING = 'modpack:set-pending'

// ─── Libraries Channels ─────────────────────────────────

export const LIBRARIES_VERIFY = 'libraries:verify'

// ─── Skin Channels ──────────────────────────────────────

export const SKIN_SELECT_FILE = 'skin:select-file'
export const SKIN_READ_BASE64 = 'skin:read-base64'
export const SKIN_ELYBY_RESOLVE = 'skin:elyby-resolve'
export const SKIN_ELYBY_CLEAR_CACHE = 'skin:elyby-clear-cache'

// ─── App Channels ──────────────────────────────────────

export const APP_VERSION = 'app:version'
export const WINDOW_ERROR = 'window:error'

// ─── Updater Channels ──────────────────────────────────

export const UPDATER_CHECK = 'updater:check'
export const UPDATER_INSTALL = 'updater:install'

export const UPDATER_PROGRESS = 'updater:progress'
export const UPDATER_READY = 'updater:ready'

/**
 * Type-safe channel → payload mapping.
 *
 * Use `Channels['request'][typeof SOME_CHANNEL]` to infer the
 * expected request payload, and `Channels['event'][typeof SOME_CHANNEL]`
 * for push events.
 */
export interface Channels {
  request: {
    [AUTH_LOGIN]: { provider: 'microsoft' | 'offline'; offlineUsername?: string }
    [AUTH_LOGOUT]: void
    [AUTH_REFRESH]: void
    [AUTH_GET_SESSION]: void
    [APP_VERSION]: void
    [LAUNCH_PLAY]: LaunchConfig
    [LAUNCH_CANCEL]: void
    [JAVA_DETECT]: void
    [JAVA_DOWNLOAD]: { version: number }
    [JAVA_SELECT_PATH]: void
    [JAVA_CLEAR_CACHE]: void
    [JAVA_RESCAN]: void
    [JAVA_WARNING_RESPONSE]: JavaWarningDialogResult
    [CONFIG_GET]: { key: string }
    [CONFIG_SET]: { key: string; value: unknown }
    [CONFIG_GET_ALL]: void
    [MODPACK_LIST]: void
    [MODPACK_INSTALL]: { modpackId: string }
    [MODPACK_LAUNCH]: LaunchConfig
    [MODPACK_DELETE]: { modpackId: string }
    [MODPACK_UNLINK]: { modpackId: string }
    [MODPACK_INSTALL_BY_CODE]: { code: string; repoOwner: string; repoName: string }
    [MODPACK_FETCH_MANIFEST]: { code: string; repoOwner: string; repoName: string }
    [MODPACK_SAVE_LOCAL_MANIFEST]: { id: string; updates: Partial<ModpackMeta> }
    [MODPACK_CHECK_UPDATES]: void
    [MODPACK_UPDATE_BY_CODE]: { id: string }
    [MODPACK_GET_PENDING]: void
    [MODPACK_SET_PENDING]: PendingModpack[]
    [UPDATER_CHECK]: void
    [UPDATER_INSTALL]: void
    [SKIN_SELECT_FILE]: void
    [SKIN_READ_BASE64]: string
    [SKIN_ELYBY_RESOLVE]: { username: string }
    [SKIN_ELYBY_CLEAR_CACHE]: void
    [LIBRARIES_VERIFY]: void
  }
  response: {
    [AUTH_LOGIN]: AuthSession
    [AUTH_LOGOUT]: void
    [AUTH_REFRESH]: PremiumSession | null
    [AUTH_GET_SESSION]: AuthSession | null
    [APP_VERSION]: string
    [LAUNCH_PLAY]: LaunchHandle
    [LAUNCH_CANCEL]: void
    [JAVA_DETECT]: JavaInstallation[]
    [JAVA_DOWNLOAD]: void
    [JAVA_SELECT_PATH]: string | null
    [JAVA_CLEAR_CACHE]: void
    [JAVA_RESCAN]: { path: string; version: number; vendor: string } | null
    [JAVA_WARNING_RESPONSE]: void
    [CONFIG_GET]: unknown
    [CONFIG_SET]: void
    [CONFIG_GET_ALL]: AppSettings
    [MODPACK_LIST]: ModpackEntry[]
    [MODPACK_INSTALL]: void
    [MODPACK_LAUNCH]: LaunchHandle
    [MODPACK_DELETE]: void
    [MODPACK_UNLINK]: void
    [MODPACK_INSTALL_BY_CODE]: void
    [MODPACK_FETCH_MANIFEST]: ModpackMeta
    [MODPACK_SAVE_LOCAL_MANIFEST]: void
    [MODPACK_CHECK_UPDATES]: ModpackUpdateInfo[]
    [MODPACK_UPDATE_BY_CODE]: void
    [MODPACK_GET_PENDING]: PendingModpack[]
    [MODPACK_SET_PENDING]: void
    [UPDATER_CHECK]: UpdateCheckResponse
    [UPDATER_INSTALL]: void
    [SKIN_SELECT_FILE]: string | null
    [SKIN_READ_BASE64]: string
    [SKIN_ELYBY_RESOLVE]: ElybyResolveResult
    [SKIN_ELYBY_CLEAR_CACHE]: void
    [LIBRARIES_VERIFY]: LibraryVerifyResult
  }
  event: {
    [LAUNCH_STATUS]: LaunchState
    [LAUNCH_LOG]: LaunchLogLine
    [LAUNCH_ERROR]: AppErrorJson
    [JAVA_DOWNLOAD_PROGRESS]: DownloadProgress
    [JAVA_SHOW_WARNING]: JavaWarningDialogResult['source']
    [MODPACK_PROGRESS]: ObfuscationProgress
    [UPDATER_PROGRESS]: DownloadProgress
    [UPDATER_READY]: { version: string }
    [WINDOW_ERROR]: WindowErrorPayload
  }
}
