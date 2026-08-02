import { app, safeStorage } from 'electron'
import { join, dirname } from 'node:path'
import * as fs from 'node:fs'
import * as os from 'node:os'
import { z } from 'zod'
import type { PendingModpack } from '../../shared/types'

/**
 * Calculate a reasonable default Java memory allocation based on total system RAM.
 *
 * Rules:
 *   ≤8GB   → 4GB  (4096 MB)
 *   ≤12GB  → 4GB  (4096 MB)
 *   ≤16GB  → 6GB  (6144 MB)
 *   ≤24GB  → 8GB  (8192 MB)
 *   ≤32GB  → 12GB (12288 MB)
 *   >32GB  → 16GB (16384 MB)
 */
function getDefaultMemory(): number {
  const totalMB = os.totalmem() / 1024 / 1024
  if (totalMB >= 32768) return 12288
  if (totalMB >= 24576) return 8192
  if (totalMB >= 16384) return 6144
  if (totalMB >= 12288) return 6144
  if (totalMB >= 8192) return 4096
  return 4096
}

// ─── Zod Schema ─────────────────────────────────────────

const appSettingsSchema = z.object({
  javaPath: z.string().nullable().default(null),
  detectedJavaPath: z.string().nullable().default(null),
  gameDir: z.string().default(join(app.getPath('appData'), '.minecraft')),
  memory: z.number().int().min(512).max(65536).default(getDefaultMemory()),
  jvmArgs: z.array(z.string()).default([]),
  offlineUsername: z
    .string()
    .min(1)
    .max(16)
    .regex(/^[a-zA-Z0-9_-]+$/)
    .default('Player'),
  theme: z.enum(['light', 'dark', 'system']).default('dark'),
  modpacksDir: z.string().default(join(app.getPath('userData'), 'modpacks')),
  useRamDisk: z.boolean().default(false),
  ramDiskSize: z.number().int().min(512).max(65536).default(2048),
  autoCleanup: z.boolean().default(true),
  consoleEnabled: z.boolean().default(true),
  lastModpackId: z.string().nullable().default(null),
  skippedUpdateVersion: z.string().nullable().default(null),
  creatorUsername: z.string().default(''),
  skinPath: z.string().nullable().default(null),
  skinModel: z.enum(['wide', 'slim']).default('wide'),
  capePath: z.string().nullable().default(null),
  // Fallbacks are for the packaged app (no .env available).
  // In dev mode, .env overrides via process.env.
  githubRepoOwner: z.string().default(process.env.GITHUB_OWNER || 'Andrusssxd'),
  githubRepoName: z.string().default(process.env.GITHUB_REPO || 'hcmodpack')
})

type ValidatedAppSettings = z.infer<typeof appSettingsSchema>

// ─── Token Encryption Helpers ───────────────────────────

const TOKEN_PREFIX = 'enc:'

function encryptToken(plaintext: string): string {
  if (!safeStorage.isEncryptionAvailable()) {
    return Buffer.from(plaintext, 'utf-8').toString('base64')
  }
  const encrypted = safeStorage.encryptString(plaintext)
  return `${TOKEN_PREFIX}${encrypted.toString('base64')}`
}

function decryptToken(stored: string): string | null {
  if (!stored.startsWith(TOKEN_PREFIX)) {
    return stored
  }
  const payload = stored.slice(TOKEN_PREFIX.length)
  if (!safeStorage.isEncryptionAvailable()) {
    try {
      return Buffer.from(payload, 'base64').toString('utf-8')
    } catch {
      return null
    }
  }
  try {
    return safeStorage.decryptString(Buffer.from(payload, 'base64'))
  } catch {
    return null
  }
}

// ─── Simple JSON File Store ────────────────────────────
// Replaces electron-store (ESM-only) with a plain JSON file.
// Thread-safe enough for single-process Electron.

const SCHEMA_VERSION_KEY = '_schemaVersion'
const CURRENT_SCHEMA_VERSION = 2

interface StoreData {
  settings: ValidatedAppSettings
  tokens: Record<string, string>
  pendingModpacks: PendingModpack[]
  [key: string]: unknown
}

let configPath: string | null = null
let cachedData: StoreData | null = null

function getConfigPath(): string {
  if (!configPath) {
    const userData = app.getPath('userData')
    configPath = join(userData, 'config.json')
  }
  return configPath
}

function readStore(): StoreData {
  if (cachedData) return cachedData

  const path = getConfigPath()
  try {
    const raw = fs.readFileSync(path, 'utf-8')
    cachedData = JSON.parse(raw) as StoreData
    // Upgrade stale default: if memory is still the old hardcoded 2048,
    // replace with the smart default based on actual system RAM.
    if (cachedData.settings && (cachedData.settings as Record<string, unknown>).memory === 2048) {
      (cachedData.settings as Record<string, unknown>).memory = getDefaultMemory()
      writeStore(cachedData) // persist upgrade so it doesn't re-trigger
    }
    // Upgrade: fill empty repo fields from env vars
    if (cachedData.settings) {
      const s = cachedData.settings as Record<string, unknown>
      if (!s.githubRepoOwner && process.env.GITHUB_OWNER) s.githubRepoOwner = process.env.GITHUB_OWNER
      if (!s.githubRepoName && process.env.GITHUB_REPO) s.githubRepoName = process.env.GITHUB_REPO
    }
  } catch {
    // File doesn't exist or is corrupted — start fresh
    const defaults = appSettingsSchema.parse({})
    defaults.memory = getDefaultMemory()
    cachedData = {
      settings: defaults,
      tokens: {},
      pendingModpacks: [],
      [SCHEMA_VERSION_KEY]: CURRENT_SCHEMA_VERSION
    }
  }
  return cachedData
}

function writeStore(data: StoreData): void {
  const path = getConfigPath()
  const dir = dirname(path)
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
  fs.writeFileSync(path, JSON.stringify(data, null, 2), 'utf-8')
  cachedData = data
}

// ─── Public API ─────────────────────────────────────────

export function getConfig<K extends keyof ValidatedAppSettings>(
  key: K
): ValidatedAppSettings[K] {
  const data = readStore()
  const parsed = appSettingsSchema.parse(data.settings)
  return parsed[key]
}

export function setConfig<K extends keyof ValidatedAppSettings>(
  key: K,
  value: ValidatedAppSettings[K]
): void {
  const data = readStore()
  const updated = { ...data.settings, [key]: value }
  data.settings = appSettingsSchema.parse(updated)
  writeStore(data)
}

export function getAllConfig(): ValidatedAppSettings {
  const data = readStore()
  return { ...appSettingsSchema.parse(data.settings) }
}

export function resetConfig(): ValidatedAppSettings {
  const defaults = appSettingsSchema.parse({})
  writeStore({
    settings: defaults,
    tokens: {},
    pendingModpacks: [],
    [SCHEMA_VERSION_KEY]: CURRENT_SCHEMA_VERSION
  })
  return defaults
}

export function setToken(key: string, value: string): void {
  const data = readStore()
  const encrypted = encryptToken(value)
  data.tokens[key] = encrypted
  writeStore(data)
}

export function getToken(key: string): string | null {
  const data = readStore()
  const stored = data.tokens[key]
  if (!stored) return null
  return decryptToken(stored)
}

export function deleteToken(key: string): void {
  const data = readStore()
  delete data.tokens[key]
  writeStore(data)
}

export function getTokenKeys(): string[] {
  const data = readStore()
  return Object.keys(data.tokens)
}

// ─── Pending Modpacks ──────────────────────────────────

export function getPendingModpacks(): PendingModpack[] {
  const data = readStore()
  return Array.isArray(data.pendingModpacks) ? data.pendingModpacks : []
}

export function setPendingModpacks(pending: PendingModpack[]): void {
  const data = readStore()
  data.pendingModpacks = pending
  writeStore(data)
}

export type { ValidatedAppSettings }
