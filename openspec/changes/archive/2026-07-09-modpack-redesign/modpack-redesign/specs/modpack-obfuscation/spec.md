# Modpack Obfuscation Specification

## Purpose

This spec defines the 7-layer obfuscation pipeline for modpack delivery. The pipeline transforms an encrypted modpack ZIP into a launch-ready directory while protecting against reverse engineering of modpack contents. The obfuscation is NOT a security boundary — the static AES key is obfuscated in the binary only.

## Requirements

### Requirement: Layer 1 — HTTPS Signed URL Download

The system SHALL download modpack ZIPs exclusively via HTTPS signed URLs with short TTL.

The URL MUST include a signature and expiration timestamp validated by the CDN/origin.

#### Scenario: Download via signed URL

- GIVEN a modpack with `downloadUrl` containing a signed HTTPS URL
- WHEN the download starts
- THEN the system SHALL make the request with no additional headers
- AND the CDN SHALL validate signature and expiration
- AND on success, stream response to local temp file

#### Scenario: Signed URL expired

- GIVEN a signed URL past its expiration
- WHEN download is attempted
- THEN the CDN SHALL return 403/401
- AND the system SHALL emit `modpack:error` with code `MODPACK_DOWNLOAD_URL_EXPIRED`
- AND the UI SHALL offer to refresh the modpack index for new URLs

---

### Requirement: Layer 2 — AES-256-GCM Decryption

The system SHALL decrypt the downloaded ZIP using AES-256-GCM with a static key obfuscated in the binary.

The key is derived from a compile-time constant transformed by a reversible obfuscation function.

#### Scenario: Decrypt valid modpack ZIP

- GIVEN a downloaded encrypted ZIP file
- WHEN decryption runs
- THEN the system SHALL read the first 12 bytes as IV
- AND decrypt the remainder using AES-256-GCM with the static key
- AND verify the GCM authentication tag
- AND write decrypted stream to a new temp file

#### Scenario: Decryption fails (wrong key or corrupted)

- GIVEN an encrypted ZIP with invalid key or corrupted data
- WHEN decryption runs
- THEN the system SHALL emit `modpack:error` with code `MODPACK_DECRYPTION_FAILED`
- AND clean up temp files

#### Scenario: Static key obfuscation

- GIVEN the binary is analyzed
- WHEN the key derivation is inspected
- THEN the key SHALL NOT appear as a plain string literal
- AND the key SHALL be derived at runtime via XOR/rotate/shuffle of compile-time constants

---

### Requirement: Layer 3 — SHA-256 Hash Rename (Non-JAR Files Only)

The system SHALL rename all non-.jar files in the extracted modpack to their SHA-256 hash of the original relative path.

.jar files MUST retain their original names for Java classpath resolution.

#### Scenario: Hash-rename non-JAR files

- GIVEN an extracted modpack directory with mixed file types
- WHEN hash-rename runs
- THEN files ending in `.jar` SHALL keep original filename
- AND all other files SHALL be renamed to `sha256(relativePath).ext` preserving extension
- AND a manifest JSON SHALL be written mapping originalPath → hashedPath

#### Scenario: Manifest enables reverse lookup

- GIVEN the hash-rename manifest
- WHEN the launcher needs to reference a config file
- THEN the system SHALL look up the hashed path via manifest

#### Scenario: Subdirectories preserved

- GIVEN files in nested directories (e.g., `config/server.properties`)
- WHEN hash-rename runs
- THEN the relative path including directories is hashed
- AND the file is placed at the hashed name in a flat structure under a renamed root

---

### Requirement: Layer 4 — Zip Slip Protected Extraction

The system SHALL extract the decrypted ZIP with strict Zip Slip protection.

No extracted file path may escape the target extraction directory.

#### Scenario: Valid ZIP extracts safely

- GIVEN a decrypted ZIP with normal paths
- WHEN extraction runs
- THEN all files SHALL be written under the target directory
- AND no path traversal SHALL occur

#### Scenario: Malicious ZIP with path traversal

- GIVEN a ZIP containing entries like `../../etc/passwd` or `mods/../../malicious.jar`
- WHEN extraction runs
- THEN the system SHALL reject the entire ZIP
- AND emit `modpack:error` with code `MODPACK_ZIP_SLIP_DETECTED`
- AND NO files SHALL be written

#### Scenario: Absolute paths in ZIP

- GIVEN a ZIP with absolute paths (`/etc/passwd` or `C:\Windows\System32\`)
- WHEN extraction runs
- THEN the system SHALL reject the ZIP with `MODPACK_ZIP_SLIP_DETECTED`

---

### Requirement: Layer 5 — Optional RAM Disk Copy (Windows Only)

On Windows, the system MAY copy the extracted modpack to a RAM disk for faster launch I/O.

This is an optional optimization; fallback to temp dir on any failure.

#### Scenario: RAM disk available and enabled

- GIVEN Windows with ImDisk/VirtualDisk mounted and config `useRamDisk: true`
- WHEN launch preparation runs
- THEN the system SHALL copy extracted modpack to RAM disk
- AND use RAM disk path for classpath

#### Scenario: RAM disk unavailable or disabled

- GIVEN no RAM disk or config `useRamDisk: false`
- WHEN launch preparation runs
- THEN the system SHALL use the extracted temp directory directly
- AND log info message "RAM disk not used, falling back to temp dir"

#### Scenario: RAM disk copy fails

- GIVEN RAM disk enabled but copy fails (space, permissions)
- WHEN copy is attempted
- THEN the system SHALL log warning
- AND fall back to temp dir without blocking launch

---

### Requirement: Layer 6 — Classpath Launch from Prepared Directory

The system SHALL launch the modpack using the prepared directory (RAM disk or temp) as the classpath root.

The main class, Java version, and memory are read from modpack.json.

#### Scenario: Launch from prepared directory

- GIVEN a prepared modpack directory with mods/, libraries/, and modpack.json
- WHEN launch is initiated
- THEN the system SHALL build classpath from all `.jar` files in mods/ and libraries/
- AND launch `java -cp <classpath> <mainClass>` with `-Xmx<minMemory>M`
- AND pass any additional JVM args from config

#### Scenario: Missing required JARs

- GIVEN modpack.json references a mainClass but required JARs missing
- WHEN launch runs
- THEN the system SHALL emit `launch:error` with code `MODPACK_MISSING_LIBRARIES`

---

### Requirement: Layer 7 — Cleanup on Exit

The system SHALL clean up all temporary resources on normal exit, crash, or app quit.

This includes temp extraction directory, RAM disk unmount (if used), and any registered temp dirs.

#### Scenario: Cleanup on normal game exit

- GIVEN Minecraft process exits with code 0
- WHEN the process terminates
- THEN the system SHALL unmount RAM disk (if used)
- AND delete temp extraction directory recursively
- AND clear registered temp dirs

#### Scenario: Cleanup on game crash

- GIVEN Minecraft process exits with non-zero code
- WHEN the process terminates
- THEN the system SHALL perform same cleanup as normal exit
- AND preserve last 50 stderr lines for error reporting

#### Scenario: Cleanup on launcher quit during launch

- GIVEN user closes launcher while game is running
- WHEN app receives `before-quit`
- THEN the system SHALL kill the Java process tree
- AND perform cleanup

#### Scenario: Cleanup on next launch after crash

- GIVEN previous launch crashed and cleanup didn't run
- WHEN next launch starts
- THEN the system SHALL scan for orphaned temp dirs matching pattern
- AND clean them up before new launch

---

## Data Models

### ObfuscationConfig

```typescript
interface ObfuscationConfig {
  useRamDisk: boolean;           // Windows only
  ramDiskDriveLetter?: string;   // e.g., "R:"
  tempDirPrefix: string;         // e.g., "modpack-"
  cleanupOrphanedOnStart: boolean;
}
```

### ObfuscationProgress

```typescript
interface ObfuscationProgress {
  layer: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  stage: string;
  completed: boolean;
}
```

---

## IPC Channels

### Request Channels

| Channel | Request Payload | Response Payload |
|---------|-----------------|------------------|
| `obfuscation:prepare` | `{ modpackId: string; zipPath: string }` | `{ preparedDir: string; manifest: HashManifest }` |
| `obfuscation:cleanup` | `{ modpackId: string }` | `void` |

### Event Channels

| Channel | Event Payload |
|---------|---------------|
| `obfuscation:progress` | `ObfuscationProgress` |
| `obfuscation:error` | `{ layer: number; error: AppErrorJson }` |

---

## Non-Functional Requirements

### Performance

- Layer 2 (decrypt) MUST stream — never hold full ZIP in memory
- Layer 3 (rename) SHOULD complete in <30s for 5GB modpack
- Layer 4 (extract) SHOULD use streaming ZIP reader (yauzl)
- RAM disk copy (Layer 5) SHOULD use `robocopy /MT` on Windows for speed

### Security

- Zip Slip protection MUST validate every entry path before extraction
- AES-GCM authentication tag MUST be verified; reject on mismatch
- Static key obfuscation: XOR with compile-time constant + bit rotation
- RAM disk requires admin; gracefully degrade if unavailable

### Platform

- Windows: Full 7-layer support with optional RAM disk
- Linux/macOS: Layers 1-4, 6-7 only (Layer 5 skipped)
- No external crypto libs — use Node.js `crypto` built-in

---

## Acceptance Criteria

- [ ] Layer 1: Downloads only via HTTPS signed URLs; rejects expired URLs
- [ ] Layer 2: AES-256-GCM decrypt with static obfuscated key; streaming; auth tag verified
- [ ] Layer 3: Non-.jar files renamed to SHA-256(relativePath); .jar names preserved; manifest written
- [ ] Layer 4: Zip Slip protection rejects traversal paths; no files written on attack
- [ ] Layer 5: RAM disk copy on Windows when enabled; graceful fallback on failure
- [ ] Layer 6: Classpath built from prepared dir; launches mainClass with javaVersion/minMemory
- [ ] Layer 7: Cleanup on normal exit, crash, app quit, and orphaned dirs on next launch
- [ ] All error codes: `MODPACK_DOWNLOAD_URL_EXPIRED`, `MODPACK_DECRYPTION_FAILED`, `MODPACK_ZIP_SLIP_DETECTED`, `MODPACK_MISSING_LIBRARIES`
- [ ] IPC channels for prepare/cleanup with progress events
- [ ] RAM disk config in configStore schema