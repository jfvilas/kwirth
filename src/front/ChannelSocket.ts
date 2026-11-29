/*
    The remote browser's screen (D33) needs a socket for its VNC: noVNC takes anything that looks like one (a
    WebSocket, an RTCDataChannel) — these properties, these methods. This one is carried by KubernetesXP's own channel:
    what noVNC sends goes to the back as BROWSER_INPUT, in base64, and what the pod sends comes back as BROWSER_DATA.
    The browser never opens a connection of its own to the pod.
*/

// noVNC's own spellings (an RTCDataChannel's states)
type TChannelState = 'connecting' | 'open' | 'closing' | 'closed'

// bytes ⇄ base64, in pieces small enough for String.fromCharCode's arguments
export const bytesToBase64 = (bytes: Uint8Array): string => {
    let text = ''
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(text)
}

export const base64ToBytes = (base64: string): Uint8Array => {
    const text = atob(base64)
    const bytes = new Uint8Array(text.length)
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
    return bytes
}

export class ChannelSocket {
    // what noVNC checks for, and sets
    binaryType = 'arraybuffer'
    protocol = ''
    /*
        Open from the start: noVNC attaches it later (in a timeout) and, finding it open, starts at once; the pod's
        first bytes (its greeting) may come before that, and wait in 'early' until noVNC listens.
    */
    readyState: TChannelState = 'open'
    onopen: (() => void) | null = null
    onclose: ((event: { code: number; reason: string; wasClean: boolean }) => void) | null = null
    onerror: ((event: unknown) => void) | null = null
    private listener: ((event: { data: ArrayBuffer }) => void) | null = null
    private early: Uint8Array[] = []

    constructor(private readonly output: (vnc: string) => void, private readonly closing: () => void) {}

    get onmessage(): ((event: { data: ArrayBuffer }) => void) | null {
        return this.listener
    }

    set onmessage(listener: ((event: { data: ArrayBuffer }) => void) | null) {
        this.listener = listener
        if (!listener) return
        const early = this.early
        this.early = []
        for (const bytes of early) listener({ data: bytes.buffer as ArrayBuffer })
    }

    send(data: ArrayBuffer | Uint8Array): void {
        if (this.readyState !== 'open') return
        this.output(bytesToBase64(data instanceof Uint8Array ? data : new Uint8Array(data)))
    }

    // noVNC is done with it: the stream is closed at the back
    close(): void {
        if (this.readyState === 'closed') return
        this.readyState = 'closed'
        this.closing()
        this.onclose?.({ code: 1000, reason: '', wasClean: true })
    }

    // ─── what the channel tells it ────────────────────────────────────────────────────────────────

    received(vnc: string): void {
        if (this.readyState !== 'open') return
        const bytes = base64ToBytes(vnc)
        if (this.listener) this.listener({ data: bytes.buffer as ArrayBuffer })
        else this.early.push(bytes)
    }

    // the stream ended at the back (the pod went, the connection broke)
    ended(reason = ''): void {
        if (this.readyState === 'closed') return
        this.readyState = 'closed'
        this.onclose?.({ code: 1006, reason, wasClean: false })
    }
}
