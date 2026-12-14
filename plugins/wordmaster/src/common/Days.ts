/*
    The game's days (D2): a date is 'YYYY-MM-DD' in the configured IANA time zone, and the day changes at midnight
    there. Everything is plain text so that it travels as is between the back, Postgres and the browser.
*/

const DATE = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 24 * 60 * 60 * 1000

export const isValidTimeZone = (timeZone: string): boolean => {
    try {
        new Intl.DateTimeFormat('en-CA', { timeZone })
        return true
    }
    catch {
        return false
    }
}

// The date it is now in a time zone. 'en-CA' formats as YYYY-MM-DD.
export const todayIn = (timeZone: string, now: Date = new Date()): string =>
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)

// Whether the text is a real calendar date (2026-02-30 is not).
export const isValidDate = (date: string): boolean => {
    if (!DATE.test(date)) return false
    const parsed = new Date(`${date}T00:00:00Z`)
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
}

// Whole days from one date to another (negative when 'to' is earlier).
export const daysBetween = (from: string, to: string): number =>
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)

// Game # of a date: the start date is #1.
export const gameNumber = (startDate: string, date: string): number => daysBetween(startDate, date) + 1

export const addDays = (date: string, days: number): string =>
    new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
