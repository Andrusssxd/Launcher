import { execSync } from 'child_process'
import { existsSync, writeFileSync, mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

// ─── Koffi (native Win32) — try to load, fall back to PowerShell ─────────

let koffiAvailable = false
let koffi: any = null
let user32: any = null
let shell32: any = null
let extractIconExW: any = null
let sendMessageW: any = null
let setWindowTextW: any = null
let setClassLongPtrW: any = null
let enumWindows: any = null
let getWindowThreadProcessId: any = null
let getWindowTextW: any = null
let isWindowVisible: any = null

try {
  koffi = require('koffi')
  koffi.alias('DWORD', 'unsigned long')
  const HANDLE = koffi.pointer('HANDLE', koffi.opaque())
  koffi.alias('HWND', HANDLE)
  koffi.alias('HICON', HANDLE)
  koffi.proto('bool __stdcall EnumWindowsProc(HWND hwnd, long lParam)')

  user32 = koffi.load('user32.dll')
  shell32 = koffi.load('shell32.dll')

  enumWindows = user32.func('bool __stdcall EnumWindows(EnumWindowsProc *lpEnumFunc, long lParam)')
  getWindowThreadProcessId = user32.func('DWORD __stdcall GetWindowThreadProcessId(HWND hWnd, _Out_ DWORD *lpdwProcessId)')
  getWindowTextW = user32.func('int __stdcall GetWindowTextW(HWND hWnd, _Out_ char16_t *lpString, int nMaxCount)')
  isWindowVisible = user32.func('bool __stdcall IsWindowVisible(HWND hWnd)')
  sendMessageW = user32.func('long __stdcall SendMessageW(HWND hWnd, unsigned int msg, unsigned long long wParam, long long lParam)')
  setWindowTextW = user32.func('bool __stdcall SetWindowTextW(HWND hWnd, const char16_t *lpString)')
  setClassLongPtrW = user32.func('long long __stdcall SetClassLongPtrW(HWND hWnd, int nIndex, long long dwNewLong)')
  extractIconExW = shell32.func('unsigned int __stdcall ExtractIconExW(const char16_t *lpszFile, int nIconIndex, _Out_ HICON *phiconLarge, _Out_ HICON *phiconSmall, unsigned int nIcons)')

  koffiAvailable = true
  console.log('[GameWindow] Loaded koffi native bindings')
} catch (err) {
  console.warn('[GameWindow] koffi not available, using PowerShell fallback:', err)
}

// ─── Constants ───────────────────────────────────────────

const WM_SETICON = 0x0080
const ICON_SMALL = 0
const ICON_BIG = 1
const GCLP_HICON = -14
const GCLP_HICONSM = -34

// ─── PowerShell Fallback ─────────────────────────────────

const PS_SCRIPT = `
param([int]$Pid, [string]$Title, [int]$TimeoutMs = 30000)
Add-Type -Name W32 -Namespace N -MemberDefinition @'
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool SetWindowTextW(IntPtr hWnd, string lpString);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
'@ -ErrorAction Stop
$start = [Environment]::TickCount
while (([Environment]::TickCount - $start) -lt $TimeoutMs) {
  $found = [IntPtr]::Zero
  [N.W32]::EnumWindows({ param($h,$l); $p=0u; [N.W32]::GetWindowThreadProcessId($h,[ref]$p); if($p -eq $args[0] -and [N.W32]::IsWindowVisible($h)){$found=$h}; $true }, [IntPtr]::Zero)
  if ($found -ne [IntPtr]::Zero) { [N.W32]::SetWindowTextW($found, $Title); exit 0 }
  Start-Sleep -Milliseconds 500
}
exit 2
`

function getPsScriptPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'gw-'))
  const path = join(dir, 'set-title.ps1')
  writeFileSync(path, PS_SCRIPT)
  return path
}

let psScriptPath: string | null = null

async function setTitleViaPowerShell(pid: number, title: string, timeoutMs: number): Promise<void> {
  try {
    if (!psScriptPath) psScriptPath = getPsScriptPath()
    execSync(
      `powershell -ExecutionPolicy Bypass -NoProfile -File "${psScriptPath}" -Pid ${pid} -Title "${title}" -TimeoutMs ${timeoutMs}`,
      { timeout: timeoutMs + 10000, windowsHide: true }
    )
    console.log(`[GameWindow] PowerShell: Set title "${title}"`)
  } catch (err) {
    console.warn('[GameWindow] PowerShell fallback failed:', err)
  }
}

// ─── Window Finder (koffi) ───────────────────────────────

function findGameHwnd(targetPid: number): any | null {
  const candidates: { hwnd: any; title: string }[] = []

  const cb = koffi.register(
    (hwnd: any, _lParam: number): boolean => {
      const pidBuf = Buffer.alloc(4)
      getWindowThreadProcessId(hwnd, pidBuf)
      const windowPid = pidBuf.readUInt32LE(0)
      if (windowPid === targetPid && isWindowVisible(hwnd)) {
        const titleBuf = Buffer.alloc(512)
        getWindowTextW(hwnd, titleBuf, 256)
        candidates.push({ hwnd, title: titleBuf.toString('utf16le').replace(/\0/g, '') })
      }
      return true
    },
    'EnumWindowsProc *'
  )

  enumWindows(cb, 0)
  koffi.unregister(cb)

  if (candidates.length === 0) return null
  const glfw = candidates.find((c) => c.title.toLowerCase().includes('minecraft')) || candidates[candidates.length - 1]

  console.log(`[GameWindow] Found ${candidates.length} window(s) for PID ${targetPid}:`,
    candidates.map((c) => `"${c.title}"`))

  return glfw.hwnd
}

// ─── Icon Setter (koffi) ─────────────────────────────────

function setWindowIcon(hwnd: any, iconPath: string): boolean {
  const largePtr: any[] = [null]; const smallPtr: any[] = [null]
  const iconCount = extractIconExW(iconPath, 0, largePtr, smallPtr, 1)
  if (iconCount === 0) { console.warn(`[GameWindow] ExtractIconExW returned 0: ${iconPath}`); return false }
  if (largePtr[0]) { sendMessageW(hwnd, WM_SETICON, ICON_BIG, largePtr[0] as unknown as number); setClassLongPtrW(hwnd, GCLP_HICON, largePtr[0] as unknown as number) }
  if (smallPtr[0]) { sendMessageW(hwnd, WM_SETICON, ICON_SMALL, smallPtr[0] as unknown as number); setClassLongPtrW(hwnd, GCLP_HICONSM, smallPtr[0] as unknown as number) }
  return true
}

// ─── Public API ──────────────────────────────────────────

/**
 * Poll for the game window, then set its icon and title.
 * Uses koffi (native Win32) when available, falls back to PowerShell.
 */
export async function applyGameWindowProperties(
  pid: number,
  title: string,
  iconPath: string,
  timeoutMs = 30000
): Promise<void> {
  console.log(`[GameWindow] Starting — PID=${pid}, title="${title}", icon=${iconPath}`)

  const iconExists = existsSync(iconPath)
  if (!iconExists) console.warn(`[GameWindow] Icon NOT found: ${iconPath}`)

  if (koffiAvailable) {
    console.log('[GameWindow] Using koffi native Win32')
    const start = Date.now()
    while (Date.now() - start < timeoutMs) {
      const hwnd = findGameHwnd(pid)
      if (hwnd) {
        if (iconExists) setWindowIcon(hwnd, iconPath)
        setWindowTextW(hwnd, title)
        console.log(`[GameWindow] Set title "${title}"`)

        setTimeout(() => {
          const hwnd2 = findGameHwnd(pid)
          if (hwnd2) {
            if (iconExists) setWindowIcon(hwnd2, iconPath)
            setWindowTextW(hwnd2, title)
            console.log(`[GameWindow] Retry: "${title}"`)
          }
        }, 2000)
        setTimeout(() => {
          const hwnd3 = findGameHwnd(pid)
          if (hwnd3) {
            if (iconExists) setWindowIcon(hwnd3, iconPath)
            setWindowTextW(hwnd3, title)
            console.log(`[GameWindow] Retry 2: "${title}"`)
          }
        }, 5000)
        return
      }
      await new Promise((r) => setTimeout(r, 500))
    }
    console.warn(`[GameWindow] Timed out waiting for PID ${pid}`)
  } else {
    console.log('[GameWindow] PowerShell fallback')
    await setTitleViaPowerShell(pid, title, timeoutMs)
  }
}
