# Launch Pipeline Specification (Delta) — Java Detection Overhaul

Delta against `openspec/specs/launch-pipeline/spec.md`. Only changes relative to the base spec are documented below. All unchanged requirements, scenarios, data models, IPC channels, and error codes remain in effect.

---

## MODIFIED Requirements

### Requirement: Java Version Source from ModpackMeta

The Java version requirement SHALL be sourced from `ModpackMeta.javaVersion` at the point of `ModpackLaunchConfig` construction, NOT from a hardcoded constant or implicit default of 21.

(Previously: The base spec referenced `javaVersion from modpack.json` in the scenario description but did not explicitly anchor the source to `ModpackMeta.javaVersion`. The API helper `ensureJava21()` encoded version 21 as a constant.)

#### Scenario: Read javaVersion from ModpackMeta

- GIVEN a modpack with `modpack.json` containing `javaVersion: 17`
- WHEN `ModpackLaunchConfig` is constructed for that modpack
- THEN `ModpackLaunchConfig.javaVersion` SHALL equal 17 (from `ModpackMeta.javaVersion`)
- AND the pipeline SHALL NOT substitute a hardcoded version (e.g., 21)

#### Scenario: ModpackMeta omits javaVersion (default)

- GIVEN `modpack.json` does NOT specify `javaVersion`
- WHEN `ModpackLaunchConfig` is constructed
- THEN `ModpackLaunchConfig.javaVersion` SHALL default to the minimum supported version defined by the platform (e.g., 17)
- AND the pipeline SHALL NOT assume version 21

---

### Requirement: Runtime Java Resolution by Version (API Change)

The hardcoded `ensureJava21()` helper SHALL be replaced with a generic `ensureJava(version: number)` that accepts the required version at the call site.

(Previously: `ensureJava21()` was called directly in `launch.ipc.ts` with no version parameter. All Java version logic was implicitly tied to 21.)

#### Scenario: ensureJava receives version from ModpackLaunchConfig

- GIVEN `ModpackLaunchConfig.javaVersion = 17`
- WHEN `ensureJava(17)` is called
- THEN the system SHALL search for any Java installation with major version >= 17
- AND SHALL NOT reject a valid Java 17 installation as insufficient

#### Scenario: ensureJava called with minimum version

- GIVEN `ModpackLaunchConfig.javaVersion = 0` (unset / default)
- WHEN `ensureJava(0)` is called
- THEN the system SHALL accept any detected Java installation
- AND SHALL proceed with the first valid Java found

#### Scenario: ensureJava with no candidates

- GIVEN no Java installation is detected by any method (PATH, Registry, LOCALAPPDATA, JAVA_HOME)
- WHEN `ensureJava(21)` is called
- THEN the system SHALL NOT throw or block (per non-blocking contract)
- AND the launch pipeline SHALL show the Java warning dialog (see modpack-launch delta)

#### Scenario: Backward compatibility guard

- GIVEN existing code that references `ensureJava21()`
- WHEN the migration is complete
- THEN `ensureJava21()` SHALL be removed (no deprecation wrapper)
- AND all call sites SHALL call `ensureJava(version)` with the value from `ModpackLaunchConfig.javaVersion`

---

## Data Models (Delta)

### ModpackLaunchConfig (annotated)

```typescript
interface ModpackLaunchConfig {
  // ... all existing fields unchanged ...
  javaVersion: number;
  // SOURCE: ModpackMeta.javaVersion (not hardcoded, not implicitly 21)
  // DEFAULT: minimum supported version when ModpackMeta omits the field
}
```

---

## Error Codes (Delta)

No changes. The existing `MODPACK_JAVA_VERSION_MISMATCH` error code is retained but its behavior is redefined in the modpack-launch delta (non-blocking warning).

---

## Acceptance Criteria (Delta)

- [ ] `ModpackLaunchConfig.javaVersion` populated from `ModpackMeta.javaVersion` at config build time
- [ ] Default version applied when `ModpackMeta.javaVersion` is absent (minimum supported, not 21)
- [ ] `ensureJava21()` removed — all call sites use `ensureJava(version: number)`
- [ ] No hardcoded Java version literals remain in launch pipeline code (constants, string literals, defaults)
- [ ] `ensureJava(version)` accepts any version >= required; does not hard-reject lower versions (deferred to dialog UX)
- [ ] All existing launch-pipeline scenarios from base spec remain valid and pass
- [ ] Library download code paths remain completely untouched
