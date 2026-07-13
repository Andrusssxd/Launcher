# Configuration Specification (Delta)

## MODIFIED Requirements

### Requirement: Modpack-Centric AppSettings Schema

The configStore schema SHALL be replaced with a modpack-centric configuration. All vanilla/Fabric/offline/skin settings REMOVED. New modpack fields ADDED.
(Previously: Schema included javaPath, gameDir, memory, jvmArgs, offlineUsername, theme, lastVersion, fabricEnabled, fabricVersion, showAdvancedSettings, skippedUpdateVersion)

#### Scenario: Read new modpack settings

- GIVEN config.json with new schema
- WHEN getAllConfig() called
- THEN the system SHALL return validated settings with:
  - `modpackIndexUrl` (string, default: built-in default)
  - `modpackIndexFallbackUrls` (string[], default: [])
  - `modpacksDir` (string, default: `<userData>/modpacks`)
  - `useRamDisk` (boolean, default: false)
  - `javaPath` (string | null, retained)
  - `gameDir` (string, retained, now modpacks root)
  - `memory` (number, retained)
  - `jvmArgs` (string[], retained)
  - `theme` ('light'|'dark'|'system', retained)
  - `showAdvancedSettings` (boolean, retained)
  - `skippedUpdateVersion` (string | null, retained)

#### Scenario: Migrate old config on first run

- GIVEN config.json with old schema (v1)
- WHEN app starts first time after update
- THEN the system SHALL detect schema version mismatch
- AND migrate: `gameDir` → `modpacksDir` (append '/modpacks')
- AND migrate: `fabricEnabled` → ignored
- AND migrate: `offlineUsername` → ignored
- AND write new schema version (v2)
- AND old keys not in new schema are dropped

---

### Requirement: Token Storage (Modified)

Token storage SHALL only handle Microsoft OAuth tokens. Offline token keys REMOVED.
(Previously: Stored microsoft_access_token, microsoft_refresh_token; offline mode used no tokens)

#### Scenario: Store Microsoft tokens

- GIVEN successful Microsoft login
- WHEN setToken called
- THEN tokens encrypted with AES-256-GCM
- AND stored under keys: `microsoft_access_token`, `microsoft_refresh_token`

#### Scenario: No offline tokens

- GIVEN any code attempts to store offline token
- WHEN setToken called with offline key
- THEN the system SHALL reject or ignore (no offline mode)

---

## REMOVED Requirements

### Requirement: Fabric Configuration

(Reason: Fabric installer removed — modpacks include loader)
(Migration: fabricEnabled, fabricVersion dropped from schema)

### Requirement: Offline Username

(Reason: Offline mode removed)
(Migration: offlineUsername dropped from schema)

### Requirement: Last Version

(Reason: Version management removed)
(Migration: lastVersion dropped from schema)

---

## Data Models (Modified)

### AppSettings (v2 Schema)

```typescript
const appSettingsSchema = z.object({
  // Modpack settings (NEW)
  modpackIndexUrl: z.string().url().default('https://example.com/modpacks/index.json'),
  modpackIndexFallbackUrls: z.array(z.string().url()).default([]),
  modpacksDir: z.string().default(join(app.getPath('userData'), 'modpacks')),
  useRamDisk: z.boolean().default(false),

  // Retained settings
  javaPath: z.string().nullable().default(null),
  gameDir: z.string().default(join(app.getPath('appData'), '.minecraft')), // now modpacks root
  memory: z.number().int().min(512).max(65536).default(2048),
  jvmArgs: z.array(z.string()).default([]),
  theme: z.enum(['light', 'dark', 'system']).default('dark'),
  showAdvancedSettings: z.boolean().default(false),
  skippedUpdateVersion: z.string().nullable().default(null),

  // REMOVED: offlineUsername, fabricEnabled, fabricVersion, lastVersion
});

type ValidatedAppSettings = z.infer<typeof appSettingsSchema>;
```

### Schema Version

```typescript
const CURRENT_SCHEMA_VERSION = 2; // Incremented from 1
```

---

## IPC Channels (Unchanged)

| Channel | Request | Response |
|---------|---------|----------|
| `config:get` | `{ key: string }` | `unknown` |
| `config:set` | `{ key: string; value: unknown }` | `void` |
| `config:getAll` | `void` | `AppSettings` |

Payload types updated to match new AppSettings shape.

---

## Non-Functional Requirements

### Migration

- Migration MUST be idempotent (safe to run multiple times)
- Migration MUST preserve javaPath, memory, jvmArgs, theme
- Migration MUST log warnings for dropped keys

### Validation

- modpackIndexUrl MUST be valid HTTPS URL
- modpacksDir MUST be writable (validated on set)
- useRamDisk on non-Windows logs warning but accepted

---

## Acceptance Criteria

- [ ] Schema version incremented to 2
- [ ] New fields: modpackIndexUrl, modpackIndexFallbackUrls, modpacksDir, useRamDisk
- [ ] Removed fields: offlineUsername, fabricEnabled, fabricVersion, lastVersion
- [ ] Migration runs on schema version mismatch
- [ ] Migration preserves retained settings
- [ ] Migration logs dropped keys
- [ ] getAllConfig() returns new shape
- [ ] config:set validates new fields
- [ ] Token storage only handles microsoft_* keys
- [ ] SettingsPage shows modpacks tab with new fields
- [ ] RAM disk field shows Windows-only hint