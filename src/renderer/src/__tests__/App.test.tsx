import { describe, it, expect } from 'vitest'
import { shouldShowGameConsole } from '../App'

describe('shouldShowGameConsole (F4 overlay gate, CL-2)', () => {
  it('shows the console while playing when consoleEnabled is unset (fresh default)', () => {
    expect(shouldShowGameConsole(true, undefined)).toBe(true)
  })

  it('shows the console while playing when consoleEnabled is true', () => {
    expect(shouldShowGameConsole(true, true)).toBe(true)
  })

  it('hides the console while playing when consoleEnabled is false', () => {
    expect(shouldShowGameConsole(true, false)).toBe(false)
  })

  it('never shows the console when the game is not playing, regardless of the setting', () => {
    expect(shouldShowGameConsole(false, true)).toBe(false)
    expect(shouldShowGameConsole(false, false)).toBe(false)
  })
})
