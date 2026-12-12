import type { Knex } from '@kwirthmagnify/kwirth-common-sql/back'
import { EDleStatus, MAX_ATTEMPTS } from '../../common/WordmasterTypes'
import { provision, getDb } from './Connection'

/*
    Wordmaster's schema (PRD D9). snake_case, dates as 'YYYY-MM-DD' text in the game's time zone, timestamps as
    ISO-8601 text, create-if-not-exists, no migrations in dev. Never the core's ConfigMaps.
*/

// The dictionary (RF15): every valid guess; the ones that may be a day's word carry is_solution.
export const TABLE_WORDS = 'wordmaster_words'
// One row per day that has its word (D5): drawn on its first visit, or pinned by an admin.
export const TABLE_CALENDAR = 'wordmaster_calendar'
// Anonymous counters per day (D6): no IP, no player, nothing personal.
export const TABLE_DAILY_STATS = 'wordmaster_daily_stats'
// The settings, one row per scope ('global'). No row = nobody wrote them yet.
export const TABLE_SETTINGS = 'wordmaster_settings'
// F6: one row per party room. The room itself is ONE document (state_json), changed under a row lock; the columns
// beside it are what the console lists and what the ticker and the retention sweep look for.
export const TABLE_ROOMS = 'wordmaster_rooms'

// The column that counts the games won in n attempts (1..MAX_ATTEMPTS): plain columns, so that the counters are
// increments in one UPDATE and two players finishing at once never lose one.
export const wonInColumn = (attempts: number): string => `won_${attempts}`

export const ensureSchema = async (db: Knex): Promise<void> => {
    if (!(await db.schema.hasTable(TABLE_WORDS))) {
        await db.schema.createTable(TABLE_WORDS, (t) => {
            t.string('word', 16).notNullable().primary()           // normalized (D3)
            t.string('display', 32).notNullable()                   // as written, lowercase, accents included (D15)
            t.boolean('is_solution').notNullable().defaultTo(false)
            t.string('created_at').notNullable()                    // ISO-8601
            t.string('dle_status', 16).notNullable().defaultTo(EDleStatus.PENDING)   // F5: EDleStatus
            t.string('dle_checked_at')                              // ISO-8601, the last answer of the DLE
            t.index(['is_solution'])
            t.index(['dle_status'])
        })
    }
    if (!(await db.schema.hasTable(TABLE_CALENDAR))) {
        await db.schema.createTable(TABLE_CALENDAR, (t) => {
            t.string('date', 10).notNullable().primary()            // YYYY-MM-DD
            t.string('word', 16).notNullable().unique()             // D5: a word is never the day's twice
            t.boolean('pinned').notNullable().defaultTo(false)      // set by an admin (RF16)
            t.string('assigned_at').notNullable()                   // ISO-8601
        })
    }
    if (!(await db.schema.hasTable(TABLE_DAILY_STATS))) {
        await db.schema.createTable(TABLE_DAILY_STATS, (t) => {
            t.string('date', 10).notNullable().primary()
            t.integer('started').notNullable().defaultTo(0)
            t.integer('finished').notNullable().defaultTo(0)
            t.integer('won').notNullable().defaultTo(0)
            for (let n = 1; n <= MAX_ATTEMPTS; n++) t.integer(wonInColumn(n)).notNullable().defaultTo(0)
        })
    }
    if (!(await db.schema.hasTable(TABLE_ROOMS))) {
        await db.schema.createTable(TABLE_ROOMS, (t) => {
            t.string('token', 36).notNullable().primary()           // UUID v4: the room's key (PRD §11)
            t.string('code', 8).unique()                            // P4 b: short code while players may join
            t.string('status', 16).notNullable()                    // ERoomStatus
            t.string('mode', 16).notNullable()                      // EPartyMode
            t.string('host_name', 64).notNullable()
            t.integer('players').notNullable()
            t.string('created_at').notNullable()                    // ISO-8601
            t.string('ended_at')                                    // ISO-8601: D24 counts from here
            t.string('next_deadline')                               // ISO-8601: when the ticker looks at it again
            t.text('state_json').notNullable()                      // IStoredRoom
            t.index(['status'])
            t.index(['next_deadline'])
        })
    }
    if (!(await db.schema.hasTable(TABLE_SETTINGS))) {
        await db.schema.createTable(TABLE_SETTINGS, (t) => {
            t.string('scope', 64).notNullable().primary()
            t.text('settings_json').notNullable()                   // JSON: IWordmasterSettings
            t.string('updated_by')
            t.string('updated_at').notNullable()                    // ISO-8601
        })
    }
}

let schemaReady: Promise<void> | undefined

// Once per process; a failure is retried on the next call (the database may come up later than the core).
export const ensureSchemaOnce = (): Promise<void> => {
    if (!schemaReady) {
        schemaReady = (async () => { await provision(); await ensureSchema(getDb()) })()
            .catch(err => { schemaReady = undefined; throw err })
    }
    return schemaReady
}
