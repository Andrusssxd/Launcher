# Tasks: Java Detection Overhaul

## Review Workload Forecast

| Field | Value |
|-------|-------|
| Estimated changed lines | ~520-680 |
| 400-line budget risk | High |
| Chained PRs recommended | Yes |
| Suggested split | Foundation → Cache + IPC → Pipeline + UI |
| Delivery strategy | auto-forecast |
| Chain strategy | pending |

Decision needed before apply: Yes
Chained PRs recommended: Yes
Chain strategy: pending
400-line budget risk: High

### Suggested Work Units

| Unit | Goal | Likely PR | Notes |
|------|------|-----------|-------|
| 1 | Types + Schema + Detection core | PR 1 | Independent; adds new detection logic |
| 2 | Cache + IPC handlers + Preload | PR 2 | Depends on PR 1 types/schema |
| 3 | Pipeline refactor + Warning dialog + Settings UI | PR 3 | Depends on PR 2 IPC |

## Phase 1: Foundation — Types, Schema, Channels

- [x] 1.1 Add `detectedJavaPath` to `AppSettings` in `src/shared/types.ts`
- [x] 1.2 Add `DetectionSource` type and `JavaWarningDialogResult` interface to `src/shared/types.ts`
- [x] 1.3 Add `JAVA_SELECT_PATH`, `JAVA_CLEAR_CACHE`, `JAVA_RESCAN` constants + type mappings in `src/shared/ipcChannels.ts`
- [x] 1.4 Add `detectedJavaPath: z.string().nullable().default(null)` to `appSettingsSchema` in `src/main/store/configStore.ts`

## Phase 2: Core Java Detection (TDD cycles)

- [x] 2.1 TDD: fix `getWellKnownPaths()` — change `Programs\Adoptium` to `Programs\Eclipse Adoptium` (RED: test expects new path)
- [x] 2.2 TDD: add `scanRegistry()` — query HKLM via `reg query` for JavaSoft, Eclipse Adoptium, Microsoft JDK keys (RED: mock reg query output)
- [x] 2.3 TDD: add `JAVA_HOME` detection — check `process.env.JAVA_HOME`, verify java binary exists (RED: test with env mock)
- [x] 2.4 TDD: add `ensureJava(requiredVersion: number)` — search installations for version >= required, handle no-candidate case (RED: test each branch)
- [x] 2.5 Remove `ensureJava21` export; keep `downloadAndInstallTemurin21` for deferred use
- [x] 2.6 Verify detection order: cache → `javaPath` → `JAVA_HOME` → Registry → PATH → well-known

## Phase 3: Cache Integration (TDD cycles)

- [x] 3.1 TDD: persist first detected path to `detectedJavaPath` in configStore after full detection (RED: assert config write)
- [x] 3.2 TDD: skip re-scan when `detectedJavaPath` is non-null and file exists (RED: assert no detection calls on cache hit)
- [x] 3.3 TDD: invalidate cache on stat fail — if cache file missing, set null and rescan (RED: assert config clear + rescan)
- [x] 3.4 TDD: `javaPath` (manual) takes priority over `detectedJavaPath` — cache ignored when manual path set (RED: assert priority)

## Phase 4: IPC Handlers + Preload (TDD cycles)

- [x] 4.1 TDD: implement `java:select-path` — `dialog.showOpenDialog` with `java.exe`/`java` filter, returns path or null (RED: mock dialog)
- [x] 4.2 TDD: implement `java:clear-cache` — sets `detectedJavaPath` to null in config (RED: assert config update)
- [x] 4.3 TDD: implement `java:rescan` — force full detection, update cache, return `{path, version, vendor}` (RED: assert detection runs)
- [x] 4.4 Expose `selectJavaPath`, `clearJavaCache`, `rescanJava` in preload `contextBridge` (`window.api.java`)

## Phase 5: Launch Pipeline Refactor + Warning Dialog (TDD cycles)

- [ ] 5.1 TDD: replace `ensureJava21(config.javaPath)` with `ensureJava(modpack.meta.javaVersion)` in `src/main/ipc/launch.ipc.ts` (RED: test version sourced from ModpackMeta)
- [ ] 5.2 TDD: non-blocking dialog on version mismatch — show warning, do NOT throw, wait for user choice (RED: assert dialog shown, no error thrown)
- [ ] 5.3 TDD: "Continue Anyway" — proceeds with detected Java, skips version requirement (RED: assert launch continues)
- [ ] 5.4 TDD: "Cancel" — aborts launch, state returns to idle, no error emitted (RED: assert cancel flow)
- [ ] 5.5 TDD: dialog shows Java details — required version, found version, vendor, detection source, path (RED: assert dialog content)
- [ ] 5.6 Create `JavaWarningDialog` renderer component with three buttons (Continue Anyway, Browse..., Cancel)

## Phase 6: Settings UI

- [ ] 6.1 Add "Browse..." button to Java section in `SettingsPanel.tsx` — calls `window.api.java.selectJavaPath()`, populates path
- [ ] 6.2 Add "Rescan" / "Clear cache" button — calls `window.api.java.clearJavaCache()` / `rescanJava()`, updates display
- [ ] 6.3 Add Java status display row showing current detection source + path

## Phase 7: Cleanup

- [ ] 7.1 Verify no hardcoded `Java 21` / `ensureJava21` references remain in launch pipeline
- [ ] 7.2 Run full test suite — all 24 existing + all new tests pass
- [ ] 7.3 Verify library download code paths are untouched (grep for changes in download-related files)
