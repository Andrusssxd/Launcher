declare module 'discord-rpc' {
  import { EventEmitter } from 'events'

  export class Client extends EventEmitter {
    constructor(options: { transport: string })
    login(options: { clientId: string }): Promise<void>
    setActivity(activity: Activity): Promise<void>
    clearActivity(): Promise<void>
    destroy(): Promise<void>
    on(event: 'ready', listener: () => void): this
    on(event: 'connected', listener: () => void): this
    on(event: 'disconnected', listener: () => void): this
  }

  export interface Activity {
    details?: string
    state?: string
    startTimestamp?: number
    endTimestamp?: number
    largeImageKey?: string
    largeImageText?: string
    smallImageKey?: string
    smallImageText?: string
    partyId?: string
    partySize?: number
    partyMax?: number
    matchSecret?: string
    joinSecret?: string
    spectateSecret?: string
    instance?: boolean
    buttons?: Array<{ label: string; url: string }>
  }
}
