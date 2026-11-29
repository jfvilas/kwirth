import { IPwaApp } from './TasklistSessionTypes'

/*
    An address as typed in the Web Browser or in Add or Remove Programs, made one the frame can load: trimmed, with
    https:// when it carries no scheme (what a browser's address bar does). Only http and https: anything else —
    javascript:, data:, file: — is refused (undefined), so nothing but a web page ever reaches the iframe.
*/
export const normalizeUrl = (text: string): string | undefined => {
    const trimmed = text.trim()
    if (!trimmed) return undefined
    /*
        A scheme is what comes before '://' — or one of those that never carry it (javascript:, data:...), refused
        below. 'localhost:8080/x' is a host and a port, not a scheme. Without one, https; but http for this machine
        and for bare IP addresses, which seldom have a certificate.
    */
    const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) || /^(javascript|data|file|vbscript|blob|about|mailto|ftp):/i.test(trimmed)
    const local = /^(localhost|127\.\d+\.\d+\.\d+|\d+\.\d+\.\d+\.\d+|\[[0-9a-f:]+\])(:\d+)?(\/|$)/i.test(trimmed)
    const withScheme = hasScheme ? trimmed : `${local ? 'http' : 'https'}://${trimmed}`
    try {
        const url = new URL(withScheme)
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
        if (!url.hostname) return undefined
        return url.toString()
    }
    catch {
        return undefined
    }
}

/*
    The PWAs as read back from the user's preferences: whatever is there is taken only where it is a program with an
    id, a name and an address the frame may load. A broken entry is dropped, never shown.
*/
export const pwasOf = (data: unknown): IPwaApp[] => {
    if (!Array.isArray(data)) return []
    return data.flatMap(item => {
        const p = item as Partial<IPwaApp> | null
        const url = typeof p?.url === 'string' ? normalizeUrl(p.url) : undefined
        if (!p || typeof p.id !== 'string' || !p.id || typeof p.name !== 'string' || !p.name.trim() || !url) return []
        return [{ id: p.id, name: p.name.trim(), url }]
    })
}

// The name a page goes by in a title bar: its host, without the www.
export const hostOf = (url: string): string => {
    try { return new URL(url).hostname.replace(/^www\./, '') }
    catch { return url }
}
