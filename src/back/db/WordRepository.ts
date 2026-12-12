import { IWordmasterWord } from '../../common/WordmasterTypes'
import { getDb } from './Connection'
import { TABLE_WORDS } from './Schema'

/*
    The dictionary (RF15). Words arrive already normalized and checked by whoever adds them (the importer, the
    console, a test): this layer only stores and answers.
*/

// Postgres caps bound parameters per statement; three per row keeps a chunk far below it.
const CHUNK = 1000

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
    getDb()(TABLE_WORDS).select('word', 'display', { isSolution: 'is_solution' }).where({ word }).first()

export const countWords = async (): Promise<{ words: number, solutions: number }> => {
    const row: { words: string | number, solutions: string | number } | undefined = await getDb()(TABLE_WORDS)
        .select(getDb().raw('count(*) as words'), getDb().raw('count(*) filter (where is_solution) as solutions'))
        .first()
    return { words: Number(row?.words ?? 0), solutions: Number(row?.solutions ?? 0) }
}
