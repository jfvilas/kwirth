import { EDleStatus, ICalendarDay } from '../../common/WordmasterTypes'
import { getDb } from './Connection'
import { TABLE_CALENDAR, TABLE_WORDS } from './Schema'

// A calendar day is stored without its game #: it depends on the start date in the settings, and is added on the
// way out (Omit<ICalendarDay, 'number'>).

// How many times a draw is retried when another request took the same word for another day at the same moment.
const DRAW_ATTEMPTS = 3

export const getDay = async (date: string): Promise<Omit<ICalendarDay, 'number'> | undefined> =>
    getDb()(TABLE_CALENDAR)
        .join(TABLE_WORDS, `${TABLE_CALENDAR}.word`, `${TABLE_WORDS}.word`)
        .select(`${TABLE_CALENDAR}.date`, `${TABLE_CALENDAR}.word`, `${TABLE_WORDS}.display`, `${TABLE_CALENDAR}.pinned`)
        .where(`${TABLE_CALENDAR}.date`, date)
        .first()

/*
    D5: the day's word, drawing it the first time the day is asked for. The draw is among the solutions that have
    never been a day's word and that the DLE does not deny (F5), the ones it confirmed first, at random within each
    group (P5: the unchecked ones are still drawn if there is no confirmed one left). It is stored at once: the day stays fixed even if the dictionary changes
    later. Two requests drawing at the same moment are settled by the keys: the date is unique (the second insert
    does nothing and both read the first's word) and so is the word (a clash with another day is drawn again).
    undefined: there is no solution left to draw.
*/
export const drawDay = async (date: string): Promise<Omit<ICalendarDay, 'number'> | undefined> => {
    for (let attempt = 0; attempt < DRAW_ATTEMPTS; attempt++) {
        const existing = await getDay(date)
        if (existing) return existing
        const db = getDb()
        const candidate: { word: string } | undefined = await db(TABLE_WORDS)
            .select('word')
            .where('is_solution', true)
            .whereNot('dle_status', EDleStatus.MISSING)
            .whereNotIn('word', db(TABLE_CALENDAR).select('word'))
            .orderByRaw('(dle_status = ?) desc, random()', [EDleStatus.VERIFIED])
            .first()
        if (!candidate) return undefined
        await db(TABLE_CALENDAR)
            .insert({ date, word: candidate.word, pinned: false, assigned_at: new Date().toISOString() })
            .onConflict()
            .ignore()
    }
    return getDay(date)
}

// The day a word is (or was, or will be) the word of, if any: D5, a word is never the day's twice.
export const dayOfWord = async (word: string): Promise<string | undefined> => {
    const row: { date: string } | undefined = await getDb()(TABLE_CALENDAR).select('date').where({ word }).first()
    return row?.date
}

// The days stored between two dates, both included, oldest first.
export const listDays = async (from: string, to: string): Promise<Omit<ICalendarDay, 'number'>[]> =>
    getDb()(TABLE_CALENDAR)
        .join(TABLE_WORDS, `${TABLE_CALENDAR}.word`, `${TABLE_WORDS}.word`)
        .select(`${TABLE_CALENDAR}.date`, `${TABLE_CALENDAR}.word`, `${TABLE_WORDS}.display`, `${TABLE_CALENDAR}.pinned`)
        .whereBetween(`${TABLE_CALENDAR}.date`, [from, to])
        .orderBy(`${TABLE_CALENDAR}.date`)

/*
    RF16: an admin fixes the word of a FUTURE day (the caller checks that it is future and a solution). It replaces
    a drawn or pinned word of that day. The word may not be another day's (D5): the unique key refuses it.
*/
export const pinDay = async (date: string, word: string): Promise<void> => {
    await getDb()(TABLE_CALENDAR)
        .insert({ date, word, pinned: true, assigned_at: new Date().toISOString() })
        .onConflict('date')
        .merge(['word', 'pinned', 'assigned_at'])
}
