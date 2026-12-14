import {
    DEFAULT_PAGE_TITLE, DEFAULT_PARTY_MAX_ACTIVE_ROOMS, DEFAULT_PARTY_MAX_PLAYERS, DEFAULT_PARTY_RETENTION_DAYS,
    DEFAULT_PARTY_ROOMS_PER_CLIENT_PER_DAY, DEFAULT_RATE_LIMIT_PER_MINUTE, DEFAULT_SOLUTION_MIN_ZIPF, DEFAULT_TIME_ZONE,
    IWordmasterSettings, MAX_SOLUTION_ZIPF, MIN_SOLUTION_ZIPF
} from './WordmasterTypes'
import { isValidDate, isValidTimeZone, todayIn } from './Days'

const MAX_TITLE = 60
const MAX_RATE = 10000

// What Wordmaster runs with until an admin says otherwise: game #1 is today.
export const defaultSettings = (now: Date = new Date()): IWordmasterSettings => ({
    timeZone: DEFAULT_TIME_ZONE,
    startDate: todayIn(DEFAULT_TIME_ZONE, now),
    pageTitle: DEFAULT_PAGE_TITLE,
    publicEnabled: true,
    rateLimitPerMinute: DEFAULT_RATE_LIMIT_PER_MINUTE,
    solutionMinZipf: DEFAULT_SOLUTION_MIN_ZIPF,
    partyEnabled: true,
    partyMaxPlayers: DEFAULT_PARTY_MAX_PLAYERS,
    partyRoomsPerClientPerDay: DEFAULT_PARTY_ROOMS_PER_CLIENT_PER_DAY,
    partyMaxActiveRooms: DEFAULT_PARTY_MAX_ACTIVE_ROOMS,
    partyRetentionDays: DEFAULT_PARTY_RETENTION_DAYS
})

// F6, D22/D24: the limits an admin may set, [min, max].
const PARTY_LIMITS: [keyof IWordmasterSettings, string, number, number][] = [
    ['partyMaxPlayers', 'The players per room', 2, 100],
    ['partyRoomsPerClientPerDay', 'The rooms a player may create a day', 1, 1000],
    ['partyMaxActiveRooms', 'The open rooms', 1, 10000],
    ['partyRetentionDays', 'The days a closed room is kept', 1, 365]
]

// What is wrong with some settings, in words for the admin; undefined when they are fine.
export const settingsProblem = (settings: IWordmasterSettings): string | undefined => {
    if (!isValidTimeZone(settings.timeZone)) return `'${settings.timeZone}' is not a time zone (use an IANA name such as Europe/Madrid)`
    if (!isValidDate(settings.startDate)) return `'${settings.startDate}' is not a date (YYYY-MM-DD)`
    const title = settings.pageTitle.trim()
    if (title.length === 0 || title.length > MAX_TITLE) return `The page title must have between 1 and ${MAX_TITLE} characters`
    if (!Number.isInteger(settings.rateLimitPerMinute) || settings.rateLimitPerMinute < 1 || settings.rateLimitPerMinute > MAX_RATE) {
        return `The rate limit must be a whole number between 1 and ${MAX_RATE} requests per minute`
    }
    const zipf = settings.solutionMinZipf
    if (typeof zipf !== 'number' || !Number.isFinite(zipf) || zipf < MIN_SOLUTION_ZIPF || zipf > MAX_SOLUTION_ZIPF) {
        return `The frequency of a solution must be a number between ${MIN_SOLUTION_ZIPF} and ${MAX_SOLUTION_ZIPF}`
    }
    for (const [field, what, min, max] of PARTY_LIMITS) {
        const value = settings[field]
        if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) return `${what} must be a whole number between ${min} and ${max}`
    }
    return undefined
}
