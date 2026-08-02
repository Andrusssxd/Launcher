import { execFile } from 'child_process'
import { existsSync, readdirSync, createWriteStream, mkdirSync } from 'fs'
import { join } from 'path'
import { promisify } from 'util'
import AdmZip from 'adm-zip'
import { app } from 'electron'
import { getConfig, setConfig } from '../store/configStore'
import type { JavaInstallation } from '../../shared/types'

const execFileAsync = promisify(execFile)

// ─── Detection ──────────────────────────────────────────

/**
 * Well-known Java installation directories per platform.
 */
export function getWellKnownPaths(): string[] {
  const pl = process.platform
  const paths: string[] = []

  if (pl === 'win32') {
    paths.push(
      'C:\\Program Files\\Java',
      'C:\\Program Files\\Eclipse Adoptium',
      'C:\\Program Files\\Microsoft\\jdk',
      `${process.env['ProgramW6432'] || 'C:\\Program Files'}\\Java`,
      `${process.env['ProgramW6432'] || 'C:\\Program Files'}\\Eclipse Adoptium`
    )
    const localAppData = process.env['LOCALAPPDATA'] || ''
    if (localAppData) {
      paths.push(join(localAppData, 'Programs\\Eclipse Adoptium'))
    }
  } else if (pl === 'darwin') {
    paths.push(
      '/Library/Java/JavaVirtualMachines',
      '/System/Library/Java/JavaVirtualMachines'
    )
  } else {
    paths.push(
      '/usr/lib/jvm',
      '/usr/java',
      '/usr/local/lib/jvm',
      '/opt/java'
    )
  }

  return paths
}

/**
 * Scan the Windows Registry for Java installations.
 *
 * Queries HKLM for:
 * - JavaSoft\JDK — reads CurrentVersion, then JavaHome from version subkey
 * - Eclipse Adoptium\JDK — reads CurrentVersion, then JavaHome
 * - Microsoft\JDK — reads JavaHome directly
 *
 * Returns paths to java executables. Gracefully handles missing keys / permission denied.
 */
export async function scanRegistry(): Promise<string[]> {
  if (process.platform !== 'win32') return []

  const results: string[] = []
  const seenPaths = new Set<string>()

  function addIfNew(javaHome: string): void {
    const javaExe = join(javaHome, 'bin', 'java.exe')
    const lower = javaExe.toLowerCase()
    if (!seenPaths.has(lower) && existsSync(javaExe)) {
      seenPaths.add(lower)
      results.push(javaExe)
    }
  }

  async function queryRegValue(key: string, valueName: string): Promise<string | null> {
    try {
      const { stdout } = await execFileAsync('reg', ['query', key, '/v', valueName], {
        timeout: 5000,
        encoding: 'utf8',
        windowsHide: true,
      })
      // Parse: "    JavaHome    REG_SZ    C:\Path"
      const match = stdout.match(/\s+REG_\w+\s+(.+)/)
      return match ? match[1].trim() : null
    } catch {
      return null
    }
  }

  async function getJavaHomeFromJdk(baseKey: string): Promise<string | null> {
    const version = await queryRegValue(baseKey, 'CurrentVersion')
    if (!version) return null
    return queryRegValue(`${baseKey}\\${version}`, 'JavaHome')
  }

  // 1. HKLM\SOFTWARE\JavaSoft\JDK
  const jsHome = await getJavaHomeFromJdk('HKLM\\SOFTWARE\\JavaSoft\\JDK')
  if (jsHome) addIfNew(jsHome)

  // 2. HKLM\SOFTWARE\Eclipse Adoptium\JDK
  const eaHome = await getJavaHomeFromJdk('HKLM\\SOFTWARE\\Eclipse Adoptium\\JDK')
  if (eaHome) addIfNew(eaHome)

  // 3. HKLM\SOFTWARE\Microsoft\JDK
  const msHome = await queryRegValue('HKLM\\SOFTWARE\\Microsoft\\JDK', 'JavaHome')
  if (msHome) addIfNew(msHome)

  return results
}

/**
 * Check JAVA_HOME environment variable for a valid Java installation.
 *
 * Constructs <JAVA_HOME>/bin/java(.exe), verifies the file exists,
 * and runs java -version to confirm it's a valid JVM.
 *
 * Returns the path to java executable, or null if JAVA_HOME is not set,
 * the binary doesn't exist, or it fails version detection.
 */
export async function scanJavaHome(): Promise<string | null> {
  const javaHome = process.env['JAVA_HOME']
  if (!javaHome) return null

  const isWin = process.platform === 'win32'
  const javaExe = join(javaHome, 'bin', isWin ? 'java.exe' : 'java')

  if (!existsSync(javaExe)) return null

  const installation = await detectSingleJava(javaExe)
  return installation ? installation.path : null
}

// ─── Cache ──────────────────────────────────────────────

/**
 * Read the cached Java path from configStore and verify the file still exists.
 *
 * Returns the cached path if the file exists, otherwise clears the cache
 * and returns null.
 */
export function getCachedJavaPath(): string | null {
  const cachedPath = getConfig('detectedJavaPath')
  if (!cachedPath) return null

  if (!existsSync(cachedPath)) {
    clearJavaCache()
    return null
  }

  return cachedPath
}

/**
 * Persist a detected Java path to the configStore cache.
 */
export function setCachedJavaPath(path: string): void {
  setConfig('detectedJavaPath', path)
}

/**
 * Clear the cached Java path from configStore.
 */
export function clearJavaCache(): void {
  setConfig('detectedJavaPath', null)
}

export async function ensureJava(requiredVersion: number): Promise<string | null> {
  async function checkPath(path: string): Promise<JavaInstallation | null> {
    const inst = await detectSingleJava(path)
    return inst && inst.version >= requiredVersion ? inst : null
  }

  // 1. Check manual javaPath (takes priority over cache)
  const manualPath = getConfig('javaPath')
  if (manualPath) {
    const inst = await checkPath(manualPath)
    if (inst) return inst.path
  }

  // 2. Check cached detection (file existence verified by getCachedJavaPath)
  const cachedPath = getCachedJavaPath()
  if (cachedPath) {
    const inst = await checkPath(cachedPath)
    if (inst) return inst.path
  }

  // 3. Check JAVA_HOME
  const javaHomePath = await scanJavaHome()
  if (javaHomePath) {
    const inst = await checkPath(javaHomePath)
    if (inst) {
      setCachedJavaPath(inst.path)
      return inst.path
    }
  }

  // 4. Check Registry
  const registryPaths = await scanRegistry()
  for (const rp of registryPaths) {
    const inst = await checkPath(rp)
    if (inst) {
      setCachedJavaPath(inst.path)
      return inst.path
    }
  }

  // 5. Check PATH default java
  const defaultJava = await detectDefaultJava()
  if (defaultJava && defaultJava.version >= requiredVersion) {
    setCachedJavaPath(defaultJava.path)
    return defaultJava.path
  }

  // 6. Check well-known directories
  const candidatePaths = new Set<string>()
  for (const dir of getWellKnownPaths()) {
    if (!existsSync(dir)) continue
    for (const cp of findJavaCandidates(dir)) {
      candidatePaths.add(cp)
    }
  }

  for (const cp of candidatePaths) {
    const inst = await checkPath(cp)
    if (inst) {
      setCachedJavaPath(inst.path)
      return inst.path
    }
  }

  // 7. Check launcher-managed Java runtimes (downloaded per required version).
  //    Prefer an exact version match first, then any version >= required.
  const exactManaged = getManagedJavaPath(requiredVersion)
  if (exactManaged) return exactManaged

  const managedPaths = listManagedJavaPaths()
  for (const mp of managedPaths) {
    const inst = await checkPath(mp)
    if (inst) {
      setCachedJavaPath(inst.path)
      return inst.path
    }
  }

  return null
}

/**
 * Get the system PATH directories as an array.
 */
function getPathDirs(): string[] {
  const pathEnv = process.env['PATH'] || ''
  const sep = process.platform === 'win32' ? ';' : ':'
  return pathEnv.split(sep).map((p) => p.trim()).filter(Boolean)
}

/**
 * Find java executables in well-known Java installation trees.
 */
function findJavaCandidates(dir: string): string[] {
  const results: string[] = []
  const isWin = process.platform === 'win32'

  try {
    const entries = readdirSync(dir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const jdkDir = join(dir, entry.name)

      // Standard: <dir>/bin/java
      const stdBin = join(jdkDir, 'bin')
      if (existsSync(stdBin)) {
        const javaPath = join(stdBin, isWin ? 'java.exe' : 'java')
        if (existsSync(javaPath)) results.push(javaPath)
      }

      // macOS: .jdk/Contents/Home/bin/java
      const macBin = join(jdkDir, 'Contents', 'Home', 'bin')
      if (existsSync(macBin)) {
        const javaPath = join(macBin, isWin ? 'java.exe' : 'java')
        if (existsSync(javaPath)) results.push(javaPath)
      }

      // Nested: jdkDir/subdir/bin/java
      try {
        const subEntries = readdirSync(jdkDir, { withFileTypes: true })
        for (const sub of subEntries) {
          if (!sub.isDirectory()) continue
          const subBin = join(jdkDir, sub.name, 'bin')
          if (existsSync(subBin)) {
            const javaPath = join(subBin, isWin ? 'java.exe' : 'java')
            if (existsSync(javaPath)) results.push(javaPath)
          }
          // macOS nested
          const subMacBin = join(jdkDir, sub.name, 'Contents', 'Home', 'bin')
          if (existsSync(subMacBin)) {
            const javaPath = join(subMacBin, isWin ? 'java.exe' : 'java')
            if (existsSync(javaPath)) results.push(javaPath)
          }
        }
      } catch {
        // skip
      }
    }
  } catch {
    // Directory doesn't exist or permission denied
  }

  return results
}

/**
 * Parse `java -version` output from stderr.
 */
function parseJavaVersion(stderr: string): {
  majorVersion: number
  vendor: string
  architecture: string
} {
  const lines = stderr.split('\n')
  let majorVersion = 0
  let vendor = 'Unknown'
  let architecture = 'x64'

  // Parse version from first line
  if (lines[0]) {
    const versionMatch = lines[0].match(/(\d+)\.(\d+)\.(\d+)/)
    if (versionMatch) {
      const major = parseInt(versionMatch[1], 10)
      majorVersion = major === 1 ? parseInt(versionMatch[2], 10) : major
    }
  }

  // Parse vendor
  for (const line of lines) {
    const lower = line.toLowerCase()
    if (lower.includes('adoptium') || lower.includes('temurin')) {
      vendor = 'Eclipse Adoptium'
      break
    } else if (lower.includes('oracle')) {
      vendor = 'Oracle'
    } else if (lower.includes('openjdk') && vendor === 'Unknown') {
      vendor = 'OpenJDK'
    } else if (lower.includes('amazon') || lower.includes('corretto')) {
      vendor = 'Amazon Corretto'
    } else if (lower.includes('graal')) {
      vendor = 'GraalVM'
    } else if (lower.includes('zulu')) {
      vendor = 'Azul Zulu'
    } else if (lower.includes('microsoft')) {
      vendor = 'Microsoft'
    } else if (lower.includes('sap')) {
      vendor = 'SAP'
    } else if (lower.includes('ibm')) {
      vendor = 'IBM'
    }
  }

  // Parse architecture
  for (const line of lines) {
    const lower = line.toLowerCase()
    if (lower.includes('32-bit') || lower.includes('i386') || lower.includes('i686')) {
      architecture = 'x86'
    } else if (lower.includes('aarch64') || lower.includes('arm64')) {
      architecture = 'aarch64'
    }
  }

  return { majorVersion, vendor, architecture }
}

/**
 * Detect a single Java installation by running `java -version`.
 */
async function detectSingleJava(path: string): Promise<JavaInstallation | null> {
  try {
    const { stderr } = await execFileAsync(path, ['-version'], {
      timeout: 5000,
      encoding: 'utf8'
    })

    const { majorVersion, vendor, architecture } = parseJavaVersion(stderr)
    if (majorVersion === 0) return null

    return { path, version: majorVersion, architecture, vendor, isDefault: false }
  } catch {
    return null
  }
}

/**
 * Detect the system-default Java (first `java` on PATH that works).
 */
async function detectDefaultJava(): Promise<JavaInstallation | null> {
  const cmds = process.platform === 'win32' ? ['java.exe', 'java'] : ['java']

  for (const cmd of cmds) {
    try {
      const { stderr } = await execFileAsync(cmd, ['-version'], {
        timeout: 5000,
        encoding: 'utf8'
      })

      const { majorVersion, vendor, architecture } = parseJavaVersion(stderr)
      if (majorVersion === 0) continue

      return { path: cmd, version: majorVersion, architecture, vendor, isDefault: true }
    } catch {
      // try next
    }
  }

  return null
}

let cachedDetection: JavaInstallation[] | null = null

/**
 * Scan the system for all installed Java runtimes.
 *
 * Searches:
 * 1. System PATH for `java` / `java.exe` (the default)
 * 2. Well-known installation directories per platform
 * 3. All PATH directories for additional java executables
 *
 * Results are cached for the current session.
 */
export async function detectJavaVersions(): Promise<JavaInstallation[]> {
  if (cachedDetection) {
    return cachedDetection
  }

  const results: JavaInstallation[] = []
  const seenPaths = new Set<string>()

  // 1. Detect system default
  const defaultJava = await detectDefaultJava()
  if (defaultJava) {
    results.push(defaultJava)
    seenPaths.add(defaultJava.path.toLowerCase())
  }

  // 2. Collect candidate paths from well-known directories
  const candidatePaths = new Set<string>()
  for (const dir of getWellKnownPaths()) {
    if (!existsSync(dir)) continue
    for (const cp of findJavaCandidates(dir)) {
      candidatePaths.add(cp)
    }
  }

  // 3. Also scan PATH directories
  for (const dir of getPathDirs()) {
    if (!existsSync(dir)) continue
    for (const cp of findJavaCandidates(dir)) {
      candidatePaths.add(cp)
    }
  }

  // 4. Filter out paths we've already seen
  const toResolve: string[] = []
  for (const cp of candidatePaths) {
    const lower = cp.toLowerCase()
    if (seenPaths.has(lower)) continue
    seenPaths.add(lower)
    toResolve.push(cp)
  }

  // 5. Resolve all candidates in parallel
  const resolved = (await Promise.all(toResolve.map(detectSingleJava))).filter(
    (r): r is JavaInstallation => r !== null
  )

  results.push(...resolved)

  // Sort: default first, then descending by version
  results.sort((a, b) => {
    if (a.isDefault) return -1
    if (b.isDefault) return 1
    return b.version - a.version
  })

  cachedDetection = results
  return results
}

// ─── Temurin 21 Download & Install ───────────────────────

interface AdoptiumAsset {
  binary: {
    os: string
    architecture: string
    image_type: string
    package: {
      name: string
      link: string
      size: number
    }
  }
}

/**
 * Download and install Eclipse Temurin JDK for a specific major version.
 *
 * Queries the Adoptium API for the latest Temurin release of the requested
 * version, downloads the JDK ZIP, extracts it to the launcher's managed Java
 * directory (`<userData>/java/temurin-<version>`), and returns the path to
 * java(.exe). An existing install of that version is reused.
 *
 * @param version - Java major version to install (e.g. 8, 17, 21, 25)
 * @param onProgress - optional callback for download progress (0-100)
 * @returns path to java executable
 */
export async function downloadAndInstallTemurin(
  version: number,
  onProgress?: (pct: number) => void
): Promise<string> {
  const isWin = process.platform === 'win32'
  const os = isWin ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux'
  const arch = process.arch === 'x64' ? 'x64' : 'aarch64'
  const javaExe = isWin ? 'java.exe' : 'java'

  // Managed Java directory
  const javaBaseDir = join(app.getPath('userData'), 'java')
  const installDir = join(javaBaseDir, `temurin-${version}`)
  const expectedJava = join(installDir, 'bin', javaExe)

  // Already installed?
  if (existsSync(expectedJava)) {
    // Quick version check to ensure it's valid
    try {
      const { stderr } = await execFileAsync(expectedJava, ['-version'], { timeout: 5000, encoding: 'utf8' })
      if (stderr.includes(`${version}.`)) return expectedJava
    } catch { /* corrupt — reinstall */ }
  }

  // Query Adoptium API for the latest Temurin release of the requested version
  const apiUrl = `https://api.adoptium.net/v3/assets/latest/${version}/hotspot`
  const res = await fetch(apiUrl)
  if (!res.ok) throw new Error(`Adoptium API returned HTTP ${res.status}`)
  const assets = (await res.json()) as AdoptiumAsset[]

  // Find the right binary
  const asset = assets.find(
    (a) =>
      a.binary.os === os &&
      a.binary.architecture === arch &&
      a.binary.image_type === 'jdk' &&
      a.binary.package.name.endsWith('.zip')
  )
  if (!asset) throw new Error(`No Temurin ${version} binary found for ${os}/${arch}`)

  const downloadUrl = asset.binary.package.link
  const totalSize = asset.binary.package.size

  // Download
  const zipPath = join(javaBaseDir, `temurin-${version}.zip`)
  mkdirSync(javaBaseDir, { recursive: true })

  const dlRes = await fetch(downloadUrl)
  if (!dlRes.ok) throw new Error(`Temurin download HTTP ${dlRes.status}`)
  if (!dlRes.body) throw new Error('Empty Temurin download response')

  // Download with progress
  const ws = createWriteStream(zipPath)
  let downloaded = 0
  const reader = dlRes.body.getReader()

  let done = false
  while (!done) {
    const chunk = await reader.read()
    done = chunk.done
    if (chunk.value) {
      downloaded += chunk.value.length
      ws.write(chunk.value)
      if (onProgress && totalSize > 0) {
        onProgress(Math.min(99, Math.round((downloaded / totalSize) * 100)))
      }
    }
  }
  ws.end()
  await new Promise<void>((resolve, reject) => {
    ws.on('finish', resolve)
    ws.on('error', reject)
  })

  // Extract
  onProgress?.(100)
  const zip = new AdmZip(zipPath)
  
  // Remove previous install if exists
  const { rm } = await import('node:fs/promises')
  await rm(installDir, { recursive: true, force: true }).catch(() => {})

  // Extract — Adoptium ZIPs have a top-level directory like jdk-21.0.x+xx/
  zip.extractAllTo(installDir, true)

  // If extracted to a subdirectory, move contents up
  const subDirs = readdirSync(installDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
  if (subDirs.length === 1) {
    const nestedDir = join(installDir, subDirs[0].name)
    const { readdir: rd, rename } = await import('node:fs/promises')
    const items = await rd(nestedDir, { withFileTypes: true })
    for (const item of items) {
      await rename(join(nestedDir, item.name), join(installDir, item.name))
    }
    await rm(nestedDir, { recursive: true, force: true })
  }

  // Clean up ZIP
  await rm(zipPath, { force: true }).catch(() => {})

  if (!existsSync(expectedJava)) {
    throw new Error(`Temurin ${version} installed but java not found at ${expectedJava}`)
  }

  return expectedJava
}

/**
 * Get the managed Java path for a specific version, if installed.
 * Returns null if not installed.
 */
export function getManagedJavaPath(version: number): string | null {
  const isWin = process.platform === 'win32'
  const javaExe = isWin ? 'java.exe' : 'java'
  const javaBaseDir = join(app.getPath('userData'), 'java')
  const expectedJava = join(javaBaseDir, `temurin-${version}`, 'bin', javaExe)
  return existsSync(expectedJava) ? expectedJava : null
}

/**
 * List all launcher-managed Java executables currently installed.
 *
 * Scans the userData/java directory for `bin/java(.exe)` entries and
 * returns the paths that exist.
 */
export function listManagedJavaPaths(): string[] {
  const javaBaseDir = join(app.getPath('userData'), 'java')
  if (!existsSync(javaBaseDir)) return []

  const isWin = process.platform === 'win32'
  const javaExe = isWin ? 'java.exe' : 'java'
  const results: string[] = []

  try {
    const entries = readdirSync(javaBaseDir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const javaPath = join(javaBaseDir, entry.name, 'bin', javaExe)
      if (existsSync(javaPath)) results.push(javaPath)
    }
  } catch {
    // Unreadable Java dir — no managed runtimes to report
  }

  return results
}
