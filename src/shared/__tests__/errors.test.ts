import { describe, it, expect } from 'vitest'
import { AppError, ErrorCode } from '../errors'

describe('AppError', () => {
  it('creates an error with the correct name and message', () => {
    const err = new AppError(ErrorCode.UNKNOWN, 'Something went wrong', false)

    expect(err).toBeInstanceOf(Error)
    expect(err.name).toBe('AppError')
    expect(err.message).toBe('Something went wrong')
    expect(err.code).toBe(ErrorCode.UNKNOWN)
    expect(err.recoverable).toBe(false)
  })

  it('serializes to a JSON-safe object', () => {
    const err = new AppError(
      ErrorCode.AUTH_TOKEN_REFRESH_FAILED,
      'Token expired',
      true,
      { statusCode: 401 }
    )

    const json = err.toJSON()

    expect(json).toEqual({
      code: 'AUTH_TOKEN_REFRESH_FAILED',
      userMessage: 'Token expired',
      recoverable: true,
      details: { statusCode: 401 },
    })
  })

  it('round-trips through JSON serialization', () => {
    const original = new AppError(
      ErrorCode.MODPACK_HASH_MISMATCH,
      'Download corrupted',
      true,
      { expected: 'abc', actual: 'def' }
    )

    const json = original.toJSON()
    const restored = AppError.fromJSON(json)

    expect(restored).toBeInstanceOf(AppError)
    expect(restored.code).toBe(original.code)
    expect(restored.userMessage).toBe(original.userMessage)
    expect(restored.recoverable).toBe(original.recoverable)
    expect(restored.details).toEqual(original.details)
  })

  it('handles undefined details', () => {
    const err = new AppError(ErrorCode.NETWORK_ERROR, 'Offline', false)
    const json = err.toJSON()

    expect(json.details).toBeUndefined()

    const restored = AppError.fromJSON(json)
    expect(restored.details).toBeUndefined()
  })

  it.each([
    { code: ErrorCode.AUTH_LOGIN_FAILED, recoverable: true },
    { code: ErrorCode.LAUNCH_CONCURRENT, recoverable: true },
    { code: ErrorCode.CONFIG_CORRUPTED, recoverable: false },
  ])('preserves code $code and recoverable=$recoverable through serialization', ({ code, recoverable }) => {
    const err = new AppError(code, 'msg', recoverable)
    const restored = AppError.fromJSON(err.toJSON())

    expect(restored.code).toBe(code)
    expect(restored.recoverable).toBe(recoverable)
  })
})
