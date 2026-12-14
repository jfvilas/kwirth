import { IDailyStats, MAX_ATTEMPTS } from '../../common/WordmasterTypes'
import { getDb } from './Connection'
import { TABLE_DAILY_STATS, wonInColumn } from './Schema'

/*
    Anonymous counters per day (D6). Every change is an increment in one UPDATE, so players finishing at the same
    moment never overwrite each other. The row is created empty the first time.
*/

const ensureRow = async (date: string): Promise<void> => {
    await getDb()(TABLE_DAILY_STATS).insert({ date }).onConflict('date').ignore()
}

export const recordStarted = async (date: string): Promise<void> => {
    await ensureRow(date)
    await getDb()(TABLE_DAILY_STATS).where({ date }).increment('started', 1)
}

// A game over: won in 'attempts', or lost after the last one.
export const recordFinished = async (date: string, won: boolean, attempts: number): Promise<void> => {
    await ensureRow(date)
    const counters: Record<string, number> = { finished: 1 }
    if (won) {
        counters.won = 1
        counters[wonInColumn(attempts)] = 1
    }
    await getDb()(TABLE_DAILY_STATS).where({ date }).increment(counters)
}

// A row as Postgres returns it: the counters may come back as text (bigint), hence Number().
const toStats = (row: Record<string, string | number>): IDailyStats => ({
    date: String(row.date),
    started: Number(row.started),
    finished: Number(row.finished),
    won: Number(row.won),
    distribution: Array.from({ length: MAX_ATTEMPTS }, (_, i) => Number(row[wonInColumn(i + 1)]))
})

export const getStats = async (date: string): Promise<IDailyStats | undefined> => {
    const row: Record<string, string | number> | undefined = await getDb()(TABLE_DAILY_STATS).where({ date }).first()
    return row ? toStats(row) : undefined
}

// The days with counters between two dates, both included, oldest first.
export const listStats = async (from: string, to: string): Promise<IDailyStats[]> => {
    const rows: Record<string, string | number>[] = await getDb()(TABLE_DAILY_STATS).whereBetween('date', [from, to]).orderBy('date')
    return rows.map(toStats)
}
