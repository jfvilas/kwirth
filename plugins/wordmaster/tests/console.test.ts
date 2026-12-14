import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { EInstanceMessageAction, EInstanceMessageFlow, EInstanceMessageType } from '@kwirthmagnify/kwirth-common'
import { setupPgTest } from './pg-setup'
import { ensureSchemaOnce } from '../src/back/db/Schema'
import { getSettings } from '../src/back/db/SettingsRepository'
import { drawDay } from '../src/back/db/CalendarRepository'
import { recordFinished, recordStarted } from '../src/back/db/StatsRepository'
import { parseWordList, runCommand } from '../src/back/Console'
import { addDays, todayIn } from '../src/common/Days'
import { EWordFilter, EWordmasterCommand, EWordmasterMessageSubtype, EWordmasterScope, IWordmasterRequest, IWordmasterWord, WORDMASTER_REQUEST, hasWordmasterScope } from '../src/common/WordmasterTypes'

/*
    F4: the console's commands against a throwaway Postgres (RF15–RF19). On Linux: KWIRTH_SQL_PORT=5433 npm test.
*/

const pg = setupPgTest('console')
const NOW = new Date()
let today = ''

const req = (command: EWordmasterCommand, extra: Partial<IWordmasterRequest> = {}): IWordmasterRequest => ({
    msgtype: WORDMASTER_REQUEST,
    channel: 'wordmaster',
    action: EInstanceMessageAction.COMMAND,
    flow: EInstanceMessageFlow.REQUEST,
    type: EInstanceMessageType.DATA,
    instance: 'i1',
    accessKey: 'k',
    command,
    ...extra
})

const admin = (command: EWordmasterCommand, extra: Partial<IWordmasterRequest> = {}) => runCommand(req(command, extra), true, 'tester', NOW)
const viewer = (command: EWordmasterCommand, extra: Partial<IWordmasterRequest> = {}) => runCommand(req(command, extra), false, 'viewer', NOW)

before(async () => {
    await ensureSchemaOnce()
    today = todayIn((await getSettings(NOW)).timeZone, NOW)
})
after(async () => {
    await pg.cleanup()
})

test('scopes: the ladder, with Kwirth\'s admin on top', () => {
    // resources: scopes:namespaces:groups:pods:containers, ';' between resources
    const key = (scopes: string) => `${scopes}::::`
    assert.equal(hasWordmasterScope(`cluster::::;${key('wordmaster$view')}`, EWordmasterScope.VIEW), true)
    assert.equal(hasWordmasterScope(undefined, EWordmasterScope.VIEW), false)
    assert.equal(hasWordmasterScope(key('wordmaster$view'), EWordmasterScope.VIEW), true)
    assert.equal(hasWordmasterScope(key('wordmaster$view'), EWordmasterScope.ADMIN), false)
    assert.equal(hasWordmasterScope(key('wordmaster$admin'), EWordmasterScope.VIEW), true)
    assert.equal(hasWordmasterScope(key('admin'), EWordmasterScope.ADMIN), true)
    assert.equal(hasWordmasterScope(key('cluster'), EWordmasterScope.VIEW), false)
})

test('import: one word per line, as written, the rest rejected and reported', () => {
    const [words, result] = parseWordList('  Árbol \r\nduque\n\nduque\nniños\ncasa\n12345\nca sa s\nStraße\n', true)
    assert.deepEqual(words, [
        { word: 'ARBOL', display: 'árbol', isSolution: true, manualSolution: false },
        { word: 'DUQUE', display: 'duque', isSolution: true, manualSolution: false },
        { word: 'NIÑOS', display: 'niños', isSolution: true, manualSolution: false }
    ])
    assert.equal(result.received, 8)
    assert.deepEqual(result.rejected, ['casa', '12345', 'ca sa s', 'Straße'])
})

test('overview: counts, settings and today', async () => {
    const reply = await viewer(EWordmasterCommand.OVERVIEW)
    assert.equal(reply.subtype, EWordmasterMessageSubtype.OVERVIEW)
    assert.equal(reply.canAdmin, false)
    assert.deepEqual(reply.counts, { words: 0, solutions: 0 })
    assert.equal(reply.today, today)
    assert.equal(reply.settings?.timeZone, 'Europe/Madrid')
})

test('a viewer may read but not change', async () => {
    await assert.rejects(viewer(EWordmasterCommand.IMPORT_WORDS, { text: 'duque' }), /not allowed/)
    await assert.rejects(viewer(EWordmasterCommand.SET_SOLUTION, { word: 'duque', asSolutions: true }), /not allowed/)
    await assert.rejects(viewer(EWordmasterCommand.DELETE_WORD, { word: 'duque' }), /not allowed/)
    await assert.rejects(viewer(EWordmasterCommand.PIN_DAY, { word: 'duque', date: addDays(today, 1) }), /not allowed/)
    await assert.rejects(viewer(EWordmasterCommand.SET_SETTINGS, { settings: await getSettings(NOW) }), /not allowed/)
})

test('import: solutions, then the valid guesses, which do not demote them', async () => {
    const first = await admin(EWordmasterCommand.IMPORT_WORDS, { text: 'duque\nárbol\nniños\nlápiz', asSolutions: true })
    assert.equal(first.importResult?.imported, 4)
    const second = await admin(EWordmasterCommand.IMPORT_WORDS, { text: 'duque\nropas\ndente\ndeuda\nperro', asSolutions: false })
    assert.deepEqual(second.importResult, { received: 5, imported: 5, rejected: [] })
    assert.deepEqual(second.counts, { words: 8, solutions: 4 })
    await assert.rejects(admin(EWordmasterCommand.IMPORT_WORDS, { text: '  \n ' }), /nothing to import/)
})

test('list: paged, alphabetical, searched by a piece of the normalized word', async () => {
    const all = await viewer(EWordmasterCommand.LIST_WORDS, { limit: 3 })
    assert.equal(all.total, 8)
    assert.deepEqual(all.words?.map(w => w.word), ['ARBOL', 'DENTE', 'DEUDA'])
    const next = await viewer(EWordmasterCommand.LIST_WORDS, { limit: 3, offset: 3 })
    assert.deepEqual(next.words?.map(w => w.word), ['DUQUE', 'LAPIZ', 'NIÑOS'])
    const search = await viewer(EWordmasterCommand.LIST_WORDS, { search: 'lá' })
    assert.deepEqual(search.words, [{ word: 'LAPIZ', display: 'lápiz', isSolution: true, manualSolution: false }])
    const guesses = await viewer(EWordmasterCommand.LIST_WORDS, { filter: EWordFilter.GUESSES })
    assert.equal(guesses.total, 4)
    assert.ok(guesses.words?.every(w => !w.isSolution))
    await assert.rejects(viewer(EWordmasterCommand.LIST_WORDS, { filter: 'nonsense' as EWordFilter }), /not a filter/)
    const solutions = await viewer(EWordmasterCommand.LIST_WORDS, { filter: EWordFilter.SOLUTIONS })
    assert.equal(solutions.total, 4)
    assert.equal((await viewer(EWordmasterCommand.LIST_WORDS, { search: '%' })).total, 0)
})

test('export: as written, one per line, what an import takes back', async () => {
    assert.equal((await viewer(EWordmasterCommand.EXPORT_WORDS, { filter: EWordFilter.SOLUTIONS })).exportText, 'árbol\nduque\nlápiz\nniños\n')
    const [guesses] = parseWordList((await viewer(EWordmasterCommand.EXPORT_WORDS, { filter: EWordFilter.GUESSES })).exportText ?? '', false)
    assert.equal(guesses.length, 4)
    const [words] = parseWordList((await viewer(EWordmasterCommand.EXPORT_WORDS)).exportText ?? '', false)
    assert.equal(words.length, 8)
})

test('solutions: marked and unmarked', async () => {
    await admin(EWordmasterCommand.SET_SOLUTION, { word: 'perro', asSolutions: true })
    assert.equal((await viewer(EWordmasterCommand.OVERVIEW)).counts?.solutions, 5)
    await admin(EWordmasterCommand.SET_SOLUTION, { word: 'PERRO', asSolutions: false })
    assert.equal((await viewer(EWordmasterCommand.OVERVIEW)).counts?.solutions, 4)
    await assert.rejects(admin(EWordmasterCommand.SET_SOLUTION, { word: 'zzzzz', asSolutions: true }), /not in the dictionary/)
    await assert.rejects(admin(EWordmasterCommand.SET_SOLUTION, { word: 'casa', asSolutions: true }), /not a word of 5 letters/)
})

test('calendar: only a future day, only a solution, never a word used on another day', async () => {
    const tomorrow = addDays(today, 1)
    const pinned = await admin(EWordmasterCommand.PIN_DAY, { date: tomorrow, word: 'Lápiz' })
    assert.equal(pinned.subtype, EWordmasterMessageSubtype.CALENDAR)
    assert.deepEqual(pinned.calendar?.find(d => d.date === tomorrow), { date: tomorrow, number: 2, word: 'LAPIZ', display: 'lápiz', pinned: true })
    // the same day again, with another word: it replaces it
    await admin(EWordmasterCommand.PIN_DAY, { date: tomorrow, word: 'niños' })
    assert.equal((await viewer(EWordmasterCommand.GET_CALENDAR)).calendar?.find(d => d.date === tomorrow)?.word, 'NIÑOS')

    await assert.rejects(admin(EWordmasterCommand.PIN_DAY, { date: today, word: 'duque' }), /future/)
    await assert.rejects(admin(EWordmasterCommand.PIN_DAY, { date: addDays(today, -1), word: 'duque' }), /future/)
    await assert.rejects(admin(EWordmasterCommand.PIN_DAY, { date: '2026-02-30', word: 'duque' }), /not a date/)
    await assert.rejects(admin(EWordmasterCommand.PIN_DAY, { date: addDays(today, 2), word: 'ropas' }), /not a solution/)
    await assert.rejects(admin(EWordmasterCommand.PIN_DAY, { date: addDays(today, 2), word: 'zzzzz' }), /not in the dictionary/)
    await assert.rejects(admin(EWordmasterCommand.PIN_DAY, { date: addDays(today, 2), word: 'niños' }), /already the word of/)
})

test('delete: a word of no day goes; one of a day stays', async () => {
    await admin(EWordmasterCommand.DELETE_WORD, { word: 'perro' })
    assert.equal((await viewer(EWordmasterCommand.LIST_WORDS, { search: 'perro' })).total, 0)
    await assert.rejects(admin(EWordmasterCommand.DELETE_WORD, { word: 'niños' }), /is the word of .*change that day first/)
    await drawDay(today)
    const todays = (await viewer(EWordmasterCommand.GET_CALENDAR)).calendar?.find(d => d.date === today)?.word ?? ''
    await assert.rejects(admin(EWordmasterCommand.DELETE_WORD, { word: todays }), /is the word of/)
    await assert.rejects(admin(EWordmasterCommand.DELETE_WORD, { word: 'perro' }), /not in the dictionary/)
})

test('stats: every day of the range, the empty ones at zero, with the day\'s word when it was drawn', async () => {
    await recordStarted(today)
    await recordFinished(today, true, 3)
    const todays = (await viewer(EWordmasterCommand.GET_CALENDAR)).calendar?.find(d => d.date === today)?.display
    assert.ok(todays)
    const reply = await viewer(EWordmasterCommand.GET_STATS, { from: addDays(today, -2), to: today })
    assert.equal(reply.stats?.length, 3)
    assert.deepEqual(reply.stats?.[0], { date: addDays(today, -2), started: 0, finished: 0, won: 0, distribution: [0, 0, 0, 0, 0, 0] })
    assert.deepEqual(reply.stats?.[2], { date: today, word: todays, started: 1, finished: 1, won: 1, distribution: [0, 0, 1, 0, 0, 0] })
    assert.equal((await viewer(EWordmasterCommand.GET_STATS)).stats?.length, 30)
    await assert.rejects(viewer(EWordmasterCommand.GET_STATS, { from: today, to: addDays(today, -1) }), /starts after/)
    await assert.rejects(viewer(EWordmasterCommand.GET_STATS, { from: addDays(today, -400), to: today }), /366 days/)
})

test('settings: validated, saved, and seen by the next read', async () => {
    const settings = (await viewer(EWordmasterCommand.GET_SETTINGS)).settings
    assert.ok(settings)
    await assert.rejects(admin(EWordmasterCommand.SET_SETTINGS, { settings: { ...settings, timeZone: 'Nowhere/Here' } }), /time zone/)
    const saved = await admin(EWordmasterCommand.SET_SETTINGS, { settings: { ...settings, pageTitle: '  La palabra  ', rateLimitPerMinute: 120 } })
    assert.equal(saved.settings?.pageTitle, 'La palabra')
    assert.equal((await viewer(EWordmasterCommand.GET_SETTINGS)).settings?.rateLimitPerMinute, 120)
})

test('RLA-ES: the bundled lists load as solutions and guesses', async () => {
    await assert.rejects(viewer(EWordmasterCommand.LOAD_RLA_ES), /not allowed/)
    const loaded = await admin(EWordmasterCommand.LOAD_RLA_ES)
    assert.equal(loaded.subtype, EWordmasterMessageSubtype.IMPORT)
    assert.deepEqual(loaded.importResult?.rejected, [])
    // Wiktionary's lemmas at least as common as the setting (Zipf 2 by default: some 2 000)
    assert.ok((loaded.counts?.solutions ?? 0) > 1800, `solutions: ${loaded.counts?.solutions}`)
    assert.ok((loaded.counts?.words ?? 0) > 4500, `words: ${loaded.counts?.words}`)
    const isSolution = async (word: string): Promise<boolean | undefined> =>
        (await viewer(EWordmasterCommand.LIST_WORDS, { search: word.toLowerCase() })).words?.find(w => w.word === word)?.isSolution
    // the user's: avena (only a conjugation of avenar in RLA-ES), acebo (Zipf 2.5), ácaro (2.1)
    for (const word of ['AVENA', 'ACEBO', 'ACARO']) assert.equal(await isSolution(word), true, word)
    // a lemma is a solution, its plural only a guess
    assert.equal((await viewer(EWordmasterCommand.LIST_WORDS, { search: 'campo' })).words?.find(w => w.word === 'CAMPO')?.isSolution, true)
    assert.equal((await viewer(EWordmasterCommand.LIST_WORDS, { search: 'gatos' })).words?.find(w => w.word === 'GATOS')?.isSolution, false)
    // no verb conjugation (the user: «no valen»), regular or loose; the infinitive stays
    assert.equal((await viewer(EWordmasterCommand.LIST_WORDS, { search: 'cazar' })).words?.find(w => w.word === 'CAZAR')?.isSolution, true)
    for (const conjugated of ['COMES', 'DARAN', 'DIERA', 'CORRE']) {
        assert.equal((await viewer(EWordmasterCommand.LIST_WORDS, { search: conjugated })).words?.some(w => w.word === conjugated), false, conjugated)
    }
})

test('Wiktionary: the bundled list loads as valid guesses only, and never demotes a solution', async () => {
    await assert.rejects(viewer(EWordmasterCommand.LOAD_WIKTIONARY), /not allowed/)
    const before = await viewer(EWordmasterCommand.OVERVIEW)
    const loaded = await admin(EWordmasterCommand.LOAD_WIKTIONARY)
    assert.equal(loaded.subtype, EWordmasterMessageSubtype.IMPORT)
    assert.deepEqual(loaded.importResult?.rejected, [])
    assert.ok((loaded.importResult?.received ?? 0) > 2000, `received: ${loaded.importResult?.received}`)
    // not one more solution
    assert.equal(loaded.counts?.solutions, before.counts?.solutions)
    const pesto = (await viewer(EWordmasterCommand.LIST_WORDS, { search: 'pesto' })).words?.find(w => w.word === 'PESTO')
    assert.equal(pesto?.isSolution, false)
    assert.equal(pesto?.display, 'pesto')
})

test('regenerate: the setting\'s frequency applied both ways to the bundled candidates; the rest keep their marks', async () => {
    const isSolution = async (word: string): Promise<boolean | undefined> =>
        (await viewer(EWordmasterCommand.LIST_WORDS, { search: word.toLowerCase() })).words?.find(w => w.word === word)?.isSolution
    await assert.rejects(viewer(EWordmasterCommand.REGENERATE_SOLUTIONS), /not allowed/)
    const settings = (await viewer(EWordmasterCommand.GET_SETTINGS)).settings
    assert.ok(settings)
    const at2 = (await viewer(EWordmasterCommand.OVERVIEW)).counts?.solutions ?? 0
    await assert.rejects(admin(EWordmasterCommand.SET_SETTINGS, { settings: { ...settings, solutionMinZipf: 8 } }), /between 0 and 7/)
    // a guess marked by hand (Wiktionary's pesto) is no candidate: it keeps its mark
    await admin(EWordmasterCommand.SET_SOLUTION, { word: 'pesto', asSolutions: true })
    await admin(EWordmasterCommand.SET_SETTINGS, { settings: { ...settings, solutionMinZipf: 3 } })
    const at3 = await admin(EWordmasterCommand.REGENERATE_SOLUTIONS)
    assert.equal(at3.subtype, EWordmasterMessageSubtype.OVERVIEW)
    assert.ok((at3.counts?.solutions ?? 0) < at2 - 500, `at 3: ${at3.counts?.solutions}, at 2: ${at2}`)
    assert.equal(await isSolution('ACEBO'), false)
    assert.equal(await isSolution('AVENA'), true)
    assert.equal(await isSolution('PESTO'), true)
    // back to 2: acebo is a solution again; the words stay (nothing is deleted)
    await admin(EWordmasterCommand.SET_SETTINGS, { settings: { ...settings, solutionMinZipf: 2 } })
    const again = await admin(EWordmasterCommand.REGENERATE_SOLUTIONS)
    assert.equal(again.counts?.words, at3.counts?.words)
    assert.equal(await isSolution('ACEBO'), true)
    await admin(EWordmasterCommand.SET_SOLUTION, { word: 'pesto', asSolutions: false })
    await admin(EWordmasterCommand.SET_SETTINGS, { settings })
})

test('a mark set by hand stays: Regenerate, Load RAE and an import leave it, either way', async () => {
    const find = async (word: string): Promise<IWordmasterWord | undefined> =>
        (await viewer(EWordmasterCommand.LIST_WORDS, { search: word.toLowerCase() })).words?.find(w => w.word === word)
    const settings = (await viewer(EWordmasterCommand.GET_SETTINGS)).settings
    assert.ok(settings)
    // a bundled candidate, as common as can be, unmarked by hand; one never marked keeps manualSolution false
    assert.equal((await find('CAMPO'))?.manualSolution, false)
    await admin(EWordmasterCommand.SET_SOLUTION, { word: 'campo', asSolutions: false })
    assert.deepEqual(await find('CAMPO'), { word: 'CAMPO', display: 'campo', isSolution: false, manualSolution: true })
    // a bundled candidate under Zipf 3, marked by hand: Regenerate at 3 would drop it
    await admin(EWordmasterCommand.SET_SOLUTION, { word: 'acebo', asSolutions: true })
    assert.equal((await find('ACEBO'))?.manualSolution, true)

    await admin(EWordmasterCommand.REGENERATE_SOLUTIONS)
    assert.equal((await find('CAMPO'))?.isSolution, false)
    await admin(EWordmasterCommand.SET_SETTINGS, { settings: { ...settings, solutionMinZipf: 3 } })
    await admin(EWordmasterCommand.REGENERATE_SOLUTIONS)
    assert.equal((await find('ACEBO'))?.isSolution, true)
    assert.equal((await find('AVENA'))?.isSolution, true)
    await admin(EWordmasterCommand.SET_SETTINGS, { settings })

    await admin(EWordmasterCommand.LOAD_RLA_ES)
    assert.equal((await find('CAMPO'))?.isSolution, false)
    await admin(EWordmasterCommand.IMPORT_WORDS, { text: 'campo', asSolutions: true })
    assert.deepEqual(await find('CAMPO'), { word: 'CAMPO', display: 'campo', isSolution: false, manualSolution: true })
    await admin(EWordmasterCommand.IMPORT_WORDS, { text: 'acebo', asSolutions: false })
    assert.deepEqual(await find('ACEBO'), { word: 'ACEBO', display: 'acebo', isSolution: true, manualSolution: true })

    // marked again by hand: the hand still rules
    await admin(EWordmasterCommand.SET_SOLUTION, { word: 'campo', asSolutions: true })
    assert.deepEqual(await find('CAMPO'), { word: 'CAMPO', display: 'campo', isSolution: true, manualSolution: true })
})

test('an unknown command is refused', async () => {
    await assert.rejects(viewer('nonsense' as EWordmasterCommand), /Unknown command/)
})
