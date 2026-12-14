import { EWordFilter, IWordmasterWord } from '../../common/WordmasterTypes'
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
const WORD_COLUMNS = { word: 'word', display: 'display', isSolution: 'is_solution', manualSolution: 'manual_solution' }

/*
    Adds or updates words. A word already there keeps the solution mark it had unless the new one says it is a
    solution: loading the "valid guesses" list after the "solutions" one must not demote them. A mark set by hand
    is never changed here, either way (an import, Load RAE, Load Wiktionary); nor is whether it was.
*/
export const upsertWords = async (words: IWordmasterWord[]): Promise<number> => {
    const db = getDb()
    const now = new Date().toISOString()
    for (let i = 0; i < words.length; i += CHUNK) {
        const rows = words.slice(i, i + CHUNK).map(w => ({ word: w.word, display: w.display, is_solution: w.isSolution, manual_solution: w.manualSolution, created_at: now }))
        await db(TABLE_WORDS)
            .insert(rows)
            .onConflict('word')
            .merge({
                display: db.raw('excluded.display'),
                is_solution: db.raw(`${TABLE_WORDS}.is_solution OR (excluded.is_solution AND NOT ${TABLE_WORDS}.manual_solution)`)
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

// The mark a filter asks for; undefined: any.
const markOf = (filter: EWordFilter): boolean | undefined => {
    switch (filter) {
        case EWordFilter.SOLUTIONS: return true
        case EWordFilter.GUESSES: return false
        case EWordFilter.ALL: return undefined
    }
}

// RF15: a page of the dictionary, alphabetical, filtered by a piece of the (normalized) word and by its mark.
export const listWords = async (search: string, offset: number, limit: number, filter: EWordFilter): Promise<{ words: IWordmasterWord[], total: number }> => {
    const mark = markOf(filter)
    const filtered = () => {
        const q = getDb()(TABLE_WORDS)
        if (search) q.where('word', 'like', `%${search.replace(/[%_\\]/g, '\\$&')}%`)
        if (mark !== undefined) q.where('is_solution', mark)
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
export const exportWords = async (filter: EWordFilter): Promise<string> => {
    const mark = markOf(filter)
    const q = getDb()(TABLE_WORDS).select('display').orderBy('word')
    if (mark !== undefined) q.where('is_solution', mark)
    const rows: { display: string }[] = await q
    return rows.map(r => r.display).join('\n') + (rows.length ? '\n' : '')
}

// By hand (the console's Solution box): whether the word exists; its mark set as asked, and kept as manual.
export const setSolution = async (word: string, isSolution: boolean): Promise<boolean> =>
    (await getDb()(TABLE_WORDS).where({ word }).update({ is_solution: isSolution, manual_solution: true })) > 0

// The mark of many words at once (the bundled candidates, REGENERATE_SOLUTIONS), but for the ones set by hand.
// How many words it changed.
export const setSolutions = async (words: string[], isSolution: boolean): Promise<number> => {
    let changed = 0
    for (let i = 0; i < words.length; i += CHUNK) {
        changed += await getDb()(TABLE_WORDS).whereIn('word', words.slice(i, i + CHUNK)).where('manual_solution', false)
            .whereNot('is_solution', isSolution).update({ is_solution: isSolution })
    }
    return changed
}

export const deleteWord = async (word: string): Promise<boolean> =>
    (await getDb()(TABLE_WORDS).where({ word }).delete()) > 0

export const countWords = async (): Promise<{ words: number, solutions: number }> => {
    const row: { words: string | number, solutions: string | number } | undefined = await getDb()(TABLE_WORDS)
        .select(getDb().raw('count(*) as words'), getDb().raw('count(*) filter (where is_solution) as solutions'))
        .first()
    return { words: Number(row?.words ?? 0), solutions: Number(row?.solutions ?? 0) }
}

/*
    F6b: the words of a party match's rounds, as the day's draw takes them: solutions at random, never one of the
    calendar (a match never spoils a day) nor one in 'exclude' (the room's words already played). All different;
    fewer than asked if the dictionary has no more.
*/
export const drawPartyWords = async (count: number, exclude: string[]): Promise<IDrawnWord[]> => {
    if (count <= 0) return []
    const db = getDb()
    return db(TABLE_WORDS)
        .select('word', 'display')
        .where('is_solution', true)
        .whereNotIn('word', db(TABLE_CALENDAR).select('word'))
        .whereNotIn('word', exclude)
        .orderByRaw('random()')
        .limit(count)
}
