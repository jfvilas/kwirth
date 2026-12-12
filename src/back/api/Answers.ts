import {
    EApiError, EGuessRejection, IApiErrorBody, IGuessResponse, IRevealedWord, IToday, IWordmasterSettings,
    MAX_ATTEMPTS, WORD_LENGTH, ICalendarDay
} from '../../common/WordmasterTypes'
import { normalizeWord, raeUrl, scoreGuess } from '../../common/Engine'
import { gameNumber, isValidDate, todayIn } from '../../common/Days'
import { ensureSchemaOnce } from '../db/Schema'
import { getSettings } from '../db/SettingsRepository'
import { drawDay, getDay } from '../db/CalendarRepository'
import { knownWords } from '../db/WordRepository'
import { recordFinished, recordStarted } from '../db/StatsRepository'

/*
    The public API's answers (RF10–RF12), apart from express so that the tests call them as they are. Each one
    returns the HTTP status and the JSON body; the router only writes them.
    🔴 D4: the day's word leaves this file only inside an IRevealedWord, and only when the game is over or the day
    is past. Nothing else here carries it.
*/

// The settings are read on every request through this short cache: a public game may take many requests a second.
const SETTINGS_TTL_MS = 10_000
let cachedSettings: IWordmasterSettings | undefined
let cachedAt = 0

export const currentSettings = async (now: Date = new Date()): Promise<IWordmasterSettings> => {
    if (!cachedSettings || now.getTime() - cachedAt > SETTINGS_TTL_MS) {
        await ensureSchemaOnce()
        cachedSettings = await getSettings(now)
        cachedAt = now.getTime()
    }
    return cachedSettings
}

// An admin saved new settings (F4) or a test changed them: the next request reads them again.
export const forgetSettings = (): void => {
    cachedSettings = undefined
    cachedAt = 0
}

const fail = (status: number, error: EApiError, message: string): { status: number, body: IApiErrorBody } =>
    ({ status, body: { error, message } })

const notReady = (): { status: number, body: IApiErrorBody } =>
    fail(503, EApiError.NOT_READY, 'There is no word for today yet: the dictionary has no solutions left')

const reveal = (day: Omit<ICalendarDay, 'number'>, settings: IWordmasterSettings): IRevealedWord => ({
    date: day.date,
    number: gameNumber(settings.startDate, day.date),
    word: day.word,
    display: day.display,
    raeUrl: raeUrl(day.display)
})

/*
    Every answer goes through here: the switch (RF18) and the database. A database that cannot be reached is a
    503 NOT_READY for the player, and the detail goes to the log, never to the page.
*/
const guarded = async <T>(log: (text: string) => void, answer: (settings: IWordmasterSettings) => Promise<{ status: number, body: T | IApiErrorBody }>, now: Date): Promise<{ status: number, body: T | IApiErrorBody }> => {
    let settings: IWordmasterSettings
    try {
        settings = await currentSettings(now)
    }
    catch (err) {
        log(`[wordmaster] cannot read the settings: ${err}`)
        return fail(503, EApiError.NOT_READY, 'Wordmaster is not ready: try again in a moment')
    }
    if (!settings.publicEnabled) return fail(503, EApiError.DISABLED, 'The game is switched off')
    try {
        return await answer(settings)
    }
    catch (err) {
        log(`[wordmaster] api failed: ${err}`)
        return fail(503, EApiError.NOT_READY, 'Wordmaster is not ready: try again in a moment')
    }
}

// GET /api/v1/today
export const answerToday = (log: (text: string) => void, now: Date = new Date()) =>
    guarded<IToday>(log, async (settings) => {
        const date = todayIn(settings.timeZone, now)
        // The day gets its word on its first visit (D5): without one there is no game to offer.
        if (!(await drawDay(date))) return notReady()
        return { status: 200, body: { date, number: gameNumber(settings.startDate, date), length: WORD_LENGTH, maxAttempts: MAX_ATTEMPTS } }
    }, now)

// Whether a body is an IGuessRequest; what is wrong with it otherwise.
const guessRequestProblem = (body: unknown): string | undefined => {
    if (typeof body !== 'object' || body === null) return 'The body must be a JSON object with "date" and "guesses"'
    const { date, guesses } = body as Record<string, unknown>
    if (typeof date !== 'string' || !isValidDate(date)) return '"date" must be a date (YYYY-MM-DD)'
    if (!Array.isArray(guesses) || guesses.some(g => typeof g !== 'string')) return '"guesses" must be a list of words'
    if (guesses.length < 1 || guesses.length > MAX_ATTEMPTS) return `"guesses" must have between 1 and ${MAX_ATTEMPTS} words`
    return undefined
}

/*
    POST /api/v1/guess. The browser sends every guess of its game, the new one last (IGuessRequest). The earlier
    ones were accepted before, so they must still be words and none of them the solution: a game already over
    takes no more guesses. Only the last one may be rejected, and a rejection uses no attempt (RF4).
*/
export const answerGuess = (log: (text: string) => void, body: unknown, now: Date = new Date()) =>
    guarded<IGuessResponse>(log, async (settings) => {
        const problem = guessRequestProblem(body)
        if (problem) return fail(400, EApiError.BAD_REQUEST, problem)
        const { date, guesses } = body as { date: string, guesses: string[] }

        const today = todayIn(settings.timeZone, now)
        if (date !== today) return fail(409, EApiError.DAY_OVER, `That game was for ${date}; today is ${today}`)
        const day = await drawDay(today)
        if (!day) return notReady()

        const normalized = guesses.map(normalizeWord)
        const earlier = normalized.slice(0, -1)
        const known = await knownWords(normalized.filter((w): w is string => w !== undefined))
        if (earlier.some(w => w === undefined || !known.has(w))) {
            return fail(400, EApiError.BAD_REQUEST, 'Only the last guess may be new: the earlier ones must be words already accepted')
        }
        if (earlier.includes(day.word)) return fail(400, EApiError.BAD_REQUEST, 'This game is already won')

        const last = normalized[normalized.length - 1]
        const rejected = (rejection: EGuessRejection): { status: number, body: IGuessResponse } =>
            ({ status: 200, body: { accepted: false, rejection, over: false, won: false } })
        if (last === undefined) return rejected(EGuessRejection.ALPHABET)
        if (last.length !== WORD_LENGTH) return rejected(EGuessRejection.LENGTH)
        if (!known.has(last)) return rejected(EGuessRejection.NOT_A_WORD)

        const attempts = normalized.length
        const won = last === day.word
        const over = won || attempts === MAX_ATTEMPTS
        // The counters are anonymous (D6) and best effort: a failure there never costs the player the answer.
        try {
            if (attempts === 1) await recordStarted(today)
            if (over) await recordFinished(today, won, attempts)
        }
        catch (err) {
            log(`[wordmaster] could not count the game of ${today}: ${err}`)
        }
        const response: IGuessResponse = { accepted: true, hints: scoreGuess(last, day.word), over, won }
        if (over) response.solution = reveal(day, settings)
        return { status: 200, body: response }
    }, now)

// GET /api/v1/solution/:date — only of a day already past (RF12).
export const answerSolution = (log: (text: string) => void, date: string, now: Date = new Date()) =>
    guarded<IRevealedWord>(log, async (settings) => {
        if (!isValidDate(date)) return fail(400, EApiError.BAD_REQUEST, `'${date}' is not a date (YYYY-MM-DD)`)
        const today = todayIn(settings.timeZone, now)
        if (date >= today) return fail(403, EApiError.FORBIDDEN, 'The solution of a day is only given once the day is over')
        const day = await getDay(date)
        if (!day) return fail(404, EApiError.NOT_FOUND, `There was no game on ${date}`)
        return { status: 200, body: reveal(day, settings) }
    }, now)
