import { IInstanceMessage } from '@kwirthmagnify/kwirth-common'
import {
    EDleStatus, EWordmasterCommand, EWordmasterMessageSubtype, ICalendarDay, IDailyStats, IImportResult, IWordmasterRequest,
    IWordmasterResponse, IWordmasterSettings, IWordmasterWord, MAX_ATTEMPTS, WORD_LENGTH
} from '../common/WordmasterTypes'
import { normalizeWord } from '../common/Engine'
import { addDays, daysBetween, gameNumber, isValidDate, todayIn } from '../common/Days'
import { settingsProblem } from '../common/Settings'
import { ensureSchemaOnce } from './db/Schema'
import { countWords, deleteWord, exportWords, getWord, listWords, requeueUnknown, setSolution, upsertWords } from './db/WordRepository'
import { getDleChecker } from './dictionary/Dle'
import { listRooms, withRoom } from './db/RoomRepository'
import { RoomError, closeRoom } from './party/RoomEngine'
import { publish } from './party/Rooms'
import { RLA_ES_GUESSES, RLA_ES_SOLUTIONS } from './dictionary/RlaEs.generated'
import { WIKTIONARY_GUESSES } from './dictionary/Wiktionary.generated'
import { dayOfWord, listDays, pinDay } from './db/CalendarRepository'
import { listStats } from './db/StatsRepository'
import { getSettings, saveSettings } from './db/SettingsRepository'
import { forgetSettings } from './api/Answers'

/*
    The console's commands (F4, RF15–RF19), apart from the channel so that the tests call them as they are. The
    channel checks the scopes and passes 'canAdmin'; here every command that changes something checks it again.
    A refusal is an Error whose message is for the admin, in words.
*/

const CALENDAR_DAYS = 30            // RF16: the past and the next 30 days
const MAX_STATS_DAYS = 366
const MAX_PAGE = 500
const DEFAULT_PAGE = 100
const MAX_IMPORT_LINES = 200_000
const MAX_ROOMS_LISTED = 500

const refuse = (text: string): never => { throw new Error(text) }

const requireAdmin = (canAdmin: boolean, what: string): void => {
    if (!canAdmin) refuse(`You are not allowed to ${what} (scope 'wordmaster$admin' needed)`)
}

// A word as the admin typed it: normalized, of 5 letters of the alphabet, or a refusal.
const wordOf = (raw: string | undefined): string => {
    const word = normalizeWord(raw ?? '')
    if (!word || word.length !== WORD_LENGTH) refuse(`'${raw ?? ''}' is not a word of ${WORD_LENGTH} letters`)
    return word as string
}

/*
    RF15: one word per line. Each line is kept as written (lowercase, accents included: D15) and normalized for the
    game; what is not a 5-letter word of the alphabet is rejected and reported. Repeated lines count once.
*/
export const parseWordList = (text: string, asSolutions: boolean): [IWordmasterWord[], IImportResult] => {
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0)
    if (lines.length > MAX_IMPORT_LINES) refuse(`Too many lines (${lines.length}); import at most ${MAX_IMPORT_LINES} at a time`)
    const words = new Map<string, IWordmasterWord>()
    const rejected: string[] = []
    for (const line of lines) {
        const word = normalizeWord(line)
        if (!word || word.length !== WORD_LENGTH) {
            rejected.push(line)
            continue
        }
        if (!words.has(word)) words.set(word, { word, display: line.toLowerCase().normalize('NFC'), isSolution: asSolutions })
    }
    return [[...words.values()], { received: lines.length, imported: 0, rejected }]
}

const withNumber = (settings: IWordmasterSettings) => (day: Omit<ICalendarDay, 'number'>): ICalendarDay =>
    ({ ...day, number: gameNumber(settings.startDate, day.date) })

// RF17: one element per day of the range, the days nobody played at zero (a chart shows every day).
const everyDay = (from: string, to: string, stored: IDailyStats[]): IDailyStats[] => {
    const byDate = new Map(stored.map(s => [s.date, s]))
    const days: IDailyStats[] = []
    for (let date = from; date <= to; date = addDays(date, 1)) {
        days.push(byDate.get(date) ?? { date, started: 0, finished: 0, won: 0, distribution: new Array(MAX_ATTEMPTS).fill(0) })
    }
    return days
}

// What a command answers is the response without the envelope the channel adds.
type TCommandAnswer = Omit<IWordmasterResponse, keyof IInstanceMessage | 'msgtype'>

// F5: the checker runs while it is switched on in the settings; it stops by itself when nothing is pending.
export const applyDleSetting = (settings: IWordmasterSettings): void => {
    if (settings.dleCheckEnabled) getDleChecker().start()
    else getDleChecker().stop()
}

export const runCommand = async (request: IWordmasterRequest, canAdmin: boolean, user: string, now: Date = new Date()): Promise<TCommandAnswer> => {
    await ensureSchemaOnce()
    const settings = await getSettings(now)
    const today = todayIn(settings.timeZone, now)
    const overview = async (): Promise<TCommandAnswer> =>
        ({ subtype: EWordmasterMessageSubtype.OVERVIEW, canAdmin, counts: await countWords(), settings, today, dle: await getDleChecker().state() })

    switch (request.command) {
        case EWordmasterCommand.OVERVIEW:
            return overview()

        case EWordmasterCommand.LIST_WORDS: {
            const search = request.search?.trim() ? (normalizeWord(request.search) ?? request.search.trim().toUpperCase()) : ''
            const offset = Math.max(0, Math.floor(request.offset ?? 0))
            const limit = Math.min(MAX_PAGE, Math.max(1, Math.floor(request.limit ?? DEFAULT_PAGE)))
            const page = await listWords(search, offset, limit, request.solutionsOnly === true)
            return { subtype: EWordmasterMessageSubtype.WORDS, canAdmin, words: page.words, total: page.total }
        }

        case EWordmasterCommand.IMPORT_WORDS: {
            requireAdmin(canAdmin, 'import words')
            if (!request.text?.trim()) refuse('There is nothing to import')
            const [words, result] = parseWordList(request.text as string, request.asSolutions === true)
            result.imported = await upsertWords(words)
            return { subtype: EWordmasterMessageSubtype.IMPORT, canAdmin, importResult: result, counts: await countWords() }
        }

        case EWordmasterCommand.SET_SOLUTION: {
            requireAdmin(canAdmin, 'change the solutions')
            const word = wordOf(request.word)
            if (!(await setSolution(word, request.asSolutions === true))) refuse(`'${word}' is not in the dictionary`)
            return overview()
        }

        case EWordmasterCommand.DELETE_WORD: {
            requireAdmin(canAdmin, 'delete words')
            const word = wordOf(request.word)
            const day = await dayOfWord(word)
            if (day) refuse(`'${word}' is the word of ${day}: it cannot be deleted${day > today ? ' (change that day first)' : ''}`)
            if (!(await deleteWord(word))) refuse(`'${word}' is not in the dictionary`)
            return overview()
        }

        case EWordmasterCommand.EXPORT_WORDS:
            return { subtype: EWordmasterMessageSubtype.EXPORT, canAdmin, exportText: await exportWords(request.solutionsOnly === true) }

        case EWordmasterCommand.GET_CALENDAR: {
            const days = await listDays(addDays(today, -CALENDAR_DAYS), addDays(today, CALENDAR_DAYS))
            return { subtype: EWordmasterMessageSubtype.CALENDAR, canAdmin, today, calendar: days.map(withNumber(settings)) }
        }

        case EWordmasterCommand.PIN_DAY: {
            requireAdmin(canAdmin, 'change the calendar')
            const date = request.date ?? ''
            if (!isValidDate(date)) refuse(`'${date}' is not a date (YYYY-MM-DD)`)
            // RF16: today and the past are what the players already played: never changed.
            if (date <= today) refuse('Only a future day can be changed')
            const word = wordOf(request.word)
            const known = await getWord(word)
            if (!known) refuse(`'${word}' is not in the dictionary`)
            if (!known?.isSolution) refuse(`'${word}' is not a solution: mark it as one first`)
            if (known?.dleStatus === EDleStatus.MISSING) refuse(`'${word}' is not in the DLE: it cannot be a day's word`)
            const used = await dayOfWord(word)
            if (used && used !== date) refuse(`'${word}' is already the word of ${used}`)
            await pinDay(date, word)
            const days = await listDays(addDays(today, -CALENDAR_DAYS), addDays(today, CALENDAR_DAYS))
            return { subtype: EWordmasterMessageSubtype.CALENDAR, canAdmin, today, calendar: days.map(withNumber(settings)) }
        }

        case EWordmasterCommand.GET_STATS: {
            const to = request.to ?? today
            const from = request.from ?? addDays(to, -29)
            if (!isValidDate(from) || !isValidDate(to)) refuse('The range needs two dates (YYYY-MM-DD)')
            if (from > to) refuse('The range starts after it ends')
            if (daysBetween(from, to) >= MAX_STATS_DAYS) refuse(`The range may span ${MAX_STATS_DAYS} days at most`)
            return { subtype: EWordmasterMessageSubtype.STATS, canAdmin, stats: everyDay(from, to, await listStats(from, to)) }
        }

        case EWordmasterCommand.GET_SETTINGS:
            return { subtype: EWordmasterMessageSubtype.SETTINGS, canAdmin, settings }

        case EWordmasterCommand.SET_SETTINGS: {
            requireAdmin(canAdmin, "change Wordmaster's settings")
            if (!request.settings) refuse('There are no settings to save')
            const incoming: IWordmasterSettings = { ...(request.settings as IWordmasterSettings), pageTitle: (request.settings as IWordmasterSettings).pageTitle.trim() }
            const problem = settingsProblem(incoming)
            if (problem) refuse(problem)
            await saveSettings(incoming, user)
            // The public side reads them through a short cache: the next request sees these.
            forgetSettings()
            applyDleSetting(incoming)
            return { subtype: EWordmasterMessageSubtype.SETTINGS, canAdmin, settings: incoming }
        }

        case EWordmasterCommand.LOAD_RLA_ES: {
            requireAdmin(canAdmin, 'import words')
            // D17: the solutions first, so that a word in both lists stays a solution (upsertWords never demotes).
            const [solutions, solutionsResult] = parseWordList(RLA_ES_SOLUTIONS, true)
            const [guesses, guessesResult] = parseWordList(RLA_ES_GUESSES, false)
            const result: IImportResult = {
                received: solutionsResult.received + guessesResult.received,
                imported: (await upsertWords(solutions)) + (await upsertWords(guesses)),
                rejected: [...solutionsResult.rejected, ...guessesResult.rejected]
            }
            applyDleSetting(settings)
            return { subtype: EWordmasterMessageSubtype.IMPORT, canAdmin, importResult: result, counts: await countWords(), dle: await getDleChecker().state() }
        }

        case EWordmasterCommand.LOAD_WIKTIONARY: {
            requireAdmin(canAdmin, 'import words')
            // Valid guesses only: a word already a solution stays one (upsertWords never demotes), none becomes one.
            const [guesses, result] = parseWordList(WIKTIONARY_GUESSES, false)
            result.imported = await upsertWords(guesses)
            applyDleSetting(settings)
            return { subtype: EWordmasterMessageSubtype.IMPORT, canAdmin, importResult: result, counts: await countWords(), dle: await getDleChecker().state() }
        }

        case EWordmasterCommand.LIST_ROOMS:
            return { subtype: EWordmasterMessageSubtype.ROOMS, canAdmin, rooms: await listRooms(MAX_ROOMS_LISTED) }

        case EWordmasterCommand.CLOSE_ROOM: {
            requireAdmin(canAdmin, 'close rooms')
            const token = request.token ?? ''
            const done = await withRoom(token, room => { closeRoom(room, now); return [true, undefined] }).catch((err: unknown) => {
                if (err instanceof RoomError) refuse(err.message)
                throw err
            })
            if (!done) refuse('There is no such room')
            if (done) publish(done.room, now)
            return { subtype: EWordmasterMessageSubtype.ROOMS, canAdmin, rooms: await listRooms(MAX_ROOMS_LISTED) }
        }

        case EWordmasterCommand.GET_DLE:
            return { subtype: EWordmasterMessageSubtype.DLE, canAdmin, dle: await getDleChecker().state() }

        case EWordmasterCommand.CHECK_DLE: {
            requireAdmin(canAdmin, 'check the dictionary')
            if (!settings.dleCheckEnabled) refuse('The DLE check is switched off in the settings')
            await requeueUnknown()
            getDleChecker().start()
            return { subtype: EWordmasterMessageSubtype.DLE, canAdmin, dle: await getDleChecker().state() }
        }

        default:
            return refuse(`Unknown command '${String(request.command)}'`)
    }
}
