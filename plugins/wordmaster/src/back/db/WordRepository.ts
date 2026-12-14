import { EDleStatus, IWordmasterWord } from '../../common/WordmasterTypes'
import { IDrawnWord } from '../party/RoomEngine'
import { getDb } from './Connection'
import { TABLE_CALENDAR, TABLE_WORDS } from './Schema'

/*
    The dictionary (RF15). Words arrive already normalized and checked by whoever adds them (the importer, the
    console, a test): this layer only stores and answers.
*/

// Postgres caps bound parameters per statement; three per row keeps a chunk far below it.
const CHUNK = 1000

// A stored word as IWordmasterWord.
const WORD_COLUMNS = { word: 'word', display: 'display', isSolution: 'is_solution', dleStatus: 'dle_status' }

// Adds or updates words. A word already there keeps the solution mark it had unless the new one says it is a
// solution: loading the "valid guesses" list after the "solutions" one must not demote them.
export const upsertWords = async (words: IWordmasterWord[]): Promise<number> => {
    const db = getDb()
    const now = new Date().toISOString()
    for (let i = 0; i < words.length; i += CHUNK) {
        const rows = words.slice(i, i + CHUNK).map(w => ({ word: w.word, display: w.display, is_solution: w.isSolution, created_at: now }))
        await db(TABLE_WORDS)
            .insert(rows)
            .onConflict('word')
            .merge({
                display: db.raw('excluded.display'),
                is_solution: db.raw(`${TABLE_WORDS}.is_solution OR excluded.is_solution`)
            })
    }
    return words.length
}

// Which of these (normalized) words are in the dictionary.
export const knownWords = async (words: string[]): Promise<Set<string>> => {
    if (words.length === 0) return new Set()
    const rows: { word: string }[] = await getDb()(TABLE_WORDS).select('word').whereIn('word', [...new Set(words)])
    return new Set(rows.map(r => r.word))
}

export const getWord = async (word: string): Promise<IWordmasterWord | undefined> =>
    getDb()(TABLE_WORDS).select(WORD_COLUMNS).where({ word }).first()

// RF15: a page of the dictionary, alphabetical, filtered by a piece of the (normalized) word.
export const listWords = async (search: string, offset: number, limit: number, solutionsOnly: boolean): Promise<{ words: IWordmasterWord[], total: number }> => {
    const filtered = () => {
        const q = getDb()(TABLE_WORDS)
        if (search) q.where('word', 'like', `%${search.replace(/[%_\\]/g, '\\$&')}%`)
        if (solutionsOnly) q.where('is_solution', true)
        return q
    }
    const row: { total?: string | number } | undefined = await filtered().count({ total: '*' }).first()
    const words: IWordmasterWord[] = await filtered()
        .select(WORD_COLUMNS)
        .orderBy('word')
        .offset(offset)
        .limit(limit)
    return { words, total: Number(row?.total ?? 0) }
}

// Every word as written, one per line, alphabetical: what an import takes back.
export const exportWords = async (solutionsOnly: boolean): Promise<string> => {
    const q = getDb()(TABLE_WORDS).select('display').orderBy('word')
    if (solutionsOnly) q.where('is_solution', true)
    const rows: { display: string }[] = await q
    return rows.map(r => r.display).join('\n') + (rows.length ? '\n' : '')
}

// Whether the word exists; its mark set as asked.
export const setSolution = async (word: string, isSolution: boolean): Promise<boolean> =>
    (await getDb()(TABLE_WORDS).where({ word }).update({ is_solution: isSolution })) > 0

export const deleteWord = async (word: string): Promise<boolean> =>
    (await getDb()(TABLE_WORDS).where({ word }).delete()) > 0

export const countWords = async (): Promise<{ words: number, solutions: number }> => {
    const row: { words: string | number, solutions: string | number } | undefined = await getDb()(TABLE_WORDS)
        .select(getDb().raw('count(*) as words'), getDb().raw('count(*) filter (where is_solution) as solutions'))
        .first()
    return { words: Number(row?.words ?? 0), solutions: Number(row?.solutions ?? 0) }
}

// ── F5: the DLE check of the solutions ──────────────────────────────────────────────────────────────

// How many solutions are in each state (every state present, at zero if none).
export const dleCounts = async (): Promise<Record<EDleStatus, number>> => {
    const rows: { status: string, n: string | number }[] = await getDb()(TABLE_WORDS)
        .select({ status: 'dle_status' })
        .count({ n: '*' })
        .where('is_solution', true)
        .groupBy('dle_status')
    const counts: Record<EDleStatus, number> = { [EDleStatus.PENDING]: 0, [EDleStatus.VERIFIED]: 0, [EDleStatus.MISSING]: 0, [EDleStatus.UNKNOWN]: 0 }
    for (const row of rows) {
        if (Object.values(EDleStatus).includes(row.status as EDleStatus)) counts[row.status as EDleStatus] = Number(row.n)
    }
    return counts
}

// The next solution to ask the DLE about, alphabetical so that a restart goes on where it was.
export const nextPendingSolution = async (): Promise<IWordmasterWord | undefined> =>
    getDb()(TABLE_WORDS).select(WORD_COLUMNS).where({ is_solution: true, dle_status: EDleStatus.PENDING }).orderBy('word').first()

export const setDleStatus = async (word: string, status: EDleStatus, now: Date = new Date()): Promise<void> => {
    await getDb()(TABLE_WORDS).where({ word }).update({ dle_status: status, dle_checked_at: now.toISOString() })
}

// The words the DLE could not be asked about go back to the queue. How many.
export const requeueUnknown = async (): Promise<number> =>
    getDb()(TABLE_WORDS).where({ dle_status: EDleStatus.UNKNOWN }).update({ dle_status: EDleStatus.PENDING })

/*
    F6b: the words of a party match's rounds, as the day's draw takes them (D17): solutions the DLE did not say are
    missing, the verified first, never one of the calendar (a match never spoils a day) nor one in 'exclude' (the
    room's words already played). All different; fewer than asked if the dictionary has no more.
*/
export const drawPartyWords = async (count: number, exclude: string[]): Promise<IDrawnWord[]> => {
    if (count <= 0) return []
    const db = getDb()
    return db(TABLE_WORDS)
        .select('word', 'display')
        .where('is_solution', true)
        .whereNot('dle_status', EDleStatus.MISSING)
        .whereNotIn('word', db(TABLE_CALENDAR).select('word'))
        .whereNotIn('word', exclude)
        .orderByRaw('(dle_status = ?) desc, random()', [EDleStatus.VERIFIED])
        .limit(count)
}
