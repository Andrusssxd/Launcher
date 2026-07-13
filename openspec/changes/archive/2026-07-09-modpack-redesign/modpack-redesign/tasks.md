# Tasks: modpack-redesign — Convert vanilla launcher to modpack-only

## Review Workload Forecast

| Field | Value |
|-------|-------|
| Estimated changed lines | ~3600 |
| 400-line budget risk | High |
| Chained PRs recommended | Yes |
| Suggested split | 3 PRs (Foundation → Main Process → Renderer) |
| Delivery strategy | ask-on-risk |
| Chain strategy | pending |

Decision needed before apply: Yes
Chained PRs recommended: Yes
Chain strategy: pending
400-line budget risk: High

### Suggested Work Units

| Unit | Goal | Likely PR | Notes |
|------|------|-----------|-------|
| 1 | Foundation + deletions | PR 1 | types, errors, ipcChannels, crypto, delete serivces/components |
| 2 | Main process services | PR 2 | ModpackManager, ObfuscationService, modpack IPC, simplify services |
| 3 | Renderer overhaul | PR 3 | new/simplified components, stores, hooks |

## Phase 1: Foundation — Types, Errors, Config, Crypto

- [ ] 1.1 Update `types.ts`: add ModpackMeta, ModpackStatus, LaunchState; remove VersionManifest, FabricLoader, SkinData
- [ ] 1.2 Update `ipcChannels.ts`: add modpack:* channels, remove version:*, skin:*
- [ ] 1.3 Update `errors.ts`: add MODPACK_*, OBFUSCATION_* error codes
- [ ] 1.4 Add `decryptModpack()` to `crypto.ts` (AES-256-GCM, static obfuscated key)
- [ ] 1.5 Update `configStore.ts` schema v2: add modpackIndexUrl, modpacksDir, useRamDisk; drop offlineUsername, fabricEnabled, lastVersion

## Phase 2: Delete Vanilla Infrastructure

- [ ] 2.1 Delete `services/VersionManager.ts`, `FabricManager.ts`, `SkinService.ts`
- [ ] 2.2 Delete `ipc/version.ipc.ts`, `ipc/skin.ipc.ts`
- [ ] 2.3 Delete `components/PlayPage.tsx`, `ProfileCard.tsx`, `DeviceCodeModal.tsx`

## Phase 3: Main Process — New Services & Simplification

- [x] 3.1 Create `services/ModpackManager.ts`: listModpacks, installModpack, deleteModpack, getModpack
- [x] 3.2 Create `services/ObfuscationService.ts`: 7-layer pipeline (HTTPS→AES→hash-rename→ZipSlip→RAMdisk→classpath→cleanup)
- [x] 3.3 Create `ipc/modpack.ipc.ts`: handlers for modpack list/install/delete + progress/error events
- [x] 3.4 Simplify `AuthService.ts`: removed offline mode, skin fetch; MS OAuth only
- [x] 3.5 Simplify `LaunchPipeline.ts`: rewrote for modpack-only — buildClasspath, extractNatives, launchModpack
- [x] 3.6 Simplify `auth.ipc.ts`: removed offline login handler
- [x] 3.7 Simplify `launch.ipc.ts`: uses ModpackManager + LaunchPipeline for modpack launch
- [x] 3.8 Update `ipc/index.ts`: added registerModpackIpc
- [x] 3.9 Update `preload/index.ts`: add modpack API methods, remove version/skin APIs (slice 3)

## Phase 4: Renderer — New UI and Simplified Stores

- [x] 4.1 Create `store/modpackStore.ts` (Zustand): modpacks, statuses, loading, error
- [ ] 4.2 Create `hooks/useModpacks.ts`: fetch list, download, install, uninstall, cancel
- [x] 4.3 Create `components/ModpackCard.tsx`: status-aware card with actions
- [x] 4.4 Create `components/ModpackGrid.tsx`: responsive grid of ModpackCards (replaces ModpackListPage)
- [x] 4.5 Simplify `App.tsx`: replace tabs with login → modpack grid flow (state machine)
- [x] 4.6 Simplify `LoginPage.tsx`: remove offline toggle, device code inline; Microsoft-only
- [x] 4.7 Create `components/SettingsPanel.tsx`: modpack-focused settings (replaces old SettingsPage)
- [x] 4.8 Simplify `useAuth.ts`: removed offline/skin references (not imported by new App)
- [ ] 4.9 Remove `useLaunch.ts` — merge into useModpacks
- [ ] 4.10 Simplify `authStore.ts`, `launchStore.ts`, `uiStore.ts`

## Phase 5: Verification

- [ ] 5.1 Grep for vanilla imports: no VersionManager, FabricManager, SkinService remain
- [ ] 5.2 Verify deleted files absent from project tree
- [ ] 5.3 Run `npm run lint && npm run typecheck && npm run build`
- [ ] 5.4 Manual: login → grid → install → launch cycle
