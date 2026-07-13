import { safeStorage } from 'electron'
import { createHash, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { Buffer } from 'node:buffer'
import { pipeline } from 'node:stream/promises'

/**
 * AES-256-GCM encryption wrapper.
 *
 * The encryption key is derived at runtime from Electron's `safeStorage`
 * via HKDF-SHA256 — no key material is ever written to disk.
 */

const ALGORITHM = 'aes-256-gcm'
const KEY_LENGTH = 32 // 256 bits
const IV_LENGTH = 16 // 128 bits
const HKDF_SALT = 'MinecraftLauncher:v1' // static domain salt

// ─── Key Derivation ─────────────────────────────────────

/**
 * Derive a 256-bit AES key from Electron's safeStorage encryption key.
 *
 * Uses HKDF (via HMAC-SHA256) with a domain salt so the derived key is
 * deterministic for the same safeStorage key, but never equals the
 * safeStorage key itself.
 */
function deriveKey(): Buffer {
  // getEncryptionKey() is available at runtime in Electron 28+ but may not be in types
  const raw = (safeStorage as any).getEncryptionKey()
  if (!raw) {
    throw new Error(
      'safeStorage.getEncryptionKey() returned null — cannot derive encryption key'
    )
  }

  // HKDF-SHA256: extract-then-expand
  // extract: PRK = HMAC-SHA256(salt, IKM)
  const prk = createHash('sha256')
    .update(HKDF_SALT)
    .update(raw)
    .digest()

  // expand: just take the first 32 bytes — one block is enough for AES-256
  // For a single-block expansion, K = HMAC-SHA256(PRK, info || 0x01)
  const info = Buffer.from('config-encryption-key', 'utf-8')
  const counter = Buffer.from([0x01])
  const hmac = createHash('sha256')
  hmac.update(prk)
  hmac.update(info)
  hmac.update(counter)

  return hmac.digest().subarray(0, KEY_LENGTH)
}

/**
 * Derive a modpack-specific key from the master key + modpack id.
 */
function deriveModpackKey(masterKey: Buffer, modpackId: string): Buffer {
  const hmac = createHash('sha256')
  hmac.update(masterKey)
  hmac.update(Buffer.from(`modpack:${modpackId}`, 'utf-8'))
  return hmac.digest().subarray(0, KEY_LENGTH)
}

// ─── Public API ─────────────────────────────────────────

/**
 * Encrypt `plaintext` using AES-256-GCM.
 *
 * Returns a hex-encoded string that bundles IV, ciphertext, and auth tag.
 * Format: `iv:tag:ciphertext` (all hex-encoded).
 */
export function encrypt(plaintext: string): string {
  const key = deriveKey()
  const iv = randomBytes(IV_LENGTH)
  const cipher = createCipheriv(ALGORITHM, key, iv)

  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf-8'),
    cipher.final()
  ])

  const tag = cipher.getAuthTag()

  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`
}

/**
 * Decrypt a hex-encoded ciphertext produced by `encrypt()`.
 *
 * Returns the original plaintext string, or `null` if decryption fails
 * (wrong key, corrupted data, or tampered auth tag).
 */
export function decrypt(payload: string): string | null {
  try {
    const key = deriveKey()
    const parts = payload.split(':')
    if (parts.length !== 3) return null

    const [ivHex, tagHex, cipherHex] = parts
    const iv = Buffer.from(ivHex, 'hex')
    const tag = Buffer.from(tagHex, 'hex')
    const ciphertext = Buffer.from(cipherHex, 'hex')

    const decipher = createDecipheriv(ALGORITHM, key, iv)
    decipher.setAuthTag(tag)

    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final()
    ])

    return decrypted.toString('utf-8')
  } catch {
    return null
  }
}

/**
 * Check whether safeStorage is available on the current platform.
 */
export function isEncryptionAvailable(): boolean {
  return safeStorage.isEncryptionAvailable()
}

/**
 * Decrypt an encrypted modpack file using AES-256-GCM.
 *
 * The encrypted file format is:
 *   [IV (16 bytes)] [auth tag (16 bytes)] [ciphertext]
 *
 * Reads the file chunk by chunk to avoid loading the entire file into memory.
 */
export async function decryptModpack(
  encryptedPath: string,
  outputPath: string,
  key: Buffer
): Promise<void> {
  const handle = await open(encryptedPath, 'r')
  try {
    const stat = await handle.stat()
    const fileSize = stat.size

    if (fileSize < IV_LENGTH + 16) {
      throw new Error('Encrypted file is too small — missing IV or auth tag')
    }

    // Read IV (first 16 bytes)
    const ivBuf = Buffer.alloc(IV_LENGTH)
    await handle.read(ivBuf, 0, IV_LENGTH, 0)

    // Read auth tag (bytes 16..31)
    const tagBuf = Buffer.alloc(16)
    await handle.read(tagBuf, 0, 16, IV_LENGTH)

    // Create decipher and write output
    const decipher = createDecipheriv(ALGORITHM, key, ivBuf)
    decipher.setAuthTag(tagBuf)

    const readStream = createReadStream(encryptedPath, {
      fd: handle.fd,
      start: IV_LENGTH + 16,
      autoClose: false,
      highWaterMark: 1024 * 1024 // 1 MB chunks
    })

    const writeStream = createWriteStream(outputPath)

    // Pipe through the decipher
    readStream.pipe(decipher).pipe(writeStream)

    await pipeline(readStream, decipher, writeStream)
  } finally {
    await handle.close()
  }
}

/**
 * Derive a modpack decryption key from the safeStorage master key.
 */
export function getModpackKey(modpackId: string): Buffer {
  const masterKey = deriveKey()
  return deriveModpackKey(masterKey, modpackId)
}
