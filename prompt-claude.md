# Contexto para Claude: OptoLauncher — Audio en Windows 11

## ¿Qué es OptoLauncher?

Launcher de Minecraft Java Edition hecho con Electron 33 + React 18 + Vite 5 + TypeScript 5.6. Estado con Zustand, tests con Vitest. `sandbox: true`, `contextIsolation: true`, solo `contextBridge` para IPC. Sin firma digital.

## Estado actual — 13 fixes

| # | Fix | Línea |
|---|-----|-------|
| 1 | `collectNativeJars()` con dual-scan: `modpackDir/libraries/` + `managedLibsDir` | ~1270 |
| 2 | Filtro por plataforma: `natives-{platformTag}` (evita DLLs de otro OS) | ~1277 |
| 3 | LWJGL download guard: `!j.includes('natives-')` no salta lwjgl-openal | ~615 |
| 4 | `extractEntryTo(nativesDir, true, true)` — extrae DLLs | ~765 |
| 5 | Fabric `.tmp` cleanup antes de `buildClasspath()` | ~896 |
| 6 | Asset index descargado de Mojang (`assetIndex.url`) | ~370 |
| 7 | `buildGameArgs()` usa `cachedAssetIndexId` real, no `mcVersion` a ciegas | ~853 |
| 8 | Asset index fallback robusto: "1.21.1" → "1.21" (sin regex roto) | ~855 |
| 9 | **Asset objects sync**: batches de 50 en paralelo, verifica hash+size, descarga de `resources.download.minecraft.net` | ~396 |
| 10 | **AssetsDir consistente**: el sync resuelve `assetsDir` con misma lógica que `buildGameArgs()` — `modpackDir/assets/` si existe, sino `%APPDATA%/.minecraft/assets/` | ~403 |
| 11 | **Atomic rename con retry**: `atomicRename()` con 5 intentos, backoff 100ms*intento, solo en win32 para EPERM/EBUSY/EACCES (Windows Defender race) | ~auto |
| 12 | **Bug de import**: `renameSync` faltaba en `import from 'fs'` | ~2 |
| 13 | **Logging por fallo**: cada object que falla loguea hash[0:8] + mensaje de error | ~445 |

## Tests & Build

| Check | Resultado |
|-------|-----------|
| **Tests** | 108 passing (12 archivos) |
| **Node typecheck** | PASS |
| **Web typecheck** | 22 errores pre-existentes (sin cambios) |
| **Lint** | 0 errores, 7 warnings pre-existentes |

## Certeza de Claude en los fixes (alta)

- **Windows 10 y 11 por igual**: ningún fix depende de una versión específica de Windows
- **Única incertidumbre**: el retry de 5 intentos puede no alcanzar en una PC con AV más lento, pero el logging lo va a mostrar
- **Próximo paso**: correr sync en Windows 10, verificar que el conteo de objects descargados cierre contra el índice. Si da 0 fallos y el conteo cierra, es la misma garantía para Windows 11

## Lo que NO se ha probado

- Ningún build con estos 13 fixes se ejecutó en Windows 11 real
- Tampoco en Windows 10 con el sync de objects activo (borrando `assets/objects/` primero)

## Plan de prueba concreto

1. Borrar `AppData/Roaming/.minecraft/assets/objects/`
2. Lanzar un modpack con el build actual
3. Ver en el log: `Assets: X verified, Y downloaded, Z failed`
4. Si Z > 0, grepear `Asset object failed` para ver qué hashes fallaron
5. Si Z = 0 y el conteo cierra contra el índice → reproducción local exitosa


### Otros archivos
| Archivo | Cambio |
|---------|--------|
| `LibraryVerifier.ts` | `getLibraryRegistry()` ahora consulta Mojang + Fabric Meta |
| `libraries.ipc.ts` | `setLaunchContext()` ahora guarda `modpackDir` para detectar Fabric |
| `SettingsPanel.tsx` | Botón "Verificar archivos" con estados idle/verifying/done |

## Testing

| Check | Resultado |
|-------|-----------|
| **Tests** | 108 passing (12 archivos) |
| **Node typecheck** | PASS |
| **Web typecheck** | 22 errores pre-existentes (sin cambios) |
| **Lint** | 0 errores, 7 warnings pre-existentes |

## Lo que NO se ha probado

- **Ningún build con asset objects sync se probó en Windows 11 real**
- El usuario puede **reproducir el bug en Windows 10** local: borrar `AppData/Roaming/.minecraft/assets/objects/` y lanzar con el launcher → si el síntoma es idéntico (música sí, SFX no), la hipótesis está confirmada
- También puede revisar `logs/latest.log` en el modpack buscando `"Unable to play empty soundEvent"`

## Pregunta para vos

Con todo esto implementado (assets objects sync incluido), **¿qué más se podría hacer o investigar?** Buscá en:

1. **Reddit** — r/Minecraft, r/feedthebeast, r/optifine — ¿usuarios reportando "music works but no sound effects"?
2. **GitHub Issues** — LWJGL, MinecraftForge, Fabric — ¿bugs conocidos?
3. **Launchers open-source** — Prism, MultiMC, ATLauncher — ¿cómo manejan ellos la sincronización de assets?
4. **Foros de Minecraft** — ¿workarounds con flags JVM? ¿Config de sonido?

Priorizá por **impacto vs esfuerzo**:
- Alto impacto, bajo esfuerzo (flags, config, cambios de 1 línea)
- Alto impacto, esfuerzo medio (features nuevas)
- Bajo impacto (nice-to-haves)

Si encontrás algo que amerite un cambio en el código o en los JVM args, decinos exactamente qué cambiar y dónde.
