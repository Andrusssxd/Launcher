## Sistema de Microsoft Auth — cómo funciona y por qué no anda

### Qué es

Es el flujo de autenticación OAuth con Microsoft que permite loguearse con cuenta Microsoft (Minecraft Java Edition premium) en vez de modo offline. Está **completamente implementado en código** — la arquitectura está, el flujo está, la UI está, la persistencia encriptada está.

### Cómo funciona (Device Code Flow)

```
Microsoft Azure AD → Xbox Live (XBL) → XSTS → Minecraft Services → Profile
```

1. **Device Code** — POST a `login.microsoftonline.com/consumers/oauth2/v2.0/devicecode`. Azure devuelve un `user_code` que el usuario ingresa en `https://microsoft.com/link`
2. **Polling** — cada 5s el launcher pregunta si autorizó. Timeout 15min. Cuando llega el `access_token`, avanza
3. **Xbox Live** — POST a `user.auth.xboxlive.com/user/authenticate` con `RpsTicket: d={access_token}`
4. **XSTS** — POST a `xsts.auth.xboxlive.com/xsts/authorize`, sandbox RETAIL, `RelyingParty: rp://api.minecraftservices.com/`
5. **Minecraft Login** — POST a `api.minecraftservices.com/authentication/login_with_xbox` con `identityToken: XBL3.0 x={uhs};{xstsToken}`
6. **Ownership** — GET a `api.minecraftservices.com/entitlements/mcstore`, verifica `game_minecraft`
7. **Profile** — GET a `api.minecraftservices.com/minecraft/profile`, devuelve username + uuid

Los tokens se persisten en `config.json` encriptados con AES-256-GCM (clave derivada de `safeStorage` de Electron). El refresh automático corre al iniciar la app.

### Archivos clave

| Archivo | Rol |
|---------|-----|
| `src/main/services/AuthService.ts` | ORQUESTA TODO el flujo OAuth + XBL + XSTS + MC + refresh |
| `src/main/ipc/auth.ipc.ts` | Handlers IPC: login, cancel, logout, refresh, get-session |
| `src/preload/index.ts` | Bridge `contextBridge` — expone `window.api.auth.*` |
| `src/renderer/src/components/LoginPage.tsx` | UI del login: device code, spinner, errores, offline |
| `src/renderer/src/store/authStore.ts` | Zustand: máquina de estados del auth |
| `src/main/store/configStore.ts` | Persistencia de tokens encriptados |
| `src/main/crypto/crypto.ts` | AES-256-GCM + HKDF con safeStorage |
| `src/shared/types.ts` | `PremiumSession`, `AuthSession`, etc. |
| `src/shared/ipcChannels.ts` | Canales IPC tipados |
| `src/shared/errors.ts` | Códigos de error: AUTH_XBL_FAILED, AUTH_XSTS_FAILED, etc. |
| `.env` | `MICROSOFT_CLIENT_ID` — el CLIENT ID de Azure AD |

### Por qué NO funciona

**Única razón: `MICROSOFT_CLIENT_ID` es un placeholder.**

El `.env` tiene `a85a82c4-d28a-425c-8407-72f8be3facaf` — no es un client ID real de Azure AD. Eso está documentado en `AGENTS.md`:

> Microsoft OAuth: MICROSOFT_CLIENT_ID is a placeholder. Requires Azure app registration to function.

Sin un app registration válido en Azure, el Device Code request al primer paso falla con 401/400 y toda la cadena se rompe.

**Qué hay que hacer para que funcione:**

1. Ir a [portal.azure.com](https://portal.azure.com) → App registrations
2. Crear app tipo "Mobile and desktop applications" con redirect URI `https://login.live.com/ready`
3. Configurar permisos: `XboxLive.signin` (delegado) + `offline_access`
4. Habilitar auth para cuentas Microsoft (no solo organizacional)
5. Copiar el `Application (client) ID` al `.env` como `MICROSOFT_CLIENT_ID`
6. `npm run dev` y probar

**Issues menores (no bloquean, pero están):**

- No hay tests para `AuthService.ts` — solo del authStore (renderer)
- `useAuth.ts` hook existe pero `LoginPage.tsx` no lo usa (usa su propio state local)
- Variable global `currentSession` sin protección contra race conditions
- Algunos errores en español, otros en inglés (inconsistencia)

### TL;DR para Claude

Si ves un error de auth o algo que parece roto en el flujo Microsoft: **no intentes fixear el código**. El código está bien. El problema es que no hay un Client ID real de Azure. Si querés ayudar, decile al usuario que registre la app en Azure.

---

## Feedback para Claude — fixes aplicados

### Fixes aplicados basados en tu auditoría

**Fix 1 — extractNatives() solo usa classpathJars (sin scan de directorios)**

Se eliminó el scan de `modpackDir/libraries/` que reintroducía el dedup bypass. Ahora `extractNatives()` solo itera `classpathJars` y filtra por `natives-` en el nombre. Cero escaneo de directorios. Cero riesgo de version mixing.

**Fix 2 — Paths de descarga unificados**

Main loop ahora descarga a `join(managedLibsDir, 'libraries', artifact.path)`. Coincide con el search pattern. También el classifier loop y `ensureLibraryDir`.

**Fix 3 — Logging en extractNatives()**

`onLog` por cada JAR nativo procesado, errores, y conteo final.

**Fix 4 (nuevo) — Decrypt staleness check por count, no por primer archivo**

Antes:
```typescript
const firstJar = Object.keys(mapping)[0]
const alreadyDecrypted = firstJar && existsSync(join(decryptedDir, firstJar))
```
Ahora:
```typescript
const expectedCount = Object.keys(mapping).length
let actualCount = 0
try {
  const files = await readdirAsync(decryptedDir)
  actualCount = files.filter(f => f.endsWith('.jar')).length
} catch { /* dir doesn't exist */ }
const alreadyDecrypted = expectedCount > 0 && actualCount >= expectedCount
```

Si se agregan mods nuevos al modpack, `expectedCount` cambia y se re-decripta todo. El cifrado AES-256-GCM no se tocó.

### Lo que no tocamos aún (opinión tuya necesaria)

1. **Race condition singleton state** — ¿sugerís que agregue el guard de `currentProcess` al inicio de `launchModpack()`?

2. **Clonar manifest antes de mutar** — `manifest.mainClass = fabricMain` → cambiar a `manifest = { ...manifest, mainClass: fabricMain }`. ¿Lo hago?

3. **Numeración de comentarios fuera de orden** — ¿querés que renumere los comentarios del bloque LWJGL/ASM?

4. **assetIndex con assets embebidos** — ¿confirmás si el empaquetador garantiza el index embebido?

5. **¿Qué más revisar?** — ¿hay algo más que quieras que miremos?

### 🚨 El audio SIGUE sin funcionar

A pesar de todos los fixes aplicados (extractNatives con classpathJars, paths unificados, logging), el usuario reporta que **el audio sigue sin escucharse en Windows 11**. Todavía no se pudo probar el build más reciente en esa máquina (está configurando un VirtualBox), así que no sabemos si los fixes actuales lo resuelven o falta algo más.

Posibles causas que siguen abiertas:
- ¿El `-Djava.library.path` apunta al `nativesDir` correcto y ese dir tiene las DLLs?
- ¿Las DLLs de OpenAL se están extrayendo correctamente?
- ¿Fabric crashea antes de que LWJGL termine de inicializar el audio?
- ¿Windows Defender está bloqueando las DLLs extraídas a temp?

Si tenés alguna sugerencia de qué loguear o verificar para debuggear el audio específicamente, decinos.

### Sobre los mods que no cargan

Aplicamos el fix del decrypt staleness (tu punto 2). Si el usuario puede probar en Windows 11, que revise:
- `decryptedDir` count vs mapping count
- Windows Defender history (posible cuarentena)
- `crash-*.log` si hay crash
