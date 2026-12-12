import { EDleStatus, IDleState } from '../../common/WordmasterTypes'
import { raeUrl } from '../../common/Engine'
import { dleCounts, nextPendingSolution, setDleStatus } from '../db/WordRepository'

/*
    F5 (RF20): the solutions are checked one by one against the DLE (dle.rae.es), in the background and slowly, so
    that a day is never given a word the dictionary does not have.
    P5: the DLE sits behind Cloudflare and answers 403 "Just a moment..." to anything that is not a browser. That is
    UNKNOWN, never MISSING: the checker pauses, says why, and waits for the admin to start it again. The draw goes on
    with the unchecked words meanwhile (CalendarRepository.drawDay).
*/

const INTERVAL_MS = 5000            // one request every 5 s: the DLE is somebody else's, and it is not in a hurry
const TIMEOUT_MS = 15000
const USER_AGENT = 'Wordmaster (Kwirth plugin; +https://github.com/jfvilas/kwirth)'   // who asks, said plainly

export enum EDleVerdict {
    FOUND = 'found',
    NOT_FOUND = 'not-found',
    BLOCKED = 'blocked',            // a challenge or a refusal: stop asking
    UNCLEAR = 'unclear'             // an answer that says neither: this word is UNKNOWN, go on with the next
}

// What a DLE page says of a word. Pure, so that the tests feed it the pages.
export const classifyDle = (httpStatus: number, html: string): EDleVerdict => {
    if (httpStatus === 403 || httpStatus === 429 || /Just a moment\.\.\.|cf-challenge|challenge-platform/i.test(html)) return EDleVerdict.BLOCKED
    if (/no está en el Diccionario/i.test(html)) return EDleVerdict.NOT_FOUND
    if (httpStatus === 200 && /<header class="f"|c-page-header__title|Definición de /i.test(html)) return EDleVerdict.FOUND
    if (httpStatus === 404) return EDleVerdict.NOT_FOUND
    return EDleVerdict.UNCLEAR
}

export type TFetch = (url: string, init: { signal: AbortSignal, headers: Record<string, string> }) => Promise<{ status: number, text: () => Promise<string> }>

export interface IDleCheckerOptions {
    urlOf: (display: string) => string
    fetch: TFetch
    intervalMs: number
}

const defaultOptions = (): IDleCheckerOptions => ({ urlOf: raeUrl, fetch: (url, init) => fetch(url, init), intervalMs: INTERVAL_MS })

class DleChecker {
    private timer: ReturnType<typeof setTimeout> | undefined
    private lastError: string | undefined
    private options: IDleCheckerOptions = defaultOptions()

    configure = (options: Partial<IDleCheckerOptions>): void => { this.options = { ...this.options, ...options } }

    get running(): boolean { return this.timer !== undefined }

    start = (): void => {
        this.lastError = undefined
        if (!this.timer) this.schedule(0)
    }

    stop = (): void => {
        if (this.timer) clearTimeout(this.timer)
        this.timer = undefined
    }

    state = async (): Promise<IDleState> => ({ counts: await dleCounts(), running: this.running, lastError: this.lastError })

    private schedule = (ms: number): void => { this.timer = setTimeout(() => { void this.tick() }, ms) }

    // One word per tick. Ends when there is nothing pending, pauses when the DLE refuses.
    tick = async (): Promise<void> => {
        try {
            const next = await nextPendingSolution()
            if (!next) {
                this.timer = undefined
                return
            }
            const verdict = await this.ask(next.display)
            switch (verdict) {
                case EDleVerdict.FOUND:
                    await setDleStatus(next.word, EDleStatus.VERIFIED)
                    break
                case EDleVerdict.NOT_FOUND:
                    await setDleStatus(next.word, EDleStatus.MISSING)
                    break
                case EDleVerdict.UNCLEAR:
                    await setDleStatus(next.word, EDleStatus.UNKNOWN)
                    break
                case EDleVerdict.BLOCKED:
                    this.lastError = this.lastError ?? 'The DLE refuses automated requests'
                    this.timer = undefined
                    return
            }
            if (this.timer) this.schedule(this.options.intervalMs)
        }
        catch (err) {
            // The database: pause, the admin sees why.
            this.lastError = `The check stopped: ${err instanceof Error ? err.message : String(err)}`
            this.timer = undefined
        }
    }

    private ask = async (display: string): Promise<EDleVerdict> => {
        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS)
        try {
            const res = await this.options.fetch(this.options.urlOf(display), { signal: controller.signal, headers: { 'accept': 'text/html', 'user-agent': USER_AGENT } })
            const verdict = classifyDle(res.status, await res.text())
            if (verdict === EDleVerdict.BLOCKED) this.lastError = `The DLE refused the check (HTTP ${res.status}); start it again later`
            return verdict
        }
        catch (err) {
            // A network error says nothing of the word, and the next one would fail the same way: pause.
            this.lastError = `The DLE could not be reached: ${err instanceof Error ? err.message : String(err)}`
            return EDleVerdict.BLOCKED
        }
        finally {
            clearTimeout(timeout)
        }
    }
}

// One per process, across hot reloads of the back: a reload stops the old one and starts with the new code.
const KEY = Symbol.for('wordmaster.dleChecker')
type TGlobalWithChecker = typeof globalThis & { [KEY]?: DleChecker }

export const getDleChecker = (): DleChecker => {
    const g = globalThis as TGlobalWithChecker
    if (!g[KEY]) g[KEY] = new DleChecker()
    return g[KEY] as DleChecker
}

export const replaceDleChecker = (): DleChecker => {
    const g = globalThis as TGlobalWithChecker
    g[KEY]?.stop()
    g[KEY] = new DleChecker()
    return g[KEY] as DleChecker
}
