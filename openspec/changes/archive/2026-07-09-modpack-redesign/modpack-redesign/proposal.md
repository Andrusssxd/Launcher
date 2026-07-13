# Proposal: modpack-redesign

## Intent

Convert the vanilla Minecraft launcher into a modpack-only launcher with 7-layer obfuscation. Remove all vanilla Minecraft infrastructure (version manifest, asset downloads, library resolution, Fabric fetching) and replace with a curated modpack delivery system where each modpack is a pre-packaged ZIP containing Minecraft + mods + config + loader + modpack.json. Users log in via Microsoft OAuth only (no offline mode), then see a modpack grid, select one, and the launcher handles download → AES decrypt → hash-rename (non-.jar) → extract → launch with 7-layer obfuscation.

## Scope

### In Scope
- Remove vanilla Minecraft services: VersionManager, FabricManager, SkinService, version IPC, skin IPC, PlayPage, ProfileCard, DeviceCodeModal
- Remove offline mode from AuthService, remove skin system
- Create ModpackManager: list, install, uninstall modpacks from remote index
- Create ObfuscationService: 7-layer pipeline (HTTPS signed URL → AES-256-GCM decrypt → SHA-256 hash rename non-JAR files → Zip Slip protected extract → optional RAM disk copy → classpath launch → cleanup on exit)
- Create ModpackManager IPC handlers, modpack IPC channels
- Create renderer: ModpackListPage (post-login grid), ModpackCard, useModpacks hook, modpackStore
- Update shared types: ModpackMeta, ModpackStatus, LaunchState, LaunchConfig
- Update shared/ipcChannels.ts: add modpack channels, remove version/skin channels
- Update shared/errors.ts: add modpack/obfuscation error codes
- Simplify LaunchPipeline for modpack-only launch (no version resolution, no library resolution, no asset index)
- Simplify AuthService: remove offline mode, keep only Microsoft OAuth
- Simplify LaunchPipeline, Launch IPC, Auth IPC
- Update preload API: add modpack APIs, remove version/skin APIs
- Update renderer App.tsx: replace tabs with post-login modpack grid
- Update configStore schema for modpack config
- Add crypto.decryptModpack() for AES-256-GCM with static obfuscated key
- Modpack ZIP format with embedded modpack.json (id, name, version, mcVersion, mainClass, javaVersion, minMemory, assetsDir, icon, description)

### Out of Scope
- Offline/offline-mode authentication
- Skin system (skins, capes, profile customization)
- Vanilla version management, version manifest, asset index, library resolution
- Fabric/Forge/Quilt installer logic (modpacks include loader)
- Modpack creation/packaging tooling (external tooling)
- Modpack marketplace/catalog UI (v1 shows curated list only)
- Modpack auto-update/check-for-updates (v1: manual reinstall)
- RAM disk on Linux/macOS (Windows-only optional optimization)
- Real cryptographic security (static AES key = obfuscation, not security)
- Modpack dependency resolution, mod conflicts, version conflicts

## Capabilities

### New Capabilities
- `modpack-management`: List, install, uninstall, launch curated modpacks from remote index
- `modpack-obfuscation`: 7-layer obfuscation pipeline (HTTPS → AES-256-GCM → hash-rename → extract → RAM disk → launch → cleanup)
- `modpack-launch`: Simplified launch pipeline for pre-packaged modpacks (no version manifest, no library resolution, no asset index)

### Modified Capabilities
- `authentication`: Remove offline mode, keep only Microsoft OAuth device code flow
- `launch-pipeline`: Simplify to modpack-only (no version resolution, library resolution, asset download)
- `configuration`: New schema for modpack index URL, install directory, RAM disk preference
- `renderer-shell`: Replace tab navigation with post-login modpack grid; remove PlayPage, ProfileCard, DeviceCodeModal

## Approach

1. **Delete vanilla services**: Remove VersionManager, FabricManager, SkinService and their IPC handlers entirely
2. **Create modpack services**: ModpackManager (index fetch, download, install, uninstall, verify), ObfuscationService (7-layer pipeline with Zip Slip protection, AES-GCM decrypt, hash-rename for non-JAR files, RAM disk on Windows, cleanup on exit)
3. **Simplify launch pipeline**: LaunchPipeline reads modpack.json, builds classpath from extracted modpack dir, launches mainClass with javaVersion/minMemory
4. **Auth simplification**: AuthService keeps only Microsoft OAuth device code flow; remove offline mode, skin fetch, profile cache
5. **Renderer overhaul**: App.tsx shows login → on success shows ModpackListPage with ModpackCard grid; useModpacks hook + modpackStore for state
6. **IPC surface**: Add modpack.* channels; remove version.*, skin.* channels
7. **Types update**: Add ModpackMeta, ModpackStatus, LaunchState, LaunchConfig; remove VersionManifest, FabricVersion, Skin types
8. **Crypto**: Add decryptModpack(buffer, key) using AES-256-GCM with static key obfuscated in binary
9. **Modpack ZIP format**: Root-level modpack.json with required fields; assets/ folder for assets; mods/ for .jar mods; libraries/ for loader libs; config/ for configs

## Affected Areas

| Area | Impact | Description |
|------|--------|-------------|
| `src/main/services/VersionManager.ts` | Removed | Vanilla version manifest, asset index, library resolution |
| `src/main/services/FabricManager.ts` | Removed | Fabric version fetch, installer |
| `src/main/services/SkinService.ts` | Removed | Skin fetch, cache, upload |
| `src/main/ipc/version.ipc.ts` | Removed | Version IPC handlers |
| `src/main/ipc/skin.ipc.ts` | Removed | Skin IPC handlers |
| `src/renderer/src/components/PlayPage.tsx` | Removed | Vanilla play page |
| `src/renderer/src/components/ProfileCard.tsx` | Removed | Profile card with skin |
| `src/renderer/src/components/DeviceCodeModal.tsx` | Removed | Device code modal (replaced by auth flow) |
| `src/main/services/ModpackManager.ts` | New | Modpack index, download, install, uninstall, verify |
| `src/main/services/ObfuscationService.ts` | New | 7-layer obfuscation pipeline |
| `src/main/ipc/modpack.ipc.ts` | New | Modpack IPC handlers |
| `src/renderer/src/components/ModpackListPage.tsx` | New | Post-login modpack grid |
| `src/renderer/src/components/ModpackCard.tsx` | New | Individual modpack card |
| `src/renderer/src/hooks/useModpacks.ts` | New | Modpack data hook |
| `src/renderer/src/store/modpackStore.ts` | New | Modpack state store |
| `src/shared/types.ts` | Modified | New types, remove vanilla types |
| `src/shared/ipcChannels.ts` | Modified | Add modpack channels, remove version/skin |
| `src/shared/errors.ts` | Modified | Add modpack/obfuscation errors |
| `src/main/services/LaunchPipeline.ts` | Modified | Simplify for modpack-only |
| `src/main/services/AuthService.ts` | Modified | Remove offline mode, keep MS OAuth |
| `src/main/store/configStore.ts` | Modified | New schema for modpack config |
| `src/main/crypto/crypto.ts` | Modified | Add decryptModpack() |
| `src/main/ipc/auth.ipc.ts` | Modified | Simplify auth IPC |
| `src/main/ipc/launch.ipc.ts` | Modified | Simplify launch IPC |
| `src/preload/index.ts` | Modified | New modpack API, remove version/skin |
| `src/renderer/src/App.tsx` | Modified | Replace tabs with modpack grid |
| `src/renderer/src/hooks/*` | Modified | Replace vanilla hooks with modpack hooks |
| `src/renderer/src/store/*` | Modified | Replace vanilla stores with modpack store |

## Risks

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| Hash-rename breaks Java classpath for .jar files | High | Only hash-rename non-.jar files; keep .jar names intact for classpath |
| RAM disk requires admin on Windows, fails silently | Medium | Make RAM disk optional, fallback to temp dir, log warning |
| Static AES key = obfuscation only, not security | Medium | Document clearly; key obfuscation in binary; not a security boundary |
| Zip Slip vulnerability during extract | High | Implement strict Zip Slip protection (validate paths stay within target dir) |
| Modpack ZIP size (1-5GB) causes memory pressure | Medium | Stream download → decrypt → extract; don't hold full ZIP in memory |
| Microsoft OAuth device code flow UX friction | Low | Keep existing device code flow; it's standard for launchers |
| Modpack index URL changes break all installs | Low | Version the index URL in config; support fallback URLs |
| Java version mismatch (modpack requires Java 21, user has 17) | Medium | JavaManager detects version; launcher downloads correct Java if missing |
| Cleanup on crash/exit leaves temp dirs | Medium | Register shutdown hook + try-finally; schedule cleanup on next launch |

## Rollback Plan

1. Git revert the entire change set (single commit or revert range)
2. Restore deleted files from git history: VersionManager, FabricManager, SkinService, version/skin IPC, PlayPage, ProfileCard, DeviceCodeModal
3. Restore shared types, ipcChannels, errors to pre-change versions
4. Restore LaunchPipeline, AuthService, configStore, crypto to pre-change versions
5. Restore renderer App.tsx, hooks, stores, components to pre-change versions
6. Run `npm install` to restore any removed dependencies
7. Verify vanilla launcher starts and can launch vanilla Minecraft

## Dependencies

- Node.js crypto (built-in) for AES-256-GCM
- `adm-zip` or `yauzl` for ZIP extraction with Zip Slip protection
- Windows `imdisk` or similar for RAM disk (optional, bundled or user-installed)
- Microsoft Azure AD app registration for OAuth (existing)
- Java distribution (existing JavaManager handles this)

## Success Criteria

- [ ] Vanilla launcher code completely removed (VersionManager, FabricManager, SkinService, version/skin IPC, PlayPage, ProfileCard, DeviceCodeModal)
- [ ] ModpackManager lists modpacks from remote index JSON
- [ ] Clicking modpack: downloads ZIP → AES-256-GCM decrypts → hash-renames non-JAR files → extracts with Zip Slip protection → launches
- [ ] 7-layer obfuscation pipeline executes end-to-end (HTTPS → decrypt → rename → extract → RAM disk → launch → cleanup)
- [ ] Only Microsoft OAuth device code flow works; no offline mode
- [ ] No skin system, no profile cards, no device code modal
- [ ] Post-login shows ModpackListPage with ModpackCard grid
- [ ] LaunchPipeline reads modpack.json, builds classpath from extracted modpack, launches mainClass with javaVersion/minMemory
- [ ] Modpack ZIP with modpack.json at root installs and launches correctly
- [ ] Cleanup on exit removes temp dir, unmounts RAM disk
- [ ] Zero vanilla Minecraft code paths remain
- [ ] All IPC channels for version/skin removed; modpack channels added
- [ ] All shared types for vanilla removed; modpack types added
- [ ] Config store schema migrated; old config ignored
- [ ] Crypto module exports decryptModpack()
- [ ] All renderer hooks/stores/components updated for modpack flow