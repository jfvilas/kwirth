import { DEFAULT_PAGE_TITLE, DEFAULT_RATE_LIMIT_PER_MINUTE, DEFAULT_TIME_ZONE, IWordmasterSettings } from './WordmasterTypes'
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
    dleCheckEnabled: true
})

// What is wrong with some settings, in words for the admin; undefined when they are fine.
export const settingsProblem = (settings: IWordmasterSettings): string | undefined => {
    if (!isValidTimeZone(settings.timeZone)) return `'${settings.timeZone}' is not a time zone (use an IANA name such as Europe/Madrid)`
    if (!isValidDate(settings.startDate)) return `'${settings.startDate}' is not a date (YYYY-MM-DD)`
    const title = settings.pageTitle.trim()
    if (title.length === 0 || title.length > MAX_TITLE) return `The page title must have between 1 and ${MAX_TITLE} characters`
    if (!Number.isInteger(settings.rateLimitPerMinute) || settings.rateLimitPerMinute < 1 || settings.rateLimitPerMinute > MAX_RATE) {
        return `The rate limit must be a whole number between 1 and ${MAX_RATE} requests per minute`
    }
    return undefined
}
