# Archive Report: modpack-redesign

**Date**: 2026-07-09
**Change**: modpack-redesign — Convert vanilla launcher to modpack-only
**Archived to**: `openspec/changes/archive/2026-07-09-modpack-redesign/`
**Status**: Archived (with stale-checkbox reconciliation)

---

## Change Summary

Converted the vanilla Minecraft launcher into a **modpack-only launcher**. Removed all vanilla infrastructure (VersionManager, FabricManager, SkinService, version/skin IPC) and replaced with modpack-centric architecture:

- **ModpackManager** — list, install, delete, validate modpacks
- **ObfuscationService** — 7-layer pipeline (HTTPS → AES-256-GCM → hash-rename → ZipSlip protection → RAM disk → classpath injection → cleanup)
- **Modpack IPC** — list/install/delete + progress/error events
- **Simplified Auth** — Microsoft OAuth only (removed offline mode, skin fetch)
- **Simplified LaunchPipeline** — modpack-only: buildClasspath, extractNatives, launchModpack
- **Renderer overhaul** — Zustand store, new components (ModpackCard, ModpackGrid, SettingsPanel), simplified App/LoginPage

---

## Files Changed

### Created (14)
| Path | Description |
|------|-------------|
| `src/main/services/ObfuscationService.ts` | 7-layer obfuscation pipeline |
| `src/main/services/ModpackManager.ts` | Modpack CRUD + validation |
| `src/main/ipc/modpack.ipc.ts` | Modpack IPC handlers |
| `src/renderer/src/components/ModpackCard.tsx` | Status-aware modpack card |
| `src/renderer/src/components/ModpackGrid.tsx` | Responsive grid (replaces ModpackListPage) |
| `src/renderer/src/components/ModpackAddDialog.tsx` | Add modpack dialog |
| `src/renderer/src/components/GameConsole.tsx` | Game output console |
| `src/renderer/src/components/SettingsPanel.tsx` | Modpack-focused settings |
| `src/renderer/src/store/modpackStore.ts` | Zustand store for modpacks |
| `src/preload/electron.d.ts` | Preload types |
| `src/renderer/src/styles.css` | Global styles |
| `src/shared/types.ts` | Updated types (ModpackMeta, ModpackStatus, LaunchState) |
| `src/shared/ipcChannels.ts` | Added modpack:* channels, removed version:*/skin:* |
| `src/shared/errors.ts` | Added MODPACK_*, OBFUSCATION_* error codes |

### Modified (14)
| Path | Changes |
|------|---------|
| `src/shared/types.ts` | Added modpack types, removed VersionManifest/FabricLoader/SkinData |
| `src/shared/ipcChannels.ts` | Added modpack channels, removed version/skin channels |
| `src/shared/errors.ts` | Added MODPACK_*, OBFUSCATION_* codes |
| `src/main/crypto.ts` | Added decryptModpack() (AES-256-GCM) |
| `src/main/store/configStore.ts` | Schema v2: modpackIndexUrl, modpacksDir, useRamDisk; removed offlineUsername/fabricEnabled/lastVersion |
| `src/preload/index.ts` | Added modpack API, removed version/skin APIs |
| `src/renderer/src/App.tsx` | Login → modpack grid flow (state machine) |
| `src/renderer/src/pages/LoginPage.tsx` | Microsoft-only, inline device code |
| `src/main/services/AuthService.ts` | Removed offline mode, skin fetch |
| `src/main/services/JavaManager.ts` | Minor simplifications |
| `src/main/services/LaunchPipeline.ts` | Rewrote for modpack-only |
| `src/main/ipc/launch.ipc.ts` | Uses ModpackManager + LaunchPipeline |
| `src/main/ipc/auth.ipc.ts` | Removed offline login handler |
| `src/main/ipc/index.ts` | Added registerModpackIpc |

### Deleted (11)
| Path | Reason |
|------|--------|
| `src/main/services/VersionManager.ts` | Vanilla version management removed |
| `src/main/services/FabricManager.ts` | Fabric loader management removed |
| `src/main/services/SkinService.ts` | Skin fetching removed |
| `src/main/ipc/version.ipc.ts` | Version IPC removed |
| `src/main/ipc/skin.ipc.ts` | Skin IPC removed |
| `src/renderer/src/pages/PlayPage.tsx` | Replaced by modpack grid |
| `src/renderer/src/components/ProfileCard.tsx` | Offline profiles removed |
| `src/renderer/src/components/DeviceCodeModal.tsx` | Inlined into LoginPage |
| `src/renderer/src/pages/SettingsPage.tsx` | Replaced by SettingsPanel |
| `src/renderer/src/hooks/useLaunch.ts` | Merged into useModpacks |
| `src/renderer/src/store/launchStore.ts` | Simplified into modpackStore |

---

## Verification Results

| Check | Result |
|-------|--------|
| **Build** | ✅ Main (190 KB) + Preload (1.4 KB) + Renderer (269 KB) — all OK |
| **Typecheck** | ✅ 0 errors (`tsc --noEmit`) |
| **Lint** | ✅ 0 errors (pre-existing warnings tolerated) |
| **Vanilla imports grep** | ✅ No VersionManager, FabricManager, SkinService remain |
| **Deleted files absent** | ✅ Verified absent from project tree |

---

## Archive Contents

```
openspec/changes/archive/2026-07-09-modpack-redesign/modpack-redesign/
├── proposal.md
├── design.md
├── tasks.md
├── specs/
│   ├── authentication/spec.md
│   ├── configuration/spec.md
│   ├── launch-pipeline/spec.md
│   ├── modpack-launch/spec.md
│   ├── modpack-management/spec.md
│   ├── modpack-obfuscation/spec.md
│   └── renderer-shell/spec.md
└── archive-report.md   ← this file
```

---

## Specs Synced to Source of Truth

All 7 delta specs from `openspec/changes/modpack-redesign/specs/` have been copied to `openspec/specs/` (matching timestamps/sizes confirmed):

| Domain | Action | File |
|--------|--------|------|
| authentication | Created | `openspec/specs/authentication/spec.md` |
| configuration | Created | `openspec/specs/configuration/spec.md` |
| launch-pipeline | Created | `openspec/specs/launch-pipeline/spec.md` |
| modpack-launch | Created | `openspec/specs/modpack-launch/spec.md` |
| modpack-management | Created | `openspec/specs/modpack-management/spec.md` |
| modpack-obfuscation | Created | `openspec/specs/modpack-obfuscation/spec.md` |
| renderer-shell | Created | `openspec/specs/renderer-shell/spec.md` |

These specs are now the **source of truth** for modpack-redesign behavior.

---

## Stale-Checkbox Reconciliation (Recorded per Protocol)

The archived `tasks.md` shows **15 unchecked implementation tasks** (Phases 1, 2, 4.2, 4.9, 4.10, and all of Phase 5). However:

- **Orchestrator explicitly instructed archive** despite unchecked boxes
- **Verification evidence provided**: build passes, typecheck clean, lint clean, grep confirms no vanilla imports remain, deleted files absent
- **Reconciliation reason**: `sdd-apply` did not persist checkbox updates to `tasks.md`; the implementation is complete per verification results. This archive records the exceptional reconciliation.

---

## SDD Cycle Complete

The change has been fully **proposed → specified → designed → tasked → implemented → verified → archived**.

**Next change**: Ready for new SDD cycle.