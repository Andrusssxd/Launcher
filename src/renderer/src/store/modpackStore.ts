import { create } from 'zustand'
import type { ModpackEntry, ModpackMeta, ModpackUpdateInfo, ObfuscationProgress } from '../../../shared/types'

interface ModpackStore {
  modpacks: ModpackEntry[]
  launchStatus: Record<string, { state: string; progress?: ObfuscationProgress }>
  availableUpdates: Record<string, ModpackUpdateInfo>
  checkingUpdates: boolean
  setModpacks: (modpacks: ModpackEntry[]) => void
  updateModpack: (id: string, update: Partial<ModpackEntry>) => void
  setLaunchStatus: (id: string, status: { state: string; progress?: ObfuscationProgress }) => void
  removeLaunchStatus: (id: string) => void
  setAvailableUpdates: (updates: ModpackUpdateInfo[]) => void
  clearUpdate: (id: string) => void
  setCheckingUpdates: (checking: boolean) => void
  refresh: () => Promise<void>
}

// Overrides meta.version with the update's latest version so detail views fire
// ACTUALIZAR (same trick as ModpackGrid). Returns the entry unchanged when there
// is no update or the version is already current — a stale store entry must not
// produce a bogus update button.
export function mergeUpdateIntoEntry<T extends { meta: ModpackMeta }>(
  entry: T,
  update: ModpackUpdateInfo | undefined
): T {
  if (!update || update.latestVersion === entry.meta.version) return entry
  return { ...entry, meta: { ...entry.meta, version: update.latestVersion } }
}

export const useModpackStore = create<ModpackStore>((set) => ({
  modpacks: [],
  launchStatus: {},
  availableUpdates: {},
  checkingUpdates: false,
  setModpacks: (modpacks) => set({ modpacks }),
  updateModpack: (id, update) =>
  set((state) => ({
    modpacks: state.modpacks.map((m) =>
      m.meta.id === id ? { ...m, ...update } : m
    )
  })),
  setLaunchStatus: (id, status) =>
  set((state) => ({
    launchStatus: { ...state.launchStatus, [id]: status }
  })),
  removeLaunchStatus: (id) =>
  set((state) => {
    const { [id]: _, ...rest } = state.launchStatus
    return { launchStatus: rest }
  }),
  setAvailableUpdates: (updates) =>
  set(() => {
    const map: Record<string, ModpackUpdateInfo> = {}
    for (const u of updates) {
      map[u.id] = u
    }
    return { availableUpdates: map }
  }),
  clearUpdate: (id) =>
  set((state) => {
    const { [id]: _, ...rest } = state.availableUpdates
    return { availableUpdates: rest }
  }),
  setCheckingUpdates: (checking) => set({ checkingUpdates: checking }),
  refresh: async () => {
    const modpacks = await window.api.modpack.list()
    set({ modpacks })
  }
}))
