import { ipcMain } from 'electron'
import { LIBRARIES_VERIFY } from '../../shared/ipcChannels'
import { verifyLibraries } from '../services/LibraryVerifier'

let currentLaunchMcVersion: string | null = null
let currentLaunchModpackDir: string | null = null
let isLaunchActive = false

/**
 * Set the current launch context for the launch guard and library verification.
 * Called by launchModpack() when starting and completing a launch.
 */
export function setLaunchContext(
  mcVersion: string | null,
  active: boolean,
  modpackDir?: string | null
): void {
  currentLaunchMcVersion = mcVersion
  currentLaunchModpackDir = modpackDir ?? null
  isLaunchActive = active
}

export function registerLibrariesIpc(): void {
  ipcMain.handle(LIBRARIES_VERIFY, async () => {
    if (isLaunchActive) {
      throw new Error('LAUNCH_IN_PROGRESS')
    }

    const mcVersion = currentLaunchMcVersion
    if (!mcVersion) {
      // No modpack has been launched yet — nothing to verify
      return { verified: 0, redownloaded: 0, failed: 0 }
    }

    return await verifyLibraries(mcVersion, currentLaunchModpackDir ?? undefined, (line) => {
      console.log(line)
    })
  })
}
