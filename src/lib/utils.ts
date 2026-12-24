/** Delay for the specified number of milliseconds */
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/**
 * Wrap a Promise with a timeout guard.
 *
 * Note: the timeout only lets the caller move on; the underlying request (e.g. fetch) is not
 * actually cancelled. This is a deliberate trade-off so we don't have to touch every LCU call
 * site just to support cancellation.
 *
 * @param promise The original Promise
 * @param ms      Timeout in milliseconds
 * @param label   Identifier included in the timeout error to help locate which step stalled
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`[Timeout] ${label} did not resolve within ${ms}ms`))
    }, ms)

    promise.then(
      (value) => { clearTimeout(timer); resolve(value) },
      (error) => { clearTimeout(timer); reject(error) },
    )
  })
}
