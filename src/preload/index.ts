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
  JAVA_SHOW_WARNING,
  JAVA_WARNING_RESPONSE,
  SKIN_SELECT_FILE,
  SKIN_READ_BASE64
} from '../shared/ipcChannels'
import type {
  ModpackEntry,
  ModpackMeta,
  ModpackUpdateInfo,
  LaunchConfig,
  LaunchState,
  ObfuscationProgress,
  AppSettings,
  AuthSession,
  JavaInstallation,
  JavaWarningDialogResult,
  PendingModpack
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
    }
  },
  auth: {
    login: (username?: string): Promise<AuthSession> =>
      username
        ? ipcRenderer.invoke('auth:login', { provider: 'offline', offlineUsername: username })
        : ipcRenderer.invoke('auth:login'),
    logout: (): Promise<void> => ipcRenderer.invoke('auth:logout'),
    getSession: (): Promise<AuthSession | null> => ipcRenderer.invoke('auth:get-session'),
    cancelLogin: (): Promise<void> => ipcRenderer.invoke('auth:cancel'),
    onDeviceCode: (cb: (data: { userCode: string; verificationUri: string; expiresIn: number }) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, data: { userCode: string; verificationUri: string; expiresIn: number }) => cb(data)
      ipcRenderer.on('auth:device-code', handler)
      return () => { ipcRenderer.removeListener('auth:device-code', handler) }
    },
    onPolling: (cb: (data: { status: string }) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, data: { status: string }) => cb(data)
      ipcRenderer.on('auth:polling', handler)
      return () => { ipcRenderer.removeListener('auth:polling', handler) }
    },
    onProgress: (cb: (data: { step: string }) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, data: { step: string }) => cb(data)
      ipcRenderer.on('auth:progress', handler)
      return () => { ipcRenderer.removeListener('auth:progress', handler) }
    },
    onComplete: (cb: (data: AuthSession) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, data: AuthSession) => cb(data)
      ipcRenderer.on('auth:complete', handler)
      return () => { ipcRenderer.removeListener('auth:complete', handler) }
    },
    onError: (cb: (data: { code: string; userMessage: string; recoverable: boolean }) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, data: { code: string; userMessage: string; recoverable: boolean }) => cb(data)
      ipcRenderer.on('auth:error', handler)
      return () => { ipcRenderer.removeListener('auth:error', handler) }
    }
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
    readBase64: (path: string): Promise<string> => ipcRenderer.invoke(SKIN_READ_BASE64, path)
  },
  app: {
    version: (): Promise<string> => ipcRenderer.invoke('app:version'),
    platform: (): NodeJS.Platform => process.platform
  }
}

contextBridge.exposeInMainWorld('api', api)

export type Api = typeof api
