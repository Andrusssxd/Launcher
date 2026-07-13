import { useEffect, useRef } from 'react'

/**
 * Lifecycle-safe IPC event subscription hook.
 *
 * Ensures the listener is cleaned up on unmount and always uses the
 * latest handler callback without re-subscribing.
 *
 * @param subscribe - A function that registers the IPC listener and returns an unsubscribe function
 * @param handler - Callback invoked when the event fires
 * @param deps - Optional dependency array (defaults to empty — subscribe once)
 */
export function useIpcEvent<T>(
  subscribe: (callback: (data: T) => void) => () => void,
  handler: (data: T) => void,
  deps: unknown[] = []
): void {
  const handlerRef = useRef(handler)
  handlerRef.current = handler

  useEffect(() => {
    const unsubscribe = subscribe((data: T) => {
      handlerRef.current(data)
    })
    return unsubscribe
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}
