/*
    RF14: a fixed one-minute window per client, in memory. It is a fence against a script hammering the API, not an
    exact meter: each Kwirth replica counts on its own, and a restart forgets.
*/

const WINDOW_MS = 60_000
// Forgotten clients are swept once in a while, so that the map does not grow with every IP that ever came.
const SWEEP_EVERY = 1000

export const createRateLimiter = (limitPerMinute: () => number): ((client: string, now?: number) => boolean) => {
    const windows = new Map<string, { start: number, count: number }>()
    let calls = 0
    return (client: string, now: number = Date.now()): boolean => {
        if (++calls % SWEEP_EVERY === 0) {
            for (const [key, w] of windows) if (now - w.start >= WINDOW_MS) windows.delete(key)
        }
        const current = windows.get(client)
        if (!current || now - current.start >= WINDOW_MS) {
            windows.set(client, { start: now, count: 1 })
            return true
        }
        current.count++
        return current.count <= limitPerMinute()
    }
}
