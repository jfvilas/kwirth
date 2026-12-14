/*
    RF14: a fixed one-minute window per client, in memory. It is a fence against a script hammering the API, not an
    exact meter: each Kwirth replica counts on its own, and a restart forgets.
*/

/*
    Who the client is. Behind an ingress or a tunnel the connection comes from the proxy, so the address of the
    socket would put every player in one window. The RIGHTMOST X-Forwarded-For entry is the one the nearest proxy
    added (the client cannot forge it; the entries to its left are the client's word); without the header, the
    socket's address.
*/
export const clientOf = (forwardedFor: string | string[] | undefined, socketAddress: string | undefined): string => {
    const header = Array.isArray(forwardedFor) ? forwardedFor.join(',') : forwardedFor
    const last = header?.split(',').map(s => s.trim()).filter(Boolean).pop()
    return last || socketAddress || 'unknown'
}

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
