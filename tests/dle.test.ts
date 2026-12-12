import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { setupPgTest } from './pg-setup'
import { ensureSchemaOnce } from '../src/back/db/Schema'
import { dleCounts, getWord, requeueUnknown, setDleStatus, upsertWords } from '../src/back/db/WordRepository'
import { drawDay } from '../src/back/db/CalendarRepository'
import { EDleVerdict, TFetch, classifyDle, getDleChecker, replaceDleChecker } from '../src/back/dictionary/Dle'
import { EDleStatus } from '../src/common/WordmasterTypes'

/*
    F5 (RF20): what a DLE page says, and the checker against a fake DLE. The real one (dle.rae.es) is never asked.
*/

const pg = setupPgTest('dle')

before(async () => { await ensureSchemaOnce() })
after(async () => {
    getDleChecker().stop()
    await pg.cleanup()
})

const FOUND = '<html><head><title>casa | Definición | Diccionario de la lengua española | RAE - ASALE</title></head><body><header class="f">casa</header></body></html>'
const NOT_FOUND = '<html><body><div class="item-list"><p>Aviso: La palabra <b>qxzwj</b> no está en el Diccionario.</p></div></body></html>'
const CHALLENGE = '<!DOCTYPE html><html><head><title>Just a moment...</title></head><body><div id="challenge-platform"></div></body></html>'

test('classify: an entry, no entry, a challenge, an answer that says neither', () => {
    assert.equal(classifyDle(200, FOUND), EDleVerdict.FOUND)
    assert.equal(classifyDle(200, NOT_FOUND), EDleVerdict.NOT_FOUND)
    assert.equal(classifyDle(404, '<html></html>'), EDleVerdict.NOT_FOUND)
    assert.equal(classifyDle(403, CHALLENGE), EDleVerdict.BLOCKED)
    assert.equal(classifyDle(200, CHALLENGE), EDleVerdict.BLOCKED)
    assert.equal(classifyDle(429, ''), EDleVerdict.BLOCKED)
    assert.equal(classifyDle(500, '<html>oops</html>'), EDleVerdict.UNCLEAR)
    assert.equal(classifyDle(200, '<html>something else</html>'), EDleVerdict.UNCLEAR)
})

// A fake DLE: a page per word, a log of what was asked.
const fakeDle = (pages: Record<string, [number, string]>, asked: string[]): TFetch => async (url) => {
    const display = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1))
    asked.push(display)
    const [status, html] = pages[display] ?? [500, '']
    return { status, text: async () => html }
}

// Runs the checker until it stops by itself (nothing pending, or paused).
const runToEnd = async (): Promise<void> => {
    const checker = getDleChecker()
    checker.start()
    for (let i = 0; i < 200 && checker.running; i++) await new Promise(r => setTimeout(r, 5))
    assert.equal(checker.running, false, 'the checker did not stop')
}

test('checker: every pending solution once, guesses never; a refusal pauses it', async () => {
    await upsertWords([
        { word: 'CASAS', display: 'casas', isSolution: false },
        { word: 'ARBOL', display: 'árbol', isSolution: true },
        { word: 'CANTO', display: 'canto', isSolution: true },
        { word: 'QXZWJ', display: 'qxzwj', isSolution: true },
        { word: 'RARAS', display: 'raras', isSolution: true }
    ])
    const asked: string[] = []
    const checker = replaceDleChecker()
    checker.configure({ urlOf: d => `http://dle.test/${encodeURIComponent(d)}`, intervalMs: 1, fetch: fakeDle({
        'árbol': [200, FOUND],
        'canto': [403, CHALLENGE],
        'qxzwj': [200, NOT_FOUND],
        'raras': [500, 'oops']
    }, asked) })

    // alphabetical: árbol (found), then canto: blocked, which pauses it before qxzwj and raras
    await runToEnd()
    assert.deepEqual(asked, ['árbol', 'canto'])
    let state = await checker.state()
    assert.match(state.lastError ?? '', /HTTP 403/)
    assert.deepEqual(state.counts, { [EDleStatus.PENDING]: 3, [EDleStatus.VERIFIED]: 1, [EDleStatus.MISSING]: 0, [EDleStatus.UNKNOWN]: 0 })
    assert.equal((await getWord('CANTO'))?.dleStatus, EDleStatus.PENDING)

    // the DLE lets it through again: started again, it goes on where it was
    checker.configure({ fetch: fakeDle({ 'canto': [200, FOUND], 'qxzwj': [200, NOT_FOUND], 'raras': [500, 'oops'] }, asked) })
    await runToEnd()
    assert.deepEqual(asked, ['árbol', 'canto', 'canto', 'qxzwj', 'raras'])
    state = await checker.state()
    assert.equal(state.lastError, undefined)
    assert.deepEqual(state.counts, { [EDleStatus.PENDING]: 0, [EDleStatus.VERIFIED]: 2, [EDleStatus.MISSING]: 1, [EDleStatus.UNKNOWN]: 1 })
    assert.equal((await getWord('CASAS'))?.dleStatus, EDleStatus.PENDING, 'a guess is not checked')

    // the unknown ones go back to the queue on demand
    assert.equal(await requeueUnknown(), 1)
    assert.equal((await dleCounts())[EDleStatus.PENDING], 1)
})

test('checker: a network error pauses it, saying why', async () => {
    const checker = replaceDleChecker()
    checker.configure({ urlOf: d => `http://dle.test/${d}`, intervalMs: 1, fetch: async () => { throw new Error('ECONNREFUSED') } })
    await runToEnd()
    assert.match((await checker.state()).lastError ?? '', /could not be reached: ECONNREFUSED/)
    assert.equal((await getWord('RARAS'))?.dleStatus, EDleStatus.PENDING)
})

test('draw: never a word the DLE denies; the verified ones first; the unchecked ones when nothing else is left', async () => {
    // solutions now: ARBOL, CANTO verified; QXZWJ missing; RARAS pending
    const first = await drawDay('2031-01-01')
    const second = await drawDay('2031-01-02')
    assert.deepEqual([first?.word, second?.word].sort(), ['ARBOL', 'CANTO'])
    assert.equal((await drawDay('2031-01-03'))?.word, 'RARAS')
    assert.equal(await drawDay('2031-01-04'), undefined, 'QXZWJ is never drawn')
    await setDleStatus('QXZWJ', EDleStatus.UNKNOWN)
    assert.equal((await drawDay('2031-01-04'))?.word, 'QXZWJ')
})
