import { normalizeWord } from '../common/Engine'

/*
    The solutions, curated by how common a word is (the user, 2026-12-13): only the words people use. The frequency
    is wordfreq's (Robyn Speer, https://github.com/rspeer/wordfreq; its data under CC BY-SA 4.0), on the Zipf scale:
    log10 of the times a word appears per billion words. 3 is once per million words: cupón, yogur, timón; below it
    come the rare ones (pacho, mirza, ripio). A candidate under the threshold stays a valid guess.
*/
export const MIN_SOLUTION_ZIPF = 3

/*
    A minimal msgpack reader, enough for wordfreq's files (arrays, its header map, strings, small integers, nil and
    booleans): no dependency for a tool run once in a while. Anything else is refused.
*/
export const decodeMsgpack = (bytes: Uint8Array): unknown => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const text = new TextDecoder('utf-8')
    let at = 0
    const str = (length: number): string => {
        const value = text.decode(bytes.subarray(at, at + length))
        at += length
        return value
    }
    const read = (): unknown => {
        const type = view.getUint8(at++)
        const array = (length: number): unknown[] => Array.from({ length }, read)
        const map = (length: number): Record<string, unknown> => {
            const value: Record<string, unknown> = {}
            for (let i = 0; i < length; i++) value[String(read())] = read()
            return value
        }
        if (type <= 0x7f) return type
        if (type >= 0x80 && type <= 0x8f) return map(type & 0x0f)
        if (type >= 0x90 && type <= 0x9f) return array(type & 0x0f)
        if (type >= 0xa0 && type <= 0xbf) return str(type & 0x1f)
        let length: number
        switch (type) {
            case 0xc0: return null
            case 0xc2: return false
            case 0xc3: return true
            case 0xcc: return view.getUint8(at++)
            case 0xcd: length = view.getUint16(at); at += 2; return length
            case 0xce: length = view.getUint32(at); at += 4; return length
            case 0xd9: length = view.getUint8(at); at += 1; return str(length)
            case 0xda: length = view.getUint16(at); at += 2; return str(length)
            case 0xdb: length = view.getUint32(at); at += 4; return str(length)
            case 0xdc: length = view.getUint16(at); at += 2; return array(length)
            case 0xdd: length = view.getUint32(at); at += 4; return array(length)
            case 0xde: length = view.getUint16(at); at += 2; return map(length)
            default: throw new Error(`msgpack type 0x${type.toString(16)} is not supported`)
        }
    }
    return read()
}

/*
    wordfreq's 'cBpack' file, once decoded (msgpack): a header, then a list of words per bucket; bucket i holds the
    words of frequency 10^(-i/100), so i/100 below the 9 of the Zipf scale.
*/
export const zipfTable = (buckets: unknown[]): Map<string, number> => {
    const zipf = new Map<string, number>()
    buckets.forEach((bucket, i) => {
        if (!Array.isArray(bucket)) return
        for (const word of bucket) if (typeof word === 'string' && !zipf.has(word)) zipf.set(word, 9 - i / 100)
    })
    return zipf
}

// The candidates as written (lowercase, accents included): [the common ones, the rest], each sorted by its word.
export const curateSolutions = (candidates: string[], zipf: Map<string, number>, minZipf: number = MIN_SOLUTION_ZIPF): [string[], string[]] => {
    const sorted = (list: string[]): string[] => list
        .map(display => [normalizeWord(display) ?? display, display])
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([, display]) => display)
    const common = candidates.filter(display => (zipf.get(display) ?? 0) >= minZipf)
    const rare = candidates.filter(display => (zipf.get(display) ?? 0) < minZipf)
    return [sorted(common), sorted(rare)]
}
