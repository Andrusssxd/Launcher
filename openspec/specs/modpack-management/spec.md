# Modpack Management Specification

## Purpose

This spec defines the modpack management capability: fetching a remote modpack index, listing available modpacks, downloading modpack ZIPs, installing them to a local directory, verifying integrity, and uninstalling. Replaces vanilla version management (VersionManager, FabricManager) with a curated modpack delivery system.

## Requirements

### Requirement: Remote Modpack Index Fetching

The system SHALL fetch a modpack index from a configured remote URL.

The index MUST be a JSON array of ModpackMeta objects.

#### Scenario: Fetch index on app start

- GIVEN the app has a configured modpack index URL
- WHEN the app starts or user navigates to modpack list
- THEN the system SHALL fetch the index via HTTPS
- AND the system SHALL parse the JSON into ModpackMeta[]
- AND the system SHALL emit `modpack:list` event with the parsed modpacks

#### Scenario: Fetch index with fallback URLs

- GIVEN the primary index URL fails (network error or HTTP error)
- WHEN the system tries fallback URLs in order
- THEN the system SHALL use the first successful response
- AND log a warning for each failed URL

#### Scenario: Index fetch failure with no fallbacks

- GIVEN all configured index URLs fail
- WHEN the fetch completes
- THEN the system SHALL emit `modpack:error` with code `MODPACK_INDEX_FETCH_FAILED`
- AND the UI SHALL display a retry button and error message

---

### Requirement: Modpack Listing and Filtering

The system SHALL provide a list of available modpacks with metadata for UI display.

#### Scenario: List all modpacks from index

- GIVEN a successfully fetched modpack index
- WHEN the renderer requests the modpack list
- THEN the system SHALL return all modpacks with id, name, version, mcVersion, icon, description

#### Scenario: Filter modpacks by Minecraft version

- GIVEN a modpack index with mixed mcVersion values
- WHEN the user filters by mcVersion "1.21"
- THEN the system SHALL return only modpacks matching that mcVersion

---

### Requirement: Modpack Download

The system SHALL download a modpack ZIP from a signed HTTPS URL with progress reporting.

#### Scenario: Download modpack with progress

- GIVEN a user selects a modpack to install
- WHEN the download starts
- THEN the system SHALL emit `modpack:download-progress` events with stage, totalBytes, completedBytes, speed
- AND the system SHALL stream download to disk (not hold full ZIP in memory)

#### Scenario: Download cancellation

- GIVEN a download is in progress
- WHEN the user cancels
- THEN the system SHALL abort the HTTP request
- AND clean up partial download file
- AND emit `modpack:download-cancelled`

#### Scenario: Download failure

- GIVEN a network error or HTTP error during download
- WHEN the download fails
- THEN the system SHALL emit `modpack:error` with code `MODPACK_DOWNLOAD_FAILED`
- AND clean up partial file
- AND the UI SHALL offer retry

---

### Requirement: Modpack Installation

The system SHALL install a downloaded modpack ZIP by decrypting (AES-256-GCM), hash-renaming non-JAR files, extracting with Zip Slip protection, and storing in the modpacks directory.

#### Scenario: Install valid modpack

- GIVEN a downloaded modpack ZIP at a local path
- WHEN the user confirms installation
- THEN the system SHALL decrypt using AES-256-GCM with static obfuscated key
- AND rename non-.jar files to SHA-256 hash of original filename
- AND extract to `<modpacksDir>/<modpackId>/` with Zip Slip protection
- AND verify modpack.json exists at root with valid schema
- AND emit `modpack:installed` with ModpackMeta

#### Scenario: Install fails due to invalid modpack.json

- GIVEN a modpack ZIP without modpack.json or invalid schema
- WHEN installation runs
- THEN the system SHALL emit `modpack:error` with code `MODPACK_INVALID_MANIFEST`
- AND clean up extracted directory

#### Scenario: Install fails due to Zip Slip attempt

- GIVEN a modpack ZIP containing paths with directory traversal (`../`)
- WHEN extraction runs
- THEN the system SHALL reject the ZIP
- AND emit `modpack:error` with code `MODPACK_ZIP_SLIP_DETECTED`
- AND NOT extract any files

#### Scenario: Duplicate modpack ID

- GIVEN a modpack with id "example-pack" is already installed
- WHEN user attempts to install another modpack with same id
- THEN the system SHALL emit `modpack:error` with code `MODPACK_DUPLICATE_ID`
- AND offer to reinstall or cancel

---

### Requirement: Modpack Uninstallation

The system SHALL uninstall a modpack by removing its installation directory.

#### Scenario: Uninstall installed modpack

- GIVEN a modpack is installed at `<modpacksDir>/<modpackId>/`
- WHEN the user requests uninstall
- THEN the system SHALL delete the directory recursively
- AND emit `modpack:uninstalled` with modpackId

#### Scenario: Uninstall non-existent modpack

- GIVEN a modpackId is not installed
- WHEN the user requests uninstall
- THEN the system SHALL emit `modpack:error` with code `MODPACK_NOT_INSTALLED`

---

### Requirement: Modpack Verification

The system SHALL verify installed modpack integrity on demand.

#### Scenario: Verify installed modpack

- GIVEN an installed modpack directory
- WHEN verification runs
- THEN the system SHALL check modpack.json exists and is valid
- AND check all referenced files exist
- AND emit `modpack:verified` or `modpack:error` with code `MODPACK_CORRUPTED`

---

## Data Models

### ModpackMeta

```typescript
interface ModpackMeta {
  id: string;                    // Unique identifier (kebab-case)
  name: string;                  // Display name
  version: string;               // Semantic version (e.g., "1.0.0")
  mcVersion: string;             // Target Minecraft version (e.g., "1.21")
  mainClass: string;             // Main class (e.g., "net.fabricmc.loader.impl.launcher.knot.KnotClient")
  javaVersion: number;           // Required Java major version (e.g., 21)
  minMemory: number;             // Minimum RAM in MB (e.g., 4096)
  assetsDir: string;             // Relative path to assets folder (e.g., "assets")
  icon: string;                  // Relative path to icon (e.g., "icon.png")
  description: string;           // Markdown or plain text description
  downloadUrl: string;           // Signed HTTPS URL for ZIP download
  sha256: string;                // SHA-256 of encrypted ZIP for integrity
  size: number;                  // Encrypted ZIP size in bytes
}
```

### ModpackStatus

```typescript
type ModpackStatus =
  | { state: 'available'; meta: ModpackMeta }
  | { state: 'downloading'; meta: ModpackMeta; progress: DownloadProgress }
  | { state: 'installing'; meta: ModpackMeta; progress: DownloadProgress }
  | { state: 'installed'; meta: ModpackMeta; installDir: string }
  | { state: 'error'; meta: ModpackMeta; error: AppErrorJson };
```

### DownloadProgress (Existing)

```typescript
interface DownloadProgress {
  stage: string;
  total: number;
  completed: number;
  current: string;
  speedBytesPerSec: number;
}
```

---

## IPC Channels

### Request Channels

| Channel | Request Payload | Response Payload |
|---------|-----------------|------------------|
| `modpack:fetch-index` | `void` | `ModpackMeta[]` |
| `modpack:download` | `{ modpackId: string }` | `void` |
| `modpack:cancel-download` | `{ modpackId: string }` | `void` |
| `modpack:install` | `{ modpackId: string; zipPath: string }` | `void` |
| `modpack:uninstall` | `{ modpackId: string }` | `void` |
| `modpack:verify` | `{ modpackId: string }` | `void` |
| `modpack:get-installed` | `void` | `ModpackMeta[]` |

### Event Channels

| Channel | Event Payload |
|---------|---------------|
| `modpack:list` | `ModpackMeta[]` |
| `modpack:download-progress` | `{ modpackId: string; progress: DownloadProgress }` |
| `modpack:download-cancelled` | `{ modpackId: string }` |
| `modpack:installing` | `{ modpackId: string }` |
| `modpack:installed` | `ModpackMeta` |
| `modpack:uninstalled` | `{ modpackId: string }` |
| `modpack:verified` | `{ modpackId: string; valid: boolean }` |
| `modpack:error` | `{ modpackId: string; error: AppErrorJson }` |

---

## Error Codes

| Code | Description |
|------|-------------|
| `MODPACK_INDEX_FETCH_FAILED` | All index URLs failed |
| `MODPACK_DOWNLOAD_FAILED` | Network/HTTP error downloading ZIP |
| `MODPACK_INVALID_MANIFEST` | modpack.json missing or invalid schema |
| `MODPACK_ZIP_SLIP_DETECTED` | ZIP contains path traversal attempts |
| `MODPACK_DUPLICATE_ID` | Modpack with same ID already installed |
| `MODPACK_NOT_INSTALLED` | Requested modpack not found locally |
| `MODPACK_CORRUPTED` | Installed modpack failed verification |
| `MODPACK_DECRYPT_FAILED` | AES-GCM decryption failed (wrong key/corrupt) |
| `MODPACK_EXTRACT_FAILED` | ZIP extraction failed (corrupt, permissions) |

---

## Non-Functional Requirements

### Performance

- Index fetch SHOULD complete in <5s on typical broadband
- Download SHALL stream to disk (max 100MB memory buffer)
- Installation of 2GB modpack SHOULD complete in <60s on NVMe
- Zip Slip check SHALL be O(n) where n = entries in ZIP

### Security

- All index and download URLs MUST be HTTPS
- AES key is STATIC OBFUSCATED in binary (NOT a security boundary)
- Zip Slip protection MUST validate every entry path stays within target dir
- Downloaded ZIP integrity verified via SHA-256 before install

### Reliability

- Partial downloads cleaned on cancel/failure
- Partial extracts cleaned on failure
- Installed modpacks survive app updates
- Config migration preserves installed modpack list

---

## Acceptance Criteria

- [ ] ModpackManager fetches index from config URL + fallbacks
- [ ] Index parsed into ModpackMeta[] with all required fields
- [ ] Download streams to temp file with progress events
- [ ] Cancel aborts request and cleans temp file
- [ ] Install: decrypts AES-256-GCM, hash-renames non-JAR, extracts with Zip Slip protection
- [ ] Install verifies modpack.json schema (zod validation)
- [ ] Install rejects Zip Slip attempts
- [ ] Install rejects duplicate IDs
- [ ] Uninstall removes directory and emits event
- [ ] Verify checks manifest + file existence
- [ ] All error codes defined and emitted correctly
- [ ] IPC channels match table above
- [ ] No VersionManager, FabricManager, version/skin IPC references remain