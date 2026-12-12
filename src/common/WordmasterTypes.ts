import { IExtensionScope } from '@kwirthmagnify/kwirth-common'

/*
    Wordmaster's shared contract: the back, the public mobile SPA (src/public), the Kwirth console (src/front) and the
    tests all read it from here. Types validated on 2026-12-12 (docs/plan/PLAN.md, "Tipos nuevos de F0–F2").
*/

export const WORD_LENGTH = 5
export const MAX_ATTEMPTS = 6

// The channel's own router, mounted by the core with no authentication at <root>/channel/wordmaster (PRD D7).
export const WORDMASTER_ROUTER_ALIAS = 'wordmaster'
export const API_V1 = '/api/v1'

// What one letter of a guess is worth (PRD §5).
export enum EHint {
    CORRECT = 'correct',
    PRESENT = 'present',
    ABSENT = 'absent'
}

// Why a guess is not taken. A rejected guess does not use an attempt (RF4).
export enum EGuessRejection {
    LENGTH = 'length',
    ALPHABET = 'alphabet',
    NOT_A_WORD = 'not-a-word'
}

// The public API's errors: the body of every 4xx/5xx it answers.
export enum EApiError {
    BAD_REQUEST = 'bad-request',        // 400
    FORBIDDEN = 'forbidden',            // 403: the solution of today or of the future (RF12)
    NOT_FOUND = 'not-found',            // 404
    DAY_OVER = 'day-over',              // 409: a guess for a day that is no longer today
    RATE_LIMITED = 'rate-limited',      // 429
    DISABLED = 'disabled',              // 503: the public game is switched off (RF18)
    NOT_READY = 'not-ready'             // 503: no word can be given to the day (no solutions, or no database)
}

export interface IApiErrorBody {
    error: EApiError
    message: string
}

// GET /api/v1/today (RF10). Never the word.
export interface IToday {
    date: string                    // YYYY-MM-DD, in the configured time zone
    number: number                  // game #, counted from the start date
    length: number
    maxAttempts: number
}

/*
    POST /api/v1/guess (RF11). The back keeps no games (D6): the browser sends EVERY guess of its game, the new one
    last, and the back replays them. That is how it knows whether this is the 6th or the game was already won,
    without a session. 'date' ties the game to its day: once it is no longer today, 409 DAY_OVER.
*/
export interface IGuessRequest {
    date: string
    guesses: string[]
}

export interface IGuessResponse {
    accepted: boolean
    rejection?: EGuessRejection     // accepted = false
    hints?: EHint[]                 // of the last guess, when accepted
    over: boolean                   // won, or the last attempt used
    won: boolean
    solution?: IRevealedWord        // only when over (D4)
}

// A solution that may be shown: at the end of a game, or of a day already past (RF12).
export interface IRevealedWord {
    date: string
    number: number
    word: string                    // normalized (D3)
    display: string                 // as written, accents included (D15)
    raeUrl: string
}

// The settings (RF18): one row in Postgres.
export interface IWordmasterSettings {
    timeZone: string                // IANA
    startDate: string               // YYYY-MM-DD of game #1
    pageTitle: string
    publicEnabled: boolean
    rateLimitPerMinute: number      // per client IP (RF14)
}

// A dictionary word (RF15). F5 adds the state of its DLE check.
export interface IWordmasterWord {
    word: string
    display: string
    isSolution: boolean
}

// One day of the calendar (RF16, D5).
export interface ICalendarDay {
    date: string
    number: number
    word: string
    display: string
    pinned: boolean                 // set by an admin, not drawn
}

// The anonymous counters of one day (RF17, D6).
export interface IDailyStats {
    date: string
    started: number                 // first guess accepted
    finished: number                // won, or the last attempt used
    won: number
    distribution: number[]          // [i] = games won in i+1 attempts; MAX_ATTEMPTS long
}

// The console's scopes, as IRIA Demo's: VIEW looks, ADMIN changes. Kwirth's global 'admin' is above both.
export enum EWordmasterScope {
    VIEW = 'wordmaster$view',
    ADMIN = 'wordmaster$admin'
}

export const WORDMASTER_SCOPES: IExtensionScope[] = [
    { scope: EWordmasterScope.VIEW, label: 'Wordmaster · View', description: 'See the dictionary, the calendar and the statistics' },
    { scope: EWordmasterScope.ADMIN, label: 'Wordmaster · Admin', description: 'Change the dictionary, the calendar and the settings' }
]

export const DEFAULT_TIME_ZONE = 'Europe/Madrid'
export const DEFAULT_PAGE_TITLE = 'Wordmaster'
export const DEFAULT_RATE_LIMIT_PER_MINUTE = 60

// The channel's instance carries nothing yet: the console's commands arrive in F4.
export interface IWordmasterInstanceConfig {
}
