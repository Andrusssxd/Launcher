# AGENTS.md

## Structure

```
src/
├── main/          # Electron main (Node.js)
│   ├── ipc/       # IPC handlers (1 file per domain)
│   ├── services/  # Business logic (Auth, Java, Version, Launch, Fabric, Skin, Updater)
│   ├── store/     # ConfigStore — custom JSON + AES-256-GCM (NOT electron-store)
│   └── crypto/
├── preload/
│   └── index.ts   # contextBridge API (must be named index.ts)
├── renderer/
│   └── src/
│       ├── components/  # Login, Play, Settings, LogConsole, ProgressOverlay, Toast, UpdateNotification, DeviceCode, ProfileCard
│       ├── hooks/       # useAuth, useLaunch, useConfig, useIpcEvent
│       └── store/       # Zustand: authStore, uiStore, launchStore
└── shared/         # types, errors, ipcChannels (used by both processes)
```

## Commands

```bash
npm run dev              # electron-vite dev (HMR, opens DevTools)
npm run build            # electron-vite build -> out/
npm run lint             # eslint . --ext .ts,.tsx
npm run format           # prettier --write "src/**/*.{ts,tsx,css}"
npm run typecheck        # tsc --noEmit (node + web)
npm run preview          # electron-vite preview (from out/)
```

Order: `lint -> typecheck -> build`

## Gotchas

- **Preload entry**: `src/preload/index.ts` (not `preload.ts`). electron-vite convention, and `index.ts` matches `BrowserWindow({ preload: join(__dirname, '../preload/index.js') })`.
- **Build**: `uuid` and `zod` are ESM-only. Must be in `externalizeDepsPlugin({ exclude: ['uuid', 'zod'] })` to bundle as CJS.
- **CSP**: Set via `webRequest.onHeadersReceived` in main process, NOT in `index.html` (would block Vite HMR in dev).
- **ConfigStore**: Custom implementation (replaces `electron-store` which is ESM-only). Uses `fs.readFileSync`/`writeFileSync` + AES-256-GCM.
- **Offline UUID**: Java's `UUID.nameUUIDFromBytes` — MD5 of `"OfflinePlayer:" + username` with version/variant bit-twiddling. Do NOT use `uuid.v3()`.
- **Microsoft OAuth**: `MICROSOFT_CLIENT_ID` is a placeholder (`00000000-...`). Requires Azure app registration to function.
- **Electron**: `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`. Preload → renderer communication only via `contextBridge` + `ipcRenderer.invoke`.
- **Game process lifecycle**: the game spawns DETACHED + `unref()` so closing the launcher leaves the game running; the in-app Stop button (`killProcess`/treeKill via cancel/cancelLaunch/watchdog) is the intended way to terminate it. Do NOT re-add a `before-quit`/`will-quit` treeKill of the child.
- **Console overlay**: the in-game console (GameConsole) renders only when `consoleEnabled` is on (default true, toggle in Settings). The `onLog` LAUNCH_LOG subscription and 500-line buffer stay unconditionally active — the gate covers the overlay mount only.
- **No tests, no CI**.
- **~30 pre-existing ESLint warnings** (any, console) — tolerated.
- **Format**: Prettier — no semicolons, single quotes, no trailing commas, printWidth 100.
