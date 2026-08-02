import type { AppErrorJson } from './types'

/**
 * Application error codes categorised by domain.
 */
export enum ErrorCode {
  // Auth
  AUTH_TOKEN_REFRESH_FAILED = 'AUTH_TOKEN_REFRESH_FAILED',
  AUTH_LOGIN_FAILED = 'AUTH_LOGIN_FAILED',

  // Skin
  SKIN_FETCH_FAILED = 'SKIN_FETCH_FAILED',

  // Java
  JAVA_NOT_FOUND = 'JAVA_NOT_FOUND',
  JAVA_DOWNLOAD_FAILED = 'JAVA_DOWNLOAD_FAILED',
  JAVA_EXTRACT_FAILED = 'JAVA_EXTRACT_FAILED',

  // Modpack
  MODPACK_DOWNLOAD_FAILED = 'MODPACK_DOWNLOAD_FAILED',
  MODPACK_HASH_MISMATCH = 'MODPACK_HASH_MISMATCH',
  MODPACK_DECRYPT_FAILED = 'MODPACK_DECRYPT_FAILED',
  MODPACK_EXTRACT_FAILED = 'MODPACK_EXTRACT_FAILED',
  OBFUSCATION_ERROR = 'OBFUSCATION_ERROR',
  RAMDISK_MOUNT_FAILED = 'RAMDISK_MOUNT_FAILED',

  // Launch
  LAUNCH_SPAWN_FAILED = 'LAUNCH_SPAWN_FAILED',
  LAUNCH_CRASHED = 'LAUNCH_CRASHED',
  LAUNCH_TIMEOUT = 'LAUNCH_TIMEOUT',
  LAUNCH_CONCURRENT = 'LAUNCH_CONCURRENT',
  LAUNCH_CANCELED = 'LAUNCH_CANCELED',

  // General
  NETWORK_ERROR = 'NETWORK_ERROR',
  CONFIG_CORRUPTED = 'CONFIG_CORRUPTED',
  UNKNOWN = 'UNKNOWN'
}

/**
 * Application error class with structured metadata.
 */
export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    public readonly userMessage: string,
    public readonly recoverable: boolean,
    public readonly details?: Record<string, unknown>,
    options?: ErrorOptions
  ) {
    super(userMessage, options)
    this.name = 'AppError'
  }

  /**
   * Serialize to a plain object safe for IPC transport.
   */
  toJSON(): AppErrorJson {
    return {
      code: this.code,
      userMessage: this.userMessage,
      recoverable: this.recoverable,
      details: this.details
    }
  }

  /**
   * Rehydrate from a plain JSON payload received over IPC.
   */
  static fromJSON(json: AppErrorJson): AppError {
    return new AppError(
      json.code as ErrorCode,
      json.userMessage,
      json.recoverable,
      json.details
    )
  }
}
