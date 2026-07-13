# Proposal: Java Detection Overhaul

## Intent

Fix Java detection on Windows 11 so users with Eclipse Temurin 21 (per-user install) are found correctly. Make Java version handling per-modpack instead of hardcoded to 21. Improve the warning dialog so users can continue or browse for Java manually instead of being blocked.

## Scope

### In Scope
- Fix LOCALAPPDATA path: `Programs\Eclipse Adoptium` (not `Programs\Adoptium`)
- Add Windows Registry scanning (HKLM: JavaSoft, Eclipse Adoptium, Microsoft JDK)
- Add `JAVA_HOME` env var detection
- Make Java version requirement per-modpack (use `ModpackMeta.javaVersion`)
- Add manual Java path browser in Settings (Browse for java.exe)
- Cache detected Java path in config (persist across sessions)
- Improve warning dialog: show found Java details, "Continue anyway" option, manual browse fallback
- Strict TDD — tests required for all changes

### Out of Scope
- Auto-download of Java (Prism-style) — deferred
- Library download changes — untouched per user requirement
- Non-Windows platform changes (macOS/Linux detection unchanged)
- Registry scanning on non-Windows

## Capabilities

### New Capabilities
None — this modifies existing behavior, no new spec domains.

### Modified Capabilities
- `launch-pipeline`: Java version requirement sourced from `ModpackMeta.javaVersion` instead of hardcoded 21; `ensureJava21` → `ensureJava(version)`
- `configuration`: Add `detectedJavaPath` cache field to config schema; add manual Java path picker UI
- `modpack-launch`: Java resolution uses modpack's declared `javaVersion`; warning dialog no longer blocks on reject

## Approach

1. **Fix LOCALAPPDATA path**: Change `Programs\Adoptium` → `Programs\Eclipse Adoptium` in `getWellKnownPaths()`
2. **Add Registry scanning**: Query `HKLM\SOFTWARE\JavaSoft\JDK`, `HKLM\SOFTWARE\Eclipse Adoptium\JDK`, `HKLM\SOFTWARE\Microsoft\JDK` via `reg query` (child_process)
3. **Add JAVA_HOME**: Check `process.env.JAVA_HOME` for a valid java executable
4. **Per-modpack version**: Replace `ensureJava21()` with `ensureJava(requiredVersion: number)` — reads `ModpackMeta.javaVersion`
5. **Cache**: Save detected Java path to config (`javaPath`), skip re-scan on subsequent launches
6. **Dialog**: Show which Java was found (version, vendor, source), add "Continue anyway" and "Browse..." buttons instead of blocking throw
7. **Settings UI**: Add "Browse..." button for manual java.exe selection

## Affected Areas

| Area | Impact | Description |
|------|--------|-------------|
| `src/main/services/JavaManager.ts` | Modified | Fix paths, add Registry + JAVA_HOME scanning, per-modpack version |
| `src/main/ipc/launch.ipc.ts` | Modified | `ensureJava21` → `ensureJava(version)`, dialog UX, browse fallback |
| `src/main/ipc/java.ipc.ts` | Modified | Add IPC for manual path selection, cache control |
| `src/main/store/configStore.ts` | Modified | Add `detectedJavaPath` cache field (optional) |
| `src/shared/types.ts` | Modified | Update `JavaInstallation` if needed, add `detectedJavaPath` to `AppSettings` |
| `src/renderer/src/components/Settings.tsx` | Modified | Add "Browse..." button for manual Java path |
| `openspec/specs/launch-pipeline/spec.md` | Modified | Delta: Java version from modpack, not hardcoded |
| `openspec/specs/configuration/spec.md` | Modified | Delta: add detectedJavaPath, manual path picker |
| `openspec/specs/modpack-launch/spec.md` | Modified | Delta: Java resolution behavior, dialog UX |

## Risks

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| Registry scanning fails on locked-down systems | Low | Graceful fallback — skip on error, continue with other methods |
| Existing users with custom javaPath config break | Low | Config path still takes priority; cache only supplements |
| `ensureJava21` callers break with new signature | Low | Update all callers in launch.ipc.ts; keep backward compat wrapper if needed |

## Rollback Plan

Revert `JavaManager.ts`, `launch.ipc.ts`, `java.ipc.ts`, and configStore changes. Restore `ensureJava21` function. Revert Settings UI changes. The old detection code is fully self-contained in these files.

## Dependencies

- Windows Registry reading via `reg query` (child_process) — no external packages needed
- `node:fs/promises` already available

## Success Criteria

- [ ] Windows 11 detects Java in all common locations (Program Files, LOCALAPPDATA, Registry, PATH, JAVA_HOME)
- [ ] Java version requirement comes from `ModpackMeta.javaVersion`, not hardcoded 21
- [ ] Manual Java path browser works in Settings
- [ ] Warning dialog lets user continue or browse for Java without blocking
- [ ] Detected Java path is cached and reused across launches
- [ ] All library downloads remain untouched
- [ ] Tests pass for all new/modified behavior

<｜DSML｜tool_calls>
<｜DSML｜invoke name="engram_mem_save">
<｜DSML｜parameter name="title" string="true">sdd/java-detection-overhaul/proposal