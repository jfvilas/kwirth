// Setup for the tests that need Postgres (Specula's). Each test file gets its OWN throwaway database
// (consumer wordmastertest_<suffix>_<pid>), made with the schema and DROPPED at the end: real data is never touched.
// On the Linux machine run with KWIRTH_SQL_PORT=5433 (the test Postgres of the k3d).

import { configure, dropDb, physicalDbName, closeDb as closeSql } from '@kwirthmagnify/kwirth-common-sql/back'
import { closeDb } from '../src/back/db/Connection'

export const setupPgTest = (suffix: string): { cleanup: () => Promise<void> } => {
    const consumer = `wordmastertest_${suffix}_${process.pid}`
    process.env.WORDMASTER_DB_CONSUMER = consumer
    configure({
        id: 'test',
        name: 'test',
        client: 'pg',
        host: process.env.KWIRTH_SQL_HOST || 'localhost',
        port: Number(process.env.KWIRTH_SQL_PORT || 5432),
        user: process.env.KWIRTH_SQL_USER || 'kwirth',
        password: process.env.KWIRTH_SQL_PASSWORD || 'kwirth',
        ssl: false,
        maintenanceDb: process.env.KWIRTH_SQL_MAINTDB || 'postgres'
    })
    return {
        cleanup: async () => {
            await closeDb()
            await dropDb(physicalDbName(consumer))
            // The no-arg form tears down every pool and the admin one: without it the node --test child never exits.
            await closeSql()
        }
    }
}
