// Wordmaster's SQL connection through common-sql, the core's shared relational storage (as IRIA Demo's, Specula's).
// - The core configures the SQL server at startup (env KWIRTH_SQL_*). Tests call common-sql's configure().
// - Per-consumer isolation: physical DB '<prefix>wordmaster'. Tests use a throwaway consumerId
//   (env WORDMASTER_DB_CONSUMER) so they never touch real data.
// - getDb() is SYNC; it requires a prior provision() (idempotent), done by ensureSchemaOnce().

import { ensureDb, getDb as _getDb, closeDb as _closeDb } from '@kwirthmagnify/kwirth-common-sql/back'
import type { Knex } from '@kwirthmagnify/kwirth-common-sql/back'

const consumerId = (): string => process.env.WORDMASTER_DB_CONSUMER || 'wordmaster'

// A public game: bursts of short queries when people play in the morning, nothing heavy.
export const provision = (): Promise<Knex> => ensureDb(consumerId(), { min: 0, max: 8 })

export const getDb = (): Knex => _getDb(consumerId())

export const closeDb = (): Promise<void> => _closeDb(consumerId())
