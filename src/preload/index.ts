import { contextBridge, ipcRenderer } from 'electron'
import {
  MODPACK_LIST,
  MODPACK_INSTALL,
  MODPACK_DELETE,
  MODPACK_UNLINK,
  MODPACK_PROGRESS,
  MODPACK_INSTALL_BY_CODE,
  MODPACK_FETCH_MANIFEST,
  MODPACK_SAVE_LOCAL_MANIFEST,
  MODPACK_CHECK_UPDATES,
  MODPACK_UPDATE_BY_CODE,
  MODPACK_GET_PENDING,
  MODPACK_SET_PENDING,
  LAUNCH_PLAY,
  LAUNCH_CANCEL,
  LAUNCH_STATUS,
  LAUNCH_LOG,
  WINDOW_ERROR,
  JAVA_SHOW_WARNING,
  JAVA_WARNING_RESPONSE,
  SKIN_SELECT_FILE,
  SKIN_READ_BASE64,
  SKIN_ELYBY_RESOLVE,
  SKIN_ELYBY_CLEAR_CACHE,
  LIBRARIES_VERIFY
} from '../shared/ipcChannels'
import type {
  ModpackEntry,
  ModpackMeta,
  ModpackUpdateInfo,
  LaunchConfig,
  LaunchState,
  LaunchLogLine,
  ObfuscationProgress,
  AppSettings,
  PremiumSession,
  AuthSession,
  ElybyResolveResult,
  JavaInstallation,
  JavaWarningDialogResult,
  LibraryVerifyResult,
  PendingModpack,
  WindowErrorPayload
} from '../shared/types'

const api = {
  modpack: {
    list: (): Promise<ModpackEntry[]> => ipcRenderer.invoke(MODPACK_LIST),
    install: (meta: import('../shared/types').ModpackMeta): Promise<string> =>
      ipcRenderer.invoke(MODPACK_INSTALL, meta),
    launch: (config: LaunchConfig): Promise<{ pid: number }> =>
      ipcRenderer.invoke(LAUNCH_PLAY, config),
    delete: (id: string): Promise<void> => ipcRenderer.invoke(MODPACK_DELETE, id),
    unlink: (id: string): Promise<void> => ipcRenderer.invoke(MODPACK_UNLINK, id),
    installByCode: (code: string, repoOwner: string, repoName: string): Promise<void> =>
      ipcRenderer.invoke(MODPACK_INSTALL_BY_CODE, { code, repoOwner, repoName }),
    fetchManifest: (code: string, repoOwner: string, repoName: string): Promise<ModpackMeta> =>
      ipcRenderer.invoke(MODPACK_FETCH_MANIFEST, { code, repoOwner, repoName }),
    saveLocalManifest: (id: string, updates: Partial<ModpackMeta>): Promise<void> =>
      ipcRenderer.invoke(MODPACK_SAVE_LOCAL_MANIFEST, { id, updates }),
    checkUpdates: (): Promise<ModpackUpdateInfo[]> =>
      ipcRenderer.invoke(MODPACK_CHECK_UPDATES),
    updateByCode: (id: string): Promise<void> =>
      ipcRenderer.invoke(MODPACK_UPDATE_BY_CODE, { id }),
    getPending: (): Promise<PendingModpack[]> =>
      ipcRenderer.invoke(MODPACK_GET_PENDING),
    setPending: (pending: PendingModpack[]): Promise<void> =>
      ipcRenderer.invoke(MODPACK_SET_PENDING, pending),
    onProgress: (callback: (progress: ObfuscationProgress) => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        progress: ObfuscationProgress
      ) => callback(progress)
      ipcRenderer.on(MODPACK_PROGRESS, handler)
      return () => ipcRenderer.removeListener(MODPACK_PROGRESS, handler)
    },
    cancel: (): Promise<void> => ipcRenderer.invoke(LAUNCH_CANCEL),
    onStatus: (callback: (state: LaunchState) => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        state: LaunchState
      ) => callback(state)
      ipcRenderer.on(LAUNCH_STATUS, handler)
      return () => ipcRenderer.removeListener(LAUNCH_STATUS, handler)
    },
    onLog: (callback: (line: LaunchLogLine) => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        line: LaunchLogLine
      ) => callback(line)
      ipcRenderer.on(LAUNCH_LOG, handler)
      return () => ipcRenderer.removeListener(LAUNCH_LOG, handler)
    }
  },
  auth: {
    login: (username?: string): Promise<AuthSession> =>
      username
        ? ipcRenderer.invoke('auth:login', { provider: 'offline', offlineUsername: username })
        : ipcRenderer.invoke('auth:login'),
    logout: (): Promise<void> => ipcRenderer.invoke('auth:logout'),
    getSession: (): Promise<AuthSession | null> => ipcRenderer.invoke('auth:get-session'),
    refresh: (): Promise<PremiumSession | null> => ipcRenderer.invoke('auth:refresh')
  },
  settings: {
    get: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
    set: (settings: Partial<AppSettings>): Promise<void> =>
      ipcRenderer.invoke('settings:set', settings)
  },
  java: {
    detect: (): Promise<JavaInstallation[]> => ipcRenderer.invoke('java:detect'),
    selectJavaPath: (): Promise<string | null> => ipcRenderer.invoke('java:select-path'),
    clearJavaCache: (): Promise<void> => ipcRenderer.invoke('java:clear-cache'),
    rescanJava: (): Promise<{ path: string; version: number; vendor: string } | null> =>
      ipcRenderer.invoke('java:rescan'),
    onShowWarning: (callback: (data: JavaWarningDialogResult['source']) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, data: JavaWarningDialogResult['source']) => callback(data)
      ipcRenderer.on(JAVA_SHOW_WARNING, handler)
      return () => { ipcRenderer.removeListener(JAVA_SHOW_WARNING, handler) }
    },
    respondWarning: (result: JavaWarningDialogResult): Promise<void> =>
      ipcRenderer.invoke(JAVA_WARNING_RESPONSE, result),
  },
  skin: {
    selectFile: (): Promise<string | null> => ipcRenderer.invoke(SKIN_SELECT_FILE),
    readBase64: (path: string): Promise<string> => ipcRenderer.invoke(SKIN_READ_BASE64, path),
    resolveElyby: (username: string): Promise<ElybyResolveResult> =>
      ipcRenderer.invoke(SKIN_ELYBY_RESOLVE, { username }),
    clearElybyCache: (): Promise<void> => ipcRenderer.invoke(SKIN_ELYBY_CLEAR_CACHE)
  },
  app: {
    version: (): Promise<string> => ipcRenderer.invoke('app:version'),
    platform: (): NodeJS.Platform => process.platform,
    onWindowError: (callback: (payload: WindowErrorPayload) => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        payload: WindowErrorPayload
      ) => callback(payload)
      ipcRenderer.on(WINDOW_ERROR, handler)
      return () => ipcRenderer.removeListener(WINDOW_ERROR, handler)
    }
  },
  libraries: {
    verifyFiles: (): Promise<LibraryVerifyResult> => ipcRenderer.invoke(LIBRARIES_VERIFY),
  }
}

contextBridge.exposeInMainWorld('api', api)

export type Api = typeof api
