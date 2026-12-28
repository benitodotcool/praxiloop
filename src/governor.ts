/**
 * Lowers the number of videos playing while the page drops frames, and raises it back once it is smooth. The pace of
 * the display is learnt from its quickest frames, so 60 and 120 Hz screens are judged alike.
 */
export function createGovernor() {
  const samples: number[] = []
  let interval = 1000 / 60
  let cap = Infinity
  let at = 0
  let frames = 0
  let slow = 0
  let smoothFor = 0

  return {
    get cap() {
      return cap
    },
    /** Call it once per frame with its duration and the number of videos playing out of `total`. */
    frame(dt: number, now: number, playing: number, total: number) {
      samples.push(dt)
      if (samples.length > 600) samples.shift()
      frames++
      if (dt > interval * 1.5) slow++
      if (now - at < 1000) return
      if (samples.length >= 30)
        interval = [...samples].sort((a, b) => a - b)[Math.floor(samples.length * 0.2)] ?? interval
      if (slow / frames > 1 / 12) {
        cap = Math.max(2, Math.min(cap, playing) - 2)
        smoothFor = 0
      } else if ((smoothFor += Math.min(now - at, 2000)) >= 3000 && cap < Infinity) {
        cap = cap + 1 > total ? Infinity : cap + 1
        smoothFor = 0
      }
      at = now
      frames = slow = 0
    },
    /** Forgets the current second: the page was hidden. */
    reset(now: number) {
      at = now
      frames = slow = 0
    },
  }
}
