/** framePacer returns a predicate that decides whether a display refresh should
 * draw. It draws every nth refresh for a whole n, so frames stay evenly spaced on
 * 60, 90, 120 and 144 Hz displays; a fixed millisecond gate instead alternates
 * between short and long gaps. targetInterval is the longest desired gap between
 * drawn frames in milliseconds. A display slower than the target always draws. */
export function framePacer(targetInterval: number) {
  let refresh = targetInterval
  let last = 0
  let waited = 0
  return (now: number): boolean => {
    const delta = now - last
    last = now
    // Ignore gaps from suspension. Ease toward the real refresh interval, so one
    // early or late callback cannot change the divisor.
    if (delta > 1 && delta < 100) refresh += (delta - refresh) * 0.1
    waited++
    // The tolerance absorbs timestamp jitter without dropping below the target.
    if (waited < Math.floor(targetInterval / refresh + 0.2)) return false
    waited = 0
    return true
  }
}
